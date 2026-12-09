"use dough";
// Bun.Glob, from runtime/api/glob.rs
import { latin1, utf8Length, withUtf8 } from "dough";
import { Dots, matchPrepared } from "../../bun/glob/matcher.ts";
import { Shape } from "../../bun/glob/shape.ts";
import type { Tree } from "../../bun/glob/walker.ts";
import { isAbsolute, joined } from "../../bun/path/bytes.ts";
import { MAX_PATH_BYTES, workingDirectory } from "../../bun/path/directory.ts";
import { bytesOf, display, NOTHING } from "../../bun/rust/bytes.ts";
import type { Bytes } from "../../bun/rust/bytes.ts";
import { errand, Op, perform, scan, Scanning } from "../../bun/sys/errands.ts";
import type { Errand } from "../../bun/sys/errands.ts";
import { Kind } from "../../bun/sys/files.ts";
import { report } from "../../bun/sys/pool.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P } from "../index.ts";
import type { JS } from "../index.ts";
import { carried, entered, heldAt, isInside, listCarried } from "./carried.ts";
import { Awaiting, runWhereItPays } from "./disk-later.ts";
import { Native, refuse, refuseThis, systemError, utf8 } from "./net/shared.ts";
import { errorWithCode, expose, join, newError, optionOf } from "./system.ts";

class Glob extends Loose {
  readonly prepared: Shape;

  constructor(
    shape: E.Shape,
    readonly pattern: Bytes,
  ) {
    super(shape);
    this.prepared = Shape.of(pattern);
  }
}

function matches(glob: Glob, text: string): boolean {
  "use noinline";
  return withUtf8(text, path => matchPrepared(glob.pattern, glob.prepared, path, Dots.Match).matches);
}

function textOf(v: JS, name: string): string {
  "use inline";
  return typeof v === "string" ? v : unwrapped(v, name);
}

function unwrapped(v: JS, name: string): string {
  "use noinline";
  if (!(v instanceof E.StringObject)) refuse(name + " must be a string");
  return E.toStr(v);
}

function refuseNullBytes(name: string, value: Uint8Array): void {
  if (!value.includes(0)) return;
  const message = "The argument '" + name + "' must be a string without null bytes. Received " + JSON.stringify(display(value));
  throw errorWithCode(E.realm.typeErrorProto, "ERR_INVALID_ARG_VALUE", message);
}

function directoryOf(cwd: Bytes, isAbsoluteWanted: boolean, caller: string): Bytes {
  const tooLong = (): JSObject => newError(caller + ": invalid `cwd`, longer than " + MAX_PATH_BYTES + " bytes");
  if (cwd.length === 0) return workingDirectory();
  if (cwd.length > MAX_PATH_BYTES) throw tooLong();
  refuseNullBytes("cwd", cwd);
  if (isAbsolute(cwd)) return cwd;
  const whole: Bytes = joined(isAbsoluteWanted || entered.directory !== null ? workingDirectory() : NOTHING, cwd);
  if (whole.length > MAX_PATH_BYTES) throw tooLong();
  return whole;
}

function scanFor(glob: Glob, given: JS, caller: string): Errand {
  const isPath = typeof given === "string" || given instanceof E.StringObject;
  if (given != null && !isPath && !(given instanceof JSObject)) refuse("GlobScanOptions must be an object");
  const option = (name: Atom): JS => (given instanceof JSObject && !isPath ? optionOf(given, name) : undefined);
  const flag = (name: Atom, so: Scanning, otherwise: boolean): u32 => (E.toBoolean(option(name) ?? otherwise) ? so : 0);
  const onlyFiles = flag("onlyFiles", Scanning.OnlyFiles, true);
  const mindsBrokenLinks = flag("throwErrorOnBrokenSymlink", Scanning.MindsBrokenLinks, false);
  const followsLinks = flag("followSymlinks", Scanning.FollowsLinks, false);
  const absolute = flag("absolute", Scanning.Absolute, false);
  const cwd: Bytes = utf8(textOf(isPath ? given : (option("cwd") ?? ""), "GlobScanOptions.cwd"));
  const dot = flag("dot", Scanning.Dot, false);
  refuseNullBytes("pattern", glob.pattern);
  const e = errand(Op.Scan, "", "", (onlyFiles | mindsBrokenLinks | followsLinks | absolute | dot) >>> 0);
  e.bytes = glob.pattern.slice();
  e.other = latin1(directoryOf(cwd, absolute !== 0, caller));
  return e;
}

const pathOf = (directory: Uint8Array, name: Uint8Array): string => join(join("/", display(directory)), display(name));

class CarriedTree implements Tree {
  kindAt(directory: Uint8Array, name: Uint8Array): Kind {
    return [Kind.Unknown, Kind.File, Kind.Directory, Kind.File, Kind.Directory][heldAt(pathOf(directory, name))];
  }

  namesIn(root: Uint8Array, directory: Uint8Array): Uint8Array[] {
    return listCarried(pathOf(root, directory), false)?.names.map<Uint8Array>(name => new TextEncoder().encode(name)) ?? [];
  }
}

const isAboutCarried = (e: Errand): boolean => carried.size > 0 && isInside((isAbsolute(e.bytes) ? latin1(e.bytes) : e.other) + "/");

function pathsFoundBy(e: Own<Errand>): JS {
  if (e.result === -12) E.throwRange("Out of memory");
  if (e.result < 0) throw systemError(e.result, e.call, e.path);
  const all = E.newArray([]);
  e.matches?.forEach(path => void all.elems.push(utf8Length(path) === path.length ? path : display(bytesOf(path))));
  return all;
}

export function exposeGlobs(binding: JSObject): void {
  const globs = new Native<Glob>("Glob", v => (v instanceof Glob ? v : null));
  const match = E.newNative("match", 1, (self, args) => {
    if (!(self instanceof Glob)) refuseThis("Glob", self);
    return matches(self, textOf(args.at(0), "str"));
  });
  globs.proto.append("match", match, P.Enumerable | P.Writable);
  binding.append(
    "Glob",
    globs.finish(1, (args, shape) => new Glob(shape, utf8(textOf(args.at(0), "pattern")))),
    P.All,
  );
  expose(binding, "scanPaths", 3, (self, args) => {
    const glob = args.at(0), caller = E.toStr(args.at(2));
    if (!(glob instanceof Glob)) E.throwType("Expected this to be instanceof Glob");
    const e = scanFor(glob, args.at(1), caller);
    const isDone = isAboutCarried(e);
    if (isDone) e.result = scan(e, new CarriedTree());
    else if (caller === "scanSync") perform(e);
    if (caller === "scanSync") return pathsFoundBy(e);
    const promise = E.newPromise();
    if (isDone) report(e, new Awaiting(promise, pathsFoundBy));
    else runWhereItPays(e, new Awaiting(promise, pathsFoundBy));
    return promise;
  });
}

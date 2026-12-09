"use dough";
// What the scripts of node:fs are built on
import { EMPTY, Path, sys } from "dough";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { isNear } from "../carried.ts";
import * as Quick from "../disk.ts";
import { refuse } from "../net/shared.ts";
import { standInForFiles } from "../image.ts";
import { Shortcuts } from "../shortcuts.ts";
import { expose } from "../system.ts";
import { Encoding } from "../text.ts";
import * as Do from "./operations.ts";
import { encodingOf, fail, flagsOf, Request } from "./request.ts";
import { classes } from "./stats.ts";
import { watch, watchFile } from "./watch.ts";
import { eachGlobal, former } from "../renewal.ts";

type Operation = (r: Request) => JS;
type Shortcut = (args: Args) => JS | Empty;

function put(on: JSObject, name: string, arity: u8, body: Own<E.Native>): void {
  on.append(E.keyOfString(name), E.newNative(name, arity, body), P.All);
}

function carryOut(operation: Operation, args: Args, to: JS = undefined, also: JS = undefined): JS {
  E.shadowing.hasAsked = true;
  const request = new Request(args, to, also);
  try {
    return operation(request);
  } finally {
    request.unpin();
  }
}

function addWaiting(on: JSObject, name: string, arity: u8, operation: Operation, quickly: Shortcut | null): void {
  if (quickly === null) return put(on, name, arity, (self, args) => carryOut(operation, args));
  put(on, name, arity, (self, args) => {
    E.shadowing.hasAsked = true;
    const quick = isNear(args.at(0)) ? EMPTY : quickly(args);
    return quick !== EMPTY ? quick : carryOut(operation, args);
  });
}

function add(on: JSObject, name: string, arity: u8, ofSync: u8, operation: Operation, quickly: Shortcut | null = null): void {
  put(on, name, arity, (self, args) => carryOut(operation, args, E.newPromise()));
  put(on, name + "Cb", (arity + 1) & 255, (self, args) => {
    return carryOut(operation, args.from(1), E.isCallable(args.at(0)) ? args.at(0) : refuse("callback must be a function"));
  });
  addWaiting(on, name + "Sync", ofSync, operation, quickly);
}

const exported = new Shortcuts();
/** All calls have to pass the binding. */
let isTraced = false;

function hastenWaiting(fs: JSObject, name: Atom, quickly: Shortcut): void {
  exported.add(fs, name, (self, args) => {
    E.shadowing.hasAsked = true;
    const quick = isTraced ? EMPTY : quickly(args);
    return quick !== EMPTY ? quick : exported.slowly(name, self, args);
  });
}

/** If the callback comes after `least` to `most` other arguments, none of which is a function */
function hastenCallback(fs: JSObject, name: Atom, least: u32, most: u32, operation: Operation): void {
  exported.add(fs, name, (self, args) => {
    const count = Math.max(args.length - 1, 0);
    const isUsual = count >= least && count <= most && E.isCallable(args.at(count)) && (count < 2 || !E.isCallable(args.at(count - 1)));
    return isUsual && !isTraced ? carryOut(operation, new Args(args.base, count), args.at(count)) : exported.slowly(name, self, args);
  });
}

function hastenTransfer(fs: JSObject, name: Atom, operation: Operation): void {
  exported.add(fs, name, (self, args) => {
    const isUsual = args.length === 6 && E.isCallable(args.at(5)) && args.at(1) instanceof E.BufferView && Quick.isNumber(args.at(2));
    return isUsual && !isTraced ? carryOut(operation, new Args(args.base, 5), args.at(5), args.at(1)) : exported.slowly(name, self, args);
  });
}

function hasten(fs: JSObject): void {
  hastenWaiting(fs, "existsSync", args => (isNear(args.at(0)) ? EMPTY : Quick.exists(args)));
  hastenWaiting(fs, "readSync", args => Quick.transfer(args, false));
  hastenWaiting(fs, "writeSync", Quick.write);
  hastenWaiting(fs, "rmSync", args => (isNear(args.at(0)) ? EMPTY : Quick.removeTree(args)));
  hastenCallback(fs, "readFile", 1, 2, Do.readFile);
  hastenCallback(fs, "writeFile", 2, 3, Do.writeFile);
  hastenCallback(fs, "appendFile", 2, 3, Do.appendFile);
  hastenCallback(fs, "stat", 1, 1, Do.stat);
  hastenCallback(fs, "lstat", 1, 2, Do.lstat);
  hastenCallback(fs, "fstat", 1, 2, Do.fstat);
  hastenCallback(fs, "readdir", 1, 2, Do.readdir);
  hastenCallback(fs, "mkdir", 1, 2, Do.mkdir);
  hastenCallback(fs, "open", 1, 3, Do.open);
  hastenCallback(fs, "unlink", 1, 1, Do.unlink);
  hastenCallback(fs, "rename", 2, 2, Do.rename);
  hastenTransfer(fs, "read", Do.read);
  hastenTransfer(fs, "write", Do.write);
  nodeFs().setProp("quickRead", fs.getProp("read"));
  if (E.imaging.isOn) standInForFiles(fs);
}

function removalForTesting(args: Args): JS {
  carryOut(request => request.path(0), args);
  const how = Do.removalOf(args.at(1), true);
  const all = E.newObject();
  all.append("retryDelay", how.delay, P.All);
  all.append("maxRetries", how.retries, P.All);
  all.append("recursive", how.goesDown, P.All);
  all.append("force", !how.insists, P.All);
  return all;
}

function newMemoryFile(size: JS): JS {
  if (size === undefined) return undefined;
  const length = Math.min(Math.max(E.toInteger(size), 0), Number.MAX_SAFE_INTEGER) as int;
  const fd = sys.newMemoryFile(Path.of("my_memfd")!, 8);
  if (typeof fd === "number") fail(fd, "memfd_create", "");
  sys.resize(fd, length);
  return fd.release();
}

let made: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);

export function nodeFs(): JSObject {
  if (made !== null) return made;
  const b = new Loose(E.rootShape(classes()));
  made = b;
  add(b, "access", 3, 2, Do.access);
  add(b, "appendFile", 4, 3, Do.appendFile, args => Quick.writeFile(args, 0o2101));
  put(b, "expectTracing", 0, () => void (isTraced = true));
  add(b, "chmod", 3, 2, Do.chmod);
  add(b, "chown", 4, 3, Do.chown);
  add(b, "close", 1, 1, Do.close, Quick.close);
  add(b, "copyFile", 4, 3, Do.copyFile);
  add(b, "cp", 2, 2, Do.cp);
  add(b, "exists", 2, 1, Do.exists);
  add(b, "fchmod", 3, 2, Do.fchmod);
  add(b, "fchown", 4, 3, Do.fchown);
  add(b, "fdatasync", 2, 1, Do.fdatasync);
  add(b, "fstat", 1, 1, Do.fstat, Quick.fstat);
  add(b, "fsync", 2, 1, Do.fsync);
  add(b, "ftruncate", 1, 1, Do.ftruncate);
  add(b, "futimes", 4, 3, Do.futimes);
  add(b, "lchown", 4, 3, Do.lchown);
  add(b, "link", 3, 2, Do.link);
  add(b, "lstat", 1, 1, Do.lstat, args => Quick.stat(args, "lstat", 0x100));
  add(b, "lutimes", 4, 3, Do.lutimes);
  add(b, "mkdir", 3, 2, Do.mkdir);
  add(b, "mkdtemp", 3, 2, Do.mkdtemp);
  add(b, "open", 4, 3, Do.open, Quick.open);
  add(b, "read", 6, 5, Do.read, args => Quick.transfer(args, false));
  add(b, "readdir", 3, 2, Do.readdir);
  add(b, "readFile", 3, 2, Do.readFile);
  add(b, "readlink", 3, 2, Do.readlink);
  add(b, "readv", 4, 3, Do.readv);
  add(b, "realpath", 3, 2, Do.realpath);
  add(b, "realpathNative", 3, 3, Do.realpathNative);
  add(b, "rename", 3, 2, Do.rename);
  add(b, "rm", 3, 2, Do.rm);
  add(b, "rmdir", 3, 2, Do.rmdir);
  add(b, "stat", 1, 1, Do.stat, args => Quick.stat(args, "stat", 0));
  add(b, "statfs", 2, 2, Do.statfs);
  add(b, "symlink", 4, 3, Do.symlink);
  add(b, "truncate", 3, 2, Do.truncate);
  add(b, "unlink", 2, 1, Do.unlink);
  add(b, "utimes", 4, 3, Do.utimes);
  add(b, "write", 6, 5, Do.write);
  add(b, "writeFile", 4, 3, Do.writeFile, args => Quick.writeFile(args, 0o1101));
  add(b, "writev", 4, 3, Do.writev);
  addWaiting(b, "watch", 3, watch, null);
  addWaiting(b, "watchFile", 3, watchFile, null);
  expose(b, "hasten", 1, (self, args) => void hasten(E.toObject(args.at(0))));
  expose(b, "readChunk", 4, (self, args) => !isTraced && (carryOut(Do.readChunk, new Args(args.base, 3), args.at(3)), true));
  expose(b, "assertEncodingValid", 1, (self, args) => void encodingOf(args.at(0), Encoding.Utf8));
  expose(b, "rmOptionsForTesting", 2, (self, args) => removalForTesting(args));
  expose(b, "stringToFlagsForTesting", 1, (self, args) => flagsOf(args.at(0), 0));
  expose(b, "createMemfdForTesting", 1, (self, args) => newMemoryFile(args.at(0)));
  return b;
}

"use dough";
// What `bun build --compile` has put into this executable
import { latin1, Path, sys } from "dough";
import { textOfUtf8 } from "../../bun/rust/texts.ts";
import * as Disk from "../../bun/sys/disk.ts";
import { Op } from "../../bun/sys/errands.ts";
import type { Errand } from "../../bun/sys/errands.ts";
import * as E from "../index.ts";
import type { JS, JSObject } from "../index.ts";
import { compiled, forgetTable } from "./compiled.ts";
import { expose, join } from "./system.ts";

export class Carried {
  constructor(
    /** As they are read from the file */
    readonly bytes: Lasting<Uint8Array>,
    readonly isLatin1: boolean,
    readonly loader: string,
    /** In `Bun.embeddedFiles` */
    readonly listedAs: string | null,
    /** Of `--bytecode` */
    readonly code: Lasting<Uint8Array>,
  ) {}

  get text(): string {
    return this.isLatin1 ? latin1(this.bytes) : textOfUtf8(this.bytes);
  }
}

export const carried = new Map<string, Carried>();

export const enum Held {
  Nothing,
  File,
  Directory,
  /** Of what is compiled: it can only be asked about. */
  Source,
  Sources,
}

/** tools/from-rust/configs/bun/carried.rs */
export const held = {
  mayBe: (path: string): boolean => false,
  kind: (path: string): Held => Held.Nothing,
  data: (path: string): string | null => null,
  written: (path: string): string | null => null,
  names: (path: string, goesDown: boolean): string[] | null => null,
  facts: (path: string): BigInt64Array | null => null,
  before: (deed: string, path: string, other: string, how: int): int => 1,
  after: (deed: string, path: string, other: string, how: int, result: int): int => result,
};

export const heldAt = (path: string): Held => (carried.size > 0 ? held.kind(path) : Held.Nothing);
export const isInside = (path: string): boolean => carried.size > 0 && path.startsWith("/$bunfs/");

export function dataAt(path: string): Carried | undefined {
  return carried.size > 0 ? carried.get(held.data(path) ?? "") : undefined;
}

/** The working directory, if it is one of these. The system does not know. */
export const entered = { directory: null as string | null };

export function fromEntered(path: string): string {
  const isWhole = entered.directory === null || path === "" || path.startsWith("/");
  const whole = isWhole ? path : join(entered.directory!, path) + (path.endsWith("/") ? "/" : "");
  return isInside(whole) ? (held.written(whole) ?? whole) : whole;
}

/** If not, it is all up to the system. */
export const isNear = (path: JS): boolean =>
  carried.size > 0 && typeof path !== "number" && (typeof path !== "string" || entered.directory !== null || held.mayBe(path));

function deedOf(e: Errand): string {
  switch (e.op) {
    case Op.ChangeMode:
    case Op.ChangeOwner:
    case Op.ChangeTimes:
      return "c";
    case Op.Resize:
      return "z";
    case Op.Unlink:
      return "u";
    case Op.RemoveDirectory:
      return "d";
    case Op.RemoveAll:
      return "x";
    case Op.Rename:
      return "r";
    case Op.Link:
      return "l";
    case Op.Symlink:
      return "s";
    case Op.Copy:
      return "y";
    case Op.CopyTree:
      return "Y";
    case Op.Make:
      return "m";
    case Op.MakeAll:
      return "M";
    case Op.Open:
    case Op.WriteFile:
      return "o";
    case Op.MakeTemporary:
      return "t";
    default:
      return " ";
  }
}

/** An error, or 1 */
export const toWrite = (path: string): int => (carried.size > 0 ? held.before("w", path, "", 0) : 1);
export const noteWritten = (path: string): void => void (carried.size > 0 && held.after("w", path, "", 0, 0));
export const noteProcess = (): void => void (carried.size > 0 && held.before("p", "", "", 0));

/** Nothing in here can be changed. If that is what `e` is about, it has its result. */
export function isSettled(e: Errand): boolean {
  if (carried.size === 0 || e.fd >= 0) return false;
  const facts = e.op === Op.Describe ? held.facts(e.path) : null, outcome = facts !== null ? 0 : held.before(deedOf(e), e.path, e.other, e.how);
  if (facts !== null) e.facts = facts;
  if (outcome < 1) e.result = outcome;
  return outcome < 1;
}

/** The system has done it. */
export function takeNote(e: Errand): void {
  if (carried.size === 0 || e.fd >= 0) return;
  const told = held.after(deedOf(e), e.path, e.other, e.how, Math.min(e.result, 0));
  if (told < 0) e.result = told;
}

const written = new Map<Carried, string>();

/** Where the system finds something like it to read */
export function toRead(path: string): string {
  const file = dataAt(path);
  if (file === undefined) return heldAt(path) === Held.Directory ? "/proc/self/fd" : path;
  const known = written.get(file);
  if (known !== undefined) return known;
  const made = sys.newMemoryFile(Path.of("carried")!, 1);
  if (typeof made === "number") return path;
  const fd = made.release();
  Disk.writeAllTo(fd, file.bytes);
  written.set(file, "/proc/self/fd/" + fd);
  return "/proc/self/fd/" + fd;
}

export function listCarried(path: string, goesDown: boolean): Disk.Listing | null {
  const names = carried.size > 0 ? held.names(path, goesDown) : null;
  if (names === null) return null;
  const found = Disk.toList(path, [""]);
  for (const each of names) {
    const name = each.endsWith("/") ? each.slice(0, -1) : each, slash = name.lastIndexOf("/"), below = name.slice(0, Math.max(slash, 0));
    if (!found.below.includes(below)) found.below.push(below);
    found.names.push(name.slice(slash + 1));
    found.kinds.push(name === each ? 8 : 4);
    found.places.push(found.below.indexOf(below));
  }
  return found;
}

export const isStandalone = (): boolean => carried.size > 0 && !compiled.runsInPlace;

export function exposeCarried(binding: JSObject): void {
  binding.append("isStandalone", isStandalone(), E.P.All);
  expose(binding, "programFile", 0, () => (compiled.executable === "" ? undefined : E.arrayOf([compiled.executable, compiled.typed])));
  expose(binding, "isCompiled", 0, () => compiled.main !== "");
  expose(binding, "forgetCompiled", 0, () => void forgetTable());
  expose(binding, "foreseesPlugins", 0, () => compiled.main === "" || compiled.namesPlugin || compiled.runsInPlace || compiled.loadsOtherCode);
  expose(binding, "listedFiles", 0, () => E.arrayOf([...carried].filter(([, file]) => file.listedAs !== null).map<JS>(([path]) => path)));
  expose(binding, "listedAs", 1, (self, args) => carried.get(E.toStr(args.at(0)))?.listedAs);
}

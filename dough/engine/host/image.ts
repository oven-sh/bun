"use dough";
// What the host has to do so that there can be an image. See ../image.ts.
import { contact, EMPTY, excused, forbidContact, getenv, pathOfProgram } from "dough";
import * as E from "../index.ts";
import { compiled } from "./compiled.ts";
import { JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { carried } from "./carried.ts";
import { aboutEntry, aboutText, isRegularFile } from "./facts.ts";
import { extensionOf, join } from "./system.ts";
import { Program, translated } from "./translated.ts";
import { envFiles } from "./variables.ts";

/** The answer is a primitive value. */
function asks(f: JS): void {
  E.standInFor(f, (self, args) => {
    if (args.some(v => v instanceof E.Unknown || v instanceof JSObject)) return EMPTY;
    const ask = (): JS => E.callWith(f, undefined, args);
    const answer = excused(ask);
    E.countOn((f as E.NativeFunction).name, () => ask() === answer);
    return answer;
  });
}

/** They say themselves what they go by. */
const LOADING = "builtin resolve resolveFor keyOfBuiltin mainModule mainPath shownMain kindOf";
/** They go by their arguments alone. */
const PURE = "encode encodeInto decode utf8Length isUtf8 isAscii compareBytes findBytes hasOneByteUnits namedKeys privateName";

/** See `goodForAll`, and tools/image.ts. */
export const GOOD_FOR_ALL = E.isForAll ? (getenv("DOUGH_GOOD") ?? "") : "";

/** Which of the standard descriptors are terminals is made up. With 8, the question is where the image ends. */
const isTerminal = (fd: int): boolean => ((Number(getenv("DOUGH_TERMINALS")) >> fd) & 1) !== 0;

function standInForTerminals(isatty: JS): void {
  E.standInFor(isatty, (self, args) => {
    const fd = [0, 1, 2].findIndex(each => each === args.at(0));
    if (fd < 0 || getenv("DOUGH_TERMINALS") === "8") return EMPTY;
    const is = isTerminal(fd);
    E.imaging.terminals = (E.imaging.terminals | ((is ? 9 : 1) << fd)) >>> 0;
    E.countOn("isatty", () => E.imaging.isOn || E.callWith(isatty, undefined, args) === is);
    return is;
  });
}

let kindOf: JS = undefined;
let sizeOf: JS = undefined;

/** `process.stdout` or `process.stderr` as it is for a pipe. For a file it has less. */
class Output extends E.Makeshift {
  constructor(
    private readonly stream: JSObject,
    private readonly state: JS,
    private readonly fd: JS,
  ) {
    super();
  }

  shows(key: E.Key): boolean {
    return key === "_handle" || key === E.symAsyncIterator || (key === "_writableState" && !E.frames[E.vm.depth]!.code.source.isInternal);
  }

  isAlike(): boolean {
    return true;
  }

  putRight(): void {
    if (E.call1(kindOf, undefined, this.fd) !== 0) return;
    for (const key of ["_handle", E.symAsyncIterator] as E.Key[]) this.stream.delete(key);
    E.toObject(this.state).setProp("autoDestroy", true);
  }
}

/** From the first to the last call that js/stdio.js makes for it */
function standInForBeginOfOutput(b: JSObject): void {
  kindOf = b.getProp("kindOfStandard");
  sizeOf = b.getProp("windowSize");
  E.standInFor(kindOf, (self, args) => (args.at(0) === 0 ? EMPTY : ((E.imaging.isHostOnly = true), 1)));
  E.standInFor(sizeOf, () => (E.imaging.isHostOnly ? E.arrayOf([80, 24]) : EMPTY));
}

export function standInForOutput(stopBuffering: JS): void {
  E.standInFor(stopBuffering, (self, args) => {
    const stream = E.toObject(args.at(1)), fd = args.at(2);
    const size = (i: int): JS => {
      const both = E.call1(sizeOf, undefined, fd);
      return both === undefined ? undefined : E.getIndex(E.toObject(both), i);
    };
    E.imaging.isHostOnly = false;
    if (!isTerminal(fd === 1 ? 1 : 2)) E.isOnlyFor(stream, new Output(stream, stream.getProp("_writableState"), fd));
    else if (!["columns", "rows"].every((key, i) => E.canHide(stream, key, E.unknown(80 - 56 * i, E.Sample.Close, () => size(i)), false))) E.refuse("it is an odd terminal");
    return E.deed(() => E.callWith(stopBuffering, undefined, args));
  });
}

/** What is in the image is neither looked for there nor put there. */
function standInForCompileCache(enable: JS): void {
  E.standInFor(enable, (self, args) => {
    if (E.ahead.now !== null || args.some(v => v instanceof JSObject || v instanceof E.Unknown) || getenv("NODE_DEBUG_NATIVE") !== undefined) return EMPTY;
    return E.deed(() => E.callWith(enable, undefined, args));
  });
}

export function standInForBinding(b: JSObject): void {
  for (const name of LOADING.split(" ")) E.permitted.set(b.getProp(E.keyOfString(name)), true);
  E.permitted.set(E.getV(b.getProp("builtin"), "toKeep"), true);
  for (const name of ["net", "events", "streams", "urls", "zlib"] as Atom[]) {
    const make = b.getProp(name);
    let made: JS = undefined;
    E.standInFor(make, () => (made ??= E.ahead.now !== null ? E.want("binding " + name) : E.callWith(make, undefined, [])));
  }
  for (const name of PURE.split(" ")) E.permitted.set(b.getProp(E.keyOfString(name)), false);
  asks(b.getProp("countOfProcessors"));
  E.standInFor(b.getProp("listLater"), (self, args) => (compiled.main === "" ? EMPTY : E.unknownThings(args[0])));
  standInForTerminals(b.getProp("isatty"));
  standInForBeginOfOutput(b);
  for (const name of ["ppid", "getuid", "geteuid", "getgid", "getegid"] as Atom[]) {
    const f = b.getProp(name);
    E.standInFor(f, () => E.unknown(excused<JS>(() => E.call0(f, undefined)), name === "ppid" ? E.Sample.Typed : E.Sample.Likely, () => E.call0(f, undefined)));
  }
  const link = b.getProp("readlink"), kernel = b.getProp("aboutKernel");
  E.ignored.add(b);
  for (const f of [b.getProp("cwd"), b.getProp("existingCwd")]) {
    E.standInFor(f, () => E.unknown(excused<JS>(() => E.callWith(f, undefined, [])), E.Sample.Close, () => E.callWith(f, undefined, [])));
  }
  E.standInFor(link, (self, args) => (args.at(0) === "/proc/self" ? E.unknown("1", E.Sample.Typed, () => E.callWith(link, undefined, args)) : EMPTY));
  E.standInFor(kernel, (self, args) => E.unknown(excused<JS>(() => E.callWith(kernel, undefined, args)), E.Sample.Likely, () => E.callWith(kernel, undefined, args)));
  standInForCompileCache(b.getProp("enableCompileCache"));
  for (const name of ["watchSignal", "hangBell", "setBlocking"] as Atom[]) {
    const f = b.getProp(name);
    E.standInFor(f, (self, args) => E.deed(() => E.callWith(f, undefined, args)));
  }
  for (const name of ["runScript", "whenAskedFor"] as Atom[]) E.patient.add(b.getProp(name));
  for (const name of ["now", "performanceNow", "nanoseconds", "wallClock", "timeOrigin"] as Atom[]) E.varies(b.getProp(name));
}

export function standInForPaths(path: JSObject): void {
  for (const name of ["resolve", "relative"] as Atom[]) {
    const f = path.getProp(name);
    E.standInFor(f, (self, args) => {
      const absolute = args.filter(v => typeof v === "string" && v.startsWith("/")).length;
      if (absolute >= (name === "resolve" ? 1 : 2) || !args.every(v => typeof v === "string")) return EMPTY;
      return E.unknown(excused<JS>(() => E.callWith(f, undefined, args)), E.Sample.Close, () => E.callWith(f, undefined, args));
    });
  }
}

function isPath(v: JS): v is string {
  return typeof v === "string" && v.startsWith("/") && v.length < 4096;
}

function isUtf8(v: JS): boolean {
  return v === "utf8" || v === "utf-8";
}

function isLenient(options: JS): boolean {
  if (!E.isOrdinary(options) || options.shape.proto !== E.realm.objectProto || options.has("bigint")) return false;
  if (E.ahead.now !== null) E.reads(options, "bigint");
  return options.getOwn("throwIfNoEntry").value === false;
}

export function standInForFiles(fs: JSObject): void {
  const read = fs.getProp("readFileSync"), exists = fs.getProp("existsSync");
  E.standInFor(read, (self, args) => {
    const path = args.at(0);
    if (args.length !== 2 || !isUtf8(args[1])) return EMPTY;
    const text = (of: JS): JS => (typeof of === "string" && isRegularFile(of) ? E.callWith(read, undefined, [of, "utf8"]) : E.throwType(""));
    if (isPath(path)) return aboutText("c", path, () => E.attempt<JS>(() => text(path), () => null) as string | null) ?? EMPTY;
    return typeof path === "string" || path instanceof E.Unknown ? E.unknown("", E.Sample.Typed, () => text(E.found(path))) : EMPTY;
  });
  E.standInFor(exists, (self, args) => {
    const path = args.at(0);
    return isPath(path) ? aboutEntry<boolean>("x", path, true, () => E.callWith(exists, undefined, [path]) === true) : EMPTY;
  });
  for (const name of ["statSync", "lstatSync"] as Atom[]) {
    const f = fs.getProp(name);
    E.standInFor(f, (self, args) => {
      const path = args.at(0);
      if (!isPath(path) || !isLenient(args.at(1))) return EMPTY;
      const lenient = new E.PlainObject(E.rootShape(null), 1);
      lenient.append("throwIfNoEntry", false, E.P.All);
      const isMissing = (): boolean => E.attempt(() => E.callWith(f, undefined, [path, lenient]) === undefined, () => false);
      return aboutEntry<boolean>(name, path, true, isMissing) ? undefined : EMPTY;
    });
  }
}

/** And not of a flag, a command or a script */
function isNameOfFile(word: string): boolean {
  return !word.startsWith("-") && (word.includes("/") || [".js", ".cjs", ".mjs", ".jsx", ".ts", ".cts", ".mts", ".tsx"].includes(extensionOf(word)));
}

/** What is translated looks at the command once there is a process to stay. Until then tools/image.ts tells what it has come to in another one. */
export function lookAtCommand(): Program | null {
  const look = translated.command;
  if (look === null || !E.imaging.isOn) return look?.() ?? null;
  const told = getenv("DOUGH_PROGRAM") ?? (contact(), "");
  excused(() => translated.carry());
  return Program.from(told.slice(told.indexOf(" ") + 1), process.argv.slice(process.argv.length - (parseInt(told) | 0)));
}

export function tellProgram(): never {
  forbidContact(0);
  const program = translated.command?.() ?? null;
  if (program?.code === null) process.stdout.write(program!.words.length + " " + program!.spelled());
  process.exit(0);
}

function wordsFor(spelled: string): string[] | null {
  "use alone";
  const now = translated.command!();
  if (now === null || now.code !== null || now.spelled() !== spelled || translated.isWatching || translated.mustTranspile) return null;
  envFiles.loaded = now.variables.slice();
  return now.words.slice();
}

/** `given` arguments follow the name of the program. */
export function expectCommand(self: string, path: string, given: int, spelled: string | null): void {
  const words = process.argv.slice(2, process.argv.length - given);
  const named = words.length === 0 ? "" : join(excused(() => process.cwd()), words[words.length - 1]);
  E.standInForLanguage();
  E.setArguments([self, path].concat(process.argv.slice(2 + words.length)));
  E.imaging.word = words.length;
  E.countOn("the command", () => {
    const now = process.argv.slice(2);
    const last = words.length - 1;
    if (now.length <= last || words.some((w, i) => i < last && w !== now[i]) || (carried.size === 0 && pathOfProgram() !== self)) return false;
    if (last >= 0 && now[last] !== words[last] && !isNameOfFile(now[last])) return false;
    if (last >= 0 && join(now[last].startsWith("/") ? "/" : process.cwd(), now[last]) !== named) return false;
    const rest = spelled === null ? now.slice(words.length) : wordsFor(spelled);
    E.setArguments([self, path].concat(rest ?? []));
    return rest !== null;
  });
}

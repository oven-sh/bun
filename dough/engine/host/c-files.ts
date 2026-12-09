"use dough";
// `import "./x.c"` and `bun x.c`: finds what has been compiled, or has it compiled. ffi.ts loads it. See bun/cc/own/module.ts.
import { bringInPages, countIsolates, environment, errorOf, getenv, handOver, hasTools, int, latin1, load16, load32 } from "dough";
import { Path, pathOfProgram, store64, sys, u64 } from "dough";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { isMainThread } from "node:worker_threads";
import type { Common } from "../../bun/cc/own/common.ts";
import { digestOf, stampOf, sumOf } from "../../bun/cc/own/stamps.ts";
import * as Disk from "../../bun/sys/disk.ts";
import * as E from "../index.ts";
import { ageOf, safePlace, succeeds } from "../tier-places.ts";
import { placeOfGuests, unlike } from "./guest-places.ts";
import { run } from "./rehearsals.ts";
import { utf8 } from "./net/shared.ts";
import { compilerOfC } from "./translated.ts";
import type { MadeOfC } from "./translated.ts";

const MARK = "bun c ";
const DAY = 86400e3;
const MISSING = "The C compiler is not available in this build";

export class Export {
  constructor(
    readonly name: string,
    readonly place: int,
    /** The result and the parameters, as `ValueType` from a on, and a dot if more may follow */
    readonly letters: string,
  ) {}

  get usesNapi(): boolean {
    return this.letters.includes("o") || this.letters.includes("p");
  }
}

function isMadeOf(word: string, letters: string, most: int): boolean {
  return word !== "" && word.length <= most && word.split("").every(it => letters.includes(it));
}

const placeIn = (word: string): int => (isMadeOf(word, "0123456789", 10) ? int(Number(word)) : -1);

export class Compiled {
  name = "";
  /** It names what is in no library of the system. */
  isOpen = false;
  /** By names, or by way of a library */
  mayReachOut = false;
  toImport = 0;
  toRun = 0;
  /** Libraries, which are looked for next to it first */
  beside: string[] = [];
  readonly exports: Export[] = [];
  /** If it is in no file: see bun/cc/own/live.ts */
  base: u64 = 0n;

  constructor(
    readonly bytes: Lasting<Uint8Array>,
    /** Where these are, or "" */
    public file: string,
    /** If the process has not loaded what it lacks either */
    readonly lacks: Complaint | null = null,
  ) {}

  /** The entry point of a bundle */
  get isProgram(): boolean {
    return this.bytes[this.bytes.length - 1] !== 48;
  }

  /** False if it is damaged */
  read(): boolean {
    const end = this.bytes.length - 11;
    const lines = latin1(this.bytes.subarray(Math.max(end - load32(this.bytes, end), 0), end)).split("\n");
    const head = lines[0].split(" ");
    if (lines.length < 2 || head.length !== 4 || !isMadeOf(head[0], "0123456789abcdef", 32)) return false;
    [this.name, this.isOpen, this.toImport, this.toRun] = [head[0], head[1] === "1", placeIn(head[2]), placeIn(head[3])];
    this.mayReachOut = head[1] !== "0";
    this.beside = lines[1].split(":").filter(it => it !== "");
    return this.readExports(lines.slice(2)) && this.toImport > 0 && (this.toRun > 0 || (this.toRun === 0 && this.export("main") === null));
  }

  readExports(lines: string[]): boolean {
    for (const words of lines.map(line => line.split(" "))) {
      if (words.length !== 3 || !isMadeOf(words[1].replace(".", ""), "abcdefghijklmnopqr", 65536) || placeIn(words[0]) < 0) return false;
      this.exports.push(new Export(words[2], placeIn(words[0]), words[1]));
    }
    return true;
  }

  export(name: string): Export | null {
    return this.exports.find(it => it.name === name) ?? null;
  }
}

export class Complaint {
  constructor(
    readonly message: string,
    readonly path: string = "",
    readonly line: number = 0,
    readonly column: number = 0,
    readonly lineText: string = "",
  ) {}
}

export function isCompiled(bytes: Uint8Array): boolean {
  return bytes.length > 64 && bytes[0] === 0x7f && latin1(bytes.subarray(bytes.length - 7, bytes.length - 1)) === MARK;
}

function described(bytes: Lasting<Uint8Array>, file: string, lacks: Complaint | null = null): Compiled | Complaint {
  const it = new Compiled(bytes, file, lacks);
  return it.read() ? it : new Complaint("the compiled C code is damaged, or for another platform or version of Bun");
}

function contentsOf(path: string): Lasting<Uint8Array> | int {
  const opened = Disk.open(path, 0, 0);
  if (typeof opened === "number") return opened;
  using fd = opened;
  return Disk.readAll<Lasting<Uint8Array>>(fd, 2 ** 31, few => few.slice(), many => many);
}

function stampAt(path: string): string {
  let stamp = "";
  succeeds(() => {
    const it = statSync(path, { throwIfNoEntry: false });
    stamp = it === undefined ? "" : stampOf(it);
  });
  return stamp;
}

/** What follows so many words */
function pathIn(line: string, words: int): string {
  let at = 0;
  for (let i = 0; i < words; i++) at = line.indexOf(" ", at) + 1;
  return line.slice(at).replaceAll("\0", "\n");
}

function holds(line: string): boolean {
  const mode = line.startsWith("missed ") ? Disk.modeAt(pathIn(line, 1), true) : 0;
  if (mode !== 0) return mode < 0 || Disk.isDirectory(mode);
  const words = line.split(" ");
  if (words[0] === "found") return stampAt(pathIn(line, 2)) === words[1];
  if (words[0] === "seen") {
    const all = contentsOf(pathIn(line, 2));
    return typeof all !== "number" && sumOf(all) === words[1];
  }
  if (words[0] !== "read") return false;
  if (stampAt(pathIn(line, 3)) === words[2]) return true;
  const now = contentsOf(pathIn(line, 3));
  return typeof now !== "number" && digestOf(now) === words[1];
}

function tellWhatIsRead(lines: string[], watch: (path: string) => void): void {
  for (const line of lines) if (line.startsWith("read ") || line.startsWith("seen ")) watch(pathIn(line, line.startsWith("read ") ? 3 : 2));
}

class Known {
  constructor(
    readonly compiled: Compiled,
    readonly lines: string[],
  ) {}
}

/** By key */
const known = new Map<string, Known>();

/** The first line has a digest of the others, the second the name of the library and its digest. So nothing has to be on the disk at once. */
function recall(place: string, key: string): Known | null {
  const read = contentsOf(place + "/c-" + key);
  const start = typeof read === "number" ? -1 : read.indexOf(10);
  if (typeof read === "number" || start < 0 || latin1(read.subarray(0, start)) !== E.digestOfUtf8(read.subarray(start + 1))) return null;
  const [made, ...lines] = Disk.textOf(read.subarray(start + 1)).split("\n");
  if (!lines.every(holds)) return null;
  const [name, digest] = made.split(" ");
  const bytes = contentsOf(place + "/" + name);
  const found = typeof bytes === "number" || E.digestOfUtf8(bytes) !== digest ? null : described(bytes, place + "/" + name);
  return found instanceof Compiled ? new Known(found, lines) : null;
}

function put(path: string, parts: Lasting<Uint8Array>[], mode: int = 0o700): void {
  const first = unlike(path);
  const fd = openSync(first, 0o2000301, mode);
  const isWritten = succeeds(() => {
    for (const it of parts) for (let n = 0; n < it.length; ) n += writeSync(fd, it, n, it.length - n, null);
  });
  closeSync(fd);
  if (isWritten) renameSync(first, path);
  else unlinkSync(first);
}

/** What is still wanted is made again. */
function sweep(place: string): void {
  for (const { name } of readdirSync(place, { withFileTypes: true }))
    if (name.startsWith("c-") && ageOf(place + "/" + name) > 30 * DAY) Disk.removeAll(place + "/" + name);
}

function keep(place: string, key: string, compiled: Compiled, about: string): void {
  const [name, pointer] = ["c-" + compiled.name + ".so", place + "/c-" + key];
  const before = contentsOf(pointer);
  const rest = name + " " + E.digestOfUtf8(compiled.bytes) + "\n" + about;
  const isKept = succeeds(() => {
    put(place + "/" + name, [compiled.bytes]);
    put(pointer, [utf8(E.digest(rest) + "\n" + rest)]);
  });
  const former = typeof before === "number" ? name : (latin1(before).split("\n").at(1) ?? name).split(" ")[0];
  if (former !== name && !former.includes("/")) succeeds(() => unlinkSync(place + "/" + former));
  if (compiled.name.endsWith("00")) succeeds(() => sweep(place));
  if (isKept) compiled.file = place + "/" + name;
}

function compileApart(path: string, contents: Lasting<Uint8Array> | null, key: string, level: string, how: string, request: string): MadeOfC {
  const fresh = unlike((placeOfGuests() ?? getenv("TMPDIR") ?? "/tmp") + "/c-");
  const place = succeeds(() => mkdirSync(fresh, 0o700)) ? safePlace(fresh) : "";
  if (place === "") return { file: null, about: "wrong 0 0 \n\nThere is no directory in which to compile C" };
  const out = place + "/out";
  const words = [pathOfProgram(), "cc", "--for-bun", path, key, level, how, out, request];
  try {
    if (contents !== null) put(out + ".c", [contents]);
    const code = run(contents === null ? words : [...words, out + ".c"], "/dev/null", [...environment(), "BUN_BE_BUN=1"]);
    if (code !== 0) return { file: null, about: "wrong 0 0 \n\n" + MISSING };
    return { file: existsSync(out) ? readFileSync(out) : null, about: readFileSync(out + ".about", "utf8") };
  } finally {
    Disk.removeAll(place);
  }
}

function complaintIn(lines: string[]): Complaint {
  const at = lines.findIndex(line => line.startsWith("wrong "));
  const words = lines[at].split(" ");
  return new Complaint(lines.slice(at + 2).join("\n"), pathIn(lines[at], 3), Number(words[1]), Number(words[2]), lines[at + 1]);
}

function keyFor(path: string, contents: Uint8Array | null, how: How, request = ""): string {
  const places = [getenv("C_INCLUDE_PATH") ?? "", getenv("LIBRARY_PATH") ?? ""].join("\0");
  const given = (how === How.Bundled ? "for a bundle " : "") + (contents === null ? "" : digestOf(contents));
  const here = places.length > 1 || !path.startsWith("/") ? process.cwd() : "";
  return digestOf(utf8([stampAt(pathOfProgram()), path, given, places, here, request].join("\0")));
}

export const enum How {
  Imported,
  Run,
  Bundled,
  /** What has been found could not be loaded. */
  Again,
}

/** The latest complaint, for who asks again at once */
let refused: Complaint | null = null;

function refusal(lines: string[], watch: (path: string) => void): Complaint {
  const complaint = complaintIn(lines);
  tellWhatIsRead(lines, watch);
  if (complaint.path !== "") watch(complaint.path);
  return complaint;
}

/** Files that this process runs while they are being compiled */
export abstract class Live {
  /** Of all threads, the latest first: where each is, and its description */
  abstract all(launcher: Compiled): [u64, string][];
  /** `compile` says whether something has come of it. Where it is, or zero */
  abstract add(launcher: Compiled, compile: (common: Common) => boolean): u64;
}

function knownFrom(base: u64, launcher: Compiled, description: string): Known {
  const lines = description.split("\n");
  const it = new Compiled(launcher.bytes, launcher.file);
  it.base = base;
  it.toImport = launcher.export("live_import")!.place;
  it.readExports(lines.slice(1, lines.indexOf("")));
  return new Known(it, lines.slice(lines.indexOf("") + 1));
}

function addedBefore(place: string, key: string, live: Live): Known | null {
  const launcher = launcherIn(place, null);
  for (const [base, description] of launcher === null ? [] : live.all(launcher)) {
    const it = description.startsWith(key) ? knownFrom(base, launcher!, description) : null;
    if (it?.lines.every(holds) === true) return it;
  }
  return null;
}

function addLive(path: string, request: string, place: string, key: string, live: Live): Known | string[] | null {
  const compiler = compilerOfC.live;
  const isFound = path.startsWith("/") || request !== "";
  const launcher = compiler === null || countIsolates() > 0 || !isFound ? null : launcherIn(place, compiler.launcher);
  if (launcher === null) return null;
  const given = ["C_INCLUDE_PATH", "LIBRARY_PATH", "DOUGH_THREADS"].filter(it => getenv(it) !== undefined).map(it => it + "=" + getenv(it));
  let [description, wrong] = ["", ""];
  bringInPages(".c");
  const base = live.add(launcher, common => {
    const words = [pathOfProgram(), "cc", "--go-on", path, `${common.base}`, `${common.processors}`, request];
    const made = compiler!.toImport(path, request, key, common, words, [...given, "BUN_BE_BUN=1", "DOUGH_CACHE=" + place]);
    description = made?.file == null ? "" : Disk.textOf(made.file);
    wrong = made?.about ?? "";
    return description !== "";
  });
  return base !== 0n ? knownFrom(base, launcher, description) : wrong !== "" ? wrong.split("\n") : null;
}

export function compiledFrom(
  path: string,
  contents: Lasting<Uint8Array> | null,
  how: How,
  watch: (path: string) => void,
  live: Live | null = null,
  request = "",
): Compiled | Complaint {
  if (contents !== null && isCompiled(contents)) return described(contents, "");
  const [former, key, place] = [refused, keyFor(path, contents, how, request), placeOfGuests()];
  refused = null;
  if (former !== null) return former;
  const here = known.get(key) ?? (isMainThread || place === null || live === null || request !== "" ? null : addedBefore(place, key, live));
  const found = how === How.Again ? null : here?.lines.every(holds) === true ? here : place === null ? null : recall(place, key);
  if (found != null) return known.set(key, found), tellWhatIsRead(found.lines, watch), found.compiled;
  if (contents === null && request === "") {
    const start = Disk.readRegular(path, 0, 1, true);
    if (typeof start === "number") return new Complaint(errorOf(start, "open", path).code + ' reading "' + path + '"');
    const all = start.length > 0 && start[0] === 0x7f ? contentsOf(path) : 0;
    if (typeof all !== "number" && isCompiled(all)) return described(all, "");
  }
  if (!hasTools()) return new Complaint(MISSING);
  const added = live === null || place === null || contents !== null || how !== How.Imported ? null : addLive(path, request, place, key, live);
  if (added instanceof Known && request !== "") return added.compiled;
  if (added instanceof Known) return known.set(key, added), tellWhatIsRead(added.lines, watch), added.compiled;
  if (added !== null) return refusal(added, watch);
  const wish = how === How.Run ? "run" : how === How.Bundled ? "elsewhere" : "";
  const compile = (words: string): MadeOfC => (compilerOfC.run ?? compileApart)(path, contents, key, "-O2", words, request);
  const first = compile(wish);
  // The process may have loaded it.
  const lacks = first.file === null && first.about.includes('\nundefined symbol "') ? complaintIn(first.about.split("\n")) : null;
  const mayBeFound = how !== How.Bundled || lacks?.message.includes("could not load") === true;
  const made = lacks !== null && mayBeFound ? compile(wish + " open") : first;
  const lines = made.about.split("\n");
  if (made.file === null) return refusal(lines, watch);
  tellWhatIsRead(lines, watch);
  const compiled = described(made.file, "", lacks);
  if (compiled instanceof Complaint) return compiled;
  if (place !== null) keep(place, key, compiled, made.about);
  known.set(key, new Known(compiled, lines));
  return compiled;
}

/** Those that the loader does not read */
function dropNames(file: Uint8Array): void {
  for (let i = 1, at = load32(file, 40) + 64; i < load16(file, 60); i++, at += 64)
    if (load32(file, at + 4) <= 3 && (file[at + 8] & 2) === 0) file.fill(0, load32(file, at + 24), load32(file, at + 24) + load32(file, at + 32));
  file.fill(0, 40, 48);
  file.fill(0, 60, 64);
}

/** `role` is the last byte: 0 for a library, 1 for an entry point, 2 if there is nothing else to run. */
export function compiledForBundle(path: string, contents: Lasting<Uint8Array>, role: u8, keepsNames: boolean): MadeOfC {
  const read: string[] = [];
  const found = compiledFrom(path, contents, How.Bundled, it => void read.push("read - - " + it));
  if (found instanceof Complaint) {
    return { file: null, about: [...read, `wrong ${found.line} ${found.column} ${found.path}`, found.lineText, found.message].join("\n") };
  }
  const file = found.bytes.slice();
  file[file.length - 1] = role === 48 && found.isProgram ? 49 : role;
  if (!keepsNames) dropNames(file);
  const isAlone = role === 50 && found.export("main")?.usesNapi === false;
  const isKept = isAlone || !(found.mayReachOut || found.exports.some(it => it.usesNapi));
  return { file, about: [...read, ...(isKept ? [["kept", ...found.exports.map(it => it.name)].join(" ")] : [])].join("\n") };
}

/** An executable that has nothing else to run becomes the program. What it has been is behind that, for `BUN_BE_BUN`: see support.c.txt. */
export function putAhead(executable: string, program: Lasting<Uint8Array>): void {
  const found = described(program, "");
  if (found instanceof Complaint || found.isOpen || found.beside.length > 0 || found.export("main")?.usesNapi !== false) return;
  const former = contentsOf(executable);
  if (typeof former === "number") return;
  const end: Lasting<Uint8Array> = new Uint8Array(16);
  store64(end, 0, u64(program.length));
  end.set(utf8("bun here"), 8);
  succeeds(() => put(executable, [program, former, end], 0o755));
}

const AT_FLAGS_OF_ELF = 48;

/** If there is one, it may not make code from now on. */
export function sealProgramAhead(executable: string): boolean {
  const end = Disk.readRegular(executable, int(statSync(executable, { throwIfNoEntry: true })!.size) - 8, 8, true);
  if (typeof end === "number" || latin1(end) !== "bun here") return false;
  const opened = sys.open(-100, Path.of(executable)!, 0o2000001, 0);
  if (typeof opened === "number") return true;
  using fd = opened;
  sys.writeAt(fd, new Uint8Array([1]), AT_FLAGS_OF_ELF);
  return true;
}

export const alone = { hasFailed: false };

function launcherIn(place: string, text: (() => string) | null): Compiled | null {
  // It asks for names without versions, and some of these libraries only answer to one.
  if (getenv("LD_PRELOAD")) return null;
  const path = "/$bun/launcher.c";
  const key = keyFor(path, null, How.Run);
  const found = known.get(key) ?? recall(place, key);
  if (found !== null) return known.set(key, found), found.compiled;
  if (text === null || pathOfProgram().startsWith("/proc/")) return null;
  const made = compilerOfC.run!(path, utf8(text()), key, "-O2", "run", "");
  const compiled = made.file === null ? null : described(made.file, "");
  if (compiled instanceof Compiled) keep(place, key, compiled, made.about);
  return compiled instanceof Compiled && compiled.file !== "" ? compiled : null;
}

/** For the next run */
function compileAhead(path: string, request: string, how: How): void {
  const mark = placeOfGuests() + "/c-" + keyFor(path, null, how, request) + ".busy";
  if (ageOf(mark) > 60e3) Disk.removeAll(mark);
  if (!succeeds(() => mkdirSync(mark, 0o700))) return;
  sys.setPriority(0, 0, 19);
  compiledFrom(path, null, how, () => {}, null, request);
  Disk.removeAll(mark);
}

export function serve(path: string, request: string, isImported: boolean, common: Common): void {
  if (request !== "" && !succeeds(() => process.chdir(request.slice(1, request.indexOf("\x1f"))))) return;
  bringInPages(".c");
  compilerOfC.live?.serve(path, request, isImported, common, () => compileAhead(path, request, isImported ? How.Imported : How.Run));
}

/** The launcher takes the place of this process, and another one serves. So many `args` are for Bun. It returns if that fails. */
type RunLive = (path: string, launcher: string, args: string[], forBun: int) => void;

function runWhileCompiling(path: string, words: string[], runLive: RunLive): void {
  const [place, live, key] = [placeOfGuests(), compilerOfC.live, keyFor(path, null, How.Run)];
  if (place === null || live === null) return;
  const found = recall(place, key);
  if (found !== null) return void known.set(key, found);
  // If nothing comes of it, the same command is run again.
  const given = process.argv.slice(2);
  const ahead = given.length - words.length;
  if (ahead < 1 || words.some((it, i) => it !== given[ahead + i]) || (given.join() + getenv("BUN_OPTIONS")).includes("--cwd")) return;
  const start = (Disk.modeAt(path, true) & 0o170000) === 0o100000 ? Disk.readRegular(path, 0, 1, true) : 0;
  const launcher = typeof start === "number" || start.includes(0x7f) ? null : launcherIn(place, live.launcher);
  if (launcher !== null) runLive(path, launcher.file, [pathOfProgram(), ...given.slice(0, ahead), path, ...words], ahead + 1);
}

/** It returns if the program needs the engine, or if there is an error to throw. `told`: by the launcher, which has given up */
export function runAlone(path: string, words: string[], told: string[] | null, runLive: RunLive): void {
  if (told === null && hasTools()) runWhileCompiling(path, words, runLive);
  if (told !== null && told.length > 2 && told[0].startsWith("wrong ")) return void ((refused = complaintIn(told)), (alone.hasFailed = true));
  const found = compiledFrom(path, null, How.Run, () => {});
  const main = found instanceof Complaint ? null : found.export("main");
  alone.hasFailed = main === null;
  if (found instanceof Complaint) refused = found;
  else if (main === null) refused = new Complaint('"' + path + '" has no main()');
  else if (!found.isOpen && found.file !== "" && !main.usesNapi) handOver(found.file, [path, ...words], environment());
}

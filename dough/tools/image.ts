// usage: image.ts host addition out [flags] program [arguments]     DOUGH_LOAD=out host [flags] program ...   starts where the program begins to depend on what is outside
// Both have been to fix-address.ts. Without an addition ("") it is DOUGH_IMAGE=out. The arguments are an example. See DESIGN.md, "Images".
// With `--` for the program, the host carries it. Without a program, out is the host with an image of itself. With DOUGH_STOP=itself, it is an executable that calls `preserve` when it sees fit.
import { spawnSync } from "node:child_process";
import { appendFileSync, closeSync, fstatSync, futimesSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { readableBy } from "./readable.ts";

const [host, addition, out, ...words] = process.argv.slice(2);
const isCarried = words[0] === "--", command = words.slice(Number(isCarried)), isForAll = words.length === 0;
const work = out + "." + process.pid;
const beginning = addition || (isForAll ? host : "");
let bytes = beginning === "" ? Buffer.alloc(0) : readFileSync(beginning);

/** From here on, it is the number of a module that cannot be loaded ahead of time. */
const MODULES = 2 ** 28 + 1;
const without: number[] = [];
const WITH_VALUE = ["-r", "--require", "--import", "--preload", "--conditions", "--title", "--env-file", "--console-depth"];
const program = isCarried ? -1 : command.findIndex((word, i) => !word.startsWith("-") && word !== "run" && !WITH_VALUE.includes(command[i - 1]));
const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;
const library = isForAll && isFile(host + ".abi") ? [host + ".abi", /^root=(.*)/m.exec(readFileSync(host + ".abi", "utf8"))![1]] : [];
const reads = process.env.DOUGH_READS ?? command.slice(0, program + 1).filter(isFile).flatMap(file => readableBy(file)).concat(library).join(":");

/** Values can get into the image. */
const ORDINARY = "PATH HOME USER LOGNAME SHELL PWD TMPDIR TERM COLORTERM LANG LC_ALL TZ NODE_ENV".split(" ").concat(process.env.DOUGH_LIKELY?.split(",") ?? []);
const ordinary = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("DOUGH_") || (!isForAll && ORDINARY.includes(name))));

function takeWhatWasAdded(): void {
  const all = readFileSync(work), follows = Number(all.readBigUInt64LE(all.length - 64));
  if (follows !== bytes.length || !all.subarray(0, follows).equals(bytes)) throw new Error("There can be no image: the program has written to it");
  bytes = all;
}

/** What is written in one piece is mapped by large pages, which is too much for the code of a host. As long as the file has the time that it names near its end, it has not been written again. */
function rewrite(): void {
  rmSync(work, { force: true });
  const piece = isForAll ? 2 ** 16 : bytes.length;
  for (let at = 0; at < bytes.length; at += piece) appendFileSync(work, bytes.subarray(at, at + piece), { mode: isForAll ? 0o755 : 0o644 });
  const time = Number(bytes.readBigUInt64LE(bytes.length - 16));
  utimesSync(work, time, time);
}

/** And from here on, that of a line of the plan. */
const LINES = MODULES + 65536;
const FOR_ALL = ("events process buffer path fs util os module url stream tty internal/stdio bun internal/web internal/messages internal/workers worker_threads http net crypto child_process " +
  "assert readline tls https perf_hooks async_hooks string_decoder timers fs/promises internal/whatwg-url internal/performance dns querystring internal/native internal/bindings internal/native-test bun:test " +
  "zlib vm v8 http2 dgram diagnostics_channel ws undici node-fetch bun:jsc bun:sqlite dns/promises internal/bun/stream.promises stream/web stream/consumers readline/promises punycode " +
  "internal/bun/util/inspect internal/bun/fs/streams internal/bun/process-internals internal/blob-files internal/bun/assert/assertion_error internal/spawn internal/sink internal/records " +
  "internal/bun/trace_events internal/loading internal/bun/shell internal/glob internal/hashers internal/table internal/bun/fs/watch internal/ipc internal/snapshots " +
  "domain internal/websocket internal/webcrypto internal/crypto-global internal/broadcasts internal/object-urls").split(" ").map(name => "node:" + name);
/** What these may call of the host while they are loaded, as it comes to the same for all commands */
const GOOD_FOR_ALL = "builtin whenAskedFor defer showValues privateName handlerProperty originalRequire newPaths newDeferring tickFor hastenClocks hastenBuffers hastenCrypto newSourceMapClass isReady commonJS " +
  "newTable newStringDecoder asyncContext graphFrameOfFrame environment guardEnvironment fs hasten newMap httpParser originalSetImmediate EventTarget newTests newConstants isToken toKeep kept sqlite " +
  "translated translatedForTests forTests mocking described bound classAt functionFor putViUtilities putModuleMockFunctions putMockFunctionUtilities dress";
if (isForAll) ordinary.DOUGH_GOOD ??= GOOD_FOR_ALL;
if (isForAll) delete ordinary.DOUGH_TIER;
if (isForAll) ordinary.DOUGH_CPU_WITHOUT ??= "avx2,vbmi,aes,wide,sha,avx512";
if (isCarried) ordinary.DOUGH_CPU_WITHOUT ??= "vbmi,wide,sha,avx512";
if (isForAll) ordinary.DOUGH_LATE ??= FOR_ALL.join();
const late = (process.env.DOUGH_LATE ?? "").split(",").filter(path => path.startsWith("/"));
const isByItself = process.env.DOUGH_STOP === "itself";
const isTriedOut = isForAll && !isByItself && process.env.DOUGH_TRIES_OUT !== "0";
let said = "";
/** Which of the descriptors 0 to 2 are taken to be terminals, and what the images so far have asked and heard */
let terminals = 0;
const made: number[] = [];
let mayNotFit = false;
/** By an attempt that was to find out something else */
let [isWritten, isExplored] = [false, false];
/** In instructions, and in bytes */
let [farthest, largest] = [0, 0];
const LITTLE = 8e3, LARGE = 20e6, reached = (): number => Number.parseInt(after("after ")[0] ?? "0");

/** What the host makes of the command, if that takes more than a look */
function tellProgram(): object {
  if ((program < 0 && !isCarried) || isByItself) return {};
  if (!isCarried && !isFile(command[program])) throw new Error("There can be no image: " + command[program] + " is not a file");
  const told = spawnSync(host, command, { env: { ...ordinary, DOUGH_PRESERVE: "3", DOUGH_PROGRAM: "?" }, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).stdout;
  return told === "" ? {} : { DOUGH_PROGRAM: told };
}
const told = tellProgram();

function settings(stop: number, plan: string[]): Record<string, string | undefined> {
  const how = { DOUGH_PRESERVE: "3", DOUGH_STOP: isByItself ? "itself" : String(stop), DOUGH_WITHOUT: without.join(), DOUGH_READS: reads, DOUGH_PLAN: plan.join("\n"), DOUGH_TERMINALS: String(terminals) };
  return { ...ordinary, ...told, ...how, ...(addition === "" ? {} : { DOUGH_LOAD: addition }) };
}

/** What trials are given that show which pages the program uses */
const uses = JSON.parse(process.env.DOUGH_USES ?? "[]") as { words: string[]; input: string; env: object }[];
delete ordinary.DOUGH_USES;
delete ordinary.DOUGH_UNUSED;

function runsForPages(): string[] {
  if (uses.length === 0 || (terminals & 7) !== 0 || process.arch !== "x64" || Bun.which("mkfifo") === null) return [];
  return [{ words: command }, ...uses.map((it, i) => ({ ...it, group: i + 1, env: { ...ordinary, ...it.env, DOUGH_ON_TRIAL: "1" } }))].map(it => JSON.stringify(it));
}

/** See `rewrite`. */
function giveItsTime(fd: number): void {
  const time = new BigUint64Array(1);
  readSync(fd, time, 0, 8, Math.max(fstatSync(fd).size - 16, 0));
  futimesSync(fd, Number(time[0]), Number(time[0]));
}

/** How far it has got, or 0 if it has stopped there. */
function attempt(stop: number, plan: string[]): number {
  const fd = openSync(work, "r+"), env = settings(stop, plan), asks = plan[0] === "?";
  const runs = runsForPages(), [by, ...given] = isTriedOut || runs.length > 0 ? [process.execPath, import.meta.dirname + "/first-pages.ts", host, JSON.stringify(env), ...runs] : [host, ...command];
  const run = spawnSync(by, given, { env: by === host ? env : process.env, stdio: ["ignore", "ignore", "pipe", fd], encoding: "utf8", timeout: 600_000, killSignal: "SIGKILL", maxBuffer: 1 << 28 });
  const isDone = asks ? run.status === 5 || run.status === 0 : stop > 0 && run.status === 0;
  isWritten = asks && run.status === 0;
  if (run.status === 0) giveItsTime(fd);
  closeSync(fd);
  said = (run.stderr ?? String(run.error)).trimEnd();
  const step = Number(/^outside (\d+)$/m.exec(said)?.[1]);
  if (!isDone && !(step > 1)) throw new Error("There can be no image: " + said + (run.signal ?? run.status));
  return isDone ? 0 : step;
}

const after = (word: string): string[] => said.split("\n").filter(line => line.startsWith(word)).map(line => line.slice(word.length));

let stop = 0;
const shared = new Set<string>(), skipped = new Set<string>(process.env.DOUGH_UNUSED?.match(/.+/g)), dropped = new Set<string>();
/** By path: with what it is loaded */
const members = new Map<string, string>();

const question = (roots: string[]): string[] => ["?", ...Object.entries({ late, root: roots, skip: [...skipped], drop: [...dropped], shared: [...shared].reverse() }).flatMap(([how, paths]) => paths.map(path => how + " " + path))];

/** What to load ahead of time, and how */
function explore(roots: string[]): string[] {
  for (let tries = 0, failures = 0; ; ) {
    const step = isExplored ? 0 : attempt(stop, question(roots));
    isExplored = false;
    if (step === 0) return after("plan ");
    const last = after("trying ").at(-1)!;
    if (step >= LINES - 1) (skipped.has(last) ? dropped : skipped).add(last);
    if (step >= LINES - 1 && ++failures > 30) return [];
    if (step >= LINES - 1) continue;
    if (step >= MODULES) without.push(step - MODULES);
    else if (++tries < 8) stop = step;
    else throw new Error("There can be no image: the program does something else each time");
  }
}

/** What several need is tried by itself. */
function makePlan(): string[] {
  let plan: string[] = [];
  for (let round = 0, before = -1; round < 5 && shared.size > before; round++) {
    before = shared.size;
    plan = explore(plan.map(line => line.slice(line.indexOf(" ") + 1)).filter(path => !shared.has(path)));
    if (process.env.DOUGH_TELL_IMAGE) console.error(said);
    for (const path of after("shared ")) shared.add(path);
  }
  members.clear();
  for (const line of after("member ")) members.set(...(line.split("\t") as [string, string]));
  const isFirst = (line: string): boolean => /^(global|Bun|process|builtin|binding) /.test(line);
  return [...plan.filter(isFirst), ...plan.filter(line => !isFirst(line))].slice(0, 600);
}

/** What comes after the name of the program. A line for each, with tabs between the words */
const trials = process.env.DOUGH_TRIALS?.split("\n").filter(line => line !== "").map(line => line.split("\t").filter(word => word !== "")) ?? [command.slice(program + 1)];

function tryOut(words: string[], goesOn = 1): string[] {
  const env = { ...ordinary, DOUGH_ON_TRIAL: String(goesOn), DOUGH_TELL_IMAGE: "1", DOUGH_READS: reads, [addition === "" ? "DOUGH_IMAGE" : "DOUGH_LOAD"]: work };
  const run = spawnSync(host, [...command.slice(0, program + 1), ...words], { env, stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL", maxBuffer: 1 << 28 });
  return run.stderr.split("\n");
}

/** A module that is loaded a second time has no copies, so only what is seen to be of use runs ahead of time. False if that has been so. */
function learnFromTrials(plan: string[]): boolean {
  const ways = new Map(plan.map(line => [line.slice(line.indexOf(" ") + 1), line.slice(0, line.indexOf(" "))])), before = shared.size + skipped.size + dropped.size;
  const all = trials.map(words => tryOut(words)).filter(lines => lines.includes("The image is used")), seen = new Set<string>();
  for (const lines of all) {
    const settled = new Set<string>();
    for (const [, how, path] of lines.map(line => /^(Ready|Within|Again): (.*)/.exec(line) ?? [])) {
      const unit = members.get(path) ?? path;
      seen.add(unit);
      if (how !== "Again" || settled.has(unit)) continue;
      settled.add(unit);
      (ways.get(path) === "read" ? dropped : unit === path || shared.has(path) ? skipped : shared).add(path);
    }
  }
  for (const [path, unit] of all.length > 0 ? members : []) if (!seen.has(unit) && ways.get(unit) !== "read") skipped.add(path);
  return shared.size + skipped.size + dropped.size > before;
}

/** Or not quite, if there is less doubt about that. The larger a second image would be, the more that is worth. */
function asFarAsItGets(): number {
  const heard = attempt(0, isCarried ? question([]) : []), doubts = after("doubt ").map(line => line.split(" ").map(Number));
  const step = heard === 0 || (isCarried && heard >= MODULES) ? Number(process.env.DOUGH_FAR_ENOUGH) : heard;
  const isNear = ([at, inUse]: number[], i: number): boolean => step - at <= LITTLE * (inUse > LARGE ? inUse / 4e6 : 1) && at > 0 && doubts.slice(i).every(later => later[1] - inUse <= 2 ** 21);
  const before = isCarried ? doubts.find(isNear)?.[0] : undefined;
  isExplored = heard === 0 && before === undefined;
  if (heard === 0 && !isExplored) truncateSync(work, bytes.length);
  return before ?? step;
}

function addImage(at = 0): void {
  stop = isForAll || isByItself ? 1 : at || Number(process.env.DOUGH_STOP ?? 0) || asFarAsItGets();
  for (let round = 0; ; round++) {
    const asks = stop !== 1 && round !== 6 && at === 0, plan = asks ? makePlan() : [];
    if (!asks || !isWritten) carryOut(plan);
    if ((terminals & 7) !== 0 || !plan.some(line => line.includes(" /")) || !learnFromTrials(plan)) break;
    truncateSync(work, bytes.length);
  }
  const before = bytes.length;
  takeWhatWasAdded();
  console.error(said);
  if (isForAll && without.length > 0) console.error("LEFT OUT: " + without.length + " modules");
  if (at === 0) made.push(Number(after("terminals ")[0] ?? 0));
  if (at === 0) [farthest, largest] = [Math.max(farthest, reached()), Math.max(largest, bytes.length - before)];
  mayNotFit ||= made.at(-1) !== 0 || after("new doubts ")[0] !== "0";
}

/** If so, one more has to be seen to be of use. */
const areLarge = (): boolean => isCarried && bytes.length - statSync(beginning).size > LARGE;

/** The images that follow `was` bytes of it, to follow `now` bytes. See `Image` and `Seal` in nucleus/runtime.c. */
function moved(all: Buffer, was: number, now: number): Buffer {
  const [SEAL, PART, COUNT, READ] = [80, 32, 261 * 8, 264 * 8], step = all.length - was > 2 ** 27 ? 2 ** 21 : 2 ** 16, by = Math.ceil((now - was) / step) * step;
  const number = (at: number): number => Number(all.readBigUInt64LE(at)), move = (at: number): number => all.writeBigUInt64LE(BigInt(number(at) + by), at);
  for (let end = all.length; end > was; ) {
    const seal = end - SEAL, record = seal - number(seal + 8);
    for (let part = seal - PART * number(record + COUNT); part < seal; part += PART) if (number(part + 16) >= was) move(part + 16);
    end = number(seal + 16);
    for (const at of [record + READ, seal, seal + 16]) move(at);
    if (end === was) all.writeBigUInt64LE(BigInt(now), seal + 16);
  }
  return Buffer.concat([Buffer.alloc(was + by - now), all.subarray(was)]);
}

/** It is made beside the others, in case it is needed. */
function beginOneThatFits(): Promise<[number, string]> {
  writeFileSync(work + ".fits", bytes);
  const fd = openSync(work + ".fits", "r+"), child = Bun.spawn([host, ...command], { env: settings(2, []), stdio: ["ignore", "ignore", "pipe", fd], timeout: 600_000, killSignal: "SIGKILL" });
  closeSync(fd);
  return Promise.all([child.exited, child.stderr.text()]);
}

/** The last one is tried first. If the others get little further, it is the only one. */
function beginWithOneThatFits(isOneMissing: boolean, [status, heard]: [number, string]): void {
  const before = bytes;
  const areEnough = areLarge() && !isOneMissing && [...trials, ["--help"], ["--version"]].every(words => tryOut(words, 0).includes("The image is used"));
  if (areEnough && farthest > 10 * LITTLE) return;
  bytes = readFileSync(beginning);
  const size = bytes.length;
  terminals = 0;
  if (status === 0) renameSync(work + ".fits", work), takeWhatWasAdded(), console.error((said = heard.trimEnd()));
  else truncateSync(work, size), addImage(2);
  if (farthest - reached() <= LITTLE && size + largest - bytes.length <= 2 ** 21) return;
  bytes = areEnough ? before : Buffer.concat([bytes, moved(before, size, bytes.length)]);
}

function carryOut(plan: string[]): void {
  for (let tries = 0, step = attempt(stop, plan); step !== 0; step = attempt(stop, plan)) {
    const line = step - LINES, how = plan[line]?.split(" ")[0];
    if (stop === 1 && step >= MODULES && (isForAll || process.env.DOUGH_TELL_IMAGE)) console.error(said);
    if ((stop === 1 || plan.length === 0) && step >= MODULES && !without.includes(step - MODULES) && without.push(step - MODULES)) continue;
    if (plan.length === 0) throw new Error("There can be no image: the program does something else each time");
    if (how === undefined || ++tries > 20) plan.length = 0;
    else if (how === "require") plan[line] = plan[line].replace(how, "read");
    else plan.splice(line, 1);
  }
}

function noteWrittenPages(): void {
  const lists = spawnSync(process.execPath, [import.meta.dirname + "/written-pages.ts", out], { stdio: ["ignore", "pipe", "ignore"], timeout: 600_000 });
  const [at, inPattern] = ["eadPageseadPages", "fadPagesfadPages"].map(marks => bytes.indexOf(marks, Number(bytes.readBigUInt64LE(bytes.length - 64))));
  if (lists.status !== 0 || at < 0) return console.error("It is not known which pages are written.");
  // The head of a row may be in between.
  for (let to = inPattern, from = 0; to > 0 && from < 61 * 8; to += 8) if (bytes.readBigUInt64LE(to) === 4096n) from += lists.stdout.copy(bytes, to, from, from + 8);
  lists.stdout.copy(bytes, at + 16, 61 * 8);
  rewrite();
  renameSync(work, out);
}

try {
  writeFileSync(work, bytes);
  const fitting = isCarried ? beginOneThatFits() : null;
  let isOneMissing = false;
  for (terminals of (process.env.DOUGH_TERMINALS ?? "0,7,5,6").split(",").map(Number)) {
    if (made.some(each => (terminals & each & 7) === each >> 3)) continue;
    if (terminals % 7 !== 0 && areLarge()) isOneMissing = true;
    else addImage();
  }
  const fits = await fitting;
  if (fits !== null && mayNotFit) beginWithOneThatFits(isOneMissing, fits);
  rewrite();
  if (isCarried) rmSync(out);
  renameSync(work, out);
  if (isTriedOut) noteWrittenPages();
} finally {
  for (const each of [work, work + ".fits"]) rmSync(each, { force: true });
}

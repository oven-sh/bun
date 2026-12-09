"use dough";
import { allowManyDescriptors, beginAgain, brief, contact, environment, excused, freeForGuests, getenv, handOver, Launch, sys, takesAdditions, watchCalls, welcome } from "dough";
import { closeSync, existsSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { beforeWaiting, Task } from "../../bun/net/poller.ts";
import { textOfUtf8 } from "../../bun/rust/texts.ts";
import { isPlainlyUsual, looksUsual } from "../../compiler/dialect.ts";
import { identityOf } from "../../compiler/identity.ts";
import { parseModule } from "../../compiler/parser.ts";
import { forScripts } from "../guest.ts";
import * as E from "../index.ts";
import { Module } from "../index.ts";
import type { Native } from "../index.ts";
import { ownGuest } from "../own-addition.ts";
import { ageOf, name as nameOfTiers } from "../tier-places.ts";
import { noteOriginal } from "./function-texts.ts";
import { compiled, pathsOfUnits, unitAt, useTable } from "./compiled.ts";
import { namesIn } from "./function-texts.ts";
import { descriptionOfHost, discard, isCompiledProgram, isForsaken, lastMade, packed, pathOfGuests, placeAmong, placeOfGuests, RESULTS, rootOfDough, settle, sweep, unlike } from "./guest-places.ts";
import { ANY, Command, hasEnded, MISS, openInput, OVERDUE, PLAIN, Rehearsal, run, self, START, SURVEY, TRAP } from "./rehearsals.ts";
import { readText, realPath } from "./resolve.ts";
import { dirname, errorWithCode, join } from "./system.ts";
import { compilers, translated } from "./translated.ts";

// The modules of a program that say "use dough". See LANGUAGE.md.

/** The exit code of the compiler if the checker has refused. */
const REFUSED = 65;
const ALL_LEFT = 66;

const isWanted = takesAdditions() && getenv("DOUGH_NATIVE") !== "0";
const tells = getenv("DOUGH_TELL") !== undefined;
const learns = getenv("DOUGH_LEARN") !== "0";
let isAgain = false;
const ENTRANCE = "dough:guest";
const FOR_SCRIPTS = "is isPlainList itemFarOff notReplaced refused trapped unfit".split(" ");

const FLAGS = "-w -fno-math-errno -ffp-contract=off -fstack-clash-protection -fomit-frame-pointer -fno-strict-aliasing".split(" ");
const CLANG = "/usr/bin/env clang -mllvm --combiner-reduce-load-op-store-width=false -fuse-ld=lld".split(" ");
const SETTINGS = "DOUGHC DOUGH_CC DOUGH_CFLAGS DOUGH_ROOT DOUGH_AUDIT DOUGH_DRAFT DOUGH_FORGETS DOUGH_HEAP DOUGH_LEARN DOUGH_LEAVE DOUGH_LIES DOUGH_MUTATE DOUGH_PARANOID DOUGH_PROVE DOUGH_PRUNE DOUGH_UNTYPED DOUGH_USUAL DOUGH_WEIGH".split(" ");

/** For a program that can be left to run by itself: what follows its name, and its variables in bytes */
export const plain = { words: null as string[] | null, variables: [] as string[] };

const HEEDED = "NODE_CHANNEL_FD NODE_UNIQUE_ID NODE_NO_WARNINGS NODE_REDIRECT_WARNINGS NODE_PENDING_DEPRECATION NODE_DEBUG NODE_USE_ENV_PROXY NODE_V8_COVERAGE BUN_INSPECT BUN_INSPECT_CONNECT_TO BUN_FEATURE_FLAG_NO_ORPHANS".split(" ");
const isPlain = (): boolean => plain.words !== null && HEEDED.every(name => getenv(name) === undefined && !plain.variables.some(each => each.startsWith(name + "=")));

function tell(what: string): void {
  if (tells) excused(() => console.error("dough: " + performance.now().toFixed(1) + " ms: " + what));
}

class Waiting {
  constructor(
    readonly m: Module,
    readonly text: string,
  ) {}
}

class Stub {
  constructor(
    readonly text: string,
    readonly entrance: Module,
  ) {}
}

type Parse = (path: string, text: string) => Module;

const waiting: Waiting[] = [];
/** Of what has been loaded, and is still to be imported. */
const stubs = new Map<string, Stub>();
const taken = new Set<string>();
const NOTHING = Module.of("dough", [], []);

function fromStub(path: string, text: string, stub: Stub, parse: Parse): Module {
  const m = parse(path, stub.text);
  if (stub.text.includes("$$left")) noteOriginal(path, text);
  m.supplied.set(ENTRANCE, stub.entrance);
  stubs.delete(path);
  return m;
}

/** The compiler, the engine and the like are whole programs. */
function isPartOfDough(path: string): boolean {
  const isIn = (at: int): boolean => at >= 0 && readText(path.slice(0, at) + "/dough.ts") !== null;
  return ["/compiler/", "/engine/", "/bun/", "/rust/", "/runtime/"].some(dir => isIn(path.lastIndexOf(dir)));
}

/** What is to be loaded, for now, in the place of `m`. */
export function admit(m: Module, text: string, parse: Parse): Module {
  const stub = stubs.get(m.path);
  if (stub !== undefined) return fromStub(m.path, text, stub, parse);
  if (!isWanted || isCompiledProgram() || taken.has(m.path) || !m.path.startsWith("/") || isPartOfDough(m.path) || readText(m.path) !== text) return m;
  if (learns && !E.lessons.hasRun && isPlain() && taken.size + waiting.length === 0) isAgain = watchCalls(true);
  m.supplied.set("dough", NOTHING);
  m.isDough = true;
  waiting.push(new Waiting(m, text));
  return m;
}

function numbersOf(guest: u8): string {
  return [freeForGuests(guest, 0), freeForGuests(guest, 1), freeForGuests(guest, 2), freeForGuests(guest, 3)].join();
}

/** The variables for the compiler, which tell it where to find what the type checker has inferred, if there is one. */
function withHints(it: string, paths: string[]): string[] {
  const isTold = translated.command !== null && run([self(), "check", "--hints", ...paths], it + ".hints", environment(), "/dev/null") === 0;
  const files = new Set<string>([...paths, ...(isTold ? filesIn(it + ".hints") : [])].filter(path => !path.endsWith(".d.ts") && !path.includes("/node_modules/")));
  writeFileSync(it + ".names", [...files].map(path => namesIn(path, readText(path) ?? "")).join(""));
  return [...environment(), "DOUGH_NAMES=" + it + ".names", ...(isTold ? ["DOUGH_HINTS=" + it + ".hints"] : [])];
}

function filesIn(hints: string): string[] {
  return (readText(hints) ?? "").split("\n").filter(line => line.startsWith("file ")).map(line => line.split(" ").slice(3).join(" "));
}

/** The result depends on what the type checker has read, too. */
function noteHinted(it: string, more: string): void {
  writeFileSync(it + ".c.about", more + filesIn(it + ".hints").map(hasRead).join("") + readText(it + ".c.about"));
}

function hasRead(path: string): string {
  return "read " + identityOf(readText(path) ?? "") + " " + path + "\n";
}

const LESSONS = ".lessons";
const ONCE_MORE = -2;

/** After the names of executables that have to be much faster: one that counts on finding what it has always found, and those that believe ever fewer types */
const TRUSTING = ".trusting";
const GRADES = [".m", ".k", ".1", ".2"];
/** By an executable that has been weighed by a short run */
const HAS_GROWN = "It has begun to compute:";
const MISSED = ": missed";

function note(name: string, lesson: string): void {
  tell("learns " + lesson);
  const fd = openSync(name + LESSONS, 0o2002101, 0o600), line = new TextEncoder().encode((lesson.replaceAll("\n", " ") || "?") + "\n");
  writeSync(fd, line, 0, line.length, null);
  closeSync(fd);
}

const TOO_LONG = "It takes too long:";
const NO_EXECUTABLE = -4;
const GIVEN_UP = -5;

/** A guest is tried once more when the program has computed. */
const TOO_SHORT = "It is too short so far";

function closed(about: string, why: string): string {
  return about.split("\n").filter(line => line.startsWith("read ") || line.startsWith("real ")).join("\n") + "\nclosed " + why + "\n";
}

function yieldToTiers(name: string, command: Command): void {
  const [alone, tiered] = [...command.raceOfTiers(), Infinity, Infinity], share = tiered < alone ? tiered / alone : 1, before = dirname(name) + "/" + readText(name), it = unlike(name);
  if (command.took < 0.7 * share * Math.min(command.tookAsTypeScript(it), alone) || command.shareOfKept(alone, it) <= share) return;
  writeFileSync(it + ".about", closed(readText(before + ".about")!, "The tiers are faster"));
  writeFileSync(it, it.slice(it.lastIndexOf("/") + 1));
  renameSync(it, name);
  discard(before, RESULTS);
}

function compile(dough: string[], from: string, name: string, whole: string, paths: string[], command: Command, isRatherAlone: boolean = false): int {
  let code = ONCE_MORE, left = 40;
  const once = (kind: string): int => (left-- > 0 && (!command.isBehind || command.stamps === stampsOf(paths)) ? compileOnce(dough, from, name, whole, paths, command, isRatherAlone, kind) : GIVEN_UP);
  if (learns && !existsSync(name + LESSONS)) writeFileSync(name + LESSONS, areUsual(paths) ? command.survey(0, unlike(name)).after(MISS).map(place => place + MISSED + "\n").join("") : "");
  command.races = whole !== "" && learns && getenv("DOUGH_WEIGH") !== "0" && areUsual(paths);
  while (code === ONCE_MORE) code = once("");
  if (!command.races || (code !== 0 && code !== NO_EXECUTABLE)) return code;
  command.isBrief = Math.min(command.took, command.survey(1, unlike(name)).took - command.startOfEngine(unlike(name))) < 20;
  const says = (text: string): boolean => ["", ...GRADES].some(kind => readText(name + kind + LESSONS)?.includes(text) === true);
  const isMade = (kind: string): boolean => {
    const file = name + kind + LESSONS, lines = (): string[] => readText(file)!.split("\n").filter(line => line !== "" && line !== HAS_GROWN);
    const isWeary = (): boolean => command.isBrief && kind !== GRADES.at(-1) && lines().filter(line => !line.endsWith(MISSED)).length > 2;
    const isOver = (): boolean => lines().some(line => line.startsWith("It")) || (kind !== TRUSTING && new Set<string>(lines()).size < lines().length) || isWeary();
    if (!existsSync(file)) writeFileSync(file, readText(name + LESSONS)!.split("\n").map(line => (line.endsWith(MISSED) ? line + "\n" : "")).join(""));
    let next = ONCE_MORE;
    while (next === ONCE_MORE && !isOver()) next = once(kind);
    if (next === 1) note(name + kind, "It is refused:");
    return next === 0;
  };
  if (!command.isCarried && !command.isBrief && !command.lacksModule && isMade(TRUSTING)) code = 0;
  const mayErase = code !== 0 && !command.lacksModule && getenv("DOUGH_UNTYPED") !== "0" && !(command.isBrief && (command.isCarried || says(HAS_GROWN)));
  const isErased = mayErase && GRADES.some(kind => !says(TOO_LONG) && isMade(kind));
  if (code !== 0) code = isErased && command.isBrief ? 0 : ONCE_MORE;
  while (code === ONCE_MORE) code = once("");
  return isErased ? 0 : code;
}

/** Unless `whole` is empty, the first of `paths` is the program. If that is fine by itself, and a guest only as ordinary TypeScript or `isRatherAlone`, it becomes an executable. */
function compileOnce(dough: string[], from: string, name: string, whole: string, paths: string[], command: Command, isRatherAlone: boolean, kind: string): int {
  const own = getenv("DOUGH_CC")?.split(" ") ?? (compilers.has("cc") ? [self(), "cc"] : null), it = unlike(name), log = it + ".why";
  const cc = [...(own?.slice() ?? CLANG.slice()), ...(getenv("DOUGH_CFLAGS") ?? "-O2").split(" "), ...FLAGS, it + ".c", "-o"];
  const before = dirname(name) + "/" + readText(name), taught = learns ? hasRead(name + kind + LESSONS) : "";
  let isKept = false, isInVainSoFar = false;
  const keep = (ends: string[]): int => {
    noteHinted(it, taught);
    for (const end of ends) {
      if (existsSync(it + ".c" + end)) renameSync(it + ".c" + end, it + end);
      settle(it + end);
    }
    writeFileSync(log, it.slice(it.lastIndexOf("/") + 1));
    renameSync(log, name);
    discard(before, RESULTS);
    isKept = true;
    return 0;
  };
  const isSound = (path: string, args: string[], otherwise: string): boolean => {
    const trial = (command.isCarried ? ANY : name) + "\t" + it, rehearse = (): Rehearsal => new Rehearsal(path, args, trial, log), first = rehearse();
    let lesson = command.lessonOf(first, otherwise, log);
    if (lesson === undefined && getenv("DOUGH_WEIGH") === undefined) {
      const took = first.isCut ? Infinity : Math.min(first.took, rehearse().took) - command.startOfEngine(log) * (path === self() || command.isBrief ? 1 : 0.5), plain = command.tookAsTypeScript(log);
      tell("takes " + took.toFixed(0) + " ms" + kind + ", as TypeScript " + plain.toFixed(0));
      isInVainSoFar = path === self() && command.isBrief && took > plain - 1;
      if (isInVainSoFar) return false;
      if (kind === "" ? took > Math.min(1.05 * plain + 5, 0.9 * command.took) : took >= (kind === TRUSTING ? 0.75 : 0.9) * Math.min(plain, command.took)) lesson = path === self() ? "?" : TOO_LONG;
      else [command.took, command.kept] = [took, [path, trial, ...args]];
    }
    if (lesson !== undefined) note(name + kind, lesson);
    return lesson === undefined;
  };
  try {
    const variables = [...(learns ? ["DOUGH_LESSONS=" + name + kind + LESSONS, ...(command.isCarried ? [] : ["DOUGH_HOST=" + self()]), "DOUGH_UNTYPED=" + (GRADES.includes(kind) ? kind.slice(1) : 0), "DOUGH_STAY=1", ...(command.isBrief ? ["DOUGH_BRIEF=1"] : []), "DOUGH_STRAYS=" + (kind === TRUSTING ? 0 : 1)] : []), ...withHints(it, paths)];
    const asGuest = (first: string[]): int => run([...dough, "--guest", descriptionOfHost()!, from, it + ".c", ...paths], log, [...first, ...variables]);
    let code = whole === "" ? asGuest([]) : isRatherAlone || (learns && areUsual(paths)) ? REFUSED : asGuest(["DOUGH_USUAL=0"]), why = readText(log) ?? "";
    if (code !== 0 && whole !== "") {
      if ((kind !== "" || !command.isNoExecutable) && run([...dough, rootOfDough()!, paths[0], it + ".c", "--about"], log, variables) === 0) {
        if (own !== null && run([...cc, it + ".exe"], log) !== 0) return 1;
        if (own !== null) return !readText(it + ".c.about")!.includes("\nrehearses\n") || isSound(it + ".exe", [paths[0], ...command.all.slice(command.all.length - command.words)], "It prints something else:") ? keep([".exe", ".about"]) : ONCE_MORE;
        writeFileSync(name + ".whole", whole);
        return 1;
      }
      if (kind !== "") return 1;
      command.lacksModule = readText(log)?.includes("error[module]: Cannot") === true;
      if (command.races && !command.isNoExecutable) return (command.isNoExecutable = true), NO_EXECUTABLE;
      command.isNoExecutable = learns;
      const alone = readText(log) ?? "";
      code = asGuest([]);
      why = readText(log) ?? "";
      if (why.includes("error[module]") || why.includes("error[trusted]")) why = alone;
    }
    if (code === 0) {
      code = run([...cc, it + ".so", "-fvisibility=hidden", "-fPIC", "-fno-plt", "-shared", ...(own === null ? [] : ["-Wl,-z,private-names"])], log);
      why += readText(log) ?? "";
    }
    const isInVain = code === OVERDUE || (code === -1 && why.includes(TRAP)) || (code > 0 && code !== ALL_LEFT && command.isBehind);
    if (isInVain) writeFileSync(it + ".c.about", paths.map(hasRead).join("") + "closed " + why.split("\n")[0] + "\n");
    if (isInVain || code === ALL_LEFT) return command.took < Infinity ? 0 : keep([".about"]);
    if (why !== "") console.error(why.trimEnd());
    if (code !== 0) return code;
    const isUsual = learns && readText(it + ".c.about")!.includes("\nusual ");
    if (isUsual) writeFileSync(it + ".about", readText(it + ".c.about")!);
    if (!isUsual || isSound(self(), command.all, "?")) return keep([".so", ".sketch", ".about"]);
    if (!isInVainSoFar) return ONCE_MORE;
    writeFileSync(it + ".c.about", closed(readText(it + ".c.about")!, readText(before + ".about")?.includes(TOO_SHORT) === true ? "It is too short" : TOO_SHORT));
    discard(it, [".so"]);
    return keep([".about"]);
  } finally {
    discard(it, [".why", ".hints", ".names", ".c.sketch", ".c.about", ".c.order"]);
    if (getenv("DOUGH_KEEP") === undefined) discard(it, [".c"]);
    if (!isKept) discard(it, RESULTS);
  }
}

function canCompile(): boolean {
  const apart = getenv("DOUGHC") ?? (compilers.has("dough") ? null : dirname(self()) + "/doughc");
  return rootOfDough() !== null && descriptionOfHost() !== null && (apart === null || E.stampOf(apart) !== "");
}

/** table name   For tools/finish.ts, in the directory in which the table has been made. The file `name` tells where the result is. */
function makeForExecutable(args: string[]): int {
  useTable(readFileSync(args[0]));
  const lacks = (path: string): boolean => unitAt(path)!.isLeftOut && [...unitAt(path)!.answers.values()].some(other => unitAt(other)?.isAsWritten !== true);
  const [all, others] = [true, false].map(is => pathsOfUnits().filter(path => (unitAt(path)!.isAsWritten && !lacks(path)) === is));
  for (const unit of others.map(path => unitAt(path)!)) if (unit.text.startsWith("use dough", 1)) console.error("warn: " + unit.shown + " runs as TypeScript, as the build has changed it");
  if (all.length === 0 || !canCompile()) return 1;
  const imported = new Set<string>([compiled.main, ...others.flatMap(path => [...unitAt(path)!.answers.values()])]);
  const inTable = new Map<string, string>(all.map<[string, string]>(path => [realPath(join(process.cwd(), unitAt(path)!.shown)), path]));
  const paths = [...inTable].filter(([, path]) => imported.has(path)).sort(([, a], [, b]) => Number(b === compiled.main) - Number(a === compiled.main)).map(([file]) => file);
  const isAlone = all.includes(compiled.main) && others.every(path => unitAt(path)!.isLeftOut);
  const words = getenv("BUN_COMPILE_TRAINING")?.split(" ") ?? [], command = new Command([self(), join(process.cwd(), unitAt(compiled.main)!.shown), ...words], words.length, false, true);
  const code = compile(compilerOfDough(), numbersOf(255), args[1], isAlone ? "whole" : "", paths, command, isAlone && !all.some(path => unitAt(path)!.text.includes("env")));
  const it = dirname(args[1]) + "/" + readText(args[1]);
  if (code !== 0 || !(existsSync(it + ".so") || existsSync(it + ".exe"))) return code || 1;
  const about = it + ".about", lines = readText(about)!.split("\n"), first = lines.findIndex(line => line.startsWith("module "));
  const strange = lines.find(line => line.startsWith("module ") && !inTable.has(line.slice(7)));
  if (strange !== undefined) console.error("warn: all Dough modules run as TypeScript, because of " + strange.slice(7));
  else writeFileSync(about, lines.filter((line, i) => i >= first || line.startsWith("quotes ") || line.startsWith("does ")).map(line => (line.startsWith("module ") ? "module " + inTable.get(line.slice(7))! : line)).join("\n"));
  return strange === undefined ? 0 : 1;
}
compilers.set("make-guest", makeForExecutable);

/** The first starts the second and ends, so that the program has no child to hear of. Both have the lock. */
const BEHIND = ["start-dough", "compile-dough"];
const LOCK = 3;

function startBehind(nth: int, args: string[], lock: i32, directory: string): i32 {
  const nothing = openSync("/dev/null", 0o2000002), input = openInput();
  using launch = new Launch();
  for (const fd of [input, nothing, nothing, lock]) launch.share(fd);
  const pid = launch.start(self(), [self(), BEHIND[nth], ...args], environment(), directory, { isDetached: true, user: -1, group: -1 });
  for (const fd of [nothing, input]) closeSync(fd);
  return pid;
}

compilers.set(BEHIND[0], args => (sys.setPriority(0, 0, 10), startBehind(1, args, LOCK, ""), 0));
compilers.set(BEHIND[1], args => {
  const [from, name, whole, count, words, tiers, first] = args, paths = args.slice(7, 7 + (Number(count) | 0)), command = new Command(args.slice(7 + paths.length), Number(words) | 0, true);
  command.tiers = tiers;
  command.first = Number(first) | 0;
  command.stamps = stampsOf(paths);
  using queue = placeAmong(dirname(name) + "/queue", 8, 1);
  using turn = placeAmong(dirname(name) + "/turn", 2, queue.isClosed ? 0 : 3000);
  if (!turn.isClosed && E.hasRoomToCompile(dirname(name)) && canCompile()) compile(compilerOfDough(), from, name, whole, paths, command);
  turn.close();
  queue.close();
  if (command.races && !command.isBrief && command.took < Infinity) yieldToTiers(name, command);
  unlinkSync(name + ".busy");
  sweep(dirname(name));
  return 0;
});

function compilerOfDough(): string[] {
  return [...(getenv("DOUGHC") === undefined && compilers.has("dough") ? [self(), "dough"] : [getenv("DOUGHC") ?? dirname(self()) + "/doughc"])];
}

/** It means the same as TypeScript, and asks for no proof. */
function canWait(text: string, isHasty: boolean): boolean {
  try {
    return !["total", "no ", "script"].some(contract => text.includes('"use ' + contract)) && ((isHasty && isPlainlyUsual(text)) || looksUsual(parseModule(text, true)));
  } catch {
    return true;
  }
}

function areUsual(paths: string[]): boolean {
  return paths.every(path => canWait(readText(path) ?? "", false));
}

let isBehind = false;

let starter: i32 = 0;

function compileBehind(name: string, args: string[]): void {
  isBehind = true;
  if (ageOf(name + ".busy") > 60e3 && isForsaken(name + ".busy")) unlinkSync(name + ".busy");
  using lock = E.openReport(name + ".busy");
  if (!lock.isClosed) starter = startBehind(0, args, lock.number, E.directoryAtStart());
}

class Behind extends Task {
  constructor(
    private readonly name: string,
    private readonly args: string[],
  ) {
    super();
  }

  run(): void {
    if (E.shadowing.isOn) return;
    try {
      if (!isBehind && E.processorTime() > 100) excused(() => void (dirname(this.name) === placeOfGuests() && compileBehind(this.name, this.args)));
    } catch {}
    if (starter > 0 && excused(() => hasEnded(starter))) starter = 0;
  }
}

function survey(all: Waiting[]): null {
  const seen = new Set<string>();
  for (const w of all) E.lessons.surveyed.add(w.m.path);
  E.lessons.miss = (source, position) => {
    const place = source.path.split("/").slice(-2).join("/") + ":" + E.lineAndColumn(source, position);
    if (seen.size < seen.add(place).size) console.error("\n" + MISS + place);
  };
  return null;
}

function commandGiven(): Command {
  return new Command(process.argv.slice(1), plain.words?.length ?? 0, false);
}

function orderFor(name: string, whole: string, paths: string[]): string[] {
  const command = commandGiven();
  return [numbersOf(255), name, whole, String(paths.length), String(command.words), nameOfTiers, String(sys.processNumber()), ...paths, ...command.all];
}

/** `all` that JavaScript imports. The compiler finds the others. */
function made(all: Waiting[], whole: string, mayWait: () => boolean): string | null {
  if (E.shadowing.isOn && getenv("DOUGH_PART") === SURVEY) return survey(all);
  if (E.shadowing.isOn && getenv("DOUGH_PART") === PLAIN) return null;
  if (E.shadowing.isOn && getenv("DOUGH_PART") === START) process.exit(0);
  const cache = placeOfGuests();
  if (cache === null || all.some(w => w.m.path.includes("\n"))) return null;
  const about = self() + E.stampOf(self()) + SETTINGS.map<string>(each => getenv(each) ?? "").join("\0") + whole + all.map(w => w.m.path + "\0" + w.text).join("\0");
  const nameFor = (from: string): string => cache + "/" + E.digest(from + about);
  const from = numbersOf(255), name = nameFor(from);
  // An addition brings along those that it counts on.
  const isWary = isAgain && mayWait();
  for (let guest = E.guests.length & 255; numbersOf(guest) !== from && !isWary; guest = (guest + 1) & 255) {
    const it = lastMade(nameFor(numbersOf(guest)));
    if (it !== null && welcome<Native>(it + ".so") !== null) return asked.push(nameFor(numbersOf(guest))), it;
  }
  const trial = getenv("DOUGH_PART")?.split("\t"), known = trial?.[0] === name || trial?.[0] === ANY ? trial![1] : lastMade(name);
  asked.push(name);
  const paths = all.map(w => w.m.path), command = commandGiven(), forHelper = orderFor(name, whole, paths);
  if (known !== null && !E.shadowing.isOn && readText(known + ".about")!.includes("\nclosed " + TOO_SHORT)) beforeWaiting(new Behind(name, forHelper.slice()));
  if (known !== null || E.shadowing.isOn) return isWary ? null : known;
  const isForLater = learns && getenv("DOUGH_WAIT") === undefined && getenv("DOUGH_USUAL") !== "0" && mayWait();
  if ((whole !== "" && readText(name + ".whole") === whole) || !((isForLater && packed.description !== "") || canCompile())) return null;
  if (isWary && getenv("DOUGH_WAIT") !== undefined) return null;
  if (isForLater) {
    if (!isBehind) compileBehind(name, forHelper), beforeWaiting(new Behind(name, []));
    return null;
  }
  tell("compiling " + name);
  const code = compile(compilerOfDough(), from, name, whole, paths, command);
  if (code === REFUSED) {
    throw errorWithCode(E.realm.syntaxErrorProto, "ERR_DOUGH_REFUSED", "The checker has refused " + all.map(w => w.m.path).join(", "));
  }
  return code === 0 ? lastMade(name) : null;
}

/** check module.ts...   or   build program.ts [executable] */
export function checkOrBuild(args: string[]): int {
  const place = placeOfGuests(), paths = args.slice(1).map<string>(path => (path.startsWith("/") ? path : process.cwd() + "/" + path));
  if (place === null || rootOfDough() === null || descriptionOfHost() === null || paths.length === 0) {
    console.error(paths.length === 0 ? "Which file?" : "There is no place for the library");
    return 1;
  }
  const it = unlike(place + "/asked"), log = it + ".why", dough = [self(), "dough"];
  const isFine = (words: string[]): boolean => run(words, log, ["DOUGH_LEAVE=0", ...environment()]) === 0, said = (): string => readText(log)?.trimEnd() ?? "";
  try {
    if (args[0] === "build") {
      const out = paths.at(1) ?? paths[0].slice(0, paths[0].lastIndexOf("."));
      if (isFine([...dough, rootOfDough()!, paths[0], it + ".c"]) && isFine([self(), "cc", "-O2", ...FLAGS, it + ".c", "-o", out])) return 0;
      console.error(said());
      return 1;
    }
    let code = 0;
    for (const path of paths) {
      if (isFine([...dough, rootOfDough()!, path, it + ".c"])) continue;
      if (said().includes("error[module]") && isFine([...dough, "--guest", descriptionOfHost()!, numbersOf(255), it + ".c", path])) continue;
      console.error(said());
      code = 1;
    }
    return code;
  } finally {
    discard(it, [".why", ".c", ".c.sketch", ".c.about", ".c.order"]);
  }
}

function beginsWithMark(path: string): boolean {
  if (statSync(path, { throwIfNoEntry: false })?.isFile() !== true) return false;
  const fd = openSync(path, 0o2000000), start = new Uint8Array(10);
  readSync(fd, start, 0, 10, 0);
  closeSync(fd);
  return String.fromCharCode(...start.subarray(1)) === "use dough";
}

/** What the files are called that say where this command has led */
function keyOfCommand(): string {
  const at = process.argv.at(2) === "run" ? 3 : 2, named = process.argv.at(at) ?? "";
  if (!isWanted || !named.endsWith("ts") || named.startsWith("-") || process.argv.at(at + 1) === "--" || isCompiledProgram() || !beginsWithMark(named)) return "";
  const program = self(), settings = environment().filter(each => ["BUN_", "NODE_", "DOUGH", "JSC_"].some(begins => each.startsWith(begins)));
  return E.digest([program, E.stampOf(program), process.cwd(), named, at, ...settings].join("\0"));
}

/** The file, the program, and what follows its name */
function shortcut(key: string): string[] {
  const at = process.argv.at(2) === "run" ? 3 : 2, place = key === "" ? null : placeOfGuests();
  return place === null ? [] : [place + "/" + key + ".way", realPath(join(process.argv[at].startsWith("/") ? "/" : process.cwd(), process.argv[at])), ...process.argv.slice(at + 1)];
}

const STAYS = ".stays";
/** That the program stays TypeScript, which is right whoever says so: a stamp, the modules, what is to be tried once more if it computes, and the files of the stamp */
const staying = { key: "", lines: [""] };

function staysAsItIs(): boolean {
  const path = pathOfGuests() + "/" + staying.key + STAYS, lines = readText(path)?.split("\n");
  if (lines === undefined) return false;
  if (lines.length > 3 && lines[0] === stampsOf(lines.slice(3))) return (staying.lines = lines), true;
  unlinkSync(path);
  return false;
}

function noteStaying(it: string, whole: string, all: string[], paths: string[]): void {
  try {
    const about = readText(it + ".about")!, name = asked.at(-1)!, place = dirname(it) + "/";
    const read = about.split("\n").filter(line => line.startsWith("read ")).map(line => line.slice(line.indexOf(" ", 5) + 1));
    const files = [...new Set<string>([name, ...all, ...read.filter(path => !path.startsWith(place) || path.startsWith(name))])], made = unlike(place + staying.key);
    writeFileSync(made, [stampsOf(files), all.join("\0"), about.includes("\nclosed " + TOO_SHORT) ? [name, whole, ...paths].join("\0") : "", ...files].join("\n"));
    renameSync(made, place + staying.key + STAYS);
  } catch {}
}

const AT_START = "bunfig.toml .env .env.local .env.development .env.development.local .env.production .env.production.local .env.test .env.test.local".split(" ");
const ABOVE = ["tsconfig.json", "jsconfig.json", "package.json"];

/** What may have a say in how these modules are found and run */
function around(paths: string[]): string[] {
  const here = process.cwd(), all = new Set<string>(AT_START.map(name => here + "/" + name));
  for (const from of [here, ...paths.map(path => dirname(path))]) {
    if (paths.length > 1) all.add(from);
    for (let d = join(from, "x").slice(0, -1); d !== ""; d = d === "/" ? "" : d.slice(0, d.lastIndexOf("/", d.length - 2) + 1)) for (const name of ABOVE) all.add(d + name);
  }
  return [...all];
}

function stampsOf(paths: string[]): string {
  return E.digest(paths.map(path => E.stampOf(path, true)).join());
}

/** Before the command has been looked at */
export function takeShortcut(): void {
  try {
    staying.key = keyOfCommand();
    if (staying.key === "" || staysAsItIs()) return;
    const all = shortcut(staying.key), lines = all.length === 0 ? [] : (readText(all[0])?.split("\n") ?? []);
    if (lines.length < 3 || lines[2] !== all[1] || lines[1] !== stampsOf(around(lines.slice(2)))) return;
    const it = lastMade(lines[0]), about = new BigInt64Array(18);
    if (it === null || !existsSync(it + ".exe") || [0, 1, 2].some(fd => sys.describeNumberBriefly(fd, about) < 0)) return;
    const variables = environment();
    if (variables.some(each => each.includes("\ufffd")) || watchCalls(false)) return;
    tell("becomes " + it + ".exe at once");
    allowManyDescriptors();
    handOver(it + ".exe", all.slice(1), variables);
  } catch {}
}

function noteShortcut(paths: string[]): void {
  try {
    const all = shortcut(keyOfCommand()), files = around(paths);
    const saysMore = (path: string): boolean => (path.includes("/.env") ? existsSync(path) : path.endsWith("config.json") && readText(path)?.includes("extends") === true);
    if (all.length === 0 || all[1] !== paths[0] || all.slice(2).join("\0") !== plain.words?.join("\0") || files.some(saysMore)) return;
    const it = unlike(all[0]);
    writeFileSync(it, [asked.at(-1)!, stampsOf(files), ...paths].join("\n"));
    renameSync(it, all[0]);
  } catch {}
}

function become(executable: string, paths: string[]): void {
  const main = paths[0];
  if (E.shadowing.isOn) return;
  tell(isPlain() ? "becomes " + executable : "as TypeScript");
  if (isPlain()) excused(() => noteShortcut(paths));
  if (isPlain()) handOver(executable, [main, ...plain.words!], plain.variables.length > 0 ? plain.variables.slice() : environment(), plain.variables.length > 0);
}

/** The names of what has been looked for, and the ends of the paths of what has been loaded */
const asked: string[] = [];
const usual = new Map<string, string>();
const strict: string[] = [];

/** It does not go on with an error that JavaScript would not have thrown. */
function learn(about: string, message: string): void {
  brief(() => learnBriefly(about.slice(0, 4096), message.slice(0, 4096)));
}

function learnBriefly(about: string, message: string): void {
  const file = about.split(":")[0], name = usual.get(file) ?? (strict.length === 0 ? asked.at(-1) : undefined);
  if (name === undefined) return;
  if (E.shadowing.isOn) console.error(message + "\n" + TRAP + about);
  if (E.shadowing.isOn) process.exit(0);
  const said = TRAP + message + "\nThe next run does without this native code.\n";
  try {
    excused(() => note(name, about));
    if (strict.length === 0) beginAgain(said, 134);
  } finally {
    process.stderr.write(said);
    process.exit(134);
  }
}

function replacedFor(lines: string[]): string | null {
  const done = learns ? lines.find(line => line.startsWith("does ")) : undefined;
  return done === undefined ? null : E.replacedAmong(done.split(" ").map<E.Key>(E.keyOfString));
}

function install(name: string): void {
  const lines = readText(name + ".about")?.split("\n");
  if (lines === undefined) return;
  for (const line of lines) if (line.startsWith("closed ")) tell(line);
  if (!existsSync(name + ".so")) return tell("as TypeScript");
  const replaced = replacedFor(lines);
  if (replaced !== null && E.shadowing.isOn) console.error(TRAP + replaced), process.exit(0);
  if (replaced !== null) return excused(() => note(asked.at(-1)!, replaced));
  const door = lines.some(line => line.startsWith("module ") && taken.has(line.slice(7))) ? null : welcome<Native>(name + ".so");
  tell((door === null ? "not loaded: " : "loaded ") + name);
  if (door !== null) open(door, name, lines);
}

/** What the executable carries */
export function installOwnGuest(): void {
  if (!isWanted || compiled.main === "" || ownGuest.door === null) return;
  const lines = textOfUtf8(ownGuest.stubs).split("\n");
  if (replacedFor(lines) !== null) return;
  if (!E.imaging.isOn) tell("loaded what is carried");
  open(ownGuest.door!, "", lines);
}

/** Nobody watches a guest, so an image ends before it. */
function open(door: Native, name: string, lines: string[]): void {
  E.guests.push(name);
  E.forTrainees.length = 0;
  for (const line of lines) if (line.startsWith("usual ")) usual.set(line.slice(6), asked.at(-1)!);
  for (const line of lines) if (line.startsWith("strict ")) strict.push(line.slice(7));
  for (const line of lines) if (line.startsWith("quotes ")) E.lessons.quotes.set(parseInt(line.slice(7)) | 0, line);
  if (learns && usual.size > 0) E.lessons.take = learn;
  if (learns && usual.size > 0) E.lessons.fail = text => (strict.length === 0 && !E.shadowing.isOn ? beginAgain(text, 1) : undefined);
  const enter: Native = (self, args, newTarget) => {
    if (E.imaging.isOn) contact();
    E.noteHelpers(args.at(2) as E.JSObject);
    return door(self, args, newTarget);
  };
  supplyStubs(lines, E.newNative("enter", 3, enter));
}

export function supplyStubs(lines: string[], enter: E.JS): void {
  E.readAllExports();
  const entrance = Module.of(ENTRANCE, ["enter", ...FOR_SCRIPTS], [enter, ...forScripts()]);
  for (const path of lines.filter(line => line.startsWith("module ")).map(line => line.slice(7))) {
    const start = lines.indexOf("module " + path) + 1;
    let end = start;
    while (end < lines.length && !lines[end].startsWith("module ")) end++;
    stubs.set(path, new Stub(lines.slice(start, end).join("\n"), entrance));
    taken.add(path);
  }
}

/** All that has been found is compiled together. What cannot be loaded runs as TypeScript. */
export function settleGuests(parse: Parse, main: string): void {
  if (waiting.length === 0) return;
  const all = waiting.splice(0);
  try {
    const paths = all.map(w => w.m.path), stays = staying.lines.at(1) === paths.join("\0") && !E.shadowing.isOn, again = stays ? staying.lines[2].split("\0") : [];
    if (again.length > 2) beforeWaiting(new Behind(again[0], excused(() => orderFor(again[0], again[1], again.slice(2)))));
    const whole = all[0].m.path === main && !stays ? E.digest(all.map(w => w.text).join("\0")) : "", wanted = all.filter((w, i) => i === 0 || w.m.wantedBy !== 2), mayWait = (): boolean => all.every(w => canWait(w.text, true));
    const name = stays ? null : excused(() => made(wanted, whole, mayWait));
    if (name === null && E.guests.length === 0) E.forTrainees.push("DOUGH_PART=" + PLAIN);
    if (name === null) tell(isAgain ? "again, as TypeScript" : "as TypeScript");
    else if (existsSync(name + ".exe") && !isAgain) become(name + ".exe", all.map(w => w.m.path));
    else install(name);
    if (name !== null && whole !== "" && staying.key !== "" && !E.shadowing.isOn) excused(() => void (existsSync(name + ".so") || existsSync(name + ".exe") || !mayWait() || noteStaying(name, whole, paths, wanted.map(w => w.m.path))));
    if (usual.size === 0) watchCalls(false);
  } finally {
    for (const w of all) {
      const stub = stubs.get(w.m.path);
      taken.add(w.m.path);
      w.m.become(stub === undefined ? w.m : fromStub(w.m.path, w.text, stub, parse));
    }
  }
  for (const w of all) w.m.load();
  settleGuests(parse, main);
}

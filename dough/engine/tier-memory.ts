"use dough";
import { readingsSoFar } from "./readings.ts";
// What is left for the next run
import { afterTheEnd, afterwards, atomsInUse, getenv, meanwhile, reapShadows, sleep, sys, takesAdditions } from "dough";
import { existsSync, linkSync, statSync, writeFileSync } from "node:fs";
import { borrowProfiles, Code, Compiled, compiled, digest, effort, firstRealm, Guise, isComplete, isInPackage, Library, linesIn, modules, newcomers, numbered, profilesOf, realm } from "./index.ts";
import { isMadeUp, nameOfText, NAMES, remove, SMALL, sample, witness, workByFile, writeOutlines, writeProfileTo } from "./index.ts";
import { ageOf, ASKED, hasLostRace, hasTakenIn, noteTime, STUDIED, covered, directory, doubtRace, hasOwn, isBeingMade, isOnlyForPackages, isPassing, lender, name, OFF, RACE, stampOf, startedAt, succeeds, tell, toCompiler, trial, unique } from "./tier-places.ts";
import { compiler, isCaredFor, deliveredAt, expectAddition, follow, hasScouted, inCopies, interpretedInAll, isFollowing, leave, orGiveUp, part, casts, reportOfScout, reportsOfScouts, scout, usesSoFar } from "./tier.ts";
import { instructionsSoFar, notePace, timesForgotten } from "./index.ts";
import { endRace, hasGoneAstray, hasStudiedBriefly, hasNoRoom, isServing, RACES, READINGS, serves, forgetLessons, forgetStudy, hasHadSleeper, isBeyondTrainees, isForNow, WAITS_FOR_LESSON, hasStudied, isLarge, hearFromStudent, heir, heirSentAt, lastReport, letGoOn, sleeper, isForStudents, isPutOff, keepsPlaits, student, partWithoutCopies, spent, takeOver, warmAt, work } from "./tier.ts";
import { openReport, processorTime, shadowing, startTrainee } from "./index.ts";
import { Lines } from "../bun/net/lines.ts";
import { claim } from "../bun/net/processors.ts";

/** In instructions. */
const WORTH_REMEMBERING = 2e6;
const MOST_PROFILES = 6;

/** In ms. How long a trainee works: so many times as long as the program has, and no longer than that. */
const USUALLY = 20;
let timesAsLong: number = USUALLY;
/** For a program that goes on, and can take what comes of it */
const IF_AWAITED = Number(getenv("DOUGH_IF_AWAITED") ?? 2);
const LONGEST_TRAINING = 300e3;
const MOST_THAT_MATTER = 40;
let isToBeTrained = true;
let report = new Lines(null);
let firstReport = "";

/** It names the addition and the functions that have done most. The compiler removes it if the trainee has got to them. */
function markOfTraining(): string {
  return name + ".tried";
}

/** For a trainee */
export function recallNames(): void {
  const all = linesIn(markOfTraining() + NAMES);
  if (all.length > 0) witness.names = new Set<string>(all);
}

/** It is not tried again for a while. */
const FAILED = ".alone";
const A_WEEK = 7 * 86400e3;

export function hasFailedToTrain(): boolean {
  const hasFailed = linesIn(markOfTraining()).slice(0, 1).some(made => !isBeingMade(made));
  if (hasFailed && mayBeTrained()) ruleOutTrainee();
  if (!hasFailed || !hasHadStudent()) return hasFailed;
  remove(markOfTraining());
  return false;
}

const MISSED = ".missed";

/** How many runs have begun without anybody having seen what matters, this one included */
export function countMiss(): int {
  const count = linesIn(name + MISSED).join().length + 1;
  succeeds(() => writeFileSync(name + MISSED, "x".repeat(count)));
  return count;
}

function hasHadStudent(): boolean {
  return existsSync(name + STUDIED);
}

/** For how many ms, if there have been students */
export function unseenAtFirst(): number {
  return Number(linesIn(name + STUDIED).at(0) ?? 0);
}

const LOADS = "loads";

/** A shadow cannot do that. */
export function isYetToLoadCode(): boolean {
  return !shadowing.hasLoadedCode && linesIn(name + STUDIED).at(1) === LOADS;
}

export function ruleOutTrainee(): void {
  writeFileSync(name + FAILED, "");
}

/** It sees all from the start, which a student does not. */
export function awaitsTrainee(): boolean {
  return mayBeTrained() && !hasBeenTrained();
}

function hasBeenTrained(): boolean {
  return numbered(name + ".trained").some(isComplete);
}

let isHandedOn = false;

export function mayBeTrained(): boolean {
  return trial > 0 || ageOf(name + FAILED) > A_WEEK;
}

function busiest(): Compiled[] {
  return compiled.filter(c => usesSoFar(c.code) > 64 && !c.code.isNative).sort((a, b) => guessedWork(b.code) - guessedWork(a.code)).slice(0, MOST_THAT_MATTER);
}

function thoseThatCount(): Compiled[] {
  const all = busiest(), least = all.reduce<number>((sum, c) => sum + guessedWork(c.code), 0) / 100;
  return all.filter(c => guessedWork(c.code) >= least);
}

/** Of the work */
export function partSeen(): number {
  const all = busiest(), sum = (some: Compiled[]): number => some.reduce<number>((work, c) => work + guessedWork(c.code), 0);
  return sum(all.filter(c => c.code.observed?.isSeen === true)) / Math.max(sum(all), 1);
}

function hasSeenForItself(): boolean {
  const all = busiest();
  return newcomers > 0 && 2 * all.filter(c => c.code.observed?.isSeen === true).length >= all.length;
}

/** What is to be added to the order */
function prepareTraining(made: string): string[] {
  const path = roomAmong(made + ".trained", MOST_PROFILES >> 1, "trained");
  if (firstReport !== "") linkSync(firstReport, path);
  if (firstReport !== "") return ["--await=" + path, "--tried=" + markOfTraining()];
  if (isHandedOn) linkSync(lastReport(), (firstReport = path));
  else report = openReport((firstReport = path));
  writeFileSync(markOfTraining() + NAMES, [...atomsInUse(), ...compiled.map(c => c.code.source).filter(isMadeUp).map(nameOfText)].join("\n"));
  writeFileSync(markOfTraining(), [made, ...thoseThatCount().map(c => c.fingerprint)].join("\n"));
  return ["--await=" + path, "--tried=" + markOfTraining()];
}

/** Other code is slow with fitted objects, and they stay if the addition is abandoned. */
function mayLackMuch(): boolean {
  return isLarge() && ((isAwaited && !isForNow) || !(isToBeTrained || hasBeenTrained()) || (wasAwaited && !isToBeTrained && partWithoutCopies() > 0.2));
}

let program: i32 = 0;
let claimed = "";
let mayRace = false;

function order(made: string, more: string[]): void {
  const args = [made + ".so", "--about=" + made, ...profilesOf(made).map(path => "--profile=" + path), ...more];
  if (trial > 0) args.push("--wait", trial % 2 === 0 ? "--" : "--lie=" + trial, trial % 3 === 0 ? "--" : "--all", trial % 4 < 2 ? "--final" : "--");
  if (getenv("DOUGH_FINAL") !== undefined) args.push("--final");
  if (isForStudents) args.push(getenv("DOUGH_WARY") ?? "--wary");
  if (serves || (isServing && isAwaited) || (made === name && mayLackMuch())) args.push(getenv("DOUGH_IF_IN_DOUBT") ?? "--loose");
  if (isServing && !hasEnded) args.push("--beside=" + program);
  if (!hasEnded) args.push("--claim=" + claimed);
  using compiler = toCompiler();
  if (compiler !== null) writeFileSync(made + ".so.busy", "");
  compiler?.send(args.join("\t"));
  const allowed = Math.min(5000 + timesAsLong * (performance.now() - startedAt), LONGEST_TRAINING);
  const answer = isToBeTrained ? (compiler?.next(true) ?? null) : "";
  if (answer === null) remove(made + ".so.busy");
  if (answer === null || (answer === "no" && (isHandedOn || !report.isClosed))) for (const end of ["", NAMES]) remove(markOfTraining() + end);
  if (answer !== null && answer !== "no") noteOrder(made === name);
  if (((hasStudied || student !== null) && !isForNow) || (hasHadSleeper && isLarge())) writeFileSync(name + STUDIED, Math.min(heirSentAt, unseenAtFirst() || Infinity) + (shadowing.hasLoadedCode ? "\n" + LOADS : ""));
  if (isHandedOn && mayBeTrained()) ruleOutTrainee();
  if (made === name && answer !== null && answer !== "no" && more.includes("--near=2")) writeFileSync(name + SMALL, "");
  else if (made === name && answer !== null && answer !== "no" && !more.includes("--larger")) remove(name + SMALL);
  if (made === name && isAwaited && !serves) writeFileSync(name + LATE, "");
  else if (made === name && answer !== null) remove(name + LATE);
  if (!isToBeTrained && (!isCaredFor || hasStudiedBriefly || hasSeenForItself())) for (const path of [markOfTraining(), name + MISSED]) remove(path);
  if (answer === "go" && isHandedOn) letGoOn(allowed);
  isHandedOn = false;
  if (answer === "go" && (mayRace ||= !report.isClosed)) startRace(made);
  if (answer === "go" && !report.isClosed) startTrainee(report, [allowed, lender, performance.now() - startedAt, tookInAll].join("\t"));
  if (trial > 0) compiler?.next(true);
}

/** In ms of a processor */
let tookInAll: number = 0;
const LONGEST_RACE = Number(getenv("DOUGH_LONGEST_RACE") ?? 15000);

/** Plaits know more of what runs once than an addition can. Racers have no copies of modules, nor has who goes without. */
function startRace(made: string): void {
  remove(made + RACE);
  if (trial > 0 || serves || !hasEnded || modules.areTiered || tookInAll > LONGEST_RACE) return;
  writeFileSync(made + READINGS, readingsSoFar());
  using result = openReport(made + RACE);
  for (const withIt of result.isClosed ? [] : [0, 1]) startTrainee(Lines.like(result.number), [RACES, withIt, made, tookInAll].join("\t"));
}

const NEGLIGIBLE = 200;
let inVain: Set<string> | null = null;

function ordersCarriedOut(now: string): Gc<string[]>[] {
  return linesIn(name + ASKED).map<Gc<string[]>>(line => line.split(" ")).filter(words => words[0] !== now);
}

function additionsAtHand(): string {
  return digest(stampOf(name + ".so") + (lender === "" ? "" : stampOf(lender + ".so")));
}

let hasOrderedOwn = false;

function noteOrder(isOwn: boolean): void {
  hasOrderedOwn ||= isOwn;
  const isMeant = (file: string): boolean => hasOrderedOwn || isInPackage(file) || file.startsWith("node:");
  const now = additionsAtHand(), run = compiled.filter(c => guessedWork(c.code) >= NEGLIGIBLE && isMeant(c.code.source.base)).map(c => c.brief);
  const lines = [...ordersCarriedOut(now).slice(-1).map(words => words.join(" ")), [now, ...run, ...[...lengths.keys()].filter(isMeant).map(digest)].join(" ")];
  writeFileSync(name + ASKED, lines.join("\n"));
}

/** It has been ordered twice. */
function isInVain(what: string): boolean {
  if (inVain === null) {
    const all = ordersCarriedOut(additionsAtHand()), first = new Set<string>(all.length > 1 ? all[0] : []);
    inVain = new Set<string>(all.length > 1 ? all[1].filter(each => first.has(each)) : []);
  }
  return inVain.has(what);
}

let mayHaveOwn: boolean | null = null;

function isOfInterest(file: string): boolean {
  return (mayHaveOwn ??= trial > 0 || !(isOnlyForPackages || isPassing())) || isInPackage(file);
}

function workToSpare(c: Compiled): number {
  const work = guessedWork(c.code);
  return trial > 0 || (work >= NEGLIGIBLE && isOfInterest(c.code.source.base) && !isInVain(c.brief)) ? work : 0;
}

function parsingToSpare(file: string): number {
  return trial === 0 && (!isOfInterest(file) || isInVain(digest(file))) ? 0 : WORK_FOR_A_UNIT * lengths.get(file)!;
}

/** In ms */
const PATIENCE_AT_THE_END = 20000;

function hearFromScout(): void {
  const isDone = student !== null && (!isHandedOn || sleeper !== null);
  if (isDone) student!.send("ended");
  if (isDone) hearFromStudent(student!.within(PATIENCE_AT_THE_END));
  scout?.send("ended");
  for (let line = scout?.within(PATIENCE_AT_THE_END); line != null; line = scout?.within(PATIENCE_AT_THE_END)) if (line.startsWith("over ")) takeOver(line.slice(5));
}

/** The first has all that was run before there were copies. Of the others the oldest makes room. */
function roomAmong(prefix: string, most: int, what: string): string {
  const mark = work + "/" + what + digest(prefix), before = linesIn(mark).at(0);
  const path = before ?? findRoomAmong(prefix, most);
  if (before === undefined && work !== "") succeeds(() => writeFileSync(mark, path));
  remove(path);
  return path;
}

function findRoomAmong(prefix: string, most: int): string {
  const all = numbered(prefix);
  const age = (path: string): number => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const isEmpty = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.size === 0;
  return all.find(isEmpty) ?? (all.length < most ? prefix + all.length : all.slice(1).sort((a, b) => age(a) - age(b))[0]);
}

let hasKept = false;

/** For an order that can wait */
export function keepStudy(): void {
  hasKept = succeeds(() => linkSync(reportOfScout(), roomAmong(name + ".profile", MOST_PROFILES, "scouted")));
  forgetStudy();
}

/** What is to be added to the order */
function leaveProfile(made: string): string[] {
  const scouted: string[] = [];
  for (const report of reportsOfScouts()) {
    const path = roomAmong(made + ".profile", MOST_PROFILES, digest(report));
    linkSync(report, path);
    scouted.push(path);
  }
  modules.used(made);
  if (newcomers > 0 || !(hasScouted || hasKept || isToBeTrained)) writeProfileTo(roomAmong(made + ".profile", MOST_PROFILES, "seen" + timesForgotten));
  return [...scouted.map(path => "--await=" + path), ...(isToBeTrained ? prepareTraining(made) : [])];
}

/** Of the files that have been parsed, and that an addition could spare that. */
const lengths = new Map<string, int>();
const WORK_FOR_A_UNIT = 2;
let parsed: int = 0;

export function noteParsed(file: string, length: int): void {
  if ((hasOwn || lender !== "") && covered.has(file)) return;
  lengths.set(file, length);
  parsed += length;
}

const MUCH_TEXT = Number(getenv("DOUGH_MUCH_TEXT") ?? 262144);
const TEXT_FOR_A_UNIT = 100;
const AT_MOST_TIMES = 40;

/** A program that has much text is soon going to do something else. */
export function unitsToCome(units: number): number {
  return Math.max(units, parsed / TEXT_FOR_A_UNIT) * (keepsPlaits() ? 1 : Math.min(Math.max((parsed / MUCH_TEXT) ** 3, 1), AT_MOST_TIMES));
}

function guessedInAll(): number {
  return compiled.reduce<number>((sum, c) => sum + guessedWork(c.code), 0);
}

/** Those who have watched have not seen much of it. */
function isInTheDark(): boolean {
  return guessedInAll() > 4 * interpretedInAll;
}

/** What a millisecond in plaits counts for */
const WORK_IN_PLAITS = 5e4;
let plaitedAt: number = Infinity;
let workForAPlaitedUnit: number = 0;

export function beginToTime(): void {
  if (plaitedAt === Infinity) plaitedAt = processorTime();
}

export function weighPlaits(): void {
  const units = compiled.reduce<number>((sum, c) => (c.code.notes?.isUsed === true ? sum + c.code.ops.length : sum), 0);
  workForAPlaitedUnit = units === 0 ? 0 : (WORK_IN_PLAITS * partWithoutCopies() * Math.max(processorTime() - plaitedAt, 0)) / units;
}

export function guessedWork(code: Code): number {
  return (usesSoFar(code) * Math.min(code.ops.length, 400)) / 8 + (code.notes?.isUsed === true ? workForAPlaitedUnit * code.ops.length : 0);
}

/** For what has only been watched now and then */
const WITH_GAPS = (getenv("DOUGH_WITH_GAPS") ?? "--final --near=2").split(" ");

/** The next run may get another input. */
const TO_LAST = (getenv("DOUGH_TO_LAST") ?? "--final --near=2 --wary").split(" ");
const TO_LEND = (getenv("DOUGH_TO_LEND") ?? "--final --wary").split(" ");

function toLast(): string[] {
  return isAwaited || trial > 0 || serves || isServing || !(hasTakenIn() || profilesOf(name).length >= 2) ? [] : hasOwn ? TO_LEND.slice() : TO_LAST.slice();
}

/** For a program that takes it while it runs, and has objects from before. The next run is better off with another. */
const FOR_NOW = (getenv("DOUGH_FOR_NOW") ?? "--late").split(" ");
const LATE = ".late";
let isAwaited = false;
let wasAwaited = false;
let hasEnded = false;

/** The program has not lived to take it. */
function callOff(): void {
  if (!wasAwaited || !hasStudied || !hasEnded) return;
  writeFileSync(name + ".so" + OFF, "");
  for (let i = 0; i < 20 && existsSync(name + ".so.busy"); i++) sleep(100);
  remove(name + ".so" + OFF);
}

/** Who is at it clears up. */
export function turnDown(): void {
  wasAwaited = false;
  if (existsSync(name + ".so.busy")) writeFileSync(name + ".so" + OFF, "");
  else remove(name + ".so");
}

function isToBeMadeAgain(): boolean {
  return trial === 0 && existsSync(name + LATE) && (wasAwaited || !isBeingMade(name));
}

/** It has come while the addition was being made. */
function hasUnusedProfile(): boolean {
  return hasOwn && trial === 0 && !isBeingMade(name) && numbered(name + ".profile").some(path => ageOf(path) < ageOf(name + ASKED) - 1000);
}

/** Copies of packages have to call what plaits have in place. */
function hasPlaitsOfItsOwn(): boolean {
  const isOwn = (file: string): boolean => !isInPackage(file) && !file.startsWith("node:");
  if (performance.now() - startedAt < OF_USE) return false;
  return compiled.some(c => c.code.notes?.isUsed === true && !c.code.source.isInternal && isOwn(c.code.source.base) && workToSpare(c) > 0);
}

function remember(isWorthIt: boolean): void {
  writeOutlines(name + ".outlines", () => unique() + ".outlines");
  if (!isWorthIt) return;
  const done = workByFile();
  const add = (file: string, amount: number): void => void done.set(file, (done.get(file) ?? 0) + amount);
  for (let k = 0; hasScouted && k <= casts; k++) for (const line of linesIn(work + "/work" + k)) add(line.slice(line.indexOf(" ") + 1), parseFloat(line) || 0);
  for (const c of isInTheDark() ? compiled : []) add(c.code.source.base, workToSpare(c));
  for (const file of lengths.keys()) add(file, parsingToSpare(file));
  const sum = (counts: (file: string) => boolean): number => [...done].reduce<number>((all, [file, amount]) => (counts(file) ? all + amount : all), 0);
  const inPackages = sum(isInPackage), builtIn = sum(file => file.startsWith("node:"));
  const least = trial > 0 ? 0 : WORTH_REMEMBERING;
  const library = new Library(directory!, lender, done);
  const isServed = !hasOwn && !isForStudents && !isServing && library.name !== "" && (lender !== "" || (inPackages > least && !library.rivals().some(hasLostRace)));
  if ((!isServed || sum(() => true) - inPackages - builtIn > least / (isInTheDark() ? 8 : 1) || hasPlaitsOfItsOwn()) && !isBeingMade(name) && isOfInterest("")) {
    if (lender !== "") borrowProfiles(lender, name);
    const hasGaps = !(isToBeTrained || hasScouted || hasKept || trial > 0);
    order(name, [...(hasGaps ? WITH_GAPS : toLast()), ...(isAwaited ? FOR_NOW : []), ...leaveProfile(name)]);
  } else if (newcomers > 0 && !isToBeTrained && !isServed && isBeingMade(name) && isOfInterest("")) leaveProfile(name);
  if (!isServed || inPackages + builtIn <= least * 2 ** (lender === "" ? 0 : numbered(lender + ".profile").length)) return;
  if (isBeingMade(library.name) || isPassing(library.files[0]) || (trial === 0 && library.rivals().some(isBeingMade))) return;
  const list = library.enter(unique());
  const more = leaveProfile(library.name);
  const isFirst = trial === 0 && !existsSync(library.name + ".so");
  if (isFirst) writeFileSync(library.name + SMALL, list);
  else remove(library.name + SMALL);
  order(library.name, ["--only=" + list, ...(trial > 0 ? [] : TO_LEND), isFirst ? "--near=2" : "--", ...more]);
}

/** In ms */
const OF_USE = 100;

function hasSmallLender(): boolean {
  return lender !== "" && performance.now() - startedAt > OF_USE && existsSync(lender + SMALL) && !isBeingMade(lender);
}

function hasSmallOwn(): boolean {
  return hasOwn && !serves && !isServing && performance.now() - startedAt > OF_USE && existsSync(name + SMALL) && !isBeingMade(name);
}

/** It has been of use. */
function enlarge(): void {
  isToBeTrained = false;
  if (hasSmallOwn() && !isAwaited) order(name, [...TO_LEND, "--larger"]);
  if (hasSmallLender()) order(lender, ["--only=" + linesIn(lender + SMALL).join(), ...TO_LEND, "--larger"]);
}

/** For the next run. There is a `code` if nothing else is left to do but to end with it. */
export function endTiers(code: u8 | null): void {
  if (part === Guise.Racer) endRace();
  if (part === Guise.Program && !serves) noteTime();
  if (name === "" && !takesAdditions()) modules.end();
  if (name === "") return doubtRace();
  if (part === Guise.Program && !serves) notePace();
  if (hasGoneAstray()) process.exit(0);
  if (part !== Guise.Program) leave();
  if (WAITS_FOR_LESSON) return;
  hasEnded = true;
  tookInAll = processorTime();
  modules.end();
  weighPlaits();
  tell(["at the end:", effort.looks, "looks,", newcomers, "functions,", spent.toFixed(0), "ms spent,", inCopies.toFixed(0), "in copies"].join(" "));
  if (hasNoRoom || (serves && hasStudiedBriefly && newcomers === 0)) return orGiveUp(() => remember(false));
  if (!isFollowing() && student === null && !hasStudied && !isWorthIt() && !hasSmallLender() && !hasSmallOwn() && !hasUnusedProfile() && !isToBeMadeAgain()) return orGiveUp(() => remember(false));
  const kept = [scout, compiler, student, sleeper].map<i32>(line => line?.number ?? -1);
  if (trial > 0) wrapUp();
  else if (code === null) afterwards(60, wrapUp, ...kept);
  else afterTheEnd(code, 60, wrapUp, ...kept);
}

function workSoFar(): number {
  const seen = isInTheDark() ? guessedInAll() : interpretedInAll;
  return [...lengths.values()].reduce<number>((sum, length) => sum + WORK_FOR_A_UNIT * length, seen);
}

let remembered: number = 0;
let seenByThen: number = -1;

/** That it has seen itself */
export function hasWrittenAll(): boolean {
  return trial === 0 && seenByThen === instructionsSoFar();
}

function isWorthIt(): boolean {
  if (getenv("DOUGH_LOAD") !== undefined || trial > 0 || WAITS_FOR_LESSON) return getenv("DOUGH_LOAD") === undefined && warmAt !== 0;
  if (lender !== "" && !hasOwn && remembered === 0 && hasPlaitsOfItsOwn()) return true;
  if (workSoFar() - remembered < WORTH_REMEMBERING) return false;
  const seen = isInTheDark() ? compiled.reduce<number>((sum, c) => sum + workToSpare(c), 0) : interpretedInAll / 2 ** (hasOwn ? numbered(name + ".profile").length : 0);
  return [...lengths.keys()].reduce<number>((sum, file) => sum + parsingToSpare(file), seen) >= WORTH_REMEMBERING;
}

function startAfresh(): void {
  callOff();
  forgetLessons();
  hasKept = false;
  remembered = 0;
  for (const path of numbered(name + ".profile")) remove(path);
}

function wrapUp(): void {
  isToBeTrained &&= isCaredFor && (trial > 0 || !((serves && hasStudiedBriefly) || hasSeenForItself()));
  succeeds(() => {
    isHandedOn = isToBeTrained && hasEnded && heir() !== null;
    if (isForNow && hasEnded && isToBeTrained && !isBeyondTrainees()) startAfresh();
    hearFromScout();
    const isLeftToTheNext = isToBeTrained && !hasScouted && !isHandedOn && !mayBeTrained();
    isToBeTrained &&= isHandedOn || mayBeTrained();
    callOff();
    const hasNews = isToBeTrained || hasScouted || hasKept || newcomers > 0 || !(isLeftToTheNext || hasStudied);
    remember(isWorthIt() ? hasNews : isToBeTrained && hasStudied);
    if (isLeftToTheNext && !isForStudents && isWorthIt()) writeFileSync(markOfTraining(), name);
    enlarge();
    if (!isAwaited && !isBeingMade(name) && (hasUnusedProfile() || isToBeMadeAgain())) order(name, toLast());
  });
  report.close();
}

/** In ms. A program may be ended without having a say. */
const A_GOOD_WHILE = trial > 0 ? Infinity : Number(getenv("DOUGH_A_GOOD_WHILE") ?? 3000);
const SETTLED = 1000;
let rememberAfter: number = A_GOOD_WHILE;

export function rememberSoon(): void {
  rememberAfter = 0;
}

export function hasMuchToLearn(): boolean {
  weighPlaits();
  return isWorthIt();
}

/** It costs copies of pages. Unless it is `isLikely` to be of use, it waits for longer. */
export function rememberIfSettled(now: number, isLikely: boolean): void {
  const age = now - startedAt;
  if (student !== null || (sleeper !== null && !hasStudied && isLarge()) || (isPutOff && rememberAfter > 0 && shadowing.isAwaited())) return;
  if (age < rememberAfter * (isLikely ? 1 : isForStudents ? 100 : 10) || (now - deliveredAt < SETTLED && age < 2 * rememberAfter)) return;
  rememberAfter = 4 * age;
  reapShadows();
  weighPlaits();
  if (hasNoRoom || !isWorthIt() || isBeingMade(name) || isBeingMade(lender)) return;
  if ((isAwaited = expectAddition())) timesAsLong = IF_AWAITED;
  const isForTheEnd = isToBeTrained && (sleeper !== null || (hasStudied && (!hasBeenTrained() || !mayBeTrained())));
  isToBeTrained &&= !hasStudied;
  program = sys.processNumber();
  claimed = claim();
  if (hasStudied) wrapUp();
  else meanwhile(60, wrapUp);
  tell("remembers in " + (performance.now() - now).toFixed(1));
  if (hasStudied) forgetStudy();
  remembered = workSoFar();
  seenByThen = instructionsSoFar();
  [isToBeTrained, wasAwaited, isAwaited, timesAsLong] = [isForTheEnd, isAwaited, false, USUALLY];
  hasKept = false;
}

/** A program that waits does not tick. */
export function lookUpFromRest(): void {
  if (name === "" || part !== Guise.Program || realm !== firstRealm || sample.isOn || performance.now() - startedAt < rememberAfter) return;
  orGiveUp(() => (scout !== null ? follow(scout) : rememberIfSettled(performance.now(), true)));
}

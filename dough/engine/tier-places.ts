"use dough";
// Where additions are kept, and which of them a program starts with
import { heapMade, check, excused, getenv, int, isPreserved, Launch, load32, loadAddition, makeConstants, memoryAtHand, Path, ration, startAfresh, sys, takesAdditions, whenResumed } from "dough";
import { swapWordOfAll, wordOfAll } from "dough";
import { isMainThread } from "node:worker_threads";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readlinkSync, readSync, statSync, writeFileSync } from "node:fs";
import { adoptAll, askLater, beginTiers, digest, foresight, isForAll, isInPackage, keepCalls, leaveCopiesAlone, loadPreparedAfter, lendersFor, forgetMarks, lentAmong, linesIn, loaded, modules, nameOfPlan } from "./index.ts";
import { isAsMuch, isBehind, letBeAsked, noteCopies, numberByCopies, orGiveUp, packagesNamedIn, processorTime, profilesOf, racesAlone, racesForLender, recallOutlines, remove, retire, SCRATCH, shadowing, watching } from "./index.ts";
import { Lines, listenAt } from "../bun/net/lines.ts";
import { claim } from "../bun/net/processors.ts";

/** How the name of the usual directory begins */
export const USUAL = "dough-tiers-";
/** Has the profiles, what has been compiled from them, and the socket of the compiler. */
let caches = placeOfCaches();
/** Not every command runs a program. */
let isToBeFound = false;
export let directory = findDirectory();
const tells = getenv("DOUGH_TELL") !== undefined;
/** For tests: additions that are there already, to be loaded one after the other. */
export const prepared = (takesAdditions() ? getenv("DOUGH_LOAD_LATER")?.split(",") : undefined) ?? [];
export let isTiered = directory !== undefined || prepared.length > 0;
whenResumed(() => {
  if (!isMainThread) return void (caches = placeOfCaches());
  if (!isTiered) return getenv("DOUGH_TIER") ? startAfresh() : undefined;
  caches = placeOfCaches();
  isToBeFound = isForAll && takesAdditions() && caches !== "" && (getenv("DOUGH_TIER") ?? getenv("DOUGH_TRAINEE")) === undefined;
  if (!isToBeFound) findAgain(findDirectory());
});

function findAgain(found: string | undefined): void {
  directory = found;
  if (directory !== undefined) return;
  if (!isForAll) startAfresh();
  doWithout();
}

function doWithout(): void {
  isTiered = watching.isOn = watching.takesNotes = watching.isLazy = false;
}

/** Of additions that have been loaded, from 1 on. */
export const generations: { current: u8 } = { current: 0 };

/** For tests: the compiler is asked early and often, it is told to do what is not worth it, by this number, and the program waits for it. */
export const trial = Number(getenv("DOUGH_TRIAL") ?? 0) | 0;

export let name = "";
export let startedAt: number = 0;
/** Of the addition that is for packages, if it has been loaded. */
export let lender = "";
export let hasOwn = false;

export function tell(what: string): void {
  if (tells) console.error((shadowing.isOn ? "shadow: " : "tier: ") + performance.now().toFixed(0) + " ms: " + what);
}

/** Who unpacks or copies a file can give it any time but that of the last change. */
export function stampOf(path: string, withChange: boolean = false): string {
  const s = statSync(path, { throwIfNoEntry: false });
  return s === undefined ? "" : s.size + " " + s.mtimeMs + (withChange ? " " + s.ctimeMs : "");
}

/** Of an addition. Archives keep whole seconds. */
export function markOf(path: string): string {
  const s = statSync(path, { throwIfNoEntry: false });
  return s === undefined ? "none" : s.size + " " + Math.floor(s.mtimeMs / 1000);
}

function bytesAt(path: string, at: int, count: int): Uint8Array {
  const fd = openSync(path, 0o2000000), bytes = new Uint8Array(count);
  readSync(fd, bytes, 0, count, at);
  closeSync(fd);
  return bytes;
}

/** See aot-carried.ts. */
export function carriesCompiler(self: string): boolean {
  return bytesAt(self, 12, 4).join() !== "0,0,0,0";
}

/** What `build --compile` makes carries the same, so they unpack it once. The sizes of the pieces tell it. */
function placeToUnpack(self: string, otherwise: string): string {
  const header = bytesAt(self, 0, 64);
  check(header.length === 64);
  if (getenv("DOUGH_TIER") !== undefined || load32(header, 12) === 0) return otherwise;
  const place = caches + "/" + USUAL + digest(bytesAt(self, load32(header, 40) + load32(header, 12) - 64, 64).join());
  succeeds(() => make(place));
  return safePlace(place) || otherwise;
}

/** The file may begin with the executable that it is an image of. */
export function compilerFor(image: string): string {
  return existsSync(image) && bytesAt(image, 0, 4).join() === "127,69,76,70" ? image : readlinkSync("/proc/self/exe");
}

function findDirectory(): string | undefined {
  return takesAdditions() ? (getenv("DOUGH_TIER") ?? usualDirectory()) || undefined : undefined;
}

function placeOfCaches(): string {
  if (isPreserved() || ["LOAD", "LOAD_LATER", "IMAGE", "PROFILE", "FORESEE"].some(name => getenv("DOUGH_" + name) !== undefined)) return "";
  const home = getenv("HOME");
  return getenv("XDG_CACHE_HOME") ?? (home === undefined ? "" : home + "/.cache");
}

/**
 * What is in there is executed, so nobody else may write to it, or put something else in its place. The path without links, or "".
 * A group with the number of the user is taken to be his own.
 */
export function safePlace(path: string, links = 8): string {
  const me = int(sys.effectiveUser()), top = lstatSync("/", { throwIfNoEntry: true })!.uid;
  if (!path.startsWith("/")) return "";
  for (let start = 0, end = 0; end < path.length; start = end) {
    const next = path.indexOf("/", start + 1);
    end = next < 0 ? path.length : next;
    const it = lstatSync(path.slice(0, end), { throwIfNoEntry: false });
    if (it === undefined || (it.uid !== me && it.uid !== top)) return "";
    if (it.isSymbolicLink()) {
      const to = readlinkSync(path.slice(0, end));
      return links === 0 ? "" : safePlace((to.startsWith("/") ? "" : path.slice(0, start + 1)) + to + path.slice(end), links - 1);
    }
    const isOpen = (it.mode & (it.gid === me ? 0o2 : 0o22)) !== 0 && (it.mode & 0o1000) === 0;
    if (end < path.length ? isOpen : it.uid !== me || (it.mode & 0o77) !== 0) return "";
  }
  return path;
}

/** For an executable that has the compilers in it, and an image to start them from */
function usualDirectory(): string {
  if (isPreserved()) return getenv("DOUGH_STOP") === "1" && excused(() => existsSync(readlinkSync("/proc/self/exe") + ".ahead") || carriesCompiler("/proc/self/exe")) ? "yet to be found" : "";
  if (caches === "") return "";
  try {
    const self = readlinkSync("/proc/self/exe");
    const usual = caches + "/" + USUAL + digest(self + stampOf(self));
    const found = safePlace(usual);
    if (found !== "" || existsSync(usual) || !(existsSync(self + ".ahead") || carriesCompiler(self))) return found;
    make(usual);
    return safePlace(usual);
  } catch {
    return "";
  }
}

export function forgetName(): void {
  name = "";
}

function make(path: string): void {
  for (const each of [path.slice(0, path.lastIndexOf("/")), path]) if (!existsSync(each)) mkdirSync(each, 0o700);
}

/** Where what has been compiled is kept, or "". */
export function placeOfTiers(): string {
  return name === "" || shadowing.isOn ? "" : directory!;
}

/** Of the words of all isolates, those that say where it is */
const TOLD = 1024;
let told = "";

export function tellOthers(place: string): void {
  const length = place.length < TOLD ? place.length : 0;
  for (let i = 0; i < length; i++) swapWordOfAll(i + 1, wordOfAll(i + 1), place.charCodeAt(i));
  swapWordOfAll(0, wordOfAll(0), length);
}

/** Copies of WebAssembly are for all isolates. */
export function placeOfModules(): string {
  if (takesAdditions()) return foresight.isWanted ? "" : placeOfTiers();
  if (told !== "") return told;
  for (let i = 0, length = Math.min(wordOfAll(0), TOLD - 1); i < length; i++) told += String.fromCharCode(wordOfAll(i + 1) & 0xffff);
  if (told !== "") letBeAsked();
  return told;
}

/** In bytes */
const MEMORY_TO_BEGIN = Number(getenv("DOUGH_MEMORY_TO_BEGIN") ?? 2e9);
const DISK_TO_BEGIN = 2e9;
/** A compiler takes such a part of a ration of processors */
const SHARED_BY = 4;

/** ST_NOEXEC */
const NOTHING_RUNS = 8;

export function hasRoomToCompile(where: string, isToRunThere: boolean = false): boolean {
  const system = new BigInt64Array(15);
  if (memoryAtHand() <= MEMORY_TO_BEGIN || ration() < SHARED_BY || sys.describeSystemAt(Path.of(where)!, system) !== 0) return false;
  return Number(system[1]) * Number(system[4]) > DISK_TO_BEGIN && !(isToRunThere && (Number(system[10]) & NOTHING_RUNS) !== 0);
}

/** `expected`: how many times it is about to be called */
export function toCompiler(where: string = directory!, expected: int = 1): Lines | null {
  const socket = where + "/socket", running = Lines.to(socket);
  if (running !== null) return running;
  const self = readlinkSync("/proc/self/exe"), image = existsSync(self + ".ahead") ? self + ".ahead" : placeToUnpack(self, where) + "/ahead";
  if ((!existsSync(image) && !carriesCompiler(self)) || !hasRoomToCompile(where, true)) return null;
  remove(socket);
  using listener = listenAt(socket);
  if (listener === null) return null;
  const nothing = openSync("/dev/null", 0o2000002);
  using launch = new Launch();
  for (const fd of [listener.number, nothing, tells ? 2 : nothing]) launch.share(fd);
  const settings = ["DOUGH_IMAGE=" + image, "DOUGH_THREADS=0", ...(getenv("DOUGH_PUSHY") === undefined ? ["DOUGH_POLITE=19"] : [])];
  if (ration() < Infinity) settings.push("DOUGH_PROCESSORS=" + Math.trunc(ration() / SHARED_BY));
  launch.start(compilerFor(image), [self, "aot", "", "", socket, "--serve", "--is-listening", "--at-first=" + expected, "--claim=" + claim()], settings, "/", { isDetached: true, user: -1, group: -1 });
  closeSync(nothing);
  return Lines.to(socket);
}

export function open(path: string): boolean {
  modules.findCopies();
  makeConstants();
  const isLoaded = loadAddition(path);
  if (isLoaded) noteCopies();
  tell((isLoaded ? "loaded " : "refused ") + path);
  check(isLoaded || directory !== undefined);
  return isLoaded;
}

/** The directory may be full, or gone, or somebody else's. */
export function succeeds(step: () => void): boolean {
  try {
    step();
    return true;
  } catch {
    return false;
  }
}

export let stampInUse = "";

export function load(path: string): boolean {
  keepCalls();
  stampInUse = digest(path + stampOf(path));
  if (!open(path)) return false;
  if (directory !== undefined && nameOfPlan() !== "") numberByCopies();
  leaveCopiesAlone();
  retire();
  generations.current++;
  adoptAll();
  return true;
}

/** What the addition that has been loaded knows as it is. */
export let covered = new Set<string>();
let isAsItWas = false;

/** A line for each file, then one for its stamp. None if the addition has been cut short or written to. */
function madeFrom(addition: string): string[] {
  const lines = linesIn(addition + ".files");
  return lines.at(0) === markOf(addition) ? lines.slice(1) : [];
}

export function isIntact(addition: string): boolean {
  return madeFrom(addition).length > 0;
}

/** The copies for what has not been edited are still good. */
function isOfUse(addition: string): boolean {
  const lines = madeFrom(addition), same: string[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (stampOf(lines[i]) === lines[i + 1]) same.push(lines[i]);
    else if (isInPackage(lines[i])) return false;
  }
  covered = new Set<string>(same);
  isAsItWas = 2 * same.length === lines.length;
  return lines.length === 1 || (same.length > 0 && (2 * same.length === lines.length || same.some(path => !isInPackage(path))));
}

/** All else is changed before it is run, or not worth it. */
export let isOnlyForPackages = false;

let file = "";

/** In ms. What has just been written, and does not take long, is seldom run again as it is. */
const FRESH = 20000;
const BRIEF = 1000;

export function isPassing(path: string = file): boolean {
  return trial === 0 && performance.now() - startedAt < BRIEF && ageOf(path) < Number(getenv("DOUGH_FRESH") ?? FRESH);
}

/** Where the image of the compiler is or is going to be */
export function placeOfCompiler(otherwise: string): string {
  const self = readlinkSync("/proc/self/exe");
  if (existsSync(self + ".ahead")) return self + ".ahead";
  return carriesCompiler(self) ? ((isToBeFound ? usualDirectory() : directory) || otherwise) + "/ahead" : "";
}

export function startTiers(program: string, forPackages: boolean = false): void {
  isOnlyForPackages = forPackages;
  file = program;
  shadowing.hasAsked = false;
  if (prepared.length > 0) loadPreparedAfter(Number(getenv("DOUGH_LATER")) | 0);
  if (isToBeFound) findAgain(usualDirectory() || undefined);
  isToBeFound = false;
  if (directory === undefined) return shadowing.isOn && getenv("DOUGH_REHEARSE") === undefined ? process.exit(0) : undefined;
  startedAt = performance.now();
  name = directory + "/" + digest(program);
  orGiveUp(recall);
  if (name !== "") orGiveUp(beginTiers);
  tellOthers(placeOfTiers());
}

/** In ms, without the addition and with it */
export const RACE = ".race";
/** A line for each of the last orders: the additions that there were, and what ran without them. */
export const ASKED = ".asked";
/** There is somebody else to watch it. */
export const STUDIED = ".studied";
let lostRace = "";
let withoutAddition: number = 0;

export function hasLostRace(made: string): boolean {
  const [alone, other] = [...linesIn(made + RACE), "", ""].map(line => line.trim());
  withoutAddition = parseFloat(alone);
  return parseFloat(other) > 1.04 * withoutAddition + 2 && other.endsWith(" " + stampOf(made + ".so"));
}

function goWithout(): void {
  tell("goes without");
  lostRace = name + RACE;
  name = "";
  doWithout();
}

/** It has done something else this time. */
export function doubtRace(): void {
  if (lostRace !== "" && processorTime() > 3 * withoutAddition + 1000) succeeds(() => remove(lostRace));
}

/** Where there is no race the runs tell: the command, ms without an addition, the addition, ms with it, how many have lost, and the bytes made without */
const TOOK = ".took";
const WORTH_TIMING = Number(getenv("DOUGH_WORTH_TIMING") ?? 2000);
let timesIn = "";
let stampOfOwn = "";
export let hasBegunWithOwn = false;

function timesSoFar(): string[] {
  const words = (linesIn(timesIn).at(0) ?? "").split("\t");
  return words.length === 6 && words[0] === command ? words : [command, "0", "", "0", "0", "0"];
}

export let command = "";

/** Where it is going to write makes no difference. */
function spellCommand(): string {
  return digest([process.cwd(), ...process.argv.map(word => (word.includes("/") && !existsSync(word.slice(word.indexOf("=") + 1)) ? "" : word))].join("\n"));
}

/** What has not does the same the next time. */
export function hasTakenIn(): boolean {
  const last = process.argv[process.argv.length - 1];
  return shadowing.hasAsked || shadowing.events() > 0 || !file.endsWith(last.slice(last.lastIndexOf("/") + 1));
}

export function noteTime(): void {
  const took = isBehind ? 1e9 : Math.ceil(processorTime());
  if (took < WORTH_TIMING || trial > 0 || timesIn === "") return;
  const [, alone, stamp, other, lost, made] = timesSoFar(), best = stamp === stampOfOwn ? Math.min(Number(other), took) : took;
  if (hasBegunWithOwn && !isAsMuch((heapMade() + LITTLE) / (Number(made) + LITTLE))) return;
  const words = hasBegunWithOwn ? [command, alone, stampOfOwn, best, best > LOST * Number(alone) ? lost : 0, made] : [command, took, stamp, other, lost, heapMade()];
  succeeds(() => writeFileSync(timesIn, words.join("\t")));
}

const LOST = 1.1;
/** In bytes */
const LITTLE = 8e6;

/** So many have, with this one. */
function lostInUse(): int {
  if (isAsItWas && linesIn(name + RACE).at(1)?.trim().endsWith(" " + stampOfOwn) === true) return 0;
  const [, alone, stamp, other, lost] = timesSoFar();
  return stamp === stampOfOwn && Number(alone) > 0 && Number(other) > LOST * Number(alone) ? (Number(lost) | 0) + 1 : 0;
}

/** What has been seen is kept. */
function learnAgain(): void {
  tell("learns again");
  for (const end of [".so", ASKED, STUDIED]) remove(name + end);
  writeFileSync(timesIn, timesSoFar().map((word, i) => (i === 4 ? "1" : word)).join("\t"));
}

/** A command that has not started them by now has no name to keep anything under. */
export function lastCallForTiers(): void {
  if (name === "" && directory !== undefined && generations.current === 0) doWithout();
}

function recall(): void {
  if (getenv("DOUGH_TIER") !== undefined) make(directory!);
  recallOutlines(name + ".outlines");
  if (generations.current !== 0) return askLater();
  timesIn = name + TOOK;
  command = spellCommand();
  if (racesForLender() || !existsSync(name + ".so")) return;
  stampOfOwn = stampOf(name + ".so");
  const isGood = isOfUse(name + ".so"), lost = isGood && !shadowing.isOn ? lostInUse() : 0;
  if (isGood && (racesAlone() || lost > 1 || (!shadowing.isOn && isAsItWas && hasLostRace(name)))) return goWithout();
  if (lost === 1) return isBeingMade(name) ? goWithout() : learnAgain();
  if ((hasBegunWithOwn = hasOwn = isGood && load(name + ".so"))) return;
  remove(name + ".so");
  for (const path of profilesOf(name).reverse()) remove(path);
}

export function lentIn(text: string): Set<string> {
  return lentAmong(directory!, packagesNamedIn(text));
}

/** Another program may have left copies for these files. */
export function borrowFor(files: string[]): void {
  orGiveUp(() => borrow(lendersFor(directory!, files).filter(each => !hasLostRace(each))));
}

export function borrow(lenders: string[]): void {
  lender = lenders.find(each => isOfUse(each + ".so") && load(each + ".so")) ?? "";
}

/** In the last so many ms */
export function whatHasCome(ms: number, mayBeLent: boolean): string | undefined {
  forgetMarks();
  return [name, ...(mayBeLent ? lendersFor(directory!, [...loaded].filter(isInPackage)) : [])].find(each => ageOf(each + ".so") < ms && isOfUse(each + ".so") && (each === name || !hasLostRace(each)));
}

export function loadLate(made: string): void {
  if (made === name) hasOwn = load(name + ".so");
  else borrow([made]);
}

export function ageOf(path: string): number {
  return Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0);
}

/** Beside an addition that is being made and is not wanted any more */
export const OFF = ".off";

/** Or it has failed, and would again. */
export function isBeingMade(made: string): boolean {
  return ageOf(made + ".so.busy") < 90e3 || (trial === 0 && ageOf(made + ".so.failed") < 86400e3);
}

export function unique(): string {
  return name + SCRATCH + digest(readlinkSync("/proc/self") + " " + Date.now());
}

/** Of a compiler that knows an addition already. */
export function socketFor(first: string, base: string): string {
  return first + "." + digest(base.slice(base.lastIndexOf("/") + 1));
}

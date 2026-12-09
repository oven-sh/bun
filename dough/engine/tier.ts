"use dough";
import { noteReadings, repeatReadings } from "./readings.ts";
import { askAfter, askedIn, getenv, heapInUse, heapMade, memoryAtHand, isAsked, isToEnd, processorsAtHand, reapShadows, roomOnStack, sleep, stackGuard, sys, takeUnusual, writeNewFile } from "dough";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { pretence } from "../bun/sys/pretence.ts";
import { curiosity, leadOn, profilePath } from "./index.ts";
import { acceptCopies, acceptPlan, Args, askAgain, AT_FIRST, attempt, brokenForGood, callInCopy, becomeTraineeIfTold, canWeave, castScout, castStudent, charge, Closure, Code, compiled, countCopies } from "./index.ts";
import { countCopiesTo, countInWindow, countOfShapes, effort, Embedded, embeddedText, ending, expectDeliveries, findCopiesOfPatterns, firstRealm, followNumbers } from "./index.ts";
import { foresight, framePositions, letGoOfTheLonely, frames, goOnCountingShapes, goOnNumbering, guessedWork, Guise, hasFailedToTrain, IN_COPY, instructionsSoFar } from "./index.ts";
import { interpret, interpreter, isBeingWatched, isCalm, isReady, JSObject, keepSample, knowsOfTrainees, lastNumber, learnNumbers, LONGEST_LIFE, lookAtWatches, lookClosely } from "./index.ts";
import { lookInto, lookOnInto, lookout, losePatience, MANY_USES, modules, nameOfPlan, newcomers, noteActive, noteCalls, noteFirstCall, observeAtFirst, observing } from "./index.ts";
import { areKeptBack, aside, bringBack, letCopiesIn, MUCH_FOR_A_GENERAL, noteCrossing, outgrowsGeneral, noteTaken, isBehind, beginToJudge, decide, goOnAlone, isOnTrial, judge, knowsCost, noteChange, noteStudy, seeToCopies, tryAlone, openSample, openWindow, processorTime, realm, recallNames, hasMuchToLearn, awaitsTrainee, countMiss, unseenAtFirst, isYetToLoadCode, compiledAs, keepStudy, linesIn, eachFrame, runningFunction, ruleOutTrainee, mayBeTrained, rememberIfSettled, rememberSoon, Resumable, sample, sayFarewell, setCopiesAside, setEntry, setTop, shadowing, Source } from "./index.ts";
import { hasGotBusySince, hasRoomToCompile, hasWrittenAll, forgetObservations, startObserving, stopAsking, takeOffAll, touched, unitsToCome, unready, vm, watching, workByFile, writeNews, writeProfileTo, writeRecord } from "./index.ts";
import { terrainOf } from "./foresee-forms.ts";
import { Lines } from "../bun/net/lines.ts";
import { endEcho, hasHeardOthers } from "../bun/sys/echo.ts";
import { borrow, directory, forgetName, generations, isTiered, lender, load, loadLate, whatHasCome, name, open, prepared, socketFor, startedAt, succeeds, tell, toCompiler, trial } from "./tier-places.ts";
import { ageOf, hasOwn, isBeingMade, isPassing, stampOf, unique } from "./tier-places.ts";
import { beginToTime, turnDown, noteInterpreted, plaitedInto, partSeen, callsBetweenLooks, looksOut, mayPlait, noteBusy, noteResumed, plaiting, stopPlaiting, trials, weighPlaits } from "./index.ts";
import type { JS } from "./index.ts";
import { claim } from "../bun/net/processors.ts";

/** In calls and rounds of loops in the interpreter. */
const UNTIL_WARM = trial > 0 ? 1 : Number(getenv("DOUGH_WARM") ?? 20000) | 0;
/** To be watched takes time, which a program that has copies may not make up for. */
const UNTIL_WARM_WITH_COPIES = trial > 0 ? 1 : Number(getenv("DOUGH_WARM_AGAIN") ?? 200000) | 0;
const TICK = trial > 0 ? 1 + (trial % 5) : 4000;
export const ROUNDS = prepared.length > 0 || trial > 0 ? 1 : 255;
let atATime = ROUNDS === 1 ? 1 : 128;
const UNTIL_WOVEN = 64;
export const MANY_LAPS = trial > 0 ? 2 : 64;
const HANDOVER = 20;
const HANDOVER_TO_COPY = 2;
let ticksToAWindow = Number(getenv("DOUGH_SPACING") ?? 10) | 0;
const SPREAD = trial > 0 ? 1 : Number(getenv("DOUGH_SPREAD") ?? 1.2);
const MOST_TICKS = 160;
/** How many instructions it takes for an order to be worth it. */
const NEXT_ORDER = Number(getenv("DOUGH_NEXT_ORDER") ?? 1e6);
/** So many times it is in a hurry. */
const EAGERLY = Number(getenv("DOUGH_EAGERLY") ?? 4);
const WORTH_TELLING = trial > 0 ? 0 : Number(getenv("DOUGH_TELLING") ?? 4);
/** And how many times as long as it took to write the last one. */
const PAUSE = 8;
/** How much more a copy gets done in the same time. */
const GAIN = 4;
const LARGE_FILE = 200000;

let fuel: i32 = UNTIL_WARM;
let ticks = 0;
let windows = 0;
let orders = 0;
/** What goes wrong with the files is none of the program's business. It goes on with what it has. */
export function orGiveUp(step: () => void): void {
  try {
    step();
  } catch {
    if (shadowing.isOn) process.exit(0);
    forgetName();
    scout?.close();
    compiler?.close();
  }
}

export function canBorrow(): boolean {
  return name !== "" && generations.current === 0 && !observing.isOn && realm === firstRealm && part === Guise.Program;
}

/** A compiler that is there for this process alone, and adds to what it has made. */
export let compiler: Lines | null = null;
export let work = "";

let isEngaged = false;

function engage(): void {
  const base = (getenv("DOUGH_LOAD") ?? (lender || name)) + "." + nameOfPlan() + ".about";
  if (isEngaged || name === "" || part !== Guise.Program || (generations.current !== 0 && !existsSync(base))) return;
  isEngaged = true;
  work = unique();
  compiler = (generations.current === 0 ? null : Lines.to(socketFor(directory + "/socket", base))) ?? toCompiler();
  if (compiler === null) return;
  mkdirSync(work, 0o700);
  compiler.send(work + "\t--session\t--claim=" + claim() + "\t--trial=" + trial + "\t--tune=" + (getenv("DOUGH_TUNE") ?? "") + (generations.current === 0 ? "" : "\t--base=" + base) + (getenv("DOUGH_PATIENT") === undefined ? "" : "\t--patient"));
  for (const line of announcements.splice(0)) compiler.send(line);
  hasCopies = generations.current !== 0;
  if (hasCopies) countCopiesTo(Number(embeddedText(Embedded.Last)!.split(",")[4]) >>> 0);
  if (hasCopies) askLater();
  generations.current = 1;
  expectDeliveries();
}

export function isListenedTo(): boolean {
  return compiler?.isClosed === false;
}

/** What is missing is on its way. */
export function isBeingServed(): boolean {
  return isListenedTo() && (!rests || isFollowing());
}

const announcements: string[] = [];

function announce(line: string): void {
  if (isPutOff) announcements.push(line);
  else if (part === Guise.Program) compiler?.send(line);
}

/** It takes time to read. */
export function announceFile(source: Source): void {
  if (source.length < LARGE_FILE || !source.path.startsWith("/") || (generations.current !== 0 && work === "")) return;
  if (!isPutOff) orGiveUp(engage);
  announce("file " + source.path);
}

/** So does this, and there is no getting at the functions in it otherwise. */
export function announceFunction(fingerprint: string): void {
  announce("code " + fingerprint);
}

let isWaiting = false;
let notBefore: number = 0;
/** The compiler wants to know what has become of a delivery. */
let isDue = false;
let hasCopies = false;
let interpreted: number = 0;
export let interpretedInAll: number = 0;
let lastTime: number = 0;
let lastCount: number = 0;
/** Instructions in a millisecond. */
let rate: number = 1e5;

let tickSize: i32 = TICK;
let lastTick: number = 0;

/** The less there is to count, the sooner it has to look up. */
function nextTick(most: i32 = TICK): i32 {
  const now = performance.now();
  tickSize = now - lastTick > 2 ? Math.max(tickSize >> 1, 8) : Math.min(now - lastTick > 1 ? tickSize : tickSize * 2, most);
  lastTick = now;
  return tickSize;
}

let counted = 0;
/** The longer nothing new turns up, the less there is to see. */
let spacing: number = ticksToAWindow / 4;
let known = 0;
/** The first news wait for so many windows without a new function, or so many milliseconds. */
const CALM = trial > 0 ? 0 : Number(getenv("DOUGH_CALM") ?? 6);
const AT_MOST = Number(getenv("DOUGH_AT_MOST") ?? 12);
let calm = 0;
export let warmAt: number = 0;

function keepTime(): void {
  const now = performance.now();
  const count = instructionsSoFar() - lastCount;
  interpreted += count;
  interpretedInAll += count;
  credit = Math.min(credit + Math.min(now - lastTime, 2 * SHORT_SILENCE) * (2 * partForCopies - 1), mostCredit);
  if (!hasCopies) rate = (3 * rate + count / (now - lastTime)) / 4;
  else countCopies(Math.max((now - lastTime) * rate - count, 0) * GAIN);
  lastTime = now;
  lastCount = instructionsSoFar();
}

/** In milliseconds. There may be news that no instructions tell of. */
const SHORT_SILENCE = 50;
let silence: number = SHORT_SILENCE;

/** Of the time so far, more of that in copies, and milliseconds on top of that. */
let share = trial > 0 ? 1e9 : Number(getenv("DOUGH_SHARE") ?? 0.05);
const MORE_IN_COPIES = Number(getenv("DOUGH_MORE_IN_COPIES") ?? 0.3);
const AT_ANY_RATE = Number(getenv("DOUGH_AT_ANY_RATE") ?? 10);
/** In milliseconds. */
const LOOK = Number(getenv("DOUGH_LOOK") ?? 0.00025);
const PLENTY = Number(getenv("DOUGH_PLENTY") ?? 5);
const OFTEN = Number(getenv("DOUGH_OFTEN_IF_SCARCE") ?? 300);
/** Without that: from one window to the next, and from one look at what is running to the next */
const LONG_SPACING = Number(getenv("DOUGH_LONG_SPACING") ?? 30);
const CENSUS = 8;
export let spent: number = 0;
export let inCopies: number = 0;
/** Of the time lately */
let partInCopies: number = 0;
/** With what the program itself does for them */
let partForCopies: number = 0;

/** The compiler knows most of it then. What counts is what runs often from now on. */
const AFTER_A_SCOUT = trial > 0 ? 0 : Number(getenv("DOUGH_AFTER_A_SCOUT") ?? 300);

/** What can still be spent on watching and telling. */
function balance(now: number): number {
  const left = AT_ANY_RATE + share * (now - startedAt) + MORE_IN_COPIES * inCopies - spent - LOOK * effort.looks;
  effort.isTooMuch = left < 0;
  effort.leastUses = left > PLENTY ? (hasScouted ? AFTER_A_SCOUT : 0) : left > 0 ? OFTEN : left > -PLENTY ? 10 * OFTEN : Infinity;
  return left;
}

function isTooSoon(now: number): boolean {
  return balance(now) < PLENTY && now - lastTime < LONG_SPACING;
}

const LITTLE = 8000;

/** What runs seldom makes the objects that the rest works on. */
function observeTheRest(): void {
  const rest = compiled.map(c => c.code).filter(code => code.observed === null && code.uses > 1 && code.pending === null && !code.source.isInternal);
  if (rest.reduce<int>((sum, code) => sum + code.ops.length, 0) < LITTLE) for (const code of rest) startObserving(code);
}

function receive(from: Lines): void {
  for (let line = from.next(trial > 0 && isWaiting); line !== null; line = from.next(trial > 0 && isWaiting)) {
    const [what, path] = [line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1)];
    if (what === "over") return takeOver(path);
    if (what === "look" && !isFollowing()) observeTheRest();
    if (what === "alone" && SHADOWS < 0) doWithoutScout();
    if (what === "look" || what === "alone") continue;
    if (what === "read") isWaiting = false;
    else if (!path.startsWith(work + "/")) return from.close();
    if (what === "names") names.push(path);
    if (what === "read" || what === "names") continue;
    if (part === Guise.Scout) passOn(line);
    deliveredAt = nextLook = performance.now();
    const began = performance.now();
    if (what === "plan") learnNames();
    if (hasGivenUp) return;
    letCopiesIn();
    if (what === "plan") acceptPlan(readFileSync(path + ".plan", "utf8"));
    else if (what === "copies") acceptCopies(readFileSync(path + ".copies", "utf8"));
    else if (!open(path + ".so")) return from.close();
    if (what === "others") findCopiesOfPatterns();
    if (what === "others") modules.findCopies();
    silence = SHORT_SILENCE;
    isDue = true;
    if (!hasCopies && what !== "plan") askLater();
    if (what === "copies") gap = Math.min(gap, 4 * FIRST_GAP);
    hasCopies ||= what !== "plan";
    spent += performance.now() - began;
    tell(what + " in " + (performance.now() - began).toFixed(1));
  }
}

function beServed(by: Lines): void {
  if (realm !== firstRealm || sample.isOn) return;
  if (part === Guise.Scout && trial > 0 && orders >= castAfter + 2 * trial) isToHandOver ||= HANDS_OVER < Infinity;
  if (part === Guise.Scout) leaveIfDone();
  receive(by);
  if (by.isClosed) return;
  if (trial > 0 && hasCopies && ++ticks % (40 + trial) === 0) sys.kill(sys.processNumber(), ASK);
  counted += tickSize;
  burnt += tickSize;
  fuel = nextTick();
  const isAwaited = isDue && !isWaiting && (trial > 0 || lastTick >= notBefore);
  const waits = isTooSoon(lastTick);
  if (!isAwaited && (waits || (counted < spacing * TICK && lastTick - lastTime < silence))) return;
  const least = orders < EAGERLY ? NEXT_ORDER / 4 : NEXT_ORDER;
  askAgain();
  if (!waits) {
    spacing = orders < EAGERLY ? ticksToAWindow / 4 : newcomers !== known || isDue ? ticksToAWindow : Math.min(spacing * SPREAD, MOST_TICKS);
    calm = newcomers === known ? calm + 1 : 0;
    known = newcomers;
    keepTime();
    openWindow(counted);
    counted = 0;
  }
  if (orders === 0 && calm < CALM && lastTick < warmAt + AT_MOST) return;
  if (isWaiting || (trial > 0 ? ++windows < 1.5 ** orders : (!isDue && interpreted < least && lastTick < notBefore + silence) || lastTick < notBefore)) return;
  if (!isDue && interpreted < least) silence *= 2;
  windows = 0;
  sendNews(by);
}

function sendNews(by: Lines): void {
  isWaiting = true;
  isDue = false;
  interpreted = 0;
  const began = performance.now();
  writeNews(work + "/" + ++orders + ".profile", WORTH_TELLING);
  if (part === Guise.Scout) introduce();
  by.send("news " + orders);
  const took = performance.now() - began;
  spent += took;
  notBefore = began + took * (rests ? 4 * PAUSE : balance(began) > PLENTY ? PAUSE : Math.max(2 / (share + MORE_IN_COPIES * partInCopies), PAUSE));
  tell("news in " + took.toFixed(1));
}

/** The signal of `askAfter` */
const ASK = 54;
/** Milliseconds of work between two samples. */
const FIRST_GAP = Number(getenv("DOUGH_GAP") ?? 10);
const GAP_AFTER_LOADING = Number(getenv("DOUGH_GAP_AGAIN") ?? 300);
const LONGEST_GAP = Number(getenv("DOUGH_LONGEST_GAP") ?? 500);
let gap: number = FIRST_GAP;
let sampledAt: number = 0;

let askedAt: number = 0;

export function leaveCopiesAlone(): void {
  if (directory !== undefined) fuel = UNTIL_WARM_WITH_COPIES;
  gap = GAP_AFTER_LOADING;
}

function askSoon(now: number): void {
  askedAt = now;
  const soon = part === Guise.Scout ? CENSUS / 2 : observing.isOn && balance(now) < PLENTY ? CENSUS : gap;
  askIn(trial > 0 ? Infinity : Math.min(gap, soon), now);
}

/** Until then the timer is only for WebAssembly. */
let dueAt: number = Infinity;

function askIn(ms: number, now: number): void {
  dueAt = now + ms;
  leftStanding = 0;
  if (ending.watch === null) askAfter(Math.ceil(Math.min(ms, modules.pause)) >>> 0);
  else if (!ending.isOn) askAfter(1);
}

let isWantedSoon = false;

export function lookUpSoon(ms: number = 1): void {
  isWantedSoon = true;
  askIn(ms, performance.now());
}

/** If it is the turn of JavaScript, which may be about to go on: for so many more looks */
let leftStanding = 0;

/** From code that is no JavaScript */
export function answerInModule(): void {
  "use cold";
  if (ending.watch !== null || foresight.isWanted || isToEnd()) return answer();
  stackGuard();
  if (leftStanding > 1) return void leftStanding--;
  if (leftStanding === 1) return part === Guise.Scout || scout !== null ? answerInstead() : askForModules();
  if (--modules.census > 0) return;
  modules.look();
  if (performance.now() < dueAt) askForModules();
  else leftStanding = 32;
}

let looksInSample = 0;

/** A copy may leave it to what it calls. A sample begins when JavaScript sees that it is asked. */
export function answerInstead(): void {
  if (!sample.isOn) answer(false, true);
  if (isAsked() && (!sample.isOn || ++looksInSample % 1024 === 0)) askAsBefore();
}

export function isCensus(): boolean {
  return modules.census > 0 && leftStanding === 0;
}

export function askForModules(): void {
  const now = performance.now();
  if (ending.watch === null) askIn(dueAt > now ? dueAt - now : gap, now);
}

export function askLater(): void {
  askSoon((sampledAt = performance.now()));
}

/** When the last watch has ended */
export function askAsBefore(): void {
  if (directory !== undefined) askLater();
  else if (modules.pause < Infinity) askForModules();
  else stopAsking();
}

export function lookUp(): void {
  "use inline";
  if (isAsked()) answer();
}

/** What goes on may have its registers where the stack is not in use. */
function sheltering(code: Code, co: Resumable | null, more: () => void): void {
  const top = vm.top;
  if (co !== null && co.isInPlace) setTop(top + code.registers);
  try {
    more();
  } finally {
    setTop(top);
  }
}

/** It is what has been running, but it is not among the frames before it goes on. */
function asRunning(fn: Closure, co: Resumable, more: () => void): void {
  const below = vm.depth, own = (below + 1) & 0xffff;
  if (ending.watch === null) return more();
  frames[own] = fn;
  framePositions[own] = co.pc - 1;
  vm.depth = own;
  try {
    more();
  } finally {
    vm.depth = below;
  }
}

export function lookUpFrom(fn: Closure, co: Resumable | null): void {
  "use cold";
  // What it is in the middle of would not get to see the error.
  if (co !== null && co.isInPlace && roomOnStack() < 4096) return;
  entered = fn.code;
  try {
    if (co !== null && co.isInPlace) asRunning(fn, co, () => sheltering(fn.code, co, () => answer()));
    else answer();
  } finally {
    entered = null;
  }
}

let entered: Code | null = null;

function noteUses(code: Code, count: int): void {
  if (!code.isActive) noteActive(code);
  else lookOnInto(code);
  code.uses = Math.min(code.uses + count, 0xffff) & 0xffff;
}

/** Nobody has to know exactly. So cloths and plaits come when they would without tiers. */
function isCountedRoughly(code: Code): boolean {
  return !watching.takesNotes && ROUNDS > 1 && code.cloth !== null && !code.isNative;
}

const FAR = 0x7fffffff;
/** For how many a call counts that is interpreted */
const UNWOVEN = 2;

/** Nobody has to hear of its calls until it is woven. */
export function leaveUncounted(code: Code, callsSoFar: i32 = 0): void {
  if (!watching.takesNotes && ROUNDS > 1 && canWeave && code.cloth === null) code.due = (FAR - callsSoFar) | 0;
}

function uncountedCalls(code: Code): number {
  return code.due > FAR >> 1 ? UNWOVEN * (FAR - code.due) : 0;
}

/** It has got its first cloth. */
export function grantCalls(code: Code, count: int): void {
  if (!isCountedRoughly(code)) return;
  code.ran = Math.min(code.ran + (UNWOVEN + 1) * UNTIL_WOVEN + count, 0xffffffff) >>> 0;
  code.uses = Math.max(code.uses, UNWOVEN * UNTIL_WOVEN) & 0xffff;
  code.due = count | 0;
  code.wait = ROUNDS;
  fuel -= UNWOVEN * UNTIL_WOVEN;
  if (frames[vm.depth & 0xffff]?.code === code) keepInMind(frames[vm.depth & 0xffff]!);
}

/** Some have been counted before they are made. */
export function usesSoFar(code: Code): number {
  return code.ran + uncountedCalls(code) - (isCountedRoughly(code) ? Math.min(Math.max(code.due, 0), code.ran) : 0);
}

function countCalls(fn: Closure): void {
  const code = fn.code;
  if (!isTiered || code.reentry === null) return void (code.due = 0x7ffffffe);
  if (!watching.takesNotes) keepInMind(fn);
  else if (!code.wasCalled) noteFirstCall(fn);
  if (code.needs !== null && !code.isPlannedAnew) isReady(fn);
  const count = isCountedRoughly(code) ? callsBetweenLooks(code) : Math.min(code.uses + 1, tickSize, atATime);
  noteUses(code, count);
  code.ran = Math.min(code.ran + count, 0xffffffff) >>> 0;
  code.due = (count - 1) | 0;
  fuel -= count;
  if (fuel >= 0) return;
  called = code;
  tick();
  called = null;
}

let called: Code | null = null;

/** Time in the program itself may be on behalf of either. */
function takeCensus(isByCopy: boolean, now: number, isInModule: boolean): void {
  const where = canWeave && !isInModule ? askedIn() : Number(!isByCopy);
  if (where !== 2) partInCopies += (1 - where - partInCopies) / 8;
  partForCopies += (Number(where === 2 ? isByCopy : where === 0) - partForCopies) / 8;
  if (where !== 2 && part === Guise.Scout) countIn(where === 0);
  inCopies += partInCopies * Math.min(now - askedAt, 2 * gap);
}

function answer(isByCopy: boolean = false, isInModule: boolean = false): void {
  "use cold";
  stackGuard();
  if (isToEnd()) sayFarewell();
  lookout.todo?.();
  if (ending.watch !== null) return lookAtWatches();
  if (foresight.isWanted) return losePatience();
  if (sample.isOn) return;
  if (modules.pause < Infinity) {
    if (leftStanding === 0 && !isByCopy && !isInModule && --modules.census > 0) return;
    if (leftStanding === 0) modules.look();
    if (performance.now() < dueAt) return askForModules();
  }
  const isFirst = !observing.isOn;
  if (scout !== null || rests) gap = Math.min(gap * 1.1, longestGap());
  const looksAfterCopies = isFirst && canWeave && generations.current !== 0;
  isWantedSoon = false;
  if (looksAfterCopies) seeWhoRuns(isByCopy || isInModule);
  else if (isFirst && isPutOff && !isInModule) countLook(askedIn() === 1);
  if (isFirst) tick();
  if (part === Guise.Racer) return processorTime() > allowed ? endRace() : askIn(100, performance.now());
  if (isPutOff || (castAt === 0 && !observing.isOn && !rests && isListenedTo())) return isWantedSoon ? undefined : askWhenDue();
  if (rests && stretch < Infinity) return askIn(isBored ? 5 : 20, performance.now());
  if (looksAfterCopies && isWantedSoon) return;
  if (looksAfterCopies && part === Guise.Program && !isListenedTo()) return askIn(100, performance.now());
  if (!isListenedTo()) return askIn(Infinity, 0), modules.pause < Infinity ? undefined : stopAsking();
  if (isFirst || realm !== firstRealm) return askLater();
  const now = performance.now();
  takeCensus(isByCopy || (vm.depth !== 0 && framePositions[vm.depth & 0xffff] >= IN_COPY), now, isInModule);
  if (part === Guise.Scout) orGiveUp(() => (leaveIfDone(), receive(compiler!)));
  if (trial === 0 && (now - sampledAt < gap || isTooSoon(now))) return askSoon(now);
  keepTime();
  openSample(Math.min(lastTime - sampledAt, 2 * gap) * rate * GAIN, trial > 0 ? 25 * trial : 1 << 30);
  setCopiesAside(true);
}

/** A copy has handed over. Whether that was all that it was about. */
export function takesSample(fn: Closure, co: Resumable): boolean {
  "use cold";
  called = fn.code;
  attempt(() => asRunning(fn, co, () => answer(true)), () => {});
  called = null;
  if (sample.isOn) lookInto(fn.code);
  return !isAsked();
}

export function endSample(): void {
  "use cold";
  sample.isOn = false;
  setCopiesAside(hasGivenUp);
  gap = Math.min(gap * 1.1, LONGEST_GAP);
  askLater();
  isDue ||= sampledAt > notBefore + silence;
  tick();
}

/** An instruction runs for the first time. */
export function wakeUp(): void {
  "use cold";
  if (!isBored) return;
  curiosity.reached++;
  tick();
}

let pause: i32 = UNTIL_WARM;

export function loadPreparedAfter(calls: i32): void {
  fuel = pause = calls;
}

function tick(): void {
  "use cold";
  const isSpent = fuel < 0;
  fuel = directory === undefined ? pause : TICK;
  observing.isClose = false;
  if (directory === undefined) return generations.current < prepared.length ? void load(prepared[generations.current]) : undefined;
  if (name === "") return void (fuel = 1 << 30);
  orGiveUp(() => observe(isSpent));
  takeUnusual();
}

/** Nobody is going to make anything of it. */
export let hasNoRoom = false;

function learnNothing(): void {
  tell("has no room");
  hasNoRoom = true;
  shadowing.isPossible = () => false;
}

function observe(isSpent: boolean): void {
  if (part === Guise.Racer) return void (fuel = 1 << 30);
  if (scout !== null) return follow(scout);
  if (warmAt === 0) {
    tell("warm");
    if (part === Guise.Program && trial === 0 && !hasRoomToCompile(directory!, true)) learnNothing();
    if (isSpent) burnt = Infinity;
    if (!isPutOff) engage();
    lastTime = warmAt = performance.now();
  }
  if (!isServing && isThereForOthers()) beginToServe();
  if ((isBehind || performance.now() - startedAt > ABANDONS_AT) && isPutOff && !isServing && part === Guise.Program && isCalm()) goOnAlone();
  if (isPutOff) endPuttingOff(isSpent);
  if (!isPutOff && castAt === 0 && burnt >= UNTIL_WARM_WITH_COPIES) castIfWanted();
  if (mayCastAgain() && wantsAnotherScout()) castIfWanted();
  if (isFollowing()) return;
  if (part === Guise.Program && !sample.isOn) seeToCopies();
  if (part === Guise.Program && !sample.isOn) rememberIfSettled(performance.now(), observing.isOn || rests);
  if (!observing.isOn) {
    if (newcomers > 0 && (isServing || (isPutOff && part === Guise.Program && hasWrittenAll()))) forgetObservations();
    if (rests && isListenedTo()) keepUpWith(compiler!);
    if (stretch < Infinity && hasTurnedToOthers()) watchesFrom = 0;
    if (stretch < Infinity) leaveIfDone();
    if (performance.now() >= watchesFrom && !isPutOff && !hasCopies) hasGrown ||= isTooMuchToWatch(unitsThatMatter());
    if (performance.now() >= watchesFrom && (rests || !hasCopies) && !isPutOff && isLarge()) outgrowCompiler();
    if (performance.now() < watchesFrom || hasNoRoom || isBetterOffWithPlaits()) return void (fuel = isPutOff || rests || castAt !== 0 ? TICK << 4 : TICK);
    beginToWatch();
  }
  if (isCalm() && hasWatchedEnough()) return rest();
  if (compiler !== null && !compiler.isClosed) return beServed(compiler);
  if (part === Guise.Scout) leave();
  const waits = isTooSoon((lastTick = performance.now()));
  if (++ticks < ticksToAWindow || waits) return;
  if (part !== Guise.Program) leaveIfDone();
  hasCopies = false;
  keepTime();
  if (foresight.isWanted && part === Guise.Trainee) lookLessClosely();
  openWindow(ticks * TICK);
  ticks = 0;
}

let windowsOpened = 0;

/** The more it has looked */
function lookLessClosely(): void {
  observeAtFirst(Math.max(TRAINEE_AT_FIRST / (1 + effort.looks / 4e6), 50) | 0, 0);
  ticksToAWindow = (2 + windowsOpened++ / 200) | 0;
}

/** In ms, and of its age. A program that has given up its plaits to watch itself spends so much more time without copies than in them, at most. */
const CREDIT = trial > 0 ? 20 * trial : Number(getenv("DOUGH_CREDIT") ?? 800);
const CREDIT_BY_AGE = Number(getenv("DOUGH_CREDIT_BY_AGE") ?? 0.25);
/** If there is nobody else to do it */
const FOR_THE_NEXT_RUN = Number(getenv("DOUGH_STUDY") ?? 5000);
const ONCE_MORE = Number(getenv("DOUGH_STUDY_AGAIN") ?? 3000);
const STUDY_BY_AGE = 0.04;
const STUDY_FOR_A_UNIT = 0.05;
/** So many times as old as it is now */
const STUDIES_AGAIN = Number(getenv("DOUGH_STUDIES_AGAIN") ?? 3);
let mostCredit: number = Infinity;
let credit: number = Infinity;
let rests = false;
let watchesSince: number = 0;

/** What it has seen takes time to compile. */
function hasWatchedEnough(): boolean {
  if (isServing) return hasStudiedEnough();
  const last = Math.max(deliveredAt, watchesSince), isDone = lastTime - last > Math.max(NOTHING_NEW, (last - watchesSince) / 2);
  return credit < 0 || lastTime - watchesSince > (isPutOff ? 1 : 2) * mostCredit || (isDone && !isPutOff && part === Guise.Program && keepsPlaits());
}

function beginToWatch(): void {
  effort.hasGaps ||= part !== Guise.Trainee;
  const now = (watchesSince = performance.now());
  tell("watches");
  letCopiesIn();
  bringBack(true);
  if (rests) compiler?.send("watch");
  const least = trial > 0 || (isCaredFor && !isPutOff) ? CREDIT : Math.min(rests ? ONCE_MORE : FOR_THE_NEXT_RUN, CREDIT + STUDY_FOR_A_UNIT * plaiting.units);
  credit = mostCredit = part === Guise.Program && mayPlait() && !serves ? Math.max(least, trial > 0 ? 0 : (isPutOff ? STUDY_BY_AGE : CREDIT_BY_AGE) * (now - startedAt)) : stretch;
  if (rests) observeAtFirst(usuallyAtFirst);
  if (isServing) observeAtFirst(STUDENT_AT_FIRST);
  if (isServing) [beforeStudy.busy, beforeStudy.events, share] = [processorTime(), shadowing.events(), 1e9];
  beforeStudy.instructions = instructionsSoFar();
  if (!hasTurnedToOthers()) [knownThen, reachedThen] = [compiled.length, curiosity.reached];
  rests = false;
  observing.isOn = true;
  stopPlaiting();
  takeNotes();
  takeOffAll();
  lastTime = now;
}

function rest(): void {
  tell("stops watching");
  compiler?.send("rest");
  rests = true;
  credit = Infinity;
  leaveWatchingToOthers();
  if (isBored) observeAtFirst(usuallyAtFirst);
  watchesFrom = trial > 0 ? performance.now() + CREDIT : startedAt + (isPutOff ? STUDIES_AGAIN : 2) * (performance.now() - startedAt);
  if (stretch < Infinity) skip();
  if (isServing) [watchesFrom, studies, hasStudiedBriefly] = [Infinity, false, true];
  if (isServing) tell("an event takes " + instructionsForAnEvent().toFixed(0) + " instructions");
  if (isServing && hasLittleToSay()) return noteChange();
  if (isServing) noteStudy();
  if (isPutOff) rememberSoon();
}

/** In ms. A trainee that would take long watches for a stretch at a time, and lets the program run for so long in between. */
const SKIPPED = Number(getenv("DOUGH_SKIPPED") ?? 3000);
const UNHURRIED = Number(getenv("DOUGH_UNHURRIED") ?? 240000);
/** Of the program's own speed */
const WHILE_WATCHED = 0.12;
const IN_BETWEEN = 0.75;
let stretch: number = Infinity;

let skipped: number = SKIPPED;
let knownThen = 0;
let reachedThen = 0;
/** It has seen nothing new for long. From then on it only looks now and then, and when something is new. */
let isBored = false;

/** Since it has begun to watch, or to skip */
function hasTurnedToOthers(): boolean {
  return compiled.length - knownThen >= (isBored ? 1 : 12) || (isBored && curiosity.reached > reachedThen);
}

function skip(): void {
  effort.hasGaps = true;
  const least = isBored ? 4 * stretch : SKIPPED;
  skipped = isForNow || hasTurnedToOthers() ? least : Math.min(2 * skipped, 8 * least);
  knownThen = compiled.length;
  reachedThen = curiosity.reached;
  watchesFrom = performance.now() + skipped;
  if (processorTime() > 0.6 * allowed && !isBored) stretch = SKIPPED / 2;
}

function planToSkim(length: number, most: number): void {
  const speed = length / Math.min(0.8 * most, Math.max(3 * length, UNHURRIED));
  const watched = Math.max((IN_BETWEEN - speed) / (IN_BETWEEN - WHILE_WATCHED), 0.3);
  if (watched < 1 && trial === 0) stretch = (SKIPPED * watched) / (1 - watched);
}

function isBetterOffWithPlaits(): boolean {
  const age = performance.now() - startedAt;
  if (trial > 0 || studies || part !== Guise.Program || !keepsPlaits() || (isListenedTo() && isSteady(age))) return false;
  watchesFrom = startedAt + 1.5 * age;
  return true;
}

// ── shadows ──

/** 0: none. 1: a trainee. 2: a scout too. Otherwise it depends on the processors. */
const SHADOWS = Number(getenv("DOUGH_SHADOWS") ?? (trial > 0 ? 0 : -1)) | 0;
const FOR_A_SCOUT = Number(getenv("DOUGH_FOR_A_SCOUT") ?? 3);
const ROOMY = Number(getenv("DOUGH_ROOMY") ?? 4);
/** In ms. With fewer processors than that, a compiler is only worth it for a program that runs long. */
const FOR_A_COMPILER = Number(getenv("DOUGH_FOR_A_COMPILER") ?? 2);
const LONG_RUN = Number(getenv("DOUGH_LONG_RUN") ?? 1500);
const SHARE_OF_SCOUT = Number(getenv("DOUGH_SHARE_OF_SCOUT") ?? 0.5);
const SCOUT_AT_FIRST = Number(getenv("DOUGH_SCOUT_AT_FIRST") ?? 8) | 0;
const TRAINEE_AT_FIRST = Number(getenv("DOUGH_TRAINEE_AT_FIRST") ?? 2000) | 0;
const NOTHING_NEW = trial > 0 ? Infinity : 3000;
const IDLE = 2000;
const USUALLY_AT_A_TIME = atATime;

/**
 * In ms, at least and for each unit of the bytecode that does most of the work. So long a program is left alone, since it may be over before the copies pay.
 * In tests: ticks.
 */
const late = (): number => Number(getenv("DOUGH_LATE") ?? (trial > 0 ? (trial % 3) * 10 : keepsPlaits() ? 3000 : 30));
const lateForAUnit = (): number => Number(getenv("DOUGH_LATE_FOR_A_UNIT") ?? (keepsPlaits() ? 0.4 : 0.01));
/** The same for a program in which little code does the work, if it can have a scout */
let soonest: number = 300;
const SOON_FOR_A_UNIT = Number(getenv("DOUGH_SOON_FOR_A_UNIT") ?? 0.6);
/** About 15 times what it takes to change from plaits to copies */
const LATE_FOR_A_PLAITED_UNIT = Number(getenv("DOUGH_LATE_FOR_PLAITS") ?? 0.35);
/** What a scout has too is not written to for nothing. */
const SOON_FOR_A_MB = Number(getenv("DOUGH_SOON_FOR_A_MB") ?? 50);
/** So many times as long, if it has to watch itself */
const WITHOUT_A_SCOUT = 3;
/** In ms. A server is going to stay, and no trainee will see what it does. */
const OPEN_FOR_LONG = Number(getenv("DOUGH_OPEN_FOR_LONG") ?? 4000);
/** For the compiler to say that it has no room */
const UNTIL_HEARD = trial > 0 ? 0 : 4;
/** For what is in the way of a shadow to pass */
const GRACE = trial > 0 ? 0 : 50;
export let isPutOff = false;
/** The program need not be watched for the sake of the next run. */
export let isCaredFor = false;
let putOffUntil: number = 0;
let atTheEarliest: number = 0;
let scoutsFrom: number = 0;

export function keepsPlaits(): boolean {
  return isCaredFor && mayPlait();
}

/** Of the functions that do so much of the work */
const MATTERS = Number(getenv("DOUGH_MATTERS") ?? 0.8);

function unitsThatMatter(): number {
  weighPlaits();
  const all = compiled.map(c => c.code).filter(code => usesSoFar(code) > UNTIL_WOVEN && !code.isNative).sort((a, b) => guessedWork(b) - guessedWork(a));
  let units = 0, left = MATTERS * all.reduce<number>((sum, code) => sum + guessedWork(code), 0);
  for (let i = 0; i < all.length && left > 0; i++) {
    units += all[i].ops.length;
    left -= guessedWork(all[i]);
  }
  tell(units + " units matter, in " + all.length + " functions, " + Math.trunc(toCopy() / 1e6) + " MB");
  return units;
}

/** Of what has been compiled, and of what has been plaited, while the program has got half as old again */
const NOVEL = Number(getenv("DOUGH_NOVEL") ?? 0.12);
const lastLook = { age: 0 as number, compiled: 0, plaited: 0, wasSteady: false };

/** Copies come too late for a program that keeps turning to something else. */
function isSteady(age: number, novel: number = NOVEL, inPlaits: number = novel): boolean {
  if (trial > 0 || serves || !keepsPlaits()) return true;
  if (age < 1.4 * lastLook.age) return lastLook.wasSteady;
  lastLook.wasSteady = compiled.length - lastLook.compiled <= novel * compiled.length && plaiting.units - lastLook.plaited <= inPlaits * plaiting.units;
  tell([compiled.length - lastLook.compiled, "of", compiled.length, "functions and", plaiting.units - lastLook.plaited, "of", plaiting.units, "units are new,", Math.trunc(toCopy() / 1e6), "MB"].join(" "));
  lastLook.age = age;
  lastLook.compiled = compiled.length;
  lastLook.plaited = plaiting.units;
  return lastLook.wasSteady;
}

let takenAt: number = 0;

function askWhenDue(): void {
  const now = performance.now();
  const untilDue = isPutOff ? Math.max(Math.min(startedAt + putOffUntil, comesAt) - now, 1) : UNTIL_HEARD / 2;
  askIn(trial > 0 ? Infinity : Math.min(untilDue, untilNextLook(now)), now);
}

function untilNextLook(now: number): number {
  if (generations.current !== 0) return Math.min(FIRST_GAP + (now - Math.max(startedAt, takenAt)) / 16, 100);
  return hasNoRoom || serves || isServing ? Infinity : Math.max(soonest / 2 - (now - startedAt), Math.min(FIRST_GAP + (now - startedAt) / 64, 100));
}

/** Of the time. With less than that in cloths and plaits, copies cannot save much. */
const LITTLE_WOVEN = Number(getenv("DOUGH_LITTLE_WOVEN") ?? 0.12);
/** In ms. It takes about so long until copies come. */
const UNTIL_COPIES = Number(getenv("DOUGH_UNTIL_COPIES") ?? 1500);
const looked = { all: 0 as number, woven: 0 as number, lately: 0 as number, fresh: 0 as number };

function countLook(isWoven: boolean): void {
  const now = performance.now(), code = entered ?? runningFunction()?.code;
  const isFresh = code !== undefined && hasGotBusySince(code, now - Math.min((now - startedAt) / 3, UNTIL_COPIES));
  looked.all = 0.98 * looked.all + 1;
  looked.woven = 0.98 * looked.woven + Number(isWoven);
  looked.lately = 0.92 * looked.lately + 1;
  looked.fresh = 0.92 * looked.fresh + Number(isFresh);
}

/** It stays in the host, or it keeps turning to other functions, however few. */
function hasNothingToGain(age: number): boolean {
  if (trial > 0 || serves || generations.current !== 0 || !keepsPlaits() || modules.reserved > 0 || isLarge()) return false;
  if (looked.all < 8) return age < 4 * soonest;
  const [woven, fresh] = [looked.woven / looked.all, looked.fresh / looked.lately];
  tell(woven.toFixed(2) + " of the time is spent in woven code, " + fresh.toFixed(2) + " in what is new");
  return woven < LITTLE_WOVEN || fresh > 0.5;
}

let looksAtAll = 0;
let looksAtCopies = 0;

let looksSoFar = 0;

function seeWhoRuns(isByCopy: boolean): void {
  const where = askedIn(), code = entered ?? runningFunction()?.code;
  looksSoFar++;
  noteCrossing(where === 0, entered !== null);
  if (where === 2 && !isByCopy && code !== undefined) noteInterpreted(code, looksSoFar);
  if (where !== 2) looksAtAll++;
  if (where === 0) looksAtCopies++;
  if (where === 0) [outsideSince, untilCast] = [Infinity, Math.max(0.9 * untilCast, UNTIL_CAST)];
  if (where === 1) outsideSince = Math.min(outsideSince, performance.now());
  if (where !== 1 || scout === null) return;
  if (entered !== null) scout.offer(["at", entered.start, entered.ops.length, -1].join(" "));
  else eachFrame((fn, pc) => (scout!.offer(["at", fn.code.start, fn.code.ops.length, pc].join(" ")), false));
}

function longestGap(): number {
  if (!hasCopies) return 3 * FIRST_GAP;
  return scout !== null || mayCastAgain() ? Math.min(FIRST_GAP + (performance.now() - startedAt) / 32, 100) : LONGEST_GAP;
}

/** In ms. For so long the program has done what there are no copies of, or what the scout has not seen. It is doubled by each scout, and shrinks in copies. */
const UNTIL_CAST = Number(getenv("DOUGH_UNTIL_CAST") ?? 50);
let untilCast: number = UNTIL_CAST;
let outsideSince: number = Infinity;
let castsAgainAt: number = Infinity;
export let casts = 0;
const MOST_CASTS = trial > 0 ? 6 : 64;

/** In bytes, for a shadow */
function toCopy(): number {
  return Math.max(heapInUse() - modules.reserved, 0);
}

/** In bytes in a ms */
const HARDLY = 20000;
const lastTally = { at: 0 as number, made: 0 as number, wasQuiet: false };

/** It only drives a module, so that there is not going to be much to copy. */
function makesHardlyAnything(age: number): boolean {
  if (age < lastTally.at + 10) return lastTally.wasQuiet;
  lastTally.wasQuiet = modules.reserved > 0 && heapMade() - lastTally.made < HARDLY * (age - lastTally.at);
  lastTally.at = age;
  lastTally.made = heapMade();
  return lastTally.wasQuiet;
}

function mayCastAgain(): boolean {
  return rests && castsAgainAt < Infinity && casts < MOST_CASTS && part === Guise.Program && scouts();
}

function wantsAnotherScout(): boolean {
  if (trial > 0) return ++ticks % (7 * trial) === 0;
  const now = performance.now();
  return (now >= castsAgainAt || now - outsideSince >= untilCast) && now - castAt >= SOON_FOR_A_MB * (toCopy() / 1e6);
}

let behindSince: number = Infinity;
let strange = 0;

/** Or in a loop within the one that begins there */
function hasBeenAt(code: Code, pc: int): boolean {
  if (pc < 0) return code.observed?.isSeen === true;
  const end = terrainOf(code).ends.get(pc) ?? pc;
  return code.observed !== null && code.observed!.counts.subarray(pc, end + 1).some(count => count > 0);
}

/** The program says where it is. Whether it has said anything else */
function hearOfPlaces(): boolean {
  for (let line = program!.next(false); line !== null; line = program!.next(false)) {
    if (!line.startsWith("at ")) return true;
    const [start, length, pc] = line.slice(3).split(" ").map(n => Number(n));
    const code = compiled.findLast(c => c.code.start === start && c.code.ops.length === length)?.code;
    const isKnown = code !== undefined && (code.source.isInternal || (pc < length && hasBeenAt(code, pc | 0)));
    behindSince = isKnown ? Infinity : Math.min(behindSince, performance.now());
    strange = isKnown ? 0 : strange + 1;
  }
  return false;
}

/** Of the time, while nobody watches */
export function partWithoutCopies(): number {
  return looksAtCopies === 0 ? 1 : 1 - looksAtCopies / looksAtAll;
}

/** What is left is the time for each unit. */
export function stopPuttingOff(): void {
  if (!isPutOff || trial > 0) return;
  putOffUntil = atTheEarliest = 0;
  lastLook.wasSteady = true;
  lastLook.age = Infinity;
  askWhenDue();
}

/** In ms. Who serves others is there to stay. */
let lateForAServer: number = 0;
export let serves = false;

export function noteGuests(): void {
  if (serves || name === "" || trial > 0) return;
  serves = true;
  isServing = false;
  putOffUntil = Math.min(putOffUntil, lateForAServer);
  if (isPutOff) askWhenDue();
}

/** It has no session, since it would be slower for as long as that lasts. */
export let isServing = false;
const MANY_EVENTS = Number(getenv("DOUGH_MANY_EVENTS") ?? 200);
/** In ms of a processor at most, and a quarter of that if there have been so many events. The first are not like the others. */
const BRIEF_STUDY = Number(getenv("DOUGH_BRIEF_STUDY") ?? 400);
const EVENTS_TO_SEE = Number(getenv("DOUGH_EVENTS_TO_SEE") ?? 1000);
const EVENTS_TO_SKIP = Number(getenv("DOUGH_EVENTS_TO_SKIP") ?? 100);
let briefStudies = 0;
export let hasStudiedBriefly = false;
const beforeStudy = { busy: 0 as number, events: 0, instructions: 0 as number };
/** For an event. The system takes many times as long over it. */
const FEW_INSTRUCTIONS = Number(getenv("DOUGH_FEW_INSTRUCTIONS") ?? 400);

function instructionsForAnEvent(): number {
  return (instructionsSoFar() - beforeStudy.instructions) / Math.max(shadowing.events() - beforeStudy.events, 1);
}

function hasLittleToSay(): boolean {
  return serves && trial === 0 && instructionsForAnEvent() < FEW_INSTRUCTIONS;
}

function hasStudiedEnough(): boolean {
  const busy = processorTime() - beforeStudy.busy, events = shadowing.events() - beforeStudy.events;
  if (events > MANY_EVENTS && hasLittleToSay()) return true;
  return busy > (events > EVENTS_TO_SEE ? BRIEF_STUDY / 4 : BRIEF_STUDY) || performance.now() - watchesSince > 10 * BRIEF_STUDY;
}

const ABANDONS_AT = Number(getenv("DOUGH_ABANDONS_AT") ?? Infinity);
/** In tests: ticks */
const ASIDE_AFTER = Number(getenv("DOUGH_ASIDE_AFTER") ?? Infinity);
let untilAside = ASIDE_AFTER;
let timesAside = 0;

function isThereForOthers(): boolean {
  if (part !== Guise.Program || isFollowing() || !isCalm()) return false;
  return trial > 0 || ASIDE_AFTER < Infinity ? --untilAside <= (hasOwn || trial === 0 ? 0 : -40 * ASIDE_AFTER) : mayPlait() && (serves || (isPutOff && shadowing.isAwaited() && shadowing.events() > MANY_EVENTS && !isLarge()));
}

function beginToServe(): void {
  tell("serves");
  letCopiesIn();
  isServing = true;
  nextLesson = serves ? 0 : OPEN_FOR_LONG;
  beforeStudy.busy = processorTime();
  if (isForNow && generations.current === 0) dropLessons();
  if (!isPutOff && observing.isOn) rest();
  if (!isPutOff) outgrowCompiler();
  if (newcomers > 0) rememberSoon();
  if (isEngaged && compiler !== null) goOnAlone();
  if (beginToJudge(serves)) briefStudies = Math.min(generations.current === 0 ? 3 : 1, Number(getenv("DOUGH_BRIEF_STUDIES") ?? 3) | 0);
}

const lookedAt = { age: 0 as number, busy: 0 as number };

/** Since this was asked last */
function hasBeenBusy(age: number): boolean {
  const busy = processorTime(), has = busy - lookedAt.busy > (age - lookedAt.age) / 4;
  lookedAt.age = age;
  lookedAt.busy = busy;
  return has;
}

function rehearse(): void {
  putOffUntil = 0;
  if (studies || observing.isOn || timesAside > 6 || --untilAside > 0) return;
  untilAside = ASIDE_AFTER;
  if (timesAside++ === 0) return study();
  if (generations.current === 0 || compiler !== null) return;
  if (timesAside % 2 === 0) tryAlone(timesAside > 5 ? 2 : 0.5);
  else decide(1);
}

function learnWhileServing(age: number): void {
  if (ASIDE_AFTER < Infinity) return rehearse();
  putOffUntil = Math.min(age + BETWEEN_LOOKS, briefStudies === 0 ? Infinity : Math.max(nextLesson, age + GRACE));
  judge(partWithoutCopies());
  if (studies || observing.isOn || comesAt !== Infinity || age < nextLesson || briefStudies === 0 || isOnTrial()) return;
  if (isPassing()) return;
  if (shadowing.events() < EVENTS_TO_SKIP && processorTime() < beforeStudy.busy + BRIEF_STUDY) return;
  nextLesson = age + Math.min(age / 4, 1000) + GRACE;
  if (isBeingMade(name) || ageOf(name + ".so") < age) return void expectAddition();
  if (!hasBeenBusy(age) || !hasMuchToLearn()) return;
  nextLesson = age + Math.min(Math.max(2 * age, OPEN_FOR_LONG), LONGEST_WAIT / 5);
  if (serves || hasTriedTrainee || !isCaredFor || isBeyondTrainees()) return briefStudies--, study();
  hasTriedTrainee = true;
  rememberSoon();
}

/** Plaits do not count. */
export function notePlaited(): void {
  beginToTime();
  burnt = Infinity;
  if ((isPutOff || warmAt === 0) && dueAt === Infinity && name !== "") askWhenDue();
}

/** In ms */
const BETWEEN_LOOKS = 250;
const LONGEST_WAIT = 600000;
let comesAt: number = Infinity;
let orderedAt: number = 0;

/** It is being ordered for the next run. Whether this one waits for it */
function betweenLooks(): number {
  return isForNow ? Math.min(20 + sentAt / 32, BETWEEN_LOOKS) : BETWEEN_LOOKS;
}

export function expectAddition(): boolean {
  orderedAt = performance.now();
  if (isPutOff && canBorrow() && getenv("DOUGH_TAKES") !== "0") comesAt = orderedAt + betweenLooks();
  return comesAt !== Infinity;
}

function takeWhatHasCome(): void {
  const now = performance.now();
  if (now < comesAt || (isServing && !knowsCost())) return;
  reapShadows();
  const hasFailed = !studies && hasFailedToTrain();
  comesAt = generations.current === 0 && now - orderedAt < LONGEST_WAIT && !hasFailed ? now + betweenLooks() : Infinity;
  if (hasFailed) study();
  const made = comesAt === Infinity || !canBorrow() ? undefined : whatHasCome(now - (isServing ? startedAt : orderedAt), !isServing);
  if (made === undefined) return;
  comesAt = Infinity;
  if (hasStudied && !isStillAtIt()) return;
  stopPlaiting();
  loadLate(made);
  plaiting.goesWithTiers = true;
  briefStudies = burnt = 0;
  takenAt = now;
  if (isForNow) putOffUntil = now - startedAt + late();
  noteTaken();
  noteChange();
  tell("takes the addition in " + (performance.now() - now).toFixed(1));
}

/** With so many, it is slower for a long time if copies come bit by bit. */
const MANY_UNITS = Number(getenv("DOUGH_MANY_UNITS") ?? 60000);

/** In ms */
const LONG_ENOUGH = Number(getenv("DOUGH_LONG_ENOUGH") ?? 8000);
let studies = false;

/** And no trainee sees how it begins. */
let isKnownAsLarge = false;
const EARLY = 300;

let hasGrown = false;

/** Of those that matter. If it has to watch itself, it is slow until most have their copies. */
const UNITS_TO_WATCH = Number(getenv("DOUGH_UNITS_TO_WATCH") ?? 6000);
let withoutScout = 0;

function isTooMuchToWatch(units: number): boolean {
  return units > UNITS_TO_WATCH && trial === 0 && part === Guise.Program && keepsPlaits();
}

export function isLarge(): boolean {
  return !serves && !isServing && trial === 0 && part === Guise.Program && mayPlait() && (isKnownAsLarge || (hasGrown ||= plaiting.units + unitsWithCopies() >= MANY_UNITS));
}

/** It was small when it asked for the compiler. */
function outgrowCompiler(): void {
  tell("does without the compiler");
  compiler?.close();
  hasScouted = studies = false;
  isPutOff = true;
  putOffUntil = 0;
  watchesFrom = Infinity;
}

export function unitsWithCopies(): int {
  return compiled.reduce<int>((sum, { code }) => (code.entryInUse !== null && !code.source.isInternal ? sum + code.ops.length : sum), 0);
}

/** A trainee is going to see all of it. What a student finds is only for this run. */
export let isForNow = false;
/** In ms: at least, and for each unit that has a plait, of one process that compiles */
const OLD_ENOUGH = Number(getenv("DOUGH_OLD_ENOUGH") ?? 500);
const OLD_FOR_A_UNIT = Number(getenv("DOUGH_OLD_FOR_A_UNIT") ?? 0.04);
/** With so many it is twice as much: they take longer to compile, and gain less. */
const DEARER = 200000;
/** Plaits lag behind. */
const NOVEL_IN_PLAITS = Number(getenv("DOUGH_NOVEL_IN_PLAITS") ?? 0.5);
const OLD_FOR_A_MB = Number(getenv("DOUGH_OLD_FOR_A_MB") ?? 30);
/** None yet: plaits are slow with fitted objects, and nothing judges what has been taken. */
let lessonsForNow = Number(getenv("DOUGH_LESSONS_FOR_NOW") ?? 0) | 0;
let nextForNow: number = OLD_ENOUGH;

function mayLearnForNow(): boolean {
  if (lessonsForNow === 0 || trial > 0 || serves || studies || isKnownAsLarge || !mayHaveStudent || sleeper !== null || ending.watch !== null) return false;
  return keepsPlaits() && canBorrow() && !isBeyondTrainees() && scouts() && shadowing.isPossible(false);
}

function learnForNow(age: number): void {
  const forUnits = OLD_FOR_A_UNIT * plaiting.units * (1 + plaiting.units / DEARER);
  const until = Math.max(nextForNow, forUnits / Math.max(processorsAtHand() - 1, 1), (OLD_FOR_A_MB * toCopy()) / 1e6);
  putOffUntil = comesAt !== Infinity ? age + BETWEEN_LOOKS : Math.min(until > age ? until : Infinity, 1.5 * age);
  if (comesAt !== Infinity || !isSteady(age, NOVEL, NOVEL_IN_PLAITS) || age < until || !hasMuchToLearn()) return;
  isForNow = isForStudents = true;
  lengthOfStudy = Math.min(age, LONGEST_STUDY);
  sendStudent(false, age);
  if (student === null) return;
  lessonsForNow--;
  nextForNow = STUDIES_AGAIN * age;
}

/** For tests */
export const WAITS_FOR_LESSON = getenv("DOUGH_WAITS_FOR_LESSON") !== undefined;

function waitForLesson(age: number): void {
  [lessonsForNow, lengthOfStudy] = [0, LONGEST_STUDY];
  isForNow = isForStudents = true;
  sendStudent(false, age);
  if (student === null || !hearFromStudent(student.within(5000)) || !hasStudied) return;
  rememberSoon();
  rememberIfSettled(performance.now(), true);
  while (comesAt !== Infinity && performance.now() - orderedAt < 60e3 && !existsSync(name + ".so.failed")) sleep(20), takeWhatHasCome();
}

function dropLessons(): void {
  if (comesAt !== Infinity) turnDown();
  comesAt = Infinity;
  isForNow = false;
  forgetLessons();
  endEcho();
}

export function forgetLessons(): void {
  student?.close();
  student = null;
  isForStudents = hasScouted = hasStudied = false;
}

function learnForLater(age: number): void {
  putOffUntil = sleeper === null ? 1.5 * age : age + 2000;
  const isServedWell = isMostlyInCopies() && aside.units < MANY_ASIDE;
  const isOfUse = isEarly ? age < heirSentAt + 0.95 * LONGEST_SLEEP : !isServedWell && age <= nextLesson;
  if (sleeper !== null && (memoryAtHand() < toCopy() || !isOfUse)) dismissSleeper();
  reapShadows();
  if (turns !== shadowing.turns()) [turns, busySince] = [shadowing.turns(), age];
  isForStudents = mayHaveStudent && scouts() && ending.watch === null;
  if (studies || observing.isOn || comesAt !== Infinity) return;
  const isBusy = age - busySince > BUSY_FOR_LONG, isAtOnce = isKnownAsLarge && sentAt === 0 && !isYetToLoadCode();
  const maySleep = (): boolean => isCaredFor && mayHaveStudent && sentAt === 0 && ending.watch === null && isBeyondTrainees() && shadowing.isPossible(isBusy);
  if (generations.current === 0 && toCopy() < LITTLE_TO_COPY && maySleep()) return sendSleeper(isBusy, age);
  if ((!isSteady(age, mayHaveStudent ? 2 * NOVEL : NOVEL) && !isAtOnce) || age < (isAtOnce ? EARLY : nextLesson)) return;
  if (isForStudents && isCaredFor && age < IF_TRAINED * LONG_ENOUGH && (isEarly || !isBeyondTrainees())) return;
  if (isServedWell || !hasMuchToLearn() || (generations.current !== 0 && isCaredFor && awaitsTrainee())) return;
  if (isForStudents && generations.current === 0) return sendStudent(isBusy, age);
  if (maySleep()) return sendSleeper(isBusy, age);
  if (isCaredFor && (isEarly || generations.current !== 0)) return;
  if (hasTriedTrainee || !isCaredFor || !mayBeTrained()) return study();
  hasTriedTrainee = true;
  nextLesson = STUDIES_AGAIN * age;
  rememberSoon();
}

/** So many times as long. All that a student is good for then is this run, which may be over before it pays. */
const IF_TRAINED = Number(getenv("DOUGH_IF_TRAINED") ?? 8);

const LITTLE_TO_COPY = 400e6;

export function isBeyondTrainees(): boolean {
  return shadowing.hasLoadedCode || hasHeardOthers() || !mayBeTrained();
}

const LITTLE_LEFT = 0.15;
/** Of the code whose copies have turned out to be in the way */
const MANY_ASIDE = 3000;
let lookedAtAll = 0;
let lookedAtCopies = 0;

/** Since this was asked last */
function isMostlyInCopies(): boolean {
  const is = looksAtCopies - lookedAtCopies > (1 - LITTLE_LEFT) * (looksAtAll - lookedAtAll);
  [lookedAtAll, lookedAtCopies] = [looksAtAll, looksAtCopies];
  return is;
}

/** It need not watch itself when it is run again. */
export let isForStudents = false;
/** In ms. Nobody can be waiting for a quick answer. */
const BUSY_FOR_LONG = 1000;
let hasTriedTrainee = false;

export let student: Lines | null = null;
let mayHaveStudent = getenv("DOUGH_STUDENT") !== "0";
let nextLesson: number = LONG_ENOUGH;
let turns = -1;
let busySince: number = 0;
let tries = 20;

function sendStudent(isBusy: boolean, age: number, isToSleep: boolean = false): void {
  if (!shadowing.isPossible(isBusy) || !shadowing.getsReady()) {
    mayHaveStudent = --tries > 0;
    return void (putOffUntil = age + GRACE);
  }
  const began = performance.now();
  if (sleeper !== null && !isEarly) dismissSleeper();
  mkdirSync((work = unique()), 0o700);
  student = castStudent(work, work + LAST, directory + REPORT);
  if (student === null && sleeper === null) endEcho();
  sentAt = age;
  if (!isEarly) [placeOfHeir, heirSentAt] = [work, age];
  aside.units = 0;
  if (shadowing.isOn) return isToSleep ? becomeStudent() : letTimePass(age);
  mayHaveStudent = student !== null;
  if (mayHaveStudent) watchesFrom = Infinity;
  putOffUntil = age;
  tell("sends a student in " + (performance.now() - began).toFixed(1));
}

/** In ms of a processor */
const LONGEST_STUDY = Number(getenv("DOUGH_LONGEST_STUDY") ?? 20000);
const SHORTEST_STUDY = 3000;
/** In ms. It has its report to write. */
const UNTIL_GONE = 4000;
const STUDENT_AT_FIRST = 250;

/** In ms. What is still in use after that is going to stay. */
const AGING = Number(getenv("DOUGH_AGING") ?? 250);
let lengthOfStudy: number = LONGEST_STUDY;

function letTimePass(age: number): void {
  [part, program, student, sleeper] = [Guise.Student, student, null, null];
  observing.tellsAge = trials.areOn = true;
  stopPlaiting();
  putOffUntil = age + Math.min(lengthOfStudy / 5, AGING);
  watchesFrom = Infinity;
  askWhenDue();
}

function becomeStudent(): void {
  if (part !== Guise.Student) [part, program, student, sleeper] = [Guise.Student, student, null, null];
  isPutOff = rests = false;
  castAt = performance.now();
  seenSoFar.since = processorTime();
  seenSoFar.until = seenSoFar.since + 100;
  allowed = seenSoFar.since + lengthOfStudy;
  watchesFrom = fuel = interpretedInAll = 0;
  share = 1e9;
  ticksToAWindow = 2;
  observeAtFirst(STUDENT_AT_FIRST, 0);
  trials.areOn = true;
}

/** Whether it has come to an end */
export function hearFromStudent(line: string | null): boolean {
  if (line === null && !student!.isClosed) return false;
  const [seen, took] = line?.split(" ").map(n => Number(n)) ?? [0, 0];
  tell("the student has seen " + seen + " in " + took);
  interpretedInAll += seen;
  hasScouted = hasStudied = line !== null;
  mayHaveStudent = took >= (isForNow ? 100 : SHORTEST_STUDY);
  if (isEarly) student!.close();
  else sleeper = student;
  student = null;
  if (isBeyondTrainees()) ruleOutTrainee();
  if (isEarly) return true;
  if (took < LONGEST_STUDY || mayBeTrained() || getenv("DOUGH_SLEEPER") === "0") dismissSleeper();
  return true;
}

/** A student that waits for the program to end, in order to see the rest of it */
export let sleeper: Lines | null = null;
let sentAt: number = 0;
let goesOn = false;
/** In ms */
const LONGEST_SLEEP = 500000;

let wantsSleeper = false;
export let hasHadSleeper = false;
/** It has been asleep from the start. */
let isEarly = false;
let placeOfHeir = "";
export let heirSentAt: number = 0;
const LAST = "/scouted";

/** In place of a trainee */
function sendSleeper(isBusy: boolean, age: number): void {
  wantsSleeper = false;
  sendStudent(isBusy, age, true);
  if (part === Guise.Student) return listenToProgram(true);
  [sleeper, student, work] = [student, null, ""];
  hasHadSleeper = isEarly = sleeper !== null;
}

function dismissSleeper(): void {
  sleeper!.close();
  sleeper = null;
  isEarly = false;
  if (student === null) endEcho();
}

/** It does what a trainee cannot. */
export function heir(): Lines | null {
  return isBeyondTrainees() ? (sleeper ?? student) : null;
}

export function letGoOn(ms: number): void {
  heir()!.send(ms + " " + (performance.now() - startedAt - heirSentAt));
}

const seenSoFar = { since: 0 as number, until: 0 as number, count: 0, skimsUntil: 0 as number };
/** In ms */
const GLANCE = Number(getenv("DOUGH_GLANCE") ?? 6);
/** Of the time that it has watched until then */
const TO_SKIM = Number(getenv("DOUGH_TO_SKIM") ?? 0.75);

/** What has done most of the work, and hardly anything new of late */
function hasSeenEnough(): boolean {
  const time = processorTime(), more = curiosity.reached - seenSoFar.count;
  if (!isForNow || time < seenSoFar.until) return false;
  seenSoFar.until = time + Math.max((time - seenSoFar.since) / (isBored ? 8 : 4), 50);
  seenSoFar.count = curiosity.reached;
  if (more > curiosity.reached / 200 || partSeen() <= 0.9) return isBored && wakeForGood();
  if (isBored) return time >= seenSoFar.skimsUntil;
  isBored = true;
  credit = mostCredit = stretch = GLANCE;
  lastTime = watchesSince = performance.now();
  seenSoFar.skimsUntil = time + TO_SKIM * (time - seenSoFar.since);
  return false;
}

function listenToProgram(sleepsAtOnce: boolean): void {
  const isOver = sleepsAtOnce || processorTime() > allowed || hasSeenEnough();
  if (isOver && !sleepsAtOnce) succeeds(report);
  const line = isOver ? program!.within(LONGEST_SLEEP) : program!.next(false), ms = parseFloat(line ?? "");
  if (isOver && !(ms > 0)) process.exit(0);
  if (!(ms > 0)) return line !== null || program!.isClosed ? leave() : undefined;
  tell("goes on");
  goesOn = true;
  allowed = processorTime() + ms;
  told = [line!, "", line!.split(" ").at(1) ?? "0"];
  reachedSoFar.until += processorTime();
  planToSkim(Number(told[2]), ms);
  credit = mostCredit = stretch;
  lastTime = lastTick = watchesSince = performance.now();
}

export let hasStudied = false;

/** It has been ordered. */
export function forgetStudy(): void {
  hasScouted = false;
  interpretedInAll = 0;
}

function lookForStudent(age: number): void {
  putOffUntil = age + betweenLooks();
  if (!hearFromStudent(student!.next(false)) || !mayHaveStudent) return;
  putOffUntil = age + UNTIL_GONE;
  nextLesson = STUDIES_AGAIN * age;
  if (isStillAtIt()) rememberSoon();
  else keepStudy();
}

const lately: Code[] = [];
let notedAt: number = 0;

function noteWhatRuns(age: number): void {
  const code = age < notedAt + betweenLooks() / 2 ? undefined : (entered ?? called ?? runningFunction()?.code);
  if (code === undefined || code.source.isInternal) return;
  notedAt = age;
  if (lately.push(code) > 16) lately.shift();
}

/** It has not turned to what the student has not seen. */
function isStillAtIt(): boolean {
  const known = new Set<string>(linesIn(work + "/known"));
  const isKnown = (code: Code): boolean => known.has(compiledAs(code.serial)?.brief ?? "");
  const areKnown = (all: Code[]): boolean => all.length > 0 && all.filter(isKnown).length >= 0.6 * all.length;
  const count = lately.filter(code => isKnown(code) || areKnown(plaitedInto(code))).length;
  tell(count + " of " + lately.length + " looks find what the student knows");
  return count >= 0.6 * lately.length;
}

function study(): void {
  studies = true;
  watchesFrom = 0;
}

function endPuttingOff(isSpent: boolean): void {
  takeWhatHasCome();
  if (isSpent) burnt += TICK << 4;
  const age = performance.now() - startedAt;
  if (student !== null || comesAt !== Infinity) noteWhatRuns(age);
  if (!rests && !studies && student === null && !hasStudied && part !== Guise.Student) watchesFrom = isCaredFor || isServing || burnt < UNTIL_WARM_WITH_COPIES ? Infinity : 0;
  if (WAITS_FOR_LESSON && mayLearnForNow()) return waitForLesson(age);
  if (trial > 0 ? --putOffUntil > 0 : age < putOffUntil) return;
  if (part === Guise.Student) return becomeStudent();
  if (student !== null) return lookForStudent(age);
  if (sentAt !== 0) reapShadows();
  wantsSleeper ||= shadowing.hasLoadedCode && isCaredFor && generations.current === 0 && sentAt === 0 && trial === 0 && toCopy() < LITTLE_TO_COPY;
  if (wantsSleeper && !serves && ending.watch === null && shadowing.isPossible(false)) sendSleeper(false, age);
  if (part !== Guise.Program) return;
  if (isServing) return learnWhileServing(age);
  if (ASIDE_AFTER < Infinity && trial === 0) return void (putOffUntil = 0);
  if (hasNothingToGain(age)) return void (putOffUntil = Math.min(1.25 * age, age + UNTIL_COPIES / 3));
  if (mayLearnForNow()) return learnForNow(age);
  if (isLarge()) return learnForLater(age);
  const processors = processorsAtHand(), mayScout = scouts() && burnt >= UNTIL_WARM_WITH_COPIES && shadowing.isPossible(false);
  const units = serves ? 0 : unitsThatMatter(), workers = Math.max(processors - (mayScout ? 2 : 1), 1);
  withoutScout = mayScout ? 0 : withoutScout + 1;
  if (withoutScout >= 3 && isTooMuchToWatch(units)) return void (hasGrown = true);
  const inAll = serves ? 0 : lateForAUnit() * unitsToCome(units) * (mayScout ? 1 : WITHOUT_A_SCOUT);
  const shared = Math.min(inAll / workers, shadowing.isAwaited() ? OPEN_FOR_LONG : Infinity);
  const forText = (SOON_FOR_A_UNIT * (units + unitsToCome(0) / 8)) / workers;
  const soon = mayScout && keepsPlaits() ? Math.max(soonest, forText) : Infinity;
  const forPlaits = serves || trial > 0 ? 0 : Math.max(LATE_FOR_A_PLAITED_UNIT * plaiting.units, keepsPlaits() && !makesHardlyAnything(age) ? (SOON_FOR_A_MB * toCopy()) / 1e6 : 0);
  const until = Math.max(Math.min(Math.max(shared, serves ? 0 : atTheEarliest), soon), forPlaits, processors < FOR_A_COMPILER ? LONG_RUN : 0, isSteady(age) && comesAt === Infinity ? 0 : Infinity);
  putOffUntil = Math.min(until, Math.max(1.5 * age, scouts() ? 0 : atTheEarliest / 1.5));
  if (trial === 0 && age < until) return;
  isPutOff = false;
  tell("asks for a compiler");
  engage();
  scoutsFrom = (lastTime = warmAt = deliveredAt = performance.now()) + UNTIL_HEARD;
  watchesFrom = (mayScout || serves) && trial === 0 ? scoutsFrom + GRACE : 0;
}

export let part = Guise.Program;

export function lastReport(): string {
  return placeOfHeir + LAST;
}

export function reportOfScout(): string {
  return work + (hasStudied ? "/studied" : "/scouted" + casts);
}

const reports: string[] = [];

export function reportsOfScouts(): string[] {
  return !hasScouted ? [] : hasStudied ? [reportOfScout()] : reports.slice(-3);
}

function scouts(): boolean {
  return (isPutOff || isListenedTo()) && (SHADOWS < 0 ? processorsAtHand() >= FOR_A_SCOUT && !staysAlone : SHADOWS > 1);
}

export let scout: Lines | null = null;
let program: Lines | null = null;
let castAt: number = 0;
let watchesFrom: number = 0;
/** Of the fuel */
let burnt: number = 0;
let allowed: number = 0;
export let deliveredAt: number = 0;
let nextLook: number = 0;
const names: string[] = [];
export let hasScouted = false;
let usuallyAtFirst: i32 = 0;

export function isFollowing(): boolean {
  return scout !== null;
}

/** The compiler has found no room for a scout. */
let staysAlone = false;

function doWithoutScout(): void {
  program?.send("alone ");
  if (part === Guise.Scout) leave();
  staysAlone = true;
  waitBeforeWatching();
}

function waitBeforeWatching(): void {
  const patience = serves ? OPEN_FOR_LONG : keepsPlaits() ? WITHOUT_A_SCOUT * (performance.now() - startedAt) : LONG_RUN;
  if (isCaredFor && !observing.isOn) watchesFrom = Math.max(watchesFrom, startedAt + patience);
}

const REPORT = "/report";

function castIfWanted(): void {
  if ((orders === 0 || rests) && isListenedTo()) receive(compiler!);
  const began = performance.now();
  if (compiler?.isInTheMiddle === true || began < scoutsFrom || !isCalm() || ending.watch !== null || !shadowing.isPossible(false)) return;
  if (scouts() && !shadowing.getsReady()) return;
  castAt = deliveredAt = began;
  introduced = compiled.length;
  if (casts++ > 0) untilCast *= 2;
  castsAgainAt = outsideSince = Infinity;
  const other = scouts() ? castScout(compiler!.number, work, reportOfScout(), directory + REPORT, processorsAtHand() < ROOMY) : null;
  if (other === null) return;
  if (shadowing.isOn) return becomeScout(other);
  scout = other;
  isTakenOver = false;
  spent += performance.now() - began;
  tell("cast in " + (performance.now() - began).toFixed(1));
  compiler!.send("scout");
  if (rests) observeAtFirst(usuallyAtFirst);
  rests = false;
  leaveWatchingToOthers();
  followNumbers();
}

function leaveWatchingToOthers(): void {
  leaveNotesToOthers();
  observing.isOn = false;
  usuallyAtFirst = AT_FIRST;
  observeAtFirst(0);
  plaiting.goesWithTiers = true;
  gap = FIRST_GAP;
  askLater();
}

function leaveNotesToOthers(): void {
  watching.takesNotes = false;
  atATime = USUALLY_AT_A_TIME << 3;
}

function takeNotes(): void {
  for (const { code } of watching.takesNotes ? [] : compiled) {
    code.ran = Math.min(code.ran + uncountedCalls(code), 0xffffffff) >>> 0;
    code.uses = Math.min(code.uses + uncountedCalls(code), 0xffff) & 0xffff;
    code.due = Math.min(code.due, 0) | 0;
  }
  watching.takesNotes = true;
  atATime = USUALLY_AT_A_TIME;
}

function becomeScout(to: Lines): void {
  part = Guise.Scout;
  wereInTheWay = areKeptBack;
  letCopiesIn();
  if (sleeper !== null) dismissSleeper();
  rests = false;
  credit = mostCredit = Infinity;
  if (trial === 0 && mayPlait() && PAYS > 0 && (casts === 1 || !hasCopies)) withheld = [];
  interpretedInAll = 0;
  castAfter = orders;
  if (hasCopies) askLater();
  stopPlaiting();
  program = to;
  watchesFrom = 0;
  fuel = Math.min(fuel, TICK) | 0;
  share = Math.max(share, SHARE_OF_SCOUT);
  takeNotes();
  observeAtFirst(SCOUT_AT_FIRST);
  let left = casts === 1 ? 0 : 4;
  eachFrame(fn => (left > 0 && !fn.code.source.isInternal && (fn.code.uses = Math.max(fn.code.uses, AFTER_A_SCOUT) & 0xffff), --left > 0));
}

/** For how many ms, what to borrow, for how many ms the program has run, and for how many it has had a processor */
let told: string[] = [];

/** It is at its end much too early. */
export function hasGoneAstray(): boolean {
  if (part !== Guise.Trainee || trial > 0 || performance.now() > Number(told[2])) return false;
  return processorTime() < Number(getenv("DOUGH_ASTRAY") ?? 0.25) * Number(told.at(3) ?? 0);
}

export function trainIfTold(): void {
  told = (foresight.isWanted ? getenv("DOUGH_TRAINEE") : becomeTraineeIfTold(directory + REPORT))?.split("\t") ?? [];
  if (told.length === 0) return;
  if (told[0] === RACES) return awaitRace();
  part = Guise.Trainee;
  castAt = performance.now();
  allowed = Number(told[0]);
  planToSkim(Number(told[2]), allowed);
  share = 1e9;
  ticksToAWindow = 2;
  observeAtFirst(TRAINEE_AT_FIRST, 0);
  trials.areOn = true;
}

/** Then: whether with the addition, its name, and how many ms the program has taken */
export const RACES = "races";
export const READINGS = ".readings";
let racesFrom: number = 0;

function awaitRace(): void {
  part = Guise.Racer;
  while (existsSync(told[2] + ".so.busy")) sleep(100);
  if (!existsSync(told[2] + ".so")) process.exit(0);
  repeatReadings(linesIn(told[2] + READINGS).join());
  racesFrom = processorTime();
  allowed = 4 * Number(told[3]) + 1000;
  askIn(allowed, performance.now());
}

export function racesAlone(): boolean {
  return part === Guise.Racer && told[1] === "0";
}

export function racesForLender(): boolean {
  return part === Guise.Racer && told[2] !== name;
}

export function endRace(): never {
  const took = processorTime() - racesFrom;
  tell("has taken " + took.toFixed(0));
  if (!racesAlone() || took > 0.4 * Number(told[3])) succeeds(() => writeRecord(Number(told[1]) | 0, took.toFixed(0) + " " + stampOf(told[2] + ".so")));
  process.exit(0);
}

/** It takes about twice as long if it watches itself. So many runs would have gained that much. */
const RUNS_IN_VAIN = Number(getenv("DOUGH_RUNS_IN_VAIN") ?? (trial > 0 ? 1 : 8));

/** What the program starts with has been loaded. */
export function beginTiers(): void {
  const misses = canBeTrained() && hasFailedToTrain() ? countMiss() : 0;
  isCaredFor = canBeTrained() && misses < RUNS_IN_VAIN;
  wantsSleeper = misses > 0 && misses <= 2 && isCaredFor;
  if (isCaredFor || part === Guise.Racer) leaveNotesToOthers();
  isKnownAsLarge = isCaredFor && generations.current !== 0 && !mayBeTrained() && unseenAtFirst() > 8 * EARLY;
  plaiting.goesWithTiers = part === Guise.Program || part === Guise.Racer;
  if (isCaredFor) noteReadings();
  atTheEarliest = late();
  soonest = Number(getenv("DOUGH_SOON") ?? (getenv("DOUGH_LATE") === undefined ? 300 : Infinity));
  putOffUntil = trial === 0 && keepsPlaits() ? Math.min(atTheEarliest, soonest) / 1.5 : atTheEarliest;
  if (wantsSleeper) putOffUntil = Math.min(putOffUntil, 40);
  lateForAServer = Number(getenv("DOUGH_LATE_FOR_A_SERVER") ?? 100);
  isPutOff = putOffUntil > 0 && part === Guise.Program;
  if (ASIDE_AFTER < Infinity && trial === 0) [putOffUntil, fuel] = [0, 0];
  if (racesForLender() && !racesAlone()) borrow([told[2]]);
  if (part !== Guise.Trainee) return;
  borrow([told[1]]);
  fuel = 0;
}

function canBeTrained(): boolean {
  return SHADOWS !== 0 && part === Guise.Program && getenv("DOUGH_LOAD") === undefined && knowsOfTrainees();
}

/** Of the last 32 looks at the clock. If so many have found the scout in a copy, the program can afford to watch itself, and it knows best what it is doing now. */
const HANDS_OVER = Number(getenv("DOUGH_HANDS_OVER") ?? Infinity);
let isToHandOver = false;
let castAfter = 0;
let census: u32 = 0;

function countIn(isInCopy: boolean): void {
  census = ((census << 1) | Number(isInCopy)) >>> 0;
  let count = 0;
  for (let rest = census; rest !== 0; rest = (rest & (rest - 1)) >>> 0) count++;
  isToHandOver ||= count >= HANDS_OVER;
  if (++looksAtTheClock % 16 === 0) tell(count + " of 32 in copies, " + partForCopies.toFixed(2) + " for them");
  if (wereInTheWay && withheld?.some(line => line.startsWith("copies")) === false) census = 0;
  else if (plaiting.units < FEW_PLAITED && !wereInTheWay ? count >= PAYS || (census & IN_A_ROW) === IN_A_ROW : count >= PAYS_WITH_MANY) release();
}

/** Of the same. Beside plaits the first copies cost more than they bring. */
const PAYS = Number(getenv("DOUGH_PAYS") ?? 12);
/** Or else the last five */
const IN_A_ROW = 31;
/** If much code has plaits, it is slow while some of it has copies. */
const PAYS_WITH_MANY = Number(getenv("DOUGH_PAYS_WITH_MANY") ?? 28);
const FEW_PLAITED = Number(getenv("DOUGH_FEW_PLAITED") ?? 8000);
let looksAtTheClock = 0;
let wereInTheWay = false;
let withheld: string[] | null = null;

function passOn(line: string): void {
  if (withheld === null) program!.send(line);
  else withheld.push(line);
}

function release(): void {
  if (withheld !== null) tell("releases");
  for (const line of withheld ?? []) program!.send(line);
  withheld = null;
}

let introduced = 0;

function introduce(): void {
  if (introduced === compiled.length) return;
  const path = work + "/" + casts + "." + compiled.length + ".names";
  writeNewFile(path, compiled.slice(introduced).map(c => c.code.serial + " " + c.fingerprint).join("\n"));
  introduced = compiled.length;
  passOn("names " + path);
}

function learnNames(): void {
  learnNumbers(names.splice(0).flatMap(path => readFileSync(path, "utf8").split("\n")));
}

let hasGivenUp = false;

/** The scout has got other code from the same text. */
export function giveUpCopies(): void {
  tell("gives up the copies");
  hasGivenUp = true;
  setCopiesAside(true);
  scout?.close();
  compiler!.close();
}

/** It takes a closure to find what copies need. */
function keepInMind(fn: Closure): void {
  if (fn.code.uses >= 8 && fn.code.sample?.[0] == null && fn.realm === firstRealm) keepSample(fn);
}

let brokenSoFar = 0;

export function follow(from: Lines): void {
  if (realm !== firstRealm) return;
  if (trial > 0 && ++ticks % (trial % 2 === 0 ? 1 : 50 * trial) === 0) sys.pollNumbers(new Int32Array([from.number, 1]), -1);
  receive(from);
  bringBack();
  fuel = nextTick(TICK << 4);
  if (from.isClosed) return stopFollowing();
  tellOfNeeds();
}

function keepUpWith(from: Lines): void {
  if (realm !== firstRealm) return;
  lastTick = performance.now();
  receive(from);
  if (from.isClosed) return;
  tellOfNeeds();
  if ((isDue || touched.length > 0) && !isWaiting && (trial > 0 || lastTick >= notBefore)) sendNews(from);
}

function tellOfNeeds(): void {
  if (brokenForGood.length > brokenSoFar) compiler!.send(["broken", ...brokenForGood.slice(brokenSoFar)].join(" "));
  brokenSoFar = brokenForGood.length;
  if (unready.length === 0 || lastTick < nextLook) return;
  askAgain();
  nextLook = 2 * lastTick - deliveredAt + 2;
}

/** The scout has gone, and says how far it has got. */
export function takeOver(state: string): void {
  const [told, shapes, last, awaits, work, part] = state.split(" ").map(n => Number(n));
  isTakenOver = succeeds(learnNames);
  hasScouted ||= isTakenOver;
  if (isTakenOver) reports.push(reportOfScout());
  orders = told | 0;
  isWaiting = awaits !== 0;
  interpretedInAll += work;
  goOnCountingShapes(shapes | 0);
  goOnNumbering(last | 0);
  compiler!.send("anew");
  partInCopies = part;
  scout!.close();
}

let isTakenOver = false;

function stopFollowing(): void {
  tell("goes on alone");
  if (!isTakenOver) compiler!.close();
  if (!isTakenOver) goOnNumbering(lastNumber() + (1 << 20));
  scout = null;
  compiler!.send("rest");
  rests = true;
  if (keepsPlaits() && trial === 0 && (hasCopies || !hasScouted)) watchesFrom = 1.5 * performance.now();
  if (UNTIL_CAST < Infinity && (isCaredFor || trial > 0)) castsAgainAt = 1.5 * performance.now();
  if (trial > 0 && casts % 3 !== 0) watchesFrom = performance.now() + 50;
  else if (SHADOWS < 0) waitBeforeWatching();
  reapShadows();
  if (hasScouted && AFTER_A_SCOUT > 0) for (const c of compiled) c.code.uses = Math.min(c.code.uses, 2) & 0xffff;
  observeAtFirst(usuallyAtFirst);
  fuel = tickSize = TICK;
  lastTime = performance.now();
}

const reachedSoFar = { count: 0 as number, until: 150 as number, boredSince: 0 as number, ledAt: 0 as number, newsAt: 0 as number };
const FEW_REACHED = Number(getenv("DOUGH_FEW_REACHED") ?? 3000);

let plannedStretch: number = Infinity;

function wakeForGood(): boolean {
  isBored = false;
  watchesFrom = 0;
  credit = mostCredit = stretch = plannedStretch;
  return false;
}

function isLedOn(time: number, length: number): boolean {
  if (!foresight.isWanted || time - reachedSoFar.newsAt > 4 * length || !leadOn()) return false;
  reachedSoFar.until = (reachedSoFar.ledAt = time) + 60;
  return true;
}

/** For who waits for it, and has said from when on that is a reason to leave. Specimens are short. */
function goesInCircles(): boolean {
  const time = processorTime(), more = curiosity.reached - reachedSoFar.count;
  if (told.length < 3 || time < reachedSoFar.until || pretence.hasReadSpecimen) return false;
  if (isBored && more > 0) reachedSoFar.boredSince = time;
  tell(curiosity.reached + " instructions after " + time.toFixed(0) + " ms");
  reachedSoFar.until = time + (isBored ? 100 : Math.max(0.4 * (time - reachedSoFar.ledAt), 60));
  reachedSoFar.count = curiosity.reached;
  const length = Number(told[2]), isSmall = curiosity.reached < FEW_REACHED;
  if (isBored && more > curiosity.reached / 500) return wakeForGood();
  if (isBored) return time - reachedSoFar.boredSince > 2 * length + 500;
  if (more > curiosity.reached / 500) reachedSoFar.newsAt = time;
  if ((time <= length && !isSmall) || more > curiosity.reached / 500) return false;
  if (trial > 0 || !mayPlait()) return time > Math.max(length, reachedSoFar.ledAt + length / 3) && !isLedOn(time, length);
  tell("is bored");
  isBored = true;
  plannedStretch = stretch;
  reachedSoFar.boredSince = time;
  credit = mostCredit = stretch = Math.max(curiosity.reached / 100, 30);
  skipped = 2 * stretch;
  lastTime = watchesSince = performance.now();
  return false;
}

function leaveIfDone(): void {
  const now = performance.now();
  if (now - castAt > 1000 * (LONGEST_LIFE - 60)) leave();
  if (part === Guise.Student && !goesOn) return listenToProgram(false);
  if (part !== Guise.Scout) return processorTime() > allowed || goesInCircles() ? leave() : undefined;
  const hasEnded = hearOfPlaces(), isDone = now - deliveredAt > Math.max(NOTHING_NEW, (deliveredAt - castAt) / 2);
  if (strange >= 3 && now - behindSince >= untilCast && (withheld === null || plaiting.units < FEW_PLAITED) && isCalm()) tell("is behind"), leave();
  if (isDone && !hasEnded && withheld !== null && hasCopies) process.exit(0);
  if (hasEnded || isDone || isToHandOver) leave();
  if (program!.isClosed) process.exit(0);
}

/** A shadow is about to wait. */
export function leaveIfIdle(canBeWoken: boolean): void {
  if (part === Guise.Racer) return canBeWoken ? undefined : process.exit(0);
  if (!canBeWoken || performance.now() - lastTick > IDLE) leave();
}

export function leave(): never {
  tell(["leaves after", effort.looks, "looks,", newcomers, "functions,", processorTime().toFixed(0), "ms"].join(" "));
  succeeds(report);
  process.exit(0);
}

function report(): void {
  release();
  for (let line = compiler?.next(compiler.isInTheMiddle); line != null; line = compiler!.next(compiler!.isInTheMiddle)) {
    if (line === "read ") isWaiting = false;
    else program!.send(line);
  }
  keepTime();
  if (part === Guise.Scout) {
    introduce();
    writeNewFile(work + "/work" + casts, [...workByFile()].map(([file, amount]) => amount + " " + file).join("\n"));
    program!.send(["over", orders, countOfShapes(), lastNumber(), Number(isWaiting), interpretedInAll, partInCopies].join(" "));
  }
  if (part === Guise.Student && !goesOn) return reportStudy();
  if (part !== Guise.Scout) recallNames();
  writeProfileTo(profilePath ?? directory + REPORT);
}

function reportStudy(): void {
  const took = processorTime();
  writeNewFile(work + "/work" + casts, [...workByFile()].map(([file, amount]) => amount + " " + file).join("\n"));
  writeNewFile(work + "/known", compiled.filter(c => c.code.observed?.isSeen === true).map(c => c.brief).join("\n"));
  writeProfileTo(work + "/studied");
  program!.send(interpretedInAll + " " + took);
}

/** Whether it is ready. From now on that goes with counting its calls. */
export function askLessOften(code: Code): void {
  if ((code.arrivals = (code.arrivals + 1) >>> 0) !== 64) return;
  code.isNative = code.general !== interpret;
  setEntry(code, code.isNative ? countedCall : interpret);
}

/** Of a function that only has a general copy. */
export function countedCall(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  const code = fn.code;
  if (isBeingWatched(code) || code.general === interpret) return interpreter.run(fn, self, args, newTarget, co);
  if (!burns(code)) return code.general(fn, self, args, newTarget, co);
  countCalls(fn);
  code.due++;
  if (code.ran >= MUCH_FOR_A_GENERAL && code.entry === countedCall && co === null) outgrowsGeneral(code);
  return code.entry(fn, self, args, newTarget, co);
}

export function burns(code: Code): boolean {
  "use inline";
  code.due = (code.due - 1) | 0;
  return code.due < 0;
}

export function refuel(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined): JS {
  "use cold";
  if (looksOut(fn.code)) return fn.code.entry(fn, self, args, newTarget, null);
  letGoOfTheLonely();
  countCalls(fn);
  fn.code.due++;
  if (!noteBusy(fn, self, args)) noteCalls(fn.code);
  return fn.code.entry(fn, self, args, newTarget, null);
}

export function refuelOnTheWay(fn: Closure, co: Resumable): void {
  "use cold";
  sheltering(fn.code, co, () => countCalls(fn));
  noteResumed(fn.code);
}

export function refund(amount: u32): void {
  fuel = (fuel + amount) | 0;
}

export function countedResumption(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  const code = fn.code;
  if (!burns(code)) return code.general(fn, self, args, newTarget, co);
  countCalls(fn);
  code.due++;
  if (code.ran >= MUCH_FOR_A_GENERAL) outgrowsGeneral(code);
  return code.resumed(fn, self, args, newTarget, co);
}

export function roundsAtATime(code: Code): u32 {
  return isCountedRoughly(code) ? MANY_USES : ROUNDS;
}

export function countRounds(code: Code): void {
  const rounds = roundsAtATime(code);
  code.wait = rounds;
  if (!watching.takesNotes && frames[vm.depth & 0xffff]?.code === code) keepInMind(frames[vm.depth & 0xffff]!);
  noteUses(code, (rounds >> 4) + 1);
  code.ran = Math.min(code.ran + (rounds >> 1), 0xffffffff) >>> 0;
  fuel -= rounds;
  if (fuel < 0) tick();
}

export function countWork(amount: i32): void {
  countInWindow(amount);
  fuel -= amount;
  if (fuel < 0) tick();
}

/** The function in whose copy the innermost call is. */
function callingCopy(): Code | null {
  let found: Code | null = null;
  for (let at = vm.depth === 0 ? 0 : framePositions[vm.depth & 0xffff]; at >= IN_COPY; ) {
    const call = callInCopy(at - IN_COPY);
    found = call?.code ?? null;
    at = call?.around ?? 0;
  }
  return found;
}

export function countHandover(code: Code, pc: u32): void {
  const cost = (code.handed < code.looksUpTo ? 1 : 32) * (observing.isOn || code.general === interpret ? HANDOVER : HANDOVER_TO_COPY);
  if (observing.isOn) {
    noteUses(code, code.observed === null ? 16 : 1);
    lookClosely(code, pc, (vm.depth + 1) & 0xffff);
    charge(code, 2 * cost);
    const caller = callingCopy();
    if (caller !== null) charge(caller, 2 * cost);
  }
  countInWindow(cost);
  fuel -= cost + code.patience;
  if (fuel < 0) tick();
}

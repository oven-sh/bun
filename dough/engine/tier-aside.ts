"use dough";
// Copies that are in the way
import { collectGarbage, collectYoung, getenv, heapLeft } from "dough";
import { clearUp, Code, compiled, fitWhatIsNew, giveUpAllStages, giveUpWayTo, Guise, interpret, isCalm, isLost, restoreCopies, withholdCopies, leaveToPlaits, lostCopies, mayBePlaited, observing, plaiting, planBirthsAgain, setEntry, useCopies } from "./index.ts";
import { CallInCopy, callInCopy, countGivenUp, discard, earlyFriction, forsaken, framePositions, friction, generations, IN_COPY, inVain, IN_PLAIT, isServed, isTiered, lookForLeavers, loseCopiesOf, burdens, MANY_LOSSES, mingled, outlived, processorTime, vm } from "./index.ts";
import { startedAt, tell, trial } from "./tier-places.ts";
import { countedCall, isBeingServed, isListenedTo, isPutOff, isServing, lookUpSoon, part, unitsWithCopies } from "./tier.ts";

export const aside = { units: 0 };

/** Until another one comes. Whoever can afford to watch finds out what is wrong with it first. */
export function putAside(code: Code): void {
  if ((part !== Guise.Program && part !== Guise.Racer) || (observing.isOn && isListenedTo() && code.handed < 4096)) return;
  aside.units += code.ops.length;
  noteAside(code);
  const goesRoundInCopy = code.reentry !== countedCall && code.cuts.length === 0 && code.patience < 8;
  if (mayBePlaited(code) && !goesRoundInCopy) return leaveToPlaits(code);
  setEntry(code, code.general === interpret ? interpret : countedCall);
}

/** It turns nearly all away at once, and the general copy has to take them. */
export function passBy(code: Code): void {
  "use cold";
  if (!isTiered || code.entry !== code.entryInUse || code.general === interpret || code.cuts.length > 0 || code.isResumable) return;
  if ((part !== Guise.Program && part !== Guise.Racer) || observing.isOn || clearUp()) return;
  aside.units += code.ops.length;
  noteAside(code);
  setEntry(code, countedCall);
}

/** In ms */
const FIRST_LEAVE = Number(getenv("DOUGH_FIRST_LEAVE") ?? (trial > 0 ? 1 : 50));

class Leave {
  length: number = FIRST_LEAVE / 4;
  until: number = Infinity;
  isOver = false;
  /** There is nothing wrong with it but whom it calls, or who calls it. */
  isForCalls = false;
}

const leaves = new Map<Code, Leave>();
let firstBack: number = Infinity;

/** It is the longer, the sooner the last has turned out too short. */
function noteAside(code: Code, isForCalls: boolean = false): void {
  const it = leaves.get(code) ?? new Leave(), now = performance.now(), first = isForCalls ? Math.max(4 * FIRST_LEAVE, (now - startedAt) / 16) : FIRST_LEAVE;
  it.length = now - it.until < it.length ? Math.max(4 * it.length, first) : first;
  it.isForCalls = isForCalls;
  it.until = now + it.length;
  it.isOver = false;
  leaves.set(code, it);
  firstBack = Math.min(firstBack, it.until);
}

/** What was in their way may be gone. */
export function bringBack(isUrgent: boolean = false): void {
  const now = performance.now();
  if ((now < firstBack && !isUrgent) || observing.isOn) return;
  firstBack = Infinity;
  for (const [code, it] of leaves) {
    if (it.isOver) continue;
    const until = it.isForCalls && isUrgent ? now : isListenedTo() && !it.isForCalls ? now + 1000 : it.until;
    if (until > now) {
      firstBack = Math.min(firstBack, until);
      continue;
    }
    [it.isOver, it.until] = [true, now];
    if (it.isForCalls && code.arrival !== null) code.arrival!.useAgain(code);
    else comeBack(code);
  }
}

function comeBack(code: Code): void {
  if (code.id === 0 || code.needs !== null || code.arrival !== null || isLost(code, false)) return;
  aside.units = Math.max(aside.units - code.ops.length, 0);
  code.oftenInARow = code.arrivals = code.patience = code.wait = 0;
  useCopies(code, code.id);
  if (isLost(code, true)) code.reentry = countedCall;
}

/** In ms */
const FIRST_LOOK = Number(getenv("DOUGH_FIRST_LOOK") ?? 4);
const MOST_LOOKS = 5;
const MOST_RETURNS = 8;
const BYTES_IN_A_MS = 2e6;
const absence = { number: 0, looks: 0, at: Infinity as number };
const takenOff = new Set<Code>();

/** If the objects that have left their stage are gone, it is as if none had. */
export function mayReturn(): boolean {
  return isTiered && !isServed && (part === Guise.Program || part === Guise.Racer) && !observing.isOn && (absence.at < Infinity || absence.number < MOST_RETURNS);
}

export function expectReturn(): void {
  absence.number++;
  absence.looks = 0;
  absence.at = performance.now() + FIRST_LOOK;
  lookUpSoon();
}

function seeToLeavers(): void {
  const now = performance.now();
  if (now < absence.at) return;
  const isLast = ++absence.looks === MOST_LOOKS;
  if (absence.looks % 2 === 0) collectYoung();
  else if (absence.looks > 1 && heapLeft() < BYTES_IN_A_MS * (2 + 0.02 * now)) collectGarbage();
  const areGone = lookForLeavers(isLast);
  absence.at = areGone || isLast ? Infinity : performance.now() + FIRST_LOOK * 3 ** absence.looks;
  if (areGone || isLast) tell(areGone ? "those that have left are gone after " + absence.looks + " looks" : "those that have left stay");
  for (const code of takenOff) {
    if (isLost(code, false) || isLost(code, true) || !areGone) continue;
    takenOff.delete(code);
    comeBack(code);
  }
}

const caught = new Map<Code, Gc<int[]>>();

/** It hands over seldom, but for long. */
export function noteInterpreted(code: Code, look: int): void {
  if (!code.isNative || code.entry !== code.entryInUse) return;
  const looks = (caught.get(code) ?? []).filter(other => look - other < 8);
  caught.set(code, [...looks, look]);
  if (looks.length >= 2) putAside(code);
}

function callingCopy(): Code | null {
  let call: CallInCopy | null = null;
  for (let at = framePositions[vm.depth & 0xffff]; at >= IN_COPY && at - IN_COPY < IN_PLAIT; at = call?.around ?? 0) call = callInCopy(at - IN_COPY);
  return call?.code ?? null;
}

function mayDoWithout(code: Code): boolean {
  if (!isTiered || (part !== Guise.Program && part !== Guise.Racer) || observing.isOn || upheaval.hasOldCaches) return false;
  return mayBePlaited(code);
}

/** For a while only, if more is being compiled. */
function doWithout(code: Code): void {
  if (isListenedTo()) noteAside(code, true);
  leaveToPlaits(code);
}

/** For good, and for other copies that call it. A plait has in place what it calls. */
export function dropCopy(code: Code): void {
  if (!mayDoWithout(code) || ((takenOff.has(code) || isListenedTo()) && !code.isNative) || clearUp()) return;
  tell("drops the copy of " + code.name);
  if (isListenedTo()) return doWithout(code);
  loseCopiesOf(code);
  takenOff.add(code);
  leaveToPlaits(code);
  lookUpSoon();
}

/** Calls, or rounds */
export const MUCH_FOR_A_GENERAL = Number(getenv("DOUGH_MUCH_FOR_A_GENERAL") ?? 32768);

/** Whether the general copy is to give way */
export function outgrowsGeneral(code: Code): boolean {
  "use cold";
  if (isBeingServed() || !mayDoWithout(code)) return false;
  if (code.general === interpret && code.reentry === countedCall) return true;
  tell("has outgrown the general copy of " + code.name);
  leaveToPlaits(code);
  return true;
}

/** In ms for 64 calls, and for 4096 */
const OFTEN_ANEW = Number(getenv("DOUGH_OFTEN_ANEW") ?? 0.2);
const OFTEN_CALLED = Number(getenv("DOUGH_OFTEN_CALLED") ?? 1.5);
const callers = new Map<Code, Gc<number[]>>();
const called = new Map<Code, Gc<number[]>>();

function isOften(all: Map<Code, Gc<number[]>>, code: Code, count: int, ms: number): boolean {
  const now = performance.now(), times: Gc<number[]> = [...(all.get(code) ?? []).slice(1 - count), now];
  all.set(code, times);
  return times.length === count && now - times[0] < (count - 1) * ms;
}

/** It has called a copy that is lost. */
export function blameCaller(): void {
  "use cold";
  const code = callingCopy();
  if (code !== null && isOften(callers, code, 8, OFTEN_ANEW)) dropCopy(code);
}

/** Plaits call it. Other copies go on calling it as before. */
export function blameCalled(code: Code): void {
  if (code.entry !== code.entryInUse || !isOften(called, code, 4, OFTEN_CALLED) || !mayDoWithout(code)) return;
  tell("leaves " + code.name + " to plaits");
  doWithout(code);
}

/** Of the last looks: which have been at copies, and for the others the copy that was about to call what has none */
const inside: boolean[] = [];
const outside: (Code | null)[] = [];
const CROSSING = Number(getenv("DOUGH_CROSSING") ?? 0.7);

export function noteCrossing(isInCopy: boolean, isEntry: boolean): void {
  rubbing.looks++;
  if (isInCopy) rubbing.inCopies++;
  const by = isEntry && !isInCopy ? callingCopy() : null;
  if (inside.push(isInCopy) > 16) inside.shift();
  if (outside.push(by) > 16) outside.shift();
  const count = outside.filter(code => code !== null).length;
  if (by === null || !mayDoWithout(by)) return;
  if (count >= 4 && count > CROSSING * inside.filter(is => is).length) dropCopy(by);
  else lookUpSoon(UNTIL_CALM / 4);
}

/** In ms */
const UNTIL_CALM = Number(getenv("DOUGH_UNTIL_CALM") ?? 50);
const upheaval = { number: 0, until: 0 as number, at: Infinity as number, hasOldCaches: false, settlesAt: 0 as number, givenUp: 0, isOver: false, units: 0, hasTaken: false };
/** In ms, for each unit that has got a plait since they have all been made anew */
const OLD_FOR_A_UNIT = Number(getenv("DOUGH_OLD_TO_FORGET") ?? 0.01);
/** In ms: what a unit of friction costs, and what it costs to have a plait again for a unit of code */
const FOR_FRICTION = Number(getenv("DOUGH_FRICTION") ?? 25e-6);
const FOR_A_UNIT = Number(getenv("DOUGH_ANEW") ?? 0.003);
/** Of the time. Old objects stay fitted, and do not go well with new ones that are not. */
const MUCH_LOST = Number(getenv("DOUGH_MUCH_LOST") ?? 0.15);
const LITTLE_LOST = 0.03;
const LOOKS = 24;
/** In tests */
const KEEPS_BACK_AT = Number(getenv("DOUGH_KEEPS_BACK_AT") ?? Infinity);
const rubbing = { at: 0 as number, count: 0 as u32, early: 0 as u32, units: 0, part: 0 as number, before: 0 as number, lost: 0 as number, looks: 0, inCopies: 0, again: 0 as number };
let before = new Map<int, int>();
/** How often, by function and by stage */
const forgotten = new Map<Code, int>();
const forgiven = new Map<int, int>();

function isAmongFirst<K>(times: Map<K, int>, key: K): boolean {
  times.set(key, (times.get(key) ?? 0) + 1);
  return times.get(key)! <= 2;
}

export let areKeptBack = false;

function noteRubbing(): void {
  const busy = processorTime();
  if (busy - rubbing.at < UNTIL_CALM) return;
  const early = plaiting.units - rubbing.units > plaiting.units / 32 ? 0 : (earlyFriction - rubbing.early) >>> 0;
  const lost = (((friction - rubbing.count) >>> 0) + early) * FOR_FRICTION;
  [rubbing.early, rubbing.units] = [earlyFriction, plaiting.units];
  [rubbing.before, rubbing.part] = [rubbing.part, lost / (busy - rubbing.at)];
  [rubbing.at, rubbing.count, rubbing.lost] = [busy, friction, rubbing.lost + lost];
}

function areInTheWay(): boolean {
  if (upheaval.isOver || isServed || isServing || !isPutOff || !isCalm()) return false;
  noteRubbing();
  const now = performance.now(), part = Math.min(rubbing.before, rubbing.part);
  if (now - startedAt > KEEPS_BACK_AT) return true;
  if (rubbing.part < MUCH_LOST || now < rubbing.again || rubbing.lost < FOR_A_UNIT * (plaiting.units + unitsWithCopies() / 8)) return (rubbing.looks = rubbing.inCopies = 0), false;
  if (rubbing.looks < LOOKS) return lookUpSoon(), false;
  if (absence.at < Infinity && (upheaval.hasTaken || absence.looks < 3)) return false;
  tell("loses " + part.toFixed(2) + " of its time, with " + rubbing.inCopies + " of " + rubbing.looks + " looks at copies");
  rubbing.again = now + (now - startedAt) / 4;
  return part >= MUCH_LOST && rubbing.inCopies < part * rubbing.looks;
}

function keepCopiesBack(): void {
  tell("keeps the copies back");
  noteAllOut();
  giveUpAllStages();
  withholdCopies();
}

export function noteAllOut(): void {
  upheaval.isOver = areKeptBack = true;
  upheaval.number = upheaval.givenUp = -1;
  forgiven.clear();
}

/** Somebody is going to mend them, or to judge them. */
export function letCopiesIn(): void {
  if (areKeptBack) fitWhatIsNew(), restoreCopies();
  areKeptBack = false;
}

/** In ms. What is under way at a take is still at old objects, so nothing is decided for good. */
const UNTIL_RENEWED = Number(getenv("DOUGH_UNTIL_RENEWED") ?? (trial > 0 ? 1 : 100));

export function noteTaken(): void {
  const now = performance.now();
  upheaval.settlesAt = now + Math.max(UNTIL_RENEWED, (now - startedAt) / 16);
  upheaval.number = -1;
  upheaval.hasOldCaches = upheaval.hasTaken = true;
  upheaval.isOver = false;
}

function settle(): void {
  forgetMixtures();
  before = new Map<int, int>(burdens);
  outlived.clear();
  callers.clear();
  called.clear();
  inside.length = outside.length = 0;
  [rubbing.at, rubbing.count, rubbing.early] = [processorTime(), friction, earlyFriction];
  rubbing.part = rubbing.before = rubbing.lost = 0;
  for (const { code } of compiled) code.oftenInARow = 0;
}

/** Objects of several kinds are about for a while. What plaits have learnt from them does not last. */
function seeToMixtures(): void {
  if (upheaval.hasOldCaches) return performance.now() < upheaval.settlesAt ? undefined : settle();
  if (areInTheWay()) keepCopiesBack();
  if (!areKeptBack && performance.now() - startedAt < OLD_FOR_A_UNIT * (plaiting.units - upheaval.units)) return;
  for (const [last, count] of outlived) if (count >= 4 && !isServed) giveUpWayTo(last);
  const now = performance.now(), lost = [...burdens.values()].reduce<int>((sum, count) => sum + count, 0);
  const number = 64 * (lostCopies.times + burdens.size + countGivenUp()) + 32 - Math.clz32(lost >> 8), isNew = number !== upheaval.number;
  if (!isNew && now < upheaval.at) return;
  const many = (MANY_LOSSES * upheaval.until) / UNTIL_CALM;
  upheaval.number = number;
  upheaval.until = isNew ? UNTIL_CALM : 8 * upheaval.until;
  upheaval.at = upheaval.until > 100 * UNTIL_CALM ? Infinity : now + upheaval.until;
  if (!isNew) forgetMixtures();
  for (const [last, count] of burdens) if (!isNew && !isServed && count - (before.get(last) ?? 0) >= many) giveUpWayTo(last);
  before = new Map<int, int>(burdens);
}

const search = { at: 0 as number, count: 0 as u32, times: 0 };

/** Plaits keep looking for fitted objects. */
function haveGone(): boolean {
  const lost = 2 * ((inVain - search.count) >>> 0) * FOR_FRICTION;
  return lost > Math.max(LITTLE_LOST * (performance.now() - search.at), FOR_A_UNIT * plaiting.units) && search.times++ === 0;
}

function forgetMixtures(): void {
  const isOld = upheaval.hasOldCaches, isTotal = isOld || upheaval.givenUp !== countGivenUp() || (areKeptBack && haveGone());
  if (areKeptBack && !isTotal) return;
  [upheaval.hasOldCaches, upheaval.givenUp] = [false, countGivenUp()];
  if (isTotal) upheaval.units = plaiting.units;
  [search.at, search.count] = [performance.now(), inVain];
  for (const stage of new Set<int>([...forsaken, ...mingled.keys()])) if (isAmongFirst(forgiven, stage)) forsaken.delete(stage), mingled.delete(stage);
  let count = 0;
  for (const { code } of compiled) {
    const notes = code.notes, isMixed = notes !== null && (isTotal || ((notes.isMixed || notes.isRefused) && isAmongFirst(forgotten, code)));
    const caches = code.lessons?.text.caches ?? code.caches;
    for (let i = 0; (isTotal || isMixed) && i < caches.length; i++) caches[i].forgetLoose(isOld);
    if (areKeptBack || isOld) code.lessons?.unlearn();
    if (!isMixed) continue;
    discard(code);
    code.notes = null;
    count++;
  }
  if (count > 0) tell("forgets what " + count + " functions have met");
}

const lookedForLost = { among: 0, after: 0 };

/** However seldom they are called */
function takeOffWhatIsLost(): void {
  if (lostCopies.times === 0 || observing.isOn || isListenedTo()) return;
  const from = lostCopies.times === lookedForLost.after ? Math.min(lookedForLost.among, compiled.length) : 0;
  [lookedForLost.among, lookedForLost.after] = [compiled.length, lostCopies.times];
  for (let i = from; i < compiled.length; i++) {
    const code = compiled[i].code;
    if (isLost(code, true) || isLost(code, false)) takenOff.add(code);
    if (code.cuts.length === 0 && isLost(code, true)) code.reentry = countedCall;
    if (code.entry === code.entryInUse && isLost(code, false)) putAside(code);
  }
}

export function seeToCopies(): void {
  seeToLeavers();
  takeOffWhatIsLost();
  bringBack();
  if (generations.current !== 0 && !observing.isOn) seeToMixtures();
  if (!observing.isOn && planBirthsAgain()) tell("fits no more");
}

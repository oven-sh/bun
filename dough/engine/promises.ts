"use dough";
import { countOfLines, Embedded, embeddedText, lineOf } from "./index.ts";

class Promises implements Value {
  private bits: u32 = 0;

  /** What compiled code can no longer count on. The lower bits count the changes. */
  get broken(): u32 {
    "use inline";
    return this.bits;
  }

  /** Copies look at `spoiled`, which has to go along. */
  note(bits: u32): void {
    this.bits = (((this.bits | bits) & ~NUMBER) | ((this.bits + 1) & NUMBER)) >>> 0;
  }
}
export const promises = new Promises();

/** Arrays are iterated as usual. */
export const ITERATION = 1 << 26;
/** `instanceof` goes by the prototype, unless the shape of the function says otherwise. */
export const INSTANCES = 1 << 27;
export const INDEXED_PROTOS = 1 << 28;
/** Some function has another `call` or `apply` than all others. */
export const FUNCTIONS = 1 << 29;
/** All `Originals` are intact. */
export const ORIGINALS = 1 << 30;
/** The bytes of a typed array stay where they are. */
export const MOVED = 0x80000000;
/** No eval has added a variable to a function. It has to share its bit. */
export const ADDED = 0x80000000;

/** The numbers below it are for the bits. The compiler gives out the others. */
export const FIRST_PROMISE = 8;
const NUMBER = ITERATION - 1;

export const MOST_COPIES = 1 << 17;
/** By copy: how many of the promises that it counts on do not hold. From the end, by promise: whether it does not. */
export const spoiled = new Uint16Array(MOST_COPIES);

const ASIDE = 0x8000;
let copies: u32 = 0;

/** The numbers of copies are below it. */
export function countCopiesTo(count: u32): void {
  copies = Math.max(copies, Math.min(count, MOST_COPIES >> 1));
}

/** They step aside as if they could not count on anything, or they come back. */
export function setCopiesAside(areAside: boolean): void {
  for (let i = 0; i < copies; i++) spoiled[i] = areAside ? spoiled[i] | ASIDE : spoiled[i] & ~ASIDE;
}

export const enum Broken {
  No,
  ForNow,
  ForGood,
}

let states = new Uint8Array(0);
/** How many lines there are with the copies that count on a promise. The first line has the number of the first copy. */
let reliers = -1;

/** Of the copies that were added to those. */
const later = new Map<u32, Gc<u32[]>>();

export function noteReliance(copy: u32, promise: u32): void {
  if (!later.has(promise)) later.set(promise, []);
  later.get(promise)!.push(copy);
  if (promise < states.length && states[promise] !== Broken.No) spoiled[copy & (MOST_COPIES - 1)]++;
}

/** In the order in which it happened. */
export const brokenForGood: u32[] = [];

/** They leave as soon as they are entered, and that is not going to change. */
export const lostCopies = { times: 0 };
const LOST = 0x4000;

export function loseAllCopies(): void {
  spoiled.fill(LOST | (LOST >> 1));
}

/** The same for as long as a promise may hold again */
const AWAY = 0x1000;
const inDoubt = new Set<u32>();
const followers: int[] = [];

export function loseCopy(copy: int): void {
  if (copy < 0 || isLostCopy(copy)) return;
  if (inDoubt.size > 0) followers.push(copy);
  spoiled[copy & (MOST_COPIES - 1)] |= inDoubt.size > 0 ? AWAY : LOST;
  lostCopies.times++;
  promises.note(0);
}

export function isLostCopy(copy: int): boolean {
  return copy >= 0 && (spoiled[copy & (MOST_COPIES - 1)] & (LOST | AWAY)) !== 0;
}

function tell(promise: u32, by: i32): void {
  if (reliers < 0) reliers = countOfLines(Embedded.Reliers);
  spoiled[(MOST_COPIES - 1 - promise) & (MOST_COPIES - 1)] += by;
  const line = promise < reliers ? lineOf(Embedded.Reliers, promise) : "";
  if (line !== "") for (const copy of line.split(",")) spoiled[Number(copy) & (MOST_COPIES - 1)] += by;
  later.get(promise)?.forEach(copy => void (spoiled[copy & (MOST_COPIES - 1)] += by));
  promises.note(0);
}

/** Whether that is news. */
export function setPromise(promise: u32, state: Broken): boolean {
  if (promise >= states.length) {
    const more = new Uint8Array(promise * 2 + 64);
    more.set(states);
    states = more;
  }
  const before = states[promise];
  if (promise === 0 || before === state || before === Broken.ForGood) return false;
  states[promise] = state;
  if (state === Broken.ForGood) brokenForGood.push(promise);
  if (before === Broken.No || state === Broken.No) tell(promise, state === Broken.No ? -1 : 1);
  const line = state === Broken.ForGood && promise < reliers ? lineOf(Embedded.Reliers, promise) : "";
  if (line !== "") for (const copy of line.split(",")) spoiled[Number(copy) & (MOST_COPIES - 1)] |= LOST;
  if (line !== "") lostCopies.times++;
  return true;
}

function reliersOn(promise: u32): int[] {
  const line = promise < reliers ? lineOf(Embedded.Reliers, promise) : "";
  return line === "" ? [] : line.split(",").map<int>(copy => Number(copy) & (MOST_COPIES - 1));
}

/** Whether that is news. */
export function suspendPromise(promise: u32): boolean {
  if (!setPromise(promise, Broken.ForNow)) return false;
  inDoubt.add(promise);
  for (const copy of reliersOn(promise)) spoiled[copy] |= AWAY;
  lostCopies.times++;
  return true;
}

/** All but these hold again. */
export function resumePromises(but: Set<u32>, isLast: boolean): void {
  const all = [...inDoubt];
  if (!isLast && all.every(promise => but.has(promise))) return;
  for (const promise of all) for (const copy of reliersOn(promise)) spoiled[copy] &= ~AWAY;
  inDoubt.clear();
  for (const promise of all) {
    setPromise(promise, isLast && but.has(promise) ? Broken.ForGood : Broken.No);
    if (but.has(promise)) suspendPromise(promise);
  }
  const areLost = all.some(isBrokenForGood);
  for (const copy of inDoubt.size === 0 ? followers.splice(0) : []) spoiled[copy & (MOST_COPIES - 1)] = (spoiled[copy & (MOST_COPIES - 1)] & ~AWAY) | (areLost ? LOST : 0);
  lostCopies.times++;
}

/** A number, some bits, or both. */
export function breakPromise(what: u32): boolean {
  "use noinline";
  const bits = (what & ~NUMBER & ~promises.broken) >>> 0;
  promises.note(bits);
  for (let i = 1; i < FIRST_PROMISE - 1; i++) if (((bits >>> (25 + i)) & 1) !== 0) setPromise(i, Broken.ForGood);
  return setPromise(what & NUMBER, Broken.ForGood) || bits !== 0;
}

export function isBroken(what: u32): boolean {
  return (what & ~NUMBER & promises.broken) !== 0 || ((what & NUMBER) < states.length && states[what & NUMBER] !== Broken.No);
}

export function isBrokenForGood(promise: u32): boolean {
  return promise < states.length && states[promise] === Broken.ForGood;
}

export function isFixed(what: u32): boolean {
  return (what & NUMBER) === 0;
}

/** There is a new addition. The copies so far leave as soon as they would rely on anything. */
export function renumberPromises(): void {
  spoiled.fill(0, reliers <= 0 && copies === 0 && later.size === 0 ? MOST_COPIES - states.length : 0);
  reliers = countOfLines(Embedded.Reliers);
  const firstCopy = reliers === 0 ? 0 : Number(lineOf(Embedded.Reliers, 0)) | 0;
  spoiled.fill(1, 0, firstCopy);
  later.clear();
  brokenForGood.length = 0;
  lostCopies.times = followers.length = 0;
  inDoubt.clear();
  states = new Uint8Array(0);
  awaitNeeds(embeddedText(Embedded.Unmet) ?? "", firstCopy);
  for (let i = 1; i < FIRST_PROMISE - 1; i++) if (((promises.broken >>> (25 + i)) & 1) !== 0) setPromise(i, Broken.ForGood);
  tell(FIRST_PROMISE - 1, 0);
}

/** The first of the promises that needs have been met, and how many there are. Then for each copy on how many of these it counts. */
function awaitNeeds(text: string, firstCopy: int): void {
  if (text === "") return;
  const end = text.indexOf("\n");
  const [first, count] = text.slice(0, end).split(",").map<int>(n => Number(n) | 0);
  states = new Uint8Array(first + 2 * count + 64);
  for (let promise = first; promise < first + 2 * count; promise += 2) {
    states[promise] = Broken.ForNow;
    spoiled[MOST_COPIES - 1 - promise] = 1;
  }
  for (let i = end + 1; i < text.length; i++) spoiled[firstCopy + i - end - 1] = text.charCodeAt(i) - 48;
}

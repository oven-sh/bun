"use dough";
import { notePreferred, takeBack } from "./index.ts";
import { weak } from "dough";
import { Fields, Code, compiledAs, expectMore, keepEntries, isReady, nativeEntry, Needs, noteReliance, setEntry, touch } from "./index.ts";
import { Args, Closure, countedCall, interpret, JSObject, lookAtNext, Resumable, vm } from "./index.ts";
import { arrangeBirths, breakPromise, countCopiesTo, inPieces, MOST_COPIES, interpretOnly, isBroken, isBrokenForGood, learnFickle, Broken, setPromise } from "./index.ts";
import type { Entry, JS } from "./index.ts";

/** From now on, the copies that call a function by way of its slot get the one that has come. */
function fillSlot(i: i32): void {
  "use replaceable";
}

export let isServed = false;

export function expectDeliveries(): void {
  isServed = true;
  keepEntries();
}

export function keepSample(fn: Closure): void {
  (fn.code.more().sample ??= weak<Closure>(1))[0] = fn;
}

export function numberToBe(code: Code): u32 {
  return isServed ? code.serial : 0;
}

let latest = 0;
export const CALLS_EACH = 1 << 20;
export const MOST_DELIVERIES = 2047;
const callsAsText = new Map<int, string>();
const callsRead = new Map<int, Gc<number[]>>();

/** Those of the delivery that has this one. */
export function callsDelivered(call: u32): Gc<number[]> {
  const delivery = call >>> 20;
  if (!callsRead.has(delivery)) callsRead.set(delivery, callsAsText.get(delivery)!.split(",").map(n => Number(n)));
  return callsRead.get(delivery)!;
}

/** The last stage that each delivery has had, and when it came. */
const lastStages: int[] = [];
const times: number[] = [];
export const A_WHILE = 300;

export function isLongAgo(stage: int): boolean {
  const i = lastStages.findIndex(last => stage <= last);
  return i >= 0 && performance.now() - times[i] > A_WHILE;
}

/** The last of the deliveries that have come with new classes. */
let fittingUntil = 0;
/** The depth of the call that has been passed on last. It is not passed on twice. */
let fallenAt = -1;
let falls: u32 = 0;

/** Now and then the interpreter has a look. */
export function mayFallBack(): boolean {
  return fallenAt !== vm.depth && ((falls = (falls + 1) >>> 0) & 255) !== 0;
}

export function fallBack(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined): JS {
  const before = fallenAt;
  fallenAt = vm.depth;
  try {
    return fn.code.former!(fn, self, args, newTarget, null);
  } finally {
    fallenAt = before;
  }
}

export class Arrival {
  private readonly entries: (Entry | null)[];
  private readonly cuts: u32[];
  private readonly pieces: (Entry | null)[];

  private isInUse = false;

  /** `places`: where its copies are found, to call it, to enter a loop, to go on after a stop, to fill its slot, and the first piece. Then where the pieces start. */
  constructor(
    readonly needsAreMet: u32,
    places: int[],
  ) {
    this.entries = places.slice(0, 3).map(i => nativeEntry(i));
    this.cuts = places.slice(5).map<u32>(n => n >>> 0);
    this.pieces = places.slice(5).map((_, k) => nativeEntry(places[4] + k));
  }

  useAgain(code: Code): void {
    this.isInUse &&= code.isNative;
    this.use(code);
  }

  use(code: Code): void {
    if (this.isInUse || isBroken(this.needsAreMet)) return;
    this.isInUse = true;
    code.reveal();
    lookAtNext(code);
    const entry = this.entries[0];
    if (entry !== null) {
      if (latest <= fittingUntil && !code.at.labels.has(0)) code.former = code.entryInUse;
      setEntry(code, (code.entryInUse = entry));
      code.isNative = true;
      code.beginsAnew = false;
      code.observed?.leave();
    }
    notePreferred(code);
    code.reentry = this.entries[1] ?? code.reentry;
    code.resumed = this.entries[2] ?? code.resumed;
    code.patience = code.wait = code.refusedAt = 0;
    if (this.pieces.length === 0) return;
    code.more().cuts = this.cuts.slice();
    code.more().pieces = this.pieces.slice();
    code.reentry = inPieces;
  }
}

export let unready: Code[] = [];

function canBeMadeReady(code: Code): boolean {
  const fn = code.sample?.[0];
  if (fn != null) return isReady(fn);
  setEntry(code, withNewSample);
  return code.needs === null;
}

function withNewSample(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  keepSample(fn);
  setEntry(fn.code, fn.code.entryInUse ?? (fn.code.general === interpret ? interpret : countedCall));
  isReady(fn);
  return fn.code.entry(fn, self, args, newTarget, co);
}

/** The numbers of those that are not. */
function makeReady(all: Code[]): Set<int> {
  unready = all.filter(code => !canBeMadeReady(code));
  for (const code of unready) {
    code.id = 0;
    if (code.observed?.isSeen !== true) continue;
    code.observed.told = "";
    if (!code.observed.isTouched) touch(code);
  }
  return new Set<int>(unready.map(code => code.serial));
}

export function askAgain(): void {
  unready = unready.slice().filter(code => !canBeMadeReady(code));
}

function numbers(text: string): int[] {
  return text.split(",").map<int>(n => Number(n) | 0);
}

function some(lines: string[], letter: string): string[] {
  return lines.filter(line => line.startsWith(letter)).map(line => line.slice(1));
}

/** By function: what has come for it before it was compiled. */
const waiting = new Map<int, Gc<((code: Code) => void)[]>>();
let isAtOnce = true;

function withCode(serial: int, use: (code: Code) => void): void {
  const c = compiledAs(serial);
  if (c !== undefined) return takeBack(c.code), use(c.code);
  if (!waiting.has(serial)) waiting.set(serial, []);
  waiting.get(serial)!.push(use);
}

export function catchUp(code: Code): void {
  const all = waiting.get(code.serial);
  if (all === undefined) return;
  waiting.delete(code.serial);
  isAtOnce = false;
  for (const use of all) use(code);
  isAtOnce = true;
}

function replaceNeeds(code: Code, line: string): void {
  if (code.needs !== null && code.needsAreMet !== 0) for (const promise of [code.needsAreMet, code.needsAreMet + 1]) breakPromise(promise >>> 0);
  const general = code.general, earlier = code.needs;
  if (code.needs !== null && !code.isPlannedAnew) interpretOnly(code);
  code.general = general;
  code.isPlannedAnew = true;
  code.needsAreMet = numbers(line.slice(0, line.indexOf(" ")))[1] >>> 0;
  const needs = (code.needs = new Needs(code.serial, code.needsAreMet, new Fields(line.slice(line.indexOf(" ") + 1))));
  if (earlier !== null) needs.succeed(earlier);
  const fn = code.sample?.[0];
  if (fn != null) needs.introduce(fn);
}

/** What the copies count on that have been ordered. After the fickle names, each line starts with a letter. */
export function acceptPlan(plan: string): void {
  const [fickle, ...lines] = plan.split("\n");
  const planned: Gc<Set<Code>> = new Set<Code>(unready);
  for (const line of some(lines, "f")) {
    const [serial, promise] = numbers(line.slice(0, line.indexOf(" ")));
    setPromise(promise >>> 0, Broken.ForNow);
    withCode(serial, code => {
      replaceNeeds(code, line);
      if (isAtOnce) planned.add(code);
      else if (!canBeMadeReady(code)) unready.push(code);
    });
  }
  for (const [stage, deliveries] of some(lines, "s").map<Gc<int[]>>(numbers)) {
    lastStages.push(stage);
    times.push(performance.now());
    fittingUntil = latest + deliveries;
  }
  learnFickle(fickle);
  expectMore(some(lines, "y"), () => makeReady([...planned]));
  for (const [serial, ...births] of some(lines, "b").map<Gc<int[]>>(numbers)) withCode(serial, code => arrangeBirths(code, births));
}

/** By function: the number of a delivery. What has been ordered later has a higher one, but it may come first. */
const newest = new Map<int, int>();

/** An addition has been loaded, which comes on top of the others. The first line has its number and its calls. */
export function acceptCopies(list: string): void {
  "use standstill";
  const [calls, ...lines] = list.split("\n");
  const number = parseInt(calls) | 0;
  latest++;
  callsAsText.set(number, calls.slice(calls.indexOf(" ") + 1));
  for (const [copy, ...promises] of some(lines, "r").map<Gc<int[]>>(numbers)) {
    if (copy < MOST_COPIES - 1) countCopiesTo((copy + 1) >>> 0);
    for (const promise of promises) noteReliance(copy >>> 0, promise >>> 0);
  }
  for (const [serial, promise, ...places] of some(lines, "c").map<Gc<int[]>>(numbers)) {
    if (number < (newest.get(serial) ?? 0)) continue;
    newest.set(serial, number);
    if (!isBrokenForGood(promise >>> 0)) fillSlot(places[3] | 0);
    const arrival = new Arrival(promise >>> 0, places);
    withCode(serial, code => {
      code.arrival = arrival;
      if (code.observed !== null) code.observed.recent = code.observed.tolls = 0;
      arrival.use(code);
    });
  }
}

"use dough";
// Cuts short what runs for too long or has been interrupted. No script can catch that.
import { askAfter, sys } from "dough";
import { isMainThread } from "node:worker_threads";
import { askAsBefore } from "./index.ts";
import type { Closure, JS } from "./index.ts";

export abstract class Watch {
  hasFired = false;
  around: Watch | null = null;
  abstract isUp(): boolean;
}

/** Loops only look up if it was expected when they were compiled. */
export const ending = { watch: null as Watch | null, isOn: false, isExpected: false };

/** What another thread would see to while a script keeps this one busy */
export const lookout = { todo: null as (() => void) | null };

/** `askAfter` has no effect on a worker before. */
export function letBeAsked(): void {
  if (!isMainThread) sys.maskSignals(1, new BigUint64Array([1n << 53n]), 0, 8);
}

export function stopAsking(): void {
  if (ending.watch === null) askAfter(lookout.todo === null ? 0 : 20);
}

function hasAnyFired(): boolean {
  for (let w = ending.watch; w !== null; w = w.around) if (w.hasFired) return true;
  return false;
}

/** While it is on, the thread stays asked, so that every call and every loop gets here. */
export function lookAtWatches(): void {
  for (let w = ending.watch; w !== null; w = w.around) w.hasFired ||= w.isUp();
  ending.isOn = hasAnyFired();
  if (ending.isOn) throw null;
  askAfter(1);
}

export function beginWatch(w: Watch): void {
  w.around = ending.watch;
  ending.watch = w;
  if (!ending.isOn) askAfter(1);
}

/** Scripts can run until `goOnEnding`. */
export function endWatch(w: Watch): void {
  ending.watch = w.around;
  ending.isOn = false;
  if (w.around === null) askAsBefore();
  else askAfter(1);
}

export function goOnEnding(): void {
  ending.isOn = hasAnyFired();
}

class Farewell extends Watch {
  isUp(): boolean {
    return true;
  }
}

export const farewell = { isSaid: false };

/** All that runs in this thread is cut short. */
export function sayFarewell(): void {
  if (farewell.isSaid) return;
  const last = new Farewell();
  let outermost = ending.watch;
  while (outermost !== null && outermost.around !== null) outermost = outermost.around;
  if (outermost === null) ending.watch = last;
  else outermost.around = last;
  farewell.isSaid = last.hasFired = ending.isOn = true;
  askAfter(1);
}

/** Where the last exception was thrown, for as long as somebody wants to know */
export const lastThrow = { wanted: 0, value: undefined as JS, from: null as Closure | null, pc: 0 as u32 };

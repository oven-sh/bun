import * as P from "./primitives.ts";
import type { At } from "./primitives.ts";

// What each thread that marks has for itself. A thread that helps gets a copy of the other variables of the policy, and so shares its tables.

type Index = Int<0, 536870911>;

/** The first 32 have been asked for from memory, and the next 64 have been put off. */
export const work = P.$reserve<At>(1 << 29);
export let bottom: Index = 96;
export let top: Index = 96;
export let done: u32 = 0;
export let asked: Int<0, 31> = 0;
export let putOff: Int<0, 64> = 0;
export let isAide = false;

/** While a thread looks after what it has kept to itself: its number */
export let me: u16 = 0;

/** The cells that it has handed to others */
export let told: u32 = 0;
let reported: u32 = 0;

export function actFor(who: u16): void {
  me = who;
}

export function noteTold(): void {
  told = (told + 1) >>> 0;
}

export function takeTold(): u32 {
  const more = (told - reported) >>> 0;
  reported = told;
  return more;
}

export function becomeAide(): void {
  isAide = true;
}

export function push(at: At): void {
  work[top] = at;
  top = (top + 1) & 0x1fffffff;
}

export function pause(newTop: Index, newDone: u32, newAsked: Int<0, 31>, newPutOff: Int<0, 64>): void {
  top = newTop;
  done = newDone;
  asked = newAsked;
  putOff = newPutOff;
}

export function pending(): int {
  return top - bottom;
}

export function pop(): At {
  top = (top - 1) & 0x1fffffff;
  return work[top];
}

export function popOldest(): At {
  const at = work[bottom];
  bottom = (bottom + 1) & 0x1fffffff;
  return at;
}

export function takeBackAsked(): void {
  for (; asked > 0; done = (done + 1) >>> 0, asked--) push(work[done & 31]);
}

export function clearWork(): void {
  bottom = top = 96;
  done = 0;
}

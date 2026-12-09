"use dough";
// Translated parsers take several times the stack of what rustc makes.
import { allowStack, inOneGo, roomOnStack } from "dough";

export const OF_POOL = 48 << 20;
const FOR_LONG_TEXT = 24 << 20;
let least: PerThread<u32> = 8 << 20, builds: PerThread<i32> = 0, texts: PerThread<i32> = 0;
/** 0 if there is none */
let most: PerThread<u32> = 0;

const allowed = (): u32 => most || Math.max(least, builds > 0 ? OF_POOL : texts > 0 ? FOR_LONG_TEXT : 0);
const settle = (): void => allowStack(allowed());

/** Gives what `widenTo` wants. */
export function leaveRoom(bytes: u32): u32 {
  const before = most;
  settle();
  most = (allowed() - roomOnStack() + bytes) >>> 0;
  settle();
  return before;
}

export function widenTo(before: u32): void {
  most = before;
  settle();
}

export function deepenStack(bytes: u32): void {
  least = bytes;
  settle();
}

export function countBuilds(more: i32): i32 {
  builds = (builds + more) | 0;
  settle();
  return builds;
}

export function deeply<R>(run: () => R): R {
  const before = most;
  texts = (texts + 1) | 0;
  widenTo(0);
  try {
    return run();
  } finally {
    texts = (texts - 1) | 0;
    widenTo(before);
  }
}

/** For what is made of a long text */
export const withRoom = <R>(bytes: u32, run: () => R): R => deeply<R>(() => inOneGo<R>(bytes, run));

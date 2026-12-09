"use dough";
import { as16, check, equalBits, floatBits, int, isInside, load, requires, shr, splat32, store, sub, topBits } from "dough";
import { all, lowest } from "../lanes.ts";
import type { D } from "../lanes.ts";
import type { Position, Stages } from "./layout.ts";

export function pair(d: D, low: u16, high: u16): u16x16 {
  "use inline";
  return as16(splat32(d, (low | (high << 16)) >>> 0));
}

/** Of positive numbers with no more than 24 significant bits */
export function logs(d: D, of: u32x8): u32x8 {
  "use inline";
  return sub(shr(floatBits(of), 23), all(d, 127));
}

export function signs(of: u8x32): u32 {
  "use inline";
  return int(topBits(of) & 0xffffffffn);
}

export function same(a: u8x32, b: u8x32): u32 {
  "use inline";
  return int(equalBits(a, b) & 0xffffffffn);
}

export function less(a: int, b: int): Position {
  "use inline";
  return Math.max(a - b, 0);
}

export function clearEight(d: D, w: Uint8Array, at: int): void {
  "use inline";
  requires(at >= 0 && at + 32 <= w.length);
  store(w, at, all(d, 0));
}

/** Where a match ends that got to `at`. Positions are those in `bytes`. */
export function extendIn(d: D, bytes: Uint8Array, from: Position, offset: u32, limit: Position): Position {
  "use inline";
  let at = from;
  check(limit <= bytes.length);
  for (; at + 32 <= limit; at += 32) {
    check(isInside(at - offset, bytes.length - 31));
    const differ = ~same(load(d, bytes, at), load(d, bytes, at - offset)) >>> 0;
    if (differ !== 0) return at + lowest(differ);
  }
  while (at < limit && bytes[at] === bytes[at - offset]) at++;
  return at;
}

export function extend(d: D, c: Stages, at: u16, offset: u32, limit: u16): u16 {
  "use inline";
  const base = c.base;
  return (extendIn(d, c.bytes, base + at, offset, base + limit) - base) & 0xffff;
}

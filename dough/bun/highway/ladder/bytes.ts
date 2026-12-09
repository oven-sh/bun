"use dough";
// How far bytes are the same
import { check, ctz64, equalBits, floatBits, int, isInside, load, load64, shr, sub } from "dough";
import { all, lowest } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { BIAS } from "./layout.ts";
import type { Job, Position } from "./layout.ts";

/** Of numbers with no more than 24 significant bits. Negative for 0 */
export function logs(d: D, of: u32x8): u32x8 {
  "use inline";
  return sub(shr(floatBits(of), 23), all(d, BIAS));
}

export function differences(d: D, a: Uint8Array, at: int, b: Uint8Array, from: int): u32 {
  "use inline";
  check(isInside(at, a.length - 31) && isInside(from, b.length - 31));
  return int((equalBits(load(d, a, at), load(d, b, from)) ^ 0xffffffffn) & 0xffffffffn);
}

export function commonLen(d: D, a: Uint8Array, at: int, b: Uint8Array, from: int, most: int): Position {
  "use inline";
  let len = 0;
  for (; len + 32 <= most; len += 32) {
    const differ = differences(d, a, at + len, b, from + len);
    if (differ !== 0) return len + lowest(differ);
  }
  for (; len + 8 <= most; len += 8) {
    const differ = load64(a, at + len) ^ load64(b, from + len);
    if (differ !== 0n) return len + (ctz64(differ) >> 3);
  }
  while (len < most && a[at + len] === b[from + len]) len++;
  return len;
}

export function olderMatchLen(d: D, r: Job, at: Position, distance: Position, most: Position): Position {
  "use noinline";
  const { prefix, older } = r,
    left = distance - at;
  const len = commonLen(d, prefix, at, older, older.length - left, Math.min(most, left));
  return len < left ? len : len + commonLen(d, prefix, distance, prefix, 0, most - len);
}

export function matchLen(d: D, r: Job, at: Position, distance: Position, most: Position): Position {
  "use inline";
  const prefix = r.prefix;
  const room = Math.min(most, prefix.length - at);
  return distance > at ? olderMatchLen(d, r, at, distance, room) : commonLen(d, prefix, at, prefix, at - distance, room);
}

/** Within one run */
export function matchLenBefore(d: D, r: Job, at: Position, distance: Position, most: Position): Position {
  const isOlder = distance > at,
    a = r.prefix;
  const b = isOlder ? r.older : a;
  const from = at - distance + (isOlder ? b.length : 0);
  const room = Math.min(at, from);
  let len = 0;
  for (; len < most && len + 32 <= room; len += 32) {
    const differ = differences(d, a, at - len - 32, b, from - len - 32);
    if (differ !== 0) return Math.min(most, len + Math.clz32(differ));
  }
  const left = Math.min(most, room);
  while (len < left && a[at - len - 1] === b[from - len - 1]) len++;
  return Math.min(left, len);
}

"use dough";
// Positions that the content picks swap places with what a hash table has for them.
import { add, and, andNot, as16, as32, check, clz64, gtSigned, int, isInside, join, load, load16, load32, load64, minSigned8 } from "dough";
import {
  mul,
  mulAdd16,
  mulAdd8,
  prefetch,
  requires,
  shr,
  splat16,
  splat8,
  store,
  store32,
  sub,
  subSaturatedSigned,
  u64,
  u8x16,
} from "dough";
import { widenHighSigned16, widenLowSigned16, wrapU64 } from "dough";
import { all, ALL, bitsOfMask, iota, onesOfEight, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { pair } from "./common.ts";
import { CHUNK, DISTANCES, ENTRY, MULTIPLIER, NEAR, ORIGIN, POSITIONS, put, RANKS, setBits, WORK } from "./layout.ts";
import type { Count, Entry, Far, Stages } from "./layout.ts";

/** Up to 71 entries past the end */
export function rank(d: D, c: Stages): void {
  "use noinline";
  const { w, near } = c,
    end = c.end + 7;
  check(w.length >= WORK && near.length >= NEAR);
  for (let at = 0; at < end; at += 32) store(w, RANKS + at, sub(load(d, near, ORIGIN + at), load(d, near, ORIGIN + at + 1)));
  store(w, RANKS + end, splat8(d, 0));
  store(w, RANKS + end + 32, splat8(d, 0));
}

function pickIn<R extends Exact<Int<1, 3>>>(d: D, c: Stages, w: Uint8Array, near: Uint8Array, later: Int<-1, 2>, radius: R): Count {
  "use noinline";
  requires(w.length >= WORK);
  const first = Math.max(c.start, radius - later),
    ranks = RANKS + later - radius,
    end = c.end,
    // A page that has never been used is looked for each time.
    ahead = c.limit - end >= CHUNK ? CHUNK : 0;
  const numbers = join(
    d,
    u8x16(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16),
    u8x16(17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32),
  );
  const a = u8x16(1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0),
    b = u8x16(0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0),
    e = u8x16(0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0),
    eighth = u8x16(1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0);
  let ties = radius === 2 ? join(d, a, b) : join(d, eighth, eighth),
    nextTies = join(d, e, a),
    lastTies = join(d, b, e);
  let before = all(d, first - 1),
    waiting = all(d, 0),
    pending = all(d, 0),
    waitingNumbers = all(d, 0),
    kept = all(d, 0);
  let keptCount: Int<0, 15> = 0,
    to: Entry = 0;
  const append = (some: u32x8): void => {
    "use inline";
    // In later steps, or the CPU would fill up with instructions that wait.
    put(d, w, POSITIONS + to, kept, pending);
    to = (to + 4 * keptCount) & ENTRY;
    const mask = bitsOfMask(waitingNumbers);
    pending = waiting;
    kept = setBits(d, w, mask);
    keptCount = onesOfEight(mask);
    waiting = sub(before, some);
    waitingNumbers = some;
  };
  for (let at = first; at < end; at += 32) {
    let left = load(d, w, ranks + at),
      right = load(d, w, ranks + at + radius + 1);
    const middle = load(d, w, ranks + at + radius);
    if (radius > 1) {
      left = minSigned8(left, load(d, w, ranks + at + 1));
      right = minSigned8(right, load(d, w, ranks + at + radius + 2));
    }
    if (radius > 2) {
      left = minSigned8(left, load(d, w, ranks + at + 2));
      right = minSigned8(right, load(d, w, ranks + at + radius + 3));
    }
    // Where all are the same, some win. They come first in their lane, so no two winners share one.
    const wins = andNot(gtSigned(left, subSaturatedSigned(middle, ties)), gtSigned(middle, right));
    if (radius === 2) [ties, nextTies, lastTies] = [nextTies, lastTies, ties];
    const pairs = mulAdd8(numbers, wins);
    if (radius === 3) append(mulAdd16(pairs, splat16(d, 1)));
    else {
      append(widenLowSigned16(pairs));
      append(widenHighSigned16(pairs));
    }
    before = add(before, all(d, 32));
    prefetch(d, near, ahead + at);
  }
  append(all(d, 0));
  append(all(d, 0));
  while (to >= 4 && load32(w, POSITIONS + to - 4) >= end) to -= 4;
  return to >> 2;
}

/** Lists the positions for which the rank that is `later` is the lowest around. How many there are */
export function pick(d: D, c: Stages, radius: Int<1, 3>, later: Int<-1, 2>): Count {
  const { w, near } = c;
  check(w.length >= WORK);
  return radius === 1 ? pickIn(d, c, w, near, later, 1) : radius === 2 ? pickIn(d, c, w, near, later, 2) : pickIn(d, c, w, near, later, 3);
}

/** One in every `step`. At random, or a copy could be tried wherever the original was not. */
export function pickAny(d: D, c: Stages, step: Int<1, 128>): Count {
  "use noinline";
  const w = c.w,
    count = Math.trunc((c.end - c.start) / step) & 8191;
  check(w.length >= WORK);
  let firsts = add(all(d, c.start), as32(mul(as16(iota(d, 0)), splat16(d, step))));
  let random = mul(add(as16(iota(d, 0)), splat16(d, c.base & 0xffff)), splat16(d, 0x9e37));
  for (let i = 0; i < count; i += 8) {
    store(w, POSITIONS + 4 * i, add(firsts, as32(shr(mul(shr(random, 8), pair(d, step, 0)), 8))));
    firsts = add(firsts, all(d, 8 * step));
    random = add(mul(random, splat16(d, 0x6255)), splat16(d, 0x3619));
  }
  return count;
}

export function shiftFor(table: Lasting<u32[]>): Int<32, 63> {
  return (clz64(u64(table.length)) + 1) | 32;
}

/** Lists the distances, which are negative unless the hashes differ. `log` is that of the length of the table, or 0 for any. */
function exchange<L extends Exact<4 | 5 | 8>, G extends Exact<Int<0, 18>>>(
  d: D,
  c: Stages,
  table: Lasting<u32[]>,
  factor: u64,
  count: Count,
  len: L,
  log: G,
): void {
  "use noinline";
  const { w, near } = c,
    index = all(d, c.index),
    shift = u64((shiftFor(table) & 63) | 32);
  check(w.length >= WORK && near.length >= NEAR && table.length >= 1 << log);
  const prepare = (at: Far): u64 => {
    "use inline";
    const position = load16(w, POSITIONS + at);
    const word = len === 4 ? u64(load32(near, ORIGIN + position)) : load64(near, ORIGIN + position) & (len === 5 ? 0xffffffffffn : ALL);
    return wrapU64(word * factor);
  };
  const swap = (at: Far, hash: u64): void => {
    "use inline";
    const slot = log === 0 ? int((hash >> shift) & 0xffffffffn) : int(hash >> u64(64 - log)),
      entry = (int(hash & 0xff000000n) + load32(w, DISTANCES + at)) >>> 0;
    if (log === 0) check(isInside(slot, table.length));
    store32(w, DISTANCES + at, (table[slot] - entry) >>> 0);
    table[slot] = entry;
  };
  const end = 4 * count;
  for (let i = 0; i < end; i += 32) store(w, DISTANCES + i, add(words(d, w, POSITIONS + i), index));
  let at: Entry = 0;
  if (count >= 6) {
    // As many hashes as there are registers for go ahead, or the CPU would fill up with instructions that wait.
    let a = prepare(0),
      b = prepare(4),
      e = prepare(8),
      f = prepare(12),
      g = prepare(16),
      h = prepare(20);
    for (; at + 48 <= end; at += 24) {
      swap(at, a);
      swap(at + 4, b);
      a = prepare(at + 24);
      b = prepare(at + 28);
      swap(at + 8, e);
      swap(at + 12, f);
      e = prepare(at + 32);
      f = prepare(at + 36);
      swap(at + 16, g);
      swap(at + 20, h);
      g = prepare(at + 40);
      h = prepare(at + 44);
    }
    swap(at, a);
    swap(at + 4, b);
    swap(at + 8, e);
    swap(at + 12, f);
    swap(at + 16, g);
    swap(at + 20, h);
    at = (at + 24) & ENTRY;
  }
  for (; at < end; at += 4) swap(at, prepare(at));
}

/** From 6 bytes on, it shifts out what follows. */
export function factorFor(len: Int<4, 8>): u64 {
  return wrapU64(MULTIPLIER << u64(len < 6 ? 0 : 64 - 8 * len));
}

function exchangeIn<L extends Exact<4 | 5 | 8>>(d: D, c: Stages, table: Lasting<u32[]>, factor: u64, count: Count, len: L): void {
  if (table.length === 1 << 9) exchange(d, c, table, factor, count, len, 9);
  else if (table.length === 1 << 10) exchange(d, c, table, factor, count, len, 10);
  else if (table.length === 1 << 11) exchange(d, c, table, factor, count, len, 11);
  else if (table.length === 1 << 12) exchange(d, c, table, factor, count, len, 12);
  else if (table.length === 1 << 13) exchange(d, c, table, factor, count, len, 13);
  else if (table.length === 1 << 14) exchange(d, c, table, factor, count, len, 14);
  else if (table.length === 1 << 15) exchange(d, c, table, factor, count, len, 15);
  else if (table.length === 1 << 16) exchange(d, c, table, factor, count, len, 16);
  else if (table.length === 1 << 17) exchange(d, c, table, factor, count, len, 17);
  else if (table.length === 1 << 18) exchange(d, c, table, factor, count, len, 18);
  else exchange(d, c, table, factor, count, len, 0);
}

export function exchangeLong(d: D, c: Stages, count: Count): void {
  exchangeIn(d, c, c.long, MULTIPLIER, count, 8);
}

export function exchangeShort(d: D, c: Stages, len: Int<4, 8>, count: Count): void {
  if (len === 4) exchangeIn(d, c, c.short, MULTIPLIER, count, 4);
  else if (len === 5) exchangeIn(d, c, c.short, MULTIPLIER, count, 5);
  else exchangeIn(d, c, c.short, factorFor(len), count, 8);
}

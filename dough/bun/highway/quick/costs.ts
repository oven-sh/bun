"use dough";
// About how many bits symbols take
import { add, and, andNot, as16, as32, eq, floatBits, i64, int, join, lane, load16, load32, max16, min16, mul, mulHigh16 } from "dough";
import { requires, shrSigned, store, store32, sub, u16x8, u64, wrapU64 } from "dough";
import { all, all16, fill32, halves, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { COMMAND_SYMBOLS, COUNTS_SIZE, ITEMS, LAST, LITERALS, LOCAL, NONE, OF_DISTANCES, OF_LITERALS, TREE_COUNTS } from "./layout.ts";
import { WORK } from "./layout.ts";
import type { CountsAt, Quick } from "./state.ts";

type Place = Int<0, 524288>;

/** 256 times the logarithm of `value`, which is not zero */
export function log2Times256(d: D, value: u32x8): u32x8 {
  "use inline";
  const fixed = shrSigned(floatBits(value), 15);
  const fraction = and(fixed, all(d, 255));
  const bulge = mul(as16(fraction), as16(sub(all(d, 256), fraction)));
  return add(sub(fixed, all(d, 127 * 256)), as32(mulHigh16(bulge, all16(d, 88))));
}

/** About what the sums of `a` and `b` take with a code of their own */
export function bitsFor(d: D, w: Uint8Array, a: Place, b: Place, size: Int<0, 1024>, perSymbol: u8): i32 {
  "use noinline";
  requires(w.length >= WORK);
  let total = all(d, 0),
    some = total;
  for (let i = 0; i < size; i += 8) {
    const count = add(words(d, w, a + 4 * i), words(d, w, b + 4 * i));
    total = add(total, count);
    some = add(some, sub(mul(count, log2Times256(d, count)), andNot(all(d, 256 * perSymbol), eq(count, all(d, 0)))));
  }
  const whole = sum(total);
  return (((Math.imul(whole, lane(log2Times256(d, all(d, whole)), 0)) - sum(some)) | 0) / 256) | 0;
}

export function increment(w: Uint8Array, at: Place): void {
  "use inline";
  requires(w.length >= WORK);
  store32(w, at, (load32(w, at) + 1) >>> 0);
}

/** About what they take */
export function bitsOfBytes(d: D, w: Uint8Array, bytes: Uint8Array, from: usize, count: usize, stride: Int<1, 4>): int {
  "use noinline";
  requires(w.length >= WORK);
  w.fill(0, LOCAL, LOCAL + 1024);
  const step = (count >> 12) * 2 + 1;
  for (let i = 0; i < count; i += step) increment(w, LOCAL + 4 * bytes[from + i * stride]);
  return bitsFor(d, w, LOCAL, NONE, 256, step === 1 ? 2 : 1) * step;
}

const WAY = 272;

/** Counts the literals, or a sample, and says how many. Zero if `literals` like them take `most` bits. */
export function countItems(d: D, w: Uint8Array, count: u16, literals: u32, most: usize): u32 {
  "use noinline";
  requires(w.length >= WORK);
  const step = count < 3000 ? 16 : 32 + Math.trunc(count / 400);
  w.fill(0, TREE_COUNTS, TREE_COUNTS + 8 * WAY);
  const others = join(d, u16x8(256, 257, 258, 259, 260, 261, 262, 263), u16x8(264, 265, 266, 267, 268, 269, 270, 271));
  const ways = as16(all(d, WAY << 16));
  for (let i = 0; i < count;) {
    let n = 0;
    for (; n < 256 && i < count; n += 16, i += step) store(w, LOCAL + 2 * n, add(min16(halves(d, w, ITEMS + 2 * i), others), ways));
    for (let j = 0; j < n; j += 8) {
      for (const k of [0, 2, 4, 6, 8, 10, 12, 14] as const) increment(w, TREE_COUNTS + 4 * load16(w, LOCAL + 2 * j + k));
    }
  }
  let total = all(d, 0);
  for (let i = 0; i < 1024; i += 32) {
    const both = add(words(d, w, TREE_COUNTS + i), words(d, w, TREE_COUNTS + 4 * WAY + i));
    store(w, TREE_COUNTS + i, both);
    total = add(total, both);
  }
  const counted = (sum(total) | 1) >>> 0;
  if (step === 16) return counted;
  if (bitsFor(d, w, TREE_COUNTS, NONE, 256, 1) * literals >= most * counted) return 0;
  let low = all16(d, 255),
    high = all16(d, 0xff00);
  for (let i = 0; i < count; i += 16) {
    const item = halves(d, w, ITEMS + 2 * i);
    low = min16(low, item);
    high = max16(high, add(item, all16(d, 0xff00)));
  }
  let first = 255,
    last = 0;
  for (let i = 0; i < 16; i++) {
    first = Math.min(first, lane(low, i));
    last = Math.max(last, lane(high, i));
  }
  for (let i = first; i <= (last & 255); i++) store32(w, TREE_COUNTS + 4 * i, (2 * load32(w, TREE_COUNTS + 4 * i) + 1) >>> 0);
  return counted;
}

export function literalCost(bits: int, count: int): i32 {
  const all = wrapU64(i64(bits));
  const a = wrapU64(wrapU64(all * 3n) / u64(count) + 6n),
    b = wrapU64(wrapU64(all * 4n) / u64(count) + 1n);
  return int((a < b ? a : b) & 0xffffffffn) | 0;
}

/** Of the literals among the first items */
export function firstCost(d: D, q: Quick, w: Uint8Array): i32 {
  requires(w.length >= WORK);
  const count = countItems(d, w, Math.min(q.literals + 2 * q.commands, 1024) & -16, 0, 0);
  return literalCost(bitsFor(d, w, TREE_COUNTS, NONE, 256, 2), count);
}

export function distanceSlots(q: Quick): Int<0, 1023> {
  return (q.distanceSymbols[q.kind] + 31) & 992;
}

/** Adds the latest commands to the meta-block, unless it had better end before them. */
export function settle(d: D, q: Quick, w: Uint8Array, isEnd: boolean): void {
  "use noinline";
  requires(w.length >= WORK);
  const { after, before } = q;
  if (q.settledCommands !== 0 || !isEnd) {
    // One in four, in turns
    w.fill(0, LOCAL, LOCAL + 1024);
    for (let i = q.settledLiterals, end = q.literals; i + 12 < end; i += 16) {
      for (const j of [0, 1, 2, 3] as const) {
        const at = LOCAL + 256 * j + (w[LITERALS + 4 * (i + 4 * j) + 2] & 252);
        store32(w, at, (load32(w, at) + 4) >>> 0);
      }
    }
    for (let i = 0; i < 256; i += 32) {
      const two = (j: Int<0, 512>): u32x8 => add(words(d, w, LOCAL + i + j), words(d, w, LOCAL + i + j + 256));
      store(w, after + OF_LITERALS + i, add(two(0), two(512)));
    }
    const bits = (other: CountsAt): int =>
      bitsFor(d, w, after, other, COMMAND_SYMBOLS, 4) +
      bitsFor(d, w, after + OF_DISTANCES, other + OF_DISTANCES, distanceSlots(q), 4) +
      bitsFor(d, w, after + OF_LITERALS, other + OF_LITERALS, 64, 15);
    const alone = bits(NONE);
    const joined = q.settledCommands !== 0 ? bits(before) : alone;
    q.isReady = q.settledCommands !== 0 && q.settledBits + alone + 300 < joined;
    if (q.isReady) return;
    q.settledBits = joined;
  }
  if (q.settledCommands === 0) q.isSwapped = !q.isSwapped;
  else for (let i = 0; i < COUNTS_SIZE; i += 32) store(w, before + i, add(words(d, w, before + i), words(d, w, after + i)));
  q.settledCommands = q.commands;
  q.settledLiterals = q.literals;
  q.settledCovered = q.covered;
  // What follows does not depend on whether the meta-block is stored as is.
  if (isEnd) return;
  fill32(w, LAST, 4, 0xfffffff0);
  w.fill(0, q.after, q.after + COUNTS_SIZE);
}

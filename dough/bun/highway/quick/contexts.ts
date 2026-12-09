"use dough";
// Counts literals, by the bytes before them if that pays
import { add, and, andNot, as16, as32, as8, bitOf, choose, ctz64, eq, floatBits, int, isZero, lane, load16, load32, load64 } from "dough";
import { loadBlock, max32, min16, min32, mulAdd16, or, repeat, requires, shl, shr, shuffle, splat8, store, store16, store32 } from "dough";
import { store64, sub, subSaturatedSigned, u64, u8x16, wrapU64, xor } from "dough";
import { all, all16, halves, log2, signed32, sum, widened, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { writeCode } from "./codes.ts";
import type { Writer } from "./codes.ts";
import { increment, log2Times256 } from "./costs.ts";
import { BY_CONTEXT, FORMAT, LITERALS, LOCAL, TREE_COUNTS, WORK } from "./layout.ts";

/** From contexts to trees */
const MAP = LOCAL + 12288;
const ALL_CONTEXTS = MAP + 64;
const BITS = ALL_CONTEXTS + 512;
const PARTS = BITS + 512;
const LIVE = PARTS + 32;
const GROUP = LIVE + 96;
const NUMBERS = GROUP + 64;
const SUMS = NUMBERS + 32;
const TOTALS = SUMS + 32;
const OWN = TOTALS + 288;
const COST = OWN + 256;
const OTHER = COST + 256;
const MAP_COUNTS = OTHER + 256;
const MAP_TOKENS = MAP_COUNTS + 128;
const MAP_CODES = MAP_TOKENS + 512;
const MAP_EXTRA = MAP_CODES + 256;
const NEVER = 0x3fffffff;

function sum16(d: D, v: u16x16): u16 {
  "use inline";
  return sum(mulAdd16(v, all16(d, 1))) & 0xffff;
}

/** In 16ths of a bit. How many symbols are used */
function setBits(d: D, w: Uint8Array, counts: Int<0, 262144>, total: u32, parts: u8): u16 {
  "use noinline";
  requires(w.length >= WORK);
  const whole = all16(d, (lane(log2Times256(d, all(d, 4 * total + 32)), 0) >> 4) + 127 * 16);
  const bulge = repeat(d, u8x16(0, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1));
  let used = all16(d, 0);
  for (let i = 0; i < parts; i++) {
    const part = 2 * w[PARTS + i];
    const both = words(d, w, counts + part);
    used = add(used, min16(as16(both), all16(d, 1)));
    // Four times the count, plus one
    const of = (high: u32x8): u32x8 => sub(floatBits(or(shr(high, 1), all(d, 1 << 13))), all(d, 13 << 23));
    const rough = as16(or(and(shr(of(and(both, all(d, 0xffff0000))), 3), all(d, 0xffff0000)), shr(of(shl(both, 16)), 19)));
    store(w, BITS + part, sub(sub(whole, rough), as16(shuffle(bulge, as8(and(rough, all16(d, 15)))))));
  }
  return sum16(d, used);
}

function costOf(d: D, w: Uint8Array, context: u8, parts: u8): i32 {
  "use inline";
  requires(w.length >= WORK);
  let total = all(d, 0);
  for (let i = 0; i < parts; i++) {
    const part = 2 * w[PARTS + i];
    total = add(total, mulAdd16(halves(d, w, BY_CONTEXT + 512 * context + part), halves(d, w, BITS + part)));
  }
  return sum(total) | 0;
}

/** Groups the contexts. The number of groups */
export function cluster(d: D, w: Uint8Array, maxTrees: u8, step: Int<1, 7>): Int<0, 15> {
  "use noinline";
  requires(w.length >= WORK);
  let parts: Int<0, 31> = 0,
    live: Int<0, 127> = 0,
    used: Int<0, 15> = 0;
  for (let i = 0; i < 256; i += 16) {
    let some = all16(d, 0);
    for (let context = 0; context < 64; context++) some = add(some, halves(d, w, BY_CONTEXT + 512 * context + 2 * i));
    store(w, ALL_CONTEXTS + 2 * i, some);
    w[PARTS + parts] = i;
    parts = (parts + bitOf(!isZero(some))) & 31;
  }
  let total: u32 = 0;
  for (let context = 0; context < 64; context++) {
    let some = all16(d, 0);
    for (let i = 0; i < parts; i++) some = add(some, halves(d, w, BY_CONTEXT + 512 * context + 2 * w[PARTS + i]));
    const count = sum16(d, some);
    store32(w, TOTALS + 4 * live, count);
    total = (total + count) >>> 0;
    w[LIVE + live] = context;
    live = (live + bitOf(count !== 0)) & 127;
  }
  live = Math.max(live, 1);
  for (let i = 0; i < live; i++) {
    const count = load32(w, TOTALS + 4 * i);
    const isWorth = count * (total < 6000 ? 32 : 64) > total;
    const own = isWorth ? setBits(d, w, BY_CONTEXT + 512 * w[LIVE + i], count, parts) * 40 + costOf(d, w, w[LIVE + i], parts) : NEVER;
    store32(w, OWN + 4 * i, own >>> 0);
  }
  setBits(d, w, ALL_CONTEXTS, total, parts);
  w.fill(0, GROUP, GROUP + 64);
  for (let i = 0; i < live; i++) store32(w, COST + 4 * i, costOf(d, w, w[LIVE + i], parts) >>> 0);
  const excess = (i: u8): i32 => (signed32(w, COST + 4 * i) - signed32(w, OWN + 4 * i)) | 0;
  for (let trees = 1; trees < maxTrees; trees++) {
    let seed: u8 = 0;
    for (let i = 1; i < live; i++) seed = excess(i) > excess(seed) ? i : seed;
    const symbols = setBits(d, w, BY_CONTEXT + 512 * w[LIVE + seed], load32(w, TOTALS + 4 * seed), parts);
    let gain = 0 - Math.trunc(2400 / step) - ((total * (step - 1)) >> 3) - (24 + Math.trunc(40 / step)) * symbols;
    for (let i = 0; i < live; i++) {
      const other = costOf(d, w, w[LIVE + i], parts);
      store32(w, OTHER + 4 * i, other >>> 0);
      gain = (gain + Math.max(signed32(w, COST + 4 * i) - other, 0)) | 0;
    }
    if (gain < 0) break;
    store32(w, OWN + 4 * seed, NEVER);
    for (let i = 0; i < live; i++) {
      if (signed32(w, OTHER + 4 * i) >= signed32(w, COST + 4 * i)) continue;
      w[GROUP + i] = trees;
      store32(w, COST + 4 * i, load32(w, OTHER + 4 * i));
    }
  }
  w.fill(0xff, NUMBERS, NUMBERS + 8);
  w.fill(0, MAP, MAP + 64);
  for (let i = 0; i < live; i++) {
    const context = w[LIVE + i],
      number = NUMBERS + w[GROUP + i];
    if (w[number] === 0xff) {
      w[SUMS + used] = context;
      w[number] = used;
      used = (used + 1) & 15;
    } else {
      const to = BY_CONTEXT + 512 * w[SUMS + w[number]];
      for (let j = 0; j < parts; j++) {
        const part = 2 * w[PARTS + j];
        store(w, to + part, add(halves(d, w, to + part), halves(d, w, BY_CONTEXT + 512 * context + part)));
      }
    }
    w.fill(w[number], MAP + context, MAP + (i + 1 < live ? w[LIVE + i + 1] : 64));
  }
  for (let i = 0; i < 256 * used; i += 8)
    store(w, TREE_COUNTS + 4 * i, widened(d, w, BY_CONTEXT + 512 * w[SUMS + (i >> 8)] + 2 * (i & 255)));
  return used;
}

const RUN_CODES = 4;

export function writeContextMap(d: D, w: Uint8Array, trees: Int<2, 15>, writer: Writer, out: Uint8Array): void {
  "use noinline";
  requires(w.length >= WORK);
  const bits = log2(trees - 1) & 3;
  writer.write(out, 4 + bits + 5, u64((bits << 1) | 1 | ((trees - 1 - (1 << bits)) << 4) | ((((RUN_CODES - 1) << 1) | 1) << (4 + bits))));
  w.fill(0, MAP_COUNTS, MAP_COUNTS + 128);
  let order = 0x0706050403020100n;
  let count = 0;
  for (let i = 0; i < 64; count++) {
    const tree = w[MAP + i];
    const same = order ^ wrapU64(u64(tree) * 0x0101010101010101n);
    const index = ctz64(wrapU64(same - 0x0101010101010101n) & (same ^ 0xffffffffffffffffn) & 0x8080808080808080n) >> 3;
    let token = u64(RUN_CODES + index);
    if (index !== 0) {
      const moved = wrapU64(wrapU64(0x100n << u64(8 * index)) - 1n);
      order = (order ^ (order & moved)) | (wrapU64(order << 8n) & moved) | u64(tree);
      i++;
    } else {
      let run = 1;
      while (i + run < 64 && run < (2 << RUN_CODES) - 1 && w[MAP + i + run] === tree) run++;
      token = wrapU64(wrapU64(u64(run) << 1n) << u64(63 - log2(run))) | u64(log2(run));
      i += run;
    }
    store64(w, MAP_TOKENS + 8 * count, token);
    increment(w, MAP_COUNTS + 4 * int(token & 31n));
  }
  w.fill(0, MAP_EXTRA, MAP_EXTRA + 32);
  store64(w, MAP_EXTRA, 0x0403020100n);
  writeCode(d, w, MAP_COUNTS, 32, 0, log2(trees + RUN_CODES - 1) + 1, MAP_EXTRA, false, MAP_CODES, writer, out);
  for (let i = 0; i < count; i++) {
    const token = load64(w, MAP_TOKENS + 8 * i);
    writer.add(wrapU64(token + load64(w, MAP_CODES + 8 * int(token & 31n))));
    writer.flush(out);
  }
  writer.write(out, 1, 1n);
}

function noteInContext(w: Uint8Array, index: u16): void {
  "use inline";
  requires(w.length >= WORK);
  store16(w, BY_CONTEXT + 2 * index, (load16(w, BY_CONTEXT + 2 * index) + 1) & 0xffff);
}

export function countSomeByContext(w: Uint8Array, format: Uint8Array, lut: Int<0, 200000>, count: u16, step: Int<1, 7>): void {
  "use noinline";
  requires(w.length >= WORK && format.length >= FORMAT);
  w.fill(0, BY_CONTEXT, TREE_COUNTS);
  for (let i = 0; i < count; i += step) {
    const at = LITERALS + 4 * i;
    noteInContext(w, ((format[lut + w[at + 1]] | format[lut + 256 + w[at]]) << 8) | w[at + 2]);
  }
}

/** Replaces the bytes around each literal by its context. */
export function countByContext<B extends Exact<boolean>>(
  d: D,
  w: Uint8Array,
  format: Uint8Array,
  lut: Int<0, 200000>,
  count: u16,
  isBinary: B,
): void {
  "use noinline";
  requires(w.length >= WORK && format.length >= FORMAT);
  w.fill(0, BY_CONTEXT, TREE_COUNTS);
  // For ASCII, both tables in one, as differences between rows
  const row = (i: Int<0, 7>): u8x32 => or(loadBlock(d, format, lut + 16 * i), loadBlock(d, format, lut + 256 + 16 * i));
  for (let i = 0; i < 8; i++) store(w, LOCAL + 32 * i, i === 0 ? row(0) : xor(row(i), row(i - 1)));
  const ranges = repeat(d, u8x16(1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 6)),
    beyondAscii = repeat(d, u8x16(0, 0, 0, 0, 0, 0, 0, 0, 64, 64, 64, 64, 192, 192, 194, 194));
  const lowHalf = all(d, 0xffff);
  for (let done = 0; done < count; done += 512) {
    const end = Math.min(done + 512, count);
    for (let i = done; i < end; i += 16) {
      const a = words(d, w, LITERALS + 4 * i),
        b = words(d, w, LITERALS + 4 * i + 32);
      const before = as8(or(shl(b, 16), and(a, lowHalf)));
      const high = and(as8(shr(as16(before), 4)), splat8(d, 15));
      let context = all16(d, 0);
      if (isBinary) {
        const both = as16(sub(add(shuffle(ranges, high), eq(before, splat8(d, 0))), eq(before, splat8(d, 255))));
        context = shl(or(shr(both, 5), both), 8);
      } else {
        let ascii = splat8(d, 0),
          left = before;
        for (const k of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
          ascii = xor(ascii, shuffle(as8(words(d, w, LOCAL + 32 * k)), left));
          left = subSaturatedSigned(left, splat8(d, 16));
        }
        // Beyond ASCII, what the last byte adds is in the two highest bits.
        const both = as16(or(ascii, andNot(shuffle(beyondAscii, high), andNot(splat8(d, 64), as8(shl(as16(before), 6))))));
        context = or(and(both, all16(d, 0x3c00)), and(or(shl(both, 8), shr(both, 6)), all16(d, 0x0300)));
      }
      const index = as32(or(context, and(as16(or(andNot(b, lowHalf), shr(a, 16))), all16(d, 255))));
      store(w, LITERALS + 4 * i, and(index, lowHalf));
      store(w, LITERALS + 4 * i + 32, shr(index, 16));
    }
    let i = done;
    for (; i + 8 <= end; i += 8) for (const k of [0, 4, 8, 12, 16, 20, 24, 28] as const) noteInContext(w, load16(w, LITERALS + 4 * i + k));
    for (; i < end; i++) noteInContext(w, load16(w, LITERALS + 4 * i));
  }
}

/** After a continuation byte, after a lead byte and after ASCII */
export function countByUtf8(w: Uint8Array, format: Uint8Array, lut: Int<0, 200000>, count: u16): Int<0, 15> {
  "use noinline";
  requires(w.length >= WORK && format.length >= FORMAT);
  w.fill(2, MAP, MAP + 64);
  store32(w, MAP, 0x01010000);
  w.fill(0, TREE_COUNTS, TREE_COUNTS + 3 * 1024);
  for (let i = 0; i < count; i++) {
    const at = LITERALS + 4 * i;
    const index = (w[MAP + (format[lut + w[at + 1]] | format[lut + 256 + w[at]])] << 8) | w[at + 2];
    store32(w, at, index);
    increment(w, TREE_COUNTS + 4 * index);
  }
  return 3;
}

export function regroup(d: D, w: Uint8Array, count: u16): void {
  "use noinline";
  requires(w.length >= WORK);
  const pair = (at: u8): u8x32 => or(loadBlock(d, w, MAP + at), as8(shl(as16(loadBlock(d, w, MAP + at + 32)), 4)));
  const even = pair(0),
    odd = pair(16);
  for (let i = 0; i < count; i += 8) {
    const v = words(d, w, LITERALS + 4 * i);
    const index = as8(and(v, all(d, 0x0f00)));
    const isClear = (bit: u16): u32x8 => eq(and(v, all(d, bit)), all(d, 0));
    const both = choose(isClear(0x1000), as32(shuffle(even, index)), as32(shuffle(odd, index)));
    const group = choose(isClear(0x2000), both, shr(both, 4));
    store(w, LITERALS + 4 * i, or(and(group, all(d, 0x0700)), and(v, all(d, 0xff))));
  }
}

/** Of many, a sample will do. */
export function countPlainly(d: D, w: Uint8Array, count: u16): void {
  "use noinline";
  requires(w.length >= WORK);
  const size = count < 2048 ? 2048 : 4096,
    step = count < 8000 ? 8 : 29;
  w.fill(0, TREE_COUNTS, TREE_COUNTS + size);
  const c = TREE_COUNTS + (2048 & (size - 1)),
    e = TREE_COUNTS + (3072 & (size - 1));
  store(w, LITERALS + 4 * count, all(d, load32(w, LITERALS)));
  let least = all(d, 255),
    most = all(d, 0);
  for (let done = 0, i = 0; done < count; done += 512) {
    const end = Math.min(done + 512, count);
    for (let j = done; j < end; j += 8) {
      const byte = and(shr(words(d, w, LITERALS + 4 * j), 16), all(d, 255));
      least = min32(least, byte);
      most = max32(most, byte);
      store(w, LITERALS + 4 * j, byte);
    }
    for (; i + 8 <= end; i += step) {
      for (const half of [0, 16] as const) {
        const at = LITERALS + 4 * i + half;
        increment(w, TREE_COUNTS + 4 * w[at]);
        increment(w, TREE_COUNTS + 1024 + 4 * w[at + 4]);
        increment(w, c + 4 * w[at + 8]);
        increment(w, e + 4 * w[at + 12]);
      }
    }
  }
  for (let i = count & ~7; i < count; i++) increment(w, TREE_COUNTS + 4 * w[LITERALS + 4 * i]);
  for (let i = TREE_COUNTS + size - 32; i >= TREE_COUNTS + 1024; i -= 32) store(w, i - 1024, add(words(d, w, i - 1024), words(d, w, i)));
  if (step === 8) return;
  let first = 255,
    last = 0;
  for (let i = 0; i < 8; i++) {
    first = Math.min(first, lane(least, i));
    last = Math.max(last, lane(most, i));
  }
  for (let i = first; i <= last; i++) store32(w, TREE_COUNTS + 4 * i, (2 * load32(w, TREE_COUNTS + 4 * i) + 1) >>> 0);
}

export function countBeyondAscii(d: D, w: Uint8Array, count: u16): u32 {
  requires(w.length >= WORK);
  let total = all(d, 0);
  for (let i = 0; i < (count & ~7); i += 8) total = add(total, shr(shl(words(d, w, LITERALS + 4 * i), 8), 31));
  return sum(total);
}

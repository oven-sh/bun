"use dough";
// The cheapest way through the input
import { add, addSaturated16, as16, as8, at128, bitOf, either, eq, high, int, lane, least16, load, load16, load32, load64 } from "dough";
import { loadBlock, low, min16, min32, or, pick32, requires, shl, shrSigned, shuffle, slide, splat16, splat8, store, store16 } from "dough";
import { store32, sub, u64, zipHigh, zipLow } from "dough";
import { all16, halves, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { clamp, log2OfHalves, log2OfTotal, makeCode, usedBy } from "./codes.ts";
import { scaled } from "./common.ts";
import { COSTS, LADDER, LENS, LONGEST, NEAREST, NO_SYMBOL, SYMBOLS, TOP_RUNG } from "./ladder.ts";
import { BASE, BOTH, DISTANCES, ENDS, LENS as CODE_LENS, LOCAL, MAX_DISTANCE, MAX_MATCH, MAX_MATCHES, NEAR, NEXT } from "./layout.ts";
import { STARTS, SYMBOLS as CODE_SYMBOLS, TRIAL, WORK } from "./layout.ts";
import type { Batch, Early, Match } from "./layout.ts";

/** In eighths of a bit */
export const MAX_PRICE = 13 * 8;

export function setPrices(d: D, w: Uint8Array, known: Early, latest: Early, prices: Early): void {
  "use noinline";
  requires(w.length >= WORK);
  const ideal = (from: Int<0, 288>, to: Int<0, 320>): void => {
    let total = 0;
    for (let i = from; i < to; i++) {
      const count = Math.min((load16(w, known + 2 * i) >> 1) + load16(w, latest + 2 * i), 0x3fff) * 2 + 1;
      store16(w, prices + 2 * i, count);
      total = (total + count) | 0;
    }
    const whole = log2OfTotal(d, total >>> 0);
    for (let i = from; i < to; i += 16) {
      const bits = shrSigned(sub(whole, log2OfHalves(d, halves(d, w, prices + 2 * i))), 5);
      store(w, prices + 2 * i, clamp(bits, all16(d, 8), all16(d, MAX_PRICE)));
    }
  };
  ideal(0, 288);
  ideal(288, 320);
  // It matters how short codewords are rounded.
  for (let i = 0; i < 286; i++) {
    store16(w, BOTH + 2 * i, Math.min(((load16(w, known + 2 * i) + 1) >> 1) + load16(w, latest + 2 * i), 0x7fff));
  }
  store32(w, BOTH + 572, 0);
  store16(w, BOTH + 512, 1);
  makeCode(d, w, BOTH, 288, 14, TRIAL);
  for (let i = 0; i < usedBy(w, TRIAL); i++) {
    const price = prices + 2 * load16(w, TRIAL + CODE_SYMBOLS + 2 * i),
      len = load16(w, TRIAL + CODE_LENS + 2 * i);
    if (len <= 5) store16(w, price, 6 * len + (load16(w, price) >> 2));
  }
  // Or what has been out of reach is never tried.
  for (let i = 288 + 20; i < 320; i++) store16(w, prices + 2 * i, Math.min(load16(w, prices + 2 * i), load16(w, prices + 2 * i - 4) + 4));
}

/** Costs are above the number of a lane. In 16 bits, they count from a base. */
const SHIFT = 4;
const MARGIN = 640 << SHIFT;
const LENGTHS = LOCAL;
const LITERALS = LENGTHS + 1024;
const SHORT_LENGTHS = LITERALS + 512;
const OF_DISTANCES = SHORT_LENGTHS + 32;
const RELATIVE = OF_DISTANCES + 32;
const MATCHES = RELATIVE + 64;

function tabulate(w: Uint8Array, prices: Early): void {
  requires(w.length >= WORK);
  const price = (symbol: Int<0, 511>): u16 => load16(w, prices + 2 * symbol);
  for (let i = 0; i < 256; i++) {
    const extraBits = (29 - Math.clz32(i | 4)) & 7;
    store32(w, LENGTHS + 4 * i, ((price(257 + 4 * extraBits + ((i >> extraBits) & 7)) + 8 * extraBits) << SHIFT) | (~i & 7));
    store16(w, LITERALS + 2 * i, (price(i) << SHIFT) & 0xffff);
  }
  store32(w, LENGTHS + 4 * 255, price(285) << SHIFT);
  for (let i = 0; i < 16; i++) store16(w, SHORT_LENGTHS + 2 * i, (load32(w, LENGTHS + 4 * i) & 0xfff0) | i);
  for (let i = 0; i < 32; i++) w[OF_DISTANCES + (i ^ bitOf(i < 2))] = (price(288 + i) + 8 * Math.max((i >> 1) - 1, 0)) & 255;
  w[OF_DISTANCES + NO_SYMBOL] = 0;
}

/** What a byte costs, in 128ths of a bit. `perByte` is that for what follows the batch. */
export function findPath(d: D, b: Batch, w: Uint8Array, l: Uint8Array, bytes: Uint8Array, prices: Early, perByte: u16): u16 {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR && l.length >= LADDER);
  const e = at128(d);
  const { from, to } = b;
  const costAt = (at: Int<0, 32767>): u32 => load32(l, COSTS + 4 * at);
  tabulate(w, prices);
  const lowLengths = as16(loadBlock(d, w, SHORT_LENGTHS)),
    highLengths = as16(loadBlock(d, w, SHORT_LENGTHS + 16)),
    nearDistances = loadBlock(d, w, OF_DISTANCES),
    farDistances = loadBlock(d, w, OF_DISTANCES + 16);
  for (let at = b.end + TOP_RUNG, sum = MARGIN; at >= to; at--, sum = (sum + perByte) | 0) store32(l, COSTS + 4 * at, (sum & ~15) >>> 0);
  let base: i32 = (costAt(to + TOP_RUNG) - MARGIN) | 0;
  for (let i = 0; i < TOP_RUNG; i++) store16(w, RELATIVE + 2 * i, (costAt(to + i) - base) & 0xffff);
  let near = load(e, w, RELATIVE + 4),
    far = load(e, w, RELATIVE + 20),
    cost: i32 = load16(w, RELATIVE),
    later: i32 = load16(w, RELATIVE + 2);
  const prepare = (at: Int<8, 16383>): void => {
    "use inline";
    for (let i = 0; i < 8; i += 2) {
      const symbols = load(d, l, SYMBOLS + 16 * (at - 8 + i));
      const some = or(shuffle(nearDistances, add(symbols, splat8(d, 0x70))), shuffle(farDistances, sub(symbols, splat8(d, 16))));
      const none = eq(symbols, splat8(d, NO_SYMBOL));
      store(w, MATCHES + 32 * (at & 8) + 16 * i, add(lowLengths, shl(as16(zipLow(some, none)), SHIFT)));
      store(w, MATCHES + 32 * (at & 8) + 128 + 16 * i, add(highLengths, shl(as16(zipHigh(some, none)), SHIFT)));
    }
  };
  prepare(to);
  store16(l, LENS + 2 * to, 0);
  // Up to 7 too far.
  for (let next: int = to; next > from; next -= 8) {
    const top: Int<16, 16383> = next;
    const prepared = MATCHES + 32 * (top & 8),
      known = load64(l, LONGEST + 8 * top);
    // Far from the end of a match, nothing else is tried.
    const isInside = load64(l, LONGEST + 8 * top - 64) === known && load16(l, LENS + 2 * top) >= 24;
    if (!isInside || load64(l, LONGEST + 8 * top - 128) !== known) prepare(top - 8);
    if (isInside) {
      const len = load16(l, LENS + 2 * top),
        stop = int(known >> 32n),
        distance = w[OF_DISTANCES + (~int(known & 31n) & 31)] << SHIFT;
      for (let i = 1; i <= 8; i++) {
        const longer = (stop - top + i >= MAX_MATCH ? MAX_MATCH : len + i) & 511;
        const sum = (costAt(top - i + longer) + (load32(w, LENGTHS - 12 + 4 * longer) & ~15) + distance) >>> 0;
        store16(l, LENS + 2 * (top - i), longer);
        store32(l, COSTS + 4 * (top - i), sum);
        store16(w, RELATIVE + 16 - 2 * i, (sum - base) & 0xffff);
      }
      store16(w, RELATIVE + 16, cost & 0xffff);
      store16(w, RELATIVE + 18, later & 0xffff);
      far = near;
      near = load(e, w, RELATIVE + 4);
      cost = (costAt(top - 8) - base) | 0;
      later = (costAt(top - 7) - base) | 0;
    } else {
      for (const i of [7, 6, 5, 4, 3, 2, 1, 0] as const) {
        const at = top - 8 + i;
        const short = addSaturated16(as16(near), as16(load(e, w, prepared + 16 * i)));
        const least = least16(min16(short, addSaturated16(as16(far), as16(load(e, w, prepared + 128 + 16 * i)))));
        let withMatch: i32 = least & ~15,
          len: u16 = (least & 15) + 3;
        const longest = load64(l, LONGEST + 8 * at);
        if (longest >= u64(at + TOP_RUNG + 1) << 32n) {
          // The lanes are for the 8 longest.
          const first = (Math.min(int(longest >> 32n) - at, MAX_MATCH) - 7) & 255;
          const sums = add(words(d, l, COSTS + 4 * (at + first)), words(d, w, LENGTHS - 12 + 4 * first));
          const four = min32(low(sums), high(sums));
          const two = min32(four, pick32(four, 2, 3, 0, 1));
          const sum = lane(min32(two, pick32(two, 1, 0, 3, 2)), 0);
          const withLong = ((sum & ~15) + (w[OF_DISTANCES + (~int(longest & 31n) & 31)] << SHIFT) - base) | 0;
          len = withLong < withMatch ? first + ((2 - sum - first) & 7) : len;
          withMatch = Math.min(withMatch, withLong);
        }
        far = slide(near, far, 14);
        near = slide(as8(splat16(e, later & 0xffff)), near, 14);
        later = cost;
        cost = (cost + load16(w, LITERALS + 2 * bytes[BASE + at])) | 0;
        store16(l, LENS + 2 * at, either(cost <= withMatch, 1, len) & 0xffff);
        cost = either(cost <= withMatch, cost >>> 0, withMatch >>> 0) | 0;
        store32(l, COSTS + 4 * at, (base + cost) >>> 0);
      }
    }
    const excess = (costAt(top - 8 + TOP_RUNG) - MARGIN - base) | 0;
    near = as8(sub(as16(near), splat16(e, excess & 0xffff)));
    far = as8(sub(as16(far), splat16(e, excess & 0xffff)));
    base = (base + excess) | 0;
    cost = (cost - excess) | 0;
    later = (later - excess) | 0;
  }
  return Math.trunc((costAt(from) - Math.min(costAt(from), costAt(to))) / (to - from)) & 0xffff;
}

/** The first match */
export function followPath(b: Batch, w: Uint8Array, l: Uint8Array): Match {
  "use noinline";
  requires(w.length >= WORK && l.length >= LADDER);
  const to = b.to;
  let count: Int<1, 8191> = 1;
  for (let at: Int<0, 131071> = b.from; at < to;) {
    let len = load16(l, LENS + 2 * at);
    const distance = len > TOP_RUNG ? ~load32(l, LONGEST + 8 * at) >>> 5 : load16(l, NEAREST + 32 * at + 2 * ((len - 3) & 15));
    // Costs that are far apart do not fit in 16 bits.
    if (len > 1 && distance > MAX_DISTANCE) len = 1;
    store16(w, NEXT + 2 * count - 2, count);
    store16(w, STARTS + 2 * count, at);
    at += len;
    store16(w, ENDS + 2 * count, at & 0xffff);
    store32(w, DISTANCES + 4 * count, scaled(distance));
    count = Math.min(count + bitOf(len > 1), MAX_MATCHES);
  }
  store16(w, NEXT + 2 * count - 2, 0);
  return count > 1 ? 1 : 0;
}

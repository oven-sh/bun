"use dough";
// What symbols cost, going by how often they have occurred
import { add, and, as32, as8, check, choose, floatBits, gt, i64, int, lane, load32, loadBlock, max32, maxSigned32, min32, or } from "dough";
import { pick32, high, low, repeat, shl, shr, shuffle, store, store32, sub, u8x16, wrapI64 } from "dough";
import { all, iota, log2, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import {
  BITS,
  COUNTS,
  LEEWAY,
  LITERAL_BITS,
  LITERAL_LENS,
  LITERAL_PRICES,
  LITERALS,
  LOCAL,
  LONGEST,
  MATCH_BITS,
  MATCH_LENS,
} from "./layout.ts";
import { MATCH_PRICES, NEAR, NEAR_PRICES, NEVER, OFFSET_PRICES, OFFSETS, ONE_MORE_LITERAL, Parser, ROUGH_LITERALS } from "./layout.ts";
import { ROUGH_MATCH_LEN, ROUGH_OFFSET, WORK } from "./layout.ts";
import type { Job, Position } from "./layout.ts";

const FRACTION = 4;
export const TAG_BITS = 11;
export const LINK_BITS = 13;
const LITERAL_MAX = 46;

/** In 1/256 of a bit */
function fineLogs(d: D, values: u32x8): u32x8 {
  "use inline";
  const linear = shr(floatBits(values), 15);
  const curve = repeat(d, u8x16(0, 8, 13, 17, 19, 21, 22, 22, 21, 20, 19, 16, 14, 10, 7, 3));
  return add(linear, as32(shuffle(curve, as8(and(shr(linear, 4), all(d, 15))))));
}

function bitsOfKind(d: D, w: Uint8Array, from: Int<0, 1536>, to: Int<0, 1536>, used: u16, sumLog: Int<0, 31>): void {
  check(w.length >= WORK);
  let sums = all(d, 0),
    seen = all(d, 0);
  for (let at = from; at < to; at += 32) {
    const some = min32(words(d, w, COUNTS + at), all(d, 1 << 16));
    sums = add(sums, some);
    seen = add(seen, min32(some, all(d, 1)));
  }
  const total = sum(sums);
  const isHalved = total >>> sumLog !== 0,
    whole = fineLogs(d, all(d, total + 2 * Math.min(used, 8 * sum(seen) + 1)));
  for (let at = from; at < to; at += 32) {
    const some = min32(words(d, w, COUNTS + at), all(d, 1 << 16));
    store(w, BITS + at, maxSigned32(sub(whole, fineLogs(d, add(some, all(d, 2)))), all(d, 0)));
    store(w, COUNTS + at, isHalved ? shr(add(some, all(d, 1)), 1) : some);
  }
}

export function rounded(bits: int): i32 {
  "use inline";
  return ((bits + (128 >> FRACTION)) >> (8 - FRACTION)) << TAG_BITS;
}

function roundedLanes(d: D, bits: u32x8): u32x8 {
  "use inline";
  return shl(shr(add(bits, all(d, 128 >> FRACTION)), 8 - FRACTION), TAG_BITS);
}

/** A few literals are not worth a table. */
function literalBitsMin(r: Job): u16 {
  return 8 * 256 - Math.min(6 * Math.max(r.end - r.start, 0), 7 * 256);
}

function lower(w: Uint8Array, at: int, most: int): void {
  store32(w, at, Math.min(load32(w, at), most >>> 0));
}

function findBits(d: D, r: Job, at: Position): void {
  const SUM_LOG = 13,
    w = r.w;
  check(w.length >= WORK);
  bitsOfKind(d, w, LITERALS, LITERAL_LENS, 256, r.parser >= Parser.OptimalOfOne ? SUM_LOG + 1 : SUM_LOG);
  bitsOfKind(d, w, LITERAL_LENS, MATCH_LENS, 36, SUM_LOG);
  bitsOfKind(d, w, MATCH_LENS, OFFSETS, 53, SUM_LOG);
  bitsOfKind(d, w, OFFSETS, OFFSETS + 128, 32, SUM_LOG);
  // What has only just come within reach is going to be used like what is below.
  const codeFor = (end: Position): Int<0, 31> => log2(Math.min(end + r.older.length, r.maxDistance) + 3);
  for (let code = Math.max(codeFor(at), 6) - 1, last = codeFor(r.end); code <= last; code++) {
    lower(w, BITS + OFFSETS + 4 * code, load32(w, BITS + OFFSETS + 4 * code - 4) + 49);
  }
  // Or else matches are cut short just because those before were.
  for (let code = 14; code > 0; code--) lower(w, BITS + LITERAL_LENS + 4 * code, load32(w, BITS + LITERAL_LENS + 4 * code + 4) + 192);
  for (let code = 40; code > 0; code -= 8) {
    const to = BITS + MATCH_LENS + 4 * code - 28;
    store(w, to, min32(words(d, w, to), add(shl(words(d, w, to - 4), 2), all(d, code === 8 ? 640 : 512))));
  }
}

export function derive(d: D, r: Job, at: Position): void {
  const AT_LEAST = LOCAL,
    w = r.w;
  check(w.length >= WORK);
  findBits(d, r, at);
  let cheapest = all(d, NEVER);
  for (let i = 0; i < 1024; i += 32) {
    const price = roundedLanes(d, min32(max32(words(d, w, BITS + LITERALS + i), all(d, literalBitsMin(r))), all(d, 11 * 256)));
    store(w, LITERAL_PRICES + i, price);
    cheapest = min32(cheapest, price);
  }
  const four = min32(low(cheapest), high(cheapest));
  const two = min32(four, pick32(four, 2, 3, 0, 1));
  r.cheapestLiteral = Math.min(lane(two, 0), lane(two, 1));

  store32(w, AT_LEAST + 4 * 36, 0);
  for (let i = 4 * 35; i >= 0; i -= 4)
    store32(w, AT_LEAST + i, (load32(w, AT_LEAST + i + 4) + load32(w, COUNTS + LITERAL_LENS + i) + 2) >>> 0);
  for (let i = 0; i < 128; i += 32) store(w, AT_LEAST + i, fineLogs(d, words(d, w, AT_LEAST + i)));
  w.fill(0, ONE_MORE_LITERAL, ONE_MORE_LITERAL + 256);
  const ofNone = load32(w, BITS + LITERAL_LENS),
    ofOne = load32(w, BITS + LITERAL_LENS + 4) + load32(w, AT_LEAST + 4);
  let before = rounded(ofNone);
  for (let code = 1, len = 1; len < 64; len += 1 << LITERAL_BITS[code++]) {
    const bits = load32(w, BITS + LITERAL_LENS + 4 * code) + 256 * LITERAL_BITS[code];
    const price = rounded(bits),
      leeway = rounded(Math.trunc(((bits + load32(w, AT_LEAST + 4 * code) - ofOne) | 0) / 2));
    store(w, LEEWAY + 4 * len - 4, all(d, leeway));
    store(w, LEEWAY + 4 * len + 28, all(d, leeway));
    store32(w, LEEWAY + 4 * 63, leeway >>> 0);
    store32(w, ONE_MORE_LITERAL + 4 * len - 4, (price - before) >>> 0);
    before = price;
  }

  for (let code = 0; code < 32; code += 8) {
    store(w, MATCH_PRICES + 4 * (3 + code), or(roundedLanes(d, words(d, w, BITS + MATCH_LENS + 4 * code)), shl(iota(d, 3 + code), 3)));
  }
  for (let code = 32, len = 35; len <= LONGEST; len += 1 << MATCH_BITS[code++]) {
    const price = all(d, rounded(load32(w, BITS + MATCH_LENS + 4 * code) + 256 * MATCH_BITS[code]));
    for (let i = len; i < len + (1 << MATCH_BITS[code]); i += 8) store(w, MATCH_PRICES + 4 * i, or(price, shl(iota(d, i), 3)));
  }
  const first = words(d, w, MATCH_PRICES + 12),
    second = words(d, w, MATCH_PRICES + 44);
  for (let row = 0; row < NEAR + 2; row++) {
    store(w, NEAR_PRICES + 64 * row, choose(gt(iota(d, 3), all(d, row - 1)), all(d, NEVER), first));
    store(w, NEAR_PRICES + 64 * row + 32, choose(gt(iota(d, 11), all(d, row - 1)), all(d, NEVER), second));
  }

  for (let code = 0; code < 32; code += 8) {
    const price = roundedLanes(d, add(add(words(d, w, BITS + OFFSETS + 4 * code), shl(iota(d, code), 8)), all(d, ofNone + 30)));
    for (let kind = 0; kind < 3; kind++) store(w, OFFSET_PRICES + 128 * kind + 4 * code, or(price, all(d, kind)));
  }
}

export function deriveRoughly(d: D, r: Job, at: Position): void {
  const w = r.w;
  check(w.length >= WORK);
  findBits(d, r, at);
  let weighted = 0,
    total = 1;
  for (let i = 0; i < 1024; i += 4) {
    weighted += Math.imul(load32(w, COUNTS + LITERALS + i), load32(w, BITS + LITERALS + i));
    total += load32(w, COUNTS + LITERALS + i);
  }
  const ofNone = load32(w, BITS + LITERAL_LENS);
  // In quarters of a bit
  for (let i = 0; i < 32; i++) {
    w[ROUGH_OFFSET + i] = (load32(w, BITS + OFFSETS + 4 * i) + 256 * i + ofNone + 96) >>> 6;
    w[ROUGH_MATCH_LEN + i] = i < 3 ? 255 : (load32(w, BITS + MATCH_LENS + 4 * i - 12) + 32) >>> 6;
  }
  r.mostlyRepeats = load32(w, BITS + OFFSETS) < 256;
  // The line that fits the prices for numbers of literals best
  let n: i64 = 0n,
    x: i64 = 0n,
    y: i64 = 0n,
    xx: i64 = 0n,
    xy: i64 = 0n;
  for (let code = 1, len = 1; code < 25; len = (len + (1 << LITERAL_BITS[code++])) | 0) {
    const count = i64(load32(w, COUNTS + LITERAL_LENS + 4 * code) + 1),
      price = i64(load32(w, BITS + LITERAL_LENS + 4 * code) + 256 * LITERAL_BITS[code]);
    const weighed = wrapI64(count * i64(len));
    n = wrapI64(n + count);
    x = wrapI64(x + weighed);
    y = wrapI64(y + count * price);
    xx = wrapI64(xx + weighed * i64(len));
    xy = wrapI64(xy + weighed * price);
  }
  const rise: i64 = n * xy - x * y,
    run: i64 = n * xx - x * x;
  const slope = rise <= 0n ? 0 : int(run > 1n ? rise / run : rise) | 0,
    least = literalBitsMin(r);
  const base = int((y - i64(slope) * x) / n) | 0;
  // In 1/16 of a bit
  r.literal = Math.min(Math.max((Math.max(Math.trunc((weighted >>> 0) / total), least) + slope) >> 4, 16), 160);
  // The average says little if one is much cheaper.
  r.isExact = r.parser === Parser.LinkedExactly || (r.ladder.saved !== 0 && r.ladder.count > 2 && load32(w, BITS + LITERALS) < 512);
  for (let i = 0; r.isExact && i < 1024; i += 32) {
    const rough = shr(add(max32(words(d, w, BITS + LITERALS + i), all(d, least)), all(d, 32 + slope)), 6);
    store(w, ROUGH_LITERALS + i, shl(min32(rough, all(d, LITERAL_MAX)), LINK_BITS));
  }
  r.firstLiteral = Math.trunc((base - ofNone) / 64) << LINK_BITS;
}

/** Of a table of 32 bytes */
export function lookUp(d: D, w: Uint8Array, table: Int<0, 300000>, index: u32x8): u32x8 {
  "use inline";
  check(w.length >= WORK);
  const first = shuffle(loadBlock(d, w, table), as8(and(add(index, all(d, 0x80808070)), all(d, 0x8080808f))));
  return as32(or(first, shuffle(loadBlock(d, w, table + 16), as8(or(sub(index, all(d, 16)), all(d, 0x80808000))))));
}

/** Where matches do not pay off, that may be because of what was learned from other data. Looks at the bytes before `at`. */
export function forget(d: D, r: Job, at: Position, shift: Int<1, 3>): void {
  const { w, prefix } = r;
  check(w.length >= WORK);
  for (let i = COUNTS; i < COUNTS + OFFSETS + 128; i += 4) store32(w, i, load32(w, i) >>> shift);
  for (const kind of [LITERAL_LENS, MATCH_LENS, OFFSETS] as const) {
    for (let i = 0; i < 4; i++) store32(w, COUNTS + kind + 4 * i, (load32(w, COUNTS + kind + 4 * i) + ((16 << shift) >> i)) >>> 0);
  }
  for (let i = Math.max(at - 512, 0); i < at; i += 3) {
    const place = COUNTS + LITERALS + 4 * prefix[i];
    store32(w, place, (load32(w, place) + 8) >>> 0);
  }
}

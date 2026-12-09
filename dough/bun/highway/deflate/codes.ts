"use dough";
"use on demand";
// From frequencies to codes
import { add, addSaturatedSigned16, and, andNot, as16, as32, as8, at128, bitOf, clz64, ctz64, eq, evenBlocks, floatBits } from "dough";
import { gtSigned, int, load, load16, loadBlock, maxSigned16, minSigned16, mulAdd16, oddBlocks, or, packSigned16, repeat } from "dough";
import { requires, shl, shr, shrSigned, shuffle, splat16, splat8, store, store16, store32, sub, subSaturatedSigned16 } from "dough";
import { topBits, u64, u8x16, widenLow8, wrapU64, xor, zipHigh, zipLow } from "dough";
import { all, all16, bitsOfMask16, halves, onesOfEight, sum } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { iota16 } from "./common.ts";
import { COUNTS, GIVEN, LENS, LITLEN, LOCAL, OFFSET, PRECODE, SET_BITS, SYMBOLS, UNUSED_BEFORE, USED, WORDS, WORK } from "./layout.ts";
import type { Early } from "./layout.ts";

export const MAX_ZEROS = 138;
export type Symbols = Int<0, 511>;

/** In 256ths. The bits of a float are nearly it. */
export function log2(d: D, values: u32x8): u32x8 {
  "use inline";
  const missing = repeat(d, u8x16(3, 9, 14, 17, 20, 21, 22, 22, 21, 20, 18, 16, 13, 10, 6, 2));
  const bits = shrSigned(floatBits(values), 15);
  const top = or(all(d, 0x80808000), and(shr(bits, 4), all(d, 15)));
  return add(sub(bits, all(d, 127 << 8)), as32(shuffle(missing, as8(top))));
}

export function log2OfHalves(d: D, values: u16x16): u16x16 {
  "use inline";
  const even = and(as32(values), all(d, 0xffff)),
    odd = shrSigned(as32(values), 16);
  return as16(or(shl(log2(d, odd), 16), and(log2(d, even), all(d, 0xffff))));
}

export function log2OfTotal(d: D, total: u32): u16x16 {
  "use inline";
  return as16(shuffle(as8(log2(d, all(d, total))), as8(all16(d, 0x0100))));
}

export function clamp(x: u16x16, least: u16x16, most: u16x16): u16x16 {
  "use inline";
  return minSigned16(maxSigned16(least, x), most);
}

function wideSum(d: D, x: u16x16): i32 {
  "use inline";
  return sum(mulAdd16(x, all16(d, 1))) | 0;
}

function narrowSum(d: D, x: u16x16): i16 {
  "use inline";
  return (wideSum(d, x) << 16) >> 16;
}

/** The first of each table is 0. */
export function lookUp(low: u8x32, high: u8x32, indices: u16x16): u16x16 {
  "use inline";
  return as16(or(shuffle(low, as8(indices)), shuffle(high, as8(shl(indices, 8)))));
}

export function storeInterleaved(w: Uint8Array, to: Int<0, 65536>, a: u16x16, b: u16x16): void {
  "use inline";
  requires(w.length >= WORK);
  const low = zipLow(a, b),
    high = zipHigh(a, b);
  store(w, to, evenBlocks(low, high));
  store(w, to + 32, oddBlocks(low, high));
}

const IN_USE = LOCAL;
const IDEAL = IN_USE + 640;
const FRACTIONS = IDEAL + 640;
const MORE = FRACTIONS + 640;
const RANKS = IDEAL;
const FIRSTS = MORE + 640;
const TOLD = FIRSTS + 32;

/** Rounds the ideal lengths at the lowest fraction that makes a code, then shortens those next in line until it is complete. */
function chooseLens(d: D, w: Uint8Array, len: Symbols, total: u32, maxLen: Int<7, 14>, lens: Early): void {
  requires(w.length >= WORK);
  const whole = log2OfTotal(d, total),
    one = all16(d, 1),
    longest = all16(d, maxLen);
  const rounded = (at: Symbols, added: u16x16): u16x16 => shrSigned(addSaturatedSigned16(halves(d, w, IDEAL + 2 * at), added), 8);
  const low = repeat(d, u8x16(0, 0, 0, 0, 0, 0, 0, 128, 64, 32, 16, 8, 4, 2, 1, 0)),
    high = repeat(d, u8x16(0, 32, 16, 8, 4, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0));
  /** Of all codes, in units of what one of 14 bits takes up */
  const share = (some: u16x16): u16x16 => lookUp(low, high, some);
  let least = all16(d, 0);
  for (let i = 0; i < len; i += 16) {
    const bits = subSaturatedSigned16(whole, log2OfHalves(d, halves(d, w, IN_USE + 2 * i)));
    const down = shrSigned(bits, 8);
    const roundedUp = share(clamp(add(down, one), one, longest));
    store(w, IDEAL + 2 * i, bits);
    store(w, FRACTIONS + 2 * i, and(bits, all16(d, 255)));
    store(w, MORE + 2 * i, sub(share(clamp(down, one, longest)), roundedUp));
    least = add(least, roundedUp);
  }
  // The lanes behind the last symbol get the longest codewords.
  const room = (1 << 14) + (((0 - len) & 15) << (14 - maxLen));
  let below = 0,
    left = room - narrowSum(d, least);
  for (let stride = 64; stride >= 16; stride >>= 2) {
    let a = all16(d, 0),
      b = a,
      c = a;
    for (let i = 0; i < len; i += 16) {
      const fractions = halves(d, w, FRACTIONS + 2 * i),
        more = halves(d, w, MORE + 2 * i);
      a = add(a, and(gtSigned(all16(d, below + stride), fractions), more));
      b = add(b, and(gtSigned(all16(d, below + 2 * stride), fractions), more));
      c = add(c, and(gtSigned(all16(d, below + 3 * stride), fractions), more));
    }
    below += stride * (bitOf(narrowSum(d, a) <= left) + bitOf(narrowSum(d, b) <= left) + bitOf(narrowSum(d, c) <= left));
  }
  let added = 256 - 16 - below;
  do {
    added += 16;
    let taken = all16(d, 0);
    for (let i = 0; i < len; i += 16) {
      const some = clamp(rounded(i, all16(d, added)), one, longest);
      store(w, lens + 2 * i, some);
      taken = addSaturatedSigned16(taken, share(some));
    }
    left = room - wideSum(d, taken);
  } while (left < 0);
  for (let less = 32; left !== 0; less = Math.min(4 * less, 1 << 14)) {
    for (let first = 0; first < len; first += 64) {
      let next = 0n;
      for (let i = first; i < Math.min(first + 64, len); i += 16) {
        const some = halves(d, w, lens + 2 * i);
        const isLonger = gtSigned(some, maxSigned16(rounded(i, all16(d, added - less)), one));
        next |= wrapU64(u64(bitsOfMask16(andNot(isLonger, gtSigned(share(some), all16(d, left))))) << u64(i & 63));
      }
      for (; next !== 0n && left !== 0; next &= next - 1n) {
        const at = lens + 2 * (first + ctz64(next));
        const more = 1 << (14 - load16(w, at));
        if (more > left) continue;
        store16(w, at, load16(w, at) - 1);
        left -= more;
      }
    }
  }
}

function reversed(d: D, x: u16x16): u16x16 {
  "use inline";
  const nibbles = repeat(d, u8x16(0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15));
  const low = shuffle(nibbles, and(as8(x), splat8(d, 15))),
    high = shuffle(nibbles, and(as8(shr(x, 4)), splat8(d, 15)));
  const bytes = or(shl(as16(low), 4), as16(high));
  return or(shl(bytes, 8), shr(bytes, 8));
}

export function usedBy(w: Uint8Array, code: Early): Symbols {
  "use inline";
  requires(w.length >= WORK);
  return load16(w, code + USED) & 511;
}

/** What all symbols take */
export function makeCode(d: D, w: Uint8Array, frequencies: Early, count: Int<24, 288>, maxLen: Int<7, 14>, code: Early): u32 {
  "use noinline";
  requires(w.length >= WORK);
  const e = at128(d);
  let first = splat16(e, 0),
    len: Symbols = 0;
  for (let at = 0; at < count; at += 8) {
    const unused = eq(shl(as16(load(e, w, frequencies + 2 * at)), 1), splat16(e, 0));
    const bits = int((topBits(packSigned16(unused, unused)) ^ 255n) & 255n);
    store(w, code + SYMBOLS + 2 * len, add(first, widenLow8(load(e, w, SET_BITS + 8 * bits))));
    first = add(first, splat16(e, 8));
    len = (len + onesOfEight(bits)) & 511;
  }
  // Some decoders refuse a code that is not complete.
  if (len < 2) {
    store16(w, code + SYMBOLS + 2, len === 0 ? 1 : Math.max(load16(w, code + SYMBOLS), 1));
    store16(w, code + SYMBOLS, 0);
    len = 2;
  }
  store16(w, code + USED, len);
  // The last is reserved.
  store(w, code + SYMBOLS + 2 * len, all16(d, count - 1));
  let total = 0;
  for (let at = 0; at < ((len + 7) & ~7); at++) {
    const frequency = load16(w, frequencies + 2 * load16(w, code + SYMBOLS + 2 * at)) & 0x7fff;
    store16(w, IN_USE + 2 * at, frequency);
    total = (total + frequency) | 0;
  }
  store(w, IN_USE + 2 * len, all16(d, 0));
  if (len === 2) store32(w, code + LENS, 0x10001);
  else chooseLens(d, w, len, total >>> 0, maxLen, code + LENS);
  store(w, code + LENS + 2 * len, all16(d, 0));
  // RFC 1951 3.2.2
  let counts = all16(d, 0);
  for (let at = 0; at < ((len + 7) & ~7); at++) {
    const bits = load16(w, code + LENS + 2 * at);
    store(w, code + COUNTS, counts);
    store16(w, RANKS + 2 * at, load16(w, code + COUNTS + 2 * bits));
    counts = sub(counts, eq(iota16(d), all16(d, bits)));
  }
  store(w, code + COUNTS, counts);
  store(w, RANKS + 2 * len, all16(d, 0));
  store(w, FIRSTS, all(d, 0));
  for (let bits = 2, word = 0; bits < 15; bits++) {
    word = (word + load16(w, code + COUNTS + 2 * bits - 2)) << 1;
    w[FIRSTS + bits] = word & 255;
    w[FIRSTS + 16 + bits] = (word >> 8) & 255;
  }
  const low = loadBlock(d, w, FIRSTS),
    high = loadBlock(d, w, FIRSTS + 16);
  let bits = all(d, 0);
  for (let i = 0; i < len; i += 16) {
    const lens = halves(d, w, code + LENS + 2 * i);
    bits = add(bits, mulAdd16(halves(d, w, IN_USE + 2 * i), lens));
    storeInterleaved(w, code + WORDS + 4 * i, lens, reversed(d, add(lookUp(low, high, lens), halves(d, w, RANKS + 2 * i))));
  }
  return sum(bits);
}

const ORDER = [3, 17, 15, 13, 11, 9, 7, 5, 4, 6, 8, 10, 12, 14, 16, 18, 0, 1, 2] as const;

/** Three bits each, in the order of the header */
export function precodeLens(w: Uint8Array): u64 {
  requires(w.length >= WORK);
  let lens = 0n;
  for (let i = 0; i < usedBy(w, PRECODE); i++) {
    lens |= wrapU64(u64(load16(w, PRECODE + LENS + 2 * i)) << u64(3 * ORDER[load16(w, PRECODE + SYMBOLS + 2 * i)]));
  }
  return lens;
}

export function precodeSymbols(lens: u64): Int<4, 22> {
  return Math.trunc((63 - clz64(lens | 512n)) / 3) + 1;
}

/** Only zeros are told in runs. Others would save 0.05 % of a short block. */
export function makeCodes(d: D, w: Uint8Array): u32 {
  requires(w.length >= WORK);
  const bits = makeCode(d, w, GIVEN, 288, 14, LITLEN) + makeCode(d, w, GIVEN + 576, 32, 14, OFFSET);
  let zeros = all16(d, 0),
    runs = zeros,
    longRuns = zeros;
  for (let code = LITLEN; code <= OFFSET; code += OFFSET - LITLEN) {
    store16(w, code + SYMBOLS - 2, 0xffff);
    const used = usedBy(w, code);
    for (let i = 0; i < used; i += 16) {
      const gap = add(halves(d, w, code + SYMBOLS + 2 * i), xor(halves(d, w, code + SYMBOLS + 2 * i - 2), all16(d, 0xffff)));
      const unused = andNot(gap, eq(halves(d, w, code + LENS + 2 * i), all16(d, 0)));
      store(w, code + UNUSED_BEFORE + 2 * i, unused);
      const areTooMany = gtSigned(unused, all16(d, MAX_ZEROS));
      const rest = sub(unused, and(areTooMany, all16(d, MAX_ZEROS)));
      const isRun = gtSigned(rest, all16(d, 2)),
        isLong = gtSigned(rest, all16(d, 10));
      zeros = add(zeros, andNot(rest, isRun));
      runs = sub(runs, andNot(isRun, isLong));
      longRuns = sub(longRuns, add(isLong, areTooMany));
    }
  }
  const short = narrowSum(d, runs) & 0xffff,
    long = narrowSum(d, longRuns) & 0xffff;
  store(w, TOLD, add(halves(d, w, LITLEN + COUNTS), halves(d, w, OFFSET + COUNTS)));
  store(w, TOLD + 32, all16(d, 0));
  store16(w, TOLD, narrowSum(d, zeros) & 0xffff);
  store16(w, TOLD + 34, short);
  store16(w, TOLD + 36, long);
  const header = makeCode(d, w, TOLD, 24, 7, PRECODE) + 3 * short + 7 * long;
  return bits + header + 5 + 5 + 4 + 3 * precodeSymbols(precodeLens(w));
}

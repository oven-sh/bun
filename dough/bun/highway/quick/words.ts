"use dough";
// Replaces literals by words of the static dictionary
import { add, and, andNot, as32, as8, bitOf, check, choose, eq, equalBits, floatBits, gtSigned, int, join, load, load16 } from "dough";
import { load32, max8, min32, min8, mul, or, repeat, requires, shl, shlEach32, shr, shuffle, splat8, store, store16, store32 } from "dough";
import { sub, topBits, u64, u8x16, withLane, xor } from "dough";
import { all, bitsOfMask, four, lowest, widened, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { transposed } from "./emit.ts";
import { appendSetBits } from "./index.ts";
import { ADDRESS_BITS, AROUND, BUCKETS, DICTIONARY, DISTANCES, FIRST, FIRST_FOURS, FORMAT, KEYS, LIST, MAX_WORDS } from "./layout.ts";
import { NEXT_FOUR, OMIT_LAST, PACKED, PATH_ENDS, PATH_START, PREVIOUS, RESULTS, STOPS, TRANSFORMS, VALID, WORD } from "./layout.ts";
import { WORD_COUNT, WORD_ROW_BITS, WORK } from "./layout.ts";
import type { Path, Position, Step } from "./layout.ts";
import { copyMatches, putMatch } from "./repeat.ts";
import type { Quick } from "./state.ts";

const WORD_OFFSETS: Inline<Uint32Array, 32> = new Uint32Array([
  0, 0, 0, 0, 0, 4096, 9216, 21504, 35840, 44032, 53248, 63488, 74752, 87040, 93696, 100864, 104704, 106752, 108928, 113536, 115968, 118528,
  119872, 121280, 122016, 122784, 0, 0, 0, 0, 0, 0,
]);
const POSITIONS = LIST;
const LONG_ONES = PREVIOUS;
const FOLLOWERS = FIRST;

/** What is new, and not in the middle of a word or a character */
function listStarts(d: D, q: Quick, w: Uint8Array, near: Uint8Array, valid: Int<0, 131072>, length: u16): Int<0, 8191> {
  "use inline";
  requires(w.length >= WORK && length + 40 <= near.length);
  const isBelow = (x: u8x32, most: u8): u8x32 => eq(min8(x, splat8(d, most)), x);
  const tooHigh = splat8(d, (q.isBinary ? 0x7e : 0xf4) - 32 + 1);
  let count: Int<0, 8191> = 0;
  for (let i = 0; i < length; i += 32) {
    const here = load(d, near, i + 1),
      before = load(d, near, i);
    const isInWord = and(isBelow(sub(here, splat8(d, 97)), 25), isBelow(sub(or(before, splat8(d, 32)), splat8(d, 97)), 25));
    const above = (j: Int<1, 3>): u8x32 => sub(load(d, near, i + 1 + j), splat8(d, 32));
    const highest = max8(max8(sub(here, splat8(d, 33)), above(1)), max8(above(2), above(3)));
    const never = or(isBelow(sub(here, splat8(d, 0x80)), 0x3f), eq(max8(highest, tooHigh), highest));
    const some = ~int(topBits(or(or(isInWord, never), load(d, w, valid + i))) & 0xffffffffn);
    for (const j of [0, 8, 16, 24] as const) count = (count + appendSetBits(d, w, (some >>> j) & 255, i + j, POSITIONS + 2 * count)) & 8191;
  }
  return count;
}

/** How many of the positions have a word */
function lookUp(d: D, w: Uint8Array, format: Uint8Array, near: Uint8Array, lookedUp: Int<0, 8191>): Step {
  "use inline";
  requires(w.length >= WORK && format.length >= FORMAT);
  // The position above the number of the bucket
  let count: Int<0, 8191> = 0;
  for (let i = 0; i < lookedUp; i++) {
    const position = load16(w, POSITIONS + 2 * i);
    const first = (load32(near, position + 1) | 32) >>> 0;
    const row = (Math.imul(first, 0x1e35a7bd) >>> (32 - WORD_ROW_BITS)) * 8;
    const same = bitsOfMask(eq(words(d, format, FIRST_FOURS + 4 * row), all(d, first))) | 256;
    store32(w, KEYS + 4 * count, ((position << 16) | (row + lowest(same))) >>> 0);
    count = (count + bitOf(same !== 256)) & 8191;
  }
  let found: Step = 0,
    longCount: Step = 0;
  for (let i = 0; i < Math.min(count, MAX_WORDS); i++) {
    const key = load32(w, KEYS + 4 * i);
    const position = key >>> 16,
      bucket = load32(format, BUCKETS + 4 * (key & 8191));
    const first = Math.min(bucket & 16383, WORD_COUNT);
    const theirs = load(d, format, NEXT_FOUR + 4 * first);
    // Zeros stand for what is after the end.
    const same = bitsOfMask(eq(as32(min8(xor(theirs, as8(all(d, load32(near, position + 5)))), theirs)), all(d, 0)));
    const byte = near[position + 1];
    const otherCase = (bucket >>> 24) ^ (0 - ((byte >> 5) & 1));
    const alike = same & ((1 << (bucket >>> 14)) - 1) & ~(otherCase & (0 - bitOf((byte - 65) >>> 0 >= 26)));
    const shortOnes = alike & (-1 << (bucket >>> 19));
    const longest = lowest(alike | 256) & 15,
      other = lowest(shortOnes | 256) & 15;
    store16(w, POSITIONS + 2 * found, position);
    // Whether to change the case, above the word
    const word = (which: Int<0, 15>): i32 => load16(format, PACKED + 2 * (first + which)) | (((otherCase >>> which) & 1) << 16);
    store32(w, KEYS + 4 * found, word(longest) >>> 0);
    store32(w, RESULTS + 4 * found, (word(other) & ((other >> 3) - 1)) >>> 0);
    store16(w, LONG_ONES + 2 * longCount, found);
    longCount = (longCount + bitOf(alike !== shortOnes)) & 4095;
    found = (found + bitOf(alike !== 0)) & 4095;
  }
  for (let i = 0; i < longCount; i++) {
    const j = load16(w, LONG_ONES + 2 * i);
    const longest = load32(w, KEYS + 4 * j),
      result = load32(w, RESULTS + 4 * j);
    const length = longest & 31;
    const spelling = DICTIONARY + Math.min(WORD_OFFSETS[length] + ((longest & 0xffff) >> 5) * length, 122784);
    const same = int(equalBits(load(d, near, load16(w, POSITIONS + 2 * j) + 1), load(d, format, spelling)) & 0xffffffffn);
    const omitted = length - lowest((~(same | 1) | (1 << length)) >>> 0);
    const isBest = bitOf(omitted === 0) | (bitOf(longest < 65536) & bitOf(omitted <= 9) & bitOf(length - omitted > (result & 31) + 1));
    store32(w, RESULTS + 4 * j, isBest !== 0 ? (longest | (omitted << 17)) >>> 0 : result);
  }
  return found;
}

/** Where the result ends in `out`, where it starts at `PATH_START` */
export function addWords(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  begin: Position,
  end: Position,
  path: Path,
  from: Step,
  to: Step,
  out: Path,
): Step {
  "use noinline";
  requires(w.length >= WORK);
  const format = q.format;
  const near = bytes.subarray(begin - 1);
  const length: u16 = end - begin;
  check(format.length >= FORMAT && length + 40 <= near.length && from >= 1);
  // By where the bytes start that were hashed
  const valid = VALID + q.gram(0) - 1;
  for (let i = from; i < to; i++) {
    store32(w, valid + (Math.max(load32(w, path + PATH_ENDS + 4 * i) - begin, 2) & 0xffff) - 4, 0xffffffff);
    store16(w, valid + (Math.max(load32(w, path + 4 * i) - begin, 0) & 0xffff) - 2, 0xffff);
  }
  const lookedUp = listStarts(d, q, w, near, valid, length);
  const found = lookUp(d, w, format, near, lookedUp);
  store32(w, path + PATH_ENDS + 4 * from - 4, q.covered);
  store(w, path + 4 * to, all(d, end));
  store32(w, path + PATH_ENDS + 4 * to, end + 2);
  store32(w, path + PATH_ENDS + 4 * to + 4, end + 2);
  let next = from;
  for (let i = 0; i < found; i++) {
    const result = load32(w, RESULTS + 4 * i),
      position = load16(w, POSITIONS + 2 * i);
    for (let before = 8; before === 8; next = (next + before) & 4095) {
      before = lowest(bitsOfMask(gtSigned(words(d, w, path + 4 * next), all(d, begin + position))) | 256);
    }
    store16(w, FOLLOWERS + 2 * i, next);
    store(w, AROUND + 16 * i, withLane(four(d, w, path + PATH_ENDS + 4 * next - 4), 3, load32(w, path + 4 * next)));
    // With and without a space before, and with and without the byte after
    const every = load32(format, TRANSFORMS + ((result >>> 6) & 1024) + 4 * near[position + 1 + (result & 31)]);
    const whole = near[position] === 32 ? every : Math.imul(every & 0xffff, 0x10001) >>> 0;
    const omitted = result >>> 17;
    store32(w, KEYS + 4 * i, omitted !== 0 ? Math.imul(format[OMIT_LAST + (omitted & 15)], 0x01010101) >>> 0 : whole);
  }
  const n = (value: int): u32x8 => all(d, value);
  const middle = q.positionOf(q.streamOffset + Math.trunc((begin + end) / 2));
  const firstWord = n((middle < u64(q.maxBackward) ? int(middle & 0xffffffffn) : q.maxBackward) + q.firstWord);
  const stops = STOPS + 4;
  store32(w, STOPS, 0);
  for (let i = 0; i < found; i += 8) {
    const result = words(d, w, RESULTS + 4 * i);
    store(w, stops + 4 * i, sub(add(add(widened(d, w, POSITIONS + 2 * i), n(begin)), and(result, n(31))), shr(result, 17)));
  }
  const shortSizes = repeat(d, u8x16(0, 0, 0, 0, 10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8)),
    longSizes = repeat(d, u8x16(7, 7, 8, 7, 7, 6, 6, 5, 5, 0, 0, 0, 0, 0, 0, 0));
  for (let i = ((found + 7) & ~7) - 8; i >= 0; i -= 8) {
    const row = (k: Int<0, 3>): u32x8 => join(d, four(d, w, AROUND + 16 * (i + k)), four(d, w, AROUND + 16 * (i + k + 4)));
    const around = transposed(row(0), row(1), row(2), row(3));
    const free = around[0],
      gapEnd = around[3];
    const result = words(d, w, RESULTS + 4 * i),
      every = words(d, w, KEYS + 4 * i);
    const size = and(result, n(31)),
      low = and(every, n(0xffff)),
      high = shr(every, 16);
    const wordStart = add(widened(d, w, POSITIONS + 2 * i), n(begin)),
      wordStop = words(d, w, stops + 4 * i);
    // A space between two words belongs to the first.
    const follows = eq(add(words(d, w, stops + 4 * i - 4), n(1)), wordStart);
    const hasPrefix = andNot(gtSigned(wordStart, free), or(eq(low, high), follows));
    const both = choose(hasPrefix, high, low);
    const without = and(both, n(255)),
      withSuffix = shr(both, 8);
    const hasSuffix = andNot(gtSigned(gapEnd, wordStop), eq(withSuffix, without));
    const sizeBits = (table: u8x32): u32x8 => and(as32(shuffle(table, as8(and(size, n(15))))), n(255));
    const bits = choose(gtSigned(size, n(15)), sizeBits(longSizes), sizeBits(shortSizes));
    const address = add(shr(and(result, n(0xffff)), 5), shlEach32(d, choose(hasSuffix, withSuffix, without), bits));
    const start = add(wordStart, hasPrefix),
      stop = sub(wordStop, hasSuffix);
    const swallows = gtSigned(add(stop, n(2)), around[1]);
    const gain = add(mul(sub(min32(stop, gapEnd), start), n(q.literalCost)), and(swallows, n(64)));
    const cost = sub(shl(shr(floatBits(shr(add(firstWord, address), 1)), 23), 2), n(126 * 4 - 34));
    const isBad = or(or(gtSigned(free, start), gtSigned(add(stop, n(2)), around[2])), eq(size, n(0)));
    store(w, DISTANCES + 4 * i, and(andNot(gtSigned(gain, cost), isBad), start));
    store(w, stops + 4 * i, stop);
    store(w, RESULTS + 4 * i, or(or(shl(size, ADDRESS_BITS), address), n(WORD)));
    store(w, KEYS + 4 * i, sub(widened(d, w, FOLLOWERS + 2 * i), swallows));
  }
  let used: Step = 0;
  for (let i = 0, free = 1, after: u32 = from; i < found; i++) {
    const fits = bitOf(load32(w, DISTANCES + 4 * i) >= free) & bitOf(load16(w, FOLLOWERS + 2 * i) >= after);
    store16(w, LONG_ONES + 2 * used, i);
    used = (used + fits) & 4095;
    free = fits !== 0 ? load32(w, stops + 4 * i) : free;
    after = fits !== 0 ? load32(w, KEYS + 4 * i) : after;
  }
  store16(w, LONG_ONES + 2 * used, found);
  store16(w, FOLLOWERS + 2 * found, to);
  let written: Step = PATH_START;
  next = from;
  for (let k = 0; k <= used; k++) {
    const i = load16(w, LONG_ONES + 2 * k);
    const before = (load16(w, FOLLOWERS + 2 * i) - next) & 4095;
    copyMatches(d, w, path, next, before, out, written);
    putMatch(w, out, written + before, load32(w, DISTANCES + 4 * i), load32(w, stops + 4 * i), load32(w, RESULTS + 4 * i));
    written = (written + before + 1) & 4095;
    next = load32(w, KEYS + 4 * i) & 4095;
  }
  const credit = q.wordCredit + 16 * used - lookedUp - ((length * q.wordToll) >> 12);
  q.wordCredit = Math.min(Math.max(credit, 0), 1024);
  return written - 1;
}

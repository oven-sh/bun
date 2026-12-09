"use dough";
// What a meta-block is made of: literals, and for each command two symbols and extra bits
import {
  add,
  and,
  andNot,
  as32,
  as8,
  blocksBefore,
  choose,
  eq,
  floatBits,
  gt,
  gtSigned,
  isZero,
  lane,
  load,
  load16,
  load32,
  max32,
  or,
} from "dough";
import {
  permute32,
  pick32,
  repeat,
  requires,
  shl,
  shlEach32,
  shr,
  shrEach32,
  shuffle,
  slide,
  splat32,
  store,
  store32,
  sub,
  u8x16,
} from "dough";
import { withAvx2, withLane } from "dough";
import type { Cpu } from "dough";
import { total } from "../lz/lengths.ts";
import { MOST_MATCHES, Progress } from "../lz/packer.ts";
import type { Count, Frequencies, Repeats } from "../lz/packer.ts";
import { highestSoFar, pick, PICKED } from "../lz/picking.ts";
import { WORD_SHIFT } from "../lz/thorough.ts";
import { EQUAL, FARS, NEXT, TAKEN_FARS, TAKEN_SPANS } from "../lz/work.ts";
import { EXTRA, LEAST, Lengths } from "./format.ts";

const EACH = 4 * MOST_MATCHES + 256;
export const TALLY = PICKED;
/** Where in `Frequencies` the symbol of a command is, and above it that of its distance, times four. There is room for one in front. */
export const SYMBOLS = TALLY + 65536 + 4096 + 64;
/** The extra bits of both lengths, or of the distance, and from bit 27 on how many they are */
export const OF_LENGTHS = SYMBOLS + EACH;
export const OF_DISTANCE = OF_LENGTHS + EACH;
export const INSERTS = OF_DISTANCE + EACH;
export const COPIES = INSERTS + EACH;
export const GATHERED = COPIES + EACH;
export const COMMAND_SYMBOLS = 256;
export const DISTANCE_SYMBOLS = 960;
export const NO_DISTANCE = 1024;
/** Where they are if there are several codes for them */
export const GROUPED_DISTANCES = 1088;
/** In place of the extra bits of lengths, if they may be too many */
export const LONG = 0xf8000000;
/** A short code has this added, where others have the distance */
const SHORT = 0x80000000;
const FAR = (1 << 25) - 1;
const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) NUMBERS[i] = i;
/** By an eighth of the code for the insert length times four, plus that of the code for the copy length */
export const CELLS: Inline<Uint8Array, 16> = new Uint8Array([2, 3, 6, 0, 4, 5, 8, 0, 7, 9, 10, 0, 0, 0, 0, 0]);

/** By the difference from the last distance plus 3, and from the one before */
const CLOSE: Inline<Uint8Array, 16> = new Uint8Array([8, 6, 4, 0, 5, 7, 9, 0, 14, 12, 10, 0, 11, 13, 15, 0]);

export function codeOf(kind: Lengths, length: u32): Int<0, 23> {
  let code: Int<0, 23> = 23;
  while (code > 0 && LEAST[kind + code] > length) code--;
  return code;
}

export function extraBitsOfCopy(length: u32): u8 {
  return EXTRA[Lengths.Copy + codeOf(Lengths.Copy, length)];
}

/** It says how many extra bits that takes. */
function putOne(work: Uint8Array, at: Count, inserts: u32, copies: u32, distance: u32): int {
  requires(work.length >= GATHERED);
  const insert = codeOf(Lengths.Insert, inserts),
    copy = codeOf(Lengths.Copy, copies);
  const isImplied = distance === SHORT && insert < 8 && copy < 16;
  const command = 64 * (isImplied ? copy >> 3 : CELLS[4 * (insert >> 3) + (copy >> 3)]) + 8 * (insert & 7) + (copy & 7);
  const bits = distance >= SHORT ? 0 : 30 - Math.clz32(distance + 3);
  const top = (distance + 3) >>> bits;
  const symbol = isImplied ? NO_DISTANCE : DISTANCE_SYMBOLS + (distance >= SHORT ? distance - SHORT : 12 + 2 * bits + top);
  store32(work, SYMBOLS + 4 * at, (((COMMAND_SYMBOLS + command) << 2) | (symbol << 18)) >>> 0);
  store32(work, OF_LENGTHS + 4 * at, LONG);
  store32(work, OF_DISTANCE + 4 * at, bits === 0 ? 0 : ((distance + 3 - (top << bits)) | (bits << 27)) >>> 0);
  store32(work, INSERTS + 4 * at, inserts);
  store32(work, COPIES + 4 * at, copies);
  return EXTRA[insert] + EXTRA[Lengths.Copy + copy] + bits;
}

/** The same for the numbers that `number` has left */
function encode<W extends Width>(d: Cpu<W>, work: Uint8Array, taken: Int<0, 8191>, first: Count): int {
  requires(work.length >= GATHERED);
  const more = withAvx2(d);
  const all = (x: u32): U32<W> => splat32(d, x);
  const highest = (v: U32<W>): U32<W> => sub(shr(floatBits(v), 23), all(128));
  let sum = all(0);
  let bits = 0;
  for (let i = 0; i < taken; i += d.bytes >> 2) {
    const inserts = as32(load(d, work, FARS + 4 * i)),
      copies = as32(load(d, work, NEXT + 4 * (i & 4095))),
      distance = as32(load(d, work, EQUAL + 4 * i));
    const isThere = gt(all(taken), add(load(d, NUMBERS, 0), all(i)));
    if (more === null || !isZero(and(or(gt(inserts, all(129)), gt(copies, all(133))), isThere))) {
      for (let k = i; k < i + (d.bytes >> 2) && k < taken; k++) {
        bits += putOne(
          work,
          (first + k) & 32767,
          load32(work, FARS + 4 * k),
          load32(work, NEXT + 4 * (k & 4095)),
          load32(work, EQUAL + 4 * k),
        );
      }
      continue;
    }
    const ofInsert = highest(sub(max32(inserts, all(4)), all(2))),
      ofCopy = highest(sub(max32(copies, all(8)), all(6)));
    const insertTop = shrEach32(more, add(inserts, all(62)), ofInsert),
      copyTop = shrEach32(more, add(copies, all(58)), ofCopy);
    // 64 has been added so as not to get below zero.
    const insert = sub(add(add(insertTop, shl(ofInsert, 1)), all(2)), shrEach32(more, all(64), ofInsert));
    const copy = sub(add(add(copyTop, shl(ofCopy, 1)), all(4)), shrEach32(more, all(64), ofCopy));
    const insertRest = sub(add(inserts, all(62)), shlEach32(more, insertTop, ofInsert)),
      copyRest = sub(add(copies, all(58)), shlEach32(more, copyTop, ofCopy));
    const isShort = gtSigned(all(0), distance);
    const isImplied = andNot(eq(distance, all(SHORT)), or(gt(insert, all(7)), gt(copy, all(15))));
    const cells = repeat(d, u8x16(2, 3, 6, 0, 4, 5, 8, 0, 7, 9, 10, 0, 0, 0, 0, 0));
    const cell = as32(shuffle(cells, as8(or(add(shl(shr(insert, 3), 2), shr(copy, 3)), all(0x80808000)))));
    const command = add(shl(choose(isImplied, shr(copy, 3), cell), 6), add(shl(and(insert, all(7)), 3), and(copy, all(7))));
    const raised = add(distance, all(3));
    const ofDistance = andNot(highest(raised), isShort);
    const top = shrEach32(more, raised, ofDistance);
    const symbol = choose(isImplied, all(64), choose(isShort, and(distance, all(15)), add(add(shl(ofDistance, 1), top), all(12))));
    const ofLengths = add(ofInsert, ofCopy);
    const to = 4 * ((first + i) & 32767);
    store(work, SYMBOLS + to, add(or(shl(command, 2), shl(symbol, 18)), all((COMMAND_SYMBOLS << 2) | (DISTANCE_SYMBOLS << 18))));
    store(work, OF_LENGTHS + to, or(or(insertRest, shlEach32(more, copyRest, ofInsert)), shl(ofLengths, 27)));
    store(work, OF_DISTANCE + to, or(sub(raised, shlEach32(more, top, ofDistance)), shl(ofDistance, 27)));
    store(work, INSERTS + to, inserts);
    store(work, COPIES + to, copies);
    sum = add(sum, and(add(ofLengths, ofDistance), isThere));
  }
  return bits + total(d, sum);
}

/** How many literals there are in front of each match, how long it is, and its distance or a short code */
function number<W extends Width, A extends Exact<boolean>>(
  d: Cpu<W>,
  usesMore: A,
  work: Uint8Array,
  taken: Int<1, 8191>,
  extra: u32,
  sofar: Progress,
): Repeats {
  requires(work.length >= GATHERED);
  const all = (x: u32): U32<W> => splat32(d, x);
  const more = withAvx2(d);
  const ranks = shl(add(load(d, NUMBERS, 0), all(1)), 25);
  const later = (before: U32<W>, v: U32<W>): U32<W> => as32(slide(blocksBefore(as8(before), as8(v)), as8(v), 12));
  // In each lane, the last one so far that has changed
  const latest = (v: U32<W>, isKept: U32<W>, before: U32<W>): U32<W> =>
    and(max32(highestSoFar(d, andNot(or(v, ranks), isKept)), before), all(FAR));
  const last = (v: U32<W>): U32<W> => (more === null ? pick32(v, 3, 3, 3, 3) : permute32(more, v, all((d.bytes >> 2) - 1)));
  let earlier = withLane(all(0), 0, sofar.run);
  let second = all(sofar.repeats[1]),
    third = all(sofar.repeats[2]);
  const end = load32(work, TAKEN_FARS + 4 * taken - 4);
  // What is behind the last changes nothing.
  store(work, TAKEN_FARS + 4 * taken, all(end));
  for (let i = 0; i < taken; i += d.bytes >> 2) {
    const spans = as32(load(d, work, TAKEN_SPANS + 4 * i));
    const far = as32(load(d, work, TAKEN_FARS + 4 * i));
    const before = as32(load(d, work, TAKEN_FARS + 4 * i - 4));
    const isFirst = eq(far, before);
    let distance = far;
    if (usesMore) {
      const secondThen = latest(before, isFirst, second);
      const seconds = later(second, secondThen);
      const thirdThen = latest(seconds, isFirst, third);
      // By the difference from the last plus 3
      const apart = add(sub(far, before), all(3));
      const near = as32(shuffle(repeat(d, u8x16(8, 6, 4, 0, 5, 7, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0)), as8(or(apart, all(0x80808000)))));
      distance = choose(gt(all(7), apart), or(near, all(SHORT)), distance);
      distance = choose(eq(far, seconds), all(SHORT + 1), choose(eq(far, later(third, thirdThen)), all(SHORT + 2), distance));
      second = last(secondThen);
      third = last(thirdThen);
    }
    store(work, FARS + 4 * i, add(sub(shr(spans, 16), and(as32(load(d, work, TAKEN_SPANS + 4 * i - 4)), all(0xffff))), earlier));
    store(work, NEXT + 4 * (i & 4095), sub(and(spans, all(0xffff)), shr(spans, 16)));
    store(work, EQUAL + 4 * i, choose(isFirst, all(SHORT), distance));
    earlier = all(0);
  }
  const longest = NEXT + 4 * ((taken - 1) & 4095);
  store32(work, longest, (load32(work, longest) + extra) >>> 0);
  return usesMore ? [end, lane(second, 0), lane(third, 0), 0] : [end, FAR, FAR, 0];
}

/** The same with all short codes, and words */
function numberAll(work: Uint8Array, taken: Int<1, 8191>, extra: u32, sofar: Progress): Repeats {
  requires(work.length >= GATHERED);
  let [last, second, third, fourth] = sofar.repeats;
  for (let i = 0; i < taken; i++) {
    const start = load16(work, TAKEN_SPANS + 4 * i + 2),
      far = load32(work, TAKEN_FARS + 4 * i);
    const isWord = far >= 1 << WORD_SHIFT;
    const close = (to: u32, from: Int<0, 8>): u8 => CLOSE[from + Math.min((far - to + 3) >>> 0, 7)];
    const code = far === last ? 0 : far === second ? 1 : far === third ? 2 : far === fourth ? 3 : close(last, 0) || close(second, 8) || 16;
    const copies = load16(work, TAKEN_SPANS + 4 * i) - start + (i + 1 === taken ? extra : 0);
    store32(work, FARS + 4 * i, (start - load16(work, TAKEN_SPANS + 4 * i - 4) + (i === 0 ? sofar.run : 0)) >>> 0);
    store32(work, NEXT + 4 * (i & 4095), isWord ? far >>> WORD_SHIFT : copies >>> 0);
    store32(work, EQUAL + 4 * i, code < 16 ? (SHORT + code) >>> 0 : far & ((1 << WORD_SHIFT) - 1));
    if (code === 0 || isWord) continue;
    fourth = third;
    third = second;
    second = last;
    last = far;
  }
  return [last, second, third, fourth];
}

/** See `Packer`. Of the short codes, it uses the first, more or all. */
export function gather<W extends Width>(
  d: Cpu<W>,
  bytes: Uint8Array,
  work: Uint8Array,
  from: u16,
  to: u16,
  taken: Int<0, 8191>,
  extra: u32,
  inMatches: int,
  sofar: Progress,
  usesMore: boolean,
  usesAll: boolean,
  inContext: boolean,
): Progress {
  requires(work.length >= GATHERED);
  const matched = taken > 0 ? load16(work, TAKEN_SPANS + 4 * taken - 4) : from;
  const end = Math.max(to, matched);
  store32(work, TAKEN_SPANS - 4, from);
  store32(work, TAKEN_FARS - 4, sofar.repeats[0]);
  const repeats =
    taken === 0
      ? sofar.repeats
      : usesAll
        ? numberAll(work, taken, extra, sofar)
        : usesMore
          ? number(d, true, work, taken, extra, sofar)
          : number(d, false, work, taken, extra, sofar);
  const extraBits = sofar.extraBits + encode(d, work, taken, sofar.matches);
  const literals = pick(d, bytes, work, from, end, taken, inMatches, sofar.literals, inContext);
  return new Progress(
    (sofar.matches + taken) & 32767,
    literals,
    Math.min((taken > 0 ? 0 : sofar.run) + end - matched, literals),
    extraBits,
    repeats,
  );
}

/** A command for the literals at the end, of which the copy does not count. It says how many extra bits that takes. */
export function putLast(work: Uint8Array, block: Progress, frequencies: Frequencies): int {
  requires(work.length >= GATHERED);
  const bits = putOne(work, block.matches, block.run, 4, SHORT);
  const symbol = load16(work, SYMBOLS + 4 * block.matches);
  store32(work, SYMBOLS + 4 * block.matches, symbol | (NO_DISTANCE << 18));
  frequencies[(symbol >> 2) & 1023]++;
  return bits;
}

export function count<W extends Width>(d: Cpu<W>, work: Uint8Array, from: Count, to: Count, into: Frequencies): void {
  requires(work.length >= GATHERED && into.length >= 1024);
  const tally = (at: u16): void => store32(work, TALLY + at, (load32(work, TALLY + at) + 1) >>> 0);
  for (let i = 1024; i < 4096; i += d.bytes) store(work, TALLY + i, splat32(d, 0));
  const last: int = SYMBOLS + 4 * to;
  for (let at: int = SYMBOLS + 4 * from; at + 4 <= last; at += 4) {
    tally(load16(work, at));
    tally(load16(work, at + 2));
  }
  for (let i = 256; i < 1024; i += d.bytes >> 2) store(into, i, as32(load(d, work, TALLY + 4 * i)));
}

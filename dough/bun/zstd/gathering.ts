"use dough";
"use on demand";
// What a block is made of: literals, and for each sequence three symbols and extra bits
import {
  add,
  and,
  andNot,
  as32,
  as8,
  at128,
  blocksBefore,
  choose,
  eq,
  floatBits,
  gt,
  int,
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
  u64,
} from "dough";
import { withAvx2, withLane, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { total } from "../lz/lengths.ts";
import { MOST_MATCHES, Progress } from "../lz/packer.ts";
import type { Count, Frequencies, Repeats } from "../lz/packer.ts";
import { highestSoFar, pick, PICKED } from "../lz/picking.ts";
import { EQUAL, FARS, NEXT, TAKEN_FARS, TAKEN_SPANS } from "../lz/work.ts";

/** Rows and cells, see `buildCells` */
export const TABLES = PICKED;
const TALLY = TABLES + 32768;
/** From the lowest byte: those of the three kinds, each 64 above the one before, and the number of extra bits */
export const SYMBOLS = TALLY + 2048;
export const LOW = SYMBOLS + 4 * MOST_MATCHES + 128;
export const HIGH = LOW + 4 * MOST_MATCHES + 128;
export const STATES = HIGH + 4 * MOST_MATCHES + 128;
export const PER_STATE = 2 * MOST_MATCHES + 128;
export const ROWS = STATES + 3 * PER_STATE;
export const ALL = ROWS + 8 * MOST_MATCHES + 256;
/** No match is as far away. */
const FAR = (1 << 25) - 1;

const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) NUMBERS[i] = i;
/** By an eighth of a number of literals, and of the length of a match less 3: how many extra bits it has, and what is added to the rest */
const SMALL: Inline<Uint8Array, 64> = new Uint8Array(64);
SMALL.set([0, 0, 1, 2, 3, 3, 4, 4], 0);
SMALL.set([0, 0, 8, 14, 18, 18, 21, 21], 16);
SMALL.set([0, 0, 0, 0, 1, 2, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5], 32);
SMALL.set([0, 0, 0, 0, 16, 26, 32, 32, 36, 36, 36, 36, 39, 39, 39, 39], 48);

export function extraBitsOfMatch(length: int): u8 {
  return length >= 131 ? 31 - Math.clz32(length - 3) : SMALL[32 + (Math.max(length - 3, 0) >> 3)];
}

/** It says how many extra bits that takes. */
function putOne(work: Uint8Array, at: Count, literals: u32, match: u32, offset: u32): int {
  requires(work.length >= ALL);
  const ofLiterals = literals >= 64 ? 31 - Math.clz32(literals) : SMALL[literals >> 3];
  const ofMatch = extraBitsOfMatch(match + 3);
  const ofOffset = 31 - Math.clz32(offset);
  const first = (literals >>> ofLiterals) + (literals >= 64 ? ofLiterals + 18 : SMALL[16 + (literals >> 3)]);
  const last = (match >>> ofMatch) + (match >= 128 ? ofMatch + 35 : SMALL[48 + (match >> 3)]);
  const below = (n: u32, bits: int): u64 => u64(n) & ((1n << u64(bits & 31)) - 1n);
  const lengths = below(literals, ofLiterals) | wrapU64(below(match, ofMatch) << u64(ofLiterals & 31));
  const extra = lengths | wrapU64(below(offset, ofOffset) << u64((ofLiterals + ofMatch) & 63));
  store32(
    work,
    SYMBOLS + 4 * at,
    (first | ((64 + ofOffset) << 8) | ((128 + last) << 16) | ((ofLiterals + ofMatch + ofOffset) << 24)) >>> 0,
  );
  store32(work, LOW + 4 * at, int(extra & 0xffffffffn));
  store32(work, HIGH + 4 * at, int(extra >> 32n));
  return ofLiterals + ofMatch + ofOffset;
}

/** The same for the numbers that `number` has left */
function encode<W extends Width>(d: Cpu<W>, work: Uint8Array, taken: Int<0, 8191>, first: Count): int {
  requires(work.length >= ALL);
  const more = withAvx2(d);
  if (more === null) {
    let bits = 0;
    for (let i = 0; i < taken; i++)
      bits += putOne(
        work,
        (first + i) & 32767,
        load32(work, FARS + 4 * i),
        load32(work, NEXT + 4 * (i & 4095)),
        load32(work, EQUAL + 4 * i),
      );
    return bits;
  }
  const all = (x: u32): U32<W> => splat32(d, x);
  const table = (at: Int<0, 48>): U8<W> => repeat(d, load(at128(d), SMALL, at));
  const highest = (v: U32<W>): U32<W> => sub(shr(floatBits(v), 23), all(127));
  let sum = all(0);
  for (let i = 0; i < taken; i += d.bytes >> 2) {
    const literals = as32(load(d, work, FARS + 4 * i)),
      match = as32(load(d, work, NEXT + 4 * (i & 4095))),
      offset = as32(load(d, work, EQUAL + 4 * i));
    const areMany = gt(literals, all(63)),
      isLong = gt(match, all(127));
    const few = as8(or(shr(literals, 3), all(0x80808000))),
      short = as8(or(shr(match, 3), all(0x80808000)));
    const ofLiterals = choose(areMany, highest(literals), as32(shuffle(table(0), few)));
    const ofMatch = choose(isLong, highest(match), as32(shuffle(table(32), short)));
    const ofOffset = highest(offset);
    const topOfLiterals = shrEach32(more, literals, ofLiterals),
      topOfMatch = shrEach32(more, match, ofMatch);
    const one = add(topOfLiterals, choose(areMany, add(ofLiterals, all(18)), as32(shuffle(table(16), few))));
    const other = add(topOfMatch, choose(isLong, add(ofMatch, all(35)), as32(shuffle(table(48), short))));
    const ofLengths = add(ofLiterals, ofMatch);
    const count = add(ofLengths, ofOffset);
    const lengths = or(
      sub(literals, shlEach32(more, topOfLiterals, ofLiterals)),
      shlEach32(more, sub(match, shlEach32(more, topOfMatch, ofMatch)), ofLiterals),
    );
    const rest = sub(offset, shlEach32(more, all(1), ofOffset));
    const to = 4 * ((first + i) & 32767);
    store(work, SYMBOLS + to, add(add(or(one, shl(ofOffset, 8)), or(shl(other, 16), shl(count, 24))), all(0x804000)));
    store(work, LOW + to, or(lengths, shlEach32(more, rest, ofLengths)));
    store(work, HIGH + to, shrEach32(more, rest, sub(all(32), ofLengths)));
    sum = add(sum, and(count, gt(all(taken), add(load(d, NUMBERS, 0), all(i)))));
  }
  return total(d, sum);
}

/** How many literals there are in front of each match, how long it is less 3, and its offset as the format has it */
function number<W extends Width, A extends Exact<boolean>>(
  d: Cpu<W>,
  usesAll: A,
  work: Uint8Array,
  taken: Int<1, 8191>,
  extra: u32,
  sofar: Progress,
): Repeats {
  requires(work.length >= ALL);
  const all = (x: u32): U32<W> => splat32(d, x);
  const more = withAvx2(d);
  const ranks = shl(add(load(d, NUMBERS, 0), all(1)), 25);
  const later = (before: U32<W>, v: U32<W>): U32<W> => as32(slide(blocksBefore(as8(before), as8(v)), as8(v), 12));
  // In each lane, the last one so far that has changed
  const latest = (v: U32<W>, isKept: U32<W>, before: U32<W>): U32<W> =>
    and(max32(highestSoFar(d, andNot(or(v, ranks), isKept)), before), all(FAR));
  const last = (v: U32<W>): U32<W> => (more === null ? pick32(v, 3, 3, 3, 3) : permute32(more, v, all((d.bytes >> 2) - 1)));
  let earlier = withLane(all(0), 0, sofar.run);
  let second = all(Math.min(sofar.repeats[1], FAR)),
    third = all(Math.min(sofar.repeats[2], FAR));
  const end = load32(work, TAKEN_FARS + 4 * taken - 4);
  // What is behind the last changes nothing.
  store(work, TAKEN_FARS + 4 * taken, all(end));
  store(work, TAKEN_SPANS + 4 * taken, all(0xffff0000));
  for (let i = 0; i < taken; i += d.bytes >> 2) {
    const spans = as32(load(d, work, TAKEN_SPANS + 4 * i));
    const far = as32(load(d, work, TAKEN_FARS + 4 * i));
    const before = as32(load(d, work, TAKEN_FARS + 4 * i - 4));
    const literals = add(sub(shr(spans, 16), and(as32(load(d, work, TAKEN_SPANS + 4 * i - 4)), all(0xffff))), earlier);
    const areNone = eq(literals, all(0));
    const isFirst = andNot(eq(far, before), areNone);
    let offset = add(far, all(3));
    if (usesAll) {
      const secondThen = latest(before, isFirst, second);
      const seconds = later(second, secondThen);
      const isSecond = eq(far, seconds);
      const thirdThen = latest(seconds, or(isFirst, isSecond), third);
      offset = choose(isSecond, add(areNone, all(2)), choose(eq(far, later(third, thirdThen)), add(areNone, all(3)), offset));
      second = last(secondThen);
      third = last(thirdThen);
    }
    store(work, FARS + 4 * i, literals);
    store(work, NEXT + 4 * (i & 4095), sub(sub(and(spans, all(0xffff)), shr(spans, 16)), all(3)));
    store(work, EQUAL + 4 * i, choose(isFirst, all(1), offset));
    earlier = all(0);
  }
  const longest = NEXT + 4 * ((taken - 1) & 4095);
  store32(work, longest, (load32(work, longest) + extra) >>> 0);
  if (usesAll) return [end, lane(second, 0), lane(third, 0), 0];
  let i = taken - 1;
  while (i >= 0 && load32(work, EQUAL + 4 * i) === 1) i--;
  let k = i - 1;
  while (k >= 0 && load32(work, EQUAL + 4 * k) === 1) k--;
  const [, one, other] = sofar.repeats;
  return [end, i < 0 ? one : load32(work, TAKEN_FARS + 4 * i - 4), i < 0 ? other : k < 0 ? one : load32(work, TAKEN_FARS + 4 * k - 4), 0];
}

/** See `Packer`. Of the repeats, it uses all or the first. */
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
  usesAll: boolean,
): Progress {
  requires(work.length >= ALL);
  const matched = taken > 0 ? load16(work, TAKEN_SPANS + 4 * taken - 4) : from;
  const end = Math.max(to, matched);
  store32(work, TAKEN_SPANS - 4, from);
  store32(work, TAKEN_FARS - 4, Math.min(sofar.repeats[0], FAR));
  const repeats =
    taken === 0 ? sofar.repeats : usesAll ? number(d, true, work, taken, extra, sofar) : number(d, false, work, taken, extra, sofar);
  const extraBits = sofar.extraBits + encode(d, work, taken, sofar.matches);
  const literals = pick(d, bytes, work, from, end, taken, inMatches, sofar.literals, false);
  return new Progress(
    (sofar.matches + taken) & 32767,
    literals,
    Math.min((taken > 0 ? 0 : sofar.run) + end - matched, literals),
    extraBits,
    repeats,
  );
}

export function count<W extends Width>(d: Cpu<W>, work: Uint8Array, from: Count, to: Count, into: Frequencies): void {
  requires(work.length >= ALL && into.length >= 1024);
  const tally = (table: Int<0, 1>, symbol: u8): void => {
    const at = TALLY + 1024 * table + 4 * symbol;
    store32(work, at, (load32(work, at) + 1) >>> 0);
  };
  for (let i = 0; i < 2048; i += d.bytes) store(work, TALLY + i, splat32(d, 0));
  let at: int = SYMBOLS + 4 * from;
  const last: int = SYMBOLS + 4 * to;
  for (; at + 8 <= last; at += 8) for (const i of [0, 1, 2, 4, 5, 6] as const) tally(i >> 2, work[at + i]);
  if (at + 4 <= last) for (const i of [0, 1, 2] as const) tally(0, work[at + i]);
  for (let i = 0; i < 192; i += d.bytes >> 2)
    store(into, 256 + i, add(as32(load(d, work, TALLY + 4 * i)), as32(load(d, work, TALLY + 1024 + 4 * i))));
}

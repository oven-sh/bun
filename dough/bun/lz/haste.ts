"use dough";
"use on demand";
// Finds what has come before in less time: the content picks the positions that are looked up. From highway_zstd_stages.cpp
import {
  add,
  addSaturated,
  and,
  andNot,
  as32,
  as64,
  as8,
  at128,
  blocksBefore,
  check,
  choose,
  compress,
  eq,
  equalBits,
  floatBits,
  gt,
} from "dough";
import {
  gtSigned,
  int,
  isInside,
  load,
  load16,
  load32,
  max32,
  min32,
  min8,
  mul,
  or,
  permute8,
  permute8x2,
  pick32,
  popcount64,
} from "dough";
import {
  requires,
  shl,
  shr,
  simd512,
  slide,
  splat16,
  splat32,
  splat64,
  splat8,
  store,
  store16,
  store32,
  store64,
  sub,
  topBits32,
} from "dough";
import { u64, unzip64, withAvx512, wrapU64, xor, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import { lowBits, squeeze32 } from "../simd/squeeze.ts";
import { useful } from "./choice.ts";
import { endOfMatch } from "./comparing.ts";
import { ODD, SLOTS, TAG } from "./finder.ts";
import type { Finder } from "./finder.ts";
import { BATCH, EQUAL, FARS, MOST_MATCHES, NEAR, NEWS_AT, NEWS_FAR, ORIGIN, SPANS, WORK } from "./work.ts";

const RANKS = SPANS;
const PICKS = NEWS_AT;
const PLACES = EQUAL;
const ENTRIES = FARS;
const FORMER = SPANS;
/** Twice as long as others */
const SAME = EQUAL;
/** The rank of a position is that of the byte so far behind it, so that what decides is mostly part of the string that is looked up. */
const LATER = 2;
/** How many bytes are compared in front of a position, and from it on */
const BEFORE = 16;
const AFTER = 48;
type Count = Int<0, 8320>;

const NUMBERS: Inline<Uint8Array, 64> = new Uint8Array(64);
const WORDS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 64; i++) NUMBERS[i] = i;
for (let i = 0; i < 16; i++) WORDS[i] = i;
const EVEN: Inline<Uint8Array, 64> = new Uint8Array(64);
for (let i = 0; i < 64; i++) EVEN[i] = 2 * (i & 60) + (i & 3);
/** For each 8 bits, the numbers of those that are set */
const SET_BITS: Inline<Uint16Array, 2048> = new Uint16Array(2048);
for (let bits = 0; bits < 256; bits++) for (let i = 0, n = 8 * bits; i < 8; i++) if (((bits >> i) & 1) !== 0) SET_BITS[n++ & 2047] = i;

function rank<W extends Width>(d: Cpu<W>, bytes: Uint8Array, work: Uint8Array, base: usize, limit: Int<0, 8704>): void {
  "use noinline";
  requires(work.length >= WORK);
  for (let i = 0; i < limit + 64 && base + i + d.bytes < bytes.length; i += d.bytes) {
    const some = load(d, bytes, base + i);
    store(work, NEAR + i, some);
    store(work, RANKS + i, xor(sub(some, load(d, bytes, base + i + 1)), splat8(d, 128)));
  }
}

/** A bit for each position from `at` on that has the lowest rank around */
function lowest<W extends Width>(d: Cpu<W>, radius: Int<0, 3>, work: Uint8Array, at: Int<0, 8320>): u64 {
  "use inline";
  check(work.length >= WORK);
  if (radius === 0) return lowBits(d.bytes);
  const middle = load(d, work, RANKS + LATER + at);
  let left = load(d, work, RANKS + LATER + at - 1),
    right = load(d, work, RANKS + LATER + at + 1);
  for (const far of [2, 3] as const) {
    if (far > radius) break;
    left = min8(left, load(d, work, RANKS + LATER + at - far));
    right = min8(right, load(d, work, RANKS + LATER + at + far));
  }
  // Where all are the same, some win.
  const raised = addSaturated(middle, as8(splat64(d, 0x0101010101010100n)));
  return equalBits(min8(left, raised), raised) & equalBits(min8(middle, right), middle);
}

/** Lists their slots and what goes there, for as many bytes at a time as have sixteen of them at most */
function pickMany<R extends Exact<int>>(d: Cpu<512, "avx2" | "avx512">, radius: R, f: Finder, work: Uint8Array, last: Int<0, 8256>): Count {
  "use noinline";
  requires(work.length >= WORK);
  const step = 16 * radius + 16;
  const { bits, lengths } = f;
  const numbers = load(d, NUMBERS, 0),
    fourTimes = as8(mul(load(d, WORDS, 0), splat32(d, 0x01010101)));
  const heads = as8(splat32(d, 0x03020100)),
    tails = add(heads, splat8(d, (lengths[0] - 4) & 7));
  let stamps = splat32(d, (f.stamp + f.base + ORIGIN) >>> 0);
  let count = 0;
  for (let at = ORIGIN; at < last && count < BATCH; at += step) {
    const wins = lowest(d, radius, work, at) & lowBits(step);
    const picked = compress(d, numbers, wins);
    const starts = permute8(d, picked, fourTimes);
    const some = load(d, work, NEAR + at),
      more = load(d, work, NEAR + at + 64);
    const gram = add(
      mul(as32(permute8x2(d, some, more, add(starts, tails))), splat32(d, ODD)),
      as32(permute8x2(d, some, more, add(starts, heads))),
    );
    const hash = mul(gram, splat32(d, ODD));
    store(work, PLACES + 4 * count, shr(hash, (32 - bits) & 31));
    store(work, ENTRIES + 4 * count, add(and(shl(hash, bits), splat32(d, TAG)), add(stamps, shr(as32(starts), 24))));
    stamps = add(stamps, splat32(d, step));
    count += Math.min(popcount64(wins), 16);
  }
  return count;
}

function pick<W extends Width, R extends Exact<int>>(d: Cpu<W>, radius: R, f: Finder, work: Uint8Array, last: Int<0, 8256>): Count {
  "use noinline";
  requires(work.length >= WORK);
  let count = 0;
  for (let at = ORIGIN; at < last && count < BATCH; at += d.bytes) {
    const wins = lowest(d, radius, work, at);
    for (const part of [0, 8, 16, 24] as const) {
      if (part >= d.bytes) break;
      const some = (wins >> u64(part)) & 255n;
      store(work, PICKS + 2 * count, add(load(at128(d), SET_BITS, 8 * int(some)), splat16(at128(d), at + part)));
      count += popcount64(some) & 15;
    }
  }
  const bits = f.bits,
    tail = (f.lengths[0] - 4) & 7,
    origin = (f.stamp + f.base) >>> 0;
  for (let i = 0; i < count; i++) {
    const at = load16(work, PICKS + 2 * i);
    const hash = Math.imul((Math.imul(load32(work, NEAR + at + tail), ODD) + load32(work, NEAR + at)) | 0, ODD);
    store32(work, PLACES + 4 * i, hash >>> ((32 - bits) & 31));
    store32(work, ENTRIES + 4 * i, ((((hash << bits) & TAG) >>> 0) + origin + at) >>> 0);
  }
  return count;
}

/** Puts them in the table, and notes what has been there. */
function exchange(f: Finder, work: Uint8Array, count: Count): void {
  "use noinline";
  const table = f.tables.subarray(0);
  check(work.length >= WORK && table.length >= SLOTS);
  for (let i = 0; i < count; i++) {
    const slot = load16(work, PLACES + 4 * i);
    store32(work, FORMER + 4 * i, table[slot]);
    table[slot] = load32(work, ENTRIES + 4 * i);
  }
}

/** Keeps those that are within reach, and another distance away than the one before, with where to compare them with. */
function filter<W extends Width>(d: Cpu<W>, f: Finder, work: Uint8Array, count: Count, oldest: usize): Int<0, 8000> {
  "use noinline";
  requires(work.length >= WORK);
  const all = (x: u32): U32<W> => splat32(d, x);
  const origin = all((f.stamp + f.base) >>> 0),
    behind = all(Math.min(f.base - oldest, 1 << 30) >>> 0),
    window = all(f.window);
  const there = all((f.base - BEFORE) >>> 0);
  let before = all(0);
  let kept = 0;
  store(work, ENTRIES + 4 * count, origin);
  store(work, FORMER + 4 * count, origin);
  for (let i = 0; i < count && kept < MOST_MATCHES - 16; i += d.bytes >> 2) {
    const entries = as32(load(d, work, ENTRIES + 4 * i));
    const at = and(sub(entries, origin), all(0xffff)),
      far = sub(entries, as32(load(d, work, FORMER + 4 * i)));
    const isNear = gt(min32(window, add(at, behind)), sub(far, all(1)));
    const fresh = topBits32(andNot(isNear, eq(far, as32(slide(blocksBefore(as8(before), as8(far)), as8(far), 12)))));
    squeeze32(d, at, fresh, work, NEWS_AT + 4 * kept);
    squeeze32(d, sub(add(at, there), far), fresh, work, NEWS_FAR + 4 * kept);
    kept += Math.min(popcount64(fresh), 16);
    before = far;
  }
  return kept;
}

/** Notes which of the bytes around each are different. */
function compare<W extends Width>(d: Cpu<W>, bytes: Uint8Array, work: Uint8Array, count: Int<0, 8000>): void {
  "use noinline";
  requires(work.length >= WORK);
  const room = bytes.length - 63;
  for (let i = 0; i < count; i++) {
    const at = load16(work, NEWS_AT + 4 * i),
      there = load32(work, NEWS_FAR + 4 * i);
    check(isInside(there, room));
    let equal = 0n;
    for (const part of [0, 16, 32, 48] as const) {
      if (part % d.bytes === 0)
        equal |= wrapU64(equalBits(load(d, work, NEAR - BEFORE + at + part), load(d, bytes, there + part)) << u64(part));
    }
    store64(work, SAME + 8 * i, equal);
  }
}

/** The lower ones of 64 bits, and the upper ones */
function halves<W extends Width>(d: Cpu<W>, a: U32<W>, b: U32<W>): [U32<W>, U32<W>] {
  "use inline";
  const most = d.bytes === 64 ? withAvx512(d) : null;
  if (most !== null) {
    const even = load(d, EVEN, 0);
    return [as32(permute8x2(most, as8(a), as8(b), even)), as32(permute8x2(most, as8(a), as8(b), add(even, splat8(d, 4))))];
  }
  const one = as64(pick32(a, 0, 2, 1, 3)),
    other = as64(pick32(b, 0, 2, 1, 3));
  return [as32(unzip64(zipLow(one, other))), as32(unzip64(zipHigh(one, other)))];
}

/** Where they start and end. Those that are too short are empty. */
function span<W extends Width>(
  d: Cpu<W>,
  f: Finder,
  bytes: Uint8Array,
  work: Uint8Array,
  count: Int<0, 8000>,
  oldest: usize,
  limit: u16,
): void {
  "use noinline";
  requires(work.length >= WORK);
  const all = (x: u32): U32<W> => splat32(d, x);
  const base = f.base;
  const floor = all(Math.max(oldest - base, -(1 << 30)) >>> 0),
    shortest = all(f.prices.shortest);
  const origin = all((base - BEFORE) >>> 0);
  let on = 0;
  for (let i = 0; i < count && on <= i; i += d.bytes >> 2) {
    const at = as32(load(d, work, NEWS_AT + 4 * i));
    const far = sub(add(at, origin), as32(load(d, work, NEWS_FAR + 4 * i)));
    const [low, high] = halves(d, as32(load(d, work, SAME + 8 * i)), as32(load(d, work, SAME + 8 * i + d.bytes)));
    // The exponent of a power of two tells which one it is. That of 0 is less than all.
    const firstZero = (v: U32<W>): U32<W> => and(shr(floatBits(andNot(add(v, all(1)), v)), 23), all(255));
    const far16 = firstZero(high);
    const ahead = add(
      sub(firstZero(shr(low, 16)), all(127)),
      and(eq(shr(low, 16), all(0xffff)), choose(eq(far16, all(0)), all(32), sub(far16, all(127)))),
    );
    const lowest = add(far, floor);
    const lastOther = shr(floatBits(or(shl(andNot(all(0xffff), low), 1), all(1))), 23);
    const start = max32(add(sub(at, all(127 + BEFORE)), lastOther), and(lowest, gtSigned(lowest, all(0))));
    const end = min32(add(at, ahead), all(limit));
    store(work, SPANS + 4 * i, andNot(or(shl(start, 16), end), gtSigned(add(start, shortest), end)));
    store(work, FARS + 4 * i, far);
    const goesOn = topBits32(eq(ahead, all(AFTER)));
    squeeze32(d, add(load(d, WORDS, 0), all(i)), goesOn, work, NEWS_AT + 4 * on);
    on += popcount64(goesOn) & 31;
  }
  for (const at of [SPANS, SPANS + d.bytes, FARS] as const) store(work, at + 4 * count, all(0));
  // No byte is compared again and again.
  for (let i = 0, covered = 0; i < on; i++) {
    const match = load16(work, NEWS_AT + 4 * i) & 8191;
    if (match >= count) break;
    const known = load16(work, SPANS + 4 * match);
    if (known < covered) store16(work, SPANS + 4 * match + 2, covered);
    covered = (endOfMatch(d, bytes, base + Math.max(known, covered), base + limit, load32(work, FARS + 4 * match)) - base) & 0xffff;
    store16(work, SPANS + 4 * match, covered);
  }
}

/** See `Finder.find`. The positions count from `base`. */
export function hurry<W extends Width>(
  d: Cpu<W>,
  f: Finder,
  bytes: Uint8Array,
  work: Uint8Array,
  oldest: usize,
  from: u16,
  last: Int<0, 8256>,
  limit: Int<0, 8704>,
): Int<0, 8191> {
  requires(work.length >= WORK);
  rank(d, bytes, work, f.base, limit);
  const radius = f.radius;
  const most = simd512();
  let picked: Count = 0;
  for (const it of [0, 1, 2, 3] as const)
    if (radius === it) picked = most !== null ? pickMany(most, it, f, work, last) : pick(d, it, f, work, last);
  while (picked > 0 && ((load32(work, ENTRIES + 4 * picked - 4) - f.stamp - f.base) & 0xffff) >= last) picked--;
  exchange(f, work, picked);
  if (from >= last) return 0;
  const count = (f.candidates = filter(d, f, work, picked, oldest));
  compare(d, bytes, work, count);
  span(d, f, bytes, work, count, oldest, limit);
  return useful(d, work, count, from, f.hasty, f.perBit);
}

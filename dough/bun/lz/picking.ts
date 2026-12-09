"use dough";
// What is between matches
import {
  add,
  and,
  as32,
  as8,
  blocksBefore,
  check,
  ctz64,
  equalBits,
  isInside,
  load,
  load16,
  load32,
  loadBlock,
  max32,
  or,
  repeat,
  requires,
  shl,
  shr,
} from "dough";
import { shuffle, simd128, simd256, slide, splat32, splat8, store, store32, topBits, u8x16, wrapU64, xor } from "dough";
import type { Cpu } from "dough";
import { lowBits, squeeze8 } from "../simd/squeeze.ts";
import { TAKEN_SPANS, WORK } from "./work.ts";

export const MOST_LITERALS = 131072;
export const LITERALS = WORK;
/** For each literal, the byte in front of it, and the one in front of that */
export const LAST = LITERALS + MOST_LITERALS + 128;
export const SECOND_LAST = LAST + MOST_LITERALS + 128;
/** Where it changes between literals and matches */
const MARKS = SECOND_LAST + MOST_LITERALS + 128;
/** Four times, so that an addition waits less often for the one before it */
const TALLY = MARKS + 65536 + 128;
export const PICKED = TALLY + 4096;
export const ROOM = PICKED + 65536;

export function highestSoFar<W extends Width>(d: Cpu<W>, v: U32<W>): U32<W> {
  "use inline";
  const none = splat32(d, 0);
  let sofar = max32(v, as32(slide(blocksBefore(as8(none), as8(v)), as8(v), 12)));
  sofar = max32(sofar, as32(slide(blocksBefore(as8(none), as8(sofar)), as8(sofar), 8)));
  if (d.bytes > 16) sofar = max32(sofar, blocksBefore(none, sofar));
  return d.bytes > 32 ? max32(sofar, blocksBefore(none, blocksBefore(none, sofar))) : sofar;
}

/** Run by run */
function pickEach<W extends Width, C extends Exact<boolean>>(
  d: Cpu<W>,
  inContext: C,
  bytes: Uint8Array,
  work: Uint8Array,
  from: u16,
  taken: Int<0, 8191>,
  count: int,
): int {
  "use noinline";
  requires(work.length >= ROOM);
  if (bytes.length < 128) return count;
  const copy = (at: int, to: int): void => {
    "use inline";
    check(isInside(at - 2, bytes.length - 65));
    store(work, LITERALS + (to & 0x1ffff), load(d, bytes, at));
    if (inContext) store(work, LAST + (to & 0x1ffff), load(d, bytes, at - 1));
    if (inContext) store(work, SECOND_LAST + (to & 0x1ffff), load(d, bytes, at - 2));
  };
  let picked = count | 0;
  let at = from;
  for (let i = 0; i <= taken; i++) {
    const length = load16(work, TAKEN_SPANS + 4 * i + 2) - at;
    copy(at, picked);
    if (length > d.bytes) {
      seldom();
      for (let done = d.bytes; done < length; done += d.bytes) copy(at + done, picked + done);
    }
    picked = (picked + length) | 0;
    at = load16(work, TAKEN_SPANS + 4 * i);
  }
  return picked;
}

function seldom(): void {
  "use cold";
}

/** Adds those from `from` to `to` to `count` literals, and says how many there are then. About `matched` bytes are in matches. */
export function pick<W extends Width>(
  d: Cpu<W>,
  bytes: Uint8Array,
  work: Uint8Array,
  from: u16,
  to: u16,
  taken: Int<0, 8191>,
  matched: int,
  count: int,
  inContext: boolean,
): Int<0, 131072> {
  "use noinline";
  requires(work.length >= ROOM);
  let at = from;
  if (64 * taken < to - from || to - from - matched < 10 * taken) {
    const wide = simd256();
    store32(work, TAKEN_SPANS + 4 * taken, ((to << 16) | to) >>> 0);
    const all =
      wide === null
        ? inContext
          ? pickEach(simd128(), true, bytes, work, from, taken, count)
          : pickEach(simd128(), false, bytes, work, from, taken, count)
        : inContext
          ? pickEach(wide, true, bytes, work, from, taken, count)
          : pickEach(wide, false, bytes, work, from, taken, count);
    return Math.min(Math.max(all, 0), MOST_LITERALS);
  }
  work.fill(0, MARKS + from, MARKS + to + 64);
  for (let i = 0; i < taken; i++) {
    const span = load32(work, TAKEN_SPANS + 4 * i);
    work[MARKS + (span >>> 16)] = ((at - (span >>> 16)) >> 16) & 255;
    at = span & 0xffff;
    work[MARKS + at] = 255;
  }
  if (taken > 0) work[MARKS + load16(work, TAKEN_SPANS + 2)] = 255;
  work[MARKS + to] ^= 255;
  let picked = count;
  let inside = 0n;
  for (let i: int = Math.max(from, 2); i < to && i + d.bytes <= bytes.length; i += d.bytes) {
    let changes = topBits(load(d, work, MARKS + i));
    for (const by of [1n, 2n, 4n, 8n, 16n, 32n] as const) changes ^= wrapU64(changes << by);
    changes ^= inside;
    inside = wrapU64(0n - (changes >> 63n));
    const wanted = (changes ^ 0xffffffffffffffffn) & lowBits(d.bytes);
    const before = picked & 0x1ffff;
    picked = squeeze8(d, load(d, bytes, i), wanted, work, LITERALS + before) - LITERALS;
    if (inContext) squeeze8(d, load(d, bytes, i - 1), wanted, work, LAST + before);
    if (inContext) squeeze8(d, load(d, bytes, i - 2), wanted, work, SECOND_LAST + before);
  }
  return Math.min(Math.max(picked, 0), MOST_LITERALS);
}

/** How often each occurs from `from` to `to`, going by one in `1 << log` */
export function countLiterals<W extends Width>(
  d: Cpu<W>,
  work: Uint8Array,
  from: Int<0, 131072>,
  to: Int<0, 131072>,
  log: Int<0, 3>,
  into: Uint32Array,
): void {
  "use noinline";
  requires(work.length >= ROOM && into.length >= 256);
  const four = (at: Int<0, 600000>): void => {
    for (const i of [0, 1, 2, 3] as const) {
      const it = TALLY + 1024 * i + 4 * work[at + i];
      store32(work, it, (load32(work, it) + 1) >>> 0);
    }
  };
  for (let i = 0; i < 4096; i += d.bytes) store(work, TALLY + i, splat32(d, 0));
  let at: int = LITERALS + from;
  const end: int = LITERALS + to;
  if (log === 0) for (; at + 4 <= end; at += 4) four(at);
  // Out of step with records
  for (let turn = 0; log > 0 && at + (16 << log) <= end; at += 16 << log, turn = (turn + 5) & 63) {
    for (const i of [0, 4, 8, 12] as const) four(at + (turn & ((8 << log) - 1)) + i);
  }
  const part = (first: Int<0, 4095>): U32<W> => as32(load(d, work, TALLY + first));
  for (let i = 0; i < 256; i += d.bytes >> 2)
    store(into, i, shl(add(add(part(4 * i), part(1024 + 4 * i)), add(part(2048 + 4 * i), part(3072 + 4 * i))), log));
  for (; at < end; at++) into[work[at]]++;
}

const known: Inline<Uint8Array, 32> = new Uint8Array(32);

/** Counts those that samples have missed. */
export function countTheRest<W extends Width>(d: Cpu<W>, work: Uint8Array, count: Int<0, 131072>, frequencies: Uint32Array): void {
  "use noinline";
  requires(work.length >= ROOM && frequencies.length >= 256);
  known.fill(0);
  for (let i = 0; i < 256; i++) known[(i & 15) | ((i >> 3) & 16)] |= (frequencies[i] > 0 ? 1 : 0) << ((i >> 4) & 7);
  const low = loadBlock(d, known, 0),
    high = loadBlock(d, known, 16);
  if (equalBits(and(low, high), splat8(d, 255)) === lowBits(d.bytes)) return;
  const bits = repeat(d, u8x16(1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128));
  for (let i = 0; i < count; i += d.bytes) {
    const some = load(d, work, LITERALS + i);
    const index = and(some, splat8(d, 0x8f));
    const row = or(shuffle(low, index), shuffle(high, xor(index, splat8(d, 0x80))));
    let missed = equalBits(and(row, shuffle(bits, and(as8(shr(as32(some), 4)), splat8(d, 15)))), splat8(d, 0));
    for (; missed !== 0n && i + ctz64(missed) < count; missed &= missed - 1n) frequencies[work[LITERALS + i + ctz64(missed)]]++;
  }
}

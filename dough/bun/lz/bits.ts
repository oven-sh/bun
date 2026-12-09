"use dough";
// Writes bits, of which the lowest comes first
import {
  add,
  and,
  as32,
  as64,
  as8,
  blocksBefore,
  compress,
  gt,
  int,
  isZero,
  lane,
  lessBits,
  or,
  permute32,
  pick32,
  popcount64,
  repeat,
} from "dough";
import { shr, shrEach64, shuffle, slide, splat32, splat64, store, store64, sub, u64, u8x16, withAvx512, wrapU64 } from "dough";
import type { Cpu } from "dough";

export class Bits implements Value {
  /** What does not fill a byte */
  held: u64 = 0n;
  count: Int<0, 7> = 0;
  at: usize = 0;

  put(out: Uint8Array, bits: u64, count: Int<0, 56>): void {
    "use inline";
    const all = this.held | wrapU64(bits << u64(this.count));
    const sum = this.count + count;
    store64(out, this.at, all);
    this.at += sum >> 3;
    this.held = all >> u64(sum & 56);
    this.count = sum & 7;
  }

  /** What is only known here is kept in registers. */
  become(other: Bits): void {
    "use inline";
    this.held = other.held;
    this.count = other.count;
    this.at = other.at;
  }

  align(out: Uint8Array): void {
    this.put(out, 0n, (0 - this.count) & 7);
  }
}

/** The same for a vector of words at a time, each with its bits at the top */
export class Packing<W extends Width> implements Value {
  constructor(
    /** The last word is in the highest lane. */
    readonly latest: U64<W>,
    /** In each lane: what is above the lowest three bits does not count. */
    readonly count: U64<W>,
    readonly at: int,
  ) {}
}

export function startPacking<W extends Width>(d: Cpu<W>, bits: Bits): Packing<W> {
  "use inline";
  return new Packing(splat64(d, wrapU64(wrapU64(bits.held << 1n) << u64(63 - bits.count))), splat64(d, u64(bits.count)), bits.at);
}

export function endPacking<W extends Width>(d: Cpu<W>, bits: Bits, p: Packing<W>): void {
  "use inline";
  bits.count = int(lane(p.count, 0) & 7n);
  bits.held = (lane(p.latest, ((d.bytes >> 3) - 1) & 7) >> 1n) >> u64(63 - bits.count);
  bits.at = p.at;
}

/** A word has all the bits that are left over after it, and room for those before it. */
export function canPack<W extends Width>(d: Cpu<W>, lengths: U64<W>): boolean {
  "use inline";
  return isZero(gt(as32(sub(lengths, splat64(d, 7n))), splat32(d, 50)));
}

export function areNotLong<W extends Width>(d: Cpu<W>, lengths: U64<W>): boolean {
  "use inline";
  return isZero(gt(as32(lengths), splat32(d, 57)));
}

/** The same for words that may be short: those before them fill them up. */
export function packShort<W extends Width>(d: Cpu<W, "avx2">, out: Uint8Array, p: Packing<W>, words: U64<W>, lengths: U64<W>): Packing<W> {
  "use inline";
  const none = splat64(d, 0n);
  const later = (v: U64<W>): U64<W> => as64(slide(blocksBefore(as8(none), as8(v)), as8(v), 8));
  let filled = or(words, shrEach64(d, later(words), lengths));
  let sums = add(lengths, later(lengths));
  filled = or(filled, shrEach64(d, blocksBefore(none, filled), sums));
  sums = add(sums, blocksBefore(none, sums));
  if (d.bytes > 32) filled = or(filled, shrEach64(d, blocksBefore(none, blocksBefore(none, filled)), sums));
  if (d.bytes > 32) sums = add(sums, blocksBefore(none, blocksBefore(none, sums)));
  const last = as64(permute32(d, as32(p.latest), as32(splat64(d, d.bytes > 32 ? 0xf0000000en : 0x700000006n))));
  filled = or(filled, shrEach64(d, last, sums));
  return packFilled(d, out, p, words, lengths, filled);
}

/** It stores up to the size of a vector. */
export function pack<W extends Width>(d: Cpu<W, "avx2">, out: Uint8Array, p: Packing<W>, words: U64<W>, lengths: U64<W>): Packing<W> {
  "use inline";
  return packFilled(d, out, p, words, lengths, words);
}

function packFilled<W extends Width>(
  d: Cpu<W, "avx2">,
  out: Uint8Array,
  p: Packing<W>,
  words: U64<W>,
  lengths: U64<W>,
  filled: U64<W>,
): Packing<W> {
  "use inline";
  const none = splat64(d, 0n);
  const twos = add(lengths, as64(slide(as8(none), as8(lengths), 8)));
  let blocks = as64(pick32(as32(twos), 2, 3, 2, 3));
  if (d.bytes > 32) blocks = add(blocks, blocksBefore(none, blocks));
  if (d.bytes > 32) blocks = add(blocks, blocksBefore(none, blocksBefore(none, blocks)));
  const sums = add(twos, blocksBefore(none, blocks));
  const left = and(add(p.count, sub(sums, lengths)), splat64(d, 7n));
  const room = sub(splat64(d, 64n), left);
  const before = as64(slide(blocksBefore(as8(p.latest), as8(filled)), as8(filled), 8));
  const ready = or(shrEach64(d, words, sub(room, lengths)), shrEach64(d, before, room));
  const whole = shr(add(left, lengths), 3);
  const count = add(p.count, as64(permute32(d, as32(sums), splat32(d, (d.bytes >> 2) - 2))));
  const most = withAvx512(d);
  if (most !== null) {
    const each = shuffle(as8(whole), repeat(d, u8x16(0, 0, 0, 0, 0, 0, 0, 0, 8, 8, 8, 8, 8, 8, 8, 8)));
    const wanted = lessBits(most, as8(splat64(d, 0x0706050403020100n)), each);
    store(out, p.at, compress(most, as8(ready), wanted));
    return new Packing(filled, count, p.at + popcount64(wanted));
  }
  let at = p.at;
  for (const i of [0, 1, 2, 3] as const) {
    store64(out, at, lane(ready, i));
    at += int(lane(whole, i) & 15n);
  }
  return new Packing(filled, count, at);
}

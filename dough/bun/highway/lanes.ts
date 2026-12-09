"use dough";
// What the kernels of src/jsc/bindings/highway_*.cpp have in common. Arrays are parts of one buffer, and offsets are in bytes.
import { add, as16, as32, as8, at128, check, clz64, ctz64, equalBits, evens32, high, int, isInside, join, lane, load, load16 } from "dough";
import { load32, low, packSigned16, packSigned32, permute32, pick32, popcount64, repeat, requires, splat16, splat32 } from "dough";
import { store, store32, topBits, topBits32, u32x4, u64, unzip64, widenLow8, widenLow16, widenLowSigned16, wrapU64 } from "dough";
import type { Cpu } from "dough";

export type D = Cpu<256, "avx2">;
export const ALL = 0xffffffffffffffffn;

export function words(d: D, w: Uint8Array, at: int): u32x8 {
  "use inline";
  requires(at >= 0 && at + 32 <= w.length);
  return as32(load(d, w, at));
}

export function halves(d: D, w: Uint8Array, at: int): u16x16 {
  "use inline";
  requires(at >= 0 && at + 32 <= w.length);
  return as16(load(d, w, at));
}

export function four(d: D, w: Uint8Array, at: int): u32x4 {
  "use inline";
  requires(at >= 0 && at + 16 <= w.length);
  return as32(load(at128(d), w, at));
}

/** Sixteen of 8 bits */
export function widenedBytes(d: D, bytes: Uint8Array, at: int): u16x16 {
  "use inline";
  requires(at >= 0 && at + 16 <= bytes.length);
  return widenLow8(repeat(d, load(at128(d), bytes, at)));
}

/** Eight of 16 bits */
export function widened(d: D, w: Uint8Array, at: int): u32x8 {
  "use inline";
  requires(at >= 0 && at + 16 <= w.length);
  return widenLow16(as16(repeat(d, load(at128(d), w, at))));
}

export function widenedSigned(d: D, w: Uint8Array, at: int): u32x8 {
  "use inline";
  requires(at >= 0 && at + 16 <= w.length);
  return widenLowSigned16(as16(repeat(d, load(at128(d), w, at))));
}

export function all(d: D, x: int): u32x8 {
  "use inline";
  return splat32(d, x >>> 0);
}

export function all16(d: D, x: int): u16x16 {
  "use inline";
  return splat16(d, x & 0xffff);
}

export function iota(d: D, first: int): u32x8 {
  "use inline";
  return add(all(d, first), join(d, u32x4(0, 1, 2, 3), u32x4(4, 5, 6, 7)));
}

export function narrowed(low: u32x8, high: u32x8): u16x16 {
  "use inline";
  return unzip64(packSigned32(low, high));
}

export function narrowedHalf(eight: u32x8): u16x8 {
  "use inline";
  return packSigned32(low(eight), high(eight));
}

export function concatEven(low: u32x8, high: u32x8): u32x8 {
  "use inline";
  return unzip64(evens32(low, high));
}

export function bytesOfMasks(d: D, a: u32x8, b: u32x8, c: u32x8, e: u32x8): u8x32 {
  "use inline";
  const mixed = as32(packSigned16(packSigned32(a, b), packSigned32(c, e)));
  return as8(permute32(d, mixed, join(d, u32x4(0, 4, 1, 5), u32x4(2, 6, 3, 7))));
}

export function bitsOfMask(mask: u32x8): u8 {
  "use inline";
  return int(topBits32(mask) & 255n);
}

export function sum(eight: u32x8): u32 {
  "use inline";
  const some = add(low(eight), high(eight));
  const two = add(some, pick32(some, 2, 3, 0, 1));
  return lane(add(two, pick32(two, 1, 0, 3, 2)), 0);
}

export function ones(x: u32): Int<0, 64> {
  "use inline";
  return popcount64(u64(x));
}

export function onesOfEight(x: u8): Int<0, 15> {
  "use inline";
  return popcount64(u64(x)) & 15;
}

/** 32 for none */
export function lowest(x: u32): Int<0, 63> {
  "use inline";
  return ctz64(u64(x) | 0x100000000n) & 63;
}

export function log2(nonzero: u32): Int<0, 31> {
  "use inline";
  return (63 - clz64(u64(nonzero))) & 31;
}

/** A bit for each of 32 bytes */
export function equal(d: D, bytes: Uint8Array, a: int, b: int): u32 {
  "use inline";
  check(isInside(a, bytes.length - 31) && isInside(b, bytes.length - 31));
  return int(equalBits(load(d, bytes, a), load(d, bytes, b)) & 0xffffffffn);
}

/** And for 64 */
export function equalTwice(d: D, bytes: Uint8Array, a: int, b: int): u64 {
  "use inline";
  check(isInside(a, bytes.length - 63) && isInside(b, bytes.length - 63));
  return equalBits(load(d, bytes, a), load(d, bytes, b)) | wrapU64(equalBits(load(d, bytes, a + 32), load(d, bytes, b + 32)) << 32n);
}

export function matchEnd(d: D, bytes: Uint8Array, from: usize, distance: usize, limit: usize): usize {
  "use inline";
  let at = from;
  while (at < limit) {
    const differs = ~equal(d, bytes, at, at - distance) >>> 0;
    if (differs !== 0) return Math.min(at + lowest(differs), limit);
    at += 32;
  }
  return limit;
}

/** Of the common prefix */
export function matchLength(d: D, a: Uint8Array, b: Uint8Array): usize {
  const most = Math.min(a.length, b.length);
  let at = 0;
  for (; at + 32 <= most; at += 32) {
    const differs = int((equalBits(load(d, a, at), load(d, b, at)) ^ 0xffffffffn) & 0xffffffffn);
    if (differs !== 0) return at + lowest(differs);
  }
  while (at < most && a[at] === b[at]) at++;
  return at;
}

/** The first `by` bytes are dropped. */
export function moveDown(d: D, bytes: Uint8Array, by: usize): void {
  let to = 0;
  for (; to + by + 128 <= bytes.length; to += 128) {
    const from = to + by;
    const [a, b, c, e] = [load(d, bytes, from), load(d, bytes, from + 32), load(d, bytes, from + 64), load(d, bytes, from + 96)];
    store(bytes, to, a);
    store(bytes, to + 32, b);
    store(bytes, to + 64, c);
    store(bytes, to + 96, e);
  }
  bytes.copyWithin(to, to + by);
}

/** The C library goes backwards if the two begin at about the same place in their pages, where nothing has been fetched ahead. */
export function copyForward(d: D, to: Uint8Array, from: Uint8Array): void {
  const most = Math.min(to.length, from.length);
  let at = 0;
  for (; at + 128 <= most; at += 128) {
    const [a, b, c, e] = [load(d, from, at), load(d, from, at + 32), load(d, from, at + 64), load(d, from, at + 96)];
    store(to, at, a);
    store(to, at + 32, b);
    store(to, at + 64, c);
    store(to, at + 96, e);
  }
  to.set(from.subarray(at, most), at);
}

export function signed16(w: Uint8Array, at: int): i16 {
  "use inline";
  requires(at >= 0 && at + 2 <= w.length);
  return (load16(w, at) << 16) >> 16;
}

export function signed32(w: Uint8Array, at: int): i32 {
  "use inline";
  requires(at >= 0 && at + 4 <= w.length);
  return load32(w, at) | 0;
}

export function bitsOfMask16(mask: u16x16): u16 {
  "use inline";
  return int(topBits(packSigned16(low(mask), high(mask))) & 0xffffn);
}

export function fill32(w: Uint8Array, at: usize, count: usize, value: u32): void {
  for (let i = 0; i < count; i++) store32(w, at + 4 * i, value);
}

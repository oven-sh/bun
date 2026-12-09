"use dough";
// What is done to each literal or symbol of a meta-block
import { add, at128, check, eq, equalBits, int, lastingOf, load, load16, load32, loadU16s, loadU32s, requires } from "dough";
import { storeU16s, storeU32s, subarray, u64, widenHigh16, widenLow16, wrapU64 } from "dough";
import { all, bitsOfMask } from "../lanes.ts";
import { widenedBytes } from "../lanes.ts";
import type { D } from "../lanes.ts";

export function widenBytes(d: D, bytes: Uint8Array, slots: Lasting<u16[]>, to: usize): void {
  check(to + bytes.length <= slots.length);
  let i = 0;
  for (; i + 16 <= bytes.length; i += 16) storeU16s(d, slots, to + i, widenedBytes(d, bytes, i));
  for (; i < bytes.length; i++) slots[to + i] = bytes[i];
}

/** Unless there are not so many */
export function widenSixteen(d: D, bytes: Uint8Array, at: usize, slots: Lasting<u16[]>, to: usize): boolean {
  "use inline";
  if (at + 16 > bytes.length || to + 16 > slots.length) return false;
  storeU16s(d, slots, to, widenedBytes(d, bytes, at));
  return true;
}

/** Sixteen of them */
export function widenHalves(d: D, halves: Lasting<u16[]>, at: usize, slots: Lasting<u32[]>, to: usize): void {
  "use inline";
  check(at + 16 <= halves.length && to + 16 <= slots.length);
  const some = loadU16s(d, halves, at);
  storeU32s(d, slots, to, widenLow16(some));
  storeU32s(d, slots, to + 8, widenHigh16(some));
}

export function sixAt(bytes: Uint8Array, at: usize): u64 {
  "use inline";
  check(at + 6 <= bytes.length);
  return u64(load32(bytes, at)) | wrapU64(u64(load16(bytes, at + 4)) << 32n);
}

/** Puts the context above each of the last four */
export function tagFour(six: u64, last: Uint8Array, secondLast: Uint8Array, slots: Lasting<u16[]>, to: usize): void {
  "use inline";
  requires(last.length >= 256 && secondLast.length >= 256);
  check(to + 4 <= slots.length);
  const byte = (i: Int<0, 5>): u8 => int((six >> u64(8 * i)) & 255n);
  for (const i of [0, 1, 2, 3] as const) slots[to + i] = byte(i + 2) | ((last[byte(i + 1)] | secondLast[byte(i)]) << 8);
}

let counts: Lasting<u32[]> = [];

/** Good until the next call */
export function countBytes(d: D, bytes: Uint8Array): Lasting<u32[]> {
  if (counts.length === 0) counts = lastingOf<u32>(512, 0);
  const both = counts;
  check(both.length >= 512);
  for (let i = 0; i < 512; i += 8) storeU32s(d, both, i, all(d, 0));
  // An increment has to wait for the previous one of the same counter.
  let at = 0;
  for (; at + 2 <= bytes.length; at += 2) {
    const a = bytes[at],
      b = 256 + bytes[at + 1];
    both[a] = (both[a] + 1) >>> 0;
    both[b] = (both[b] + 1) >>> 0;
  }
  if (at < bytes.length) both[bytes[at]] = (both[bytes[at]] + 1) >>> 0;
  for (let i = 0; i < 256; i += 8) storeU32s(d, both, i, add(loadU32s(d, both, i), loadU32s(d, both, 256 + i)));
  return subarray(both, 0, 256);
}

/** A bit for each of sixteen */
export function sameAmong(d: D, a: Lasting<u32[]>, b: Lasting<u32[]>): u64 {
  "use inline";
  check(a.length >= 16 && b.length >= 16);
  return u64(bitsOfMask(eq(loadU32s(d, a, 0), loadU32s(d, b, 0))) | (bitsOfMask(eq(loadU32s(d, a, 8), loadU32s(d, b, 8))) << 8));
}

export function notZeroAmong(d: D, a: Lasting<u32[]>): u64 {
  "use inline";
  check(a.length >= 16);
  return u64((bitsOfMask(eq(loadU32s(d, a, 0), all(d, 0))) | (bitsOfMask(eq(loadU32s(d, a, 8), all(d, 0))) << 8)) ^ 0xffff);
}

/** From the next one */
export function differentAmong(d: D, bytes: Uint8Array, at: int): u64 {
  "use inline";
  check(at >= 0 && at + 17 <= bytes.length);
  return equalBits(load(at128(d), bytes, at), load(at128(d), bytes, at + 1)) ^ 0xffffn;
}

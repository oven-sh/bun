"use dough";
import { add, as16, as32, as64, as8, at128, bitsOf32, blocksBefore, ctz64, eq, equalBits, high, int, join, load } from "dough";
import { low, max16, max32, mul, or, packSigned16, pick32, popcount64, requires, shl, shuffle, store, topBits, u16x8, u32x4 } from "dough";
import { u64 } from "dough";
import { all, all16, halves, lowest } from "../lanes.ts";
import { widenedBytes } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { BASE, MAX_DISTANCE, NEAR, NO_LITERAL, PACKINGS, TOKENS, WORK } from "./layout.ts";
import type { Distance, Position, Token } from "./layout.ts";

export function candidate(position: int, distance: int): u32 {
  "use inline";
  return ((position << 16) | (position + MAX_DISTANCE - distance)) >>> 0;
}

export function candidates(d: D, position: int, distance: int): u32x8 {
  "use inline";
  const steps = join(d, u32x4(0, 0x10001, 0x20002, 0x30003), u32x4(0x40004, 0x50005, 0x60006, 0x70007));
  return add(steps, all(d, candidate(position, distance)));
}

export function iota16(d: D): u16x16 {
  "use inline";
  return join(d, u16x8(0, 1, 2, 3, 4, 5, 6, 7), u16x8(8, 9, 10, 11, 12, 13, 14, 15));
}

export function leadingZeros(x: u32): Int<0, 63> {
  "use inline";
  return Math.clz32(x) & 63;
}

/** A bit for each of the 32 bytes from `at` on that is unlike the one `distance` in front of it */
export function differing(d: D, bytes: Uint8Array, at: Int<-32, 65567>, distance: Distance): u32 {
  "use inline";
  requires(bytes.length >= NEAR);
  return int((equalBits(load(d, bytes, BASE + at), load(d, bytes, BASE + at - distance)) ^ 0xffffffffn) & 0xffffffffn);
}

/** The same for the 32 bytes in front of the two parts of a candidate, and for the 32 from there on */
export function around(d: D, bytes: Uint8Array, position: u16, earlier: u16): [u8x32, u8x32] {
  "use inline";
  requires(bytes.length >= NEAR);
  return [
    eq(load(d, bytes, earlier), load(d, bytes, BASE - 32 + position)),
    eq(load(d, bytes, earlier + 32), load(d, bytes, BASE + position)),
  ];
}

export function unlike(mask: u8x32): u32 {
  "use inline";
  return int((topBits(mask) ^ 0xffffffffn) & 0xffffffffn);
}

export function equalAhead(mask: u8x32): Int<0, 63> {
  "use inline";
  return ctz64(topBits(mask) + 1n) & 63;
}

/** Where what is like the bytes `distance` in front of it ends, or up to 31 behind `end` */
export function endOfMatch(d: D, bytes: Uint8Array, from: u16, end: Position, distance: Distance): Int<0, 65600> {
  "use inline";
  requires(bytes.length >= NEAR);
  let at = from;
  for (; at < end; at += 32) {
    const differs = differing(d, bytes, at, distance);
    if (differs !== 0) return at + lowest(differs);
  }
  return at;
}

export function carryPairs(values: u32x8): u32x8 {
  "use inline";
  return max32(values, as32(shl(as64(values), 32)));
}

export function carryFours(values: u32x8): u32x8 {
  "use inline";
  return max32(values, pick32(values, 0, 1, 1, 1));
}

export function carryAll(d: D, values: u32x8, carried: u32x8): u32x8 {
  "use inline";
  return max32(max32(values, carried), blocksBefore(all(d, 0), pick32(values, 3, 3, 3, 3)));
}

export function isAtMost16(a: u16x16, b: u16x16): u16x16 {
  "use inline";
  return eq(max16(a, b), b);
}

/** Which lanes are kept: the lower eight from bit 0 on, the others from bit 16 on */
export function keptOf(d: D, mask: u16x16): u32 {
  "use inline";
  return int(topBits(packSigned16(mask, all16(d, 0))) & 0xff00ffn);
}

export function packingOf(d: D, w: Uint8Array, kept: u32): u8x32 {
  "use inline";
  requires(w.length >= WORK);
  return join(d, load(at128(d), w, PACKINGS + 16 * (kept & 255)), load(at128(d), w, PACKINGS + 16 * ((kept >>> 16) & 255)));
}

export function countOf(kept: u32): Int<0, 31> {
  "use inline";
  return popcount64(u64(kept)) & 31;
}

/** As much as a whole vector */
export function storeKept(w: Uint8Array, to: Int<0, 262144>, values: u16x16, packing: u8x32, kept: u32): void {
  "use inline";
  requires(w.length >= WORK);
  const packed = shuffle(as8(values), packing);
  store(w, to, low(packed));
  store(w, to + 2 * countOf(kept & 255), high(packed));
}

/** Half of a token, as the bits of a float */
export function scaled(distance: int): u32 {
  "use inline";
  return bitsOf32(Math.fround(Math.max(2 * distance - 2, 5 - 2 * distance)));
}

export function unscaled(bits: u32): Distance {
  const it = ((bits & 0x7fffff) | 0x800000) >>> (150 - (bits >>> 23));
  return (it >>> 1) + (~it & 1);
}

/** Of 16 literals, as 8 tokens */
export function pairsOf(d: D, literals: u16x16): u16x16 {
  "use inline";
  return mul(literals, as16(all(d, 0x800001)));
}

export function sixteen(d: D, bytes: Uint8Array, at: u16): u16x16 {
  "use inline";
  requires(bytes.length >= NEAR);
  return widenedBytes(d, bytes, BASE + at);
}

/** Two to a token. Writes up to 8 tokens too many. */
export function putLiterals(d: D, w: Uint8Array, bytes: Uint8Array, from: u16, count: u16, first: Token): Token {
  "use inline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  let at = from,
    len = count,
    token = first;
  for (; len > 16; len -= 16, at = (at + 16) & 0xffff) {
    store(w, TOKENS + 4 * token, pairsOf(d, sixteen(d, bytes, at)));
    token = (token + 8) & 16383;
  }
  store(w, TOKENS + 4 * token, pairsOf(d, or(sixteen(d, bytes, at), halves(d, w, NO_LITERAL + 32 - 2 * len))));
  return (token + ((len + 1) >> 1)) & 16383;
}

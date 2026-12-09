"use dough";
import { load32, load64, rotl32, rotl64, swap32, swap64, u64, wrapU64 } from "dough";
import { fmix32, mul32, mur, scramble, step } from "./murmur.ts";

const C1 = 0xcc9e2d51;

function twice(h: u32): u32 {
  return mul32(rotl32(mul32(rotl32(h, 21), C1), 15), C1);
}

function long32(s: Uint8Array): u32 {
  const n = s.length;
  if (n <= 24) return 0;
  let h = mur(load32(s, n - 16), mur(load32(s, n - 4), n >>> 0));
  let g = mur(load32(s, n - 12), mur(load32(s, n - 8), mul32(C1, n >>> 0)));
  let f = step((mul32(C1, n >>> 0) + scramble(load32(s, n - 20))) >>> 0, 13);
  for (let i = 0; i + 20 < n; i += 20) {
    const b0 = scramble(load32(s, i));
    const b1 = load32(s, i + 4);
    const b4 = load32(s, i + 16);
    h = step((h ^ b0) >>> 0, 14);
    f = mul32(rotl32((f + b1) >>> 0, 13), C1);
    g = step((g + scramble(load32(s, i + 8))) >>> 0, 14);
    h = step((h ^ (scramble(load32(s, i + 12)) + b1)) >>> 0, 13);
    const next = swap32((h + mul32(b4, 5)) >>> 0);
    h = (f + b0) >>> 0;
    f = mul32(swap32((g ^ b4) >>> 0), 5);
    g = next;
  }
  h = mul32(rotl32(step((h + twice(g)) >>> 0, 13), 15), C1);
  return mul32(rotl32(step((h + twice(f)) >>> 0, 13), 15), C1);
}

export function cityHash32(s: Uint8Array): u32 {
  "use total";
  const n = s.length;
  if (n > 24) return long32(s);
  if (n > 12) {
    const half = Math.min(n >> 1, n - 4);
    const start = mur(load32(s, n - 8), mur(load32(s, 4), mur(load32(s, half - 4), n)));
    return fmix32(mur(load32(s, n - 4), mur(load32(s, 0), mur(load32(s, half), start))));
  }
  if (n > 4) {
    const middle = n >= 8 ? load32(s, 4) : load32(s, 0);
    return fmix32(mur((9 + middle) >>> 0, mur((n * 5 + load32(s, n - 4)) >>> 0, mur((n + load32(s, 0)) >>> 0, n * 5))));
  }
  let b = 0;
  let c = 9;
  for (const v of s) {
    b = (Math.imul(b, C1) + ((v << 24) >> 24)) | 0;
    c ^= b;
  }
  return fmix32(mur(b >>> 0, mur(n, c >>> 0)));
}

const K0 = 0xc3a5c85c97cb3127n;
const K1 = 0xb492b66fbe98f273n;
const K2 = 0x9ae16a3b2f90404fn;

function rotr(x: u64, n: Int<1, 63>): u64 {
  return rotl64(x, 64 - n);
}

function shiftMix(v: u64): u64 {
  return v ^ (v >> 47n);
}

function hash16(low: u64, high: u64, mul: u64 = 0x9ddfea08eb382d69n): u64 {
  const a = shiftMix(wrapU64((low ^ high) * mul));
  return wrapU64(shiftMix(wrapU64((high ^ a) * mul)) * mul);
}

function upTo32(s: Uint8Array, mul: u64): u64 {
  const n = s.length;
  if (n > 16) {
    const a = wrapU64(load64(s, 0) * K1);
    const b = load64(s, 8);
    const c = wrapU64(load64(s, n - 8) * mul);
    const d = wrapU64(load64(s, n - 16) * K2);
    return hash16(wrapU64(rotr(wrapU64(a + b), 43) + rotr(c, 30) + d), wrapU64(a + rotr(wrapU64(b + K2), 18) + c), mul);
  }
  if (n >= 8) {
    const a = wrapU64(load64(s, 0) + K2);
    const b = load64(s, n - 8);
    return hash16(wrapU64(rotr(b, 37) * mul + a), wrapU64((rotr(a, 25) + b) * mul), mul);
  }
  if (n >= 4) return hash16(u64(n + load32(s, 0) * 8), u64(load32(s, n - 4)), mul);
  if (n === 0) return K2;
  return wrapU64(shiftMix(wrapU64(u64(s[0] + (s[n >> 1] << 8)) * K2) ^ wrapU64(u64(n + (s[n - 1] << 2)) * K0)) * K2);
}

function upTo64(s: Uint8Array, mul: u64): u64 {
  const n = s.length;
  if (n <= 32) return upTo32(s, mul);
  const a = wrapU64(load64(s, 0) * K2);
  const b = load64(s, 8);
  const c = load64(s, n - 24);
  const d = load64(s, n - 32);
  const e = wrapU64(load64(s, 16) * K2);
  const f = wrapU64(load64(s, 24) * 9n);
  const g = load64(s, n - 8);
  const h = wrapU64(load64(s, n - 16) * mul);
  const u = wrapU64(rotr(wrapU64(a + g), 43) + (rotr(b, 30) + c) * 9n);
  const v = wrapU64((wrapU64(a + g) ^ d) + f + 1n);
  const w = wrapU64(swap64(wrapU64((u + v) * mul)) + h);
  const x = wrapU64(rotr(wrapU64(e + f), 42) + c);
  const y = wrapU64((swap64(wrapU64((v + w) * mul)) + g) * mul);
  const z = wrapU64(e + f + c);
  const a1 = wrapU64(swap64(wrapU64((x + z) * mul + y)) + b);
  return wrapU64(shiftMix(wrapU64((z + a1) * mul + d + h)) * mul + x);
}

class Pair implements Value {
  constructor(
    readonly first: u64,
    readonly second: u64,
  ) {}
}

function weak(s: Uint8Array, at: int, a: u64, b: u64): Pair {
  "use inline";
  const z = load64(s, at + 24);
  const c = wrapU64(a + load64(s, at));
  const sum = wrapU64(c + load64(s, at + 8) + load64(s, at + 16));
  return new Pair(wrapU64(sum + z), wrapU64(rotr(wrapU64(b + c + z), 21) + rotr(sum, 44) + c));
}

function unseeded(s: Uint8Array): u64 {
  const n = s.length;
  if (n <= 64) return upTo64(s, wrapU64(K2 + u64(n * 2)));
  let x = load64(s, n - 40);
  let y = wrapU64(load64(s, n - 16) + load64(s, n - 56));
  let z = hash16(wrapU64(load64(s, n - 48) + u64(n)), load64(s, n - 24));
  let v = weak(s, n - 64, u64(n), z);
  let w = weak(s, n - 32, wrapU64(y + K1), x);
  x = wrapU64(x * K1 + load64(s, 0));
  for (let i = 0; i + 64 < n; i += 64) {
    const next = wrapU64(rotr(wrapU64(x + y + v.first + load64(s, i + 8)), 37) * K1) ^ w.second;
    y = wrapU64(rotr(wrapU64(y + v.second + load64(s, i + 48)), 42) * K1 + v.first + load64(s, i + 40));
    x = wrapU64(rotr(wrapU64(z + w.first), 33) * K1);
    z = next;
    v = weak(s, i, wrapU64(v.second * K1), wrapU64(z + w.first));
    w = weak(s, i + 32, wrapU64(x + w.second), wrapU64(y + load64(s, i + 16)));
  }
  return hash16(wrapU64(hash16(v.first, w.first) + shiftMix(y) * K1 + z), wrapU64(hash16(v.second, w.second) + x));
}

export function cityHash64(s: Uint8Array, seed: u64): u64 {
  "use total";
  return hash16(wrapU64(unseeded(s) - K2), seed);
}

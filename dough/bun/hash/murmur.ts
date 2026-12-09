"use dough";
import { load32, load64, rotl32, u64, wrapU64 } from "dough";

export function mul32(a: u32, b: u32): u32 {
  return Math.imul(a, b) >>> 0;
}

/** The bytes from `from` on, of which there are less than eight. */
function tail(bytes: Uint8Array, from: int): u64 {
  let all: u64 = 0n;
  for (let i = bytes.length - 1; i >= from && i >= 0; i--) all = wrapU64(all << 8n) | u64(bytes[i]);
  return all;
}

export function murmur32v2(s: Uint8Array, seed: u32): u32 {
  "use total";
  const M = 0x5bd1e995;
  let h = seed ^ s.length;
  let i = 0;
  for (; i + 4 <= s.length; i += 4) {
    const k = Math.imul(load32(s, i), M);
    h = Math.imul(h, M) ^ Math.imul(k ^ (k >>> 24), M);
  }
  if (i < s.length) h = Math.imul(h ^ Number(tail(s, i) & 0xffffffn), M);
  h = Math.imul(h ^ (h >>> 13), M);
  return (h ^ (h >>> 15)) >>> 0;
}

export function murmur64v2(s: Uint8Array, seed: u64): u64 {
  "use total";
  const M = 0xc6a4a7935bd1e995n;
  let h = seed ^ wrapU64(u64(s.length) * M);
  let i = 0;
  for (; i + 8 <= s.length; i += 8) {
    const k = wrapU64(load64(s, i) * M);
    h = wrapU64((h ^ wrapU64((k ^ (k >> 47n)) * M)) * M);
  }
  if (i < s.length) h = wrapU64((h ^ tail(s, i)) * M);
  h = wrapU64((h ^ (h >> 47n)) * M);
  return h ^ (h >> 47n);
}

export function fmix32(h: u32): u32 {
  h = mul32((h ^ (h >>> 16)) >>> 0, 0x85ebca6b);
  h = mul32((h ^ (h >>> 13)) >>> 0, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function scramble(k: u32): u32 {
  return mul32(rotl32(mul32(k, 0xcc9e2d51), 15), 0x1b873593);
}

export function step(h: u32, left: u8): u32 {
  return (mul32(rotl32(h, left), 5) + 0xe6546b64) >>> 0;
}

export function mur(k: u32, h: u32): u32 {
  return step((h ^ scramble(k)) >>> 0, 13);
}

export function murmur32v3(s: Uint8Array, seed: u32): u32 {
  "use total";
  let h = seed;
  let i = 0;
  for (; i + 4 <= s.length; i += 4) h = mur(load32(s, i), h);
  return fmix32((h ^ scramble(Number(tail(s, i) & 0xffffffn) >>> 0) ^ s.length) >>> 0);
}

"use dough";
import { load32, load64, rotl32, rotl64, u64, wrapU64 } from "dough";
import { mul32 } from "./murmur.ts";

export const P32_1 = 0x9e3779b1;
export const P32_2 = 0x85ebca77;
export const P32_3 = 0xc2b2ae3d;
const P32_4 = 0x27d4eb2f;
const P32_5 = 0x165667b1;
export const P64_1 = 0x9e3779b185ebca87n;
export const P64_2 = 0xc2b2ae3d27d4eb4fn;
export const P64_3 = 0x165667b19e3779f9n;
export const P64_4 = 0x85ebca77c2b2ae63n;
export const P64_5 = 0x27d4eb2f165667c5n;

function round32(acc: u32, input: u32): u32 {
  return mul32(rotl32((acc + mul32(input, P32_2)) >>> 0, 13), P32_1);
}

export function xxHash32(seed: u32, s: Uint8Array): u32 {
  "use total";
  let h = (seed + P32_5) >>> 0;
  let i = 0;
  if (s.length >= 16) {
    let v1 = (seed + P32_1 + P32_2) >>> 0;
    let v2 = (seed + P32_2) >>> 0;
    let v3 = seed;
    let v4 = (seed - P32_1) >>> 0;
    for (; i + 16 <= s.length; i += 16) {
      v1 = round32(v1, load32(s, i));
      v2 = round32(v2, load32(s, i + 4));
      v3 = round32(v3, load32(s, i + 8));
      v4 = round32(v4, load32(s, i + 12));
    }
    h = (rotl32(v1, 1) + rotl32(v2, 7) + rotl32(v3, 12) + rotl32(v4, 18)) >>> 0;
  }
  h = (h + (s.length >>> 0)) >>> 0;
  for (; i + 4 <= s.length; i += 4) h = mul32(rotl32((h + mul32(load32(s, i), P32_3)) >>> 0, 17), P32_4);
  for (; i < s.length; i++) h = mul32(rotl32((h + mul32(s[i], P32_5)) >>> 0, 11), P32_1);
  h = mul32((h ^ (h >>> 15)) >>> 0, P32_2);
  h = mul32((h ^ (h >>> 13)) >>> 0, P32_3);
  return (h ^ (h >>> 16)) >>> 0;
}

export function avalanche64(h: u64): u64 {
  h = wrapU64((h ^ (h >> 33n)) * P64_2);
  h = wrapU64((h ^ (h >> 29n)) * P64_3);
  return h ^ (h >> 32n);
}

function round64(acc: u64, input: u64): u64 {
  return wrapU64(rotl64(wrapU64(acc + input * P64_2), 31) * P64_1);
}

function merge(acc: u64, v: u64): u64 {
  return wrapU64((acc ^ round64(0n, v)) * P64_1 + P64_4);
}

function end64(h: u64, s: Uint8Array, from: usize): u64 {
  "use total";
  let i = from;
  for (; i + 8 <= s.length; i += 8) h = wrapU64(rotl64(h ^ round64(0n, load64(s, i)), 27) * P64_1 + P64_4);
  for (; i + 4 <= s.length; i += 4) h = wrapU64(rotl64(h ^ wrapU64(u64(load32(s, i)) * P64_1), 23) * P64_2 + P64_3);
  for (; i < s.length; i++) h = wrapU64(rotl64(h ^ wrapU64(u64(s[i]) * P64_5), 11) * P64_1);
  return avalanche64(h);
}

class Lanes implements Value {
  private v1: u64;
  private v2: u64;
  private v3: u64;
  private v4: u64;

  constructor(seed: u64) {
    this.v1 = wrapU64(seed + P64_1 + P64_2);
    this.v2 = wrapU64(seed + P64_2);
    this.v3 = seed;
    this.v4 = wrapU64(seed - P64_1);
  }

  /** How much makes whole stripes */
  add(s: Uint8Array): usize {
    "use total";
    let { v1, v2, v3, v4 } = this;
    let i = 0;
    for (; i + 32 <= s.length; i += 32) {
      v1 = round64(v1, load64(s, i));
      v2 = round64(v2, load64(s, i + 8));
      v3 = round64(v3, load64(s, i + 16));
      v4 = round64(v4, load64(s, i + 24));
    }
    this.v1 = v1;
    this.v2 = v2;
    this.v3 = v3;
    this.v4 = v4;
    return i;
  }

  merged(): u64 {
    const { v1, v2, v3, v4 } = this;
    return merge(merge(merge(merge(wrapU64(rotl64(v1, 1) + rotl64(v2, 7) + rotl64(v3, 12) + rotl64(v4, 18)), v1), v2), v3), v4);
  }
}

export function xxHash64(seed: u64, s: Uint8Array): u64 {
  if (s.length < 32) return end64(wrapU64(seed + P64_5 + u64(s.length)), s, 0);
  const lanes = new Lanes(seed);
  const done = lanes.add(s);
  return end64(wrapU64(lanes.merged() + u64(s.length)), s, done);
}

/** The same in pieces */
export class XxHash64 {
  private readonly lanes: Lanes;
  private readonly rest: Inline<Uint8Array, 32> = new Uint8Array(32);
  private length: int = 0;

  constructor(private readonly seed: u64 = 0n) {
    this.lanes = new Lanes(seed);
  }

  add(s: Uint8Array): void {
    const held = this.length % 32;
    const first = held === 0 ? 0 : Math.min(32 - held, s.length);
    this.rest.set(s.subarray(0, first), held);
    this.length += s.length;
    if (held > 0 && held + first < 32) return;
    if (held > 0) this.lanes.add(this.rest);
    this.rest.set(s.subarray(first + this.lanes.add(s.subarray(first))));
  }

  digest(): u64 {
    return end64(wrapU64((this.length < 32 ? this.seed + P64_5 : this.lanes.merged()) + u64(this.length)), this.rest.subarray(0, this.length % 32), 0);
  }
}

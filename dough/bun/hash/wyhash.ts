"use dough";
import { load16, load32, load64, mulHigh, simd256, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";

const P0 = 0xa0761d6478bd642fn;
const P1 = 0xe7037ed1a0b428dbn;
const P2 = 0x8ebc6af09c88c6e3n;
const P3 = 0x589965cc75374cc3n;
const P4 = 0x1d8e4e27c47d124fn;

/** The halves of the product, folded. */
export function mix(a: u64, b: u64): u64 {
  return wrapU64(a * b) ^ mulHigh(a, b);
}

export function join(high: u32, low: u32, by: u64 = 32n): u64 {
  return wrapU64(u64(high) << by) | u64(low);
}

function round(bytes: Uint8Array, at: int, key: u64, state: u64): u64 {
  "use inline";
  return mix(load64(bytes, at) ^ key, load64(bytes, at + 8) ^ state);
}

class Lanes implements Value {
  constructor(
    readonly x: u64,
    readonly y: u64,
    readonly z: u64,
    readonly left: usize,
  ) {}
}

/** Such a processor multiplies without regard to registers. */
function twoAtATime(d: Cpu<256>, input: Uint8Array, seed: u64, a: u64, b: u64, c: u64): Lanes {
  let rest = input.subarray(0);
  let [x, y, z] = [seed, seed, seed];
  for (; rest.length > 96; rest = rest.subarray(96)) {
    x = round(rest, 0, a, x);
    y = round(rest, 16, b, y);
    z = round(rest, 32, c, z);
    x = round(rest, 48, a, x);
    y = round(rest, 64, b, y);
    z = round(rest, 80, c, z);
  }
  return new Lanes(x, y, z, rest.length);
}

/** Some of the rounds that take 48 bytes, but not the last. */
export function firstRounds(input: Uint8Array, seed: u64, a: u64, b: u64, c: u64): Lanes {
  "use inline";
  const d = input.length >= 512 ? simd256() : null;
  return d === null ? new Lanes(seed, seed, seed, input.length) : twoAtATime(d, input, seed, a, b, c);
}

export function wyhash(seed: u64, input: Uint8Array): u64 {
  "use total";
  const length = input.length;
  let s0 = seed ^ mix(seed ^ P0, P1);
  let a: u64 = 0n;
  let b: u64 = 0n;
  if (length > 16) {
    let rest = input.subarray(0);
    if (length >= 48) {
      const first = firstRounds(input, s0, P1, P2, P3);
      let s1 = first.y;
      let s2 = first.z;
      s0 = first.x;
      rest = input.subarray(length - first.left);
      for (; rest.length > 48; rest = rest.subarray(48)) {
        s0 = round(rest, 0, P1, s0);
        s1 = round(rest, 16, P2, s1);
        s2 = round(rest, 32, P3, s2);
      }
      s0 ^= s1 ^ s2;
    }
    for (; rest.length > 16; rest = rest.subarray(16)) s0 = round(rest, 0, P1, s0);
    a = load64(input, length - 16);
    b = load64(input, length - 8);
  } else if (length >= 4) {
    const last = length - 4, quarter = Math.min((length >> 3) << 2, last);
    a = join(load32(input, 0), load32(input, quarter));
    b = join(load32(input, last), load32(input, last - quarter));
  } else if (length > 0) {
    a = u64((input[0] << 16) | (input[length >> 1] << 8) | input[length - 1]);
  }
  a ^= P1;
  b ^= s0;
  return mix(wrapU64(a * b) ^ P0 ^ u64(length), mulHigh(a, b) ^ P1);
}

/** At most eight bytes count. */
function piece(bytes: Uint8Array): u64 {
  const n = bytes.length;
  if (n >= 8) return join(load32(bytes, 0), load32(bytes, 4));
  if (n === 7) return join(load32(bytes, 0), (load16(bytes, 4) << 8) | bytes[6], 24n);
  if (n === 6) return join(load32(bytes, 0), load16(bytes, 4), 16n);
  if (n === 5) return join(load32(bytes, 0), bytes[4], 8n);
  if (n === 4) return u64(load32(bytes, 0));
  return u64(n === 3 ? (load16(bytes, 0) << 8) | bytes[2] : n === 2 ? load16(bytes, 0) : n === 1 ? bytes[0] : 0);
}

function mixPieces(bytes: Uint8Array, seed: u64, first: u64, second: u64): u64 {
  return mix(piece(bytes) ^ seed ^ first, (bytes.length > 8 ? piece(bytes.subarray(8)) : P4) ^ seed ^ second);
}

/** The version that lockfiles depend on. */
export function wyhash11(seed: u64, input: Uint8Array): u64 {
  "use total";
  let i = 0;
  for (; i + 32 <= input.length; i += 32) seed = round(input, i, seed ^ P0, seed ^ P1) ^ round(input, i + 16, seed ^ P2, seed ^ P3);
  const rest = input.subarray(i);
  if (rest.length > 16) seed = mixPieces(rest, seed, P0, P1) ^ mixPieces(rest.subarray(16), seed, P2, P3);
  else if (rest.length > 0) seed = mixPieces(rest, seed, P0, P1);
  return mix(seed ^ u64(input.length), P4);
}

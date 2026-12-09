"use dough";
import { load32, load64, mulHigh, u64, wrapU64 } from "dough";
import { firstRounds, join, mix } from "./wyhash.ts";

const S0 = 0x2d358dccaa6c78a5n;
const S1 = 0x8bb84b93962eacc9n;
const S2 = 0x4b33a62ed433d4a3n;

export function rapidhash(seed: u64, input: Uint8Array): u64 {
  "use total";
  const length = input.length;
  let a: u64 = 0n;
  let b: u64 = 0n;
  let x = seed ^ mix(seed ^ S0, S1) ^ u64(length);
  if (length > 16) {
    let rest = input.subarray(0);
    if (length > 48) {
      const first = firstRounds(input, x, S0, S1, S2);
      let { y, z } = first;
      x = first.x;
      rest = input.subarray(length - first.left);
      while (rest.length >= 48) {
        const now = rest;
        rest = rest.subarray(48);
        x = mix(load64(now, 0) ^ S0, load64(now, 8) ^ x);
        y = mix(load64(now, 16) ^ S1, load64(now, 24) ^ y);
        z = mix(load64(now, 32) ^ S2, load64(now, 40) ^ z);
      }
      x ^= y ^ z;
    }
    if (rest.length > 16) x = mix(load64(rest, 0) ^ S2, load64(rest, 8) ^ x ^ S1);
    if (rest.length > 32) x = mix(load64(rest, 16) ^ S2, load64(rest, 24) ^ x);
    a = load64(input, length - 16);
    b = load64(input, length - 8);
  } else if (length >= 8) {
    a = join(load32(input, 0), load32(input, length - 4));
    b = join(load32(input, 4), load32(input, length - 8));
  } else if (length >= 4) {
    a = b = join(load32(input, 0), load32(input, length - 4));
  } else if (length > 0) {
    a = join(((input[0] << 24) | input[length >> 1]) >>> 0, input[length - 1]);
  }
  a ^= S1;
  b ^= x;
  return mix(wrapU64(a * b) ^ S0 ^ u64(length), mulHigh(a, b) ^ S1);
}

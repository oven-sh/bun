// Made by tools/from-rust/bun.sh.
import { int, load32, load64, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { listed } from "../../rust/buf.ts";
import { pinned } from "../../rust/vec.ts";
import { rotateLeftU64 } from "../../rust/integers.ts";
import { PRIME_1, PRIME_2, PRIME_3, PRIME_4, PRIME_5, STRIPE_LEN } from "./constants.ts";
import { XxHash64 } from "./records-3.ts";
import { xxhashConsume } from "./zstd-model-bun-zstd-decoder-xxhash.ts";

export function xxhashFinish(cpu: D, lanes: [u64, u64, u64, u64], totalLen: u64, tail: Bytes): u64 {
  "use inline";
  let x: u64;
  if (totalLen >= u64(STRIPE_LEN)) {
    const a = lanes[0];
    const b = lanes[1];
    const c = lanes[2];
    const d = lanes[3];
    const sum: u64 = wrapU64(wrapU64(wrapU64(rotateLeftU64(a, 1) + rotateLeftU64(b, 7)) + rotateLeftU64(c, 12)) + rotateLeftU64(d, 18));
    let sum2: u64 = sum;
    for (const item of [lanes[0], lanes[1], lanes[2], lanes[3]] as const) {
      sum2 = wrapU64(wrapU64((sum2 ^ wrapU64(rotateLeftU64(wrapU64(0n + wrapU64(item * PRIME_2)), 31) * PRIME_1)) * PRIME_1) + PRIME_4);
    }
    x = sum2;
  } else {
    x = PRIME_5;
  }
  let hash: u64 = x;
  hash = wrapU64(hash + totalLen);
  const length = tail.length;
  const count = Math.trunc(length / 8);
  const tail2 = tail.subarray(length - (length % 8));
  const words: Bytes = tail.subarray(0, count * 8);
  let tail3: Bytes = tail2;
  const to = Math.trunc(words.length / 8);
  for (let i = 0; i < to; i++) {
    const word = words.subarray(i * 8, i * 8 + 8);
    hash ^= wrapU64(rotateLeftU64(wrapU64(0n + wrapU64(load64(word, 0) * PRIME_2)), 31) * PRIME_1);
    hash = wrapU64(wrapU64(rotateLeftU64(hash, 27) * PRIME_1) + PRIME_4);
  }
  if (tail3.length >= 4) {
    const word: Bytes = tail3.subarray(0, 4);
    const rest: Bytes = tail3.subarray(4);
    hash ^= wrapU64(u64(load32(word, 0)) * PRIME_1);
    hash = wrapU64(wrapU64(rotateLeftU64(hash, 23) * PRIME_2) + PRIME_3);
    tail3 = rest;
  }
  for (const byte of tail3) {
    hash ^= wrapU64(u64(byte) * PRIME_5);
    hash = wrapU64(rotateLeftU64(hash, 11) * PRIME_1);
  }
  hash = wrapU64((hash ^ (hash >> 33n)) * PRIME_2);
  hash = wrapU64((hash ^ (hash >> 29n)) * PRIME_3);
  return hash ^ (hash >> 32n);
}

export function newXxHash64(cpu: D): Pinned<XxHash64> {
  return pinned(new XxHash64([wrapU64(PRIME_1 + PRIME_2), PRIME_2, 0n, wrapU64(0n - PRIME_1)], 0n, new Uint8Array(32)));
}

export function xxHash64Hash(cpu: D, bytes: Bytes): u64 {
  let lanes: [u64, u64, u64, u64] = newXxHash64(cpu).lanes;
  const length = bytes.length;
  const count = Math.trunc(length / 32);
  const tail = bytes.subarray(length - (length % 32));
  const stripes: Bytes = bytes.subarray(0, count * 32);
  const tail2 = tail;
  const lent = new Ref<[u64, u64, u64, u64]>(lanes);
  xxhashConsume(cpu, lent, stripes);
  lanes = lent.value;
  return xxhashFinish(cpu, lanes, u64(bytes.length), tail2);
}

export function xxHash64Update(cpu: D, xxHash64: Pinned<XxHash64>, bytes: Bytes): void {
  const partialLen = int(xxHash64.totalLen % u64(STRIPE_LEN));
  xxHash64.totalLen = wrapU64(xxHash64.totalLen + u64(bytes.length));
  if (partialLen !== 0) {
    const at = Math.min(bytes.length, STRIPE_LEN - partialLen);
    const head = bytes.subarray(0, at);
    const rest = bytes.subarray(at);
    const head2 = head;
    const rest2 = rest;
    const count = Math.min(32 - partialLen, head2.length);
    for (let i = 0; i < count; i++) {
      const from = head2[i];
      xxHash64.partial[partialLen + i] = from;
    }
    if (partialLen + head2.length < STRIPE_LEN) return;
    const lent = new Ref<[u64, u64, u64, u64]>(xxHash64.lanes);
    xxhashConsume(
      cpu,
      lent,
      listed([
        xxHash64.partial[0],
        xxHash64.partial[1],
        xxHash64.partial[2],
        xxHash64.partial[3],
        xxHash64.partial[4],
        xxHash64.partial[5],
        xxHash64.partial[6],
        xxHash64.partial[7],
        xxHash64.partial[8],
        xxHash64.partial[9],
        xxHash64.partial[10],
        xxHash64.partial[11],
        xxHash64.partial[12],
        xxHash64.partial[13],
        xxHash64.partial[14],
        xxHash64.partial[15],
        xxHash64.partial[16],
        xxHash64.partial[17],
        xxHash64.partial[18],
        xxHash64.partial[19],
        xxHash64.partial[20],
        xxHash64.partial[21],
        xxHash64.partial[22],
        xxHash64.partial[23],
        xxHash64.partial[24],
        xxHash64.partial[25],
        xxHash64.partial[26],
        xxHash64.partial[27],
        xxHash64.partial[28],
        xxHash64.partial[29],
        xxHash64.partial[30],
        xxHash64.partial[31],
      ]),
    );
    xxHash64.lanes = lent.value;
    bytes = rest2;
  }
  const length = bytes.length;
  const units: Bytes = bytes;
  const count = Math.trunc(length / 32);
  const tail = bytes.subarray(length - (length % 32));
  const stripes: Bytes = units.subarray(0, count * 32);
  const tail2 = tail;
  const rest: Bytes = stripes;
  const lent = new Ref<[u64, u64, u64, u64]>(xxHash64.lanes);
  xxhashConsume(cpu, lent, rest);
  xxHash64.lanes = lent.value;
  const count2 = Math.min(32, tail2.length);
  for (let i = 0; i < count2; i++) {
    const from = tail2[i];
    xxHash64.partial[i] = from;
  }
}

export function xxHash64Digest(cpu: D, xxHash64: Pinned<XxHash64>): u64 {
  const to = int(xxHash64.totalLen % u64(STRIPE_LEN));
  const tail: Bytes = to <= 32 ? xxHash64.partial.subarray(0, to) : NOTHING;
  return xxhashFinish(cpu, xxHash64.lanes, xxHash64.totalLen, tail);
}

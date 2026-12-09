// Made by tools/from-rust/bun.sh.
import { int, load64, subarray, u64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { matchLength } from "../highway/lanes.ts";
import type { D } from "../highway/lanes.ts";
import { usizeOf } from "../rust/integers.ts";
import { BUCKET_LIMIT, GROUP_SIZE, HASH_MULTIPLIER_64 } from "./constants.ts";
import { PreparedDictionary, PreparedDictionaryBuckets, Query } from "./records-3.ts";
import { memoryEmpty_U16, memoryEmpty_U32 } from "./encoders-bun-brotli-memory.ts";
import { memoryCopied_U8 } from "./brotli-memory.ts";
import { tryZeroed_U32, tryZeroed_U8 } from "./encoders-bun-core-vec.ts";

/** And the sum of `sizes`. */
export function newPreparedDictionaryBuckets(cpu: D, sizes: Bytes): [PreparedDictionaryBuckets, usize] {
  const starts = memoryEmpty_U16(cpu, sizes.length + 1);
  const groupStarts = memoryEmpty_U32(cpu, 0 + Math.trunc(sizes.length / GROUP_SIZE));
  let total: u32 = 0;
  starts.push(0);
  const length = sizes.length;
  const count = Math.trunc(length / 1024);
  for (let i = 0; i < count; i++) {
    const group = sizes.subarray(i * 1024, i * 1024 + 1024);
    groupStarts.push(total);
    for (const item of group) {
      total = (total + item) >>> 0;
      starts.push(total & 0xffff);
    }
  }
  const buckets = new PreparedDictionaryBuckets(starts, groupStarts);
  return [buckets, total];
}

export function preparedDictionaryBucketsRange(cpu: D, preparedDictionaryBuckets: PreparedDictionaryBuckets, key: usize): [usize, usize] {
  "use inline";
  const base = preparedDictionaryBuckets.groupStarts.room[0 + Math.trunc(key / GROUP_SIZE)];
  const at = (i: usize): usize => base + ((preparedDictionaryBuckets.starts.room[i] - (base & 0xffff)) & 0xffff);
  return [at(key), at(key + 1)];
}

export function preparedDictionaryHash(cpu: D, eightBytes: u64, bucketBits: u32): usize {
  "use inline";
  return usizeOf(wrapU64((eightBytes & 0xffffffffffn) * HASH_MULTIPLIER_64) >> u64((64 - bucketBits) >>> 0));
}

export function newPreparedDictionary(cpu: D, bytes: Bytes): PreparedDictionary {
  const bytes2 = memoryCopied_U8(cpu, bytes);
  let bucketBits: u32 = 17;
  while (int(wrapU64(16n << u64(bucketBits))) < bytes2.length && bucketBits < 22) {
    bucketBits = (bucketBits + 1) >>> 0;
  }
  const count = Math.max(bytes2.length + 1 - 8, 0);
  const room = tryZeroed_U8(cpu, int(wrapU64(1n << u64(bucketBits))));
  for (let offset = 0; offset < count; offset++) {
    const key = preparedDictionaryHash(cpu, load64(bytes2.bytes(), offset), bucketBits);
    room.room[key] = Math.min((room.room[key] + 1) & 255, BUCKET_LIMIT);
  }
  const x: [PreparedDictionaryBuckets, usize] = newPreparedDictionaryBuckets(cpu, room.bytes());
  const buckets = x[0];
  const total = x[1];
  const offsets = tryZeroed_U32(cpu, total);
  for (let offset = count - 1; offset >= 0; offset--) {
    const key = preparedDictionaryHash(cpu, load64(bytes2.bytes(), offset), bucketBits);
    if (room.room[key] !== 0) {
      const next = offset >>> 0;
      offsets.room[preparedDictionaryBucketsRange(cpu, buckets, key)[1] - room.room[key]] = next;
      room.room[key] = (room.room[key] - 1) & 255;
    }
  }
  return new PreparedDictionary(bytes2, bucketBits, buckets, offsets);
}

/** The bytes that `distance` refers to, if the last byte of the dictionary is at `end_distance + 1`. */
export function preparedDictionaryAtDistance(
  cpu: D,
  preparedDictionary: PreparedDictionary,
  distance: usize,
  endDistance: usize,
): Bytes | null {
  if (!(distance >= endDistance)) return null;
  const length = distance - endDistance;
  if (!(preparedDictionary.bytes.length >= length)) return null;
  return preparedDictionary.bytes.room.subarray(preparedDictionary.bytes.length - length, preparedDictionary.bytes.length);
}

/** Matches of four bytes or more, each longer than the one before. `found` gets the distance and the length. */
export function preparedDictionaryFindAll_Fn(
  cpu: D,
  preparedDictionary: PreparedDictionary,
  query: Query,
  found: (a: usize, b: usize) => void,
): void {
  let bestLength: usize = 3;
  const key = preparedDictionaryHash(cpu, query.eightBytes, preparedDictionary.bucketBits);
  const pair: [usize, usize] = preparedDictionaryBucketsRange(cpu, preparedDictionary.buckets, key);
  const bucket: Lasting<u32[]> = subarray(preparedDictionary.offsets.room, pair[0], pair[1]);
  for (const item of bucket) {
    const x: [usize, Bytes] | null = preparedDictionaryWorthComparing(cpu, preparedDictionary, query, item, bestLength);
    if (x === null) continue;
    const distance = x[0];
    const source: Bytes = x[1];
    if (query.data[bestLength] !== source[bestLength]) continue;
    const length = matchLength(cpu, source, query.data);
    if (length > bestLength) {
      bestLength = length;
      found(distance, length);
    }
  }
}

export function preparedDictionaryWorthComparing(
  cpu: D,
  preparedDictionary: PreparedDictionary,
  query: Query,
  offset: usize,
  bestLength: usize,
): [usize, Bytes] | null {
  const source: Bytes = preparedDictionary.bytes.room.subarray(offset, preparedDictionary.bytes.length);
  const distance = query.endDistance + source.length;
  return distance <= query.maxDistance && bestLength <= query.beforeRingEnd && bestLength < Math.min(source.length, query.data.length)
    ? [distance, source]
    : null;
}

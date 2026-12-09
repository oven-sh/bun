// Made by tools/from-rust/bun.sh.
import { u64, wrapU64 } from "dough";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { filledFew } from "../../rust/vec.ts";
import { absDiff, saturatingSubU64 } from "../../rust/integers.ts";
import { COUNT_BITS, RATE, SPLIT_BY_BORDERS_SAMPLE_LEN, SPLIT_BY_CHUNKS_CHUNK_LEN } from "./constants.ts";
import { inRange_256 } from "./zstd-decoder-array.ts";
import { u32Plus } from "./zstd-decoder-bounded.ts";
import { histogramAdd } from "./zstd-encoder-entropy-histogram.ts";

/** `distance` is that of two samples with `first` and `second` events, divided by `second`. */
export function isFar(cpu: D, distance: u32, first: u32, second: u32, penalty: u64): boolean {
  const distance2: u64 = u64(distance);
  const first2: u64 = u64(first);
  const second2: u64 = u64(second);
  return wrapU64(distance2 * second2) >= wrapU64(wrapU64(first2 * second2) * wrapU64(14n + penalty)) / 16n;
}

export function splitByBorders(cpu: D, block: Bytes): usize {
  "use noinline";
  const sample = (start: usize): Lasting<u32[]> => {
    const events: Lasting<u32[]> = filledFew<u32>(256, 0);
    const to = start + SPLIT_BY_BORDERS_SAMPLE_LEN;
    const bytes: Bytes | null = start <= to && to <= 131072 ? block.subarray(start, to) : null;
    histogramAdd(cpu, events, bytes ?? NOTHING);
    return events;
  };
  const distance = (a: Lasting<u32[]>, b: Lasting<u32[]>): u32 => {
    let sum: u32 = 0;
    for (let i = 0; i < 256; i++) {
      sum = u32Plus(cpu, sum, Math.abs((a[i] - b[i]) | 0));
    }
    return sum;
  };
  const first: Lasting<u32[]> = sample(0);
  const last: Lasting<u32[]> = sample(0x20000 - SPLIT_BY_BORDERS_SAMPLE_LEN);
  if (!isFar(cpu, distance(first, last), SPLIT_BY_BORDERS_SAMPLE_LEN, SPLIT_BY_BORDERS_SAMPLE_LEN, 0n)) return 0x20000;
  const middle: Lasting<u32[]> = sample(0 + Math.trunc((0x20000 - SPLIT_BY_BORDERS_SAMPLE_LEN) / 2));
  const fromFirst = distance(first, middle);
  const fromLast = distance(last, middle);
  if (
    Math.imul(SPLIT_BY_BORDERS_SAMPLE_LEN, absDiff(fromFirst, fromLast)) >>> 0 <
    0 + Math.trunc((SPLIT_BY_BORDERS_SAMPLE_LEN * SPLIT_BY_BORDERS_SAMPLE_LEN) / 3)
  )
    return 0x10000;
  if (fromFirst > fromLast) return 0x8000;
  return 0x18000;
}

export function splitByChunks(cpu: D, block: Bytes): usize {
  "use noinline";
  const count = 0 + Math.trunc((SPLIT_BY_CHUNKS_CHUNK_LEN - 1) / RATE);
  const past: Lasting<u32[]> = filledFew<u32>(256, 0);
  const count2 = Math.trunc(131072 / 8192);
  for (let i = 0; i < count2; i++) {
    const chunk = block.subarray(i * 8192, i * 8192 + 8192);
    const events: Lasting<u32[]> = filledFew<u32>(256, 0);
    for (let i2 = 0; i2 < 8192; i2 += RATE) {
      const byte = chunk[i2];
      const at = inRange_256(cpu, byte);
      events[at] = u32Plus(cpu, events[at], ((i << COUNT_BITS) | 1) >>> 0);
    }
    let sum: u32 = 0;
    for (let i2 = 0; i2 < 256; i2++) {
      sum = u32Plus(cpu, sum, Math.abs((past[i2] - (events[i2] >>> COUNT_BITS)) | 0));
    }
    const penalty: u64 = saturatingSubU64(4n, u64(i));
    if (i !== 0 && isFar(cpu, sum, Math.imul(i, count) >>> 0, count, penalty)) return i * SPLIT_BY_CHUNKS_CHUNK_LEN;
    for (let i2 = 0; i2 < 256; i2++) {
      const new_ = events[i2];
      past[i2] = u32Plus(cpu, past[i2], new_ % (1 << COUNT_BITS));
    }
  }
  return 0x20000;
}

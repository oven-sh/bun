// Made by tools/from-rust/bun.sh.
import { load32, subarray } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { roomForSamples } from "../../highway/stages/entropy.ts";
import { listed } from "../../rust/buf.ts";
import { filled, filledFew, pinned } from "../../rust/vec.ts";
import { Histogram16, Histogram256, Histogram64 } from "./records.ts";
import { fnsN1AtMut_U32s272s41, fnsN1AtMut_U32s272s42, inRange_256, inRange_272 } from "./zstd-decoder-array.ts";
import { u32Plus } from "./zstd-decoder-bounded.ts";
import { estimateCounts } from "./zstd-model-bun-highway-zstd-stages.ts";

export function histogramOf(cpu: D, symbols: Bytes): Pinned<Histogram256> {
  const len = symbols.length;
  let x: Lasting<u32[]>;
  if (len < 1500) {
    const counts: Lasting<u32[]> = filledFew<u32>(256, 0);
    histogramAdd(cpu, counts, symbols);
    x = counts;
  } else if (len >= 1500 && len < 0x4000) {
    x = countInterleaved_1(cpu, symbols);
  } else {
    x = countInterleaved_2(cpu, symbols);
  }
  return newHistogram_256(cpu, x);
}

/** See [`estimate_counts`]. */
export function histogramEstimate(cpu: D, symbols: Bytes, sampleLog: u32): Pinned<Histogram256> {
  const counts: Lasting<u32[]> = roomForSamples();
  const x: [u32, u32] | null = estimateCounts(cpu, symbols, sampleLog, counts);
  if (x !== null) {
    const maxSymbol = x[0];
    const largestCount = x[1];
    return pinned(new Histogram256(counts, maxSymbol, largestCount));
  }
  return histogramOf(cpu, symbols);
}

export function newHistogram_16(cpu: D, counts: Lasting<u32[]>): Pinned<Histogram16> {
  let maxSymbol: u32 = 0 as u32;
  let largestCount: u32 = 0 as u32;
  for (let i = 0; i < 16; i++) {
    const count = counts[i];
    maxSymbol = Math.max(maxSymbol, count !== 0 ? i : 0);
    largestCount = Math.max(largestCount, count);
  }
  return pinned(new Histogram16(counts.slice(), maxSymbol, largestCount));
}

export function newHistogram_256(cpu: D, counts: Lasting<u32[]>): Pinned<Histogram256> {
  let maxSymbol: u32 = 0 as u32;
  let largestCount: u32 = 0 as u32;
  const count = Math.min(0x100, 256);
  for (let i = 0; i < count; i++) {
    const count2 = counts[i];
    maxSymbol = Math.max(maxSymbol, count2 !== 0 ? i : 0);
    largestCount = Math.max(largestCount, count2);
  }
  return pinned(new Histogram256(counts, maxSymbol, largestCount));
}

export function newHistogram_64(cpu: D, counts: Lasting<u32[]>): Pinned<Histogram64> {
  let maxSymbol: u32 = 0 as u32;
  let largestCount: u32 = 0 as u32;
  for (let i = 0; i < 64; i++) {
    const count = counts[i];
    maxSymbol = Math.max(maxSymbol, count !== 0 ? i : 0);
    largestCount = Math.max(largestCount, count);
  }
  return pinned(new Histogram64(counts, maxSymbol, largestCount));
}

export function histogramAdd(cpu: D, counts: Lasting<u32[]>, symbols: Bytes): void {
  "use inline";
  for (const symbol of symbols) {
    const at = inRange_256(cpu, symbol);
    counts[at] = u32Plus(cpu, counts[at], 1);
  }
}

/** With several tables, a symbol that repeats does not wait for its last count to be stored. */
export function countInterleaved_1(cpu: D, symbols: Bytes): Lasting<u32[]> {
  "use noinline";
  const sets: Lasting<u32[]> = filled<u32>(1088, 0);
  const length = symbols.length;
  const count = Math.trunc(length / 16);
  const rest = symbols.subarray(length - (length % 16));
  const stripes: Bytes = symbols.subarray(0, count * 16);
  const rest2 = rest;
  let loaded: u32 = 0;
  const to = Math.trunc(stripes.length / 16);
  for (let i = 0; i < to; i++) {
    const stripe = stripes.subarray(i * 16, i * 16 + 16);
    const count2 = Math.trunc(16 / 4);
    for (let index = 0; index < count2; index++) {
      const word = stripe.subarray(index * 4, index * 4 + 4);
      const old = loaded;
      loaded = load32(word, 0);
      const rows: Lasting<u32[]> = fnsN1AtMut_U32s272s41(cpu, sets, index % 1);
      for (let byte = 0; byte < 4; byte++) {
        const table: Lasting<u32[]> = subarray(rows, byte * 272, byte * 272 + 272);
        const index2 = (old >>> (8 * byte)) & 255;
        const at = inRange_272(cpu, index2);
        table[at] = u32Plus(cpu, table[at], 1);
      }
    }
  }
  const counts: Lasting<u32[]> = filledFew<u32>(256, 0);
  const x = loaded;
  histogramAdd(cpu, counts, listed([(x >>> 0) & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]));
  histogramAdd(cpu, counts, rest2);
  for (let i = 0; i < 4; i++) {
    const table: Lasting<u32[]> = subarray(sets, i * 272, i * 272 + 272);
    const count2 = Math.min(256, 272);
    for (let i2 = 0; i2 < count2; i2++) {
      const more = table[i2];
      counts[i2] = u32Plus(cpu, counts[i2], more);
    }
  }
  const at6 = inRange_256(cpu, 0);
  counts[at6] = (counts[at6] - 4) >>> 0;
  return counts;
}

/** With several tables, a symbol that repeats does not wait for its last count to be stored. */
export function countInterleaved_2(cpu: D, symbols: Bytes): Lasting<u32[]> {
  "use noinline";
  const sets: Lasting<u32[]> = filled<u32>(2176, 0);
  const length = symbols.length;
  const count = Math.trunc(length / 16);
  const rest = symbols.subarray(length - (length % 16));
  const stripes: Bytes = symbols.subarray(0, count * 16);
  const rest2 = rest;
  let loaded: u32 = 0;
  const to = Math.trunc(stripes.length / 16);
  for (let i = 0; i < to; i++) {
    const stripe = stripes.subarray(i * 16, i * 16 + 16);
    const count2 = Math.trunc(16 / 4);
    for (let index = 0; index < count2; index++) {
      const word = stripe.subarray(index * 4, index * 4 + 4);
      const old = loaded;
      loaded = load32(word, 0);
      const rows: Lasting<u32[]> = fnsN1AtMut_U32s272s42(cpu, sets, index % 2);
      for (let byte = 0; byte < 4; byte++) {
        const table: Lasting<u32[]> = subarray(rows, byte * 272, byte * 272 + 272);
        const index2 = (old >>> (8 * byte)) & 255;
        const at = inRange_272(cpu, index2);
        table[at] = u32Plus(cpu, table[at], 1);
      }
    }
  }
  const counts: Lasting<u32[]> = filledFew<u32>(256, 0);
  const x = loaded;
  histogramAdd(cpu, counts, listed([(x >>> 0) & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]));
  histogramAdd(cpu, counts, rest2);
  for (let i = 0; i < 8; i++) {
    const table: Lasting<u32[]> = subarray(sets, i * 272, i * 272 + 272);
    const count2 = Math.min(256, 272);
    for (let i2 = 0; i2 < count2; i2++) {
      const more = table[i2];
      counts[i2] = u32Plus(cpu, counts[i2], more);
    }
  }
  const at6 = inRange_256(cpu, 0);
  counts[at6] = (counts[at6] - 4) >>> 0;
  return counts;
}

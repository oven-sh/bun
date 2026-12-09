// Made by tools/from-rust/bun.sh.
import { copyOver, ctz64, int, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { kept } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { zeros } from "../../rust/buf.ts";
import { filledFew, madeTimes, pinned } from "../../rust/vec.ts";
import { bitWidthU32, divCeil, isPowerOfTwo, usizeOf, usizeOfInt, wrappingShrU64 } from "../../rust/integers.ts";
import { wrappingShlU64 } from "../../rust/formatting.ts";
import { wrappingAbsI16, wrappingMulUsize } from "../../rust/rare.ts";
import { BATCH, HUFFMAN_TABLE_LOG_MAX, LOADED, MORE_ZEROS, TABLE_LOG_MAX } from "./constants.ts";
import { Buckets } from "./records.ts";
import { HuffmanWeights, Row } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";
import { BUCKET_STARTS, ROWS } from "./tables-2.ts";
import { bitsBelowMark, loadFrom } from "./zstd-decoder-bits.ts";
import {
  fnsN1At_Row128,
  fnsN1At_Row64,
  fnsN1At_Rows1282,
  fnsN1At_U1616,
  fnsN1At_U16256,
  fnsN1At_U8128,
  inRange_128,
  inRange_16,
  inRange_2048,
  inRange_256,
} from "./zstd-decoder-array.ts";
import { isizeMinus, u16Minus, u16Plus, u32Minus, u32Plus, u8Plus, usizeMinus, usizePlus } from "./zstd-decoder-bounded.ts";
import { SPREAD_EMPTY_128, readCounts_136, spreadFill_128 } from "./zstd-decoder-fse.ts";

/** Reads the description at the start of `src`. */
export function readHuffmanWeights(cpu: D, src: Bytes): Pinned<HuffmanWeights> {
  const buckets = BUCKETS_EMPTY(cpu);
  const x: [Lasting<u32[]>, u32, usize] = bucketsRead(cpu, buckets, src);
  const rankCounts: Lasting<u32[]> = x[0].slice();
  const tableLog = x[1];
  const len = x[2];
  const x2: Bytes = kept(buckets.weights);
  const x3: Lasting<u32[]> = rankCounts.slice();
  let sum: u32 = 0;
  for (const item of rankCounts) {
    sum = sum + item;
  }
  return pinned(new HuffmanWeights(x2.slice(), x3.slice(), sum, tableLog, len));
}

export function BUCKETS_EMPTY(cpu: D): Pinned<Buckets> {
  return pinned(new Buckets(new Uint8Array(256), zeros(2048), filledFew<u16>(256, 0)));
}

export function bucketsAdd(cpu: D, buckets: Pinned<Buckets>, symbol: usize, weight: u8, bucket: u8): void {
  "use inline";
  const at = inRange_256(cpu, symbol);
  buckets.weights[at] = weight;
  const at7 = inRange_256(cpu, bucket);
  const index = buckets.ends[at7];
  const at8 = inRange_2048(cpu, index);
  buckets.symbols[at8] = symbol & 255;
  buckets.ends[at7] = u16Plus(cpu, buckets.ends[at7], 1);
}

/** Returns how many symbols have each weight, the length of the longest code and that of the description. */
export function bucketsRead(cpu: D, buckets: Pinned<Buckets>, src: Bytes): [Lasting<u32[]>, u32, usize] {
  "use inline";
  copyOver(buckets.ends, 0, BUCKET_STARTS());
  if (!(src.length > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  const rest = src.subarray(1);
  const header = src[0];
  const rest2 = rest;
  let listed2: usize;
  let len: usize;
  if (header >= 127 && header - 127 >= 1) {
    const listed3 = header - 127;
    const len2 = divCeil(listed3, 2);
    if (!(len2 <= rest2.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
    const pairs: Bytes = rest2.subarray(0, len2);
    let count = 0;
    let count2 = 0;
    outer: for (const part of pairs) {
      if (!(count < listed3)) break;
      const all: Lasting<u8[]> = [part >> 4, part & 15];
      for (const item of all) {
        if (!(count < listed3)) break outer;
        const i = count2++;
        count++;
        bucketsAdd(cpu, buckets, i, item, item);
      }
    }
    listed2 = listed3;
    len = len2;
  } else {
    if (!(header <= rest2.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
    const compressed: Bytes = rest2.subarray(0, header);
    listed2 = bucketsDecompress(cpu, buckets, compressed);
    len = header;
  }
  buckets.ends[0] = (buckets.ends[0] + fnsN1At_U16256(cpu, buckets.ends, MORE_ZEROS)) & 0xffff;
  const counts: Lasting<u32[]> = filledFew<u32>(16, 0);
  let counted: u32 = 0 as u32;
  let twiceTotal: u32 = 0 as u32;
  for (let weight = 0; weight < 16; weight++) {
    counts[weight] = u16Minus(cpu, fnsN1At_U16256(cpu, buckets.ends, weight), fnsN1At_U1616(cpu, BUCKET_STARTS(), weight));
    const next = u32Plus(cpu, twiceTotal, (counts[weight] << weight) >>> 0);
    counted = u32Plus(cpu, counted, counts[weight]);
    twiceTotal = next;
  }
  const total = 0 + Math.trunc(u32Minus(cpu, twiceTotal, counts[0]) / 2);
  const tableLog = bitWidthU32(total);
  if (total === 0 || tableLog > HUFFMAN_TABLE_LOG_MAX || counted !== listed2)
    throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  const missing = (((1 << tableLog) >>> 0) - total) >>> 0;
  if (!isPowerOfTwo(missing)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  const lastWeight = bitWidthU32(missing);
  const at6 = inRange_16(cpu, lastWeight);
  counts[at6] = (counts[at6] + 1) >>> 0;
  bucketsAdd(cpu, buckets, listed2, lastWeight & 255, lastWeight & 255);
  if (counts[1] === 0) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  return [counts, tableLog, len + 1];
}

/** Returns how many weights there are: at most 255. Sorting takes no time while each one waits for the one before. */
export function bucketsDecompress(cpu: D, buckets: Pinned<Buckets>, src: Bytes): usize {
  "use inline";
  const ranks: Lasting<i16[]> = filledFew<i16>(128, 0);
  const spread = SPREAD_EMPTY_128(cpu);
  const description = readCounts_136(cpu, src, TABLE_LOG_MAX, subarray(ranks, 0, 92));
  const log = description.tableLog;
  if (log === TABLE_LOG_MAX && description.maxSymbol > 11) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  const to = description.maxSymbol + 1;
  const used: Lasting<i16[]> | null = to <= 128 ? subarray(ranks, 0, to) : null;
  if (used === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  spreadFill_128(cpu, spread, used, log);
  for (let i = 0; i < used.length; i++) {
    used[i] = wrappingAbsI16(used[i]);
  }
  const table: Lasting<Pinned<Row>[]> = madeTimes(64, () => ROW_EMPTY());
  const rowsByRank: Lasting<Pinned<Row>[]> = fnsN1At_Rows1282(cpu, ROWS, log % 2);
  const count = Math.min(64, int(wrapU64(1n << u64(log))));
  for (let i = 0; i < count; i++) {
    const row = table[i];
    const weight = fnsN1At_U8128(cpu, spread.symbols, int(u64(wrappingMulUsize(i, spread.stride)) & u64(int(wrapU64(1n << u64(log))) - 1)));
    const at = inRange_128(cpu, weight);
    row.become(fnsN1At_Row128(cpu, rowsByRank, usizeOfInt(ranks[at])).copy());
    row.weight = weight;
    row.otherBucket = weight === 0 ? MORE_ZEROS : weight;
    ranks[at] = ((ranks[at] + 1) << 16) >> 16;
  }
  const padded: Bytes = zeros(136);
  const to2 = 8 + src.length;
  if (!(8 <= to2 && to2 <= 136)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  padded.set(src, 8);
  const bitsBelow = (position: usize): u64 => {
    const lowest = position + (64 - LOADED);
    return wrapU64(loadFrom(cpu, padded, (0 + Math.trunc(lowest / 8)) % 128) << u64(int(wrapU64(~u64(lowest)) % u64(8)))) | 1n;
  };
  const after = (row: Pinned<Row>, bits: Ref<u64>): Pinned<Row> => {
    const taken: u64 = wrappingShrU64(bits.value >> 1n, row.invertedWidth);
    bits.value = wrappingShlU64(bits.value, row.width);
    return fnsN1At_Row64(cpu, table, usizePlus(cpu, row.baseline, usizeOf(taken)));
  };
  const start = 8 * description.len;
  const position = bitsBelowMark(cpu, src, description.len);
  let position2: usize = position as usize;
  if (position2 < start + 2 * log) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  let bits: u64 = bitsBelow(position2);
  const lent = new Ref<u64>(bits);
  const result = after(fnsN1At_Row128(cpu, rowsByRank, 1), lent);
  bits = lent.value;
  let current: Pinned<Row> = result;
  const lent2 = new Ref<u64>(bits);
  const result2 = after(fnsN1At_Row128(cpu, rowsByRank, 1), lent2);
  bits = lent2.value;
  let other: Pinned<Row> = result2;
  let count2: usize = 0;
  for (;;) {
    position2 = usizeMinus(cpu, position2, ctz64(bits));
    const loaded: u64 = bitsBelow(position2);
    if (count2 + BATCH > 254 || position2 < start + BATCH * TABLE_LOG_MAX) {
      bits = loaded;
      break;
    }
    const end = 0 + Math.trunc(BATCH / 2);
    for (let pair = 0; pair < end; pair++) {
      bucketsAdd(cpu, buckets, count2, current.weight, current.weight);
      bucketsAdd(cpu, buckets, count2 + 1, other.weight, other.otherBucket);
      count2 += 2;
      const width = u8Plus(cpu, current.width, other.width);
      const lent3 = new Ref<u64>(bits);
      const result3 = after(current, lent3);
      bits = lent3.value;
      current = result3;
      const lent4 = new Ref<u64>(bits);
      const result4 = after(other, lent4);
      bits = lent4.value;
      other = result4;
      if (pair === 0) bits = wrappingShlU64(loaded, width);
    }
  }
  let left: int = usizeMinus(cpu, position2, start);
  while (count2 < 254) {
    bucketsAdd(cpu, buckets, count2, current.weight, current.weight);
    left = isizeMinus(cpu, left, current.width);
    const x = other;
    const lent3 = new Ref<u64>(bits);
    const result3 = after(current, lent3);
    bits = lent3.value;
    current = x;
    other = result3;
    count2++;
    if (left < 0) {
      bucketsAdd(cpu, buckets, count2, current.weight, current.weight);
      return count2 + 1;
    }
  }
  throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
}

export function ROW_EMPTY(): Pinned<Row> {
  return pinned(new Row(0, 0, 0, 0, 0));
}

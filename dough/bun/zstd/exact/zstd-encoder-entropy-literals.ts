// Made by tools/from-rust/bun.sh.
import { bitOf, int, subarray, u64, wrapU64 } from "dough";
import { Ref, USIZE_MAX, wrappingAdd } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { bytesOf64, listed } from "../../rust/buf.ts";
import { pinned } from "../../rust/vec.ts";
import { FOUR_STREAMS_FROM, LOOKS_RANDOM_SAMPLE_LEN } from "./constants.ts";
import { Description, EntropyHuffmanTable, FormatEncoding } from "./records.ts";
import { LiteralTables, LiteralsPlan, Reuse, Strategy } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Tuning, ZstdDecoderErrorError } from "./records-3.ts";
import { arrayGetOrAllocate_EntropyHuffmanTableFn } from "./zstd-decoder-array.ts";
import { bytesPut, isOneByteRepeated } from "./zstd-encoder-bytes.ts";
import { histogramEstimate, histogramOf } from "./zstd-encoder-entropy-histogram.ts";
import {
  ENTROPY_HUFFMAN_TABLE_EMPTY,
  entropyHuffmanTableBuild,
  entropyHuffmanTableBuildFromWeights,
  entropyHuffmanTableBuildQuickly,
  entropyHuffmanTableCompressedLen,
  entropyHuffmanTableDescribe,
  entropyHuffmanTableHasCodesFor,
} from "./zstd-encoder-entropy-huffman.ts";
import { DESCRIPTION_EMPTY, descriptionOf, descriptionWrite, entropyHuffmanTableCompress } from "./zstd-encoder-entropy-huffman-3.ts";
import { strategyWorthItBelow } from "./zstd-encoder-parameters.ts";

/** `content` is all `len` literals, or the one that they repeat. */
export function writePlain(cpu: D, encoding: FormatEncoding, len: usize, content: Bytes, out: Bytes): usize {
  let header: u32;
  let headerLen: usize;
  const len2 = len >>> 0;
  if (len2 < 32) {
    header = (len2 << 3) >>> 0;
    headerLen = 1;
  } else if (len2 < 0x1000) {
    header = ((len2 << 4) | 4) >>> 0;
    headerLen = 2;
  } else {
    header = ((len2 << 4) | 12) >>> 0;
    headerLen = 3;
  }
  const headerLen2: usize = headerLen;
  const x = (header | encoding) >>> 0;
  const header2: Bytes = listed([(x >>> 0) & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
  const write = (): true | null => {
    if (!(headerLen2 <= out.length)) return null;
    const start = out.subarray(0, headerLen2);
    const rest = out.subarray(headerLen2);
    const start2 = start;
    const rest2 = rest;
    if (!(headerLen2 <= 4)) return null;
    const x2: true | null = bytesPut(cpu, start2, header2.subarray(0, headerLen2));
    if (x2 === null) return null;
    return bytesPut(cpu, rest2, content);
  };
  const x2: true | null = write();
  if (x2 === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  return headerLen2 + content.length;
}

export function literalsWriteRepeated(cpu: D, literals: Bytes, out: Bytes): usize {
  if (!(1 <= literals.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const first: Bytes = literals.subarray(0, 1);
  return writePlain(cpu, FormatEncoding.Rle, literals.length, first, out);
}

export function compressedHeaderLen(cpu: D, len: usize): usize {
  return 3 + bitOf(len >= 0x400) + bitOf(len >= 0x4000);
}

/** Fills `header`, which is 3 to 5 bytes long. */
export function writeCompressedHeader(
  cpu: D,
  header: Bytes,
  encoding: FormatEncoding,
  isSingleStream: boolean,
  len: usize,
  compressedLen: usize,
): void {
  let format: u64;
  let bits: i32;
  const x = header.length;
  if (x === 3) {
    format = u64(bitOf(!isSingleStream));
    bits = 10;
  } else if (x === 4) {
    format = 2n;
    bits = 14;
  } else {
    format = 3n;
    bits = 18;
  }
  const value: u64 = u64(encoding) | wrapU64(format << 2n) | wrapU64(u64(len) << 4n) | wrapU64(u64(compressedLen) << u64((4 + bits) | 0));
  const all = bytesOf64(value);
  const count = Math.min(header.length, 8);
  for (let i = 0; i < count; i++) {
    const from = all[i];
    header[i] = from;
  }
}

/** Going by samples. */
export function looksRandom(cpu: D, literals: Bytes): boolean {
  if (literals.length < 10 * LOOKS_RANDOM_SAMPLE_LEN) return false;
  const samples: Bytes | null = literals.length >= 4096 ? literals.subarray(0, 4096) : null;
  const samples2: Bytes | null = literals.length >= 4096 ? literals.subarray(literals.length - 4096) : null;
  const largest = (sample: Bytes): usize => histogramOf(cpu, sample).largestCount;
  let sum: usize = 0;
  for (const item of [samples, samples2] as const) {
    if (item === null) continue;
    sum = sum + largest(item);
  }
  return sum <= int(u64(2 * LOOKS_RANDOM_SAMPLE_LEN) >> 7n) + 4;
}

/** For the `len` literals that it was made for, given what headers add to compressed ones. */
export function literalsPlanEstimatedLen(cpu: D, literalsPlan: LiteralsPlan, len: usize, overhead: usize): usize {
  const x = literalsPlan.encoding;
  if (x === FormatEncoding.Basic) return len;
  if (x === FormatEncoding.Rle) return 1;
  return literalsPlan.estimatedLen + literalsPlan.description.len + overhead;
}

export function LITERAL_TABLES_EMPTY(cpu: D): Pinned<LiteralTables> {
  return pinned(new LiteralTables(null, null, Reuse.Never));
}

export function literalTablesLoad(cpu: D, literalTables: Pinned<LiteralTables>, weights: Bytes, log: u32, reuse: Reuse): void {
  const lent = new Ref<Pinned<EntropyHuffmanTable> | null>(literalTables.current);
  let given: Pinned<EntropyHuffmanTable>;
  try {
    given = arrayGetOrAllocate_EntropyHuffmanTableFn(cpu, lent, (): Pinned<EntropyHuffmanTable> => ENTROPY_HUFFMAN_TABLE_EMPTY(cpu));
  } finally {
    literalTables.current = lent.value;
  }
  const result: Pinned<EntropyHuffmanTable> = given;
  entropyHuffmanTableBuildFromWeights(cpu, result, weights, log);
  literalTables.reuse = reuse;
}

export function literalTablesCopyFrom(cpu: D, literalTables: Pinned<LiteralTables>, other: Pinned<LiteralTables>): void {
  const table = other.current;
  if (table !== null) {
    const next = pinned(table.copy());
    const lent = new Ref<Pinned<EntropyHuffmanTable> | null>(literalTables.current);
    let given: Pinned<EntropyHuffmanTable>;
    try {
      given = arrayGetOrAllocate_EntropyHuffmanTableFn(cpu, lent, (): Pinned<EntropyHuffmanTable> => ENTROPY_HUFFMAN_TABLE_EMPTY(cpu));
    } finally {
      literalTables.current = lent.value;
    }
    const result: Pinned<EntropyHuffmanTable> = given;
    result.become(next);
  }
  literalTables.reuse = other.reuse;
}

/** Returns the length of the section. */
export function literalTablesCompress(
  cpu: D,
  literalTables: Pinned<LiteralTables>,
  literals: Bytes,
  tuning: Tuning,
  hasFewMatches: boolean,
  out: Bytes,
): [usize, FormatEncoding] {
  const len = literals.length;
  const x = literalTables.reuse;
  const minLen = x === Reuse.Always ? 6 : tuning.strategy < Strategy.Lazy2 ? 64 : 8 << Math.min(9 - tuning.strategy, 1);
  if ((tuning.strategy !== Strategy.Fast || tuning.targetLength === 0) && len >= minLen) {
    const headerLen = compressedHeaderLen(cpu, len);
    if (out.length <= headerLen) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
    const header = out.subarray(0, headerLen);
    const rest = out.subarray(headerLen);
    const header2 = header;
    const rest2 = rest;
    const isSingleStream = len < FOUR_STREAMS_FROM || ((literalTables.reuse as Reuse) === Reuse.Always && headerLen === 3);
    const compressed: [usize, FormatEncoding] | null = literalTablesCompressStreams(
      cpu,
      literalTables,
      literals,
      tuning.strategy,
      hasFewMatches,
      isSingleStream,
      rest2,
    );
    if (compressed !== null) {
      const written = compressed[0];
      const encoding = compressed[1];
      if (written < strategyWorthItBelow(cpu, tuning.strategy, len)) {
        if (written === 1 && (len >= 8 || isOneByteRepeated(cpu, literals)))
          return [literalsWriteRepeated(cpu, literals, out), FormatEncoding.Rle];
        writeCompressedHeader(cpu, header2, encoding, isSingleStream, len, written);
        return [headerLen + written, encoding];
      }
    }
  }
  return [writePlain(cpu, FormatEncoding.Basic, literals.length, literals, out), FormatEncoding.Basic];
}

/** A length of 1 can stand for literals that are all the same. */
export function literalTablesCompressStreams(
  cpu: D,
  literalTables: Pinned<LiteralTables>,
  literals: Bytes,
  strategy: Strategy,
  hasFewMatches: boolean,
  isSingleStream: boolean,
  out: Bytes,
): [usize, FormatEncoding] | null {
  const len = literals.length;
  const prefersReuse = strategy < Strategy.Lazy && len <= 0x400;
  const repeat = (table: Pinned<EntropyHuffmanTable>, out2: Bytes): [usize, FormatEncoding] | null => {
    const written: usize | null = entropyHuffmanTableCompress(cpu, table, literals, out2, isSingleStream);
    return written !== null ? [written, FormatEncoding.Repeat] : null;
  };
  const x: Pinned<EntropyHuffmanTable> | null = literalTables.current;
  if (x !== null && literalTables.reuse === Reuse.Always && prefersReuse) return repeat(x, out);
  if (hasFewMatches && looksRandom(cpu, literals)) return null;
  const isHurried = strategy < Strategy.Optimal;
  const histogram = isHurried ? histogramEstimate(cpu, literals, strategy < Strategy.Greedy ? 12 : 14) : histogramOf(cpu, literals);
  if (histogram.largestCount === len) return [1, FormatEncoding.Rle];
  if (histogram.largestCount <= int(u64(len) >> 7n) + 4) return null;
  const to = histogram.maxSymbol + 1;
  const counts: Lasting<u32[]> = to <= 256 ? subarray(histogram.counts, 0, to) : [];
  const x2: Pinned<EntropyHuffmanTable> | null = literalTables.current;
  let x3: Pinned<EntropyHuffmanTable> | null;
  if (x2 !== null) {
    const x5 = literalTables.reuse as Reuse;
    let x4: boolean;
    switch (x5) {
      case Reuse.Never: {
        x4 = false;
        break;
      }
      case Reuse.IfComplete: {
        x4 = entropyHuffmanTableHasCodesFor(cpu, x2, counts);
        break;
      }
      default: {
        x4 = true;
        break;
      }
    }
    x3 = x4 ? x2 : null;
  } else {
    x3 = null;
  }
  if (x3 !== null && prefersReuse) {
    const current = x3;
    return repeat(current, out);
  }
  const lent = new Ref<Pinned<EntropyHuffmanTable> | null>(literalTables.candidate);
  let given: Pinned<EntropyHuffmanTable>;
  try {
    given = arrayGetOrAllocate_EntropyHuffmanTableFn(cpu, lent, (): Pinned<EntropyHuffmanTable> => ENTROPY_HUFFMAN_TABLE_EMPTY(cpu));
  } finally {
    literalTables.candidate = lent.value;
  }
  const result: Pinned<EntropyHuffmanTable> = given;
  if (!isHurried || entropyHuffmanTableBuildQuickly(cpu, result, histogram, len) === null) {
    const isShort = strategy === Strategy.Optimal && len < FOUR_STREAMS_FROM;
    entropyHuffmanTableBuild(cpu, result, counts, len, strategy >= Strategy.Ultra || isShort);
  }
  let result2: usize | ThrownZstdDecoderErrorError;
  try {
    result2 = entropyHuffmanTableDescribe(cpu, result, out);
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    result2 = e;
  }
  if (!!(result2 instanceof ThrownZstdDecoderErrorError)) return null;
  const descriptionLen = result2 as usize;
  const isTooLong = descriptionLen + 12 >= len;
  const newLen = (): usize => descriptionLen + entropyHuffmanTableCompressedLen(cpu, result, counts);
  if (x3 !== null) {
    const current = x3 as Pinned<EntropyHuffmanTable>;
    if (entropyHuffmanTableCompressedLen(cpu, current, counts) <= newLen() || isTooLong) return repeat(current, out);
  }
  if (isTooLong || (hasFewMatches && newLen() >= strategyWorthItBelow(cpu, strategy, len))) return null;
  if (!(descriptionLen <= out.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const out2: Bytes = out.subarray(descriptionLen);
  const written: usize | null = entropyHuffmanTableCompress(cpu, result, literals, out2, isSingleStream);
  return written !== null ? [descriptionLen + written, FormatEncoding.Compressed] : null;
}

/** `None` if there is a gain, but the table for it cannot be described. */
export function literalTablesPlan(cpu: D, literalTables: Pinned<LiteralTables>, literals: Bytes, tuning: Tuning): LiteralsPlan | null {
  const len = literals.length;
  const plain = (encoding: FormatEncoding): LiteralsPlan | null => new LiteralsPlan(encoding, DESCRIPTION_EMPTY(cpu), 0);
  const tooFew = literalTables.reuse === Reuse.Always ? 6 : 63;
  if (!(tuning.strategy !== Strategy.Fast || tuning.targetLength === 0) || len <= tooFew) return plain(FormatEncoding.Basic);
  const histogram = histogramOf(cpu, literals);
  if (histogram.largestCount === len) return plain(FormatEncoding.Rle);
  if (histogram.largestCount <= int(u64(len) >> 7n) + 4) return plain(FormatEncoding.Basic);
  const to = histogram.maxSymbol + 1;
  const counts: Lasting<u32[]> = to <= 256 ? subarray(histogram.counts, 0, to) : [];
  const lent = new Ref<Pinned<EntropyHuffmanTable> | null>(literalTables.candidate);
  let given: Pinned<EntropyHuffmanTable>;
  try {
    given = arrayGetOrAllocate_EntropyHuffmanTableFn(cpu, lent, (): Pinned<EntropyHuffmanTable> => ENTROPY_HUFFMAN_TABLE_EMPTY(cpu));
  } finally {
    literalTables.candidate = lent.value;
  }
  const result: Pinned<EntropyHuffmanTable> = given;
  entropyHuffmanTableBuild(cpu, result, counts, len, tuning.strategy >= Strategy.Ultra);
  const estimatedLen = entropyHuffmanTableCompressedLen(cpu, result, counts);
  let result2: Pinned<Description> | null;
  try {
    result2 = descriptionOf(cpu, result);
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    result2 = null;
  }
  const descriptionLen = result2 !== null ? result2.len : USIZE_MAX;
  const newLen = wrappingAdd(estimatedLen, descriptionLen);
  const x: Pinned<EntropyHuffmanTable> | null = literalTables.current;
  let x2: Pinned<EntropyHuffmanTable> | null;
  if (x !== null) {
    const x4 = literalTables.reuse as Reuse;
    let x3: boolean;
    switch (x4) {
      case Reuse.Never: {
        x3 = false;
        break;
      }
      case Reuse.IfComplete: {
        x3 = entropyHuffmanTableHasCodesFor(cpu, x, counts);
        break;
      }
      default: {
        x3 = true;
        break;
      }
    }
    x2 = x3 ? x : null;
  } else {
    x2 = null;
  }
  if (x2 !== null) {
    const current = x2 as Pinned<EntropyHuffmanTable>;
    const oldLen = entropyHuffmanTableCompressedLen(cpu, current, counts);
    if (oldLen < len && (oldLen <= newLen || wrappingAdd(descriptionLen, 12) >= len)) {
      const base = new LiteralsPlan(FormatEncoding.Repeat, DESCRIPTION_EMPTY(cpu), 0);
      return new LiteralsPlan(base.encoding, base.description, oldLen);
    }
  }
  if (newLen >= len) return plain(FormatEncoding.Basic);
  return result2 !== null ? new LiteralsPlan(FormatEncoding.Compressed, result2, estimatedLen) : null;
}

/** For a part of the literals of `plan`. Also tells whether later parts can repeat its table. */
export function literalTablesWritePart(
  cpu: D,
  literalTables: Pinned<LiteralTables>,
  plan: LiteralsPlan,
  literals: Bytes,
  describesTable: boolean,
  out: Bytes,
): [usize, boolean] | null {
  const len = literals.length;
  const x = plan.encoding;
  let table: Pinned<EntropyHuffmanTable> | null;
  matched: {
    switch (x) {
      case FormatEncoding.Rle: {
        if (len !== 0) return [literalsWriteRepeated(cpu, literals, out), false];
        break;
      }
      case FormatEncoding.Compressed: {
        if (len !== 0) {
          table = literalTables.candidate;
          break matched;
        }
        break;
      }
      case FormatEncoding.Repeat: {
        if (len !== 0) {
          table = literalTables.current;
          break matched;
        }
        break;
      }
    }
    return [writePlain(cpu, FormatEncoding.Basic, literals.length, literals, out), false];
  }
  if (table === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const table2 = table;
  const headerLen = compressedHeaderLen(cpu, len + (describesTable ? 200 : 0));
  const isSingleStream = headerLen === 3;
  if (!(headerLen <= out.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  const header = out.subarray(0, headerLen);
  const rest = out.subarray(headerLen);
  const header2 = header;
  let rest2: Bytes = rest;
  let encoding: FormatEncoding = FormatEncoding.Repeat as FormatEncoding;
  let written: usize = 0 as usize;
  if (describesTable) {
    const x2: true | null = descriptionWrite(cpu, plan.description, rest2);
    if (x2 === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
    encoding = FormatEncoding.Compressed as FormatEncoding;
    written = plan.description.len;
    rest2 = written <= rest2.length ? rest2.subarray(written) : NOTHING;
  }
  const streamsLen: usize | null = entropyHuffmanTableCompress(cpu, table2, literals, rest2, isSingleStream);
  if (streamsLen === null) return null;
  written += streamsLen;
  if ((!describesTable && written >= len) || headerLen < compressedHeaderLen(cpu, written))
    return [writePlain(cpu, FormatEncoding.Basic, literals.length, literals, out), false];
  writeCompressedHeader(cpu, header2, encoding, isSingleStream, len, written);
  return [headerLen + written, true];
}

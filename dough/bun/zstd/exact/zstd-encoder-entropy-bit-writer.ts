// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, store64, u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { wrappingShrU64 } from "../../rust/integers.ts";
import { wrappingShlU64 } from "../../rust/formatting.ts";
import { BIT_WRITER_WORD_LEN } from "./constants.ts";
import { BitWriter } from "./records.ts";
import { WordWriter, ZstdStagesProgress, ZstdStagesTables } from "./records-3.ts";
import { u32Plus, u64Minus } from "./zstd-decoder-bounded.ts";
import { zstdStagesWriteSequences_Sequence } from "./zstd-model-bun-highway-zstd-stages.ts";

export function newWordWriter(cpu: D, out: Bytes): Pinned<WordWriter> | null {
  "use inline";
  if (!(out.length >= BIT_WRITER_WORD_LEN)) return null;
  const last = (out.length - BIT_WRITER_WORD_LEN) >>> 0;
  const to = last + BIT_WRITER_WORD_LEN;
  if (!(to <= out.length)) return null;
  return pinned(new WordWriter(out.subarray(0, to), last, 0));
}

export function wordWriterPut(cpu: D, wordWriter: Pinned<WordWriter>, word: u64, len: u32): true | null {
  "use inline";
  const found: usize | null = wordWriter.position <= wordWriter.last ? wordWriter.position : null;
  if (found === null) {
  }
  if (found === null) return null;
  const to = found + BIT_WRITER_WORD_LEN;
  if (!(found <= to && to <= wordWriter.out.length)) return null;
  const bytes: Bytes = wordWriter.out.subarray(found, to);
  if (!(bytes.length === 8)) return null;
  store64(bytes, 0, word);
  wordWriter.position = found + len;
  return true;
}

/** Room for two words, which count as far as it [`advance`](Self::advance)s. */
export function wordWriterTwoWords(cpu: D, wordWriter: Pinned<WordWriter>): Bytes | null {
  "use inline";
  if (!(wordWriter.position <= wordWriter.out.length)) return null;
  const from = wordWriter.position;
  return wordWriter.out.length - from >= 16 ? wordWriter.out.subarray(from, from + 16) : null;
}

export function newBitWriter(cpu: D, out: Bytes): Pinned<BitWriter> | null {
  "use inline";
  const x: Pinned<WordWriter> | null = newWordWriter(cpu, out);
  if (x === null) return null;
  return pinned(new BitWriter(x.moved(), 0n, 0));
}

/** The lowest `count` bits of `value`. At most 63 bits can be pending. */
export function bitWriterAdd(cpu: D, bitWriter: Pinned<BitWriter>, value: u32, count: u32): void {
  "use inline";
  bitWriterAddAll(cpu, bitWriter, u64(value) & u64Minus(cpu, wrappingShlU64(1n, count), 1n), count);
}

/** For a `value` without higher bits. */
export function bitWriterAddAll(cpu: D, bitWriter: Pinned<BitWriter>, value: u64, count: u32): void {
  "use inline";
  bitWriter.bits |= wrappingShlU64(value, bitWriter.count);
  bitWriter.count = u32Plus(cpu, bitWriter.count, count);
}

/** See [`write_sequences`]. After a flush. */
export function bitWriterAddSequences(
  cpu: D,
  bitWriter: Pinned<BitWriter>,
  tables: Pinned<ZstdStagesTables>,
  sequences: Lasting<u32[]>,
  states: Lasting<u32[]>,
): usize {
  const progress = pinned(new ZstdStagesProgress(bitWriter.words.position, bitWriter.bits, bitWriter.count, states.slice()));
  const left = zstdStagesWriteSequences_Sequence(cpu, tables, sequences, bitWriter.words.out, progress);
  copyOver(states, 0, progress.states);
  bitWriter.words.position = progress.position;
  bitWriter.bits = progress.bits;
  bitWriter.count = progress.bitCount;
  return left;
}

/** Leaves at most 7 bits pending. */
export function bitWriterFlush(cpu: D, bitWriter: Pinned<BitWriter>): true | null {
  "use inline";
  const x: true | null = wordWriterPut(cpu, bitWriter.words, bitWriter.bits, 0 + Math.trunc(bitWriter.count / 8));
  if (x === null) return null;
  bitWriter.bits = wrappingShrU64(bitWriter.bits, (bitWriter.count & 0xfffffff8) >>> 0);
  bitWriter.count %= 8;
  return true;
}

/** The length of the stream. */
export function bitWriterFinish(cpu: D, bitWriter: Pinned<BitWriter>): usize | null {
  "use inline";
  bitWriterAdd(cpu, bitWriter, 1, 1);
  const x: true | null = bitWriterFlush(cpu, bitWriter);
  if (x === null) return null;
  const self = bitWriter.words;
  return self.position < self.last ? self.position + bitOf(bitWriter.count > 0) : null;
}

// Made by tools/from-rust/bun.sh.
import { int, store64, u64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Buf } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { CODE_LENGTH_BITS, SPARE } from "./constants.ts";
import { BitWriter, BitWriterBits } from "./records.ts";
import { BIT_WRITER_WORD } from "./tables.ts";
import { memoryGrow_U8, memoryTryReserve_U8 } from "./brotli-memory.ts";

export function bitWriterBitsThen(cpu: D, bitWriterBits: BitWriterBits, next: BitWriterBits): BitWriterBits {
  "use inline";
  return new BitWriterBits((bitWriterBits.count + next.count) >>> 0, bitWriterBits.value | wrapU64(next.value << u64(bitWriterBits.count)));
}

export function codeBits(cpu: D, code: u64): BitWriterBits {
  "use inline";
  const value: u64 = code >> u64(CODE_LENGTH_BITS);
  return new BitWriterBits(
    int(code & 0xffffffffn) % (1 << CODE_LENGTH_BITS),
    value >> u64((64 - CODE_LENGTH_BITS - (int(code & 0xffffffffn) % (1 << CODE_LENGTH_BITS))) >>> 0),
  );
}

export function bitWriterDefault(cpu: D): Pinned<BitWriter> {
  return pinned(new BitWriter(new Buf(), 0));
}

/** Writing `bytes` more bytes will not allocate. */
export function bitWriterTryReserve(cpu: D, bitWriter: Pinned<BitWriter>, bytes: usize): void {
  const needed = 0 + Math.trunc(bitWriter.position / 8) + bytes + SPARE;
  const additional = Math.max(needed - bitWriter.buffer.length, 0);
  memoryTryReserve_U8(cpu, bitWriter.buffer, additional);
}

export function bitWriterForgetCompleteBytes(cpu: D, bitWriter: Pinned<BitWriter>): void {
  const at = 0 + Math.trunc(bitWriter.position / 8);
  const incomplete: u8 | null = at < bitWriter.buffer.length ? bitWriter.buffer.room[at] : null;
  bitWriter.buffer.room[0] = incomplete !== null ? incomplete : 0;
  bitWriter.position %= 8;
}

export function bitWriterRewind(cpu: D, bitWriter: Pinned<BitWriter>, position: usize): void {
  bitWriter.position = position >>> 0;
  bitWriter.buffer.room[0 + Math.trunc(position / 8)] &= ((1 << (position % 8)) - 1) & 255;
}

export function bitWriterWriteBits(cpu: D, bitWriter: Pinned<BitWriter>, bits: BitWriterBits): void {
  const at = 0 + Math.trunc(bitWriter.position / 8);
  if (at + BIT_WRITER_WORD > bitWriter.buffer.length) memoryGrow_U8(cpu, bitWriter.buffer, at + BIT_WRITER_WORD);
  const word: Bytes = bitWriter.buffer.room.subarray(at, at + BIT_WRITER_WORD);
  const joined: u64 = u64(word[0]) | wrapU64(bits.value << u64(bitWriter.position % 8));
  store64(word, 0, joined);
  bitWriter.position = (bitWriter.position + bits.count) >>> 0;
}

export function bitWriterWriteEach_U16Fn(cpu: D, bitWriter: Pinned<BitWriter>, items: Lasting<u16[]>, codeOf: (a: u16) => u64): void {
  "use cold";
  for (const item of items) {
    bitWriterWriteBits(cpu, bitWriter, codeBits(cpu, codeOf(item)));
  }
}

export function bitWriterWriteEach_U32Fn(cpu: D, bitWriter: Pinned<BitWriter>, items: Lasting<u32[]>, codeOf: (a: u32) => u64): void {
  "use cold";
  for (const item of items) {
    bitWriterWriteBits(cpu, bitWriter, codeBits(cpu, codeOf(item)));
  }
}

export function bitWriterWriteEach_U8Fn(cpu: D, bitWriter: Pinned<BitWriter>, items: Bytes, codeOf: (a: u8) => u64): void {
  "use cold";
  for (const item of items) {
    bitWriterWriteBits(cpu, bitWriter, codeBits(cpu, codeOf(item)));
  }
}

/** `write` returns the new position. */
export function bitWriterWriteWith_Fn(cpu: D, bitWriter: Pinned<BitWriter>, write: (a: Pinned<Buf>, b: usize) => usize): void {
  bitWriter.position = write(bitWriter.buffer, bitWriter.position) >>> 0;
}

/** At a byte boundary. */
export function bitWriterWriteBytes(cpu: D, bitWriter: Pinned<BitWriter>, bytes: Uint8Array): void {
  const start = 0 + Math.trunc(bitWriter.position / 8);
  const at = Math.min(bytes.length, bitWriter.buffer.length - start);
  const fit = bytes.subarray(0, at);
  const rest = bytes.subarray(at);
  const fit2 = fit;
  const rest2 = rest;
  bitWriter.buffer.room.set(fit2, start);
  bitWriter.buffer.add(rest2);
  bitWriter.position = (bitWriter.position + (Math.imul(8, bytes.length >>> 0) >>> 0)) >>> 0;
  const at6 = start + bytes.length;
  if (at6 < bitWriter.buffer.length) {
    bitWriter.buffer.room[at6] = 0;
    return;
  }
}

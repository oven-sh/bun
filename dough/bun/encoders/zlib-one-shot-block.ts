// Made by tools/from-rust/bun.sh.
import { bitOf, store64, u64 } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { divCeil, wrappingShrU64 } from "../rust/integers.ts";
import { wrappingShlU64 } from "../rust/formatting.ts";
import { BIT_WRITER_SLACK, MAX_STORED_LEN, STORED } from "./constants.ts";
import { BitWriterBitWriter, BlockBlock, BlockStream, BorrowedBufU8, DeflateBits, DeflateErrorErrorKind } from "./records.ts";
import { Scratch, ThrownDeflateErrorError } from "./records-3.ts";
import { blockBlockPlan, blockBlockStartNext, blockBlockWrite } from "./deflate-encoder-block.ts";
import { bitWriterBitWriterEndAfter, bitWriterBitWriterLend_Fn } from "./zlib-one-shot-bit-writer.ts";
import { sinkBytesUpTo, sinkWrite } from "./zlib-one-shot-output.ts";

export function blockStreamWriteStored(cpu: D, blockStream: Pinned<BlockStream>, data: Uint8Array, isFinal: boolean): void {
  const isFinal2 = isFinal && blockStream.endsWithInput;
  for (;;) {
    const at = Math.min(data.length, MAX_STORED_LEN);
    const block = data.subarray(0, at);
    const rest = data.subarray(at);
    const block2 = block;
    const rest2 = rest;
    const len = block2.length >>> 0;
    const output: Bytes = sinkBytesUpTo(cpu, blockStream.sink, bitWriterBitWriterEndAfter(cpu, blockStream.writer, 35) + BIT_WRITER_SLACK);
    blockStream.writer = blockStream.writer.withBuffer(
      blockStream.writer.buffer | wrappingShlU64(u64(bitOf(isFinal2 && rest2.length === 0) | (STORED << 1)), blockStream.writer.count),
    );
    blockStream.writer = blockStream.writer.withCount((blockStream.writer.count + 3) >>> 0);
    blockStream.writer = blockStream.writer.withBuffer(blockStream.writer.buffer | wrappingShlU64(0n, blockStream.writer.count));
    blockStream.writer = blockStream.writer.withCount((blockStream.writer.count + (((0 - blockStream.writer.count) >>> 0) % 8)) >>> 0);
    blockStream.writer = blockStream.writer.withBuffer(
      blockStream.writer.buffer | wrappingShlU64(u64((len | (~len << 16)) >>> 0), blockStream.writer.count),
    );
    blockStream.writer = blockStream.writer.withCount((blockStream.writer.count + 32) >>> 0);
    const rest3: Bytes | null = blockStream.writer.position <= output.length ? output.subarray(blockStream.writer.position) : null;
    const to: Bytes | null = rest3 !== null ? (rest3.length >= 8 ? rest3.subarray(0, 8) : null) : null;
    if (to !== null) store64(to, 0, blockStream.writer.buffer);
    blockStream.writer = blockStream.writer.withBuffer(
      wrappingShrU64(blockStream.writer.buffer, (blockStream.writer.count & 0xfffffff8) >>> 0),
    );
    blockStream.writer = blockStream.writer.withPosition(blockStream.writer.position + (0 + Math.trunc(blockStream.writer.count / 8)));
    blockStream.writer = blockStream.writer.withCount(blockStream.writer.count % 8);
    const start = bitWriterBitWriterEndAfter(cpu, blockStream.writer, 0);
    sinkWrite(cpu, blockStream.sink, start, block2);
    blockStream.writer = new BitWriterBitWriter(0n, 0, start + block2.length);
    data = rest2;
    if (data.length === 0) return;
  }
}

export function blockStreamStoredCost(cpu: D, blockStream: Pinned<BlockStream>, data: Uint8Array): usize {
  return (wrappingSub(0, blockStream.writer.count + 3) % 8) + 32 + 40 * (divCeil(data.length, MAX_STORED_LEN) - 1) + 8 * data.length;
}

/** `block` stands for `data`. */
export function blockStreamWriteTokens(
  cpu: D,
  blockStream: Pinned<BlockStream>,
  data: Uint8Array,
  block: Pinned<BlockBlock>,
  scratch: Pinned<Scratch>,
  isFinal: boolean,
): void {
  const plan = blockBlockPlan(cpu, block, false, scratch);
  if (3 + blockStreamStoredCost(cpu, blockStream, data) <= plan.bits) {
    blockStreamWriteStored(cpu, blockStream, data, isFinal);
  } else {
    const isFinal2 = isFinal && blockStream.endsWithInput;
    const output: Bytes = sinkBytesUpTo(
      cpu,
      blockStream.sink,
      bitWriterBitWriterEndAfter(cpu, blockStream.writer, plan.bits) + BIT_WRITER_SLACK,
    );
    const write = (room: Pinned<BorrowedBufU8>, bits: Ref<DeflateBits>): boolean => blockBlockWrite(cpu, block, plan, isFinal2, room, bits);
    const lent = new Ref<BitWriterBitWriter>(blockStream.writer);
    const result = bitWriterBitWriterLend_Fn(cpu, lent, output, write);
    blockStream.writer = lent.value;
    if (!result) {
      throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.InsufficientSpace });
    }
  }
  blockBlockStartNext(cpu, block);
}

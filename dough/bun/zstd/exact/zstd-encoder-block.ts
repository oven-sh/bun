// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, store16 } from "dough";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { listed } from "../../rust/buf.ts";
import { BLOCK_HEADER_LEN } from "./constants.ts";
import { BlockType, BlockWriter, Changes, CodeKind, Content } from "./records.ts";
import { Output, Reuse } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Tuning, ZstdDecoderErrorError } from "./records-3.ts";
import { outputAppend, outputLend } from "./zstd-model-bun-zstd-decoder-output.ts";
import { inRange_3 } from "./zstd-decoder-array.ts";
import { isOneByteRepeated } from "./zstd-encoder-bytes.ts";
import { entropyEntropyAccept, entropyEntropyCompress } from "./zstd-encoder-entropy.ts";
import { worstCaseLen } from "./zstd-encoder.ts";
import { streamLenMax } from "./zstd-encoder-sequences.ts";

function putBlockHeader(to: Bytes, kind: BlockType, len: usize, isLast: boolean): void {
  const value = (bitOf(isLast) | (kind << 1) | (len << 3)) >>> 0;
  to[2] = value >>> 16;
  store16(to, 0, value & 0xffff);
}

export function blockHeader(cpu: D, kind: BlockType, len: usize, isLast: boolean): Bytes {
  const value = (bitOf(isLast) | (kind << 1) | (len << 3)) >>> 0;
  const low = (value >>> 0) & 255;
  const middle = (value >>> 8) & 255;
  const high = (value >>> 16) & 255;
  return listed([low, middle, high]);
}

export function blockAppend(cpu: D, out: Pinned<Output>, bytes: Bytes): void {
  if (outputAppend(cpu, out, bytes) < bytes.length) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
}

export function blockWriteRaw(cpu: D, bytes: Bytes, isLast: boolean, out: Pinned<Output>): void {
  blockAppend(cpu, out, blockHeader(cpu, BlockType.Raw, bytes.length, isLast));
  blockAppend(cpu, out, bytes);
}

export function blockWriteRepeated(cpu: D, bytes: Bytes, isLast: boolean, out: Pinned<Output>): void {
  blockAppend(cpu, out, blockHeader(cpu, BlockType.Rle, bytes.length, isLast));
  if (!(1 <= bytes.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  blockAppend(cpu, out, bytes.subarray(0, 1));
}

/** Up to `len` bytes, split into a header and the rest. */
export function roomForBlock(cpu: D, out: Pinned<Output>, len: usize): [Bytes, Bytes] {
  const written = out.position;
  const all = outputLend(cpu, out, len);
  const room: Bytes = written <= all.length ? all.subarray(written) : NOTHING;
  if (!(room.length >= 3)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  return [room.subarray(0, 3), room.subarray(3)];
}

/** An attempt at compressing it that takes more is not worth it. */
export function contentLenMax(cpu: D, content: Pinned<Content>): usize {
  const forParts = content.literals.length + streamLenMax(cpu, content.sequences, content.counts) + 0x200;
  return Math.min(forParts, worstCaseLen(cpu, content.bytes.length));
}

/** The table of a dictionary has codes for the offsets of the first block. They can be larger in later ones. */
export function blockWriterDistrustOffsetTable(cpu: D, blockWriter: Pinned<BlockWriter>): void {
  const at = inRange_3(cpu, CodeKind.Offset);
  if (blockWriter.entropy.codes.reuse[at] === Reuse.Always) {
    blockWriter.entropy.codes.reuse[at] = Reuse.IfComplete as Reuse;
    return;
  }
}

export function blockWriterWriteUncompressed(
  cpu: D,
  blockWriter: Pinned<BlockWriter>,
  bytes: Bytes,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  if (!blockWriter.isAtStart && isOneByteRepeated(cpu, bytes)) {
    blockWriteRepeated(cpu, bytes, isLast, out);
    return;
  }
  blockWriteRaw(cpu, bytes, isLast, out);
}

/** As one block. */
export function blockWriterWrite(
  cpu: D,
  blockWriter: Pinned<BlockWriter>,
  content: Pinned<Content>,
  tuning: Tuning,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  const x: [Bytes, Bytes] = roomForBlock(cpu, out, contentLenMax(cpu, content));
  const start: Bytes = x[0];
  const rest: Bytes = x[1];
  const x2: [usize, Changes] | null = entropyEntropyCompress(cpu, blockWriter.entropy, content, tuning, rest);
  if (x2 !== null && x2[0] < 25 && !blockWriter.isAtStart && isOneByteRepeated(cpu, content.bytes)) {
    blockWriteRepeated(cpu, content.bytes, isLast, out);
  } else if (x2 !== null) {
    const len = x2[0];
    const changes = x2[1];
    putBlockHeader(start, BlockType.Compressed, len, isLast);
    out.position += Math.min(BLOCK_HEADER_LEN + len, out.bytes.length - out.position);
    entropyEntropyAccept(cpu, blockWriter.entropy, changes);
    copyOver(blockWriter.repeats, 0, content.repeats);
  } else {
    blockWriterWriteUncompressed(cpu, blockWriter, content.bytes, isLast, out);
  }
  blockWriterDistrustOffsetTable(cpu, blockWriter);
}

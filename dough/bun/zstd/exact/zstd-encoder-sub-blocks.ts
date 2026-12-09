// Made by tools/from-rust/bun.sh.
import { copyOver, subarray } from "dough";
import { Ref } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { checkedDivUsize } from "../../rust/rare.ts";
import { BLOCK_HEADER_LEN, BYTE, MIN_MATCH, SECTION_HEADER_LEN } from "./constants.ts";
import { BlockType, BlockWriter, Budget, Changes, Content, FormatEncoding } from "./records.ts";
import { LiteralsPlan, Output, SubBlocks } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Tuning, ZstdDecoderErrorError } from "./records-3.ts";
import { put3 } from "./members.ts";
import { blockHeader, blockWriteRaw, blockWriteRepeated, roomForBlock } from "./zstd-encoder-block.ts";
import { isOneByteRepeated } from "./zstd-encoder-bytes.ts";
import { literalTablesPlan, literalTablesWritePart, literalsPlanEstimatedLen } from "./zstd-encoder-entropy-literals.ts";
import { entropyEntropyAccept } from "./zstd-encoder-entropy.ts";
import { codeTablesEstimatedLen, codeTablesPlan, codeTablesWritePart } from "./zstd-encoder-entropy-codes.ts";
import { worstCaseLen } from "./zstd-encoder.ts";
import { repeatsAfter, sequenceLiteralLen, sequenceMatchBase, sequenceOffset } from "./zstd-encoder-sequences.ts";
import { strategyWorthItBelow } from "./zstd-encoder-parameters.ts";
import { splitOff_SequenceRangeToUsize, splitOff_U8RangeToUsize } from "./zstd-model-core-slice.ts";

/** How many of `sequences` go into the next block. */
export function budgetSequenceCount(cpu: D, budget: Budget, sequences: Lasting<u32[]>, isFirst: boolean): usize {
  let cost: usize = isFirst ? 120 * BYTE : 0;
  let len: usize = 0;
  const to = Math.trunc(sequences.length / 3);
  for (let index = 0; index < to; index++) {
    const sequence: Lasting<u32[]> = subarray(sequences, index * 3, index * 3 + 3);
    const literalLen = sequenceLiteralLen(cpu, sequence) & 0xffff;
    cost += literalLen * budget.perLiteral + budget.perSequence;
    len += literalLen + (sequenceMatchBase(cpu, sequence) & 0xffff) + MIN_MATCH;
    if (cost > budget.perBlock && (index === 0 || cost < len * BYTE)) return Math.max(index, 1);
  }
  return Math.trunc(sequences.length / 3);
}

/** Leaves them for the next block if they do not get smaller. */
export function zstdEncoderSubBlocksSubBlocksWrite7921(
  cpu: D,
  subBlocks: Pinned<SubBlocks>,
  count: usize,
  literalsLen2: usize,
  isLast: boolean,
): void {
  const left = pinned(subBlocks.left.copy());
  const lent = new Ref<Lasting<u32[]>>(left.sequences);
  const result = splitOff_SequenceRangeToUsize(cpu, lent, [count, count]);
  left.sequences = lent.value;
  if (result === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const lent2 = new Ref<Bytes>(left.literals);
  const result2 = splitOff_U8RangeToUsize(cpu, lent2, [literalsLen2, literalsLen2]);
  left.literals = lent2.value;
  if (result2 === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const to = Math.trunc(result.length / 3);
  let sum: u32 = 0;
  for (let i = 0; i < to; i++) {
    sum = sum + ((sequenceMatchBase(cpu, subarray(result, i * 3, i * 3 + 3)) + MIN_MATCH) >>> 0);
  }
  const len = literalsLen2 + sum;
  if (!(len <= left.bytes.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  left.bytes = left.bytes.subarray(len);
  const entropy = subBlocks.writer.entropy;
  const x: [Bytes, Bytes] = roomForBlock(cpu, subBlocks.out, 4 * worstCaseLen(cpu, len) + 0x100);
  const header: Bytes = x[0];
  const out: Bytes = x[1];
  const x2: [usize, boolean] | null = literalTablesWritePart(
    cpu,
    entropy.literals,
    subBlocks.literalsPlan,
    result2,
    subBlocks.needsLiteralTable,
    out,
  );
  if (x2 === null) return;
  const literalsLen3 = x2[0];
  const hasLiteralTable = x2[1];
  if (!(literalsLen3 <= out.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const x3: [usize, boolean] | null = codeTablesWritePart(
    cpu,
    entropy.codes,
    subBlocks.codesPlan,
    result,
    subBlocks.needsCodeTables,
    out.subarray(literalsLen3),
  );
  if (x3 === null) return;
  const codesLen = x3[0];
  const hasCodeTables = x3[1];
  const contentLen = literalsLen3 + codesLen;
  if (BLOCK_HEADER_LEN + contentLen < len) {
    put3(cpu, header, 0, blockHeader(cpu, BlockType.Compressed, contentLen, isLast));
    subBlocks.out.position += Math.min(BLOCK_HEADER_LEN + contentLen, subBlocks.out.bytes.length - subBlocks.out.position);
    subBlocks.left.become(left.copy());
    subBlocks.needsLiteralTable &&= !hasLiteralTable;
    subBlocks.needsCodeTables &&= !hasCodeTables;
  }
}

/** False if one uncompressed block is better. */
export function tryWrite(
  cpu: D,
  writer: Pinned<BlockWriter>,
  content: Pinned<Content>,
  tuning: Tuning,
  targetLen: usize,
  isLast: boolean,
  out: Pinned<Output>,
): boolean {
  const writtenBefore = out.position;
  const literalsPlan: LiteralsPlan | null = literalTablesPlan(cpu, writer.entropy.literals, content.literals, tuning);
  if (literalsPlan === null) return false;
  const codesPlan = codeTablesPlan(cpu, writer.entropy.codes, content.sequences, content.counts, tuning.strategy);
  const hasNewLiteralTable = literalsPlan.encoding === FormatEncoding.Compressed;
  const blocks = pinned(new SubBlocks(writer, literalsPlan, codesPlan.moved(), content.copy(), hasNewLiteralTable, true, out));
  if (Math.trunc(content.sequences.length / 3) !== 0) {
    const literalCount2 = content.literals.length;
    const forLiterals = literalsPlanEstimatedLen(cpu, blocks.literalsPlan, literalCount2, SECTION_HEADER_LEN);
    const forCodes = codeTablesEstimatedLen(cpu, writer.entropy.codes, blocks.codesPlan, content.counts);
    const forRest = forCodes + SECTION_HEADER_LEN + BLOCK_HEADER_LEN;
    const total = forLiterals + forRest;
    if (total > content.bytes.length) return false;
    const blockCount = Math.max(0 + Math.trunc((total + (0 + Math.trunc(targetLen / 2))) / targetLen), 1);
    const budget = new Budget(
      0 + Math.trunc((total * BYTE) / blockCount),
      checkedDivUsize(forLiterals * BYTE, literalCount2) ?? BYTE,
      0 + Math.trunc((forRest * BYTE) / Math.trunc(content.sequences.length / 3)),
    );
    const end = blockCount - 1;
    for (let index = 0; index < end; index++) {
      const left: Lasting<u32[]> = blocks.left.sequences;
      const count = budgetSequenceCount(cpu, budget, left, index === 0);
      if (count === Math.trunc(left.length / 3)) break;
      const to = Math.trunc(left.length / 3);
      const rows: Lasting<u32[]> = count <= to ? subarray(left, 0, count * 3) : [];
      const to2 = Math.trunc(rows.length / 3);
      let sum: usize = 0;
      for (let i = 0; i < to2; i++) {
        sum = sum + sequenceLiteralLen(cpu, subarray(rows, i * 3, i * 3 + 3));
      }
      zstdEncoderSubBlocksSubBlocksWrite7921(cpu, blocks, count, sum, false);
    }
  }
  const sequences: Lasting<u32[]> = blocks.left.sequences;
  const literals = blocks.left.literals;
  zstdEncoderSubBlocksSubBlocksWrite7921(cpu, blocks, Math.trunc(sequences.length / 3), literals.length, isLast);
  if (blocks.needsCodeTables && blocks.codesPlan.chosen.len !== 0) return false;
  let repeats: Lasting<u32[]> = content.repeats.slice();
  if (blocks.left.bytes.length !== 0) {
    blockWriteRaw(cpu, blocks.left.bytes, isLast, blocks.out);
    if (Math.trunc(blocks.left.sequences.length / 3) !== 0) {
      const kept2 = Math.trunc(content.sequences.length / 3) - Math.trunc(blocks.left.sequences.length / 3);
      const to = Math.trunc(content.sequences.length / 3);
      const count = Math.min(to, kept2);
      let sum: Lasting<u32[]> = writer.repeats.slice();
      for (let i = 0; i < count; i++) {
        const it: Lasting<u32[]> = subarray(content.sequences, i * 3, i * 3 + 3);
        sum = repeatsAfter(cpu, sum, sequenceOffset(cpu, it), sequenceLiteralLen(cpu, it) !== 0);
      }
      repeats = sum;
    }
  }
  const len = content.bytes.length;
  const written = blocks.out.position - writtenBefore;
  if (written >= strategyWorthItBelow(cpu, tuning.strategy, len) + BLOCK_HEADER_LEN) return false;
  const changes = new Changes(hasNewLiteralTable && !blocks.needsLiteralTable, blocks.codesPlan.chosen.choice);
  entropyEntropyAccept(cpu, writer.entropy, changes);
  copyOver(writer.repeats, 0, repeats);
  return true;
}

export function zstdEncoderSubBlocksSubBlocksWrite7922(
  cpu: D,
  writer: Pinned<BlockWriter>,
  content: Pinned<Content>,
  tuning: Tuning,
  targetLen: usize,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  "use noinline";
  const writtenBefore = out.position;
  if (
    !writer.isAtStart &&
    Math.trunc(content.sequences.length / 3) < 4 &&
    content.literals.length < 10 &&
    isOneByteRepeated(cpu, content.bytes)
  ) {
    blockWriteRepeated(cpu, content.bytes, isLast, out);
    return;
  }
  let result: boolean | ThrownZstdDecoderErrorError;
  try {
    result = tryWrite(cpu, writer, content, tuning, targetLen, isLast, out);
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    result = e;
  }
  if (
    (!(result instanceof ThrownZstdDecoderErrorError) && !result) ||
    (result instanceof ThrownZstdDecoderErrorError && result.error === ZstdDecoderErrorError.DstSizeTooSmall)
  ) {
    out.position = Math.min(out.position, writtenBefore);
    blockWriteRaw(cpu, content.bytes, isLast, out);
    return;
  }
  const result2 = result as boolean | ThrownZstdDecoderErrorError;
  if (result2 instanceof ThrownZstdDecoderErrorError) throw result2;
}

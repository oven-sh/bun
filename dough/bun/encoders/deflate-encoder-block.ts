// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { either } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Vec, filledFew, pinned } from "../rust/vec.ts";
import { reserveExactlyU32 } from "../rust/spare.ts";
import { deflateBitCount, deflateBits, deflateCount, deflateCountRoughly, deflateExtraBits } from "../highway/deflate/parse.ts";
import { deflateFixedBits, deflateLength, deflateMakeCodes, deflateStartBlock, deflateUpperHalf } from "../highway/deflate/parse.ts";
import {
  DYNAMIC,
  END_OF_BLOCK,
  FIRST_LENGTH_SYMBOL,
  LITLEN_SYMBOLS,
  MAX_BATCH,
  MAX_MATCH_LEN,
  MAX_OVERRUN,
  MAX_TOKENS,
  RESERVED_SYMBOLS,
  STATIC,
} from "./constants.ts";
import { BlockBlock, BorrowedBufU8, DeflateBits, DeflateCodes, DeflateErrorErrorKind, DeflateSums } from "./records.ts";
import { Estimate } from "./records-2.ts";
import { Plan, Scratch, ThrownDeflateErrorError } from "./records-3.ts";
import { FIXED } from "./tables.ts";
import { encodersHighwayDeflateDeflateSum, encodersHighwayDeflateDeflateWrite } from "./encoders-bun-highway-deflate.ts";
import { deflateLog2, tokenForMatch } from "./highway-deflate.ts";
import { offsetSlotOf } from "./deflate-format.ts";
import { borrowedCursorAppend_U8, borrowedCursorWithUnfilledBuf_U8BoolFn } from "./encoders-core-io.ts";

export function blockBlockDefault(cpu: D): Pinned<BlockBlock> {
  return pinned(new BlockBlock(new Vec<u32>(), 0, new Vec<u16>(), [null, null], [false, false], false, false, false));
}

export function newEstimate(cpu: D, frequencies: Lasting<u16[]>): Estimate {
  const x: [DeflateSums, DeflateSums, DeflateSums] = encodersHighwayDeflateDeflateSum(cpu, frequencies);
  const literals = x[0];
  const lengths = x[1];
  const distances = x[2];
  const cost = (sums: DeflateSums, all: u32): u32 => Math.max((Math.imul(sums.symbols, deflateLog2(cpu, all)) >>> 0) - sums.timesLog, 0);
  const either2 = (literals.symbols + lengths.symbols) >>> 0;
  const different = (((literals.different + lengths.different) >>> 0) + distances.different) >>> 0;
  const x2 = literals.symbols;
  const sum = deflateUpperHalf(cpu, frequencies);
  const x3 = distances.symbols;
  const x4 = frequencies[FIRST_LENGTH_SYMBOL];
  const to = FIRST_LENGTH_SYMBOL + 5;
  const to2 = LITLEN_SYMBOLS + 3;
  const both2: Pinned<Vec<u16>> = pinned(new Vec<u16>());
  for (let i = FIRST_LENGTH_SYMBOL; i < to; i++) {
    both2.push(frequencies[i]);
  }
  for (let i = LITLEN_SYMBOLS; i < to2; i++) {
    both2.push(frequencies[i]);
  }
  const all: Lasting<u16[]> = both2.all();
  let sum2: u16 = 0;
  for (const item of all) {
    sum2 = sum2 + item;
  }
  return new Estimate(
    x2,
    sum,
    x3,
    x4,
    sum2,
    cost(literals, either2),
    (cost(lengths, either2) + cost(distances, distances.symbols)) >>> 0,
    Math.imul(0x100, (100 + (Math.imul(4, different) >>> 0)) >>> 0) >>> 0,
  );
}

/** It is full with `len` tokens, each of which is a match or up to two literals. It is clear. */
export function blockBlockTryReserve(cpu: D, blockBlock: Pinned<BlockBlock>, len: usize, maxInput: usize): void {
  const capacity = Math.min(Math.min(len, maxInput), MAX_TOKENS) + (0 + Math.trunc(Math.min(maxInput, MAX_BATCH + MAX_OVERRUN) / 2) + 16);
  blockBlock.frequencies.reserve((3 - Math.trunc(blockBlock.frequencies.length / 320)) * 320);
  blockBlock.frequencies.resize(960, 0);
  reserveExactlyU32(blockBlock.tokens, Math.min(capacity, MAX_TOKENS));
  if (true === null) {
    throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
  }
}

export function blockBlockStartEmpty(cpu: D, blockBlock: Pinned<BlockBlock>): void {
  blockBlock.tokens.length = 0;
  blockBlock.len = 0;
  const old = blockBlock.isCounted;
  blockBlock.isCounted = false as boolean;
  blockBlock.wasCounted = old;
  const x: [[u32 | null, u32 | null], [boolean, boolean]] = [
    [null, null],
    [false, false],
  ];
  const lhs: [u32 | null, u32 | null] = x[0];
  const lhs2: [boolean, boolean] = x[1];
  blockBlock.estimates = lhs;
  blockBlock.areRough = lhs2;
}

/** For `len` more bytes of input. */
export function blockBlockHasRoom(cpu: D, blockBlock: Pinned<BlockBlock>, len: u32): boolean {
  return 0 + Math.trunc(len / 2) + 16 <= Math.min(blockBlock.tokens.capacity(), MAX_TOKENS) - blockBlock.tokens.length;
}

/** With the frequencies of this block, or of the one before. */
export function blockBlockRoom(cpu: D, blockBlock: Pinned<BlockBlock>): [Pinned<Vec<u32>>, Lasting<u16[]>] | null {
  const to = Math.trunc(blockBlock.frequencies.length / 320);
  if (!(to > 0)) return null;
  return [blockBlock.tokens, subarray(blockBlock.frequencies.room, 0, 320)];
}

export function blockBlockAddLongestMatches(cpu: D, blockBlock: Pinned<BlockBlock>, count: usize, distance: u32): true | null {
  const token = tokenForMatch(cpu, MAX_MATCH_LEN, distance);
  blockBlock.len += count;
  blockBlock.tokens.resize(blockBlock.len, token);
  blockBlock.estimates = [null, blockBlock.estimates[1]];
  const to = Math.trunc(blockBlock.frequencies.length / 320);
  if (!(to > 0)) return null;
  const frequencies: Lasting<u16[]> = subarray(blockBlock.frequencies.room, 0, 320);
  const old = blockBlock.isCounted;
  blockBlock.isCounted = true as boolean;
  if (!old) frequencies.fill(0);
  const at = LITLEN_SYMBOLS - RESERVED_SYMBOLS - 1;
  frequencies[at] = (frequencies[at] + (count & 0xffff)) & 0xffff;
  const at7 = LITLEN_SYMBOLS + offsetSlotOf(cpu, distance);
  if (!(at7 < 320)) return null;
  frequencies[at7] = (frequencies[at7] + (count & 0xffff)) & 0xffff;
  return true;
}

/** Adds the block before, which was a short batch, to others like it. `None` if it has not been counted. */
export function blockBlockAddUp(cpu: D, blockBlock: Pinned<BlockBlock>, isFirst: boolean): Lasting<u16[]> | null {
  const to = Math.trunc(blockBlock.frequencies.length / 320);
  if (!(to >= 2)) return null;
  const latest: Lasting<u16[]> = subarray(blockBlock.frequencies.room, 0, 320);
  const sums: Lasting<u16[]> = subarray(blockBlock.frequencies.room, 320, 640);
  if (!blockBlock.wasCounted) return null;
  for (let i = 0; i < 320; i++) {
    sums[i] = ((isFirst ? 0 : sums[i]) + latest[i]) & 0xffff;
  }
  return sums;
}

/** What has been added to an empty block, which is written next. */
export function blockBlockTakeInAll(cpu: D, blockBlock: Pinned<BlockBlock>): void {
  blockBlock.isCounted = false as boolean;
  blockBlock.len = blockBlock.tokens.length;
}

/** After tokens have been added, with what they stand for if time is short. Returns the estimate for these. */
export function blockBlockTakeInOrEnd(cpu: D, blockBlock: Pinned<BlockBlock>, input: Bytes | null): Estimate | null {
  const to = Math.trunc(blockBlock.frequencies.length / 320);
  if (!(to >= 3)) return null;
  const frequencies: Lasting<u16[]> = subarray(blockBlock.frequencies.room, 0, 320);
  const added: Lasting<u16[]> = subarray(blockBlock.frequencies.room, 640, 960);
  if (!(blockBlock.len <= blockBlock.tokens.length)) return null;
  const tokens: Lasting<u32[]> = subarray(blockBlock.tokens.room, blockBlock.len, blockBlock.tokens.length);
  const input2: Bytes | null = input !== null && tokens.length >= 1200 ? input : null;
  if (input2 !== null) {
    const x: true | null = deflateCountRoughly(cpu, tokens, input2, added);
    if (x === null) {
      return null;
    }
  } else {
    deflateCount(cpu, tokens, added);
  }
  const latest = newEstimate(cpu, added);
  const old = blockBlock.isCounted;
  blockBlock.isCounted = true as boolean;
  if (!old) {
    copyOver(frequencies, 0, added);
    blockBlock.estimates = [(((latest.literalCost + latest.matchCost) >>> 0) + latest.headerCost) >>> 0, blockBlock.estimates[1]];
  } else {
    const both2: Lasting<u16[]> = filledFew<u16>(320, 0);
    for (let i = 0; i < 320; i++) {
      const added2 = added[i];
      both2[i] = (frequencies[i] + added2) & 0xffff;
    }
    const x: u32 | null = blockBlock.estimates[0];
    let x2: u32;
    if (x !== null) {
      x2 = x;
    } else {
      const self = newEstimate(cpu, frequencies);
      x2 = (((self.literalCost + self.matchCost) >>> 0) + self.headerCost) >>> 0;
    }
    const self = newEstimate(cpu, both2);
    const together = (((self.literalCost + self.matchCost) >>> 0) + self.headerCost) >>> 0;
    const chance = input2 !== null ? 0x1f400 : 0;
    if (
      blockBlock.len !== 0 &&
      (((x2 + ((((latest.literalCost + latest.matchCost) >>> 0) + latest.headerCost) >>> 0)) >>> 0) + chance) >>> 0 < together
    ) {
      blockBlock.estimates = [blockBlock.estimates[0], (((latest.literalCost + latest.matchCost) >>> 0) + latest.headerCost) >>> 0];
      blockBlock.areRough = [blockBlock.areRough[0], input2 !== null];
      return latest;
    }
    copyOver(frequencies, 0, both2);
    blockBlock.estimates = [together, blockBlock.estimates[1]];
  }
  blockBlock.areRough = [either(blockBlock.areRough[0], input2 !== null), blockBlock.areRough[1]];
  blockBlock.len = blockBlock.tokens.length;
  return latest;
}

/** What a plan has on top of the likely number of bits. */
export function blockBlockMargin(cpu: D, blockBlock: Pinned<BlockBlock>): u32 {
  return bitOf(blockBlock.areRough[0]) * (0 + Math.trunc((blockBlock.len >>> 0) / 2) + 0x800);
}

/** After a plan has failed. `false` if that is not why. */
export function blockBlockCountExactly(cpu: D, blockBlock: Pinned<BlockBlock>): boolean {
  const to = Math.trunc(blockBlock.frequencies.length / 320);
  if (blockBlock.len <= blockBlock.tokens.length && to > 0) {
    const tokens: Lasting<u32[]> = subarray(blockBlock.tokens.room, 0, blockBlock.len);
    const frequencies: Lasting<u16[]> = subarray(blockBlock.frequencies.room, 0, 320);
    deflateCount(cpu, tokens, frequencies);
  }
  const old = blockBlock.areRough[0];
  blockBlock.areRough = [false, blockBlock.areRough[1]];
  return old;
}

/** The shorter way to write it. */
export function blockBlockPlan(cpu: D, blockBlock: Pinned<BlockBlock>, onlyFixed: boolean, scratch: Pinned<Scratch>): Plan {
  const margin = blockBlockMargin(cpu, blockBlock);
  const to = Math.trunc(blockBlock.frequencies.length / 320);
  if (!(to > 0)) return planDefault(cpu);
  const frequencies: Lasting<u16[]> = subarray(blockBlock.frequencies.room, 0, 320);
  blockBlock.wasFixed = true as boolean;
  if (!blockBlock.isCounted) {
    if (onlyFixed || blockBlock.len < 32) {
      const sum = deflateLength(cpu, blockBlock.tokens.all(), FIXED().first, FIXED().second);
      const bits2 = (((3 + sum) >>> 0) + 7) >>> 0;
      const dynamic: Pinned<Scratch> | null = null as Pinned<Scratch> | null;
      const from = 0 + Math.trunc(blockBlock.len / 2);
      const middle: Lasting<u32[]> | null =
        from <= blockBlock.tokens.length ? subarray(blockBlock.tokens.room, from, blockBlock.tokens.length) : null;
      let isUniform: boolean;
      done3: {
        if (middle !== null && middle.length >= 3) {
          const a = middle[0];
          const b = middle[1];
          const c = middle[2];
          if (a === b && b === c) {
            isUniform = true;
            break done3;
          }
        }
        isUniform = false;
      }
      if (onlyFixed || bits2 < (isUniform ? 140 : 280)) return new Plan(bits2, dynamic);
    }
    deflateCount(cpu, blockBlock.tokens.all(), frequencies);
    blockBlock.isCounted = true as boolean;
  }
  frequencies[END_OF_BLOCK] = 1;
  const extraBits2 = (((3 + deflateExtraBits(cpu, frequencies)) >>> 0) + margin) >>> 0;
  const fixed = new Plan((extraBits2 + deflateFixedBits(cpu, frequencies)) >>> 0, null);
  let holds: boolean = fixed.bits >= 2000;
  if (!holds) {
    const self = newEstimate(cpu, frequencies);
    holds =
      (((extraBits2 + (0 + Math.trunc(((((self.literalCost + self.matchCost) >>> 0) + self.headerCost) >>> 0) / 0x100))) >>> 0) + 16) >>>
        0 <=
      fixed.bits;
  }
  const mayHeaderPay = holds;
  if (onlyFixed || !mayHeaderPay) return fixed;
  const bits = (extraBits2 + deflateMakeCodes(cpu, frequencies)) >>> 0;
  if (fixed.bits <= bits) return fixed;
  blockBlock.wasFixed = false as boolean;
  return new Plan(bits, scratch);
}

/** `false`, and nothing is written, if there is no room for it and 8 bytes more, or if it is longer than planned. */
export function blockBlockWrite(
  cpu: D,
  blockBlock: Pinned<BlockBlock>,
  given: Plan,
  isLast: boolean,
  out: Pinned<BorrowedBufU8>,
  bits: Ref<DeflateBits>,
): boolean {
  const len = given.bits;
  let dynamic: Pinned<Scratch> | null = given.dynamic;
  const room = 0 + Math.trunc((bits.value.count + len) / 8) + 8;
  if (out.buf.length - out.filled < room) return false;
  const value = bits.value.value;
  const count = bits.value.count;
  const kind = dynamic !== null ? DYNAMIC : STATIC;
  bits.value = bits.value.withValue(bits.value.value | wrapU64(u64((kind << 1) | bitOf(isLast)) << u64(count)));
  bits.value = bits.value.withCount(bits.value.count + 3);
  return borrowedCursorWithUnfilledBuf_U8BoolFn(cpu, out, (out2: Pinned<BorrowedBufU8>): boolean => {
    const x: Pinned<Scratch> | null = dynamic;
    let codes: Pinned<DeflateCodes>;
    if (x === null) {
      codes = FIXED();
    } else {
      const codes2 = x.codes;
      codes2.endOfBlock = 0;
      const header: Bytes = deflateStartBlock(cpu, bits.value.value, bits.value.count);
      const next: u64 = deflateBits();
      const next2 = deflateBitCount();
      bits.value = bits.value.withValue(next);
      bits.value = bits.value.withCount(next2);
      borrowedCursorAppend_U8(cpu, out2, header);
      codes = codes2;
    }
    const codes2: Pinned<DeflateCodes> = codes;
    const tokens: Lasting<u32[]> = blockBlock.len <= blockBlock.tokens.length ? subarray(blockBlock.tokens.room, 0, blockBlock.len) : [];
    const isWritten = encodersHighwayDeflateDeflateWrite(cpu, tokens, codes2, out2, bits) && out2.filled + 8 <= room;
    if (!isWritten) {
      out2.filled = 0;
      bits.value = new DeflateBits(value, count);
    }
    return isWritten;
  });
}

/** When it has been written. */
export function blockBlockStartNext(cpu: D, blockBlock: Pinned<BlockBlock>): void {
  if (blockBlock.len === blockBlock.tokens.length) {
    blockBlockStartEmpty(cpu, blockBlock);
    return;
  }
  const list = pinned(blockBlock.tokens.drain(0, blockBlock.len));
  const all: Lasting<u32[]> = list.all();
  blockBlock.len = blockBlock.tokens.length;
  blockBlock.frequencies.all().copyWithin(0, 640, Math.trunc(blockBlock.frequencies.length / 320) * 320);
  const old = blockBlock.estimates[1];
  blockBlock.estimates = [blockBlock.estimates[0], null];
  blockBlock.estimates = [old, blockBlock.estimates[1]];
  blockBlock.areRough = [blockBlock.areRough[1], blockBlock.areRough[1]];
}

export function planDefault(cpu: D): Plan {
  return new Plan(0, null);
}

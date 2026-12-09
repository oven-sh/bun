// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { Ref, USIZE_MAX } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { ENUM_RANGES_LIMIT, HEADER_SIZE, LSCP } from "./constants.ts";
import {
  UTRIE2_BAD_UTF8_DATA_OFFSET,
  UTRIE2_CP_PER_INDEX_1_ENTRY,
  UTRIE2_DATA_BLOCK_LENGTH,
  UTRIE2_DATA_GRANULARITY,
  UTRIE2_DATA_MASK,
  UTRIE2_INDEX_1_OFFSET,
  UTRIE2_INDEX_2_BLOCK_LENGTH,
  UTRIE2_INDEX_2_MASK,
  UTRIE2_INDEX_SHIFT,
  UTRIE2_LSCP_INDEX_2_LENGTH,
  UTRIE2_LSCP_INDEX_2_OFFSET,
  UTRIE2_OMITTED_BMP_INDEX_1_LENGTH,
  UTRIE2_SHIFT_1,
  UTRIE2_SHIFT_2,
  UTRIE2_SIG,
} from "./constants-3.ts";
import { CurrentRange } from "./records-2.ts";
import { UTrie2, UTrie2ValueBits } from "./records-10.ts";
import { bytesViewTryFromOffset_U162, bytesViewTryFromOffset_U324, u16Array, u16Halves } from "./icu-common-bytes.ts";

export function uTrie2Default(): UTrie2 {
  "use inline";
  return new UTrie2(listed([]), listed([]), 0, 0, 0, 0, 0);
}

/** `data` may extend past the trie. */
export function uTrie2OpenFromSerialized(valueBits: UTrie2ValueBits, data: Bytes): UTrie2 | null {
  if (!(data.length >= 16)) return null;
  const header: Bytes = cut(data, 0, 16);
  const x: Lasting<u16[]> = u16Array(header);
  const signature0 = x[0];
  const signature1 = x[1];
  const options = x[2];
  const indexLength = x[3];
  const dataLength = x[4];
  const index2Null = x[5];
  const dataNull = x[6];
  const highStart = x[7];
  const x2: [u16, u16] = u16Halves(UTRIE2_SIG);
  const expected0 = x2[0];
  const expected1 = x2[1];
  const dataLength2 = dataLength << UTRIE2_INDEX_SHIFT;
  if (
    signature0 !== expected0 ||
    signature1 !== expected1 ||
    (options & 15) !== valueBits ||
    indexLength < UTRIE2_INDEX_1_OFFSET ||
    dataLength2 <= UTRIE2_BAD_UTF8_DATA_OFFSET
  )
    return null;
  let length16: usize;
  let length32: usize;
  let dataLimit: usize;
  if (valueBits === UTrie2ValueBits.Bits16) {
    length16 = indexLength + dataLength2;
    length32 = 0;
    dataLimit = indexLength + dataLength2;
  } else {
    length16 = indexLength;
    length32 = dataLength2;
    dataLimit = dataLength2;
  }
  const index: Bytes | null = bytesViewTryFromOffset_U162(data, HEADER_SIZE, length16);
  const data32: Bytes | null = bytesViewTryFromOffset_U324(data, HEADER_SIZE + length16 * 2, length32);
  if (!(index !== null && data32 !== null)) return null;
  return new UTrie2(index, data32, indexLength, index2Null, dataNull, highStart << UTRIE2_SHIFT_1, dataLimit - UTRIE2_DATA_GRANULARITY);
}

export function uTrie2IndexRaw(uTrie2: UTrie2, offset: u32, c: u32): usize {
  "use inline";
  const to = Math.trunc(uTrie2.index.length / 2);
  const at = (offset + (c >>> UTRIE2_SHIFT_2)) >>> 0;
  let x: u16;
  if (at < to) {
    const bytes = cut(uTrie2.index, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return (x << UTRIE2_INDEX_SHIFT) + (c & UTRIE2_DATA_MASK);
}

export function uTrie2SuppIndex2Block(uTrie2: UTrie2, c: u32): usize {
  "use inline";
  const i1 = UTRIE2_INDEX_1_OFFSET - UTRIE2_OMITTED_BMP_INDEX_1_LENGTH + (c >>> UTRIE2_SHIFT_1);
  const to = Math.trunc(uTrie2.index.length / 2);
  let x: u16;
  if (i1 < to) {
    const bytes = cut(uTrie2.index, i1 * 2, i1 * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

export function uTrie2IndexFromSupp(uTrie2: UTrie2, c: u32): usize {
  "use inline";
  const i2 = uTrie2SuppIndex2Block(uTrie2, c) + ((c >>> UTRIE2_SHIFT_2) & UTRIE2_INDEX_2_MASK);
  const to = Math.trunc(uTrie2.index.length / 2);
  let x: u16;
  if (i2 < to) {
    const bytes = cut(uTrie2.index, i2 * 2, i2 * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return (x << UTRIE2_INDEX_SHIFT) + (c & UTRIE2_DATA_MASK);
}

export function uTrie2IndexFromCp(uTrie2: UTrie2, asciiOffset: usize, c: u32): usize {
  "use inline";
  if (c < 55296) return uTrie2IndexRaw(uTrie2, 0, c);
  if (c <= 0xffff) return uTrie2IndexRaw(uTrie2, c <= 56319 ? LSCP : 0, c);
  if (c > 0x10ffff) return asciiOffset + UTRIE2_BAD_UTF8_DATA_OFFSET;
  if (c >= uTrie2.highStart) return uTrie2.highValueIndex;
  return uTrie2IndexFromSupp(uTrie2, c);
}

export function uTrie2Get32FromSupp(uTrie2: UTrie2, c: u32): u32 {
  "use inline";
  const to = Math.trunc(uTrie2.data32.length / 4);
  const at = c >= uTrie2.highStart ? uTrie2.highValueIndex : uTrie2IndexFromSupp(uTrie2, c);
  let x: u32;
  if (at < to) {
    const bytes = cut(uTrie2.data32, at * 4, at * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

export function uTrie2ValueAt(uTrie2: UTrie2, index: usize): u32 {
  if (Math.trunc(uTrie2.data32.length / 4) === 0) {
    const to = Math.trunc(uTrie2.index.length / 2);
    let x: u16;
    if (index < to) {
      const bytes = cut(uTrie2.index, index * 2, index * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  const to = Math.trunc(uTrie2.data32.length / 4);
  let x: u32;
  if (index < to) {
    const bytes = cut(uTrie2.data32, index * 4, index * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

/** Calls `enum_range(start, end, value)` for each range of equal values until it returns false. */
export function uTrie2EnumRanges_Fn(uTrie2: UTrie2, enumRange: (a: u32, b: u32, c: u32) => boolean): void {
  const range = pinned(new CurrentRange(0, 0, enumRange));
  const nullBlock = uTrie2.dataNullOffset;
  const initialValue = uTrie2ValueAt(uTrie2, nullBlock);
  let prevI2Block: usize = USIZE_MAX as usize;
  let prevBlock: usize = USIZE_MAX as usize;
  let c: u32 = 0;
  while (c < Math.min(uTrie2.highStart, ENUM_RANGES_LIMIT)) {
    let i2Block: usize;
    let i2Limit: u32;
    if (c === 55296) {
      i2Block = UTRIE2_LSCP_INDEX_2_OFFSET;
      i2Limit = UTRIE2_LSCP_INDEX_2_LENGTH;
    } else if (c === 56320) {
      i2Block = 55296 >> UTRIE2_SHIFT_2;
      i2Limit = UTRIE2_INDEX_2_BLOCK_LENGTH;
    } else if (c < 0x10000) {
      i2Block = c >>> UTRIE2_SHIFT_2;
      i2Limit = UTRIE2_INDEX_2_BLOCK_LENGTH;
    } else {
      i2Block = uTrie2SuppIndex2Block(uTrie2, c);
      i2Limit = UTRIE2_INDEX_2_BLOCK_LENGTH;
    }
    if (i2Block === prevI2Block && (c - range.start) >>> 0 >= UTRIE2_CP_PER_INDEX_1_ENTRY) {
      c = (c + UTRIE2_CP_PER_INDEX_1_ENTRY) >>> 0;
      continue;
    }
    prevI2Block = i2Block;
    if (i2Block === uTrie2.index2NullOffset) {
      if (!currentRangeVisit(range, c, initialValue)) return;
      prevBlock = nullBlock;
      c = (c + UTRIE2_CP_PER_INDEX_1_ENTRY) >>> 0;
      continue;
    }
    const from = (c >>> UTRIE2_SHIFT_2) & UTRIE2_INDEX_2_MASK;
    for (let i2 = from; i2 < i2Limit; i2++) {
      const to = Math.trunc(uTrie2.index.length / 2);
      const at = i2Block + i2;
      let x: u16;
      if (at < to) {
        const bytes = cut(uTrie2.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const block = x << UTRIE2_INDEX_SHIFT;
      const repeatsUniformBlock = block === prevBlock && (c - range.start) >>> 0 >= UTRIE2_DATA_BLOCK_LENGTH;
      prevBlock = block;
      let shouldContinue: boolean;
      if (repeatsUniformBlock) {
        shouldContinue = true;
      } else if (block === nullBlock) {
        shouldContinue = currentRangeVisit(range, c, initialValue);
      } else {
        const lent: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, UTRIE2_DATA_BLOCK_LENGTH]);
        const from2 = lent.value[0];
        const end = lent.value[1];
        shouldContinue = allFrom(from2, end, i => currentRangeVisit(range, (c + i) >>> 0, uTrie2ValueAt(uTrie2, block + i)));
      }
      if (!shouldContinue) return;
      c = (c + UTRIE2_DATA_BLOCK_LENGTH) >>> 0;
    }
  }
  if (c >= ENUM_RANGES_LIMIT || currentRangeVisit(range, c, uTrie2ValueAt(uTrie2, uTrie2.highValueIndex))) {
    range.enumRange(range.start, ENUM_RANGES_LIMIT - 1, range.value);
    return;
  }
}

/** Reports the range and starts a new one at `c` if `value` differs. Returns false if `enum_range` returns false. */
export function currentRangeVisit(currentRange: Pinned<CurrentRange>, c: u32, value: u32): boolean {
  "use inline";
  if (value === currentRange.value) return true;
  const old = currentRange.start;
  currentRange.start = c;
  const old2 = currentRange.value;
  currentRange.value = value;
  return old === c || currentRange.enumRange(old, (c - 1) >>> 0, old2);
}

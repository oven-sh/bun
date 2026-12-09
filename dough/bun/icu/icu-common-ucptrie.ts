// Made by tools/from-rust/bun.sh.
import { int, load16, load32, u64, wrapU64 } from "dough";
import { Ref, USIZE_MAX, wrappingSub } from "../rust/core.ts";
import { cut, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { load8 } from "../rust/integers.ts";
import {
  CP_PER_INDEX_2_ENTRY,
  ERROR_VALUE_NEG_DATA_OFFSET,
  FAST_DATA_MASK,
  FAST_INDEX_1,
  FAST_SHIFT,
  HIGH_VALUE_NEG_DATA_OFFSET,
  INDEX_2_MASK,
  INDEX_3_MASK,
  MAX_UNICODE,
} from "./constants.ts";
import { SHIFT_1, SHIFT_2, SHIFT_3, SIGNATURE, SMALL_DATA_MASK, SMALL_LIMIT, TYPE_SMALL } from "./constants-2.ts";
import { VALUE_BITS_16, VALUE_BITS_32, VALUE_BITS_8 } from "./constants-3.ts";
import { FastTrieU162, FastTrieU81 } from "./records-3.ts";
import { UCPTrie } from "./records-10.ts";
import { pack1, pack2, unpack1, unpack2 } from "./members.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { bytesViewTryFromOffset_U162, bytesViewTryFromOffset_U81, u16Array, u16Halves } from "./icu-common-bytes.ts";
import { optionSoftSome_U16 } from "./icu-common-slice-ext.ts";

export function indexBmp(index: Bytes, c: u32): usize {
  "use inline";
  const to = Math.trunc(index.length / 2);
  const at = c >>> FAST_SHIFT;
  let x: u16;
  if (at < to) {
    const bytes = cut(index, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return x + (c & FAST_DATA_MASK);
}

export function indexI3Block(index: Bytes, index1: u32, c: u32): usize {
  "use inline";
  const to = Math.trunc(index.length / 2);
  const at = ((c >>> SHIFT_1) + index1) >>> 0;
  let x: u16;
  if (at < to) {
    const bytes = cut(index, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const i2Block = x;
  const to2 = Math.trunc(index.length / 2);
  const at6 = i2Block + ((c >>> SHIFT_2) & INDEX_2_MASK);
  let x2: u16;
  if (at6 < to2) {
    const bytes = cut(index, at6 * 2, at6 * 2 + 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  return x2;
}

export function indexDataBlock(index: Bytes, i3Block: usize, i3: usize): usize {
  "use inline";
  if ((i3Block & 0x8000) === 0) {
    const to = Math.trunc(index.length / 2);
    const at = i3Block + i3;
    let x: u16;
    if (at < to) {
      const bytes = cut(index, at * 2, at * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  const group = (i3Block & 0x7fff) + int(u64(i3) & wrapU64(~u64(7)) & 0x7fffffffffffn) + int(u64(i3) >> 3n);
  const i32 = i3 & 7;
  const to = Math.trunc(index.length / 2);
  let x: u16;
  if (group < to) {
    const bytes = cut(index, group * 2, group * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const x3 = int(wrapU64(u64(x) << u64(2 + 2 * i32))) & 0x30000;
  const to2 = Math.trunc(index.length / 2);
  const at = group + 1 + i32;
  let x2: u16;
  if (at < to2) {
    const bytes = cut(index, at * 2, at * 2 + 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  return int(u64(x3) | u64(x2));
}

export function indexSmall(index: Bytes, index1: u32, c: u32): usize {
  "use inline";
  const i3Block = indexI3Block(index, index1, c);
  const i3 = (c >>> SHIFT_3) & INDEX_3_MASK;
  return indexDataBlock(index, i3Block, i3) + (c & SMALL_DATA_MASK);
}

/** `bytes` may extend past the trie. */
export function fastTrieOpen_U162(bytes: Bytes): FastTrieU162 | null {
  if (!(bytes.length >= 16)) return null;
  const header: Bytes = cut(bytes, 0, 16);
  const arrays: Bytes = cut(bytes, 16);
  const x: Lasting<u16[]> = u16Array(header);
  const signature0 = x[0];
  const signature1 = x[1];
  const options = x[2];
  const indexLength = x[3];
  const dataLength = x[4];
  const highStart = x[7];
  const x2: [u16, u16] = u16Halves(SIGNATURE);
  const expected0 = x2[0];
  const expected1 = x2[1];
  const dataLength2 = ((options & 61440) << 4) | dataLength;
  if (signature0 === expected0 && signature1 === expected1 && (options & 255) === VALUE_BITS_16) {
    const index: Bytes | null = bytesViewTryFromOffset_U162(arrays, 0, indexLength);
    if (index !== null) {
      const data: Bytes | null = bytesViewTryFromOffset_U162(arrays, indexLength * 2, dataLength2);
      if (data !== null) {
        const to = Math.trunc(data.length / 2);
        const at = wrappingSub(dataLength2, HIGH_VALUE_NEG_DATA_OFFSET);
        let x3: Bytes | null;
        if (at <= to && to - at >= 1) {
          const bytes2 = cut(data, at * 2, at * 2 + 2);
          x3 = kept(bytes2);
        } else {
          x3 = null;
        }
        if (x3 !== null) {
          const highValue: Bytes = x3 as Bytes;
          const to2 = Math.trunc(data.length / 2);
          const at6 = wrappingSub(dataLength2, ERROR_VALUE_NEG_DATA_OFFSET);
          let x4: Bytes | null;
          if (at6 <= to2 && to2 - at6 >= 1) {
            const bytes2 = cut(data, at6 * 2, at6 * 2 + 2);
            x4 = kept(bytes2);
          } else {
            x4 = null;
          }
          if (x4 !== null) {
            const errorValue: Bytes = x4 as Bytes;
            return new FastTrieU162(index, data, pack2(highValue), pack2(errorValue), highStart << SHIFT_2);
          }
        }
      }
    }
  }
  return null;
}

/** `bytes` may extend past the trie. */
export function fastTrieOpen_U81(bytes: Bytes): FastTrieU81 | null {
  if (!(bytes.length >= 16)) return null;
  const header: Bytes = cut(bytes, 0, 16);
  const arrays: Bytes = cut(bytes, 16);
  const x: Lasting<u16[]> = u16Array(header);
  const signature0 = x[0];
  const signature1 = x[1];
  const options = x[2];
  const indexLength = x[3];
  const dataLength = x[4];
  const highStart = x[7];
  const x2: [u16, u16] = u16Halves(SIGNATURE);
  const expected0 = x2[0];
  const expected1 = x2[1];
  const dataLength2 = ((options & 61440) << 4) | dataLength;
  if (signature0 === expected0 && signature1 === expected1 && (options & 255) === VALUE_BITS_8) {
    const index: Bytes | null = bytesViewTryFromOffset_U162(arrays, 0, indexLength);
    if (index !== null) {
      const data: Bytes | null = bytesViewTryFromOffset_U81(arrays, indexLength * 2, dataLength2);
      if (data !== null) {
        const to = Math.trunc(data.length / 1);
        const at = wrappingSub(dataLength2, HIGH_VALUE_NEG_DATA_OFFSET);
        let x3: Bytes | null;
        if (at <= to && to - at >= 1) {
          const bytes2 = cut(data, at, at + 1);
          x3 = kept(bytes2);
        } else {
          x3 = null;
        }
        if (x3 !== null) {
          const highValue: Bytes = x3 as Bytes;
          const to2 = Math.trunc(data.length / 1);
          const at6 = wrappingSub(dataLength2, ERROR_VALUE_NEG_DATA_OFFSET);
          let x4: Bytes | null;
          if (at6 <= to2 && to2 - at6 >= 1) {
            const bytes2 = cut(data, at6, at6 + 1);
            x4 = kept(bytes2);
          } else {
            x4 = null;
          }
          if (x4 !== null) {
            const errorValue: Bytes = x4 as Bytes;
            return new FastTrieU81(index, data, pack1(highValue), pack1(errorValue), highStart << SHIFT_2);
          }
        }
      }
    }
  }
  return null;
}

/** Like `bmp_get`, but `None` out of bounds: a loop that exits on `None` takes fewer jumps. */
export function fastTrieTryBmpGet_U162(fastTrie: FastTrieU162, c: u16): u16 | null {
  "use inline";
  const to = Math.trunc(fastTrie.index.length / 2);
  const at = c >> FAST_SHIFT;
  if (!(at < to)) return null;
  const block = load16(fastTrie.index, at * 2);
  const to2 = Math.trunc(fastTrie.data.length / 2);
  const at6 = block + (c & FAST_DATA_MASK);
  return optionSoftSome_U16(at6 < to2 ? load16(fastTrie.data, at6 * 2) : null);
}

export function fastTrieSuppGet_U162(fastTrie: FastTrieU162, c: u32): u16 {
  "use inline";
  if (c >= fastTrie.highStart) return load16(unpack2(fastTrie.highValue), 0);
  const to = Math.trunc(fastTrie.data.length / 2);
  const at = indexSmall(fastTrie.index, FAST_INDEX_1, c);
  let x: u16;
  if (at < to) {
    const bytes = cut(fastTrie.data, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

export function fastTrieGet_U162(fastTrie: FastTrieU162, c: u32): u16 {
  "use inline";
  let index: usize;
  if (c <= 0xffff) {
    index = indexBmp(fastTrie.index, c);
  } else {
    if (c > MAX_UNICODE) return load16(unpack2(fastTrie.errorValue), 0);
    if (c >= fastTrie.highStart) return load16(unpack2(fastTrie.highValue), 0);
    index = indexSmall(fastTrie.index, FAST_INDEX_1, c);
  }
  const to = Math.trunc(fastTrie.data.length / 2);
  let x: u16;
  if (index < to) {
    const bytes = cut(fastTrie.data, index * 2, index * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

export function fastTrieGet_U81(fastTrie: FastTrieU81, c: u32): u8 {
  "use inline";
  let index: usize;
  if (c <= 0xffff) {
    index = indexBmp(fastTrie.index, c);
  } else {
    if (c > MAX_UNICODE) return load8(unpack1(fastTrie.errorValue), 0);
    if (c >= fastTrie.highStart) return load8(unpack1(fastTrie.highValue), 0);
    index = indexSmall(fastTrie.index, FAST_INDEX_1, c);
  }
  const to = Math.trunc(fastTrie.data.length / 1);
  let x: u8;
  if (index < to) {
    const bytes = cut(fastTrie.data, index, index + 1);
    x = load8(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

/** Returns the code point at `*src` and its value, and advances `*src`. An unpaired surrogate has the error value. */
export function fastTrieU16Next_U162(fastTrie: FastTrieU162, s: Lasting<u16[]>, src: Ref<usize>): [u32, u16] {
  "use inline";
  const at = src.value;
  let x: u16;
  if (at < s.length) {
    const value = s[at];
    x = value;
  } else {
    x = 0;
  }
  let c: u32 = x;
  src.value++;
  const at6 = src.value;
  let index: usize;
  if (!((c & 0xfffff800) >>> 0 === 55296)) {
    index = indexBmp(fastTrie.index, c);
  } else {
    done2: {
      if (at6 < s.length) {
        const trail = s[at6];
        if ((c & 0x400) === 0 && (trail & 0xfffffc00) >>> 0 === 56320) {
          src.value++;
          c = getSupplementary(c, trail);
          if (c >= fastTrie.highStart) return [c, load16(unpack2(fastTrie.highValue), 0)];
          index = indexSmall(fastTrie.index, FAST_INDEX_1, c);
          break done2;
        }
      }
      return [c, load16(unpack2(fastTrie.errorValue), 0)];
    }
  }
  const x3 = c;
  const to = Math.trunc(fastTrie.data.length / 2);
  let x2: u16;
  if (index < to) {
    const bytes = cut(fastTrie.data, index * 2, index * 2 + 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  return [x3, x2];
}

/** Like `u16_next`, backward, and not past `start`. */
export function fastTrieU16Prev_U162(fastTrie: FastTrieU162, s: Lasting<u16[]>, start: usize, src: Ref<usize>): [u32, u16] {
  "use inline";
  src.value = Math.max(src.value - 1, 0);
  const at = src.value;
  let x: u16;
  if (at < s.length) {
    const value = s[at];
    x = value;
  } else {
    x = 0;
  }
  let c: u32 = x;
  if (!((c & 0xfffff800) >>> 0 === 55296)) {
    const x3 = c;
    const to = Math.trunc(fastTrie.data.length / 2);
    const at6 = indexBmp(fastTrie.index, c);
    let x2: u16;
    if (at6 < to) {
      const bytes = cut(fastTrie.data, at6 * 2, at6 * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    return [x3, x2];
  }
  let x2: u32 | null;
  if (src.value !== start) {
    const at6 = src.value - 1;
    let x3: u16;
    if (at6 < s.length) {
      const value = s[at6];
      x3 = value;
    } else {
      x3 = 0;
    }
    x2 = x3;
  } else {
    x2 = null;
  }
  if (x2 !== null) {
    const lead = x2 as u32;
    if (!((c & 0x400) === 0) && (lead & 0xfffffc00) >>> 0 === 55296) {
      src.value--;
      c = getSupplementary(lead, c);
      return [c, fastTrieSuppGet_U162(fastTrie, c)];
    }
  }
  return [c, load16(unpack2(fastTrie.errorValue), 0)];
}

/** `bytes` may extend past the trie. ICU4C: ucptrie.cpp, ucptrie_openFromBinary */
export function ucpTrieOpen(bytes: Bytes): Pinned<UCPTrie> | null {
  if (!(bytes.length >= 16)) return null;
  const header: Bytes = cut(bytes, 0, 16);
  const arrays: Bytes = cut(bytes, 16);
  const x: Lasting<u16[]> = u16Array(header);
  const signature0 = x[0];
  const signature1 = x[1];
  const options = x[2];
  const indexLength = x[3];
  const dataLength = x[4];
  const index3NullOffset = x[5];
  const dataNullOffset = x[6];
  const highStart = x[7];
  const x2: [u16, u16] = u16Halves(SIGNATURE);
  const expected0 = x2[0];
  const expected1 = x2[1];
  const isSmall = (options & TYPE_SMALL) !== 0;
  const valueWidth = options & 255 & (~TYPE_SMALL & 0xffff);
  if (signature0 === expected0 && signature1 === expected1 && valueWidth <= VALUE_BITS_8) {
    const at = indexLength * 2;
    if (at <= arrays.length) {
      const index: Bytes = cut(arrays, 0, at);
      const data: Bytes = cut(arrays, at);
      const length = index.length;
      const count = Math.trunc(length / 2);
      return pinned(
        new UCPTrie(
          index.subarray(0, count * 2),
          data,
          ((options & 61440) << 4) | dataLength,
          valueWidth,
          isSmall ? SMALL_LIMIT : 0x10000,
          isSmall ? SMALL_LIMIT >> FAST_SHIFT : FAST_INDEX_1,
          highStart << SHIFT_2,
          index3NullOffset,
          ((options & 3840) << 8) | dataNullOffset,
        ),
      );
    }
  }
  return null;
}

export function ucpTrieGetValue(ucpTrie: Pinned<UCPTrie>, i: usize): u32 {
  if ((ucpTrie.valueWidth as u16) === VALUE_BITS_16) {
    const length = ucpTrie.data.length;
    const units: Bytes = ucpTrie.data;
    const count = Math.trunc(length / 2);
    let x: u16;
    if (i < count) {
      const bytes = cut(units, i * 2, i * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  if ((ucpTrie.valueWidth as u16) === VALUE_BITS_32) {
    const length = ucpTrie.data.length;
    const units: Bytes = ucpTrie.data;
    const count = Math.trunc(length / 4);
    let x: u32;
    if (i < count) {
      const bytes = cut(units, i * 4, i * 4 + 4);
      x = load32(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  let x: u8;
  if (i < ucpTrie.data.length) {
    const value = ucpTrie.data[i];
    x = value;
  } else {
    x = 0;
  }
  return x;
}

/** Requires a code point. */
export function ucpTrieGet(ucpTrie: Pinned<UCPTrie>, c: u32): u32 {
  if (c < ucpTrie.fastLimit) return ucpTrieGetValue(ucpTrie, indexBmp(ucpTrie.index, c));
  if (c >= ucpTrie.highStart) return ucpTrieGetValue(ucpTrie, wrappingSub(ucpTrie.dataLength, HIGH_VALUE_NEG_DATA_OFFSET));
  return ucpTrieGetValue(ucpTrie, indexSmall(ucpTrie.index, ucpTrie.index1, c));
}

/** Returns the limit of the range of equal values from `start` on. ICU4C: ucptrie.cpp, getRange */
export function ucpTrieRangeLimit(ucpTrie: Pinned<UCPTrie>, start: u32): u32 {
  if (start >= ucpTrie.highStart) return MAX_UNICODE + 1;
  const value = ucpTrieGet(ucpTrie, start);
  const nullValue =
    ucpTrie.dataNullOffset < ucpTrie.dataLength
      ? ucpTrieGetValue(ucpTrie, ucpTrie.dataNullOffset)
      : ucpTrieGetValue(ucpTrie, wrappingSub(ucpTrie.dataLength, HIGH_VALUE_NEG_DATA_OFFSET));
  let prevI3Block: usize = USIZE_MAX as usize;
  let prevBlock: usize = USIZE_MAX as usize;
  let c: u32 = start;
  while (c < ucpTrie.highStart) {
    let i3Block: usize;
    let i3Range: [u32, u32];
    let dataMask: u32;
    if (c < ucpTrie.fastLimit) {
      const from = c >>> FAST_SHIFT;
      const to = ucpTrie.fastLimit >>> FAST_SHIFT;
      i3Block = 0;
      i3Range = [from, to];
      dataMask = FAST_DATA_MASK;
    } else {
      const i3Block2 = indexI3Block(ucpTrie.index, ucpTrie.index1, c);
      if (i3Block2 === prevI3Block && (c - start) >>> 0 >= CP_PER_INDEX_2_ENTRY) {
        c = (c + CP_PER_INDEX_2_ENTRY) >>> 0;
        continue;
      }
      prevI3Block = i3Block2;
      if (i3Block2 === ucpTrie.index3NullOffset) {
        if (nullValue !== value) return c;
        prevBlock = ucpTrie.dataNullOffset;
        c = (((c | (CP_PER_INDEX_2_ENTRY - 1)) >>> 0) + 1) >>> 0;
        continue;
      }
      const from = (c >>> SHIFT_3) & INDEX_3_MASK;
      const to = INDEX_3_MASK + 1;
      i3Block = i3Block2;
      i3Range = [from, to];
      dataMask = SMALL_DATA_MASK;
    }
    const from = i3Range[0];
    const end = i3Range[1];
    for (let i3 = from; i3 < end; i3++) {
      const block = indexDataBlock(ucpTrie.index, i3Block, i3);
      const limit = (((c | dataMask) >>> 0) + 1) >>> 0;
      if (block === ucpTrie.dataNullOffset) {
        if (nullValue !== value) {
          return c;
        }
      } else if (block !== prevBlock) {
        const lent: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([c, limit]);
        const from2 = lent.value[0];
        const end2 = lent.value[1];
        let found: u32 | null = null;
        for (let item = from2; item < end2; item++) {
          if (ucpTrieGetValue(ucpTrie, block + ((item & dataMask) >>> 0)) !== value) {
            found = item;
            break;
          }
        }
        const result: u32 | null = found;
        if (result !== null) return result;
      }
      prevBlock = (c & dataMask) === 0 ? block : USIZE_MAX;
      c = limit;
    }
  }
  if (ucpTrieGetValue(ucpTrie, wrappingSub(ucpTrie.dataLength, HIGH_VALUE_NEG_DATA_OFFSET)) === value) return MAX_UNICODE + 1;
  return c;
}

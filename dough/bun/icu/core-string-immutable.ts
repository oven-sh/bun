// Made by tools/from-rust/bun.sh.
import { bitOf } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfAnyChar, indexOfChar, lastIndexOfChar, memmem } from "../rust/buf.ts";
import { ANY_CHAR_SET_MAX } from "./constants.ts";
import { SplitAnyIterator, SplitIterator } from "./records-9.ts";

/**
 * Index of the first byte in `slice` that appears in `chars` (SIMD via
 * highway). Returns `usize` (unlike the `u32`-returning single-char
 * scanners above) so callers can index with the result directly.
 */
export function indexOfAny(slice: Bytes, chars2: Bytes): usize | null {
  const x = chars2.length;
  switch (x) {
    case 0: {
      return null;
    }
    case 1: {
      return indexOfChar(slice, chars2[0]);
    }
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
    case 16: {
      return indexOfAnyChar(slice, chars2);
    }
    default: {
      const count = Math.trunc((chars2.length + ANY_CHAR_SET_MAX - 1) / ANY_CHAR_SET_MAX);
      let best: usize | null = null;
      let top: usize | null = null;
      for (let i = 0; i < count; i++) {
        const set = chars2.subarray(i * ANY_CHAR_SET_MAX, Math.min(i * ANY_CHAR_SET_MAX + ANY_CHAR_SET_MAX, chars2.length));
        const set2 = set;
        const item: usize | null = indexOfAny(slice, set2);
        if (item === null) continue;
        if (top === null || (item < top ? -1 : bitOf(item > top)) < 0) {
          best = item;
          top = item;
        }
      }
      const found: usize | null = best;
      return found;
    }
  }
}

export function indexOf(self_: Bytes, str: Bytes): usize | null {
  const selfLen = self_.length;
  const strLen = str.length;
  if (selfLen === 0 || strLen === 0 || selfLen < strLen) return null;
  if (strLen === 1) return indexOfChar(self_, str[0]);
  const x: usize | null = memmem(self_, str);
  if (x === null) return null;
  return x;
}

/** `str::split_once` for bytes: the text before and after the first `delimiter`. */
export function splitOnceChar(self_: Bytes, delimiter: u8): [Bytes, Bytes] | null {
  "use inline";
  const x: usize | null = indexOfChar(self_, delimiter);
  if (x === null) return null;
  return [self_.subarray(0, x), self_.subarray(x + 1)];
}

/** `str::rsplit_once` for bytes: the text before and after the last `delimiter`. */
export function rsplitOnceChar(self_: Bytes, delimiter: u8): [Bytes, Bytes] | null {
  "use inline";
  const x: usize | null = lastIndexOfChar(self_, delimiter);
  if (x === null) return null;
  return [self_.subarray(0, x), self_.subarray(x + 1)];
}

/** Returns a slice of the next field, or null if splitting is complete. */
export function splitIteratorNext(splitIterator: Pinned<SplitIterator>): Bytes | null {
  const x: usize | null = splitIterator.index;
  if (x === null) return null;
  const delimStart: usize | null = indexOf(splitIterator.buffer.subarray(x), splitIterator.delimiter);
  let end: usize;
  if (delimStart !== null) {
    const del = delimStart + x;
    splitIterator.index = del + splitIterator.delimiter.length;
    end = delimStart + x;
  } else {
    splitIterator.index = null as usize | null;
    end = splitIterator.buffer.length;
  }
  return splitIterator.buffer.subarray(x, end);
}

export function splitAnyIteratorNext(splitAnyIterator: Pinned<SplitAnyIterator>): Bytes | null {
  const x: usize | null = splitAnyIterator.index;
  if (x === null) return null;
  const i: usize | null = indexOfAny(splitAnyIterator.buffer.subarray(x), splitAnyIterator.chars);
  let end: usize;
  if (i !== null) {
    splitAnyIterator.index = x + i + 1;
    end = x + i;
  } else {
    splitAnyIterator.index = null as usize | null;
    end = splitAnyIterator.buffer.length;
  }
  return splitAnyIterator.buffer.subarray(x, end);
}

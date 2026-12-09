// From the lowest bit on: a tag (2 bits), what an identifier says about itself (3), an index (26), and the number of the source (22).
import type { Bytes } from "../../rust/bytes.ts";

export type SymbolRef = Int<0, 9007199254740991>;

export const enum RefTag {
  Invalid,
  AllocatedName,
  SourceContentsSlice,
  Symbol,
}

export const NO_REF = 0;
export const MOST_INNER = 0x3ffffff;
export const NO_SOURCE = 0x3fffff;
const USER_BITS = 0b11100;

export const newRef = (inner: u32, source: u32, tag: RefTag): SymbolRef =>
  (source & NO_SOURCE) * 0x80000000 + (((inner & MOST_INNER) << 5) | tag);
/** A part of the source has its length in 17 bits, and where it starts in 31. */
export const MOST_SLICED = 0x1ffff;
export const refOfSlice = (start: int, length: int): SymbolRef =>
  (start & 0x7fffffff) * 0x400000 + (((length & MOST_SLICED) << 5) | RefTag.SourceContentsSlice);

export function sliceOfRef(contents: Bytes, r: SymbolRef): Bytes {
  const start = Math.trunc(r / 0x400000);
  return contents.subarray(start, start + ((r >>> 5) & MOST_SLICED));
}

export const noneIfMost = (index: u32): u32 | null => (index === 0xffffffff ? null : index);
export const innerIndex = (r: SymbolRef): Int<0, 0x3ffffff> => (r >>> 5) & MOST_INNER;
export const sourceIndex = (r: SymbolRef): Int<0, 0x3fffff> => Math.trunc(r / 0x80000000);
export const tagOfRef = (r: SymbolRef): RefTag => r & 3;
export const keyOfRef = (r: SymbolRef): SymbolRef => r - (r & USER_BITS);
export const isSameRef = (a: SymbolRef, b: SymbolRef): boolean => keyOfRef(a) === keyOfRef(b);
export const isEmptyRef = (r: SymbolRef): boolean => keyOfRef(r) === 0;
export const isValidRef = (r: SymbolRef): boolean => (r & 3) !== RefTag.Invalid;
export const isSymbolRef = (r: SymbolRef): boolean => (r & 3) === RefTag.Symbol;
export const isSliceRef = (r: SymbolRef): boolean => (r & 3) === RefTag.SourceContentsSlice;
export const refOrNull = (r: SymbolRef): SymbolRef | null => (isEmptyRef(r) ? null : r);
export const userBit = (r: SymbolRef, n: Int<0, 2>): boolean => (r & (4 << n)) !== 0;
export const withUserBit = (r: SymbolRef, n: Int<0, 2>, v: boolean): SymbolRef => r - (r & (4 << n)) + (v ? 4 << n : 0);
export const withUserBitsFrom = (r: SymbolRef, from: SymbolRef): SymbolRef => keyOfRef(r) + (from & USER_BITS);

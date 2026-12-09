// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, load16, subarray } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { saturatingMulUsize } from "../rust/rare.ts";
import {
  BULK_INSERT_THRESHOLD,
  COMP_1_LAST_TUPLE,
  DELTA_SHIFT,
  HANGUL_BASE,
  HANGUL_COUNT,
  INERT,
  IX_LIMIT_NO_NO,
  IX_MIN_COMP_NO_MAYBE_CP,
  IX_MIN_DECOMP_NO_CP,
  IX_MIN_MAYBE_NO,
  IX_MIN_MAYBE_YES,
  IX_MIN_NO_NO,
  IX_MIN_NO_NO_COMP_BOUNDARY_BEFORE,
  IX_MIN_NO_NO_COMP_NO_MAYBE_CC,
  IX_MIN_NO_NO_EMPTY,
  IX_MIN_YES_NO,
  IX_MIN_YES_NO_MAPPINGS_ONLY,
  JAMO_L_BASE,
  JAMO_T_BASE,
  JAMO_T_COUNT,
  JAMO_VT,
  JAMO_V_BASE,
  JAMO_V_COUNT,
  MAPPING_HAS_CCC_LCCC_WORD,
  MAPPING_LENGTH_MASK,
  MAX_STRING_CAPACITY,
} from "./constants.ts";
import { MIN_NORMAL_MAYBE_YES, NORMALIZER2IMPL_MAX_DELTA, OFFSET_SHIFT } from "./constants-2.ts";
import { U_MEMORY_ALLOCATION_ERROR } from "./constants-3.ts";
import { FastTrieU162 } from "./records-3.ts";
import { Normalizer2Impl } from "./records-7.ts";
import { ReorderingBuffer } from "./records-8.ts";
import { ThrownUErrorCode, WritableAlias } from "./records-11.ts";
import { SMALL_FCD_AT_HAND } from "./tables-2.ts";
import { NFC } from "./tables-6.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { vecGetBuffer, writableAliasGetBuffer, writableAliasReleaseBuffer } from "./icu-common-sink.ts";
import { normalizer2ImplGetFcd16FromNormData } from "./icu-common-normalizer2impl-3.ts";
import { fastTrieGet_U162, fastTrieOpen_U162, fastTrieSuppGet_U162, indexBmp } from "./icu-common-ucptrie.ts";

export function isHangulLv(c: u32): boolean {
  "use inline";
  const c2 = (c - HANGUL_BASE) >>> 0;
  return c2 < HANGUL_COUNT && c2 % JAMO_T_COUNT === 0;
}

/** Returns the Jamos of the syllable `c` and their number, 2 or 3. */
export function hangulDecompose(c: u32): [[u16, u16, u16], usize] {
  const c2 = (c - HANGUL_BASE) >>> 0;
  const lv = 0 + Math.trunc(c2 / JAMO_T_COUNT);
  const t = c2 % JAMO_T_COUNT;
  const jamos = (JAMO_L_BASE + (0 + Math.trunc(lv / JAMO_V_COUNT))) & 0xffff;
  const jamos2 = JAMO_V_BASE + (lv % JAMO_V_COUNT);
  const jamos3 = (JAMO_T_BASE + t) & 0xffff;
  return [[jamos, jamos2, jamos3], 2 + bitOf(t !== 0)];
}

/** Returns the LV syllable for the index `l` of a Jamo L and the Jamo V code point `v`. */
export function composeLv(l: u32, v: u32): u32 {
  "use inline";
  const lv = ((Math.imul(l, JAMO_V_COUNT) >>> 0) + ((v - JAMO_V_BASE) >>> 0)) >>> 0;
  return (HANGUL_BASE + (Math.imul(lv, JAMO_T_COUNT) >>> 0)) >>> 0;
}

export function reorderingBufferText(reorderingBuffer: Pinned<ReorderingBuffer>): Lasting<u16[]> {
  if (reorderingBuffer.heap.length === 0) {
    let x: Lasting<u16[]>;
    if (reorderingBuffer.len <= reorderingBuffer.borrowed.length) {
      const value: Lasting<u16[]> = subarray(reorderingBuffer.borrowed, 0, reorderingBuffer.len);
      x = value;
    } else {
      x = [];
    }
    return x;
  }
  return reorderingBuffer.heap.all();
}

export function reorderingBufferTextMut(reorderingBuffer: Pinned<ReorderingBuffer>): Lasting<u16[]> {
  if (reorderingBuffer.heap.length === 0) {
    let x: Lasting<u16[]>;
    if (reorderingBuffer.len <= reorderingBuffer.borrowed.length) {
      const value: Lasting<u16[]> = subarray(reorderingBuffer.borrowed, 0, reorderingBuffer.len);
      x = value;
    } else {
      x = [];
    }
    return x;
  }
  return reorderingBuffer.heap.all();
}

/** Moves the text to the heap if necessary, and reserves `count` more units. Returns false on failure. */
export function reorderingBufferReserveOnHeap(reorderingBuffer: Pinned<ReorderingBuffer>, count: usize): boolean {
  "use inline";
  return count <= reorderingBuffer.heap.capacity() - reorderingBuffer.heap.length || reorderingBufferResize(reorderingBuffer, count);
}

export function reorderingBufferResize(reorderingBuffer: Pinned<ReorderingBuffer>, count: usize): boolean {
  "use cold";
  const old: Lasting<u16[]> = reorderingBuffer.borrowed;
  reorderingBuffer.borrowed = [];
  const needed = reorderingBuffer.len + count;
  const minCapacity = reorderingBuffer.heap.capacity() === 0 ? 0x100 : 0;
  const doubled = Math.min(
    Math.max(saturatingMulUsize(Math.max(old.length, reorderingBuffer.heap.capacity()), 2), minCapacity),
    reorderingBuffer.maxLen,
  );
  const additional = Math.max(needed, doubled) - reorderingBuffer.heap.length;
  let holds: boolean = needed > reorderingBuffer.maxLen;
  if (!holds) {
    let result: true | ThrownUErrorCode;
    try {
      reorderingBuffer.heap.reserve(additional);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    holds = result instanceof ThrownUErrorCode;
  }
  if (holds) {
    reorderingBuffer.heap.become(new Vec<u16>());
    reorderingBuffer.len = 0;
    reorderingBuffer.maxLen = 0;
    return false;
  }
  const to = reorderingBuffer.len - reorderingBuffer.heap.length;
  let x: Lasting<u16[]>;
  if (to <= old.length) {
    const value: Lasting<u16[]> = subarray(old, 0, to);
    x = value;
  } else {
    x = [];
  }
  reorderingBuffer.heap.add(x);
  return true;
}

export function reorderingBufferAdd(reorderingBuffer: Pinned<ReorderingBuffer>, unit: u16): void {
  "use inline";
  const at = reorderingBuffer.len;
  if (at < reorderingBuffer.borrowed.length) {
    reorderingBuffer.borrowed[at] = unit;
    reorderingBuffer.len++;
    return;
  }
  reorderingBufferAddOnHeap(reorderingBuffer, unit);
}

export function reorderingBufferAddOnHeap(reorderingBuffer: Pinned<ReorderingBuffer>, unit: u16): void {
  "use noinline";
  if (reorderingBufferReserveOnHeap(reorderingBuffer, 1)) {
    reorderingBuffer.heap.push(unit);
    reorderingBuffer.len++;
    return;
  }
}

export function reorderingBufferAddAll(reorderingBuffer: Pinned<ReorderingBuffer>, units: Lasting<u16[]>): void {
  "use noinline";
  const end = reorderingBuffer.len + units.length;
  if (reorderingBuffer.len <= end && end <= reorderingBuffer.borrowed.length) {
    const spare: Lasting<u16[]> = subarray(reorderingBuffer.borrowed, reorderingBuffer.len, end);
    reorderingBuffer.len = end;
    copyOver(spare, 0, units);
    return;
  }
  reorderingBufferAddAllOnHeap(reorderingBuffer, units);
}

export function reorderingBufferAddAllOnHeap(reorderingBuffer: Pinned<ReorderingBuffer>, units: Lasting<u16[]>): void {
  "use noinline";
  if (reorderingBufferReserveOnHeap(reorderingBuffer, units.length)) {
    reorderingBuffer.len += units.length;
    reorderingBuffer.heap.add(units);
    return;
  }
}

export function reorderingBufferAddEach_MapRangeUsizeFn(reorderingBuffer: Pinned<ReorderingBuffer>, units: Lasting<u16[]>): void {
  "use inline";
  const end = reorderingBuffer.len + units.length;
  if (reorderingBuffer.len <= end && end <= reorderingBuffer.borrowed.length) {
    const spare: Lasting<u16[]> = subarray(reorderingBuffer.borrowed, reorderingBuffer.len, end);
    const count = Math.min(spare.length, units.length);
    for (let i = 0; i < count; i++) {
      const unit = units[i];
      spare[i] = unit as u16;
    }
  } else if (reorderingBufferReserveOnHeap(reorderingBuffer, units.length)) {
    reorderingBuffer.heap.add(units);
  } else {
    return;
  }
  reorderingBuffer.len = end;
}

export function reorderingBufferAddEach_RepeatNU16(reorderingBuffer: Pinned<ReorderingBuffer>, units: Lasting<u16[]>): void {
  "use inline";
  const end = reorderingBuffer.len + units.length;
  if (reorderingBuffer.len <= end && end <= reorderingBuffer.borrowed.length) {
    const spare: Lasting<u16[]> = subarray(reorderingBuffer.borrowed, reorderingBuffer.len, end);
    const count = Math.min(spare.length, units.length);
    for (let i = 0; i < count; i++) {
      const unit = units[i];
      spare[i] = unit as u16;
    }
  } else if (reorderingBufferReserveOnHeap(reorderingBuffer, units.length)) {
    reorderingBuffer.heap.add(units);
  } else {
    return;
  }
  reorderingBuffer.len = end;
}

export function reorderingBufferAddCodePoint(reorderingBuffer: Pinned<ReorderingBuffer>, c: u32): void {
  "use inline";
  if (c <= 0xffff) {
    reorderingBufferAdd(reorderingBuffer, c & 0xffff);
    return;
  }
  reorderingBufferAddAll(reorderingBuffer, [((c >>> 10) + 55232) & 0xffff, (c & 0x3ff) | 56320]);
}

export function reorderingBufferTruncate(reorderingBuffer: Pinned<ReorderingBuffer>, len: usize): void {
  "use inline";
  reorderingBuffer.heap.truncate(len);
  reorderingBuffer.len = len;
  reorderingBuffer.reorderStart = len;
  reorderingBuffer.lastCc = 0;
}

export function reorderingBufferAppend(reorderingBuffer: Pinned<ReorderingBuffer>, c: u32, cc: u8): void {
  "use inline";
  if (reorderingBuffer.lastCc <= cc || cc === 0) {
    reorderingBufferAddCodePoint(reorderingBuffer, c);
    reorderingBuffer.lastCc = cc;
    if (cc <= 1) {
      reorderingBuffer.reorderStart = reorderingBuffer.len;
      return;
    }
    return;
  }
  reorderingBufferInsert(reorderingBuffer, c, cc);
}

export function reorderingBufferAppendZeroCcStr(reorderingBuffer: Pinned<ReorderingBuffer>, s: Lasting<u16[]>): void {
  "use inline";
  if (s.length !== 0) {
    reorderingBuffer.reorderStart = reorderingBuffer.len + s.length;
    reorderingBuffer.lastCc = 0;
    reorderingBufferAddAll(reorderingBuffer, s);
    return;
  }
}

export function reorderingBufferAppendDecomposedHangul(reorderingBuffer: Pinned<ReorderingBuffer>, c: u32): void {
  "use noinline";
  const x: [[u16, u16, u16], usize] = hangulDecompose(c);
  const jamos: [u16, u16, u16] = x[0];
  const length = x[1];
  const all: Lasting<u16[]> = [jamos[0], jamos[1], jamos[2]];
  let x2: Lasting<u16[]>;
  if (length <= 3) {
    const value: Lasting<u16[]> = subarray(all, 0, length);
    x2 = value;
  } else {
    x2 = [];
  }
  reorderingBufferAppendZeroCcStr(reorderingBuffer, x2);
}

/** Returns false and does nothing if `s` needs reordering. */
export function reorderingBufferAppendInOrder_MapRangeUsizeFn(
  reorderingBuffer: Pinned<ReorderingBuffer>,
  s: Lasting<u16[]>,
  leadCc: u8,
  trailCc: u8,
): boolean {
  "use inline";
  if (s.length === 0) return true;
  if (reorderingBuffer.lastCc > leadCc && leadCc !== 0) return false;
  if (trailCc <= 1) {
    reorderingBuffer.reorderStart = reorderingBuffer.len + s.length;
  } else if (leadCc <= 1) {
    reorderingBuffer.reorderStart = reorderingBuffer.len + 1;
  }
  reorderingBufferAddEach_MapRangeUsizeFn(reorderingBuffer, s);
  reorderingBuffer.lastCc = trailCc;
  return true;
}

/** Moves `*p` back by one code point and returns its combining class, or returns 0 if `*p <= reorder_start`. */
export function reorderingBufferPreviousCc(reorderingBuffer: Pinned<ReorderingBuffer>, p: Ref<usize>): u8 {
  if (p.value <= reorderingBuffer.reorderStart) return 0;
  const all: Lasting<u16[]> = reorderingBufferText(reorderingBuffer);
  p.value = Math.max(p.value - 1, 0);
  const at = p.value;
  let c: u32 = at < all.length ? all[at] : 0;
  if ((c & 0xfffffc00) >>> 0 === 56320) {
    const at6 = wrappingSub(p.value, 1);
    if (at6 < all.length) {
      const c2 = all[at6];
      if ((c2 & 0xfffffc00) >>> 0 === 55296) {
        p.value--;
        c = getSupplementary(c2, c);
      }
    }
  }
  return normalizer2ImplGetCcFromYesOrMaybeYesCp(reorderingBuffer.impl_, c);
}

/** Returns the index after the last character before `p` for which `previous_cc` returns a class up to `cc`. */
export function reorderingBufferInsertionIndex(reorderingBuffer: Pinned<ReorderingBuffer>, cc: u8, p: usize): usize {
  const text: Lasting<u16[]> = reorderingBufferText(reorderingBuffer);
  while (p > reorderingBuffer.reorderStart) {
    const limit = p;
    p = Math.max(p - 1, 0);
    const at = p;
    let c: u32 = at < text.length ? text[at] : 0;
    if ((c & 0xfffffc00) >>> 0 === 56320) {
      const at6 = wrappingSub(p, 1);
      if (at6 < text.length) {
        const c2 = text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          p--;
          c = getSupplementary(c2, c);
        }
      }
    }
    if (normalizer2ImplGetCcFromYesOrMaybeYesCp(reorderingBuffer.impl_, c) <= cc) return limit;
  }
  return p;
}

/** Inserts `c` before the last character. Requires `0 < cc < last_cc`. */
export function reorderingBufferInsert(reorderingBuffer: Pinned<ReorderingBuffer>, c: u32, cc: u8): void {
  const end = reorderingBuffer.len;
  reorderingBufferAddCodePoint(reorderingBuffer, c);
  if (reorderingBuffer.len <= end) return;
  const length = reorderingBuffer.len - end;
  let p: usize = end;
  const all: Lasting<u16[]> = reorderingBufferText(reorderingBuffer);
  p = Math.max(p - 1, 0);
  const at = p;
  let c2: u32 = at < all.length ? all[at] : 0;
  if ((c2 & 0xfffffc00) >>> 0 === 56320) {
    const at6 = wrappingSub(p, 1);
    if (at6 < all.length) {
      const c22 = all[at6];
      if ((c22 & 0xfffffc00) >>> 0 === 55296) {
        p--;
        c2 = getSupplementary(c22, c2);
      }
    }
  }
  const index = reorderingBufferInsertionIndex(reorderingBuffer, cc, p);
  reorderingBuffer.prefersBulkInsert ||= p - index >= BULK_INSERT_THRESHOLD;
  const all2: Lasting<u16[]> = reorderingBufferTextMut(reorderingBuffer);
  let x: Lasting<u16[]>;
  if (index <= all2.length) {
    const value: Lasting<u16[]> = subarray(all2, index);
    x = value;
  } else {
    x = [];
  }
  const tail: Lasting<u16[]> = x;
  for (let i = 0; i < length; i++) {
    const at6 = wrappingSub(tail.length, 1);
    let x2: u16;
    if (at6 < tail.length) {
      const value = tail[at6];
      x2 = value;
    } else {
      x2 = 0;
    }
    let carried: u16 = x2;
    for (let i2 = 0; i2 < tail.length; i2++) {
      const old = tail[i2];
      tail[i2] = carried;
      carried = old;
    }
  }
  if (cc <= 1) {
    reorderingBuffer.reorderStart = index + length;
    return;
  }
}

/** Returns the canonical lccc in bits 15..8 and tccc in bits 7..0. */
export function getFcd16(c: u32): u16 {
  let holds: boolean = c < NFC.minDecompNoCp;
  if (!holds) {
    let holds2: boolean = c <= 0xffff;
    if (holds2) {
      const at = (c >>> 8) & 255;
      let x: u8;
      if (at < 256) {
        const value = SMALL_FCD_AT_HAND[at];
        x = value;
      } else {
        x = 0;
      }
      holds2 = ((x >> ((c >>> 5) & 7)) & 1) === 0;
    }
    holds = holds2;
  }
  if (holds) return 0;
  return normalizer2ImplGetFcd16FromNormData(NFC, c);
}

/** Returns the number of leading units below `limit`, rounded down to a multiple of 4. */
export function spanBelow(s: Lasting<u16[]>, limit: u16): usize {
  "use inline";
  let rest: Lasting<u16[]> = s;
  while (rest.length >= 4) {
    const a = rest[0];
    const b = rest[1];
    const c = rest[2];
    const d = rest[3];
    const tail: Lasting<u16[]> = subarray(rest, 4);
    if (!(a < limit && b < limit && c < limit && d < limit)) break;
    rest = tail;
  }
  return s.length - rest.length;
}

export function normalizer2ImplInit(indexes: Lasting<u32[]>, serializedTrie: Bytes, extraData: Bytes): Pinned<Normalizer2Impl> | null {
  const normTrie: FastTrieU162 | null = fastTrieOpen_U162(serializedTrie);
  if (normTrie === null) return null;
  const minMaybeNo = indexes[IX_MIN_MAYBE_NO] & 0xffff;
  const length = extraData.length;
  const count = Math.trunc(length / 2);
  return pinned(
    new Normalizer2Impl(
      indexes[IX_MIN_DECOMP_NO_CP] & 0xffff,
      indexes[IX_MIN_COMP_NO_MAYBE_CP] & 0xffff,
      indexes[IX_MIN_YES_NO] & 0xffff,
      indexes[IX_MIN_YES_NO_MAPPINGS_ONLY] & 0xffff,
      indexes[IX_MIN_NO_NO] & 0xffff,
      indexes[IX_MIN_NO_NO_COMP_BOUNDARY_BEFORE] & 0xffff,
      indexes[IX_MIN_NO_NO_COMP_NO_MAYBE_CC] & 0xffff,
      indexes[IX_MIN_NO_NO_EMPTY] & 0xffff,
      indexes[IX_LIMIT_NO_NO] & 0xffff,
      ((minMaybeNo >> DELTA_SHIFT) - (NORMALIZER2IMPL_MAX_DELTA + 1)) & 0xffff,
      minMaybeNo,
      indexes[IX_MIN_MAYBE_YES] & 0xffff,
      normTrie,
      serializedTrie,
      extraData.subarray(0, count * 2),
    ),
  );
}

/** Calls `f` with a buffer that appends to `dest`, about `estimate` units. */
export function normalizer2ImplWithBuffer_BoolWritableAliasFn(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  dest: Pinned<WritableAlias>,
  estimate: usize,
  f: (a: Pinned<ReorderingBuffer>) => boolean,
): boolean {
  const len = dest.len;
  const x: [Lasting<u16[]>, Pinned<Vec<u16>>] = writableAliasGetBuffer(dest, estimate);
  const borrowed: Lasting<u16[]> = x[0];
  const heap = x[1];
  const buffer = pinned(new ReorderingBuffer(normalizer2Impl, borrowed, heap.moved(), len, MAX_STRING_CAPACITY, len, 0, false));
  const result = f(buffer);
  const heap2 = buffer.heap;
  const len2 = buffer.len;
  const maxLen = buffer.maxLen;
  const isValid = Math.max(len2, 1) <= maxLen;
  writableAliasReleaseBuffer(dest, isValid ? [len2, heap2] : null);
  if (isValid) return result;
  throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
}

/** Calls `f` with a buffer that appends to `dest`, about `estimate` units. */
export function normalizer2ImplWithBuffer_UnitVecU16Fn(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  dest: Pinned<Vec<u16>>,
  estimate: usize,
  f: (a: Pinned<ReorderingBuffer>) => void,
): void {
  const len = dest.length;
  const x: [Lasting<u16[]>, Pinned<Vec<u16>>] = vecGetBuffer(dest, estimate);
  const borrowed: Lasting<u16[]> = x[0];
  const heap = x[1];
  const buffer = pinned(new ReorderingBuffer(normalizer2Impl, borrowed, heap.moved(), len, MAX_STRING_CAPACITY, len, 0, false));
  f(buffer);
  const heap2 = buffer.heap;
  const len2 = buffer.len;
  const maxLen = buffer.maxLen;
  const isValid = Math.max(len2, 1) <= maxLen;
  dest.become(isValid ? heap2 : pinned(new Vec<u16>()));
  if (isValid) return;
  throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
}

/** Calls `f` with a buffer that appends to `dest`, about `estimate` units. */
export function normalizer2ImplWithBuffer_UnitWritableAliasFn(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  dest: Pinned<WritableAlias>,
  estimate: usize,
  f: (a: Pinned<ReorderingBuffer>) => void,
): void {
  const len = dest.len;
  const x: [Lasting<u16[]>, Pinned<Vec<u16>>] = writableAliasGetBuffer(dest, estimate);
  const borrowed: Lasting<u16[]> = x[0];
  const heap = x[1];
  const buffer = pinned(new ReorderingBuffer(normalizer2Impl, borrowed, heap.moved(), len, MAX_STRING_CAPACITY, len, 0, false));
  f(buffer);
  const heap2 = buffer.heap;
  const len2 = buffer.len;
  const maxLen = buffer.maxLen;
  const isValid = Math.max(len2, 1) <= maxLen;
  writableAliasReleaseBuffer(dest, isValid ? [len2, heap2] : null);
  if (isValid) return;
  throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
}

export function normalizer2ImplGetCcFromYesOrMaybeYesCp(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32): u8 {
  "use inline";
  if (c < normalizer2Impl.minCompNoMaybeCp) return 0;
  const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c);
  return norm16 >= MIN_NORMAL_MAYBE_YES ? (norm16 >> OFFSET_SHIFT) & 255 : 0;
}

export function normalizer2ImplIsMostDecompYesAndZeroCc(normalizer2Impl: Pinned<Normalizer2Impl>, norm16: u16): boolean {
  "use inline";
  return norm16 < normalizer2Impl.minYesNo || norm16 === MIN_NORMAL_MAYBE_YES || norm16 === JAMO_VT;
}

export function normalizer2ImplMapAlgorithmic(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32, norm16: u16): u32 {
  "use inline";
  return (((c + (norm16 >> DELTA_SHIFT)) >>> 0) - normalizer2Impl.centerNoNoDelta) >>> 0;
}

export function normalizer2ImplGetData(normalizer2Impl: Pinned<Normalizer2Impl>, norm16: u16): usize {
  "use inline";
  if (norm16 >= normalizer2Impl.minMaybeNo)
    return ((((norm16 - normalizer2Impl.minMaybeNo) & 0xffff) + normalizer2Impl.limitNoNo) & 0xffff) >> OFFSET_SHIFT;
  return norm16 >> OFFSET_SHIFT;
}

export function normalizer2ImplLeadAndTrailCc(normalizer2Impl: Pinned<Normalizer2Impl>, data: usize): [u8, u8] {
  const x2 = normalizer2ImplCccLcccWord(normalizer2Impl, data) >> 8;
  const to = Math.trunc(normalizer2Impl.extraData.length / 2);
  let x: u16;
  if (data < to) {
    const bytes = cut(normalizer2Impl.extraData, data * 2, data * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return [x2, x >> 8];
}

/** Returns the optional word before the mapping at index `data`, or 0. */
export function normalizer2ImplCccLcccWord(normalizer2Impl: Pinned<Normalizer2Impl>, data: usize): u16 {
  const to = Math.trunc(normalizer2Impl.extraData.length / 2);
  let x: u16;
  if (data < to) {
    const bytes = cut(normalizer2Impl.extraData, data * 2, data * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const hasWord = (x & MAPPING_HAS_CCC_LCCC_WORD) !== 0;
  if (hasWord) {
    const to2 = Math.trunc(normalizer2Impl.extraData.length / 2);
    const at = wrappingSub(data, 1);
    let x2: u16;
    if (at < to2) {
      const bytes = cut(normalizer2Impl.extraData, at * 2, at * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    return x2;
  }
  return 0;
}

export function normalizer2ImplCompositionsListAfterMapping(normalizer2Impl: Pinned<Normalizer2Impl>, data: usize): usize {
  "use inline";
  const to = Math.trunc(normalizer2Impl.extraData.length / 2);
  return data + 1 + ((data < to ? load16(normalizer2Impl.extraData, data * 2) : COMP_1_LAST_TUPLE) & MAPPING_LENGTH_MASK);
}

/** Skips what is below `min_cp` or passes `is_yes`. Returns the character at the new `*src` and its norm16 value. */
export function normalizer2ImplSkipQuickCheckYes_Fn(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  src: Ref<usize>,
  minCp: u16,
  isYes: (a: u16) => boolean,
): [u32, u16] | null {
  "use inline";
  let next: usize = src.value;
  for (;;) {
    const at = next;
    if (!(at < s.length)) break;
    const unit = s[at];
    next++;
    if (unit < minCp) continue;
    const to = Math.trunc(normalizer2Impl.normTrie.data.length / 2);
    const at6 = indexBmp(normalizer2Impl.normTrie.index, unit);
    let x: u16;
    if (at6 < to) {
      const bytes = cut(normalizer2Impl.normTrie.data, at6 * 2, at6 * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    let c: u32 = unit as u32;
    let norm16: u16 = x as u16;
    if (isYes(norm16)) continue;
    src.value = next - 1;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at7 = next;
      if (!(at7 < s.length && (s[at7] & 0xfffffc00) >>> 0 === 56320)) continue;
      const trail = s[at7];
      next++;
      c = getSupplementary(c, trail);
      norm16 = fastTrieSuppGet_U162(normalizer2Impl.normTrie, c);
      if (isYes(norm16)) continue;
    }
    return [c, norm16];
  }
  src.value = next;
  return null;
}

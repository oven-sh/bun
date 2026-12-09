// Made by tools/from-rust/bun.sh.
import { load16, subarray } from "dough";
import { Ref, unreachable, wrappingAdd, wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, filled, pinned } from "../rust/vec.ts";
import { fromU32 } from "../rust/integers.ts";
import { encodeUtf16Char } from "../rust/rare.ts";
import { HAS_COMP_BOUNDARY_AFTER, INERT, JAMO_VT, MAPPING_LENGTH_MASK } from "./constants.ts";
import { MIN_NORMAL_MAYBE_YES, MIN_YES_YES_WITH_CC, OFFSET_SHIFT, SKIP_RETRY_INTERVAL } from "./constants-2.ts";
import { CodePoints } from "./records-2.ts";
import { DecompositionKindKind } from "./records-3.ts";
import type { DecompositionKind } from "./records-3.ts";
import { Normalizer2Impl } from "./records-7.ts";
import { ReorderingBuffer } from "./records-8.ts";
import { UNormalization2Mode } from "./records-10.ts";
import { filled256Usize, filled31U16 } from "./members.ts";
import { codePointsNext, codePointsNextBack, getSupplementary } from "./icu-common-utf16.ts";
import { nextMarks } from "./model-bun-icu-common.ts";
import {
  hangulDecompose,
  normalizer2ImplGetCcFromYesOrMaybeYesCp,
  normalizer2ImplGetData,
  normalizer2ImplIsMostDecompYesAndZeroCc,
  normalizer2ImplLeadAndTrailCc,
  normalizer2ImplMapAlgorithmic,
  normalizer2ImplSkipQuickCheckYes_Fn,
  reorderingBufferAddEach_RepeatNU16,
  reorderingBufferAppend,
  reorderingBufferAppendDecomposedHangul,
  reorderingBufferAppendInOrder_MapRangeUsizeFn,
  reorderingBufferAppendZeroCcStr,
  reorderingBufferPreviousCc,
  reorderingBufferText,
  reorderingBufferTextMut,
  spanBelow,
} from "./icu-common-normalizer2impl.ts";
import { fastTrieGet_U162, fastTrieTryBmpGet_U162, fastTrieU16Next_U162 } from "./icu-common-ucptrie.ts";
import { fnsCopyAt_U16 } from "./icu-common-slice-ext.ts";
import { checkedCopyWithin_U16 } from "./icu-common-memory.ts";

/** Skips units that are below `min_cp` or have a norm16 value below `limit`, without a call before the first other unit. */
export function normalizer2ImplSpanYes(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  minCp: u16,
  limit: u16,
  mode: UNormalization2Mode,
): usize {
  "use noinline";
  let i: usize = 0;
  while (i < s.length) {
    let x: Lasting<u16[]>;
    if (i <= s.length) {
      const value: Lasting<u16[]> = subarray(s, i);
      x = value;
    } else {
      x = [];
    }
    i += spanBelow(x, minCp);
    const to = Math.min(s.length, i + SKIP_RETRY_INTERVAL);
    let x2: Lasting<u16[]>;
    if (to <= s.length) {
      const value: Lasting<u16[]> = subarray(s, 0, to);
      x2 = value;
    } else {
      x2 = [];
    }
    const window: Lasting<u16[]> = x2;
    for (;;) {
      const at = i;
      if (!(at < window.length)) break;
      const unit = window[at];
      if (unit >= minCp) {
        const norm16: u16 | null = fastTrieTryBmpGet_U162(normalizer2Impl.normTrie, unit);
        if (norm16 === null) return i;
        if (norm16 >= limit) return normalizer2ImplSpanYesFrom(normalizer2Impl, s, i, norm16, mode);
      }
      i++;
    }
  }
  return i;
}

/** Goes on from index `i`, at which `span_yes` has found `norm16`, if the character may be unchanged too. */
export function normalizer2ImplSpanYesFrom(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  i: usize,
  norm16: u16,
  mode: UNormalization2Mode,
): usize {
  "use noinline";
  let x: u16;
  if (i < s.length) {
    const value = s[i];
    x = value;
  } else {
    x = 0;
  }
  const isLead2 = (x & 0xfffffc00) >>> 0 === 55296;
  if (mode === UNormalization2Mode.Compose && (isLead2 || norm16 > JAMO_VT)) return normalizer2ImplSpanComposedFrom(normalizer2Impl, s, i);
  if (mode === UNormalization2Mode.Decompose && (isLead2 || norm16 >= MIN_NORMAL_MAYBE_YES))
    return normalizer2ImplSpanDecomposed(normalizer2Impl, s, i);
  return i;
}

/** The paths of `compose` that leave `prev_boundary` alone. */
export function normalizer2ImplSpanComposedFrom(normalizer2Impl: Pinned<Normalizer2Impl>, s: Lasting<u16[]>, i: usize): usize {
  "use noinline";
  const isYes = (norm16: u16): boolean => norm16 < normalizer2Impl.minNoNo;
  for (;;) {
    const lent = new Ref<usize>(i);
    const result = normalizer2ImplSkipQuickCheckYes_Fn(normalizer2Impl, s, lent, normalizer2Impl.minCompNoMaybeCp, isYes);
    i = lent.value;
    if (result === null) break;
    const c = result[0];
    const norm16 = result[1];
    if (!(norm16 > JAMO_VT)) break;
    const lent2 = new Ref<usize>(i + (c <= 0xffff ? 1 : 2));
    const x: [usize, u16] = normalizer2ImplSkipMarksInOrder(normalizer2Impl, s, lent2, norm16);
    const next = x[0];
    const norm162 = x[1];
    if (!isYes(norm162)) break;
    i = next;
  }
  return i;
}

/** Advances `*src` over yes-marks in order after `norm16`. Returns the limit and value (`INERT` at the end) of what follows. */
export function normalizer2ImplSkipMarksInOrder(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  src: Ref<usize>,
  norm16: u16,
): [usize, u16] {
  "use inline";
  while (src.value < s.length) {
    const prevCc = (norm16 >> OFFSET_SHIFT) & 255;
    let next: usize = src.value;
    const lent = new Ref<usize>(next);
    const result = fastTrieU16Next_U162(normalizer2Impl.normTrie, s, lent);
    next = lent.value;
    const lhs = result[1];
    norm16 = lhs;
    if (norm16 < MIN_YES_YES_WITH_CC || prevCc > ((norm16 >> OFFSET_SHIFT) & 255)) return [next, norm16];
    src.value = next;
  }
  return [src.value, INERT];
}

/** Appends the decomposed `s`, whose first `src` units are unchanged. */
export function normalizer2ImplDecompose(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  src: usize,
  buffer: Pinned<ReorderingBuffer>,
): void {
  let prevSrc: usize = 0;
  for (;;) {
    const lent = new Ref<usize>(src);
    const result = normalizer2ImplSkipQuickCheckYes_Fn(normalizer2Impl, s, lent, normalizer2Impl.minDecompNoCp, (norm16: u16): boolean =>
      normalizer2ImplIsMostDecompYesAndZeroCc(normalizer2Impl, norm16),
    );
    src = lent.value;
    let x: Lasting<u16[]>;
    if (prevSrc <= src && src <= s.length) {
      const value: Lasting<u16[]> = subarray(s, prevSrc, src);
      x = value;
    } else {
      x = [];
    }
    reorderingBufferAppendZeroCcStr(buffer, x);
    if (result === null) return;
    const c = result[0];
    const norm16 = result[1];
    src += c <= 0xffff ? 1 : 2;
    normalizer2ImplDecomposeCodePoint(normalizer2Impl, c, norm16, buffer);
    if (buffer.prefersBulkInsert) src = normalizer2ImplBulkInsertMarks(normalizer2Impl, s, src, buffer);
    prevSrc = src;
  }
}

/** Returns the length of the prefix that is decomposed and ends at a boundary. `s[..start]` has passed the fast path. */
export function normalizer2ImplSpanDecomposed(normalizer2Impl: Pinned<Normalizer2Impl>, s: Lasting<u16[]>, start: usize): usize {
  "use noinline";
  let x: Lasting<u16[]>;
  if (start <= s.length) {
    const value: Lasting<u16[]> = subarray(s, start);
    x = value;
  } else {
    x = [];
  }
  let src: usize = start + spanBelow(x, normalizer2Impl.minDecompNoCp);
  let prevBoundary: usize = src;
  let prevCc: u8 = 0 as u8;
  for (;;) {
    const prevSrc = src;
    const lent = new Ref<usize>(src);
    const result = normalizer2ImplSkipQuickCheckYes_Fn(normalizer2Impl, s, lent, normalizer2Impl.minDecompNoCp, (norm16: u16): boolean =>
      normalizer2ImplIsMostDecompYesAndZeroCc(normalizer2Impl, norm16),
    );
    src = lent.value;
    if (result === null) return src;
    const c = result[0];
    const norm16 = result[1];
    if (src !== prevSrc) {
      prevBoundary = src;
      prevCc = 0 as u8;
    }
    const cc = norm16 >= MIN_NORMAL_MAYBE_YES ? (norm16 >> OFFSET_SHIFT) & 255 : 0;
    if (!(norm16 < normalizer2Impl.minYesNo || normalizer2Impl.minMaybeYes <= norm16) || (prevCc > cc && cc !== 0)) return prevBoundary;
    src += c <= 0xffff ? 1 : 2;
    prevCc = cc;
    if (cc <= 1) prevBoundary = src;
  }
}

/** Decomposes `s` from `index` to its end or the first composition boundary from `min_limit` on, which it returns. */
export function normalizer2ImplDecomposeShort(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  index: usize,
  minLimit: usize,
  buffer: Pinned<ReorderingBuffer>,
): usize {
  for (;;) {
    const at = index;
    if (!(at < s.length)) break;
    const unit = s[at];
    const stopAtCompBoundary = index >= minLimit;
    if (stopAtCompBoundary && unit < normalizer2Impl.minCompNoMaybeCp) break;
    const previous = index;
    const lent = new Ref<usize>(index);
    const result = fastTrieU16Next_U162(normalizer2Impl.normTrie, s, lent);
    index = lent.value;
    const c = result[0];
    const norm16 = result[1];
    if (stopAtCompBoundary && norm16 < normalizer2Impl.minMaybeNo) {
      if (norm16 < normalizer2Impl.minNoNoCompNoMaybeCc || (normalizer2Impl.limitNoNo <= norm16 && norm16 < normalizer2Impl.minMaybeNo))
        return previous;
      if ((norm16 & HAS_COMP_BOUNDARY_AFTER) !== 0) {
        normalizer2ImplAppendMapping(normalizer2Impl, norm16 >> OFFSET_SHIFT, buffer);
        break;
      }
    }
    normalizer2ImplDecomposeCodePoint(normalizer2Impl, c, norm16, buffer);
    if (buffer.prefersBulkInsert) index = normalizer2ImplBulkInsertMarks(normalizer2Impl, s, index, buffer);
  }
  return index;
}

export function normalizer2ImplDecompositionKind(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32, norm16: u16): DecompositionKind {
  "use inline";
  if (norm16 >= normalizer2Impl.limitNoNo) {
    if (norm16 >= normalizer2Impl.minMaybeYes) {
      return { kind: DecompositionKindKind.Single, first: c, second: norm16 >= MIN_NORMAL_MAYBE_YES ? (norm16 >> OFFSET_SHIFT) & 255 : 0 };
    }
    if (norm16 < normalizer2Impl.minMaybeNo) {
      c = normalizer2ImplMapAlgorithmic(normalizer2Impl, c, norm16);
      norm16 = fastTrieGet_U162(normalizer2Impl.normTrie, c);
    }
  }
  if (norm16 < normalizer2Impl.minYesNo) {
    return { kind: DecompositionKindKind.Single, first: c, second: 0 };
  }
  if (norm16 === normalizer2Impl.minYesNo || norm16 === (normalizer2Impl.minYesNoMappingsOnly | HAS_COMP_BOUNDARY_AFTER)) {
    return { kind: DecompositionKindKind.Hangul, value: c };
  }
  return { kind: DecompositionKindKind.Mapping, value: normalizer2ImplGetData(normalizer2Impl, norm16) };
}

export function normalizer2ImplDecomposeCodePoint(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  c: u32,
  norm16: u16,
  buffer: Pinned<ReorderingBuffer>,
): void {
  "use inline";
  const x: DecompositionKind = normalizer2ImplDecompositionKind(normalizer2Impl, c, norm16);
  switch (x.kind) {
    case DecompositionKindKind.Single: {
      const c2 = x.first;
      const cc = x.second;
      reorderingBufferAppend(buffer, c2, cc);
      return;
    }
    case DecompositionKindKind.Hangul: {
      const c2 = x.value;
      reorderingBufferAppendDecomposedHangul(buffer, c2);
      return;
    }
    case DecompositionKindKind.Mapping: {
      const data = x.value;
      normalizer2ImplAppendMapping(normalizer2Impl, data, buffer);
      return;
    }
  }
  unreachable();
}

export function normalizer2ImplAppendMapping(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  data: usize,
  buffer: Pinned<ReorderingBuffer>,
): void {
  "use noinline";
  const x: [u8, u8] = normalizer2ImplLeadAndTrailCc(normalizer2Impl, data);
  const leadCc = x[0];
  const trailCc = x[1];
  const x3 = data + 1;
  const to = Math.trunc(normalizer2Impl.extraData.length / 2);
  let x2: u16;
  if (data < to) {
    const bytes = cut(normalizer2Impl.extraData, data * 2, data * 2 + 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  const extraData: Bytes = normalizer2Impl.extraData;
  const end = x2 & MAPPING_LENGTH_MASK;
  const all: Pinned<Vec<u16>> = pinned(new Vec<u16>());
  all.reserve(0 + end);
  for (let i = 0; i < end; i++) {
    const to2 = Math.trunc(extraData.length / 2);
    const at = wrappingAdd(x3, i);
    let x4: u16;
    if (at < to2) {
      const bytes = cut(extraData, at * 2, at * 2 + 2);
      x4 = load16(bytes, 0);
    } else {
      x4 = 0;
    }
    all.push(x4);
  }
  if (!reorderingBufferAppendInOrder_MapRangeUsizeFn(buffer, all.all(), leadCc, trailCc)) {
    normalizer2ImplAppendMappingOutOfOrder(normalizer2Impl, data, buffer);
    return;
  }
}

export function normalizer2ImplAppendMappingOutOfOrder(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  data: usize,
  buffer: Pinned<ReorderingBuffer>,
): void {
  "use cold";
  const storage: Lasting<u16[]> = filled31U16(0);
  const x2 = data + 1;
  const to = Math.trunc(normalizer2Impl.extraData.length / 2);
  let x: u16;
  if (data < to) {
    const bytes = cut(normalizer2Impl.extraData, data * 2, data * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const extraData: Bytes = normalizer2Impl.extraData;
  const end = x & MAPPING_LENGTH_MASK;
  const count = Math.min(31, end);
  for (let i = 0; i < count; i++) {
    const to2 = Math.trunc(extraData.length / 2);
    const at = wrappingAdd(x2, i);
    let x3: u16;
    if (at < to2) {
      const bytes = cut(extraData, at * 2, at * 2 + 2);
      x3 = load16(bytes, 0);
    } else {
      x3 = 0;
    }
    storage[i] = x3 as u16;
  }
  let x3: Lasting<u16[]>;
  if (end <= 31) {
    const value: Lasting<u16[]> = subarray(storage, 0, end);
    x3 = value;
  } else {
    x3 = [];
  }
  let iterator: CodePoints = new CodePoints(x3);
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    reorderingBufferAppend(buffer, result, normalizer2ImplGetCcFromYesOrMaybeYesCp(normalizer2Impl, result));
  }
}

/** Has the effect of one `append` per mark from `s[src]` on, by a counting sort. Returns the index at which it stopped. */
export function normalizer2ImplBulkInsertMarks(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  src: usize,
  buffer: Pinned<ReorderingBuffer>,
): usize {
  "use cold";
  buffer.prefersBulkInsert = false as boolean;
  const scratch: Lasting<u16[]> = filled31U16(0);
  const lent = new Ref<usize>(src);
  const result = nextMarks(normalizer2Impl, s, lent, scratch);
  src = lent.value;
  if (result === null) return src;
  const class_ = (c: u32): usize => normalizer2ImplGetCcFromYesOrMaybeYesCp(normalizer2Impl, c);
  const lastCc = buffer.lastCc;
  const end = buffer.len;
  let lastCc2: usize = lastCc as usize;
  const indexesByCc: Lasting<usize[]> = filled<usize>(256, end);
  let p: usize = end;
  const all: Lasting<u16[]> = reorderingBufferText(buffer);
  p = Math.max(p - 1, 0);
  const at = p;
  let c: u32 = at < all.length ? all[at] : 0;
  if ((c & 0xfffffc00) >>> 0 === 56320) {
    const at6 = wrappingSub(p, 1);
    if (at6 < all.length) {
      const c2 = all[at6];
      if ((c2 & 0xfffffc00) >>> 0 === 55296) {
        p--;
        c = getSupplementary(c2, c);
      }
    }
  }
  let minKnownCc: usize = lastCc2;
  while (minKnownCc > 1) {
    const limit = p;
    const x = minKnownCc;
    const lent2 = new Ref<usize>(p);
    const result2 = reorderingBufferPreviousCc(buffer, lent2);
    p = lent2.value;
    const cc = Math.min(x, result2);
    let x2: Lasting<usize[]>;
    if (cc <= minKnownCc && minKnownCc <= 256) {
      const value: Lasting<usize[]> = subarray(indexesByCc, cc, minKnownCc);
      x2 = value;
    } else {
      x2 = [];
    }
    x2.fill(limit);
    minKnownCc = cc;
  }
  const unitsByCc: Lasting<usize[]> = filled256Usize(0);
  let stop: usize = src;
  let next: usize = src;
  let total: usize = 0 as usize;
  while (total <= buffer.maxLen) {
    const lent2 = new Ref<usize>(next);
    const result2 = nextMarks(normalizer2Impl, s, lent2, scratch);
    next = lent2.value;
    if (result2 === null) break;
    const lent3: Gc<Ref<CodePoints>> = new Ref<CodePoints>(new CodePoints(result2));
    const x: u32 | null = codePointsNextBack(lent3);
    const trailCc = x !== null ? class_(x) : 0;
    let iterator: CodePoints = new CodePoints(result2);
    for (;;) {
      const lent4 = new Ref<CodePoints>(iterator);
      const result3 = codePointsNext(lent4);
      iterator = lent4.value;
      if (result3 === null) break;
      const at6 = class_(result3);
      let x2: usize;
      if (at6 < 256) {
        const value = unitsByCc[at6];
        x2 = value;
      } else {
        x2 = 0;
      }
      const units = x2 + (result3 <= 0xffff ? 1 : 2);
      const at7 = class_(result3);
      if (at7 < 256) unitsByCc[at7] = units;
    }
    const next2 = Math.max(lastCc2, trailCc);
    stop = next;
    total = total + result2.length;
    lastCc2 = next2;
  }
  const count = total;
  const all2: Pinned<Vec<u16>> = pinned(new Vec<u16>());
  all2.reserve(0 + count);
  for (let i = 0; i < count; i++) {
    all2.push(0);
  }
  reorderingBufferAddEach_RepeatNU16(buffer, all2.all());
  if (buffer.len <= end) return stop;
  const text: Lasting<u16[]> = reorderingBufferTextMut(buffer);
  const shift = total;
  let shift2: usize = shift as usize;
  let limit: usize = end;
  for (let i = 256 - 1; i >= 1; i--) {
    const units = unitsByCc[i];
    const value: true | null = checkedCopyWithin_U16(text, [indexesByCc[i], limit], indexesByCc[i] + shift2);
    if (value !== null) {
    }
    limit = indexesByCc[i];
    shift2 -= units;
    indexesByCc[i] += shift2;
  }
  let next2: usize = src;
  while (next2 < stop) {
    const lent2 = new Ref<usize>(next2);
    const result2 = nextMarks(normalizer2Impl, s, lent2, scratch);
    next2 = lent2.value;
    const marks: Lasting<u16[]> = result2 !== null ? result2 : [];
    let i: usize = 0 as usize;
    while (i < marks.length) {
      const start = i;
      const at6 = i;
      let c2: u32 = at6 < marks.length ? marks[at6] : 0;
      i++;
      if ((c2 & 0xfffffc00) >>> 0 === 55296) {
        const at7 = i;
        if (at7 < marks.length) {
          const c22 = marks[at7];
          if ((c22 & 0xfffffc00) >>> 0 === 56320) {
            i++;
            c2 = getSupplementary(c2, c22);
          }
        }
      }
      const cc = class_(c2);
      let x: usize;
      if (cc < 256) {
        const value = indexesByCc[cc];
        x = value;
      } else {
        x = 0;
      }
      let x2: Lasting<u16[]>;
      if (start <= i && i <= marks.length) {
        const value: Lasting<u16[]> = subarray(marks, start, i);
        x2 = value;
      } else {
        x2 = [];
      }
      fnsCopyAt_U16(text, x, x2);
      const value = x + i - start;
      if (cc < 256) indexesByCc[cc] = value as usize;
    }
  }
  buffer.lastCc = lastCc2 & 255;
  return stop;
}

/** Writes the decomposition of `c` to `buffer` and returns its length, or `None` if `c` has no decomposition. */
export function normalizer2ImplGetDecomposition(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32, buffer: Lasting<u16[]>): usize | null {
  const x: DecompositionKind = normalizer2ImplDecompositionKind(
    normalizer2Impl,
    c,
    (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c),
  );
  switch (x.kind) {
    case DecompositionKindKind.Single: {
      const mapped = x.first;
      if (mapped === c) return null;
      const c2 = x.first;
      const x2: u32 | null = fromU32(c2);
      return x2 !== null ? encodeUtf16Char(x2, buffer).length : null;
    }
    case DecompositionKindKind.Hangul: {
      const c2 = x.value;
      const x2: [[u16, u16, u16], usize] = hangulDecompose(c2);
      const jamos: [u16, u16, u16] = x2[0];
      const length = x2[1];
      const all: Lasting<u16[]> = [jamos[0], jamos[1], jamos[2]];
      const count = Math.min(3, length);
      const count2 = Math.min(31, count);
      for (let i = 0; i < count2; i++) {
        const unit = all[i];
        buffer[i] = unit;
      }
      return count;
    }
    case DecompositionKindKind.Mapping: {
      const data = x.value;
      const x3 = data + 1;
      const to = Math.trunc(normalizer2Impl.extraData.length / 2);
      let x2: u16;
      if (data < to) {
        const bytes = cut(normalizer2Impl.extraData, data * 2, data * 2 + 2);
        x2 = load16(bytes, 0);
      } else {
        x2 = 0;
      }
      const extraData: Bytes = normalizer2Impl.extraData;
      const end = x2 & MAPPING_LENGTH_MASK;
      const count = Math.min(31, end);
      for (let i = 0; i < count; i++) {
        const to2 = Math.trunc(extraData.length / 2);
        const at = wrappingAdd(x3, i);
        let x4: u16;
        if (at < to2) {
          const bytes = cut(extraData, at * 2, at * 2 + 2);
          x4 = load16(bytes, 0);
        } else {
          x4 = 0;
        }
        buffer[i] = x4 as u16;
      }
      return end;
    }
  }
  unreachable();
}

export function normalizer2ImplHasCompBoundaryBeforeCp(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32): boolean {
  let holds: boolean = c < normalizer2Impl.minCompNoMaybeCp;
  if (!holds) {
    const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c);
    holds = norm16 < normalizer2Impl.minNoNoCompNoMaybeCc || (normalizer2Impl.limitNoNo <= norm16 && norm16 < normalizer2Impl.minMaybeNo);
  }
  return holds;
}

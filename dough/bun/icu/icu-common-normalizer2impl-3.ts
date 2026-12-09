// Made by tools/from-rust/bun.sh.
import { bitOf, load16, subarray } from "dough";
import { Ref, wrappingAdd } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import {
  COMP_1_LAST_TUPLE,
  COMP_1_TRAIL_LIMIT,
  COMP_1_TRAIL_MASK,
  COMP_1_TRAIL_SHIFT,
  COMP_1_TRIPLE,
  COMP_2_TRAIL_MASK,
  COMP_2_TRAIL_SHIFT,
  DELTA_TCCC_1,
  DELTA_TCCC_MASK,
  HAS_COMP_BOUNDARY_AFTER,
  INERT,
  JAMO_L,
  JAMO_L_BASE,
  JAMO_L_COUNT,
  JAMO_T_BASE,
  JAMO_T_COUNT,
  JAMO_VT,
  MAPPING_LENGTH_MASK,
  MAX_UNICODE,
} from "./constants.ts";
import { MIN_NORMAL_MAYBE_YES, MIN_YES_YES_WITH_CC, OFFSET_SHIFT } from "./constants-2.ts";
import { UNISET_MAX_VALUE, UNORM_MAYBE, UNORM_NO, UNORM_YES } from "./constants-3.ts";
import { CodePoints } from "./records-2.ts";
import { DecompositionKindKind } from "./records-3.ts";
import type { DecompositionKind } from "./records-3.ts";
import { Normalizer2Impl } from "./records-7.ts";
import { ReorderingBuffer } from "./records-8.ts";
import { SinkState } from "./records-9.ts";
import { SuccessorsU32Fn, UCPTrie, UNormalization2Mode, UnicodeSet } from "./records-10.ts";
import { WritableAlias } from "./records-11.ts";
import { NFC } from "./tables-6.ts";
import { filled31U16, filled32U16 } from "./members.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { unicodeSetAddRange, unicodeSetCombine } from "./icu-common-uniset.ts";
import {
  composeLv,
  isHangulLv,
  normalizer2ImplCccLcccWord,
  normalizer2ImplCompositionsListAfterMapping,
  normalizer2ImplGetData,
  normalizer2ImplMapAlgorithmic,
  normalizer2ImplSkipQuickCheckYes_Fn,
  normalizer2ImplWithBuffer_BoolWritableAliasFn,
  reorderingBufferAppend,
  reorderingBufferAppendInOrder_MapRangeUsizeFn,
  reorderingBufferAppendZeroCcStr,
  reorderingBufferText,
  reorderingBufferTextMut,
  reorderingBufferTruncate,
} from "./icu-common-normalizer2impl.ts";
import {
  normalizer2ImplDecomposeShort,
  normalizer2ImplDecompositionKind,
  normalizer2ImplSkipMarksInOrder,
  normalizer2ImplSpanYes,
} from "./icu-common-normalizer2impl-2.ts";
import {
  fastTrieGet_U162,
  fastTrieU16Next_U162,
  fastTrieU16Prev_U162,
  indexBmp,
  ucpTrieOpen,
  ucpTrieRangeLimit,
} from "./icu-common-ucptrie.ts";
import { fnsCopyAt_U16, optionSoftSome_UCPTrie } from "./icu-common-slice-ext.ts";
import { checkedCopyWithin_U16 } from "./icu-common-memory.ts";
import { successorsNext_U32Fn } from "./model-core-iter.ts";

/** Returns the composite in bits 21..1, with bit 0 set if it combines forward. */
export function normalizer2ImplCombine(normalizer2Impl: Pinned<Normalizer2Impl>, list: usize, trail: u32): i32 | null {
  if (trail < COMP_1_TRAIL_LIMIT) {
    const key1 = (trail << 1) & 0xffff;
    const to = Math.trunc(normalizer2Impl.extraData.length / 2);
    const at = list;
    let firstUnit: u16 = at < to ? load16(normalizer2Impl.extraData, at * 2) : COMP_1_LAST_TUPLE;
    while (key1 > firstUnit) {
      list += 2 + (firstUnit & COMP_1_TRIPLE);
      const to2 = Math.trunc(normalizer2Impl.extraData.length / 2);
      const at6 = list;
      firstUnit = at6 < to2 ? load16(normalizer2Impl.extraData, at6 * 2) : COMP_1_LAST_TUPLE;
    }
    if (key1 !== (firstUnit & COMP_1_TRAIL_MASK)) return null;
    const to2 = Math.trunc(normalizer2Impl.extraData.length / 2);
    const at6 = list + 1;
    const secondUnit = at6 < to2 ? load16(normalizer2Impl.extraData, at6 * 2) : COMP_1_LAST_TUPLE;
    let x: i32;
    if ((firstUnit & COMP_1_TRIPLE) !== 0) {
      const to3 = Math.trunc(normalizer2Impl.extraData.length / 2);
      const at7 = list + 2;
      x = (secondUnit << 16) | (at7 < to3 ? load16(normalizer2Impl.extraData, at7 * 2) : COMP_1_LAST_TUPLE);
    } else {
      x = secondUnit;
    }
    return x;
  }
  const key1 = (COMP_1_TRAIL_LIMIT + ((trail >>> COMP_1_TRAIL_SHIFT) & ~COMP_1_TRIPLE)) & 0xffff;
  const key2 = (trail << COMP_2_TRAIL_SHIFT) & 0xffff;
  for (;;) {
    const to = Math.trunc(normalizer2Impl.extraData.length / 2);
    const at = list;
    const firstUnit = at < to ? load16(normalizer2Impl.extraData, at * 2) : COMP_1_LAST_TUPLE;
    if (key1 > firstUnit) {
      list += 2 + (firstUnit & COMP_1_TRIPLE);
      continue;
    }
    if (key1 !== (firstUnit & COMP_1_TRAIL_MASK)) return null;
    const to2 = Math.trunc(normalizer2Impl.extraData.length / 2);
    const at6 = list + 1;
    const secondUnit = at6 < to2 ? load16(normalizer2Impl.extraData, at6 * 2) : COMP_1_LAST_TUPLE;
    if (key2 > secondUnit) {
      if ((firstUnit & COMP_1_LAST_TUPLE) !== 0) return null;
      list += 3;
    } else {
      if (key2 === (secondUnit & COMP_2_TRAIL_MASK)) {
        const to3 = Math.trunc(normalizer2Impl.extraData.length / 2);
        const at7 = list + 2;
        const thirdUnit = at7 < to3 ? load16(normalizer2Impl.extraData, at7 * 2) : COMP_1_LAST_TUPLE;
        return ((secondUnit & (~COMP_2_TRAIL_MASK & 0xffff)) << 16) | thirdUnit;
      }
      return null;
    }
  }
}

/** Recomposes the text from `start_index` on, which is in NFD. The text does not get longer. */
export function normalizer2ImplRecompose(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  buffer: Pinned<ReorderingBuffer>,
  startIndex: usize,
): void {
  const all: Lasting<u16[]> = reorderingBufferTextMut(buffer);
  if (!(startIndex <= all.length && all.length - startIndex >= 1)) return;
  const text: Lasting<u16[]> = subarray(all, startIndex);
  let compositionsList: usize | null = null as usize | null;
  let starter: usize = 0 as usize;
  let starterIsSupplementary: boolean = false as boolean;
  let p: usize = 0 as usize;
  let prevCc: u8 = 0 as u8;
  let gap: usize = 0 as usize;
  while (p < text.length) {
    const start = p;
    const lent = new Ref<usize>(p);
    const result = fastTrieU16Next_U162(normalizer2Impl.normTrie, text, lent);
    p = lent.value;
    const c = result[0];
    const norm16 = result[1];
    if (gap !== 0) {
      const x2 = start - gap;
      let x: u16;
      if (start < text.length) {
        const value = text[start];
        x = value;
      } else {
        x = 0;
      }
      if (x2 < text.length) text[x2] = x;
      const x4 = p - 1 - gap;
      const at = p - 1;
      let x3: u16;
      if (at < text.length) {
        const value = text[at];
        x3 = value;
      } else {
        x3 = 0;
      }
      if (x4 < text.length) text[x4] = x3;
    }
    const cc = norm16 >= MIN_NORMAL_MAYBE_YES ? (norm16 >> OFFSET_SHIFT) & 255 : 0;
    let pRemove: usize | null = null as usize | null;
    const list: usize | null = compositionsList;
    if (list !== null && normalizer2Impl.minMaybeNo <= norm16 && norm16 <= JAMO_VT && (prevCc < cc || prevCc === 0)) {
      if (norm16 === JAMO_VT) {
        compositionsList = null as usize | null;
        const at = starter;
        let x: u16;
        if (at < text.length) {
          const value = text[at];
          x = value;
        } else {
          x = 0;
        }
        const l = (x - JAMO_L_BASE) & 0xffff;
        if (c >= JAMO_T_BASE || l >= JAMO_L_COUNT) continue;
        const at6 = p;
        const t: u16 | null = at6 < text.length ? (text[at6] - JAMO_T_BASE) & 0xffff : null;
        const t2 = t !== null && t < JAMO_T_COUNT ? t : 0;
        p += bitOf(t2 !== 0);
        const value = ((composeLv(l, c) & 0xffff) + t2) & 0xffff;
        const at7 = starter;
        if (at7 < text.length) text[at7] = value;
        pRemove = start - gap;
      } else {
        const compositeAndFwd: i32 | null = normalizer2ImplCombine(normalizer2Impl, list, c);
        if (compositeAndFwd !== null && compositeAndFwd >= 0) {
          const composite = (compositeAndFwd >> 1) >>> 0;
          const markStart = start - gap;
          let markStart2: usize = markStart as usize;
          if (!(composite >= 0x10000 && composite <= 0x10ffff)) {
            const value = composite & 0xffff;
            const at = starter;
            if (at < text.length) text[at] = value;
            const old = starterIsSupplementary;
            starterIsSupplementary = false as boolean;
            if (old) {
              const value2: true | null = checkedCopyWithin_U16(text, [starter + 2, markStart2], starter + 1);
              if (value2 !== null) {
              }
              markStart2--;
            }
          } else {
            if (!starterIsSupplementary) {
              starterIsSupplementary = true as boolean;
              const value: true | null = checkedCopyWithin_U16(text, [starter + 1, markStart2], starter + 2);
              if (value !== null) {
              }
              markStart2++;
            }
            fnsCopyAt_U16(text, starter, [((composite >>> 10) + 55232) & 0xffff, (composite & 0x3ff) | 56320]);
          }
          pRemove = markStart2;
          compositionsList =
            (compositeAndFwd & 1) !== 0
              ? normalizer2ImplCompositionsListAfterMapping(
                  normalizer2Impl,
                  normalizer2ImplGetData(normalizer2Impl, fastTrieGet_U162(normalizer2Impl.normTrie, composite)),
                )
              : null;
        }
      }
    }
    const pRemove2: usize | null = pRemove;
    if (pRemove2 !== null) {
      gap = p - pRemove2;
      continue;
    }
    prevCc = cc;
    if (cc === 0) {
      compositionsList = norm16 >= JAMO_L && norm16 < MIN_NORMAL_MAYBE_YES ? normalizer2ImplGetData(normalizer2Impl, norm16) : null;
      starter = start - gap;
      starterIsSupplementary = c > 0xffff;
    }
  }
  const limit = startIndex + text.length - gap;
  reorderingBufferTruncate(buffer, limit);
}

export function normalizer2ImplIsComposed(normalizer2Impl: Pinned<Normalizer2Impl>, s: Lasting<u16[]>): boolean {
  const start = normalizer2ImplSpanYes(
    normalizer2Impl,
    s,
    normalizer2Impl.minCompNoMaybeCp,
    normalizer2Impl.minNoNo,
    UNormalization2Mode.Compose,
  );
  if (!(start < s.length)) return true;
  if (start < s.length) {
    const unit = s[start];
    let holds: boolean = !((unit & 0xfffffc00) >>> 0 === 55296);
    if (holds) {
      const to = Math.trunc(normalizer2Impl.normTrie.data.length / 2);
      const at = indexBmp(normalizer2Impl.normTrie.index, unit);
      let x: u16;
      if (at < to) {
        const bytes = cut(normalizer2Impl.normTrie.data, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      holds = normalizer2Impl.minNoNo <= x && x < normalizer2Impl.minMaybeNo;
    }
    if (holds) return false;
  }
  return normalizer2ImplIsComposedFrom(normalizer2Impl, s, start);
}

export function normalizer2ImplIsComposedFrom(normalizer2Impl: Pinned<Normalizer2Impl>, s: Lasting<u16[]>, start: usize): boolean {
  "use noinline";
  const storage: Lasting<u16[]> = filled32U16(0);
  const room = pinned(new WritableAlias(storage, Math.min(0, 32), new Vec<u16>(), SinkState.Buffer));
  return normalizer2ImplWithBuffer_BoolWritableAliasFn(normalizer2Impl, room, 0, (buffer: Pinned<ReorderingBuffer>): boolean =>
    normalizer2ImplCompose(normalizer2Impl, s, start, false, buffer),
  );
}

/** Appends the composed `s`. If `do_compose` is false, returns whether `s` is normalized, using an empty `buffer`. */
export function normalizer2ImplCompose(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  src: usize,
  doCompose: boolean,
  buffer: Pinned<ReorderingBuffer>,
): boolean {
  let prevBoundary: usize = 0;
  for (;;) {
    const lent = new Ref<usize>(src);
    const result = normalizer2ImplSkipQuickCheckYes_Fn(
      normalizer2Impl,
      s,
      lent,
      normalizer2Impl.minCompNoMaybeCp,
      (norm16: u16): boolean => norm16 < normalizer2Impl.minNoNo,
    );
    src = lent.value;
    if (result === null) break;
    const c = result[0];
    const norm16 = result[1];
    let prevSrc: usize = src;
    src += c <= 0xffff ? 1 : 2;
    if (norm16 < normalizer2Impl.minMaybeNo) {
      if (!doCompose) return false;
      const isAlgorithmic = normalizer2Impl.limitNoNo <= norm16 && norm16 < normalizer2Impl.minMaybeNo;
      if (isAlgorithmic || norm16 < normalizer2Impl.minNoNoCompBoundaryBefore) {
        if ((norm16 & HAS_COMP_BOUNDARY_AFTER) !== 0 || normalizer2ImplHasCompBoundaryBefore(normalizer2Impl, s, src)) {
          let x: Lasting<u16[]>;
          if (prevBoundary <= prevSrc && prevSrc <= s.length) {
            const value: Lasting<u16[]> = subarray(s, prevBoundary, prevSrc);
            x = value;
          } else {
            x = [];
          }
          reorderingBufferAppendZeroCcStr(buffer, x);
          if (isAlgorithmic) {
            reorderingBufferAppend(buffer, normalizer2ImplMapAlgorithmic(normalizer2Impl, c, norm16), 0);
          } else {
            const data = norm16 >> OFFSET_SHIFT;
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
            reorderingBufferAppendInOrder_MapRangeUsizeFn(buffer, all.all(), 0, 0);
          }
          prevBoundary = src;
          continue;
        }
      } else if (
        norm16 >= normalizer2Impl.minNoNoEmpty &&
        (normalizer2ImplHasCompBoundaryBefore(normalizer2Impl, s, src) ||
          normalizer2ImplHasCompBoundaryAfter(normalizer2Impl, s, prevBoundary, prevSrc))
      ) {
        let x: Lasting<u16[]>;
        if (prevBoundary <= prevSrc && prevSrc <= s.length) {
          const value: Lasting<u16[]> = subarray(s, prevBoundary, prevSrc);
          x = value;
        } else {
          x = [];
        }
        reorderingBufferAppendZeroCcStr(buffer, x);
        prevBoundary = src;
        continue;
      }
    } else if (norm16 === JAMO_VT && prevBoundary !== prevSrc) {
      const at = prevSrc - 1;
      let x: u16;
      if (at < s.length) {
        const value = s[at];
        x = value;
      } else {
        x = 0;
      }
      const l = (x - JAMO_L_BASE) & 0xffff;
      const isVowel = c < JAMO_T_BASE;
      if (isVowel ? l < JAMO_L_COUNT : isHangulLv(x)) {
        if (!doCompose) return false;
        let syllable: u32 | null;
        if (isVowel) {
          const at6 = src;
          const t: u32 | null = at6 < s.length ? (s[at6] - JAMO_T_BASE) >>> 0 : null;
          const t2: u32 | null = t !== null && t >= 1 && t < JAMO_T_COUNT ? t : null;
          src += bitOf(t2 !== null);
          const t3: u32 | null = t2 !== null ? t2 : normalizer2ImplHasCompBoundaryBefore(normalizer2Impl, s, src) ? 0 : null;
          syllable = t3 !== null ? (composeLv(l, c) + t3) >>> 0 : null;
        } else {
          syllable = (((x + c) >>> 0) - JAMO_T_BASE) >>> 0;
        }
        if (syllable !== null) {
          const syllable2 = syllable as u32;
          const to = prevSrc - 1;
          let x2: Lasting<u16[]>;
          if (prevBoundary <= to && to <= s.length) {
            const value: Lasting<u16[]> = subarray(s, prevBoundary, to);
            x2 = value;
          } else {
            x2 = [];
          }
          reorderingBufferAppendZeroCcStr(buffer, x2);
          reorderingBufferAppend(buffer, syllable2 & 0xffff, 0);
          prevBoundary = src;
          continue;
        }
      }
    } else if (norm16 > JAMO_VT) {
      const lent2 = new Ref<usize>(src);
      const result2 = normalizer2ImplSkipMarksInOrder(normalizer2Impl, s, lent2, norm16);
      src = lent2.value;
      const nextSrc = result2[0];
      const n16 = result2[1];
      if (n16 >= MIN_YES_YES_WITH_CC && !doCompose) return false;
      if (src >= s.length) break;
      if (n16 < normalizer2Impl.minNoNoCompNoMaybeCc || (normalizer2Impl.limitNoNo <= n16 && n16 < normalizer2Impl.minMaybeNo)) {
        if (n16 < normalizer2Impl.minNoNo) src = nextSrc;
        continue;
      }
    }
    if (
      prevBoundary !== prevSrc &&
      !(norm16 < normalizer2Impl.minNoNoCompNoMaybeCc || (normalizer2Impl.limitNoNo <= norm16 && norm16 < normalizer2Impl.minMaybeNo))
    ) {
      let p: usize = prevSrc;
      const lent2 = new Ref<usize>(p);
      const result2 = fastTrieU16Prev_U162(normalizer2Impl.normTrie, s, prevBoundary, lent2);
      p = lent2.value;
      const norm162 = result2[1];
      if (!((norm162 & HAS_COMP_BOUNDARY_AFTER) !== 0)) prevSrc = p;
    }
    if (doCompose) {
      let x: Lasting<u16[]>;
      if (prevBoundary <= prevSrc && prevSrc <= s.length) {
        const value: Lasting<u16[]> = subarray(s, prevBoundary, prevSrc);
        x = value;
      } else {
        x = [];
      }
      reorderingBufferAppendZeroCcStr(buffer, x);
    }
    const recomposeStartIndex = buffer.len;
    src = normalizer2ImplDecomposeShort(normalizer2Impl, s, prevSrc, src, buffer);
    normalizer2ImplRecompose(normalizer2Impl, buffer, recomposeStartIndex);
    if (!doCompose) {
      const x2: Lasting<u16[]> = reorderingBufferText(buffer);
      let x: Lasting<u16[]>;
      if (prevSrc <= src && src <= s.length) {
        const value: Lasting<u16[]> = subarray(s, prevSrc, src);
        x = value;
      } else {
        x = [];
      }
      if (!isSameList<u16>(x2, x, (x, y) => x === y)) return false;
      reorderingBufferTruncate(buffer, 0);
    }
    prevBoundary = src;
  }
  if (doCompose) {
    let x: Lasting<u16[]>;
    if (prevBoundary <= s.length) {
      const value: Lasting<u16[]> = subarray(s, prevBoundary);
      x = value;
    } else {
      x = [];
    }
    reorderingBufferAppendZeroCcStr(buffer, x);
  }
  return true;
}

export function normalizer2ImplHasCompBoundaryBefore(normalizer2Impl: Pinned<Normalizer2Impl>, s: Lasting<u16[]>, src: usize): boolean {
  const at = src;
  let holds: boolean = !(at < s.length) || s[at] < normalizer2Impl.minCompNoMaybeCp;
  if (!holds) {
    const lent = new Ref<usize>(src);
    const result = fastTrieU16Next_U162(normalizer2Impl.normTrie, s, lent);
    src = lent.value;
    const norm16 = result[1];
    holds = norm16 < normalizer2Impl.minNoNoCompNoMaybeCc || (normalizer2Impl.limitNoNo <= norm16 && norm16 < normalizer2Impl.minMaybeNo);
  }
  return holds;
}

export function normalizer2ImplHasCompBoundaryAfter(
  normalizer2Impl: Pinned<Normalizer2Impl>,
  s: Lasting<u16[]>,
  start: usize,
  p: usize,
): boolean {
  let holds: boolean = start === p;
  if (!holds) {
    const lent = new Ref<usize>(p);
    const result = fastTrieU16Prev_U162(normalizer2Impl.normTrie, s, start, lent);
    p = lent.value;
    holds = (result[1] & HAS_COMP_BOUNDARY_AFTER) !== 0;
  }
  return holds;
}

export function normalizer2ImplGetFcd16FromNormData(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32): u16 {
  let norm16: u16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c);
  if (norm16 >= normalizer2Impl.limitNoNo) {
    if (norm16 >= MIN_NORMAL_MAYBE_YES) return ((norm16 >> OFFSET_SHIFT) & 255) * 0x101;
    if (norm16 >= normalizer2Impl.minMaybeYes) return 0;
    if (norm16 < normalizer2Impl.minMaybeNo) {
      const deltaTrailCc = norm16 & DELTA_TCCC_MASK;
      if (deltaTrailCc <= DELTA_TCCC_1) return deltaTrailCc >> OFFSET_SHIFT;
      norm16 = fastTrieGet_U162(normalizer2Impl.normTrie, normalizer2ImplMapAlgorithmic(normalizer2Impl, c, norm16));
    }
  }
  if (norm16 <= normalizer2Impl.minYesNo || norm16 === (normalizer2Impl.minYesNoMappingsOnly | HAS_COMP_BOUNDARY_AFTER)) return 0;
  const data = normalizer2ImplGetData(normalizer2Impl, norm16);
  const to = Math.trunc(normalizer2Impl.extraData.length / 2);
  let x: u16;
  if (data < to) {
    const bytes = cut(normalizer2Impl.extraData, data * 2, data * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return (x >> 8) | (normalizer2ImplCccLcccWord(normalizer2Impl, data) & 65280);
}

/** Adds the code points at which `get_norm16` can change. */
export function normalizer2ImplAddPropertyStarts(normalizer2Impl: Pinned<Normalizer2Impl>, sa: Pinned<UnicodeSet>): void {
  const trie: Pinned<UCPTrie> | null = optionSoftSome_UCPTrie(ucpTrieOpen(normalizer2Impl.serializedTrie));
  const all: Lasting<Pinned<UCPTrie>[]> = trie !== null ? [trie] : [];
  {
    for (const part of all) {
      let iterator: Pinned<SuccessorsU32Fn> = pinned(
        new SuccessorsU32Fn(0, (given: u32): u32 | null => {
          const result = ucpTrieRangeLimit(part, given);
          const limit = Math.max(result, (given + 1) >>> 0);
          return limit <= MAX_UNICODE ? Math.max(result, (given + 1) >>> 0) : null;
        }),
      );
      for (;;) {
        const next: u32 | null = successorsNext_U32Fn(iterator);
        if (next === null) break;
        unicodeSetAddRange(sa, next, next);
      }
    }
    for (const item of [55296, 56320] as const) {
      unicodeSetAddRange(sa, item, item);
    }
  }
}

export function normalizer2ImplGetCc(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32): u8 {
  const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c);
  if (norm16 < normalizer2Impl.minNoNo || normalizer2Impl.limitNoNo <= norm16)
    return norm16 >= MIN_NORMAL_MAYBE_YES ? (norm16 >> OFFSET_SHIFT) & 255 : 0;
  return normalizer2ImplCccLcccWord(normalizer2Impl, norm16 >> OFFSET_SHIFT) & 255;
}

export function normalizer2ImplGetCompQuickCheck(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32): i32 {
  const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c);
  if (norm16 < normalizer2Impl.minNoNo || MIN_YES_YES_WITH_CC <= norm16) return UNORM_YES;
  if (normalizer2Impl.minMaybeNo <= norm16) return UNORM_MAYBE;
  return UNORM_NO;
}

export function normalizer2ImplIsCompInert(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32): boolean {
  const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c);
  return norm16 < normalizer2Impl.minNoNo && (norm16 & HAS_COMP_BOUNDARY_AFTER) !== 0;
}

export function normalizer2ImplIsDecompInert(normalizer2Impl: Pinned<Normalizer2Impl>, c: u32): boolean {
  const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(normalizer2Impl.normTrie, c);
  return (
    norm16 < normalizer2Impl.minYesNo || norm16 === JAMO_VT || (normalizer2Impl.minMaybeYes <= norm16 && norm16 <= MIN_NORMAL_MAYBE_YES)
  );
}

/** Returns the code points with the property Segment_Starter. ICU4C: normalizer2impl.cpp, makeCanonIterDataFromNorm16 */
export function canonSegmentStarters(): UnicodeSet {
  const starts = pinned(new UnicodeSet(new Vec<u32>(), null));
  const set = pinned(new UnicodeSet(new Vec<u32>(), null));
  normalizer2ImplAddPropertyStarts(NFC, starts);
  const length = starts.list.length;
  const units: Lasting<u32[]> = starts.list.all();
  const count = Math.trunc(length / 2);
  const all: Lasting<u32[]> = [UNISET_MAX_VALUE + 1];
  const length2 = starts.list.length;
  const units2: Lasting<u32[]> = starts.list.all();
  const count2 = Math.trunc(length2 / 2);
  const all2: Pinned<Vec<u32>> = pinned(new Vec<u32>());
  for (let i = 0; i < count2; i++) {
    const from = units2[i * 2];
    const end = ((units2[i * 2 + 1] - 1) >>> 0) + 1;
    for (let item = from; item < end; item++) {
      all2.push(item);
    }
  }
  const all3 = all2;
  const all4: Lasting<u32[]> = all3.all();
  const all5: Pinned<Vec<u32>> = pinned(new Vec<u32>());
  let count3 = 0;
  for (let i = 0; i < count; i++) {
    const from = units[i * 2];
    const end = ((units[i * 2 + 1] - 1) >>> 0) + 1;
    for (let item = from; item < end; item++) {
      if (!(count3++ >= 1)) continue;
      all5.push(item);
    }
  }
  all5.add(all);
  const all6 = all5;
  const all7: Lasting<u32[]> = all6.all();
  const count4 = Math.min(all4.length, all7.length);
  for (let i = 0; i < count4; i++) {
    const start = all4[i];
    const limit = all7[i];
    const norm16 = (start & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(NFC.normTrie, start);
    if (norm16 >= NFC.minMaybeYes || normalizer2ImplGetCc(NFC, start) !== 0) unicodeSetAddRange(set, start, (limit - 1) >>> 0);
    for (let c = start; c < limit; c++) {
      if (!(NFC.minNoNo <= norm16 && norm16 < NFC.minMaybeNo)) break;
      const x: DecompositionKind = normalizer2ImplDecompositionKind(NFC, c, norm16);
      if (x.kind === DecompositionKindKind.Mapping) {
        const data = x.value;
        const units3: Lasting<u16[]> = filled31U16(0);
        const x3 = data + 1;
        const to = Math.trunc(NFC.extraData.length / 2);
        let x2: u16;
        if (data < to) {
          const bytes = cut(NFC.extraData, data * 2, data * 2 + 2);
          x2 = load16(bytes, 0);
        } else {
          x2 = 0;
        }
        const extraData: Bytes = NFC.extraData;
        const end = x2 & MAPPING_LENGTH_MASK;
        const count5 = Math.min(31, end);
        for (let i2 = 0; i2 < count5; i2++) {
          const to2 = Math.trunc(extraData.length / 2);
          const at = wrappingAdd(x3, i2);
          let x4: u16;
          if (at < to2) {
            const bytes = cut(extraData, at * 2, at * 2 + 2);
            x4 = load16(bytes, 0);
          } else {
            x4 = 0;
          }
          units3[i2] = x4 as u16;
        }
        let x4: Lasting<u16[]>;
        if (end <= 31) {
          const value: Lasting<u16[]> = subarray(units3, 0, end);
          x4 = value;
        } else {
          x4 = [];
        }
        let iterator: CodePoints = new CodePoints(x4);
        let count6 = 0;
        for (;;) {
          const lent = new Ref<CodePoints>(iterator);
          const result = codePointsNext(lent);
          iterator = lent.value;
          if (result === null) break;
          if (!(count6++ >= 1)) continue;
          unicodeSetAddRange(set, result, result);
        }
      }
    }
  }
  unicodeSetCombine(set, pinned(new UnicodeSet(new Vec<u32>(), null)), (a: boolean, given: boolean): boolean => !a);
  return set.moved();
}

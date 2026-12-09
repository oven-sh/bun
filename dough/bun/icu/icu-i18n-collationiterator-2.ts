// Made by tools/from-rust/bun.sh.
import { bitOf, load32, load64, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { isPowerOfTwo } from "../rust/integers.ts";
import {
  COLLATIONITERATOR_NO_CODE_POINT,
  COMMON_SEC_AND_TER_CE,
  COMMON_TERTIARY_CE,
  CONTRACTION_TAG,
  CONTRACT_NEXT_CCC,
  CONTRACT_SINGLE_CP_NO_MATCH,
  CONTRACT_TRAILING_CCC,
  DIGIT_TAG,
  EXPANSION32_TAG,
  EXPANSION_TAG,
  FALLBACK_CE32,
  HANGUL_NO_SPECIAL_JAMO,
  HANGUL_TAG,
  IMPLICIT_TAG,
  LATIN_EXPANSION_TAG,
  LEAD_ALL_FALLBACK,
  LEAD_ALL_UNASSIGNED,
  LEAD_SURROGATE_TAG,
  LEAD_TYPE_MASK,
  LONG_PRIMARY_TAG,
  LONG_SECONDARY_TAG,
  MAX_JAMO_DEPTH,
} from "./constants.ts";
import { MIN_MARKS_FOR_LOOKUP, OFFSET_TAG, PREFIX_TAG, SPECIAL_CE32_LOW_BYTE, T_INDEX_BASE, U0000_TAG } from "./constants-2.ts";
import { UNASSIGNED_CE32, U_INTERNAL_PROGRAM_ERROR, U_MEMORY_ALLOCATION_ERROR } from "./constants-3.ts";
import { Appender } from "./records.ts";
import { CheckDirection, CollationData, CollationIteratorFcdUtf16Text, Contraction } from "./records-2.ts";
import { Mark } from "./records-6.ts";
import { SkippedMarks, StringTrieBytesViewU162 } from "./records-9.ts";
import { UStringTrieResult } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { LCCC_BITS_AT_HAND, LCCC_INDEX_AT_HAND } from "./tables-2.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { collationDataDefaultCe32 } from "./icu-i18n-collationdata.ts";
import { getFcd16 } from "./icu-common-normalizer2impl.ts";
import { stringTrieNextForCodePoint } from "./icu-common-ucharstrie.ts";
import {
  appenderAppendCesFromCe32,
  jamoIndexes,
  markDefault,
  maybeStackPush_U64408,
  skippedMarksBackward,
  skippedMarksClear,
  skippedMarksDefault,
  skippedMarksNext,
  skippedMarksPredecessor,
  skippedMarksPush,
  skippedMarksRemoveLastRead,
  skippedMarksStartSearch,
  textBackward_FcdUtf16Text,
  textForward_FcdUtf16Text,
} from "./icu-i18n-collationiterator.ts";
import { collationIteratorAppendNumericCes } from "./icu-i18n-collationiterator-3.ts";
import { uTrie2Get32FromSupp, uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import {
  fcdUtf16TextMayFailFcdAfter,
  fcdUtf16TextNext,
  fcdUtf16TextNextTrailSurrogate,
  fcdUtf16TextPosition,
  fcdUtf16TextPrevious,
} from "./icu-i18n-utf16collationiterator.ts";
import { trieUnitsValueAt_BytesViewU162 } from "./icu-common-ustringtrie.ts";
import {
  ceFromCe32,
  ceFromSimpleCe32,
  latinCe0FromCe32,
  threeBytePrimaryForOffsetData,
  unassignedCeFromCodePoint,
} from "./icu-i18n-collation.ts";
import { optionSoftSome_MutSkippedMarks } from "./icu-common-slice-ext.ts";
import { firstMatch } from "./model-bun-icu-i18n.ts";

/** Brent's algorithm, for damaged data. Out of line, so that the fields are not loaded before the caller's loop. */
export function appenderIsCycle(appender: Pinned<Appender>, ce32: u32): boolean {
  "use noinline";
  appender.steps = (appender.steps + 1) >>> 0;
  if (isPowerOfTwo(appender.steps)) {
    appender.seen = ce32;
    return false;
  }
  return ce32 === appender.seen;
}

/** Returns the CE32 of a top-level discontiguous contraction without appending its CEs. */
export function appenderAppendUpToSkippedMarks(
  appender: Pinned<Appender>,
  d: Pinned<CollationData>,
  c: u32,
  ce32: u32,
): [Pinned<CollationData>, u32] | null {
  let isFirst: boolean = true as boolean;
  let ce: u64;
  outer: for (;;) {
    if (!((ce32 & 255) >= SPECIAL_CE32_LOW_BYTE)) {
      ce = ceFromSimpleCe32(ce32);
      break;
    }
    const old = isFirst;
    isFirst = false as boolean;
    if (!old && appenderIsCycle(appender, ce32)) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    const index = ce32 >>> 13;
    const expansion = (): [usize, usize] => [index, index + Math.max((ce32 >>> 8) & 31, 1)];
    const x = ce32 & 15;
    switch (x) {
      case LONG_PRIMARY_TAG: {
        ce = wrapU64(u64((ce32 & 0xffffff00) >>> 0) << 32n) | u64(COMMON_SEC_AND_TER_CE);
        break outer;
      }
      case LONG_SECONDARY_TAG: {
        ce = u64((ce32 & 0xffffff00) >>> 0);
        break outer;
      }
      case LATIN_EXPANSION_TAG: {
        let result: true | ThrownUErrorCode;
        try {
          maybeStackPush_U64408(appender.iter.ces, latinCe0FromCe32(ce32));
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        ce = u64((((ce32 & 65280) << 16) | COMMON_TERTIARY_CE) >>> 0);
        break outer;
      }
      case EXPANSION32_TAG: {
        const pair: [usize, usize] = expansion();
        const from = pair[0];
        const end = pair[1];
        for (let item = from; item < end; item++) {
          const to = Math.trunc(d.ce32s.length / 4);
          let x2: u32;
          if (item < to) {
            const bytes = cut(d.ce32s, item * 4, item * 4 + 4);
            x2 = load32(bytes, 0);
          } else {
            x2 = 0;
          }
          let result: true | ThrownUErrorCode;
          try {
            maybeStackPush_U64408(appender.iter.ces, ceFromCe32(x2));
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
        }
        return null;
      }
      case EXPANSION_TAG: {
        const pair: [usize, usize] = expansion();
        const from = pair[0];
        const end = pair[1];
        for (let item = from; item < end; item++) {
          const to = Math.trunc(d.ces.length / 8);
          let x2: u64;
          if (item < to) {
            const bytes = cut(d.ces, item * 8, item * 8 + 8);
            x2 = load64(bytes, 0);
          } else {
            x2 = 0n;
          }
          let result: true | ThrownUErrorCode;
          try {
            maybeStackPush_U64408(appender.iter.ces, x2);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
        }
        return null;
      }
      case PREFIX_TAG: {
        ce32 = collationIteratorCe32FromPrefix(appender.iter, d, index);
        break;
      }
      case CONTRACTION_TAG: {
        const default_ = collationDataDefaultCe32(d, index);
        const needsMark = (ce32 & CONTRACT_NEXT_CCC) !== 0;
        let holds: boolean = needsMark && appender.iter.skipped === null;
        if (holds) {
          const isChecked = (unit: u16): boolean => {
            const x2 = appender.iter.text.check_;
            switch (x2) {
              case CheckDirection.Forward: {
                return !fcdUtf16TextMayFailFcdAfter(appender.iter.text, unit);
              }
              case CheckDirection.InSegment: {
                return !appender.iter.text.inNormalized && appender.iter.text.pos !== appender.iter.text.limit;
              }
              default: {
                return false;
              }
            }
          };
          const at = appender.iter.text.pos;
          let holds2: boolean;
          if (at < appender.iter.text.raw.length) {
            const unit = appender.iter.text.raw[at];
            let holds3: boolean = unit >= 0x300;
            if (holds3) {
              const at6 = unit >>> 5;
              let holds4: boolean;
              if (at6 < 2048) {
                const at7 = LCCC_INDEX_AT_HAND[at6];
                let x2: u32;
                if (at7 < 73) {
                  const value = LCCC_BITS_AT_HAND[at7];
                  x2 = value;
                } else {
                  x2 = 0;
                }
                holds4 = (x2 & (1 << (unit & 31))) !== 0;
              } else {
                holds4 = false;
              }
              holds3 = holds4;
            }
            holds2 = !holds3 && isChecked(unit);
          } else {
            holds2 = false;
          }
          holds = holds2;
        }
        const mayMatch = !holds;
        const next: u32 | null = mayMatch ? collationIteratorNextSkippedCodePoint(appender.iter) : null;
        if (next === null) {
          ce32 = default_;
          continue;
        }
        let holds2: boolean = needsMark;
        if (holds2) {
          const c2 = next <= 0xffff ? next : ((next >>> 10) + 55232) & 0xffff;
          let holds3: boolean = c2 >= 0x300;
          if (holds3) {
            const at = c2 >>> 5;
            let holds4: boolean;
            if (at < 2048) {
              const at6 = LCCC_INDEX_AT_HAND[at];
              let x2: u32;
              if (at6 < 73) {
                const value = LCCC_BITS_AT_HAND[at6];
                x2 = value;
              } else {
                x2 = 0;
              }
              holds4 = (x2 & (1 << (c2 & 31))) !== 0;
            } else {
              holds4 = false;
            }
            holds3 = holds4;
          }
          holds2 = !holds3;
        }
        if (holds2) {
          collationIteratorBackwardNumSkipped(appender.iter, 1);
          ce32 = default_;
          continue;
        }
        const contraction = appenderCe32FromContraction(
          appender,
          new StringTrieBytesViewU162(d.contexts, index + 2, 0),
          ce32,
          default_,
          next,
        );
        ce32 = contraction.ce32;
        if (contraction.isFirstToSkip) return [d, ce32];
        break;
      }
      case DIGIT_TAG: {
        if (appender.iter.isNumeric) {
          const x2 = collationIteratorAppendNumericCes(appender.iter, appender.data, ce32);
          return null;
        }
        const to = Math.trunc(d.ce32s.length / 4);
        let x2: u32;
        if (index < to) {
          const bytes = cut(d.ce32s, index * 4, index * 4 + 4);
          x2 = load32(bytes, 0);
        } else {
          x2 = 0;
        }
        ce32 = x2 as u32;
        break;
      }
      case U0000_TAG: {
        const to = Math.trunc(d.ce32s.length / 4);
        let x2: u32;
        if (0 < to) {
          const bytes = cut(d.ce32s, 0, 4);
          x2 = load32(bytes, 0);
        } else {
          x2 = 0;
        }
        ce32 = x2 as u32;
        break;
      }
      case HANGUL_TAG: {
        const x2: [usize, usize, usize] | null = jamoIndexes(c);
        if (x2 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
        const l = x2[0];
        const v = x2[1];
        const t = x2[2];
        const to = Math.trunc(d.jamoCe32s.length / 4);
        let x3: u32;
        if (l < to) {
          const bytes = cut(d.jamoCe32s, l * 4, l * 4 + 4);
          x3 = load32(bytes, 0);
        } else {
          x3 = 0;
        }
        const to2 = Math.trunc(d.jamoCe32s.length / 4);
        let x4: u32;
        if (v < to2) {
          const bytes = cut(d.jamoCe32s, v * 4, v * 4 + 4);
          x4 = load32(bytes, 0);
        } else {
          x4 = 0;
        }
        const to3 = Math.trunc(d.jamoCe32s.length / 4);
        let x5: u32;
        if (t < to3) {
          const bytes = cut(d.jamoCe32s, t * 4, t * 4 + 4);
          x5 = load32(bytes, 0);
        } else {
          x5 = 0;
        }
        if ((ce32 & HANGUL_NO_SPECIAL_JAMO) !== 0) {
          let result: true | ThrownUErrorCode;
          try {
            maybeStackPush_U64408(appender.iter.ces, ceFromCe32(x3));
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          if (t === T_INDEX_BASE) {
            ce = ceFromCe32(x4);
            break outer;
          }
          let result2: true | ThrownUErrorCode;
          try {
            maybeStackPush_U64408(appender.iter.ces, ceFromCe32(x4));
            result2 = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result2 = e;
          }
          ce = ceFromCe32(x5);
          break outer;
        }
        if (appender.jamoDepth === MAX_JAMO_DEPTH) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
        for (const jamoCe32 of [x3, x4] as const) {
          const room = pinned(new Appender(appender.iter, appender.data, (appender.jamoDepth + 1) & 255, 1, 0));
          appenderAppendCesFromCe32(room, d, COLLATIONITERATOR_NO_CODE_POINT, jamoCe32);
        }
        if (t === T_INDEX_BASE) return null;
        c = COLLATIONITERATOR_NO_CODE_POINT;
        ce32 = x5 as u32;
        appender.steps = 0;
        break;
      }
      case LEAD_SURROGATE_TAG: {
        const trail: u32 | null = (c & 0xfffffc00) >>> 0 === 55296 ? fcdUtf16TextNextTrailSurrogate(appender.iter.text) : null;
        if (trail === null) {
          ce32 = UNASSIGNED_CE32;
          continue;
        }
        appender.steps = 0;
        c = getSupplementary(c, trail);
        const x3 = ce32 & LEAD_TYPE_MASK;
        ce32 = x3 === LEAD_ALL_UNASSIGNED ? UNASSIGNED_CE32 : x3 === LEAD_ALL_FALLBACK ? FALLBACK_CE32 : uTrie2Get32FromSupp(d.trie, c);
        if (ce32 === FALLBACK_CE32) {
          const x2: Pinned<CollationData> | null = d.base;
          let x4: [Pinned<CollationData>, u32];
          if (x2 !== null) {
            const to = Math.trunc(x2.trie.data32.length / 4);
            const at = uTrie2IndexFromCp(x2.trie, 0, c);
            let x5: u32;
            if (at < to) {
              const bytes = cut(x2.trie.data32, at * 4, at * 4 + 4);
              x5 = load32(bytes, 0);
            } else {
              x5 = 0;
            }
            x4 = [x2, x5];
          } else {
            x4 = [d, FALLBACK_CE32];
          }
          const lhs = x4[0];
          const lhs2 = x4[1];
          d = lhs;
          ce32 = lhs2;
        }
        break;
      }
      case OFFSET_TAG: {
        const to = Math.trunc(d.ces.length / 8);
        const at = ce32 >>> 13;
        let x2: u64;
        if (at < to) {
          const bytes = cut(d.ces, at * 8, at * 8 + 8);
          x2 = load64(bytes, 0);
        } else {
          x2 = 0n;
        }
        ce = wrapU64(u64(threeBytePrimaryForOffsetData(c, x2)) << 32n) | u64(COMMON_SEC_AND_TER_CE);
        break outer;
      }
      case IMPLICIT_TAG: {
        ce = unassignedCeFromCodePoint(c);
        break outer;
      }
      default: {
        throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
      }
    }
  }
  let result: true | ThrownUErrorCode;
  try {
    maybeStackPush_U64408(appender.iter.ces, ce);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return null;
}

/** `ce32` is the default, `c` the first code point to match. */
export function appenderCe32FromContraction(
  appender: Pinned<Appender>,
  suffixes: StringTrieBytesViewU162,
  contractionCe32: u32,
  ce32: u32,
  c: u32,
): Contraction {
  "use noinline";
  let lookAhead: usize = 1 as usize;
  let sinceMatch: usize = 1 as usize;
  let atMatch: StringTrieBytesViewU162 = suffixes;
  for (;;) {
    const lent = new Ref<StringTrieBytesViewU162>(suffixes);
    const result = stringTrieNextForCodePoint(lent, c);
    suffixes = lent.value;
    if (result >= UStringTrieResult.FinalValue) {
      const next = trieUnitsValueAt_BytesViewU162(suffixes.units, suffixes.pos) >>> 0;
      ce32 = next;
      appender.steps = 0;
    }
    const next: u32 | null = (result & 1) !== 0 ? collationIteratorNextSkippedCodePoint(appender.iter) : null;
    if (next !== null) {
      c = next as u32;
    } else {
      if (next === null && result >= UStringTrieResult.FinalValue) return new Contraction(ce32, false);
      break;
    }
    if (result >= UStringTrieResult.FinalValue) {
      atMatch = suffixes;
      sinceMatch = 0;
    }
    sinceMatch++;
    lookAhead++;
  }
  if (
    (contractionCe32 & CONTRACT_TRAILING_CCC) !== 0 &&
    ((contractionCe32 & CONTRACT_SINGLE_CP_NO_MATCH) === 0 || sinceMatch < lookAhead)
  ) {
    if (sinceMatch > 1) {
      collationIteratorBackwardNumSkipped(appender.iter, sinceMatch);
      let result: u32 | null | ThrownUErrorCode;
      try {
        result = collationIteratorNextSkippedCodePoint(appender.iter);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      let result2: u32 | null | undefined;
      try {
        let result3: u32 | null;
        try {
          if (result instanceof ThrownUErrorCode) throw result;
          result3 = result;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
        }
        result2 = result3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = undefined;
      }
      const x: u32 | null = result2 !== undefined ? result2 : null;
      c = x ?? COLLATIONITERATOR_NO_CODE_POINT;
      sinceMatch = 1 as usize;
    }
    if (getFcd16(c) > 255) return appenderCe32FromDiscontiguousContraction(appender, atMatch, ce32, c);
  }
  collationIteratorBackwardNumSkipped(appender.iter, sinceMatch);
  return new Contraction(ce32, false);
}

/** UCA S2.1.1 to S2.1.3. `c` is a mark that has not matched. Out of line because of its large frame. */
export function appenderCe32FromDiscontiguousContraction(
  appender: Pinned<Appender>,
  atMatch: StringTrieBytesViewU162,
  ce32: u32,
  c: u32,
): Contraction {
  "use noinline";
  const next: u32 | null = collationIteratorNextSkippedCodePoint(appender.iter);
  if (!(next !== null && getFcd16(next) > 255)) {
    collationIteratorBackwardNumSkipped(appender.iter, 1 + bitOf(next !== null));
    return new Contraction(ce32, false);
  }
  const x: Pinned<SkippedMarks> | null = appender.iter.skipped;
  const isTop = !(x !== null && x.first !== x.ahead);
  const old = appender.iter.skipped;
  appender.iter.skipped = null as Pinned<SkippedMarks> | null;
  const skipped = old !== null ? old : pinned(skippedMarksDefault());
  skippedMarksStartSearch(skipped, [c, next], fcdUtf16TextPosition(appender.iter.text));
  const firstSkipped = skippedMarksPredecessor(skipped, skippedMarksPredecessor(skipped, skipped.pos));
  const prevCc = getFcd16(c) & 255;
  let next2: u32 | null = next;
  let prevCc2: u16 = prevCc as u16;
  if (skipped.marks.length - skipped.pos >= MIN_MARKS_FOR_LOOKUP) {
    const to = firstMatch(skipped, firstSkipped, atMatch);
    if (to === skipped.marks.length && skipped.isComplete) {
      next2 = null as u32 | null;
    } else if (to >= skipped.pos) {
      const distance = Math.max(to - Math.max(skipped.pos, skipped.ahead), 0);
      skipped.pos = to;
      const at = skippedMarksPredecessor(skipped, skipped.pos);
      let x2: Mark;
      if (at < skipped.marks.length) {
        const value = skipped.marks.room[at];
        x2 = value;
      } else {
        x2 = markDefault();
      }
      prevCc2 = getFcd16(x2.c) & 255;
      textForward_FcdUtf16Text(appender.iter.text, distance);
      next2 = collationIteratorNextMark(appender.iter, skipped);
    }
  }
  for (;;) {
    const c2: u32 | null = next2;
    if (c2 === null) break;
    const fcd16 = getFcd16(c2);
    let suffixes: StringTrieBytesViewU162 = atMatch;
    let result: UStringTrieResult;
    if (prevCc2 < fcd16 >> 8) {
      const lent = new Ref<StringTrieBytesViewU162>(suffixes);
      const result2 = stringTrieNextForCodePoint(lent, c2);
      suffixes = lent.value;
      result = result2;
    } else {
      result = UStringTrieResult.NoMatch;
    }
    if (result >= UStringTrieResult.FinalValue) {
      const next3 = trieUnitsValueAt_BytesViewU162(suffixes.units, suffixes.pos) >>> 0;
      ce32 = next3;
      appender.steps = 0;
      skippedMarksRemoveLastRead(skipped);
      if (!((result & 1) !== 0)) break;
      atMatch = suffixes;
    } else {
      prevCc2 = fcd16 & 255;
    }
    next2 = collationIteratorNextMark(appender.iter, skipped);
  }
  const sinceMatch = Math.max(skipped.pos - skipped.ahead, 0);
  textBackward_FcdUtf16Text(appender.iter.text, sinceMatch);
  const x2: [usize, usize] | null = skipped.buffer;
  let x3: [usize, usize] | null;
  if (x2 !== null) {
    const pair: [usize, usize] = fcdUtf16TextPosition(appender.iter.text)[0];
    x3 = x2[0] === pair[0] && x2[1] === pair[1] ? x2 : null;
  } else {
    x3 = null;
  }
  skipped.buffer = x3;
  skipped.first = firstSkipped;
  skipped.pos = firstSkipped;
  const isFirstToSkip = isTop && skipped.first !== skipped.ahead;
  appender.iter.skipped = skipped;
  return new Contraction(ce32, isFirstToSkip);
}

/** Out of line, as are the two other long arms of the caller: 2% fewer instructions to compare expansions. */
export function collationIteratorCe32FromPrefix(
  collationIterator: Pinned<CollationIteratorFcdUtf16Text>,
  d: Pinned<CollationData>,
  index: usize,
): u32 {
  "use noinline";
  const ce32 = collationDataDefaultCe32(d, index);
  const prefixes = new StringTrieBytesViewU162(d.contexts, index + 2, 0);
  let ce322: u32 = ce32 as u32;
  let prefixes2: StringTrieBytesViewU162 = prefixes as StringTrieBytesViewU162;
  textBackward_FcdUtf16Text(collationIterator.text, 1);
  let lookBehind: usize = 1;
  for (;;) {
    const c: u32 | null = fcdUtf16TextPrevious(collationIterator.text);
    if (c === null) break;
    lookBehind++;
    const lent = new Ref<StringTrieBytesViewU162>(prefixes2);
    const result = stringTrieNextForCodePoint(lent, c);
    prefixes2 = lent.value;
    if (result >= UStringTrieResult.FinalValue) ce322 = trieUnitsValueAt_BytesViewU162(prefixes2.units, prefixes2.pos) >>> 0;
    if (!((result & 1) !== 0)) break;
  }
  textForward_FcdUtf16Text(collationIterator.text, lookBehind);
  return ce322;
}

/** Returns `None` and clears the pending marks after the last mark. */
export function collationIteratorNextPendingMark(collationIterator: Pinned<CollationIteratorFcdUtf16Text>): u32 | null {
  const x: Pinned<SkippedMarks> | null = optionSoftSome_MutSkippedMarks(collationIterator.skipped);
  if (x === null) return null;
  const mark: u32 | null = skippedMarksNext(x);
  if (mark === null) skippedMarksClear(x);
  return mark;
}

/** Reads from the pending marks, then from the text. */
export function collationIteratorNextSkippedCodePoint(collationIterator: Pinned<CollationIteratorFcdUtf16Text>): u32 | null {
  const x: Pinned<SkippedMarks> | null = collationIterator.skipped;
  const c: u32 | null = x !== null ? skippedMarksNext(x) : null;
  if (c !== null) return c;
  const c2: u32 | null = fcdUtf16TextNext(collationIterator.text);
  if (c2 !== null) {
    const x2: Pinned<SkippedMarks> | null = collationIterator.skipped;
    if (x2 !== null && x2.first !== x2.ahead) x2.pos++;
  }
  return c2;
}

export function collationIteratorBackwardNumSkipped(collationIterator: Pinned<CollationIteratorFcdUtf16Text>, n: usize): void {
  "use inline";
  const x: Pinned<SkippedMarks> | null = collationIterator.skipped;
  if (x !== null && x.first !== x.ahead) n = skippedMarksBackward(x, n);
  textBackward_FcdUtf16Text(collationIterator.text, n);
}

/** Returns `None` at the end of the run. */
export function collationIteratorNextMark(
  collationIterator: Pinned<CollationIteratorFcdUtf16Text>,
  skipped: Pinned<SkippedMarks>,
): u32 | null {
  const c: u32 | null = skippedMarksNext(skipped);
  if (c !== null) return c;
  const c2: u32 | null = fcdUtf16TextNext(collationIterator.text);
  skipped.pos += bitOf(c2 !== null);
  const mark: u32 | null = c2 !== null && getFcd16(c2) > 255 ? c2 : null;
  if (mark !== null && skipped.pos > skipped.marks.length) {
    skippedMarksPush(skipped, mark, fcdUtf16TextPosition(collationIterator.text));
  } else if (mark === null) {
    skipped.isComplete = true as boolean;
  }
  return mark;
}

// Made by tools/from-rust/bun.sh.
import { bitOf, int, u64, wrapU64 } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { pinned } from "../rust/vec.ts";
import {
  ALTERNATE_MASK,
  BACKWARD_SECONDARY,
  CASE_AND_TERTIARY_MASK,
  CASE_FIRST,
  CASE_FIRST_AND_UPPER_MASK,
  CASE_LEVEL,
} from "./constants.ts";
import { MERGE_SEPARATOR_PRIMARY, NO_CE, NO_CE_PRIMARY, NO_CE_WEIGHT16, ONLY_TERTIARY_MASK, STRENGTH_SHIFT } from "./constants-2.ts";
import { UCOL_PRIMARY, UCOL_SECONDARY, UCOL_TERTIARY, UPPER_FIRST } from "./constants-3.ts";
import { CeCursor, CollationData, CollationIteratorFcdUtf16Text, CollationSettings } from "./records-2.ts";
import { collationIteratorNextCe_FcdUtf16Text, maybeStackDerefMut_U64408, maybeStackDeref_U64408 } from "./icu-i18n-collationiterator.ts";
import { collationSettingsReorder } from "./icu-i18n-collationsettings.ts";

/** Returns the next weight, skipping the CEs for which `weight` returns `None`. */
export function ceCursorNextWeight_U32AndU32Fn(ceCursor: Pinned<CeCursor>, weight: (a: u64) => [u32, u32] | null): [u32, u32] {
  "use inline";
  for (;;) {
    ceCursor.index++;
    const at = ceCursor.index - 1;
    const weight2: [u32, u32] | null = weight(at < ceCursor.iter.length ? ceCursor.iter[at] : NO_CE);
    if (weight2 !== null) return weight2;
  }
}

/** Returns the next weight, skipping the CEs for which `weight` returns `None`. */
export function ceCursorNextWeight_U32Fn(ceCursor: Pinned<CeCursor>, weight: (a: u64) => u32 | null): u32 {
  "use inline";
  for (;;) {
    ceCursor.index++;
    const at = ceCursor.index - 1;
    const weight2: u32 | null = weight(at < ceCursor.iter.length ? ceCursor.iter[at] : NO_CE);
    if (weight2 !== null) return weight2;
  }
}

/** The next primary weight that is neither 0 nor variable. Variable CEs and the CEs after them keep only their primaries. */
export function nextPrimary_FcdUtf16Text(
  iter: Pinned<CollationIteratorFcdUtf16Text>,
  data: Pinned<CollationData>,
  variableLimit: u32,
): u32 {
  "use inline";
  let isShifted: boolean = false as boolean;
  for (;;) {
    const p = int(collationIteratorNextCe_FcdUtf16Text(iter, data) >> 32n);
    if (p < variableLimit && p > MERGE_SEPARATOR_PRIMARY) {
      isShifted = true as boolean;
    } else if (p !== 0) {
      return p;
    }
    if (isShifted) {
      const ce: u64 = wrapU64(u64(p) << 32n);
      const all: Lasting<u64[]> = maybeStackDerefMut_U64408(iter.ces);
      const at = wrappingSub(iter.cesIndex, 1);
      if (at < all.length) all[at] = ce;
    }
  }
}

/** Compares the levels that the strength includes. */
export function compareUpToQuaternary_FcdUtf16Text(
  left: Pinned<CollationIteratorFcdUtf16Text>,
  right: Pinned<CollationIteratorFcdUtf16Text>,
  data: Pinned<CollationData>,
  settings: Pinned<CollationSettings>,
): int {
  const variableLimit = (settings.options & ALTERNATE_MASK) !== 0 ? (settings.variableTop + 1) >>> 0 : 0;
  for (;;) {
    const leftPrimary = nextPrimary_FcdUtf16Text(left, data, variableLimit);
    const rightPrimary = nextPrimary_FcdUtf16Text(right, data, variableLimit);
    if (leftPrimary !== rightPrimary)
      return collationSettingsReorder(settings, leftPrimary) < collationSettingsReorder(settings, rightPrimary) ? -1 : 1;
    if (leftPrimary === NO_CE_PRIMARY) {
      const all: Lasting<u64[]> = maybeStackDeref_U64408(left.ces);
      const all2: Lasting<u64[]> = maybeStackDeref_U64408(right.ces);
      const left2: Lasting<u64[]> = all;
      const right2: Lasting<u64[]> = all2;
      return collationcompareCompareAfterPrimary(left2, right2, settings);
    }
  }
}

export function collationcompareCompareAfterPrimary(left: Lasting<u64[]>, right: Lasting<u64[]>, settings: Pinned<CollationSettings>): int {
  let options: i32 = settings.options;
  if (options >> STRENGTH_SHIFT >= UCOL_SECONDARY) {
    const order = (options & BACKWARD_SECONDARY) === 0 ? compareSecondaries(left, right) : compareSecondariesBackward(left, right);
    if (order !== 0) return order;
  }
  if ((options & CASE_LEVEL) !== 0) {
    const order = compareCases(left, right, options >> STRENGTH_SHIFT);
    if (order !== 0) {
      if ((options & UPPER_FIRST) === 0) return order;
      return 0 - order;
    }
    options &= ~CASE_FIRST_AND_UPPER_MASK;
  }
  if (options >> STRENGTH_SHIFT <= UCOL_SECONDARY) return 0;
  const order = compareTertiaries(left, right, options);
  if (order !== 0 || options >> STRENGTH_SHIFT <= UCOL_TERTIARY) return order;
  return compareQuaternaries(left, right, settings);
}

export function compareSecondaries(left: Lasting<u64[]>, right: Lasting<u64[]>): int {
  const left2 = pinned(new CeCursor(left, 0));
  const right2 = pinned(new CeCursor(right, 0));
  const notIgnorable = (ce: u64): u32 | null => {
    const secondary = int(ce & 0xffffffffn) >>> 16;
    return secondary !== 0 ? int(ce & 0xffffffffn) >>> 16 : null;
  };
  for (;;) {
    const leftSecondary = ceCursorNextWeight_U32Fn(left2, notIgnorable);
    const rightSecondary = ceCursorNextWeight_U32Fn(right2, notIgnorable);
    if (leftSecondary !== rightSecondary || leftSecondary === NO_CE_WEIGHT16)
      return leftSecondary < rightSecondary ? -1 : bitOf(leftSecondary > rightSecondary);
  }
}

/** Compares backwards within the segments between merge separators (U+FFFE). */
export function compareSecondariesBackward(left: Lasting<u64[]>, right: Lasting<u64[]>): int {
  let leftStart: usize = 0 as usize;
  let rightStart: usize = 0 as usize;
  for (;;) {
    const leftLimit = segmentLimit(left, leftStart);
    const rightLimit = segmentLimit(right, rightStart);
    let leftIndex: usize = leftLimit as usize;
    let rightIndex: usize = rightLimit as usize;
    for (;;) {
      const lent = new Ref<usize>(leftIndex);
      const result = previousSecondary(left, leftStart, lent);
      leftIndex = lent.value;
      const lent2 = new Ref<usize>(rightIndex);
      const result2 = previousSecondary(right, rightStart, lent2);
      rightIndex = lent2.value;
      if (result !== result2) return result < result2 ? -1 : bitOf(result > result2);
      if (result === 0) break;
    }
    if (int((rightLimit < right.length ? right[rightLimit] : NO_CE) >> 32n) === NO_CE_PRIMARY) return 0;
    leftStart = leftLimit + 1;
    rightStart = rightLimit + 1;
  }
}

/** Returns the index of the merge separator or `NO_CE` that ends the segment. */
export function segmentLimit(iter: Lasting<u64[]>, start: usize): usize {
  let limit: usize = start;
  for (;;) {
    const at = limit;
    let holds: boolean = int((at < iter.length ? iter[at] : NO_CE) >> 32n) === 0;
    if (!holds) {
      const at6 = limit;
      holds = int((at6 < iter.length ? iter[at6] : NO_CE) >> 32n) > MERGE_SEPARATOR_PRIMARY;
    }
    if (!holds) break;
    limit++;
  }
  return limit;
}

/** Returns the last non-zero secondary weight in `start..index`, or 0. */
export function previousSecondary(iter: Lasting<u64[]>, start: usize, index: Ref<usize>): u32 {
  while (index.value > start) {
    index.value--;
    const at = index.value;
    if (int((at < iter.length ? iter[at] : NO_CE) & 0xffffffffn) >>> 16 !== 0) {
      const at6 = index.value;
      return int((at6 < iter.length ? iter[at6] : NO_CE) & 0xffffffffn) >>> 16;
    }
  }
  return 0;
}

/** Compares the case bits, lower case first. */
export function compareCases(left: Lasting<u64[]>, right: Lasting<u64[]>, strength: i32): int {
  const left2 = pinned(new CeCursor(left, 0));
  const right2 = pinned(new CeCursor(right, 0));
  const hasCase = (ce: u64): u32 | null => {
    const counts = strength === UCOL_PRIMARY ? int(ce >> 32n) !== 0 && int(ce & 0xffffffffn) !== 0 : int(ce & 0xffffffffn) > 0xffff;
    return counts ? int(ce & 0xffffffffn) : null;
  };
  for (;;) {
    const leftLower32 = ceCursorNextWeight_U32Fn(left2, hasCase);
    const rightLower32 = ceCursorNextWeight_U32Fn(right2, hasCase);
    const leftCase = leftLower32 & 0xc000;
    const rightCase = rightLower32 & 0xc000;
    if (leftCase !== rightCase || leftLower32 >>> 16 === NO_CE_WEIGHT16) return leftCase < rightCase ? -1 : bitOf(leftCase > rightCase);
  }
}

export function compareTertiaries(left: Lasting<u64[]>, right: Lasting<u64[]>, options: i32): int {
  const left2 = pinned(new CeCursor(left, 0));
  const right2 = pinned(new CeCursor(right, 0));
  const tertiaryMask = (options & CASE_FIRST) !== 0 ? CASE_AND_TERTIARY_MASK : ONLY_TERTIARY_MASK;
  const notIgnorable = (ce: u64): [u32, u32] | null =>
    (int(ce & 0xffffffffn) & tertiaryMask) !== 0 ? [int(ce & 0xffffffffn), int(ce & 0xffffffffn) & tertiaryMask] : null;
  const upperCaseFirst = (lower32: u32, tertiary: u32): u32 => {
    if (tertiary <= NO_CE_WEIGHT16) return tertiary;
    if (lower32 > 0xffff) return (tertiary ^ 0xc000) >>> 0;
    return (tertiary + 0x4000) >>> 0;
  };
  for (;;) {
    const x: [u32, u32] = ceCursorNextWeight_U32AndU32Fn(left2, notIgnorable);
    const leftLower32 = x[0];
    const leftTertiary = x[1];
    const x2: [u32, u32] = ceCursorNextWeight_U32AndU32Fn(right2, notIgnorable);
    const rightLower32 = x2[0];
    const rightTertiary = x2[1];
    if (leftTertiary !== rightTertiary) {
      if ((options & UPPER_FIRST) !== 0) {
        const left3 = upperCaseFirst(leftLower32, leftTertiary);
        const right3 = upperCaseFirst(rightLower32, rightTertiary);
        return left3 < right3 ? -1 : 1;
      }
      return leftTertiary < rightTertiary ? -1 : bitOf(leftTertiary > rightTertiary);
    }
    if (leftTertiary === NO_CE_WEIGHT16) return 0;
  }
}

export function compareQuaternaries(left: Lasting<u64[]>, right: Lasting<u64[]>, settings: Pinned<CollationSettings>): int {
  "use cold";
  const left2 = pinned(new CeCursor(left, 0));
  const right2 = pinned(new CeCursor(right, 0));
  const notIgnorable = (ce: u64): u32 | null => {
    const tertiary = int(ce & 0xffffffffn) & 0xffff;
    const quaternary = tertiary <= NO_CE_WEIGHT16 ? int(ce >> 32n) : (tertiary | 0xffffff3f) >>> 0;
    return quaternary !== 0 ? quaternary : null;
  };
  for (;;) {
    const leftQuaternary = ceCursorNextWeight_U32Fn(left2, notIgnorable);
    const rightQuaternary = ceCursorNextWeight_U32Fn(right2, notIgnorable);
    if (leftQuaternary !== rightQuaternary)
      return collationSettingsReorder(settings, leftQuaternary) < collationSettingsReorder(settings, rightQuaternary) ? -1 : 1;
    if (leftQuaternary === NO_CE_PRIMARY) return 0;
  }
}

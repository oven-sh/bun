// Made by tools/from-rust/bun.sh.
import { bitOf, i64, int, load32, subarray, u64 } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { allFrom, positionFrom } from "../rust/lists.ts";
import { Vec, filled, isSameSlice, pinned } from "../rust/vec.ts";
import { COLLATIONSETTINGS_NUMERIC, DIGIT_TAG, MAX_VARIABLE_MASK, MAX_VARIABLE_SHIFT } from "./constants.ts";
import { SPECIAL_CE32_LOW_BYTE, STRENGTH_SHIFT, U16_LATIN_MAX } from "./constants-2.ts";
import {
  UCOL_DEFAULT,
  UCOL_EQUAL,
  UCOL_IDENTICAL,
  UCOL_REORDER_CODE_CURRENCY,
  UCOL_REORDER_CODE_FIRST,
  U_ILLEGAL_ARGUMENT_ERROR,
} from "./constants-3.ts";
import { CollationData, CollationIteratorFcdUtf16Text, CollationSettings, CollationiteratorSlotsU64408Kind } from "./records-2.ts";
import { FcdUtf16Text } from "./records-3.ts";
import { MaybeStackU64408 } from "./records-6.ts";
import { NfdIterator } from "./records-7.ts";
import { RuleBasedCollator } from "./records-9.ts";
import { ThrownBailOut, ThrownUErrorCode } from "./records-11.ts";
import { NFC } from "./tables-6.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { collationDataIsUnsafeBackward, collationDataLastPrimaryForGroup, collationDataLookUp } from "./icu-i18n-collationdata.ts";
import { normalizer2ImplGetDecomposition } from "./icu-common-normalizer2impl-2.ts";
import {
  collationSettingsAttribute,
  collationSettingsSetAttribute,
  collationSettingsSetMaxVariable,
  collationSettingsSetReordering,
  collationSettingsTryClone,
} from "./icu-i18n-collationsettings.ts";
import { fcdUtf16TextNext, newFcdUtf16Text } from "./icu-i18n-utf16collationiterator.ts";
import { compareUpToQuaternary_FcdUtf16Text } from "./icu-i18n-collationcompare.ts";
import { collationfastlatinCompare_U16, compareFirst_U16, updateOptions } from "./icu-i18n-collationfastlatin.ts";

/** Copies the settings on write, applies `change` and updates the fast Latin options. */
export function ruleBasedCollatorChangeSettings_Fn(
  ruleBasedCollator: Pinned<RuleBasedCollator>,
  change: (a: Pinned<CollationSettings>, b: Pinned<CollationData>) => void,
): void {
  ruleBasedCollator.settings = pinned(collationSettingsTryClone(ruleBasedCollator.settings));
  const settings = ruleBasedCollator.settings;
  const data = ruleBasedCollator.tailoring.data;
  change(settings, data);
  updateOptions(data, settings);
}

export function ruleBasedCollatorSetAttribute(ruleBasedCollator: Pinned<RuleBasedCollator>, attr: i32, value: i32): void {
  "use inline";
  if (value === UCOL_DEFAULT) value = collationSettingsAttribute(ruleBasedCollator.tailoring.settings, attr);
  if (value === collationSettingsAttribute(ruleBasedCollator.settings, attr)) return;
  ruleBasedCollatorChangeSettings_Fn(ruleBasedCollator, (settings: Pinned<CollationSettings>, given: Pinned<CollationData>): void => {
    collationSettingsSetAttribute(settings, attr, value);
  });
}

/** `group` is a special reorder code. */
export function ruleBasedCollatorSetMaxVariable(ruleBasedCollator: Pinned<RuleBasedCollator>, group: i32): void {
  if (group > UCOL_REORDER_CODE_CURRENCY) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  if (group === ((UCOL_REORDER_CODE_FIRST + ((ruleBasedCollator.settings.options & MAX_VARIABLE_MASK) >> MAX_VARIABLE_SHIFT)) | 0)) return;
  ruleBasedCollatorChangeSettings_Fn(ruleBasedCollator, (settings: Pinned<CollationSettings>, data: Pinned<CollationData>): void => {
    collationSettingsSetMaxVariable(settings, (group - UCOL_REORDER_CODE_FIRST) | 0);
    settings.variableTop = collationDataLastPrimaryForGroup(data, group);
  });
}

/** Requires the reordering of the tailoring, whose table stays if `codes` are its own. */
export function ruleBasedCollatorSetReorderCodes(ruleBasedCollator: Pinned<RuleBasedCollator>, codes: Lasting<i32[]>): void {
  const to = Math.trunc(ruleBasedCollator.tailoring.reorderCodes.length / 4);
  if (to === codes.length && allFrom(0, to, i => (load32(ruleBasedCollator.tailoring.reorderCodes, i * 4) | 0) === codes[i])) return;
  ruleBasedCollatorChangeSettings_Fn(ruleBasedCollator, (settings: Pinned<CollationSettings>, data: Pinned<CollationData>): void => {
    collationSettingsSetReordering(settings, data, codes);
  });
}

/** The start of the digits before `limit`, or 0 if the first may end a contraction. `previous` steps back from an index. */
export function ruleBasedCollatorStartOfNumber_Fn(
  ruleBasedCollator: Pinned<RuleBasedCollator>,
  limit: usize,
  previous: (a: Ref<usize>) => u32,
): usize {
  let start: usize = limit;
  let index: usize = limit;
  while (index > 0) {
    const lent = new Ref<usize>(index);
    const result = previous(lent);
    index = lent.value;
    const ce32 = collationDataLookUp(ruleBasedCollator.tailoring.data, result)[1];
    if (!((ce32 & 255) >= SPECIAL_CE32_LOW_BYTE && (ce32 & 15) === DIGIT_TAG)) break;
    start = collationDataIsUnsafeBackward(ruleBasedCollator.tailoring.data, result, false) ? 0 : index;
  }
  return start;
}

export function ruleBasedCollatorCompare_U16(
  ruleBasedCollator: Pinned<RuleBasedCollator>,
  left: Lasting<u16[]>,
  right: Lasting<u16[]>,
): i32 {
  if (isSameSlice(left, right)) return UCOL_EQUAL;
  const equalPrefixLength2 = equalPrefixLength_U16(left, right);
  if (
    (equalPrefixLength2 < left.length ? left[equalPrefixLength2] : null) ===
    (equalPrefixLength2 < right.length ? right[equalPrefixLength2] : null)
  )
    return UCOL_EQUAL;
  const start = u16BackUp(ruleBasedCollator, left, right, equalPrefixLength2);
  const data = ruleBasedCollator.tailoring.data;
  const settings = ruleBasedCollator.settings;
  const order: int | null = compareFirst_U16(settings, left, right, start);
  if (order !== null) return order;
  const isLatin = (s: Lasting<u16[]>): boolean => !(start < s.length) || s[start] <= U16_LATIN_MAX;
  if (settings.fastLatinOptions >= 0 && isLatin(left) && isLatin(right)) {
    let result: int | ThrownBailOut;
    try {
      let x: Lasting<u16[]>;
      if (start <= left.length) {
        const value: Lasting<u16[]> = subarray(left, start);
        x = value;
      } else {
        x = [];
      }
      let x2: Lasting<u16[]>;
      if (start <= right.length) {
        const value: Lasting<u16[]> = subarray(right, start);
        x2 = value;
      } else {
        x2 = [];
      }
      result = collationfastlatinCompare_U16(data, settings, x, x2);
    } catch (e) {
      if (!(e instanceof ThrownBailOut)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownBailOut)) {
      const order2 = result as int;
      return order2;
    }
  }
  return ruleBasedCollatorCompareCesOutOfLine_U16(ruleBasedCollator, left, right, start);
}

export function ruleBasedCollatorCompareCesOutOfLine_U16(
  ruleBasedCollator: Pinned<RuleBasedCollator>,
  left: Lasting<u16[]>,
  right: Lasting<u16[]>,
  start: usize,
): i32 {
  "use noinline";
  return ruleBasedCollatorCompareCes_U16(ruleBasedCollator, left, right, start);
}

export function ruleBasedCollatorCompareCes_U16(
  ruleBasedCollator: Pinned<RuleBasedCollator>,
  left: Lasting<u16[]>,
  right: Lasting<u16[]>,
  start: usize,
): i32 {
  "use inline";
  const data = ruleBasedCollator.tailoring.data;
  const settings = ruleBasedCollator.settings;
  const ces = pinned(new MaybeStackU64408(0, { kind: CollationiteratorSlotsU64408Kind.Few, value: filled<u64>(8, 0n) }, new Vec<u64>()));
  const room = pinned(
    new CollationIteratorFcdUtf16Text(
      ces.moved(),
      0,
      null,
      (settings.options & COLLATIONSETTINGS_NUMERIC) !== 0,
      newFcdUtf16Text(left, start),
    ),
  );
  const ces2 = pinned(new MaybeStackU64408(0, { kind: CollationiteratorSlotsU64408Kind.Few, value: filled<u64>(8, 0n) }, new Vec<u64>()));
  const room2 = pinned(
    new CollationIteratorFcdUtf16Text(
      ces2.moved(),
      0,
      null,
      (settings.options & COLLATIONSETTINGS_NUMERIC) !== 0,
      newFcdUtf16Text(right, start),
    ),
  );
  let order: int = compareUpToQuaternary_FcdUtf16Text(room, room2, data, settings);
  if (order === 0 && settings.options >> STRENGTH_SHIFT >= UCOL_IDENTICAL) {
    let x: Lasting<u16[]>;
    if (start <= left.length) {
      const value: Lasting<u16[]> = subarray(left, start);
      x = value;
    } else {
      x = [];
    }
    let x2: Lasting<u16[]>;
    if (start <= right.length) {
      const value: Lasting<u16[]> = subarray(right, start);
      x2 = value;
    } else {
      x2 = [];
    }
    order = compareIdentical_U16(x, x2);
  }
  return order;
}

export function compareIdentical_U16(left: Lasting<u16[]>, right: Lasting<u16[]>): int {
  "use cold";
  const room = pinned(newFcdUtf16Text(left, 0));
  const room2 = pinned(newFcdUtf16Text(right, 0));
  return compareNfd(room, room2);
}

export function equalPrefixLength_U16(left: Lasting<u16[]>, right: Lasting<u16[]>): usize {
  "use inline";
  const commonLength = Math.min(left.length, right.length);
  const count = Math.min(left.length, right.length);
  return positionFrom(0, count, i => !(left[i] === right[i])) ?? commonLength;
}

export function u16BackUp(collator: Pinned<RuleBasedCollator>, left: Lasting<u16[]>, right: Lasting<u16[]>, index: usize): usize {
  "use inline";
  const isUnsafeAt = (s: Lasting<u16[]>, index2: usize): boolean =>
    index2 < s.length &&
    collationDataIsUnsafeBackward(collator.tailoring.data, s[index2], (collator.settings.options & COLLATIONSETTINGS_NUMERIC) !== 0);
  if (index > 0 && (isUnsafeAt(left, index) || isUnsafeAt(right, index))) {
    index--;
    while (index > 0 && isUnsafeAt(left, index)) {
      index--;
    }
  }
  const mayBeDigit = (s: Lasting<u16[]>): boolean => {
    const at = index;
    return at < s.length && s[at] >= 1632;
  };
  if ((collator.settings.options & COLLATIONSETTINGS_NUMERIC) !== 0 && (mayBeDigit(left) || mayBeDigit(right))) {
    index = ruleBasedCollatorStartOfNumber_Fn(collator, index, (index2: Ref<usize>): u32 => {
      index2.value = Math.max(index2.value - 1, 0);
      const at = index2.value;
      let c: u32 = at < left.length ? left[at] : 0;
      if ((c & 0xfffffc00) >>> 0 === 56320) {
        const at6 = wrappingSub(index2.value, 1);
        if (at6 < left.length) {
          const c2 = left[at6];
          if ((c2 & 0xfffffc00) >>> 0 === 55296) {
            index2.value--;
            c = getSupplementary(c2, c);
          }
        }
      }
      return c;
    });
  }
  return index;
}

export function nfdIteratorNextCodePoint(nfdIterator: Pinned<NfdIterator>): u32 | null {
  if (!(nfdIterator.unread[0] >= nfdIterator.unread[1])) {
    const at = nfdIterator.unread[0];
    let c: u32 = at < 31 ? nfdIterator.decomposition[at] : 0;
    nfdIterator.unread = [nfdIterator.unread[0] + 1, nfdIterator.unread[1]];
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = nfdIterator.unread[0];
      if (at6 < 31) {
        const c2 = nfdIterator.decomposition[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          nfdIterator.unread = [nfdIterator.unread[0] + 1, nfdIterator.unread[1]];
          c = getSupplementary(c, c2);
        }
      }
    }
    return c;
  }
  return fcdUtf16TextNext(nfdIterator.text);
}

/** Returns the weight of `c`, which was read last. The end of the text sorts lowest, then U+FFFE. */
export function nfdIteratorDecomposed(nfdIterator: Pinned<NfdIterator>, c: u32 | null): i64 {
  if (c === null) return -2n;
  if (c === 65534) return -1n;
  const length: usize | null = normalizer2ImplGetDecomposition(NFC, c, nfdIterator.decomposition);
  if (length === null) return i64(c);
  nfdIterator.unread = [0, length];
  const at = nfdIterator.unread[0];
  let c2: u32 = at < 31 ? nfdIterator.decomposition[at] : 0;
  nfdIterator.unread = [nfdIterator.unread[0] + 1, nfdIterator.unread[1]];
  if ((c2 & 0xfffffc00) >>> 0 === 55296) {
    const at6 = nfdIterator.unread[0];
    if (at6 < 31) {
      const c22 = nfdIterator.decomposition[at6];
      if ((c22 & 0xfffffc00) >>> 0 === 56320) {
        nfdIterator.unread = [nfdIterator.unread[0] + 1, nfdIterator.unread[1]];
        c2 = getSupplementary(c2, c22);
      }
    }
  }
  return i64(c2);
}

/** The identical level. ICU4C: rulebasedcollator.cpp, compareNFDIter */
export function compareNfd(left: Pinned<FcdUtf16Text>, right: Pinned<FcdUtf16Text>): int {
  const left2 = pinned(new NfdIterator(left, new Array<u16>(31).fill(0), [0, 0]));
  const right2 = pinned(new NfdIterator(right, new Array<u16>(31).fill(0), [0, 0]));
  for (;;) {
    const leftCp: u32 | null = nfdIteratorNextCodePoint(left2);
    const rightCp: u32 | null = nfdIteratorNextCodePoint(right2);
    if (leftCp === rightCp) {
      if (leftCp === null) return 0;
      continue;
    }
    const x = nfdIteratorDecomposed(left2, leftCp);
    const x2 = nfdIteratorDecomposed(right2, rightCp);
    const order = x < x2 ? -1 : bitOf(x > x2);
    if (order !== 0) return order;
  }
}

// Made by tools/from-rust/bun.sh.
import { bitOf, int } from "dough";
import { unreachable } from "../rust/core.ts";
import {
  BACKWARD_SECONDARY,
  CASE_FIRST,
  CASE_LEVEL,
  COLLATIONFASTLATIN_CASE_MASK,
  COMMON,
  COMMON_TER,
  LONG_PRIMARY_MASK,
  LOWER_CASE,
} from "./constants.ts";
import {
  MIN_LONG,
  MIN_SEC_HIGH,
  MIN_SHORT,
  SECONDARY_MASK,
  SEC_OFFSET,
  SHORT_PRIMARY_MASK,
  STRENGTH_SHIFT,
  TERTIARY_MASK,
  TER_OFFSET,
} from "./constants-2.ts";
import { UCOL_IDENTICAL, UCOL_PRIMARY, UCOL_SECONDARY, UCOL_TERTIARY, UPPER_FIRST } from "./constants-3.ts";
import { CollationData, CollationSettings } from "./records-2.ts";
import { ThrownBailOut, ThrownUErrorCode } from "./records-11.ts";
import { compareIdentical_U16 } from "./icu-i18n-rulebasedcollator.ts";
import { newTables, tablesLevelDifference_U16Fn } from "./icu-i18n-collationfastlatin.ts";

/** Perf: out of line, so that the caller of `compare` is inlined. Only the `RARE` copy has the levels that few collators use. */
export function collationfastlatinCompareAfterPrimary_U16True(
  data: Pinned<CollationData>,
  settings: Pinned<CollationSettings>,
  left: Lasting<u16[]>,
  right: Lasting<u16[]>,
): int {
  "use noinline";
  const tables = newTables(data, settings);
  const variableTop = tables.variableTop;
  const options = tables.options;
  const compareCases2 = (strengthIsPrimary: boolean): int => {
    const x: [u32, u32] | null = tablesLevelDifference_U16Fn(tables, [left, right], (pair: u32): u32 =>
      caseWeights(variableTop, strengthIsPrimary, pair),
    );
    if (x === null) return 0;
    if (x !== null) {
      const left2 = x[0];
      const right2 = x[1];
      if ((options & UPPER_FIRST) === 0) return left2 < right2 ? -1 : bitOf(left2 > right2);
    }
    if (x === null) unreachable();
    const left2 = x[0];
    const right2 = x[1];
    return right2 < left2 ? -1 : bitOf(right2 > left2);
  };
  const hasCaseLevel = (options & CASE_LEVEL) !== 0;
  if (options >> STRENGTH_SHIFT === UCOL_PRIMARY) return hasCaseLevel ? compareCases2(true) : 0;
  const x: [u32, u32] | null = tablesLevelDifference_U16Fn(tables, [left, right], (pair: u32): u32 => secondaryWeights(variableTop, pair));
  if (x !== null) {
    const left2 = x[0];
    const right2 = x[1];
    if ((options & BACKWARD_SECONDARY) === 0) return left2 < right2 ? -1 : bitOf(left2 > right2);
    throw new ThrownBailOut(true);
  }
  let caseFirst: i32 = options;
  if (hasCaseLevel) {
    const order = compareCases2(false);
    if (order !== 0) return order;
    caseFirst = 0;
  }
  if (options >> STRENGTH_SHIFT === UCOL_SECONDARY) return 0;
  const withCaseBits = (caseFirst & CASE_FIRST) !== 0;
  const difference: [u32, u32] | null = tablesLevelDifference_U16Fn(tables, [left, right], (pair: u32): u32 =>
    tertiaryWeights(variableTop, withCaseBits, pair),
  );
  let order: int;
  if (difference === null) {
    order = 0;
  } else {
    done2: {
      if (difference !== null) {
        const left2 = difference[0];
        const right2 = difference[1];
        if ((caseFirst & UPPER_FIRST) === 0) {
          order = left2 < right2 ? -1 : bitOf(left2 > right2);
          break done2;
        }
      }
      if (difference === null) unreachable();
      const left2 = difference[0];
      const right2 = difference[1];
      const x2 = (left2 ^ COLLATIONFASTLATIN_CASE_MASK) >>> 0;
      const x3 = (right2 ^ COLLATIONFASTLATIN_CASE_MASK) >>> 0;
      order = x2 < x3 ? -1 : bitOf(x2 > x3);
    }
  }
  if (order !== 0 || options >> STRENGTH_SHIFT === UCOL_TERTIARY) return order;
  const x2: [u32, u32] | null = tablesLevelDifference_U16Fn(tables, [left, right], (pair: u32): u32 =>
    quaternaryWeights(variableTop, pair),
  );
  if (x2 !== null) {
    const left2 = x2[0];
    const right2 = x2[1];
    return left2 < right2 ? -1 : bitOf(left2 > right2);
  }
  if (x2 === null && options >> STRENGTH_SHIFT < UCOL_IDENTICAL) return 0;
  let result: int;
  try {
    result = compareIdentical_U16(left, right);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownBailOut(true);
  }
  return result;
}

export function primaryWeights(variableTop: u32, pair: u32): u32 {
  "use inline";
  const ce = pair & 0xffff;
  if (ce >= MIN_SHORT) return (pair & ((SHORT_PRIMARY_MASK << 16) | SHORT_PRIMARY_MASK)) >>> 0;
  if (ce > variableTop) return (pair & ((LONG_PRIMARY_MASK << 16) | LONG_PRIMARY_MASK)) >>> 0;
  if (ce >= MIN_LONG) return 0;
  return pair;
}

/** Returns `weight` in the upper half if the short mini CE `ce` implies a secondary CE, else 0. */
export function impliedSecondary(ce: u32, weight: u32): u32 {
  "use inline";
  if ((ce & SECONDARY_MASK) >= MIN_SEC_HIGH) return (weight << 16) >>> 0;
  return 0;
}

export function secondaryWeights(variableTop: u32, pair: u32): u32 {
  "use inline";
  const ce = pair & 0xffff;
  if (ce >= MIN_SHORT) {
    const secondary = ce & SECONDARY_MASK;
    if (pair > 0xffff) return (pair & ((SECONDARY_MASK << 16) | SECONDARY_MASK)) + (((SEC_OFFSET << 16) | SEC_OFFSET) >>> 0);
    if (secondary < MIN_SEC_HIGH) return secondary + SEC_OFFSET;
    return ((secondary + SEC_OFFSET) << 16) | COMMON;
  }
  if (ce > variableTop) {
    if (pair > 0xffff) return ((COMMON << 16) | COMMON) >>> 0;
    return COMMON;
  }
  if (pair >= MIN_LONG) return 0;
  return pair;
}

/** Ignores the case of primary ignorables if the strength is primary. */
export function caseWeights(variableTop: u32, strengthIsPrimary: boolean, pair: u32): u32 {
  "use inline";
  const ce = pair & 0xffff;
  if (ce >= MIN_SHORT) {
    if (strengthIsPrimary && (pair & (SHORT_PRIMARY_MASK << 16)) === 0) return pair & COLLATIONFASTLATIN_CASE_MASK;
    if (pair > 0xffff) return pair & ((COLLATIONFASTLATIN_CASE_MASK << 16) | COLLATIONFASTLATIN_CASE_MASK);
    return ((pair & COLLATIONFASTLATIN_CASE_MASK) | impliedSecondary(ce, LOWER_CASE)) >>> 0;
  }
  if (ce > variableTop) {
    if (pair > 0xffff) return ((LOWER_CASE << 16) | LOWER_CASE) >>> 0;
    return LOWER_CASE;
  }
  if (pair >= MIN_LONG) return 0;
  return pair;
}

export function tertiaryWeights(variableTop: u32, withCaseBits: boolean, pair: u32): u32 {
  "use inline";
  const ce = pair & 0xffff;
  let caseMask: u32;
  let lowerCase: u32;
  if (withCaseBits) {
    caseMask = COLLATIONFASTLATIN_CASE_MASK;
    lowerCase = LOWER_CASE;
  } else {
    caseMask = 0;
    lowerCase = 0;
  }
  if (ce >= MIN_SHORT) {
    const bits = (caseMask | TERTIARY_MASK) >>> 0;
    const bits2 = (pair & ((bits << 16) | bits)) >>> 0;
    if (pair > 0xffff) return (bits2 + (((TER_OFFSET << 16) | TER_OFFSET) >>> 0)) >>> 0;
    if ((ce & SECONDARY_MASK) < MIN_SEC_HIGH) return (bits2 + TER_OFFSET) >>> 0;
    return ((bits2 + TER_OFFSET) | ((lowerCase | (COMMON_TER + TER_OFFSET)) << 16)) >>> 0;
  }
  if (ce > variableTop) {
    const added = (TER_OFFSET | lowerCase) >>> 0;
    return ((pair & ((TERTIARY_MASK << 16) | TERTIARY_MASK)) | (pair > 0xffff ? ((added << 16) | added) >>> 0 : added)) >>> 0;
  }
  if (pair >= MIN_LONG) return 0;
  return pair;
}

/** Returns the primary weight of a variable CE, else the highest primary weight. */
export function quaternaryWeights(variableTop: u32, pair: u32): u32 {
  if (pair > 0xffff) {
    if ((pair & 0xffff) > variableTop) return ((SHORT_PRIMARY_MASK << 16) | SHORT_PRIMARY_MASK) >>> 0;
    return (pair & ((LONG_PRIMARY_MASK << 16) | LONG_PRIMARY_MASK)) >>> 0;
  }
  if (pair >= MIN_SHORT) return (SHORT_PRIMARY_MASK | impliedSecondary(pair, SHORT_PRIMARY_MASK)) >>> 0;
  if (pair > variableTop) return SHORT_PRIMARY_MASK;
  if (pair >= MIN_LONG) return pair & LONG_PRIMARY_MASK;
  return pair;
}

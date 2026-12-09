// Made by tools/from-rust/bun.sh.
import { bitOf, int, load16, subarray } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { isSameList } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { boxed } from "../rust/pointers.ts";
import {
  ALTERNATE_MASK,
  BACKWARD_SECONDARY,
  BAIL_OUT,
  CASE_FIRST,
  CASE_LEVEL,
  COLLATIONFASTLATIN_CASE_MASK,
  COLLATIONSETTINGS_NUMERIC,
  CONTRACTION,
  CONTR_CHAR_MASK,
  CONTR_LENGTH_SHIFT,
  EOS,
  EXPANSION,
  HAS_RARE_LEVELS,
  INDEX_MASK,
  LATIN_LIMIT,
  LONG_PRIMARY_MASK,
  MAX_NUM_SPECIAL_REORDER_CODES,
  MAX_VARIABLE_MASK,
  MAX_VARIABLE_SHIFT,
} from "./constants.ts";
import {
  MIN_LONG,
  MIN_SHORT,
  NUM_FAST_CHARS,
  PUNCT_START,
  SHORT_PRIMARY_MASK,
  STRENGTH_SHIFT,
  TERTIARY_MASK,
  U16_MAX_INDEX,
} from "./constants-2.ts";
import {
  UCOL_PRIMARY,
  UCOL_REORDER_CODE_DIGIT,
  UCOL_REORDER_CODE_FIRST,
  UCOL_SECONDARY,
  UCOL_TERTIARY,
  UPPER_FIRST,
  USCRIPT_LATIN,
} from "./constants-3.ts";
import { CollationData, CollationSettings } from "./records-2.ts";
import { FastCharKind } from "./records-3.ts";
import type { FastChar } from "./records-3.ts";
import { Tables } from "./records-10.ts";
import { ThrownBailOut } from "./records-11.ts";
import { FFFE, FFFF } from "./tables-6.ts";
import { filled384U16 } from "./members.ts";
import { bytesViewSlice_U162RangeFromUsize } from "./icu-common-bytes.ts";
import { collationDataScriptIndex } from "./icu-i18n-collationdata.ts";
import { collationSettingsReorder } from "./icu-i18n-collationsettings.ts";
import {
  caseWeights,
  collationfastlatinCompareAfterPrimary_U16True,
  primaryWeights,
  secondaryWeights,
  tertiaryWeights,
} from "./icu-i18n-collationfastlatin-2.ts";

/** Returns whether reordering keeps the order of the groups up to Latin. */
export function keepsOrderUpToLatin(data: Pinned<CollationData>, settings: Pinned<CollationSettings>): boolean {
  const startOf = (group: i32): u32 => {
    const to = Math.trunc(data.scriptStarts.length / 2);
    const at = collationDataScriptIndex(data, group);
    let x: u16;
    if (at < to) {
      const bytes = cut(data.scriptStarts, at * 2, at * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    const x2: u16 = x;
    return collationSettingsReorder(settings, (x2 << 16) >>> 0);
  };
  let minStart: u32 = 0;
  const end = UCOL_REORDER_CODE_FIRST + MAX_NUM_SPECIAL_REORDER_CODES;
  for (let group = UCOL_REORDER_CODE_FIRST; group < end; group++) {
    const start = startOf(group);
    if (group === UCOL_REORDER_CODE_DIGIT) {
      if (start <= minStart) return false;
      minStart = (start | 1) >>> 0;
    } else if (start !== 0) {
      if (start < minStart) return false;
      minStart = start;
    }
  }
  return startOf(USCRIPT_LATIN) >= minStart;
}

/** The mini variable top in the upper half and the options in the lower. A negative value disables the fast path. */
export function optionsFor(data: Pinned<CollationData>, settings: Pinned<CollationSettings>): i32 {
  const table: Bytes = data.fastLatinTable;
  if (Math.trunc(table.length / 2) === 0) return -1;
  let variableTop: u32 = MIN_LONG - 1;
  if ((settings.options & ALTERNATE_MASK) !== 0) {
    const index = 1 + usizeOfInt((settings.options & MAX_VARIABLE_MASK) >> MAX_VARIABLE_SHIFT);
    const to = Math.trunc(table.length / 2);
    let x: u16;
    if (0 < to) {
      const bytes = cut(table, 0, 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    let holds: boolean = index >= (x & 255);
    if (!holds) {
      const to2 = Math.trunc(table.length / 2);
      let x2: u16;
      if (index < to2) {
        const bytes = cut(table, index * 2, index * 2 + 2);
        x2 = load16(bytes, 0);
      } else {
        x2 = 0;
      }
      holds = x2 < MIN_LONG;
    }
    if (holds) return -1;
    const to2 = Math.trunc(table.length / 2);
    let x2: u16;
    if (index < to2) {
      const bytes = cut(table, index * 2, index * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    variableTop = (x2 | TERTIARY_MASK) >>> 0;
  }
  if (settings.reorderTable !== null && !keepsOrderUpToLatin(data, settings)) return -1;
  const hasRareLevels =
    settings.options >> STRENGTH_SHIFT > UCOL_TERTIARY ||
    (settings.options >> STRENGTH_SHIFT > UCOL_PRIMARY && (settings.options & CASE_LEVEL) !== 0);
  return (variableTop << 16) | 0 | settings.options | (bitOf(hasRareLevels) * HAS_RARE_LEVELS);
}

export function writePrimaries(data: Pinned<CollationData>, options: i32, primaries: Lasting<u16[]>): void {
  const table: Bytes = data.fastLatinTable;
  const variableTop = options >>> 16;
  const to = Math.trunc(table.length / 2);
  let x: u16;
  if (0 < to) {
    const bytes = cut(table, 0, 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const rows: Bytes = bytesViewSlice_U162RangeFromUsize(table, [x & 255, x & 255]);
  const to2 = Math.trunc(rows.length / 2);
  const count = Math.min(384, to2);
  for (let i = 0; i < count; i++) {
    const ce = load16(rows, i * 2);
    primaries[i] = ce >= MIN_SHORT ? ce & SHORT_PRIMARY_MASK : ce > variableTop ? ce & LONG_PRIMARY_MASK : 0;
  }
  if ((options & COLLATIONSETTINGS_NUMERIC) !== 0) {
    let x2: Lasting<u16[]>;
    if (48 <= 58 && 58 <= 384) {
      const value: Lasting<u16[]> = subarray(primaries, 48, 58);
      x2 = value;
    } else {
      x2 = [];
    }
    x2.fill(0);
    return;
  }
}

export function collationfastlatinSetOptions(data: Pinned<CollationData>, settings: Pinned<CollationSettings>): void {
  "use inline";
  settings.fastLatinOptions = optionsFor(data, settings);
  if (settings.fastLatinOptions >= 0) {
    writePrimaries(data, settings.fastLatinOptions, settings.fastLatinPrimaries);
    return;
  }
}

/** `set_options` for settings whose fast Latin fields were current for `data` before the change. */
export function updateOptions(data: Pinned<CollationData>, settings: Pinned<CollationSettings>): void {
  "use inline";
  const options = optionsFor(data, settings);
  const old = settings.fastLatinOptions;
  settings.fastLatinOptions = options;
  const changed = options ^ old;
  if (options >= 0 && (changed & (-0x10000 | COLLATIONSETTINGS_NUMERIC)) !== 0) writePrimaries(data, options, settings.fastLatinPrimaries);
}

/** Returns whether `set_options` would change nothing. */
export function optionsAreCurrent(data: Pinned<CollationData>, settings: Pinned<CollationSettings>): boolean {
  const options = optionsFor(data, settings);
  let holds: boolean = options === settings.fastLatinOptions;
  if (holds) {
    let holds2: boolean = options < 0;
    if (!holds2) {
      const primaries: Lasting<u16[]> = filled384U16(0);
      writePrimaries(data, options, primaries);
      holds2 = isSameList<u16>(primaries, settings.fastLatinPrimaries, (x, y) => x === y);
    }
    holds = holds2;
  }
  return holds;
}

export function u16NextFastChar(text: Ref<Lasting<u16[]>>): FastChar | null {
  "use inline";
  const left: Lasting<u16[]> = text.value;
  if (left.length > 0) text.value = subarray(left, 1);
  if (!(left.length > 0)) return null;
  const c = left[0];
  return c <= 383
    ? { kind: FastCharKind.Index, value: c }
    : c >= 0x2000 && c < 0x2040
      ? { kind: FastCharKind.Index, value: ((c - PUNCT_START) >>> 0) + LATIN_LIMIT }
      : c === 65534
        ? FFFE
        : c === 0xffff
          ? FFFF
          : { kind: FastCharKind.Other, value: BAIL_OUT };
}

export function newTables(data: Pinned<CollationData>, settings: Pinned<CollationSettings>): Tables {
  "use inline";
  const table: Bytes = data.fastLatinTable;
  const to = Math.trunc(table.length / 2);
  let x: u16;
  if (0 < to) {
    const bytes = cut(table, 0, 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return new Tables(
    bytesViewSlice_U162RangeFromUsize(table, [x & 255, x & 255]),
    settings.fastLatinPrimaries,
    settings.fastLatinOptions >>> 16,
    settings.fastLatinOptions & 0xffff,
  );
}

/** Returns one or two mini CEs for `c`, the first in the lower half. A contraction consumes a character of `rest`. */
export function tablesPair_U16(tables: Tables, c: FastChar, rest: Ref<Lasting<u16[]>>): u32 {
  "use inline";
  let ce: u32;
  if (c.kind === FastCharKind.Index) {
    const index = c.value;
    const to = Math.trunc(tables.table.length / 2);
    let x: u16;
    if (index < to) {
      const bytes = cut(tables.table, index * 2, index * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    ce = x;
  } else {
    const ce2 = c.value;
    ce = ce2;
  }
  if (!(ce >= CONTRACTION && ce < MIN_LONG)) return ce;
  let pair: u32;
  const x: [u32, Lasting<u16[]>] = expansionOrContraction_U16(tables.table, ce, rest.value);
  const lhs = x[0];
  const lhs2: Lasting<u16[]> = x[1];
  pair = lhs;
  rest.value = lhs2;
  return pair;
}

/** Returns the next one or two non-ignorable primary weights, or `EOS`. */
export function tablesNextPrimaries_U16(tables: Tables, text: Ref<Lasting<u16[]>>): u32 {
  "use inline";
  for (;;) {
    const c: FastChar | null = u16NextFastChar(text);
    if (c === null) break;
    const x = c as FastChar;
    if (x.kind === FastCharKind.Index) {
      const index = x.value;
      if (index < 384) {
        const primary = tables.primaries[index];
        if (primary !== 0) return primary;
        if (index >= 48 && index <= 57 && (tables.options & COLLATIONSETTINGS_NUMERIC) !== 0) throw new ThrownBailOut(true);
      }
    }
    const pair = tablesPair_U16(tables, c, text);
    if (pair === BAIL_OUT) throw new ThrownBailOut(true);
    const primaries = primaryWeights(tables.variableTop, pair);
    if (primaries !== 0) return primaries;
  }
  return EOS;
}

/** Returns the first weights that differ on a level after the primary level. */
export function tablesLevelDifference_U16Fn(
  tables: Tables,
  given: [Lasting<u16[]>, Lasting<u16[]>],
  weightsOf2: (a: u32) => u32,
): [u32, u32] | null {
  "use inline";
  const left: Lasting<u16[]> = given[0];
  const right: Lasting<u16[]> = given[1];
  const next = (text: Ref<Lasting<u16[]>>): u32 => {
    for (;;) {
      const c: FastChar | null = u16NextFastChar(text);
      if (c === null) break;
      const weights = weightsOf2(tablesPair_U16(tables, c, text));
      if (weights !== 0) return weights;
    }
    return EOS;
  };
  const hasPrimary = (index: usize): boolean => {
    const to = Math.trunc(tables.table.length / 2);
    let x: u16;
    if (index < to) {
      const bytes = cut(tables.table, index * 2, index * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    const x2: u16 = x;
    return x2 >= MIN_LONG;
  };
  const difference: [u32, u32] | null = firstDifference_U16NeverFnFn(
    [boxed<Lasting<u16[]>>(left), boxed<Lasting<u16[]>>(right)],
    hasPrimary,
    next,
  );
  return difference;
}

/** Returns the mini CEs, and `rest` without the character that a contraction consumes. */
export function expansionOrContraction_U16(table: Bytes, ce: u32, rest: Lasting<u16[]>): [u32, Lasting<u16[]>] {
  let entry: usize = NUM_FAST_CHARS + (ce & INDEX_MASK);
  if (ce >= EXPANSION) {
    const to = Math.trunc(table.length / 2);
    const at = entry + 1;
    let x: u16;
    if (at < to) {
      const bytes = cut(table, at * 2, at * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    const x3 = (x << 16) >>> 0;
    const to2 = Math.trunc(table.length / 2);
    const at6 = entry;
    let x2: u16;
    if (at6 < to2) {
      const bytes = cut(table, at6 * 2, at6 * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    return [(x3 | x2) >>> 0, rest];
  }
  let afterNext: Lasting<u16[]> = rest;
  const lent = new Ref<Lasting<u16[]>>(afterNext);
  const result = u16NextFastChar(lent);
  afterNext = lent.value;
  if (result !== null && result.kind === FastCharKind.Index) {
    const next = result.value;
    let i: usize = entry;
    for (;;) {
      const to = Math.trunc(table.length / 2);
      const at = i;
      let x: u16;
      if (at < to) {
        const bytes = cut(table, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const length = x >>> CONTR_LENGTH_SHIFT;
      i += length;
      const to2 = Math.trunc(table.length / 2);
      const at6 = i;
      let x2: u16;
      if (at6 < to2) {
        const bytes = cut(table, at6 * 2, at6 * 2 + 2);
        x2 = load16(bytes, 0);
      } else {
        x2 = 0;
      }
      const x3 = x2 & CONTR_CHAR_MASK;
      if (x3 === next) {
        entry = i;
        rest = afterNext;
      }
      if (x3 >= next || length === 0) break;
    }
  } else if (result !== null && result.kind === FastCharKind.Other && result.value === BAIL_OUT) {
    return [BAIL_OUT, rest];
  }
  const to = Math.trunc(table.length / 2);
  const at = entry;
  let x: u16;
  if (at < to) {
    const bytes = cut(table, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const x2 = x >>> CONTR_LENGTH_SHIFT;
  let pair: u32;
  if (x2 === 1) {
    pair = BAIL_OUT;
  } else if (x2 === 2) {
    const to2 = Math.trunc(table.length / 2);
    const at6 = entry + 1;
    let x3: u16;
    if (at6 < to2) {
      const bytes = cut(table, at6 * 2, at6 * 2 + 2);
      x3 = load16(bytes, 0);
    } else {
      x3 = 0;
    }
    pair = x3;
  } else {
    const to2 = Math.trunc(table.length / 2);
    const at6 = entry + 2;
    let x3: u16;
    if (at6 < to2) {
      const bytes = cut(table, at6 * 2, at6 * 2 + 2);
      x3 = load16(bytes, 0);
    } else {
      x3 = 0;
    }
    const x5 = (x3 << 16) >>> 0;
    const to3 = Math.trunc(table.length / 2);
    const at7 = entry + 1;
    let x4: u16;
    if (at7 < to3) {
      const bytes = cut(table, at7 * 2, at7 * 2 + 2);
      x4 = load16(bytes, 0);
    } else {
      x4 = 0;
    }
    pair = (x5 | x4) >>> 0;
  }
  return [pair, rest];
}

/** `next` yields `EOS` or up to two weights, the first in the lower half. Characters that `has_primary` have no context. */
export function firstDifference_U16BailOutFnFn(
  given: [Gc<Ref<Lasting<u16[]>>>, Gc<Ref<Lasting<u16[]>>>],
  hasPrimary: (a: usize) => boolean,
  next: (a: Ref<Lasting<u16[]>>) => u32,
): [u32, u32] | null {
  "use inline";
  const left = given[0];
  const right = given[1];
  let leftPair: u32 = 0 as u32;
  let rightPair: u32 = 0 as u32;
  for (;;) {
    if (leftPair === 0) leftPair = next(left);
    if (rightPair === 0) rightPair = next(right);
    if (leftPair === rightPair) {
      if (leftPair === EOS) return null;
      leftPair = 0 as u32;
      rightPair = 0 as u32;
      for (;;) {
        const x: Lasting<u16[]> = left.value;
        const x2: Lasting<u16[]> = right.value;
        if (!(x.length >= 1 && x2.length >= 1)) break;
        const unit = x[0];
        const other = x2[0];
        if (!(unit <= U16_MAX_INDEX)) break;
        if (!hasPrimary(unit)) break;
        if (unit !== other) break;
        const left2: Lasting<u16[]> = left.value;
        if (left2.length > 0) left.value = subarray(left2, 1);
        const left3: Lasting<u16[]> = right.value;
        if (left3.length > 0) right.value = subarray(left3, 1);
      }
      continue;
    }
    const leftWeight = leftPair & 0xffff;
    const rightWeight = rightPair & 0xffff;
    if (leftWeight !== rightWeight) return [leftWeight, rightWeight];
    leftPair = leftPair >>> 16;
    rightPair = rightPair >>> 16;
  }
}

/** `next` yields `EOS` or up to two weights, the first in the lower half. Characters that `has_primary` have no context. */
export function firstDifference_U16NeverFnFn(
  given: [Gc<Ref<Lasting<u16[]>>>, Gc<Ref<Lasting<u16[]>>>],
  hasPrimary: (a: usize) => boolean,
  next: (a: Ref<Lasting<u16[]>>) => u32,
): [u32, u32] | null {
  "use inline";
  const left = given[0];
  const right = given[1];
  let leftPair: u32 = 0 as u32;
  let rightPair: u32 = 0 as u32;
  for (;;) {
    if (leftPair === 0) leftPair = next(left);
    if (rightPair === 0) rightPair = next(right);
    if (leftPair === rightPair) {
      if (leftPair === EOS) return null;
      leftPair = 0 as u32;
      rightPair = 0 as u32;
      for (;;) {
        const x: Lasting<u16[]> = left.value;
        const x2: Lasting<u16[]> = right.value;
        if (!(x.length >= 1 && x2.length >= 1)) break;
        const unit = x[0];
        const other = x2[0];
        if (!(unit <= U16_MAX_INDEX)) break;
        if (!hasPrimary(unit)) break;
        if (unit !== other) break;
        const left2: Lasting<u16[]> = left.value;
        if (left2.length > 0) left.value = subarray(left2, 1);
        const left3: Lasting<u16[]> = right.value;
        if (left3.length > 0) right.value = subarray(left3, 1);
      }
      continue;
    }
    const leftWeight = leftPair & 0xffff;
    const rightWeight = rightPair & 0xffff;
    if (leftWeight !== rightWeight) return [leftWeight, rightWeight];
    leftPair = leftPair >>> 16;
    rightPair = rightPair >>> 16;
  }
}

/** Returns the order if the characters at index `from` have different weights in `fast_latin_primaries`. */
export function compareFirst_U16(
  settings: Pinned<CollationSettings>,
  left: Lasting<u16[]>,
  right: Lasting<u16[]>,
  from: usize,
): int | null {
  "use inline";
  if (settings.fastLatinOptions < 0) return null;
  const primary = (text: Lasting<u16[]>): u16 | null => {
    let x: Lasting<u16[]>;
    if (from <= text.length) {
      const value: Lasting<u16[]> = subarray(text, from);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    const lent = new Ref<Lasting<u16[]>>(x2);
    const x3: FastChar | null = u16NextFastChar(lent);
    if (x3 === null) return null;
    if (x3.kind === FastCharKind.Index) {
      const index = x3.value;
      return index < 384 && settings.fastLatinPrimaries[index] !== 0 ? settings.fastLatinPrimaries[index] : null;
    }
    return null;
  };
  const x: u16 | null = primary(left);
  if (x === null) return null;
  const x2: u16 | null = primary(right);
  if (x2 === null) return null;
  return (x < x2 ? -1 : bitOf(x > x2)) !== 0 ? (x < x2 ? -1 : bitOf(x > x2)) : null;
}

/** Fetches the mini CEs again for each level. Requires `settings.fast_latin_options >= 0`. */
export function collationfastlatinCompare_U16(
  data: Pinned<CollationData>,
  settings: Pinned<CollationSettings>,
  left: Lasting<u16[]>,
  right: Lasting<u16[]>,
): int {
  const self = newTables(data, settings);
  const x: [u32, u32] | null = firstDifference_U16BailOutFnFn(
    [boxed<Lasting<u16[]>>(left), boxed<Lasting<u16[]>>(right)],
    (index: usize): boolean => {
      let x: u16;
      if (index < 384) {
        const value = self.primaries[index];
        x = value;
      } else {
        x = 0;
      }
      const x2: u16 = x;
      return x2 !== 0;
    },
    (text: Ref<Lasting<u16[]>>): u32 => tablesNextPrimaries_U16(self, text),
  );
  if (x !== null) {
    const left2 = x[0];
    const right2 = x[1];
    return left2 < right2 ? -1 : bitOf(left2 > right2);
  }
  return collationfastlatinCompareAfterPrimary_U16False(data, settings, left, right);
}

/** Perf: out of line, so that the caller of `compare` is inlined. Only the `RARE` copy has the levels that few collators use. */
export function collationfastlatinCompareAfterPrimary_U16False(
  data: Pinned<CollationData>,
  settings: Pinned<CollationSettings>,
  left: Lasting<u16[]>,
  right: Lasting<u16[]>,
): int {
  "use noinline";
  if ((settings.fastLatinOptions & HAS_RARE_LEVELS) !== 0)
    return collationfastlatinCompareAfterPrimary_U16True(data, settings, left, right);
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
  return order;
}

// Made by tools/from-rust/bun.sh.
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { Vec, filled, pinned, vecCopied } from "../rust/vec.ts";
import {
  ALTERNATE_MASK,
  BACKWARD_SECONDARY,
  CASE_FIRST,
  CASE_FIRST_AND_UPPER_MASK,
  CASE_LEVEL,
  CHECK_FCD,
  COLLATIONSETTINGS_NUMERIC,
  MAX_VARIABLE_MASK,
  MAX_VARIABLE_SHIFT,
} from "./constants.ts";
import { NO_CE_PRIMARY, SHIFTED, STRENGTH_MASK, STRENGTH_SHIFT } from "./constants-2.ts";
import {
  UCOL_ALTERNATE_HANDLING,
  UCOL_CASE_FIRST,
  UCOL_CASE_LEVEL,
  UCOL_FRENCH_COLLATION,
  UCOL_IDENTICAL,
  UCOL_LOWER_FIRST,
  UCOL_NON_IGNORABLE,
  UCOL_NORMALIZATION_MODE,
  UCOL_NUMERIC_COLLATION,
  UCOL_OFF,
  UCOL_ON,
  UCOL_SHIFTED,
  UCOL_STRENGTH,
  UCOL_UPPER_FIRST,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_UNSUPPORTED_ERROR,
} from "./constants-3.ts";
import { CollationData, CollationSettings } from "./records-2.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { collationDataMakeReorderRanges } from "./icu-i18n-collationdata.ts";

export function collationSettingsTryClone(collationSettings: Pinned<CollationSettings>): CollationSettings {
  "use inline";
  return new CollationSettings(
    collationSettings.options,
    collationSettings.variableTop,
    collationSettings.reorderTable === null ? null : kept(collationSettings.reorderTable),
    collationSettings.minHighNoReorder,
    vecCopied<u32>(collationSettings.reorderRanges.all()),
    collationSettings.reorderCodeCount,
    collationSettings.fastLatinOptions,
    collationSettings.fastLatinPrimaries.slice(),
  );
}

/** The caller sets the options, the variable top and the fast Latin fields. */
export function newCollationSettings(): CollationSettings {
  "use inline";
  return new CollationSettings(0, 0, null, 0, new Vec<u32>(), 0, -1, filled<u16>(384, 0));
}

export function collationSettingsSetReordering(
  collationSettings: Pinned<CollationSettings>,
  data: Pinned<CollationData>,
  codes: Lasting<i32[]>,
): void {
  const ranges = pinned(collationDataMakeReorderRanges(data, codes));
  if (ranges.length === 0) {
    collationSettings.reorderTable = null as Bytes | null;
    collationSettings.reorderCodeCount = 0;
    return;
  }
  const table: Bytes = zeros(256);
  let b: usize = 0;
  const all: Lasting<u32[]> = ranges.all();
  for (const pair of all) {
    const limit1 = pair >>> 24;
    while (b < limit1) {
      const value = ((b & 255) + (pair & 255)) & 255;
      const at = b;
      if (at < 256) table[at] = value;
      b++;
    }
    if ((pair & 0xff0000) !== 0) {
      if (limit1 < 256) table[limit1] = 0;
      b = limit1 + 1;
    }
  }
  const from = b;
  for (let b2 = from; b2 < 0x100; b2++) {
    const value = b2 & 255;
    if (b2 < 256) table[b2] = value;
  }
  collationSettingsSetReorderArrays(collationSettings, codes.length, ranges, table);
}

export function collationSettingsSetReorderArrays(
  collationSettings: Pinned<CollationSettings>,
  codeCount: usize,
  ranges: Pinned<Vec<u32>>,
  table: Bytes,
): void {
  const all: Lasting<u32[]> = ranges.all();
  let count = 0;
  for (const item of all) {
    if (!!((item & 0xff0000) !== 0)) break;
    count++;
  }
  const list = pinned(ranges.drain(0, count));
  const all2: Lasting<u32[]> = list.all();
  collationSettings.minHighNoReorder = ranges.length > 0 ? (ranges.room[ranges.length - 1] & 0xffff0000) >>> 0 : 0;
  collationSettings.reorderTable = kept(table);
  collationSettings.reorderRanges.become(ranges);
  collationSettings.reorderCodeCount = codeCount;
}

/** Returns the reordered primary weight, or `p` if there is no reordering. */
export function collationSettingsReorder(collationSettings: Pinned<CollationSettings>, p: u32): u32 {
  "use inline";
  const table = collationSettings.reorderTable;
  if (table === null) return p;
  const at = p >>> 24;
  let x: u8;
  if (at < 256) {
    const value = table[at];
    x = value;
  } else {
    x = 0;
  }
  if (x !== 0 || p <= NO_CE_PRIMARY) return ((x << 24) | (p & 0xffffff)) >>> 0;
  return collationSettingsReorderEx(collationSettings, p);
}

export function collationSettingsReorderEx(collationSettings: Pinned<CollationSettings>, p: u32): u32 {
  if (p >= collationSettings.minHighNoReorder) return p;
  const q = (p | 0xffff) >>> 0;
  const all: Lasting<u32[]> = collationSettings.reorderRanges.all();
  let found: u32 | null = null;
  for (const item of all) {
    if (q < item) {
      found = item;
      break;
    }
  }
  const result: u32 | null = found;
  return (p + (((result !== null ? result : 0) << 24) >>> 0)) >>> 0;
}

export function collationSettingsAttribute(collationSettings: Pinned<CollationSettings>, attr: i32): i32 {
  const options = collationSettings.options;
  let x: i32;
  matched: {
    switch (attr) {
      case UCOL_STRENGTH: {
        x = options >> STRENGTH_SHIFT;
        break matched;
      }
      case UCOL_ALTERNATE_HANDLING: {
        if ((options & ALTERNATE_MASK) === 0) {
          x = UCOL_NON_IGNORABLE;
          break matched;
        }
        x = UCOL_SHIFTED;
        break matched;
      }
      case UCOL_CASE_FIRST: {
        const x2 = options & CASE_FIRST_AND_UPPER_MASK;
        if (x2 === 0) {
          x = UCOL_OFF;
        } else if (x2 === CASE_FIRST) {
          x = UCOL_LOWER_FIRST;
        } else {
          x = UCOL_UPPER_FIRST;
        }
        break matched;
      }
    }
    if ((options & flagOf(attr)) === 0) {
      x = UCOL_OFF;
      break matched;
    }
    x = UCOL_ON;
  }
  return x;
}

export function collationSettingsSetAttribute(collationSettings: Pinned<CollationSettings>, attr: i32, value: i32): void {
  let mask: i32;
  let bits: i32;
  matched: {
    switch (value) {
      case 0:
      case 1:
      case 2:
      case 3:
      case UCOL_IDENTICAL: {
        if (attr === UCOL_STRENGTH) {
          mask = STRENGTH_MASK;
          bits = value << STRENGTH_SHIFT;
          break matched;
        }
        break;
      }
      case UCOL_NON_IGNORABLE: {
        if (attr === UCOL_ALTERNATE_HANDLING) {
          mask = ALTERNATE_MASK;
          bits = 0;
          break matched;
        }
        break;
      }
      case UCOL_SHIFTED: {
        if (attr === UCOL_ALTERNATE_HANDLING) {
          mask = ALTERNATE_MASK;
          bits = SHIFTED;
          break matched;
        }
        break;
      }
      case UCOL_OFF: {
        if (attr === UCOL_CASE_FIRST) {
          mask = CASE_FIRST_AND_UPPER_MASK;
          bits = 0;
          break matched;
        }
        break;
      }
      case UCOL_LOWER_FIRST: {
        if (attr === UCOL_CASE_FIRST) {
          mask = CASE_FIRST_AND_UPPER_MASK;
          bits = CASE_FIRST;
          break matched;
        }
        break;
      }
      case UCOL_UPPER_FIRST: {
        if (attr === UCOL_CASE_FIRST) {
          mask = CASE_FIRST_AND_UPPER_MASK;
          bits = -1;
          break matched;
        }
        break;
      }
    }
    if (attr === UCOL_STRENGTH || attr === UCOL_ALTERNATE_HANDLING || attr === UCOL_CASE_FIRST)
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    switch (value) {
      case UCOL_OFF: {
        mask = flagOf(attr);
        bits = 0;
        break matched;
      }
      case UCOL_ON: {
        mask = flagOf(attr);
        bits = -1;
        break matched;
      }
    }
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  collationSettings.options = (collationSettings.options & ~mask) | (bits & mask);
}

/** Requires `value` in `0..8`. */
export function collationSettingsSetMaxVariable(collationSettings: Pinned<CollationSettings>, value: i32): void {
  "use inline";
  collationSettings.options = (collationSettings.options & ~MAX_VARIABLE_MASK) | (value << MAX_VARIABLE_SHIFT);
}

/** Returns the options bit of an on/off attribute. */
export function flagOf(attr: i32): i32 {
  "use inline";
  switch (attr) {
    case UCOL_FRENCH_COLLATION: {
      return BACKWARD_SECONDARY;
    }
    case UCOL_CASE_LEVEL: {
      return CASE_LEVEL;
    }
    case UCOL_NORMALIZATION_MODE: {
      return CHECK_FCD;
    }
    case UCOL_NUMERIC_COLLATION: {
      return COLLATIONSETTINGS_NUMERIC;
    }
    default: {
      throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
    }
  }
}

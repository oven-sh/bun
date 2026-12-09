// Made by tools/from-rust/bun.sh.
import { i64, load16, wrapU64 } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { lastPositionFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar, listed } from "../rust/buf.ts";
import { Vec, madeTimes, pinned, roomy } from "../rust/vec.ts";
import { usizeOf } from "../rust/integers.ts";
import { COMPACT_FIELD } from "./constants.ts";
import { NEGATIVE_FLAG, NUMBER_COMPACT_ZERO } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_INTERNAL_PROGRAM_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { CompactData, CompactHandler } from "./records-2.ts";
import { DecimalQuantity } from "./records-3.ts";
import { ImmutablePatternModifier } from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberCompactEntryKind, Opened } from "./records-7.ts";
import type { MiddleModifier, NumberCompactEntry } from "./records-7.ts";
import { ParsedPatternInfo, PatternModifier, PluralForm, PluralRules, PowerOfTen, ResourceValue } from "./records-8.ts";
import { RoundingImpl } from "./records-9.ts";
import type { Rounding } from "./records-9.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_2F_CURRENCYFORMAT, BYTES_2F_DECIMALFORMAT, BYTES_2F_PATTERNSSHORT } from "./literals.ts";
import { BYTES_LATN, BYTES_NUMBERELEMENTS_2F } from "./literals-2.ts";
import { FOR_LOCALE_TABLE } from "./tables-2.ts";
import { CompactDataAsMultiplierProducer, CompactDataAsResourceSink } from "./behind.ts";
import { equalsNumberCompactEntry } from "./members.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { roundingImplApply, roundingImplChooseMultiplierAndApply } from "./icu-i18n-number-rounding.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { decimalQuantitySignum, decimalQuantityTruncatedInteger, decimalQuantityTryClone } from "./icu-i18n-number-decimalquantity.ts";
import { pluralFormFromKeyword } from "./icu-i18n-standardplural.ts";
import { bodyDefault, parsedPatternInfoParseWithBody } from "./icu-i18n-number-patternstring.ts";
import {
  immutablePatternModifierModifierForQuantity,
  patternModifierCreateImmutable,
  patternModifierCreateOneShot,
} from "./icu-i18n-number-patternmodifier.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { pluralRulesSelectRule } from "./icu-i18n-plurrule-2.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";

export function numberCompactEntryDefault(): NumberCompactEntry {
  "use inline";
  return { kind: NumberCompactEntryKind.Missing };
}

export function powerOfTenDefault(): PowerOfTen {
  "use inline";
  return new PowerOfTen(
    [
      numberCompactEntryDefault(),
      numberCompactEntryDefault(),
      numberCompactEntryDefault(),
      numberCompactEntryDefault(),
      numberCompactEntryDefault(),
      numberCompactEntryDefault(),
      numberCompactEntryDefault(),
      numberCompactEntryDefault(),
    ],
    0,
  );
}

export function compactDataForLocale(locale: LocidStorage, nsName: Bytes, isLong: boolean, isCurrency: boolean): CompactData {
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  const patterns = pinned(roomy<Bytes>(32));
  const data = pinned(
    new CompactData(
      madeTimes<Pinned<PowerOfTen>>(20, (): Pinned<PowerOfTen> => pinned(powerOfTenDefault())).slice(),
      patterns.moved(),
      0,
      true,
    ),
  );
  const styles: Lasting<Bytes[]> = isLong ? FOR_LOCALE_TABLE : [BYTES_2F_PATTERNSSHORT];
  const format: Bytes = isCurrency ? BYTES_2F_CURRENCYFORMAT : BYTES_2F_DECIMALFORMAT;
  const nsNames: Lasting<Bytes[]> = isText(nsName, "latn") ? [BYTES_LATN] : [nsName, BYTES_LATN];
  for (const style of styles) {
    for (const nsName2 of nsNames) {
      const key = pinned(tryConcat_U8([BYTES_NUMBERELEMENTS_2F, nsName2, style, format]));
      let result: true | ThrownUErrorCode;
      try {
        uresGetAllItemsWithFallback(bundle, key.bytes(), new CompactDataAsResourceSink(data));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      if (!data.isEmpty) return data.moved();
    }
  }
  throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
}

export function compactDataPowerOfTen(compactData: Pinned<CompactData>, magnitude: i32): Pinned<PowerOfTen> | null {
  "use inline";
  if (!(magnitude >= 0)) return null;
  const at = Math.min(magnitude, compactData.largestMagnitude);
  return at < 20 ? compactData.byMagnitude[at] : null;
}

/** Returns an index into `patterns`. `magnitude` is the magnitude before the multiplier was applied. */
export function compactDataGetPattern(
  compactData: Pinned<CompactData>,
  magnitude: i32,
  rules: Pinned<PluralRules>,
  quantity: Pinned<DecimalQuantity>,
): usize | null {
  const x: Pinned<PowerOfTen> | null = compactDataPowerOfTen(compactData, magnitude);
  if (x === null) return null;
  const byPlural: Lasting<NumberCompactEntry[]> = x.byPlural;
  let x2: NumberCompactEntry;
  if (PluralForm.Eq0 < 8) {
    const value = byPlural[PluralForm.Eq0];
    x2 = value;
  } else {
    x2 = numberCompactEntryDefault();
  }
  let x3: NumberCompactEntry;
  if (PluralForm.Eq1 < 8) {
    const value = byPlural[PluralForm.Eq1];
    x3 = value;
  } else {
    x3 = numberCompactEntryDefault();
  }
  let found: NumberCompactEntry = { kind: NumberCompactEntryKind.Missing } as NumberCompactEntry;
  const x4: NumberCompactEntry = { kind: NumberCompactEntryKind.Missing } as NumberCompactEntry;
  if (!(equalsNumberCompactEntry(x2, x4) && equalsNumberCompactEntry(x3, x4)) && quantity.scale >= 0) {
    const integer: i64 = decimalQuantityTruncatedInteger(quantity);
    const x5 = (quantity.flags & NEGATIVE_FLAG) !== 0 ? -integer : integer;
    const value: usize | null = x5 >= 0n ? usizeOf(wrapU64(x5)) : null;
    let x6: NumberCompactEntry | null;
    if (value !== null) {
      const all: Lasting<NumberCompactEntry[]> = [x2, x3];
      x6 = value < 2 ? all[value] : null;
    } else {
      x6 = null;
    }
    found = x6 !== null ? x6 : found;
  }
  if ((found as NumberCompactEntry).kind === NumberCompactEntryKind.Missing) {
    const at = pluralRulesSelectRule(rules, quantity).form;
    let x5: NumberCompactEntry;
    if (at < 8) {
      const value = byPlural[at];
      x5 = value;
    } else {
      x5 = numberCompactEntryDefault();
    }
    found = x5 as NumberCompactEntry;
  }
  if ((found as NumberCompactEntry).kind === NumberCompactEntryKind.Missing) {
    let x5: NumberCompactEntry;
    if (PluralForm.Other < 8) {
      const value = byPlural[PluralForm.Other];
      x5 = value;
    } else {
      x5 = numberCompactEntryDefault();
    }
    found = x5 as NumberCompactEntry;
  }
  const x5 = found as NumberCompactEntry;
  if (x5.kind === NumberCompactEntryKind.Pattern) {
    const index = x5.value;
    return index;
  }
  return null;
}

export function compactDataPut(compactData: Pinned<CompactData>, value: ResourceValue): void {
  const self = resourceValueGetTable(value);
  const origin = self.origin;
  const keys = self.keys;
  const items = self.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value2 = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value3: usize | null = indexOfChar(key, 0);
    const to = value3 !== null ? value3 : 0;
    let x: Bytes;
    if (to <= key.length) {
      const value4: Bytes = cut(key, 0, to);
      x = value4;
    } else {
      x = NOTHING;
    }
    const magnitude = ((x.length & 255) - 1) & 255;
    if (!(magnitude < 20)) continue;
    const power = compactData.byMagnitude[magnitude];
    let multiplier: i8 = power.multiplier;
    const self2 = resourceValueGetTable(value2);
    const origin2 = self2.origin;
    const keys2 = self2.keys;
    const items2 = self2.items;
    const length2 = items2.second;
    for (let i2 = 0; i2 < length2; i2++) {
      const key2: Bytes = resourceDataKeyAt(origin2.entry.data, keys2, i2);
      const value4 = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
      const value5: usize | null = indexOfChar(key2, 0);
      const to2 = value5 !== null ? value5 : 0;
      let x2: Bytes;
      if (to2 <= key2.length) {
        const value6: Bytes = cut(key2, 0, to2);
        x2 = value6;
      } else {
        x2 = NOTHING;
      }
      const x3: PluralForm | null = pluralFormFromKeyword(x2);
      if (x3 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      let x4: NumberCompactEntry;
      if (x3 < 8) {
        const value6 = power.byPlural[x3];
        x4 = value6;
      } else {
        x4 = numberCompactEntryDefault();
      }
      if (!((x4 as NumberCompactEntry).kind === NumberCompactEntryKind.Missing)) continue;
      const x5: Bytes | null = resGetDataString(value4.entry.data, value4.res);
      if (x5 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to3 = Math.trunc(x5.length / 2);
      let x6: Bytes;
      if (to3 > 0) {
        const to4 = to3 - 1;
        const units: Bytes = x5.subarray(0, to4 * 2);
        x6 = units;
      } else {
        x6 = listed([]);
      }
      const pattern: Bytes = x6;
      const to4 = Math.trunc(pattern.length / 2);
      const to5 = Math.trunc(pattern.length / 2);
      if (0 < to4 && load16(pattern, 0) === NUMBER_COMPACT_ZERO && (!(1 < to5) || (1 < to5 && load16(pattern, 2) === 0))) {
        const value6: NumberCompactEntry = { kind: NumberCompactEntryKind.UseFallback } as NumberCompactEntry;
        if (x3 < 8) power.byPlural[x3] = value6;
        continue;
      }
      if (multiplier === 0) {
        const to6 = Math.trunc(pattern.length / 2);
        let count = 0;
        let skips = true;
        for (let i3 = 0; i3 < to6; i3++) {
          const item = load16(pattern, i3 * 2);
          if (skips && item !== NUMBER_COMPACT_ZERO) continue;
          skips = false;
          if (item !== NUMBER_COMPACT_ZERO) break;
          count++;
        }
        if (count > 0) multiplier = (wrappingSub(count, magnitude + 1) << 24) >> 24;
      }
      const index = compactData.patterns.length & 255;
      compactData.patterns.push(cut(pattern, 0, Math.trunc(pattern.length / 2) * 2));
      const value6: NumberCompactEntry = { kind: NumberCompactEntryKind.Pattern, value: index } as NumberCompactEntry;
      if (x3 < 8) power.byPlural[x3] = value6;
    }
    power.multiplier = multiplier;
    compactData.largestMagnitude = Math.max(compactData.largestMagnitude, magnitude);
    compactData.isEmpty = false as boolean;
  }
}

export function numberCompactParse(pattern: Bytes): ParsedPatternInfo {
  const length = pattern.length;
  const count = Math.trunc(length / 2);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const item = load16(pattern, i * 2);
    if (item === 0) break;
    count2++;
  }
  const rows: Bytes = bytesViewSlice_U162RangeUsize(pattern.subarray(0, count * 2), [0, count2]);
  const to = Math.trunc(rows.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(rows, i * 2));
  }
  const room = pinned(bodyDefault());
  return parsedPatternInfoParseWithBody(all, room);
}

export function newCompactHandler(
  locale: LocidStorage,
  nsName: Bytes,
  isLong: boolean,
  isCurrency: boolean,
  rules: Pinned<PluralRules>,
): CompactHandler {
  const data = pinned(compactDataForLocale(locale, nsName, isLong, isCurrency));
  const all: Lasting<Pinned<PowerOfTen>[]> = data.byMagnitude;
  let found: boolean = false;
  for (const item of all) {
    const byPlural: Lasting<NumberCompactEntry[]> = item.byPlural;
    const multiplier = item.multiplier;
    let holds: boolean = multiplier !== 0;
    if (holds) {
      const x: NumberCompactEntry = { kind: NumberCompactEntryKind.UseFallback } as NumberCompactEntry;
      let holds2: boolean =
        equalsNumberCompactEntry(x, byPlural[0]) ||
        equalsNumberCompactEntry(x, byPlural[1]) ||
        equalsNumberCompactEntry(x, byPlural[2]) ||
        equalsNumberCompactEntry(x, byPlural[3]) ||
        equalsNumberCompactEntry(x, byPlural[4]) ||
        equalsNumberCompactEntry(x, byPlural[5]) ||
        equalsNumberCompactEntry(x, byPlural[6]) ||
        equalsNumberCompactEntry(x, byPlural[7]);
      if (!holds2) {
        let x2: NumberCompactEntry;
        if (PluralForm.Other < 8) {
          const value = byPlural[PluralForm.Other];
          x2 = value;
        } else {
          x2 = numberCompactEntryDefault();
        }
        holds2 = (x2 as NumberCompactEntry).kind === NumberCompactEntryKind.Missing;
      }
      holds = holds2;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return new CompactHandler(rules, data.moved(), found, new Vec<ImmutablePatternModifier>());
}

/** Builds the modifiers of each distinct pattern. The handler must not be used after an error. */
export function compactHandlerPrecomputeAllModifiers(compactHandler: Pinned<CompactHandler>, builder: Pinned<PatternModifier>): void {
  const unique = pinned(roomy<Bytes>(compactHandler.data.patterns.length));
  const all: Lasting<Pinned<PowerOfTen>[]> = compactHandler.data.byMagnitude;
  for (const part of all) {
    for (let i = 0; i < 8; i++) {
      const x = part.byPlural[i];
      if (!(x.kind === NumberCompactEntryKind.Pattern)) continue;
      let index: u8 = x.value;
      const at = index;
      let x2: Bytes;
      if (at < compactHandler.data.patterns.length) {
        const value = compactHandler.data.patterns.room[at];
        x2 = value;
      } else {
        x2 = NOTHING;
      }
      const all2: Lasting<Bytes[]> = unique.all();
      const known: usize | null = lastPositionFrom(0, all2.length, i2 => isSame(all2[i2], x2));
      index = (known ?? unique.length) & 255;
      part.byPlural[i] = { kind: NumberCompactEntryKind.Pattern, value: index } as NumberCompactEntry;
      if (known === null) {
        compactHandler.precomputed.push(patternModifierCreateImmutable(builder, [pinned(numberCompactParse(x2)), COMPACT_FIELD]));
        unique.push(x2);
      }
    }
  }
  compactHandler.data.patterns.become(unique);
}

export function compactHandlerProcessQuantity(
  compactHandler: Pinned<CompactHandler>,
  quantity: Pinned<DecimalQuantity>,
  rounder: Pinned<RoundingImpl>,
  builder: Pinned<PatternModifier>,
): MiddleModifier | null {
  const original: Pinned<DecimalQuantity> | null = compactHandler.mayLackPattern ? pinned(decimalQuantityTryClone(quantity)) : null;
  let x: i32;
  if (quantity.precision === 0) {
    const x2 = roundingImplApply(rounder, quantity);
    x = 0;
  } else {
    x = roundingImplChooseMultiplierAndApply(rounder, quantity, new CompactDataAsMultiplierProducer(compactHandler.data));
  }
  let multiplier: i32 = x;
  const magnitude = (((quantity.precision as i32) === 0 ? 0 : (((quantity.scale + quantity.precision) | 0) - 1) | 0) - multiplier) | 0;
  let modifier: MiddleModifier | null = null as MiddleModifier | null;
  const index: usize | null = compactDataGetPattern(compactHandler.data, magnitude, compactHandler.rules, quantity);
  if (index !== null) {
    let x2: MiddleModifier;
    if (index < compactHandler.precomputed.length) {
      const modifiers = compactHandler.precomputed.room[index];
      x2 = immutablePatternModifierModifierForQuantity(modifiers, builder, rounder, quantity);
    } else {
      let x3: Bytes;
      if (index < compactHandler.data.patterns.length) {
        const value = compactHandler.data.patterns.room[index];
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      const pattern = pinned(numberCompactParse(x3));
      x2 = patternModifierCreateOneShot(builder, [pattern, COMPACT_FIELD], decimalQuantitySignum(quantity), PluralForm.Other);
    }
    modifier = x2 as MiddleModifier | null;
  } else if (original !== null && multiplier !== 0) {
    const x2: Pinned<PowerOfTen> | null = compactDataPowerOfTen(compactHandler.data, magnitude);
    if ((x2 !== null ? x2.multiplier : 0) === multiplier && !((quantity.precision as i32) === 0)) {
      quantity.become(original);
      multiplier = 0;
      roundingImplApply(rounder, quantity);
    }
  }
  quantity.exponent = (quantity.exponent + (0 - multiplier)) | 0;
  rounder.rounding = null as Rounding | null;
  return modifier;
}

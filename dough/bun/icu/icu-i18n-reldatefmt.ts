// Made by tools/from-rust/bun.sh.
import { bitOf, load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom, positionFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed, stripSuffixBytes } from "../rust/buf.ts";
import { Vec, pinned, vecCopied, vecOf } from "../rust/vec.ts";
import { numberAbs, numberIsSignPositive } from "../rust/formatting.ts";
import { resizeRows } from "../rust/grids.ts";
import { LITERAL_FIELD } from "./constants.ts";
import { NO_PATTERN, NUMERIC_FIELD, RELDATEFMT_STYLES, SELECTABLE_COUNT } from "./constants-2.ts";
import { URES_ALIAS, U_INVALID_FORMAT_ERROR, U_RESOURCE_TYPE_MISMATCH, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { ArrayVecFormattedvalImplSpan2, CacheData } from "./records.ts";
import { FormattedValueStringBuilderImpl } from "./records-4.ts";
import { MapEntryVecU8ResultArcCacheDataUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcCacheDataUErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcCacheDataUErrorCode, MapVacantEntryVecU8ResultArcCacheDataUErrorCode } from "./records-6.ts";
import { Numeric, Opened } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { PluralForm, RelativeDateTimeFormatter, ReldatefmtStyle, ResourceTable, ResourceValue } from "./records-8.ts";
import { SimpleFormatter, SimpleModifier } from "./records-9.ts";
import { SuccessorsReldatefmtStyleFn, UFormattedNumberData, UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode, UnitData } from "./records-11.ts";
import { BYTES_0, BYTES_FIELDS } from "./literals.ts";
import { NAME_INDEX_TABLE, NUMERIC_INDEX_TABLE, UNITS_AT_HAND } from "./tables-2.ts";
import { SUFFIXES } from "./tables-5.ts";
import { NEW_CACHE } from "./tables-6.ts";
import { UnitDataAsResourceSink } from "./behind-2.ts";
import { bytesViewSlice_U162RangeFromUsize } from "./icu-common-bytes.ts";
import { formattedvalImplSpanDefault } from "./icu-i18n-formattedval-impl.ts";
import {
  formattedStringBuilderInsert,
  formattedStringBuilderWriteTerminator,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { newSimpleModifier, simpleModifierApply } from "./icu-i18n-number-modifiers.ts";
import { decimalQuantityDefault } from "./icu-i18n-number-decimalquantity.ts";
import { pluralFormFromKeyword } from "./icu-i18n-standardplural.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { offsetIndex, relativeDateTimeFormatterFormatAndSelect } from "./icu-i18n-reldatefmt-2.ts";
import { simpleFormatterApplyPatternMinMaxArguments } from "./icu-common-simpleformatter.ts";
import { pluralRulesCardinal } from "./icu-i18n-plurrule-2.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { newDataString, resGetDataString, resourceDataItemAt, resourceDataKeyAt, resourceDataSplitCount32 } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { successorsNext_ReldatefmtStyleFn } from "./model-core-iter.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function nameIndex(style: ReldatefmtStyle, unit: usize, offset: usize): usize {
  "use inline";
  return (style * 8 + unit) * 5 + offset;
}

export function numericIndex(style: ReldatefmtStyle, unit: usize, tense: usize, form: PluralForm): usize {
  "use inline";
  return ((style * 8 + unit) * 2 + tense) * SELECTABLE_COUNT + form;
}

export function unitDataLoad(bundle: Pinned<UResourceBundle>): UnitData {
  const x = pinned(new Vec<u16>());
  const all = pinned(new Vec<usize>());
  resizeRows(all, RELDATEFMT_STYLES * 8 * 5 * 2, [0, 0]);
  const x2 = pinned(new Vec<SimpleModifier>());
  const all2 = pinned(new Vec<u16>());
  all2.resize(RELDATEFMT_STYLES * 8 * 2 * SELECTABLE_COUNT, NO_PATTERN);
  const data = pinned(new UnitData(x.moved(), all.moved(), x2.moved(), all2.moved(), [null, null, null]));
  uresGetAllItemsWithFallback(bundle, BYTES_FIELDS, new UnitDataAsResourceSink(data));
  const x3 = pinned(vecCopied<u16>(data.names.all()));
  const all3: Lasting<SimpleModifier[]> = data.numeric.all();
  return new UnitData(
    x3.moved(),
    data.nameRanges.moved(),
    vecOf<SimpleModifier>(all3.slice()),
    data.numericIndexes.moved(),
    data.fallbacks.slice(),
  );
}

/** Returns an empty string if the name is missing. */
export function unitDataNameAt(unitData: Pinned<UnitData>, index: usize): Lasting<u16[]> {
  const to = Math.trunc(unitData.nameRanges.length / 2);
  let x: [usize, usize];
  if (index < to) {
    const value: [usize, usize] = [unitData.nameRanges.room[index * 2], unitData.nameRanges.room[index * 2 + 1]];
    x = value;
  } else {
    x = [0, 0];
  }
  const start = x[0];
  const limit = x[1];
  let x2: Lasting<u16[]>;
  if (start <= limit && limit <= unitData.names.length) {
    const value: Lasting<u16[]> = subarray(unitData.names.room, start, limit);
    x2 = value;
  } else {
    x2 = [];
  }
  return x2;
}

export function unitDataAddFallback(unitData: Pinned<UnitData>, style: ReldatefmtStyle, path: Bytes): void {
  const endsWith2 = (suffix: Bytes): boolean => {
    const self: Bytes = bytesViewSlice_U162RangeFromUsize(path, [
      Math.max(Math.trunc(path.length / 2) - suffix.length, 0),
      Math.max(Math.trunc(path.length / 2) - suffix.length, 0),
    ]);
    const to = Math.trunc(self.length / 2);
    return to === suffix.length && allFrom(0, to, i => load16(self, i * 2) === suffix[i]);
  };
  let found: [Bytes, ReldatefmtStyle] | null = null;
  for (const item of [SUFFIXES[0], SUFFIXES[1]] as const) {
    const suffix = item[0];
    if (endsWith2(suffix)) {
      found = item;
      break;
    }
  }
  const result: [Bytes, ReldatefmtStyle] | null = found;
  const target = result !== null ? result[1] : ReldatefmtStyle.Long;
  let x: ReldatefmtStyle | null;
  if (style < 3) {
    const value = unitData.fallbacks[style];
    x = value;
  } else {
    x = null;
  }
  if (style === target || (x !== null && x !== target)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  if (style < 3) unitData.fallbacks[style] = target;
}

export function unitDataAddNames(unitData: Pinned<UnitData>, style: ReldatefmtStyle, unit: usize, table: Pinned<ResourceTable>): void {
  const origin = table.origin;
  const keys = table.keys;
  const items = table.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value2: usize | null = indexOfChar(key, 0);
    const to = value2 !== null ? value2 : 0;
    let x: Bytes;
    if (to <= key.length) {
      const value3: Bytes = cut(key, 0, to);
      x = value3;
    } else {
      x = NOTHING;
    }
    const offset: usize | null = positionFrom(0, 5, i2 => isSame(NAME_INDEX_TABLE[i2], x));
    if (offset !== null) {
      let holds: boolean = isText(x, "0");
      if (!holds) {
        let x2: Bytes;
        if (unit < 8) {
          const value3 = UNITS_AT_HAND[unit];
          x2 = value3;
        } else {
          x2 = NOTHING;
        }
        holds = !isText(x2, "second");
      }
      if (holds && unitDataNameAt(unitData, nameIndex(style, unit, offset)).length === 0) {
        let result: Bytes | ThrownUErrorCode;
        try {
          const x2: Bytes | null = resGetDataString(value.entry.data, value.res);
          if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
          result = x2;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        if (!(result instanceof ThrownUErrorCode)) {
          const name: Bytes = result as Bytes;
          const start = unitData.names.length;
          const to2 = Math.trunc(name.length / 2);
          let x2: Bytes;
          if (to2 > 0) {
            const to3 = to2 - 1;
            const units: Bytes = name.subarray(0, to3 * 2);
            x2 = units;
          } else {
            x2 = listed([]);
          }
          const to3 = Math.trunc(x2.length / 2);
          for (let i2 = 0; i2 < to3; i2++) {
            unitData.names.push(load16(x2, i2 * 2));
          }
          const value3 = unitData.names.length;
          const to4 = Math.trunc(unitData.nameRanges.length / 2);
          const at = nameIndex(style, unit, offset);
          if (at < to4) {
            const group: [usize, usize] = [start, value3];
            unitData.nameRanges.room[at * 2] = group[0];
            unitData.nameRanges.room[at * 2 + 1] = group[1];
          }
        }
      }
    }
  }
}

export function unitDataAddNumeric(unitData: Pinned<UnitData>, style: ReldatefmtStyle, unit: usize, tenses: Pinned<ResourceTable>): void {
  const units = pinned(new Vec<u16>());
  const origin = tenses.origin;
  const keys = tenses.keys;
  const items = tenses.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value2: usize | null = indexOfChar(key, 0);
    const to = value2 !== null ? value2 : 0;
    let x: Bytes;
    if (to <= key.length) {
      const value3: Bytes = cut(key, 0, to);
      x = value3;
    } else {
      x = NOTHING;
    }
    const tense: usize | null = positionFrom(0, 2, i2 => isSame(NUMERIC_INDEX_TABLE[i2], x));
    if (tense === null) continue;
    const self = resourceValueGetTable(value);
    const origin2 = self.origin;
    const keys2 = self.keys;
    const items2 = self.items;
    const length2 = items2.second;
    for (let i2 = 0; i2 < length2; i2++) {
      const key2: Bytes = resourceDataKeyAt(origin2.entry.data, keys2, i2);
      const value3 = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
      const value4: usize | null = indexOfChar(key2, 0);
      const to2 = value4 !== null ? value4 : 0;
      let x2: Bytes;
      if (to2 <= key2.length) {
        const value5: Bytes = cut(key2, 0, to2);
        x2 = value5;
      } else {
        x2 = NOTHING;
      }
      const x3: PluralForm | null = pluralFormFromKeyword(x2);
      if (x3 !== null && x3 < SELECTABLE_COUNT) {
        const index = numericIndex(style, unit, tense, x3);
        let x4: u16;
        if (index < unitData.numericIndexes.length) {
          const value5 = unitData.numericIndexes.room[index];
          x4 = value5;
        } else {
          x4 = 0;
        }
        if (x4 === NO_PATTERN) {
          let result: Bytes | ThrownUErrorCode;
          try {
            const x5: Bytes | null = resGetDataString(value3.entry.data, value3.res);
            if (x5 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
            result = x5;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          if (!(result instanceof ThrownUErrorCode)) {
            const pattern: Bytes = result as Bytes;
            units.length = 0;
            const to3 = Math.trunc(pattern.length / 2);
            let x5: Bytes;
            if (to3 > 0) {
              const to4 = to3 - 1;
              const units2: Bytes = pattern.subarray(0, to4 * 2);
              x5 = units2;
            } else {
              x5 = listed([]);
            }
            const to4 = Math.trunc(x5.length / 2);
            for (let i3 = 0; i3 < to4; i3++) {
              units.push(load16(x5, i3 * 2));
            }
            const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
            const x7 = simpleFormatterApplyPatternMinMaxArguments(formatter, units.all(), 0, 1);
            const value5 = unitData.numeric.length & 0xffff;
            if (index < unitData.numericIndexes.length) unitData.numericIndexes.room[index] = value5;
            unitData.numeric.push(newSimpleModifier(formatter, LITERAL_FIELD));
          }
        }
      }
    }
  }
}

/** Keeps existing entries. */
export function unitDataPut(unitData: Pinned<UnitData>, value: ResourceValue): void {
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
    const x2: Bytes = x;
    let found: [Bytes, ReldatefmtStyle] | null = null;
    for (const item of [SUFFIXES[0], SUFFIXES[1]] as const) {
      const f = (given: [Bytes, ReldatefmtStyle]): [Bytes, ReldatefmtStyle] | null => {
        const suffix = given[0];
        const style = given[1];
        const x3: Bytes | null = stripSuffixBytes(x2, suffix);
        if (x3 === null) return null;
        return [x3, style];
      };
      const x3: [Bytes, ReldatefmtStyle] | null = f(item);
      if (x3 !== null) {
        found = x3;
        break;
      }
    }
    const result: [Bytes, ReldatefmtStyle] | null = found;
    const x3: [Bytes, ReldatefmtStyle] = result !== null ? result : [x2, ReldatefmtStyle.Long];
    const name: Bytes = x3[0];
    const style = x3[1];
    let result2: Bytes | ThrownUErrorCode;
    try {
      let x5: Bytes | null | undefined;
      if (value2.res >>> 28 === URES_ALIAS) {
        const x6: [Bytes, usize] | null = resourceDataSplitCount32(value2.entry.data, value2.res, 2);
        let x7: Bytes | null;
        if (x6 !== null) {
          const all2 = x6[0];
          const length2 = all2.length;
          const count = Math.trunc(length2 / 2);
          x7 = newDataString(all2.subarray(0, count * 2), x6[1]);
        } else {
          x7 = null;
        }
        x5 = x7;
      } else {
        x5 = undefined;
      }
      const x6: Bytes | null = x5 !== undefined ? x5 : null;
      let x7: Bytes | null;
      if (x6 !== null) {
        const to2 = Math.trunc(x6.length / 2);
        let x8: Bytes;
        if (to2 > 0) {
          const to3 = to2 - 1;
          const units: Bytes = x6.subarray(0, to3 * 2);
          x8 = units;
        } else {
          x8 = listed([]);
        }
        x7 = x8;
      } else {
        x7 = null;
      }
      if (x7 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      result2 = x7;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (!(result2 instanceof ThrownUErrorCode)) {
      const path: Bytes = result2 as Bytes;
      unitDataAddFallback(unitData, style, path);
    } else {
      const unit: usize | null = positionFrom(0, 8, i2 => isSame(UNITS_AT_HAND[i2], name));
      if (unit !== null) {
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
          let x4: Bytes;
          if (to2 <= key2.length) {
            const value6: Bytes = cut(key2, 0, to2);
            x4 = value6;
          } else {
            x4 = NOTHING;
          }
          let result3: Pinned<ResourceTable> | ThrownUErrorCode;
          try {
            result3 = resourceValueGetTable(value4);
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result3 = e;
          }
          if (isText(x4, "relative") && !(result3 instanceof ThrownUErrorCode)) {
            const table = result3 as Pinned<ResourceTable>;
            unitDataAddNames(unitData, style, unit, table);
          } else if (isText(x4, "relativeTime") && !(result3 instanceof ThrownUErrorCode)) {
            const table = result3 as Pinned<ResourceTable>;
            unitDataAddNumeric(unitData, style, unit, table);
          }
        }
      }
    }
  }
}

export function cacheDataLoad(locale: LocidStorage): CacheData {
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  return new CacheData(unitDataLoad(bundle), pluralRulesCardinal(locale));
}

export function newRelativeDateTimeFormatter(
  locale: LocidStorage,
  numberFormat: NumberFormat,
  style: ReldatefmtStyle,
): RelativeDateTimeFormatter {
  const result: Bytes = localeGetName(locale);
  let state: u32 = 0;
  const all = result.length === 0 ? BYTES_0 : result;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x: usize | null = placesFind_Fn(NEW_CACHE.value.places, u64(state), (i: usize): boolean =>
    isSame(result.length === 0 ? BYTES_0 : result, NEW_CACHE.value.keys.room[i].bytes()),
  );
  let x2: Pinned<CacheData>;
  if (x !== null) {
    const result2 = NEW_CACHE.value.values.room[x];
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x2 = result2;
  } else {
    let result2: Pinned<CacheData> | ThrownUErrorCode;
    try {
      const x3 = pinned(cacheDataLoad(locale));
      result2 = x3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (NEW_CACHE.value.keys.length >= 1000) {
      placesClear(NEW_CACHE.value.places);
      NEW_CACHE.value.keys.length = 0;
      NEW_CACHE.value.values.length = 0;
    }
    const key = pinned(Buf.of(result.length === 0 ? BYTES_0 : result));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, key.bytes());
    state2 = lent2.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(NEW_CACHE.value.places, hash, (i: usize): boolean =>
      isSame(NEW_CACHE.value.keys.room[i].bytes(), key.bytes()),
    );
    const x5: MapEntryVecU8ResultArcCacheDataUErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcCacheDataUErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcCacheDataUErrorCode(NEW_CACHE, at),
          }
        : {
            kind: MapEntryVecU8ResultArcCacheDataUErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcCacheDataUErrorCode(NEW_CACHE, hash, key),
          };
    let x4: Pinned<CacheData> | ThrownUErrorCode | null;
    if (x5.kind === MapEntryVecU8ResultArcCacheDataUErrorCodeKind.Occupied) {
      const it = x5.value;
      let result3: Pinned<CacheData> | ThrownUErrorCode;
      try {
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = result2;
        result3 = old;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      x4 = result3;
    } else {
      const it = x5.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(result2);
      placesAdd(to.value.places, hash2);
      x4 = null;
    }
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x2 = result2;
  }
  return new RelativeDateTimeFormatter(x2, numberFormat, style);
}

export function relativeDateTimeFormatterFormatToValue(
  relativeDateTimeFormatter: Pinned<RelativeDateTimeFormatter>,
  offset: number,
  unit: i32,
  numeric: Numeric,
): FormattedValueStringBuilderImpl {
  const x = formattedvalImplSpanDefault();
  const output = pinned(
    new UFormattedNumberData(
      new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), NUMERIC_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
      decimalQuantityDefault(),
    ),
  );
  let result: true | ThrownUErrorCode;
  try {
    relativeDateTimeFormatterFormat(relativeDateTimeFormatter, offset, unit, numeric, output);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  formattedStringBuilderWriteTerminator(output.base.string_);
  if (result instanceof ThrownUErrorCode) throw result;
  const result2 = output.base.string_.outcome;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  return output.base.moved();
}

/** `output` must be empty. */
export function relativeDateTimeFormatterFormat(
  relativeDateTimeFormatter: Pinned<RelativeDateTimeFormatter>,
  offset: number,
  unit: i32,
  numeric: Numeric,
  output: Pinned<UFormattedNumberData>,
): void {
  const units = relativeDateTimeFormatter.cache.units;
  const unit2: usize | null = unit >= 0 && unit < 8 ? unit : null;
  if (unit2 === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  if (numeric === Numeric.Auto) {
    const x: usize | null = offsetIndex(offset);
    let x2: Lasting<u16[]> | null;
    if (x !== null) {
      let iterator: Pinned<SuccessorsReldatefmtStyleFn> = pinned(
        new SuccessorsReldatefmtStyleFn(relativeDateTimeFormatter.style, (given: ReldatefmtStyle): ReldatefmtStyle | null => {
          let x3: ReldatefmtStyle | null;
          if (given < 3) {
            const value = units.fallbacks[given];
            x3 = value;
          } else {
            x3 = null;
          }
          const x32: ReldatefmtStyle | null = x3;
          return x32;
        }),
      );
      let found: Lasting<u16[]> | null = null;
      let count = 0;
      for (;;) {
        if (!(count < RELDATEFMT_STYLES)) break;
        const next: ReldatefmtStyle | null = successorsNext_ReldatefmtStyleFn(iterator);
        if (next === null) break;
        count++;
        const item: Lasting<u16[]> = unitDataNameAt(units, nameIndex(next, unit2, x));
        if (item.length !== 0) {
          found = item;
          break;
        }
      }
      const result: Lasting<u16[]> | null = found;
      x2 = result;
    } else {
      x2 = null;
    }
    if (x2 !== null) {
      const name: Lasting<u16[]> = x2 as Lasting<u16[]>;
      const text = output.base.string_;
      formattedStringBuilderInsert(text, text.length, name, LITERAL_FIELD);
      const result = text.outcome;
      if (result instanceof ThrownUErrorCode) throw result;
      return;
    }
  }
  const form = relativeDateTimeFormatterFormatAndSelect(relativeDateTimeFormatter, numberAbs(+offset), output);
  const tense = bitOf(numberIsSignPositive(+offset));
  const style = relativeDateTimeFormatter.style;
  const inStyle = (style2: ReldatefmtStyle, form2: PluralForm): SimpleModifier | null => {
    const at = numericIndex(style2, unit2, tense, form2);
    let x: u16;
    if (at < units.numericIndexes.length) {
      const value = units.numericIndexes.room[at];
      x = value;
    } else {
      x = 0;
    }
    const x2: u16 = x;
    return x2 < units.numeric.length ? units.numeric.room[x2] : null;
  };
  const all: Lasting<PluralForm[]> = [form, PluralForm.Other];
  let found: SimpleModifier | null = null;
  for (const item of all) {
    let iterator: Pinned<SuccessorsReldatefmtStyleFn> = pinned(
      new SuccessorsReldatefmtStyleFn(style, (given: ReldatefmtStyle): ReldatefmtStyle | null => {
        let x: ReldatefmtStyle | null;
        if (given < 3) {
          const value = units.fallbacks[given];
          x = value;
        } else {
          x = null;
        }
        const x2: ReldatefmtStyle | null = x;
        return x2;
      }),
    );
    let found2: SimpleModifier | null = null;
    let count = 0;
    for (;;) {
      if (!(count < RELDATEFMT_STYLES)) break;
      const next: ReldatefmtStyle | null = successorsNext_ReldatefmtStyleFn(iterator);
      if (next === null) break;
      count++;
      const x: SimpleModifier | null = inStyle(next, item);
      if (x !== null) {
        found2 = x;
        break;
      }
    }
    const result: SimpleModifier | null = found2;
    if (result !== null) {
      found = result;
      break;
    }
  }
  const result: SimpleModifier | null = found;
  if (result === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const text = output.base.string_;
  simpleModifierApply(result, text, 0, text.length);
  const result2 = text.outcome;
  if (result2 instanceof ThrownUErrorCode) throw result2;
}

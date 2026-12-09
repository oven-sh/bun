// Made by tools/from-rust/bun.sh.
import { load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom, positionFrom } from "../rust/lists.ts";
import { NOTHING, cut, isAsciiDigit, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { Vec, filled, pinned, roomy } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { UNCHECKED_TYPES, U_ILLEGAL_ARGUMENT_ERROR, U_INTERNAL_PROGRAM_ERROR, U_INVARIANT_CONVERSION_ERROR } from "./constants-3.ts";
import { AliasKind, Builder, CalendarData } from "./records.ts";
import type { Alias } from "./records.ts";
import {
  CalendarType,
  ContextsList,
  ContextsWidthsDtfmtsymName,
  ContextsWidthsList,
  DateFormatSymbols,
  DayOfMonthNames,
} from "./records-2.ts";
import { EraRules } from "./records-3.ts";
import { HashMapU8sUnit } from "./records-4.ts";
import { LeapMonthPatterns, List, MapEntryU8sUnitKind } from "./records-5.ts";
import type { LocidStorage, MapEntryU8sUnit } from "./records-5.ts";
import { MapOccupiedEntryU8sUnit, MapVacantEntryU8sUnit } from "./records-6.ts";
import { Opened } from "./records-7.ts";
import { PluralForm, ResourceValue } from "./records-8.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode, WidthsDtfmtsymName, WidthsDtfmtsymNames10, WidthsList } from "./records-11.ts";
import {
  BYTES_AMPMMARKERS,
  BYTES_AMPMMARKERSABBR,
  BYTES_AMPMMARKERSNARROW,
  BYTES_CALENDAR,
  BYTES_CYCLICNAMESETS_2F_YEARS_2F_FORMAT_2F_AB,
  BYTES_DAYNAMES_2F_FORMAT_2F_ABBREVIATED,
  BYTES_DAYNAMES_2F_FORMAT_2F_NARROW,
  BYTES_DAYNAMES_2F_FORMAT_2F_SHORT,
  BYTES_DAYNAMES_2F_FORMAT_2F_WIDE,
  BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_ABBREVIAT,
  BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_NARROW,
  BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_SHORT,
  BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_WIDE,
  BYTES_DAYOFMONTHNAMES_2F_FORMAT_2F_ABBREVI,
  BYTES_DAYPERIOD_2F_FORMAT_2F_ABBREVIATED,
  BYTES_DAYPERIOD_2F_FORMAT_2F_NARROW,
  BYTES_DAYPERIOD_2F_FORMAT_2F_WIDE,
  BYTES_ERAS_2F_ABBREVIATED,
  BYTES_ERAS_2F_NARROW,
  BYTES_ERAS_2F_WIDE,
} from "./literals.ts";
import {
  BYTES_MONTHNAMES_2F_FORMAT_2F_ABBREVIATED,
  BYTES_MONTHNAMES_2F_FORMAT_2F_NARROW,
  BYTES_MONTHNAMES_2F_FORMAT_2F_WIDE,
  BYTES_MONTHNAMES_2F_STAND_2D_ALONE_2F_ABBREVI,
  BYTES_MONTHNAMES_2F_STAND_2D_ALONE_2F_NARROW,
  BYTES_MONTHNAMES_2F_STAND_2D_ALONE_2F_WIDE,
  BYTES_MONTHPATTERNS_2F_FORMAT_2F_ABBREVIAT,
  BYTES_MONTHPATTERNS_2F_FORMAT_2F_NARROW,
  BYTES_MONTHPATTERNS_2F_FORMAT_2F_WIDE,
  BYTES_MONTHPATTERNS_2F_NUMERIC_2F_ALL,
  BYTES_MONTHPATTERNS_2F_STAND_2D_ALONE_2F_ABBR,
  BYTES_MONTHPATTERNS_2F_STAND_2D_ALONE_2F_NARR,
  BYTES_MONTHPATTERNS_2F_STAND_2D_ALONE_2F_WIDE,
  BYTES_QUARTERS_2F_FORMAT_2F_ABBREVIATED,
  BYTES_QUARTERS_2F_FORMAT_2F_NARROW,
  BYTES_QUARTERS_2F_FORMAT_2F_WIDE,
  BYTES_QUARTERS_2F_STAND_2D_ALONE_2F_ABBREVIAT,
  BYTES_QUARTERS_2F_STAND_2D_ALONE_2F_NARROW,
  BYTES_QUARTERS_2F_STAND_2D_ALONE_2F_WIDE,
} from "./literals-2.ts";
import { DAY_PERIOD_KEYS_AT_HAND } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { BYTES_VIEW_EMPTY_U162, GREGORIAN } from "./tables-6.ts";
import { CalendarDataAsResourceSink } from "./behind.ts";
import { copied10U32 } from "./members.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import {
  calendarDataDefault,
  calendarDataProcessAlias,
  calendarDataProcessResource,
  calendarDataPutArray,
  calendarDataResolveAliases,
  calendarDataStrings,
  dtfmtsymNameDefault,
  listDefault,
  widthsDefault_List,
} from "./icu-i18n-dtfmtsym.ts";
import { pluralFormFromKeyword } from "./icu-i18n-standardplural.ts";
import { localeGetBaseName } from "./icu-common-locid.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey, uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetArray, resourceValueGetTable, uresdataStrtol } from "./icu-common-uresdata-2.ts";
import { calendarTypeName } from "./icu-i18n-calendar.ts";
import { hashMapDefault_U8sUnitBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { eraRulesLoad, erasOfWidth, loadOptional } from "./model-bun-icu-i18n.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Loads `first`, the types that aliases name, and finally the Gregorian calendar, each from the locale up to root. */
export function calendarDataLoadCalendars(calendarData: Pinned<CalendarData>, first: Bytes, calendars: Pinned<UResourceBundle>): void {
  const seen = hashMapDefault_U8sUnitBuildHasherDefaultOneShotHasher();
  let loaded: usize = 0 as usize;
  const seen2: Gc<Ref<HashMapU8sUnit>> = new Ref<HashMapU8sUnit>(seen);
  calendarData.calendarType.become(Buf.of(first));
  for (;;) {
    let count = 0;
    for (const item of calendarData.calendarType.bytes()) {
      if (item === 0) break;
      count++;
    }
    let x: Bytes;
    if (count <= calendarData.calendarType.length) {
      const value: Bytes = cut(calendarData.calendarType.room, 0, count);
      x = value;
    } else {
      x = NOTHING;
    }
    const isLast = isSame(x, GREGORIAN);
    let result: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      result = pinned(uResourceBundleGetByKeyWithFallback(calendars, x));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownUErrorCode && result.error === 2 && !isLast)) {
      calendarData.pendingAliases.length = 0;
      const result2 = result as Pinned<UResourceBundle> | ThrownUErrorCode;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      uresGetAllItemsWithFallback(result2, NOTHING, new CalendarDataAsResourceSink(calendarData));
    }
    if (isLast) return;
    const old = calendarData.nextCalendarType;
    calendarData.nextCalendarType = null as Bytes | null;
    if (old !== null) {
      loaded++;
      let holds: boolean = loaded >= UNCHECKED_TYPES;
      if (holds) {
        const to = Math.trunc(old.length / 2) * 2;
        let state: u32 = 0;
        state = Math.imul((state ^ to) >>> 0, 0x1000193) >>> 0;
        const lent = new Ref<u32>(state);
        oneShotHasherWrite(lent, cut(old, 0, to));
        state = lent.value;
        const hash: u64 = u64(state);
        const at: usize | null = placesFind_Fn(seen2.value.places, hash, (i: usize): boolean =>
          isSame(seen2.value.keys.room[i], cut(old, 0, to)),
        );
        const x3: MapEntryU8sUnit =
          at !== null
            ? { kind: MapEntryU8sUnitKind.Occupied, value: new MapOccupiedEntryU8sUnit(seen2, at) }
            : { kind: MapEntryU8sUnitKind.Vacant, value: new MapVacantEntryU8sUnit(seen2, hash, cut(old, 0, to)) };
        let x2: true | null;
        if (x3.kind === MapEntryU8sUnitKind.Occupied) {
          const it = x3.value;
          const to2 = it.map;
          x2 = true;
        } else {
          const it = x3.value;
          const to2 = it.map;
          const hash2: u64 = it.hash;
          to2.value.keys.push(it.key);
          to2.value.values.push(true);
          placesAdd(to2.value.places, hash2);
          x2 = null;
        }
        holds = x2 !== null;
      }
      if (holds) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
      const to = Math.trunc(old.length / 2);
      const chars2 = pinned(new Buf());
      if (
        !allFrom(0, to, i => {
          const c = load16(old, i * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (chars2.length + to >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      chars2.reserve(to);
      for (let i = 0; i < to; i++) {
        chars2.push(load16(old, i * 2) & 255);
      }
      calendarData.calendarType.become(chars2);
    } else {
      calendarData.calendarType.become(Buf.of(GREGORIAN));
      calendarData.resourcesToVisit.length = 0;
    }
  }
}

export function calendarDataPut(calendarData: Pinned<CalendarData>, value: ResourceValue): void {
  const resourcesToVisitNext = pinned(new Vec<Bytes>());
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
    const x3: Alias = calendarDataProcessAlias(calendarData, x2, value2);
    switch (x3.kind) {
      case AliasKind.Gregorian: {
        break;
      }
      case AliasKind.DifferentCalendar: {
        resourcesToVisitNext.push(x2);
        break;
      }
      case AliasKind.SameCalendar: {
        const target = x3.value;
        let state: u32 = 0;
        state = Math.imul((state ^ target.length) >>> 0, 0x1000193) >>> 0;
        const lent = new Ref<u32>(state);
        oneShotHasherWrite(lent, target.bytes());
        state = lent.value;
        let holds: boolean =
          placesFind_Fn(calendarData.arrays.places, u64(state), (i2: usize): boolean =>
            isSame(target.bytes(), calendarData.arrays.keys.room[i2].bytes()),
          ) !== null;
        if (!holds) {
          let state2: u32 = 0;
          state2 = Math.imul((state2 ^ target.length) >>> 0, 0x1000193) >>> 0;
          const lent2 = new Ref<u32>(state2);
          oneShotHasherWrite(lent2, target.bytes());
          state2 = lent2.value;
          holds =
            placesFind_Fn(calendarData.tables.places, u64(state2), (i2: usize): boolean =>
              isSame(target.bytes(), calendarData.tables.keys.room[i2].bytes()),
            ) !== null;
        }
        if (!holds) calendarData.pendingAliases.push([target, pinned(Buf.of(x2))]);
        break;
      }
      case AliasKind.None: {
        if (
          calendarData.resourcesToVisit.length !== 0 &&
          !calendarData.resourcesToVisit.all().some(other => isSame(other, x2)) &&
          !isText(x2, "AmPmMarkersAbbr")
        )
          break;
        done: {
          if (isText(x2, "AmPmMarkers") || isText(x2, "AmPmMarkersAbbr") || isText(x2, "AmPmMarkersNarrow")) {
            let state: u32 = 0;
            state = Math.imul((state ^ x2.length) >>> 0, 0x1000193) >>> 0;
            const lent = new Ref<u32>(state);
            oneShotHasherWrite(lent, x2);
            state = lent.value;
            if (
              !(
                placesFind_Fn(calendarData.arrays.places, u64(state), (i2: usize): boolean =>
                  isSame(x2, calendarData.arrays.keys.room[i2].bytes()),
                ) !== null
              )
            ) {
              calendarDataPutArray(calendarData, x2, resourceValueGetArray(value2));
              break done;
            }
          }
          if (
            isText(x2, "eras") ||
            isText(x2, "dayNames") ||
            isText(x2, "monthNames") ||
            isText(x2, "dayPeriod") ||
            isText(x2, "monthPatterns") ||
            isText(x2, "cyclicNameSets") ||
            isText(x2, "quarters") ||
            isText(x2, "dayOfMonthNames")
          )
            calendarDataProcessResource(calendarData, pinned(Buf.of(x2)), value2, 1);
        }
        break;
      }
    }
  }
  calendarDataResolveAliases(calendarData);
  if (resourcesToVisitNext.length !== 0) calendarData.resourcesToVisit.become(resourcesToVisitNext);
}

export function builderLoadRequired(builder: Pinned<Builder>, path: Bytes): List {
  "use inline";
  if (builder.isMissing) return listDefault();
  const list = loadOptional(builder, path);
  builder.isMissing = list.start === 0xffffffff;
  return list;
}

export function builderLoadOr(builder: Pinned<Builder>, path: Bytes, other: List): List {
  const list = builderLoadRequired(builder, path);
  builder.isMissing = false as boolean;
  return list.start !== 0xffffffff ? list : other;
}

export function builderMonths(builder: Pinned<Builder>): ContextsWidthsList {
  const wide = builderLoadRequired(builder, BYTES_MONTHNAMES_2F_FORMAT_2F_WIDE);
  const abbreviated = builderLoadRequired(builder, BYTES_MONTHNAMES_2F_FORMAT_2F_ABBREVIATED);
  const standaloneWide = builderLoadOr(builder, BYTES_MONTHNAMES_2F_STAND_2D_ALONE_2F_WIDE, wide);
  const standaloneAbbreviated = builderLoadOr(builder, BYTES_MONTHNAMES_2F_STAND_2D_ALONE_2F_ABBREVI, abbreviated);
  const narrow = loadOptional(builder, BYTES_MONTHNAMES_2F_FORMAT_2F_NARROW);
  const standaloneNarrow = loadOptional(builder, narrow.start !== 0xffffffff ? BYTES_MONTHNAMES_2F_STAND_2D_ALONE_2F_NARROW : NOTHING);
  const self = (narrow.start as u32) !== 0xffffffff ? narrow : standaloneNarrow;
  const narrow2 = self.start !== 0xffffffff ? self : abbreviated;
  return new ContextsWidthsList(
    new WidthsList(wide, abbreviated, narrow2),
    new WidthsList(standaloneWide, standaloneAbbreviated, standaloneNarrow.start !== 0xffffffff ? standaloneNarrow : narrow2),
  );
}

export function builderQuarters(builder: Pinned<Builder>): ContextsWidthsList {
  const wide = builderLoadRequired(builder, BYTES_QUARTERS_2F_FORMAT_2F_WIDE);
  const abbreviated = builderLoadOr(builder, BYTES_QUARTERS_2F_FORMAT_2F_ABBREVIATED, wide);
  const standalone = new WidthsList(
    builderLoadOr(builder, BYTES_QUARTERS_2F_STAND_2D_ALONE_2F_WIDE, wide),
    builderLoadOr(builder, BYTES_QUARTERS_2F_STAND_2D_ALONE_2F_ABBREVIAT, abbreviated),
    builderLoadRequired(builder, BYTES_QUARTERS_2F_STAND_2D_ALONE_2F_NARROW),
  );
  return new ContextsWidthsList(
    new WidthsList(wide, abbreviated, builderLoadOr(builder, BYTES_QUARTERS_2F_FORMAT_2F_NARROW, standalone.narrow)),
    standalone,
  );
}

/** Also returns the short names. */
export function builderWeekdays(builder: Pinned<Builder>): [ContextsWidthsList, ContextsList] {
  const wide = builderLoadRequired(builder, BYTES_DAYNAMES_2F_FORMAT_2F_WIDE);
  const abbreviated = builderLoadRequired(builder, BYTES_DAYNAMES_2F_FORMAT_2F_ABBREVIATED);
  const format = builderLoadOr(builder, BYTES_DAYNAMES_2F_FORMAT_2F_SHORT, abbreviated);
  const standalone = builderLoadOr(builder, BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_SHORT, format);
  const narrow = loadOptional(builder, BYTES_DAYNAMES_2F_FORMAT_2F_NARROW);
  const standaloneNarrow = loadOptional(builder, BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_NARROW);
  const self = narrow.start !== 0xffffffff ? narrow : standaloneNarrow;
  const narrow2 = self.start !== 0xffffffff ? self : abbreviated;
  const names = new ContextsWidthsList(
    new WidthsList(wide, abbreviated, narrow2),
    new WidthsList(
      builderLoadOr(builder, BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_WIDE, wide),
      builderLoadOr(builder, BYTES_DAYNAMES_2F_STAND_2D_ALONE_2F_ABBREVIAT, abbreviated),
      standaloneNarrow.start !== 0xffffffff ? standaloneNarrow : narrow2,
    ),
  );
  return [names, new ContextsList(format, standalone)];
}

/** All seven tables must exist. A missing or empty pattern is taken from another. */
export function builderLeapMonthPatterns(builder: Pinned<Builder>): LeapMonthPatterns | null {
  const pattern = (path: Bytes): Bytes | null => {
    const x: Lasting<[Bytes, Bytes][]> | null = calendarDataStrings(builder.data, path);
    if (x === null) return null;
    let rest: Lasting<[Bytes, Bytes][]> = x;
    let found: [Bytes, Bytes] | null = null;
    for (;;) {
      const left: Lasting<[Bytes, Bytes][]> = rest;
      if (!(left.length > 0)) break;
      rest = subarray(left, 1);
      const item = left[0];
      if (isText(item[0], "leap")) {
        found = item;
        break;
      }
    }
    const result: [Bytes, Bytes] | null = found;
    return (result !== null ? result : [NOTHING, listed([])])[1];
  };
  const or = (pattern2: Bytes, other: Bytes): Bytes => {
    if (Math.trunc(pattern2.length / 2) === 0) return other;
    return pattern2;
  };
  const x: Bytes | null = pattern(BYTES_MONTHPATTERNS_2F_FORMAT_2F_WIDE);
  if (x === null) return null;
  const x2: Bytes | null = pattern(BYTES_MONTHPATTERNS_2F_FORMAT_2F_ABBREVIAT);
  if (x2 === null) return null;
  const abbreviated: Bytes = or(x2, x);
  const x3: Bytes | null = pattern(BYTES_MONTHPATTERNS_2F_STAND_2D_ALONE_2F_NARR);
  if (x3 === null) return null;
  const x4: Bytes | null = pattern(BYTES_MONTHPATTERNS_2F_FORMAT_2F_NARROW);
  if (x4 === null) return null;
  const x8: Bytes = or(x4, x3);
  const x5: Bytes | null = pattern(BYTES_MONTHPATTERNS_2F_STAND_2D_ALONE_2F_WIDE);
  if (x5 === null) return null;
  const x7: Bytes = or(x5, x);
  const x6: Bytes | null = pattern(BYTES_MONTHPATTERNS_2F_STAND_2D_ALONE_2F_ABBR);
  if (x6 === null) return null;
  const standalone: Bytes = or(x6, abbreviated);
  const x9: Bytes | null = pattern(BYTES_MONTHPATTERNS_2F_NUMERIC_2F_ALL);
  if (x9 === null) return null;
  const widths = (given: [Bytes, Bytes, Bytes]): WidthsDtfmtsymName => {
    const wide: Bytes = given[0];
    const abbreviated2: Bytes = given[1];
    const narrow: Bytes = given[2];
    const all: Lasting<Bytes[]> = [wide];
    const start = builder.names.length;
    for (const item of [wide] as const) {
      builder.names.push(item);
    }
    const x10 = new List(start, (builder.names.length - start) >>> 0).start;
    const all2: Lasting<Bytes[]> = [abbreviated2];
    const start2 = builder.names.length;
    for (const item of [abbreviated2] as const) {
      builder.names.push(item);
    }
    const x11 = new List(start2, (builder.names.length - start2) >>> 0).start;
    const all3: Lasting<Bytes[]> = [narrow];
    const start3 = builder.names.length;
    for (const item of [narrow] as const) {
      builder.names.push(item);
    }
    return new WidthsDtfmtsymName(x10, x11, new List(start3, (builder.names.length - start3) >>> 0).start);
  };
  const x10 = new ContextsWidthsDtfmtsymName(widths([x, abbreviated, x8]), widths([x7, standalone, x3]));
  const all: Lasting<Bytes[]> = [x9];
  const start = builder.names.length;
  for (const item of [x9] as const) {
    builder.names.push(item);
  }
  return new LeapMonthPatterns(x10, new List(start, (builder.names.length - start) >>> 0).start);
}

export function builderDayOfMonthNames(builder: Pinned<Builder>): DayOfMonthNames {
  const ordinal: Lasting<Bytes[]> = filled<Bytes>(8, BYTES_VIEW_EMPTY_U162);
  const cardinal: Lasting<Bytes[]> = filled<Bytes>(33, BYTES_VIEW_EMPTY_U162);
  const names: Lasting<[Bytes, Bytes][]> | null = calendarDataStrings(builder.data, BYTES_DAYOFMONTHNAMES_2F_FORMAT_2F_ABBREVI);
  const all: Lasting<Lasting<[Bytes, Bytes][]>[]> = names !== null ? [names] : [];
  for (const part of all) {
    for (const item of part) {
      const key: Bytes = item[0];
      const name: Bytes = item[1];
      const x: [i32, boolean] = uresdataStrtol(key);
      if (!(key.length > 0 && isAsciiDigit(key[0]))) {
        const form = pluralFormFromKeyword(key) ?? PluralForm.Other;
        if (form < 8) {
          ordinal[form] = name;
        }
      } else if (x[0] >= 1 && x[0] <= 32 && x[1]) {
        const day = x[0];
        if (key.length < 4) {
          const at = usizeOfInt(day);
          if (at < 33) cardinal[at] = name;
        }
      }
    }
  }
  const start = builder.names.length;
  for (const item of ordinal) {
    builder.names.push(item);
  }
  const x = new List(start, (builder.names.length - start) >>> 0);
  const start2 = builder.names.length;
  for (const item of cardinal) {
    builder.names.push(item);
  }
  return new DayOfMonthNames(x, new List(start2, (builder.names.length - start2) >>> 0));
}

/** Missing names are taken from `fallback`. */
export function builderDayPeriods(builder: Pinned<Builder>, path: Bytes, fallback: Lasting<u32[]>): Lasting<u32[]> {
  const names: Lasting<u32[]> = copied10U32(fallback);
  const x: Lasting<[Bytes, Bytes][]> | null = calendarDataStrings(builder.data, path);
  const all: Lasting<Lasting<[Bytes, Bytes][]>[]> = x !== null ? [x] : [];
  for (const part of all) {
    for (const item of part) {
      const key: Bytes = item[0];
      const name: Bytes = item[1];
      const period: usize | null = positionFrom(0, 10, i => isSame(DAY_PERIOD_KEYS_AT_HAND[i], key));
      if (period !== null) {
        const start = builder.names.length;
        for (const item2 of [name] as const) {
          builder.names.push(item2);
        }
        const value = new List(start, (builder.names.length - start) >>> 0).start;
        if (period < 10) names[period] = value;
      }
    }
  }
  return copied10U32(names);
}

export function builderEras(builder: Pinned<Builder>, calendarType: Bytes, calendars: Pinned<UResourceBundle>): WidthsList {
  let result: EraRules | ThrownUErrorCode;
  try {
    result = eraRulesLoad(calendarType, false);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let rules: EraRules | ThrownUErrorCode;
  if (result instanceof ThrownUErrorCode && result.error === 2) {
    let result2: EraRules | ThrownUErrorCode;
    try {
      result2 = eraRulesLoad(GREGORIAN, false);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    rules = result2;
  } else {
    rules = result;
  }
  if (rules instanceof ThrownUErrorCode && rules.error === 2) return widthsDefault_List();
  const result2 = rules as EraRules | ThrownUErrorCode;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  const abbreviated = erasOfWidth(builder, BYTES_ERAS_2F_ABBREVIATED, calendars, result2);
  if (abbreviated.start === 0xffffffff) return widthsDefault_List();
  const orAbbreviated = (path: Bytes): List => {
    const x = erasOfWidth(builder, path, calendars, result2);
    return x.start !== 0xffffffff ? x : abbreviated;
  };
  return new WidthsList(orAbbreviated(BYTES_ERAS_2F_WIDE), abbreviated, orAbbreviated(BYTES_ERAS_2F_NARROW));
}

export function dateFormatSymbolsLoad(locale: LocidStorage, calendarType: CalendarType): DateFormatSymbols {
  const calendarType2 = calendarTypeName(calendarType);
  const x2: Bytes = localeGetBaseName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  const calendars = pinned(uResourceBundleGetByKey(bundle, BYTES_CALENDAR));
  const builder = pinned(new Builder(calendarDataDefault(), new Vec<Bytes>(), false));
  calendarDataLoadCalendars(builder.data, calendarType2, calendars);
  const amPm = loadOptional(builder, BYTES_AMPMMARKERSABBR);
  const dayPeriods: Lasting<u32[]> = builderDayPeriods(builder, BYTES_DAYPERIOD_2F_FORMAT_2F_ABBREVIATED, [
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
    dtfmtsymNameDefault(),
  ]);
  const x: [ContextsWidthsList, ContextsList] = builderWeekdays(builder);
  const weekdays = x[0];
  const shortWeekdays = x[1];
  const x4 = builderEras(builder, calendarType2, calendars);
  const x5 = builderMonths(builder);
  const self = loadOptional(builder, BYTES_AMPMMARKERS);
  const x3 = self.start !== 0xffffffff ? self : amPm;
  const self2 = loadOptional(builder, BYTES_AMPMMARKERSNARROW);
  const amPm2 = new WidthsList(x3, amPm, self2.start !== 0xffffffff ? self2 : amPm);
  const dayPeriods2 = pinned(
    new WidthsDtfmtsymNames10(
      builderDayPeriods(builder, BYTES_DAYPERIOD_2F_FORMAT_2F_WIDE, dayPeriods).slice(),
      dayPeriods.slice(),
      builderDayPeriods(builder, BYTES_DAYPERIOD_2F_FORMAT_2F_NARROW, dayPeriods).slice(),
    ),
  );
  const leapMonthPatterns: LeapMonthPatterns | null = builderLeapMonthPatterns(builder);
  const yearNames = loadOptional(builder, BYTES_CYCLICNAMESETS_2F_YEARS_2F_FORMAT_2F_AB);
  const quarters = builderQuarters(builder);
  const dayOfMonthNames = builderDayOfMonthNames(builder);
  const symbols = pinned(
    new DateFormatSymbols(
      new Vec<[u32, u32]>(),
      new Vec<u16>(),
      x4,
      x5,
      weekdays,
      amPm2,
      dayPeriods2.moved(),
      leapMonthPatterns,
      yearNames,
      shortWeekdays,
      quarters,
      dayOfMonthNames,
    ),
  );
  const all: Lasting<Bytes[]> = builder.names.all();
  let sum: usize = 0;
  for (const item of all) {
    sum = saturatingAddUsize(sum, Math.trunc(item.length / 2));
  }
  symbols.units.become(roomy<u16>(sum));
  const all2: Lasting<Bytes[]> = builder.names.all();
  const all3 = pinned(new Vec<[u32, u32]>());
  all3.reserve(0 + all2.length);
  for (const item of all2) {
    const start = symbols.units.length;
    const to = Math.trunc(item.length / 2);
    for (let i = 0; i < to; i++) {
      symbols.units.push(load16(item, i * 2));
    }
    all3.push([start, symbols.units.length]);
  }
  symbols.names.become(all3);
  return symbols.moved();
}

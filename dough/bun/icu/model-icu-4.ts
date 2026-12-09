// Made by tools/from-rust/bun.sh.
import { floatOf, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { numberMax, numberMin } from "../rust/formatting.ts";
import { bytesIn, ofUnits, unitsIn } from "../rust/icu.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { UFIELD_CATEGORY_DATE, U_INVALID_STATE_ERROR, U_MILLIS_PER_SECOND } from "./constants-3.ts";
import { Attribute, Calendar, CalendarField } from "./records.ts";
import { DtitvfmtFields, DtptngenFields, FieldPositionIteratorHandler, Formatted, FormattedDateInterval } from "./records-3.ts";
import { HashMapU16sMetaZonePeriods } from "./records-4.ts";
import { LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { MetaZonePeriod } from "./records-7.ts";
import { SimpleDateFormat, SinkState } from "./records-9.ts";
import { TimeZoneKind, TimeZoneRule, TimeZoneTransition } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode, WritableAlias, Zone, ZoneIdKind } from "./records-11.ts";
import { UNKNOWN_ZONE_ID } from "./tables-5.ts";
import { BOGUS, PERIODS } from "./tables-6.ts";
import { FormattedDateIntervalAsFormattedValue } from "./behind.ts";
import { WritableAliasAsTextBuf } from "./behind-2.ts";
import { cloneCalendar } from "./members.ts";
import { constrainedFieldPositionDefault } from "./icu-i18n-formattedvalue.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { writableAliasAsMutSlice } from "./icu-common-sink.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { olsonTimeZoneGetNextTransition, olsonTimeZoneGetPreviousTransition } from "./icu-i18n-olsontz.ts";
import { getCanonicalCldrId } from "./icu-i18n-zonemeta.ts";
import { loadMetaZonePeriods } from "./icu-i18n-zonemeta-2.ts";
import { localeInit } from "./icu-common-locid.ts";
import { createSystemTimeZone, customId, timeZoneGetOffset, zoneIdDeref } from "./icu-i18n-timezone.ts";
import { parseCustomId } from "./icu-i18n-timezone-2.ts";
import { icuFormatted } from "./model-icu.ts";
import { staticMapWithReserved_U16sMetaZonePeriodsMetaZonePeriodsAndOptionU1lzu3c } from "./icu-common-static-map.ts";
import {
  simpleDateFormatCheckSupports,
  simpleDateFormatFormat,
  simpleDateFormatWithPattern,
  simpleDateFormatWithStyles,
} from "./icu-i18n-smpdtfmt-2.ts";
import { dateIntervalFormatCreateInstance } from "./icu-i18n-dtitvfmt-3.ts";
import { dateIntervalFormatFormatCalendarsToValue, dateIntervalFormatFormatToValue } from "./icu-i18n-dtitvfmt-4.ts";
import {
  calendarComplete,
  calendarGet,
  calendarSetGregorianChange,
  calendarSetTime,
  sharedCalendarDerefMut,
} from "./icu-i18n-calendar-2.ts";
import { deferOom_MetaZonePeriods } from "./icu-common-memory.ts";
import { hashMapInsert_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { dtptngenFieldsFieldDisplayName, dtptngenFieldsGetBestPattern, getSkeleton } from "./icu-i18n-dtptngen.ts";
import { newDateTimePatternGenerator } from "./icu-i18n-dtptngen-3.ts";

/** The offset, since when and until when it holds under the same name */
export function periodInZone(given: Pinned<Zone>, time: number): [number, number, number] | null {
  "use gate";
  const it = given.it;
  let result: TimeZoneRule | null;
  try {
    result = timeZoneGetOffset(it, time, false);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const rule = result;
  let x: TimeZoneTransition | null;
  if (it.kind === TimeZoneKind.Fixed) {
    x = null;
  } else {
    const zone = it.value;
    x = olsonTimeZoneGetPreviousTransition(zone, time, true);
  }
  const x2: TimeZoneTransition | null = x;
  const x3: number = floatOf(0xfff0000000000000n);
  let since: number = x2 !== null ? x2.time : x3;
  const x5 = it as TimeZone;
  let x4: TimeZoneTransition | null;
  if (x5.kind === TimeZoneKind.Fixed) {
    x4 = null;
  } else {
    const zone = x5.value;
    x4 = olsonTimeZoneGetNextTransition(zone, time);
  }
  const x6: number = floatOf(0x7ff0000000000000n);
  let until: number = x4 !== null ? x4.time : x6;
  const x8 = it as TimeZone;
  let x7: Lasting<u16[]> | null;
  if (x8.kind === TimeZoneKind.Olson) {
    const zone = x8.value;
    x7 = zone.canonicalId;
  } else {
    const id = x8.id;
    let result2: Lasting<u16[]> | null;
    try {
      result2 = getCanonicalCldrId(zoneIdDeref(id));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    const result22: Lasting<u16[]> | null = result2;
    x7 = result22;
  }
  const x72: Lasting<u16[]> | null = x7;
  let x9: Lasting<MetaZonePeriod[]> | null;
  if (x72 !== null) {
    let state: u32 = 0;
    state = Math.imul((state ^ x72.length) >>> 0, 0x1000193) >>> 0;
    for (const item of x72) {
      state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
    }
    const x10: usize | null = placesFind_Fn(PERIODS.places, u64(state), (i: usize): boolean =>
      isSameList<u16>(x72, PERIODS.keys.room[i], (x, y) => x === y),
    );
    let x11: Lasting<MetaZonePeriod[]> | null;
    if (x10 !== null) {
      x11 = PERIODS.values.room[x10];
    } else {
      const f = (): Lasting<MetaZonePeriod[]> | null => {
        let result2: Pinned<Vec<MetaZonePeriod>> | null;
        try {
          const x12: Pinned<Vec<MetaZonePeriod>> | null = loadMetaZonePeriods(x72);
          if (x12 === null) return null;
          result2 = x12;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = null;
        }
        const result22: Pinned<Vec<MetaZonePeriod>> | null = result2;
        if (result22 === null) return null;
        const periods = result22;
        let result3: Lasting<MetaZonePeriod[]> | ThrownUErrorCode;
        try {
          let result4: [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null] | ThrownUErrorCode;
          try {
            result4 = staticMapWithReserved_U16sMetaZonePeriodsMetaZonePeriodsAndOptionU1lzu3c(
              PERIODS,
              (
                map: Pinned<HashMapU16sMetaZonePeriods>,
              ): [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null] => {
                let state2: u32 = 0;
                state2 = Math.imul((state2 ^ x72.length) >>> 0, 0x1000193) >>> 0;
                for (const item of x72) {
                  state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
                }
                const x13: usize | null = placesFind_Fn(map.places, u64(state2), (i: usize): boolean =>
                  isSameList<u16>(x72, map.keys.room[i], (x, y) => x === y),
                );
                if (x13 !== null) {
                  const found: Lasting<MetaZonePeriod[]> = map.values.room[x13];
                  return [found, [x72, (): Lasting<MetaZonePeriod[]> => periods.all()]];
                }
                const finish = (): Lasting<MetaZonePeriod[]> => periods.all();
                const value: Lasting<MetaZonePeriod[]> = finish();
                const key: Lasting<u16[]> = x72 as Lasting<u16[]>;
                hashMapInsert_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(map, key, value);
                return [value, null];
              },
            );
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result4 = e;
          }
          const result42: [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null] | ThrownUErrorCode =
            result4;
          if (result42 instanceof ThrownUErrorCode) throw result42;
          result3 = result42[0];
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        const result32: Lasting<MetaZonePeriod[]> | ThrownUErrorCode = result3;
        return deferOom_MetaZonePeriods(result32);
      };
      x11 = f();
    }
    x9 = x11;
  } else {
    x9 = null;
  }
  const all: Lasting<MetaZonePeriod[]> = x9 !== null ? x9 : [];
  for (const period of all) {
    const all2: Lasting<number[]> = [period.from, period.to];
    for (const limit of all2) {
      if (limit <= time) {
        since = numberMax(+since, +limit);
      } else {
        until = numberMin(+until, +limit);
      }
    }
  }
  return [((rule.rawOffset + rule.dstSavings) | 0) as number, since, until];
}

export function openPatterns(id: string): Pinned<DtptngenFields> | null {
  "use gate";
  let result: Pinned<DtptngenFields> | null;
  try {
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    result = newDateTimePatternGenerator(x, true);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

export function bestPattern(it: Pinned<DtptngenFields>, skeleton: string, options: i32): string | null {
  "use gate";
  let result: Pinned<Vec<u16>> | null;
  try {
    result = pinned(dtptngenFieldsGetBestPattern(it, unitsIn(skeleton), options));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return ofUnits(result.all());
}

export function skeletonOf(pattern: string): string | null {
  "use gate";
  let result: Pinned<Vec<u16>> | null;
  try {
    result = pinned(getSkeleton(unitsIn(pattern)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return ofUnits(result.all());
}

export function nameOfField(it: Pinned<DtptngenFields>, field: usize, width: usize): string | null {
  "use gate";
  const x: Lasting<u16[]> | null = dtptngenFieldsFieldDisplayName(it, field, width);
  return x !== null ? ofUnits(x) : null;
}

/** The styles go from 0 for full to 3 for short. */
export function patternOfStyles(time: usize | null, date: usize | null, id: string, of: string): string | null {
  "use gate";
  let result: Pinned<SimpleDateFormat> | null;
  try {
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    const all: Lasting<u16[]> = unitsIn(of);
    const custom = (given: [boolean, i32]): TimeZone => {
      const isNegative = given[0];
      const seconds = given[1];
      return {
        kind: TimeZoneKind.Fixed,
        id: customId(isNegative, seconds),
        rawOffset: Math.imul(isNegative ? 0 - seconds : seconds, U_MILLIS_PER_SECOND) | 0,
      };
    };
    let result2: TimeZone;
    try {
      const x2 = pinned(createSystemTimeZone(all));
      result2 = { kind: TimeZoneKind.Olson, value: x2 };
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      const x2: [boolean, i32] | null = parseCustomId(all);
      result2 =
        x2 !== null ? custom(x2) : { kind: TimeZoneKind.Fixed, id: { kind: ZoneIdKind.Static, value: UNKNOWN_ZONE_ID }, rawOffset: 0 };
    }
    result = pinned(simpleDateFormatWithStyles(time, date, x, result2));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return !result.patternIsLost ? ofUnits(result.pattern.all()) : null;
}

export function openDates(pattern: string, id: string, of: string): Pinned<SimpleDateFormat> | null {
  "use gate";
  let result: Pinned<SimpleDateFormat> | null;
  try {
    const all2: Lasting<u16[]> = unitsIn(pattern);
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    const all: Lasting<u16[]> = unitsIn(of);
    const custom = (given: [boolean, i32]): TimeZone => {
      const isNegative = given[0];
      const seconds = given[1];
      return {
        kind: TimeZoneKind.Fixed,
        id: customId(isNegative, seconds),
        rawOffset: Math.imul(isNegative ? 0 - seconds : seconds, U_MILLIS_PER_SECOND) | 0,
      };
    };
    let result2: TimeZone;
    try {
      const x2 = pinned(createSystemTimeZone(all));
      result2 = { kind: TimeZoneKind.Olson, value: x2 };
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      const x2: [boolean, i32] | null = parseCustomId(all);
      result2 =
        x2 !== null ? custom(x2) : { kind: TimeZoneKind.Fixed, id: { kind: ZoneIdKind.Static, value: UNKNOWN_ZONE_ID }, rawOffset: 0 };
    }
    result = pinned(simpleDateFormatWithPattern(all2, x, result2));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const it = result;
  let result2: true | ThrownUErrorCode;
  try {
    calendarSetGregorianChange(sharedCalendarDerefMut(it.calendar), -8700000000000000);
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  return it;
}

export function formatDate(it: Pinned<SimpleDateFormat>, time: number, hasSpans: boolean): Formatted | null {
  "use gate";
  let result: true | null;
  try {
    simpleDateFormatCheckSupports(it, time);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const all: Lasting<u16[]> = [];
  const text = pinned(new WritableAlias(all, Math.min(0, 0), new Vec<u16>(), SinkState.Buffer));
  const handler = pinned(new FieldPositionIteratorHandler(new Vec<Attribute>(), UFIELD_CATEGORY_DATE));
  let result2: true | ThrownUErrorCode;
  try {
    simpleDateFormatFormat(it, time, new WritableAliasAsTextBuf(text), hasSpans ? handler : null);
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  let result3: boolean;
  try {
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result3 = false;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = hasSpans || e.error === U_INVALID_STATE_ERROR;
  }
  if (result3) return null;
  const spans = pinned(new Vec<i32>());
  let result4: Pinned<Vec<Attribute>> | null;
  try {
    result4 = handler.attributes;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result4 = null;
  }
  if (result4 === null) return null;
  const all2: Lasting<Attribute[]> = result4.all();
  for (const each of all2) {
    spans.pushAll(each.category, each.field, each.start, each.limit);
  }
  return new Formatted(ofUnits(writableAliasAsMutSlice(text)), spans);
}

/** Counted on through all eras */
export function yearAt(it: Pinned<SimpleDateFormat>, time: number): i32 | null {
  "use gate";
  const x: Pinned<Calendar> | null = it.calendar.complete;
  const x2: Pinned<Calendar> | null = x !== null ? x : it.calendar.timed;
  const calendar = x2 ?? it.calendar.base;
  const calendar2 = pinned(cloneCalendar(calendar));
  let result: true | null;
  try {
    calendarSetTime(calendar2, time);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  let result2: i32 | null;
  try {
    result2 = calendarGet(calendar2, CalendarField.ExtendedYear);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

export function openIntervals(skeleton: string, id: string, of: string): Pinned<DtitvfmtFields> | null {
  "use gate";
  let result: Pinned<DtitvfmtFields> | null;
  try {
    const all2: Lasting<u16[]> = unitsIn(skeleton);
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    const all: Lasting<u16[]> = unitsIn(of);
    const custom = (given: [boolean, i32]): TimeZone => {
      const isNegative = given[0];
      const seconds = given[1];
      return {
        kind: TimeZoneKind.Fixed,
        id: customId(isNegative, seconds),
        rawOffset: Math.imul(isNegative ? 0 - seconds : seconds, U_MILLIS_PER_SECOND) | 0,
      };
    };
    let result2: TimeZone;
    try {
      const x2 = pinned(createSystemTimeZone(all));
      result2 = { kind: TimeZoneKind.Olson, value: x2 };
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      const x2: [boolean, i32] | null = parseCustomId(all);
      result2 =
        x2 !== null ? custom(x2) : { kind: TimeZoneKind.Fixed, id: { kind: ZoneIdKind.Static, value: UNKNOWN_ZONE_ID }, rawOffset: 0 };
    }
    result = dateIntervalFormatCreateInstance(all2, x, result2);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

/** By the calendar of `dates`, if that is given */
export function formatInterval(
  it: Pinned<DtitvfmtFields>,
  dates: Pinned<SimpleDateFormat> | null,
  from: number,
  to: number,
): Formatted | null {
  "use gate";
  const at = (time: number, calendar: Pinned<Calendar>): Pinned<Calendar> => {
    const it2 = pinned(cloneCalendar(calendar));
    calendarSetTime(it2, time);
    calendarComplete(it2);
    return it2;
  };
  let value: Pinned<FormattedDateInterval> | ThrownUErrorCode;
  if (dates !== null) {
    let result: Pinned<FormattedDateInterval> | ThrownUErrorCode;
    try {
      let result2: Pinned<Calendar> | null;
      try {
        const x: Pinned<Calendar> | null = dates.calendar.complete;
        const x2: Pinned<Calendar> | null = x !== null ? x : dates.calendar.timed;
        result2 = at(from, x2 ?? dates.calendar.base);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = null;
      }
      if (result2 === null) return null;
      let result3: Pinned<Calendar> | null;
      try {
        const x: Pinned<Calendar> | null = dates.calendar.complete;
        const x2: Pinned<Calendar> | null = x !== null ? x : dates.calendar.timed;
        result3 = at(to, x2 ?? dates.calendar.base);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = null;
      }
      if (result3 === null) return null;
      result = pinned(dateIntervalFormatFormatCalendarsToValue(it, result2, result3));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    value = result;
  } else {
    let result: Pinned<FormattedDateInterval> | ThrownUErrorCode;
    try {
      result = pinned(dateIntervalFormatFormatToValue(it, from, to));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    value = result;
  }
  let result: Pinned<FormattedDateInterval> | null;
  try {
    if (value instanceof ThrownUErrorCode) throw value;
    result = value;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return icuFormatted(new FormattedDateIntervalAsFormattedValue(result), pinned(constrainedFieldPositionDefault()), true);
}

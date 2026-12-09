// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, i64, int, rawEquals, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { filled, pinned } from "../rust/vec.ts";
import { checkedAddI32, i32OfFloat } from "../rust/integers.ts";
import { eqIgnoreAsciiCase, numberClamp } from "../rust/formatting.ts";
import { remEuclidI32 } from "../rust/rare.ts";
import { timeForIcu, variableForIcu } from "../rust/icu.ts";
import { CALENDAR_UNSET, EPOCH_START_AS_JULIAN_DAY, INDIAN_ERA_START, INTERNALLY_SET } from "./constants.ts";
import { UCAL_MONDAY, UCAL_WEEKDAY, UCAL_WEEKEND, UCAL_WEEKEND_CEASE, UCAL_WEEKEND_ONSET } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_MILLIS_PER_SECOND, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { Calendar, CalendarField, CalendarFields } from "./records.ts";
import { CalendarType } from "./records-2.ts";
import { EraRules } from "./records-3.ts";
import { LocaleData, MapEntryVecU8ResultArcLocaleDataUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcLocaleDataUErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcLocaleDataUErrorCode, MapVacantEntryVecU8ResultArcLocaleDataUErrorCode } from "./records-6.ts";
import { SharedCalendar, SmallChars } from "./records-9.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode, WeekData } from "./records-11.ts";
import { BYTES_0, BYTES_FW, BYTES_JAPANESE } from "./literals.ts";
import { BYTES_RG, BYTES_TRUE } from "./literals-2.ts";
import { CUTOVER_PAPAL, MAX_MILLIS, MIN_MILLIS } from "./tables-3.ts";
import { CALENDAR_DATE_FIELDS, ICU_I18N_CALENDAR_FOR_LOCALE_CACHE, JAPANESE_ERAS_RULES, JAPANESE_ERAS___Z } from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { cloneCalendar } from "./members.ts";
import { cecalComputeFields, cecalMonthStart, cecalYearLength } from "./icu-i18n-cecal.ts";
import { dayAndMillis, gregoFieldsDefault, gregoIsLeapYear, julianDayToFields } from "./icu-i18n-gregoimp.ts";
import { hebrwcalComputeFields, hebrwcalMonthStart, hebrwcalYearLength } from "./icu-i18n-hebrwcal.ts";
import { persncalComputeFields, persncalIsLeapYear, persncalMonthStart } from "./icu-i18n-persncal.ts";
import {
  computeBuddhistFields,
  computeJapaneseFields,
  computeRocFields,
  cutoverIsLeapYear,
  cutoverJulianDayOf,
  gregocalComputeFields,
  newCutover,
} from "./icu-i18n-gregocal.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_EraRulesFn } from "./icu-common-umutex.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { indiancalComputeFields, indiancalMonthStart } from "./icu-i18n-indiancal.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { preloadedZoneId, timeZoneGetOffset } from "./icu-i18n-timezone.ts";
import { astronomerOf } from "./icu-i18n-chnsecal.ts";
import { astronomerMonthStart, chnsecalComputeFields, chnsecalYearLength } from "./icu-i18n-chnsecal-2.ts";
import { calendarTypeForLocaleId, weekDataLoad } from "./icu-i18n-calendar.ts";
import { calendarComputeTime } from "./icu-i18n-calendar-3.ts";
import {
  civilComputeFields,
  islamcalComputeFields,
  islamcalMonthStart,
  islamcalYearLength,
  relatedYear,
  umalquraComputeFields,
  umalquraYearLength,
} from "./icu-i18n-islamcal.ts";
import { eraRulesLoad } from "./model-bun-icu-i18n.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function localeDataLoad(locale: LocidStorage): LocaleData {
  preloadedZoneId();
  const calendarType = calendarTypeForLocaleId(localeGetName(locale));
  let week: WeekData = weekDataLoad(locale);
  if (calendarType === CalendarType.Iso8601) {
    const lacks = (keyword: Bytes): boolean => {
      let result: Pinned<Buf> | ThrownUErrorCode;
      try {
        const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
        const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
        ulocimpGetKeywordValueTo(localeGetName(locale), keyword, sink);
        let x2: Pinned<Buf>;
        if (chars2.len <= 64) {
          x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
        } else {
          const result2 = chars2.heap;
          if (result2 instanceof ThrownUErrorCode) throw result2;
          x2 = result2;
        }
        const x22: Pinned<Buf> = x2;
        result = x22;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: Pinned<Buf> | ThrownUErrorCode = result;
      return !(result2 instanceof ThrownUErrorCode) && result2.length === 0;
    };
    if (lacks(BYTES_FW) && lacks(BYTES_RG)) week = week.withFirstDayOfWeek(UCAL_MONDAY);
    week = week.withMinimalDaysInFirstWeek(4);
  } else if (calendarType === CalendarType.Japanese) {
    onceBoxGetOrInitCachingErr_EraRulesFn(JAPANESE_ERAS_RULES, (): EraRules => {
      const setting: Bytes = variableForIcu(JAPANESE_ERAS___Z) ?? NOTHING;
      return eraRulesLoad(BYTES_JAPANESE, eqIgnoreAsciiCase(setting, BYTES_TRUE));
    });
  }
  return new LocaleData(calendarType, week);
}

export function checkedF64ToI32(value: number): i32 {
  "use inline";
  if (value >= (-0x80000000 as number) && value <= (0x7fffffff as number)) return i32OfFloat(value);
  throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
}

export function calendarFieldsDefault(): CalendarFields {
  "use inline";
  return new CalendarFields(new Array<i32>(24).fill(0), new Array<i8>(24).fill(0), gregoFieldsDefault());
}

export function sharedCalendarSettle(sharedCalendar: Pinned<SharedCalendar>): void {
  "use noinline";
  const old = sharedCalendar.timed;
  sharedCalendar.timed = null as Pinned<Calendar> | null;
  if (old !== null) sharedCalendar.base.become(old);
  const old2 = sharedCalendar.complete;
  sharedCalendar.complete = null as Pinned<Calendar> | null;
  if (old2 !== null) {
    sharedCalendar.base.become(old2);
    return;
  }
}

export function sharedCalendarDerefMut(sharedCalendar: Pinned<SharedCalendar>): Pinned<Calendar> {
  "use inline";
  if (sharedCalendar.complete !== null || sharedCalendar.timed !== null) sharedCalendarSettle(sharedCalendar);
  return sharedCalendar.base;
}

/** Returns the Julian day of `day` in `month`, or in the year if `month` is `None`. */
export function calendarJulianDayOf(calendar: Pinned<Calendar>, eyear: i32, month: i32 | null, day: i32): i32 {
  const isDayOfYear = month === null;
  const month2 = month ?? 0;
  let holds: boolean = !isDayOfYear;
  if (holds) {
    let x: i32;
    if (CalendarField.IsLeapMonth < 24) {
      const value = calendar.fields.values[CalendarField.IsLeapMonth];
      x = value;
    } else {
      x = 0;
    }
    holds = x !== 0;
  }
  const isLeapMonth = holds;
  const x = calendar.calendarType;
  let dayBeforeMonth: i64;
  switch (x) {
    case CalendarType.Gregorian:
    case CalendarType.Buddhist:
    case CalendarType.Roc:
    case CalendarType.Japanese:
    case CalendarType.Iso8601: {
      return cutoverJulianDayOf(calendar.cutover, eyear, month2, day, isDayOfYear);
    }
    case CalendarType.Coptic:
    case CalendarType.Ethiopic:
    case CalendarType.EthiopicAmeteAlem: {
      dayBeforeMonth = cecalMonthStart(calendar, eyear, month2);
      break;
    }
    case CalendarType.Hebrew: {
      dayBeforeMonth = hebrwcalMonthStart(eyear, month2);
      break;
    }
    case CalendarType.Indian: {
      dayBeforeMonth = indiancalMonthStart(eyear, month2);
      break;
    }
    case CalendarType.Islamic:
    case CalendarType.IslamicRgsa: {
      throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
    }
    case CalendarType.IslamicCivil:
    case CalendarType.IslamicTbla:
    case CalendarType.IslamicUmalqura: {
      dayBeforeMonth = islamcalMonthStart(calendar, eyear, month2);
      break;
    }
    case CalendarType.Persian: {
      dayBeforeMonth = persncalMonthStart(eyear, month2);
      break;
    }
    default: {
      const room = pinned(astronomerOf(calendar));
      dayBeforeMonth = i64(astronomerMonthStart(room, eyear, month2, isLeapMonth));
      break;
    }
  }
  const x2: i32 | null = checkedAddI32(day, int(dayBeforeMonth & 0xffffffffn) | 0);
  if (x2 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return x2;
}

export function calendarYearLength(calendar: Pinned<Calendar>, eyear: i32): i32 {
  const x2 = calendar.calendarType;
  let x: i32;
  switch (x2) {
    case CalendarType.Gregorian:
    case CalendarType.Buddhist:
    case CalendarType.Roc:
    case CalendarType.Japanese:
    case CalendarType.Iso8601: {
      x = 365 + bitOf(cutoverIsLeapYear(calendar.cutover, eyear));
      break;
    }
    case CalendarType.Coptic:
    case CalendarType.Ethiopic:
    case CalendarType.EthiopicAmeteAlem: {
      x = cecalYearLength(eyear);
      break;
    }
    case CalendarType.Hebrew: {
      x = hebrwcalYearLength(eyear);
      break;
    }
    case CalendarType.Indian: {
      x = (335 + (gregoIsLeapYear((eyear + INDIAN_ERA_START) | 0) ? 31 : 30)) | 0;
      break;
    }
    case CalendarType.Islamic:
    case CalendarType.IslamicRgsa: {
      x = islamcalYearLength(eyear);
      break;
    }
    case CalendarType.IslamicCivil:
    case CalendarType.IslamicTbla: {
      x = 354 + bitOf(remEuclidI32(((Math.imul(eyear, 11) | 0) + 14) | 0, 30) < 11);
      break;
    }
    case CalendarType.IslamicUmalqura: {
      x = umalquraYearLength(eyear);
      break;
    }
    case CalendarType.Persian: {
      x = 365 + bitOf(persncalIsLeapYear(eyear));
      break;
    }
    default: {
      x = chnsecalYearLength(calendar, eyear);
      break;
    }
  }
  return x;
}

/** Sets the era, the years, the months, the day of the month and the day of the year. */
export function calendarComputeDateFields(calendar: Pinned<Calendar>, julianDay: i32): void {
  const x = calendar.calendarType;
  switch (x) {
    case CalendarType.Gregorian:
    case CalendarType.Iso8601: {
      gregocalComputeFields(calendar, julianDay);
      break;
    }
    case CalendarType.Buddhist: {
      computeBuddhistFields(calendar, julianDay);
      break;
    }
    case CalendarType.Roc: {
      computeRocFields(calendar, julianDay);
      break;
    }
    case CalendarType.Japanese: {
      computeJapaneseFields(calendar, julianDay);
      break;
    }
    case CalendarType.Coptic:
    case CalendarType.Ethiopic:
    case CalendarType.EthiopicAmeteAlem: {
      cecalComputeFields(calendar, julianDay);
      break;
    }
    case CalendarType.Hebrew: {
      hebrwcalComputeFields(calendar, julianDay);
      break;
    }
    case CalendarType.Indian: {
      indiancalComputeFields(calendar, julianDay);
      break;
    }
    case CalendarType.Islamic:
    case CalendarType.IslamicRgsa: {
      islamcalComputeFields(calendar, julianDay);
      break;
    }
    case CalendarType.IslamicCivil:
    case CalendarType.IslamicTbla: {
      civilComputeFields(calendar, julianDay);
      break;
    }
    case CalendarType.IslamicUmalqura: {
      umalquraComputeFields(calendar, julianDay);
      break;
    }
    case CalendarType.Persian: {
      persncalComputeFields(calendar, julianDay);
      break;
    }
    default: {
      chnsecalComputeFields(calendar, julianDay);
      break;
    }
  }
}

/** Returns the related Gregorian year. The fields must be computed. */
export function calendarRelatedYear(calendar: Pinned<Calendar>): i32 {
  let x: i32;
  if (CalendarField.ExtendedYear < 24) {
    const value = calendar.fields.values[CalendarField.ExtendedYear];
    x = value;
  } else {
    x = 0;
  }
  const x2 = calendar.calendarType;
  let difference: i32;
  switch (x2) {
    case CalendarType.Islamic:
    case CalendarType.IslamicCivil:
    case CalendarType.IslamicTbla:
    case CalendarType.IslamicUmalqura:
    case CalendarType.IslamicRgsa: {
      return relatedYear(x);
    }
    case CalendarType.Coptic: {
      difference = 284;
      break;
    }
    case CalendarType.Ethiopic:
    case CalendarType.EthiopicAmeteAlem: {
      difference = 8;
      break;
    }
    case CalendarType.Hebrew: {
      difference = -3760;
      break;
    }
    case CalendarType.Indian: {
      difference = 79;
      break;
    }
    case CalendarType.Persian: {
      difference = 622;
      break;
    }
    default: {
      difference = 0;
    }
  }
  const x3: i32 | null = checkedAddI32(x, difference);
  if (x3 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return x3;
}

export function calendarSetGregorianChange(calendar: Pinned<Calendar>, date: number): void {
  const x2 = calendar.calendarType;
  if (!(x2 === CalendarType.Gregorian || x2 === CalendarType.Iso8601)) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const work = pinned(cloneCalendar(calendar));
  work.cutover = CUTOVER_PAPAL;
  calendarSetTime(work, date);
  calendar.cutover = newCutover(date, calendarGet(work, CalendarField.ExtendedYear));
  calendar.areFieldsSet = false as boolean;
}

export function calendarForLocale(zone: TimeZone | null, locale: LocidStorage): Calendar {
  const result: Bytes = localeGetName(locale);
  let state: u32 = 0;
  const all = result.length === 0 ? BYTES_0 : result;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x: usize | null = placesFind_Fn(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.places, u64(state), (i: usize): boolean =>
    isSame(result.length === 0 ? BYTES_0 : result, ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.room[i].bytes()),
  );
  let x2: Pinned<LocaleData>;
  if (x !== null) {
    const result2 = ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.values.room[x];
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x2 = result2;
  } else {
    let result2: Pinned<LocaleData> | ThrownUErrorCode;
    try {
      const x3 = pinned(localeDataLoad(locale));
      result2 = x3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.length >= 1000) {
      placesClear(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.places);
      ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.length = 0;
      ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.values.length = 0;
    }
    const key = pinned(Buf.of(result.length === 0 ? BYTES_0 : result));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, key.bytes());
    state2 = lent2.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.places, hash, (i: usize): boolean =>
      isSame(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.room[i].bytes(), key.bytes()),
    );
    const x5: MapEntryVecU8ResultArcLocaleDataUErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcLocaleDataUErrorCode(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE, at),
          }
        : {
            kind: MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcLocaleDataUErrorCode(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE, hash, key),
          };
    let x4: Pinned<LocaleData> | ThrownUErrorCode | null;
    if (x5.kind === MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Occupied) {
      const it = x5.value;
      let result3: Pinned<LocaleData> | ThrownUErrorCode;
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
  return new Calendar(
    calendarFieldsDefault(),
    timeForIcu(),
    zone !== null ? zone : null,
    x2.week,
    CUTOVER_PAPAL,
    x2.calendarType,
    true,
    false,
  );
}

export function calendarTime(calendar: Pinned<Calendar>): number {
  "use inline";
  if (!calendar.isTimeSet) {
    calendar.time = calendarComputeTime(calendar);
    calendar.isTimeSet = true as boolean;
  }
  return calendar.time;
}

export function calendarSetTime(calendar: Pinned<Calendar>, millis: number): void {
  if (!rawEquals(millis, millis)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  calendarClear(calendar);
  calendar.time = numberClamp(+millis, +MIN_MILLIS, +MAX_MILLIS);
  calendar.isTimeSet = true as boolean;
}

export function calendarGet(calendar: Pinned<Calendar>, field: CalendarField): i32 {
  "use inline";
  calendarComplete(calendar);
  let x: i32;
  if (field < 24) {
    const value = calendar.fields.values[field];
    x = value;
  } else {
    x = 0;
  }
  return x;
}

export function calendarClear(calendar: Pinned<Calendar>): void {
  "use inline";
  copyOver(calendar.fields.values, 0, filled<i32>(24, 0));
  copyOver(calendar.fields.stamps, 0, filled<i8>(24, CALENDAR_UNSET));
  calendar.isTimeSet = false as boolean;
  calendar.areFieldsSet = false as boolean;
}

export function calendarComplete(calendar: Pinned<Calendar>): void {
  "use inline";
  if (!calendar.areFieldsSet) {
    calendarTime(calendar);
    calendarComputeFields(calendar);
    calendar.areFieldsSet = true as boolean;
  }
}

export function calendarShareTimeZoneOf(calendar: Pinned<Calendar>, other: Pinned<Calendar>): void {
  "use inline";
  const x: TimeZone | null = other.zone;
  calendar.zone = x !== null ? x : null;
  calendar.areFieldsSet = false as boolean;
}

export function calendarDayOfWeekType(calendar: Pinned<Calendar>, day: i32): i32 {
  const onset = calendar.week.weekendOnset;
  const cease = calendar.week.weekendCease;
  const isOutside = onset <= cease ? day < onset || day > cease : day < onset && day > cease;
  if (isOutside) return UCAL_WEEKDAY;
  if (day === onset && !calendar.week.onsetIsWhole) return UCAL_WEEKEND_ONSET;
  if (day !== onset && day === cease && !calendar.week.ceaseIsWhole) return UCAL_WEEKEND_CEASE;
  return UCAL_WEEKEND;
}

/** Sets the era to 0 and both years to `year`. */
export function calendarSetDateFields(calendar: Pinned<Calendar>, year: i32, month: i32, day: i32, dayOfYear: i32): void {
  if (CalendarField.Era < 24) calendar.fields.values[CalendarField.Era] = 0;
  if (CalendarField.Era < 24) calendar.fields.stamps[CalendarField.Era] = INTERNALLY_SET;
  if (CalendarField.Year < 24) calendar.fields.values[CalendarField.Year] = year;
  if (CalendarField.Year < 24) calendar.fields.stamps[CalendarField.Year] = INTERNALLY_SET;
  if (CalendarField.ExtendedYear < 24) calendar.fields.values[CalendarField.ExtendedYear] = year;
  if (CalendarField.ExtendedYear < 24) calendar.fields.stamps[CalendarField.ExtendedYear] = INTERNALLY_SET;
  if (CalendarField.Month < 24) calendar.fields.values[CalendarField.Month] = month;
  if (CalendarField.Month < 24) calendar.fields.stamps[CalendarField.Month] = INTERNALLY_SET;
  if (CalendarField.Date < 24) calendar.fields.values[CalendarField.Date] = day;
  if (CalendarField.Date < 24) calendar.fields.stamps[CalendarField.Date] = INTERNALLY_SET;
  if (CalendarField.DayOfYear < 24) calendar.fields.values[CalendarField.DayOfYear] = dayOfYear;
  if (CalendarField.DayOfYear < 24) calendar.fields.stamps[CalendarField.DayOfYear] = INTERNALLY_SET;
}

export function calendarComputeFields(calendar: Pinned<Calendar>): void {
  const x: TimeZone | null = calendar.zone;
  if (x === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const offsets = timeZoneGetOffset(x, calendar.time, false);
  const localMillis: number = calendar.time + (((offsets.rawOffset + offsets.dstSavings) | 0) as number);
  copyOver(calendar.fields.stamps, 0, filled<i8>(24, INTERNALLY_SET));
  for (const field of CALENDAR_DATE_FIELDS) {
    if (field < 24) calendar.fields.stamps[field] = CALENDAR_UNSET;
  }
  const x2: [number, i32] = dayAndMillis(localMillis);
  const days: number = x2[0];
  const millisInDay = x2[1];
  const julianDay = checkedF64ToI32(days + (EPOCH_START_AS_JULIAN_DAY as number));
  if (CalendarField.JulianDay < 24) calendar.fields.values[CalendarField.JulianDay] = julianDay;
  calendar.fields.gregorianDate = julianDayToFields(julianDay);
  const value = calendar.fields.gregorianDate.dow;
  if (CalendarField.DayOfWeek < 24) calendar.fields.values[CalendarField.DayOfWeek] = value;
  calendarComputeDateFields(calendar, julianDay);
  calendarComputeWeekOfYear(calendar);
  const seconds = 0 + Math.trunc(millisInDay / U_MILLIS_PER_SECOND);
  const minutes = 0 + Math.trunc(seconds / 60);
  const hour = 0 + Math.trunc(minutes / 60);
  const amPm = 0 + Math.trunc(hour / 12);
  const value2 = 0 + (millisInDay % U_MILLIS_PER_SECOND);
  if (CalendarField.Millisecond < 24) calendar.fields.values[CalendarField.Millisecond] = value2;
  const value3 = (seconds - (Math.imul(60, minutes) | 0)) | 0;
  if (CalendarField.Second < 24) calendar.fields.values[CalendarField.Second] = value3;
  const value4 = (minutes - (Math.imul(60, hour) | 0)) | 0;
  if (CalendarField.Minute < 24) calendar.fields.values[CalendarField.Minute] = value4;
  if (CalendarField.HourOfDay < 24) calendar.fields.values[CalendarField.HourOfDay] = hour;
  if (CalendarField.AmPm < 24) calendar.fields.values[CalendarField.AmPm] = amPm;
  const value5 = (hour - (Math.imul(12, amPm) | 0)) | 0;
  if (CalendarField.Hour < 24) calendar.fields.values[CalendarField.Hour] = value5;
  const value6 = offsets.rawOffset;
  if (CalendarField.ZoneOffset < 24) calendar.fields.values[CalendarField.ZoneOffset] = value6;
  const value7 = offsets.dstSavings;
  if (CalendarField.DstOffset < 24) calendar.fields.values[CalendarField.DstOffset] = value7;
}

export function calendarComputeWeekOfYear(calendar: Pinned<Calendar>): void {
  const firstDay = calendar.week.firstDayOfWeek;
  const minimalDays = calendar.week.minimalDaysInFirstWeek;
  let x: i32;
  if (CalendarField.DayOfWeek < 24) {
    const value = calendar.fields.values[CalendarField.DayOfWeek];
    x = value;
  } else {
    x = 0;
  }
  const relDow = 0 + (((((x + 7) | 0) - firstDay) | 0) % 7);
  let x2: i32;
  if (CalendarField.ExtendedYear < 24) {
    const value = calendar.fields.values[CalendarField.ExtendedYear];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x3: i32;
  if (CalendarField.DayOfYear < 24) {
    const value = calendar.fields.values[CalendarField.DayOfYear];
    x3 = value;
  } else {
    x3 = 0;
  }
  let yearWoy: i32 = x2;
  const relDowJan1 = 0 + (((((((x + 7001) | 0) - firstDay) | 0) - x3) | 0) % 7);
  let weekOfYear: i32 = (0 + Math.trunc(((x3 + ((relDowJan1 - 1) | 0)) | 0) / 7) + bitOf(((7 - relDowJan1) | 0) >= minimalDays)) | 0;
  if (weekOfYear === 0) {
    yearWoy = (x2 - 1) | 0;
    weekOfYear = calendarWeekNumber(calendar, (x3 + calendarYearLength(calendar, yearWoy)) | 0);
  } else {
    const lastDoy = calendarYearLength(calendar, x2);
    if (x3 >= ((lastDoy - 5) | 0)) {
      const lastRelDow = remEuclidI32((((relDow + lastDoy) | 0) - x3) | 0, 7);
      if (((6 - lastRelDow) | 0) >= minimalDays && ((x3 + ((7 - relDow) | 0)) | 0) > lastDoy) {
        weekOfYear = 1;
        yearWoy = (x2 + 1) | 0;
      }
    }
  }
  const value = weekOfYear;
  if (CalendarField.WeekOfYear < 24) calendar.fields.values[CalendarField.WeekOfYear] = value;
  const value2 = yearWoy;
  if (CalendarField.YearWoy < 24) calendar.fields.values[CalendarField.YearWoy] = value2;
}

/** Returns the week of the calendar's day, given its number in a month or a year. 0 is before the first week. */
export function calendarWeekNumber(calendar: Pinned<Calendar>, dayOfPeriod: i32): i32 {
  let x: i32;
  if (CalendarField.DayOfWeek < 24) {
    const value = calendar.fields.values[CalendarField.DayOfWeek];
    x = value;
  } else {
    x = 0;
  }
  const periodStart = remEuclidI32((((((x - calendar.week.firstDayOfWeek) | 0) + 1) | 0) - dayOfPeriod) | 0, 7);
  return (
    (0 +
      Math.trunc(((dayOfPeriod + ((periodStart - 1) | 0)) | 0) / 7) +
      bitOf(((7 - periodStart) | 0) >= calendar.week.minimalDaysInFirstWeek)) |
    0
  );
}

/** Returns 1 for the first day of the week. */
export function calendarLocalDayOfWeek(calendar: Pinned<Calendar>): i32 {
  let x: i32;
  if (CalendarField.DayOfWeek < 24) {
    const value = calendar.fields.values[CalendarField.DayOfWeek];
    x = value;
  } else {
    x = 0;
  }
  return (0 + (((((x + 7) | 0) - calendar.week.firstDayOfWeek) | 0) % 7) + 1) | 0;
}

export function calendarMillisInDay(calendar: Pinned<Calendar>): i32 {
  const get = (field: CalendarField): i32 => {
    let x: i32;
    if (field < 24) {
      const value = calendar.fields.values[field];
      x = value;
    } else {
      x = 0;
    }
    const x2: i32 = x;
    return x2;
  };
  return (
    ((Math.imul(
      ((Math.imul(((Math.imul(get(CalendarField.HourOfDay), 60) | 0) + get(CalendarField.Minute)) | 0, 60) | 0) +
        get(CalendarField.Second)) |
        0,
      U_MILLIS_PER_SECOND,
    ) |
      0) +
      get(CalendarField.Millisecond)) |
    0
  );
}

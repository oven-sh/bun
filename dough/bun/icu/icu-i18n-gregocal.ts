// Made by tools/from-rust/bun.sh.
import { i64, int, wrapI64 } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { checkedAddI32, divEuclidI64, i32OfFloat, saturatingAddI32 } from "../rust/integers.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { variableForIcu } from "../rust/icu.ts";
import { AD, BC, EPOCH_START_AS_JULIAN_DAY, INTERNALLY_SET, JAN_1_1_JULIAN_DAY } from "./constants.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { Calendar, CalendarField } from "./records.ts";
import { Cutover } from "./records-2.ts";
import { EraRules } from "./records-3.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_JAPANESE } from "./literals.ts";
import { BYTES_TRUE } from "./literals-2.ts";
import { ONE_DAY } from "./tables-3.ts";
import { DAYS_BEFORE } from "./tables-5.ts";
import { JAPANESE_ERAS_RULES, JAPANESE_ERAS___Z } from "./tables-6.ts";
import { eraRulesGetEraCode, eraRulesGetStartYear } from "./icu-i18n-erarules.ts";
import { gregoIsLeapYear, gregorianShift, julianYearStart, monthAndDay, monthEntry_I16 } from "./icu-i18n-gregoimp.ts";
import { onceBoxGetOrInitCachingErr_EraRulesFn } from "./icu-common-umutex.ts";
import { calendarSetDateFields } from "./icu-i18n-calendar-2.ts";
import { eraRulesLoad } from "./model-bun-icu-i18n.ts";

export function newCutover(date: number, year: i32): Cutover {
  "use inline";
  const day = i32OfFloat(Math.floor(+(date / ONE_DAY)));
  return new Cutover(saturatingAddI32(day, EPOCH_START_AS_JULIAN_DAY), year);
}

export function cutoverIsLeapYear(cutover: Cutover, year: i32): boolean {
  "use inline";
  if (year >= cutover.year) return gregoIsLeapYear(year);
  return 0 + (year % 4) === 0;
}

export function cutoverJulianDayOf(cutover: Cutover, year: i32, month: i32, day: i32, isDayOfYear: boolean): i32 {
  const byRules = (isGregorian: boolean): i32 => {
    let shift: i32;
    let isLeap: boolean;
    if (isGregorian) {
      shift = gregorianShift(year);
      isLeap = gregoIsLeapYear(year);
    } else {
      shift = 0;
      isLeap = 0 + (year % 4) === 0;
    }
    const shift2: i32 = shift;
    const isLeap2: boolean = isLeap;
    const before = (shift2 + monthEntry_I16(DAYS_BEFORE, isLeap2, month)) | 0;
    const x: i32 | null = checkedAddI32(day, int(wrapI64(julianYearStart(year) + i64(before)) & 0xffffffffn) | 0);
    if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    return x;
  };
  const isGregorian = year >= cutover.year;
  const julianDay = byRules(isGregorian);
  if (isGregorian !== julianDay >= cutover.julianDay) return byRules(!isGregorian);
  if (isDayOfYear && year === cutover.year) return (julianDay - gregorianShift(year)) | 0;
  return julianDay;
}

export function gregocalComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  let eyear: i32;
  let month: i32;
  let dayOfMonth: i32;
  let dayOfYear: i32;
  if (julianDay >= cal.cutover.julianDay) {
    const date = cal.fields.gregorianDate;
    month = date.month;
    dayOfMonth = date.dom;
    eyear = date.year;
    dayOfYear = date.doy;
    if (eyear === cal.cutover.year) {
      dayOfYear = (dayOfYear + gregorianShift(eyear)) | 0;
    }
  } else {
    eyear = int(divEuclidI64(wrapI64(4n * i64((julianDay - (JAN_1_1_JULIAN_DAY - 2)) | 0) + 1464n), 1461n) & 0xffffffffn) | 0;
    dayOfYear = int(wrapI64(i64(julianDay) - julianYearStart(eyear)) & 0xffffffffn) | 0;
    const x: [i32, i32] = monthAndDay(0 + (eyear % 4) === 0, dayOfYear);
    const lhs = x[0];
    const lhs2 = x[1];
    month = lhs;
    dayOfMonth = lhs2;
  }
  calendarSetDateFields(cal, eyear, month, dayOfMonth, dayOfYear);
  setEraAndYear(cal, eyear);
}

/** The two eras of the ROC calendar have the numbers of BC and AD. */
export function setEraAndYear(cal: Pinned<Calendar>, year: i32): void {
  let era: i32;
  let year2: i32;
  if (year < 1) {
    era = BC;
    year2 = (1 - year) | 0;
  } else {
    era = AD;
    year2 = year;
  }
  if (CalendarField.Era < 24) cal.fields.values[CalendarField.Era] = era;
  if (CalendarField.Era < 24) cal.fields.stamps[CalendarField.Era] = INTERNALLY_SET;
  if (CalendarField.Year < 24) cal.fields.values[CalendarField.Year] = year2;
  if (CalendarField.Year < 24) cal.fields.stamps[CalendarField.Year] = INTERNALLY_SET;
}

export function computeBuddhistFields(cal: Pinned<Calendar>, julianDay: i32): void {
  gregocalComputeFields(cal, julianDay);
  if (CalendarField.Era < 24) cal.fields.values[CalendarField.Era] = 0;
  if (CalendarField.Era < 24) cal.fields.stamps[CalendarField.Era] = INTERNALLY_SET;
  let x: i32;
  if (CalendarField.ExtendedYear < 24) {
    const value = cal.fields.values[CalendarField.ExtendedYear];
    x = value;
  } else {
    x = 0;
  }
  const value = (x + 543) | 0;
  if (CalendarField.Year < 24) cal.fields.values[CalendarField.Year] = value;
  if (CalendarField.Year < 24) cal.fields.stamps[CalendarField.Year] = INTERNALLY_SET;
}

export function computeRocFields(cal: Pinned<Calendar>, julianDay: i32): void {
  "use inline";
  gregocalComputeFields(cal, julianDay);
  let x: i32;
  if (CalendarField.ExtendedYear < 24) {
    const value = cal.fields.values[CalendarField.ExtendedYear];
    x = value;
  } else {
    x = 0;
  }
  setEraAndYear(cal, (x - 1911) | 0);
}

export function computeJapaneseFields(cal: Pinned<Calendar>, julianDay: i32): void {
  gregocalComputeFields(cal, julianDay);
  let x: i32;
  if (CalendarField.ExtendedYear < 24) {
    const value = cal.fields.values[CalendarField.ExtendedYear];
    x = value;
  } else {
    x = 0;
  }
  let x2: i32;
  if (CalendarField.Month < 24) {
    const value = cal.fields.values[CalendarField.Month];
    x2 = value;
  } else {
    x2 = 0;
  }
  const x4 = (x2 + 1) | 0;
  let x3: i32;
  if (CalendarField.Date < 24) {
    const value = cal.fields.values[CalendarField.Date];
    x3 = value;
  } else {
    x3 = 0;
  }
  const eras = onceBoxGetOrInitCachingErr_EraRulesFn(JAPANESE_ERAS_RULES, (): EraRules => {
    const setting: Bytes = variableForIcu(JAPANESE_ERAS___Z) ?? NOTHING;
    return eraRulesLoad(BYTES_JAPANESE, eqIgnoreAsciiCase(setting, BYTES_TRUE));
  });
  const era = eraRulesGetEraCode(eras, x, x4, x3);
  const year = era === BC ? (1 - x) | 0 : era === AD ? x : (((x - eraRulesGetStartYear(eras, era)) | 0) + 1) | 0;
  if (CalendarField.Era < 24) cal.fields.values[CalendarField.Era] = era as i32;
  if (CalendarField.Era < 24) cal.fields.stamps[CalendarField.Era] = INTERNALLY_SET;
  if (CalendarField.Year < 24) cal.fields.values[CalendarField.Year] = year;
  if (CalendarField.Year < 24) cal.fields.stamps[CalendarField.Year] = INTERNALLY_SET;
}

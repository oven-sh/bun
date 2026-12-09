// Made by tools/from-rust/bun.sh.
import { bitOf, i64, int, wrapI64 } from "dough";
import { divEuclidI64, remEuclidI64, usizeOfInt } from "../rust/integers.ts";
import { ADAR_1, BAHARAD, DAY_PARTS, EPOCH, HESHVAN, HOUR_PARTS, KISLEV, LAST_YEAR } from "./constants.ts";
import { MONTH_PARTS } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, YEARS_IN_CYCLE } from "./constants-3.ts";
import { Calendar } from "./records.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { IN_384_DAYS_AT_HAND } from "./tables-2.ts";
import { calendarSetDateFields } from "./icu-i18n-calendar-2.ts";

/** Returns true for the years 0, 3, 6, 8, 11, 14 and 17 of a cycle. */
export function hebrwcalIsLeapYear(year: i32): boolean {
  "use inline";
  return remEuclidI64(wrapI64(i64(year) * 12n + 17n), i64(YEARS_IN_CYCLE)) >= 12n;
}

/** Returns the number of days from the epoch to the day before the year. */
export function hebrwcalDaysBefore(year: i32): i64 {
  const months: i64 = divEuclidI64(wrapI64(235n * i64(year) - 234n), 19n);
  const newMoon: i64 = wrapI64(wrapI64(months * MONTH_PARTS) + BAHARAD);
  const day: i64 = divEuclidI64(newMoon, DAY_PARTS);
  const time: i64 = remEuclidI64(newMoon, DAY_PARTS);
  const x2: i64 = remEuclidI64(day, 7n);
  let x: i64;
  matched: {
    switch (x2) {
      case 2n:
      case 4n:
      case 6n: {
        x = 1n;
        break matched;
      }
      case 1n: {
        if (time >= 15n * HOUR_PARTS + 204n && !hebrwcalIsLeapYear(year)) {
          x = 2n;
          break matched;
        }
        break;
      }
      case 0n: {
        if (time >= 21n * HOUR_PARTS + 589n && hebrwcalIsLeapYear((year - 1) | 0)) {
          x = 1n;
          break matched;
        }
        break;
      }
    }
    x = 0n;
  }
  return wrapI64(day + x);
}

/** Returns the days before `month`, Adar I included. A common year has 353 to 355 days, a leap year 30 more. */
export function leapMonthStart(yearLength: i32, month: i32): i32 {
  const at = usizeOfInt(month);
  let x: i32;
  if (at < 14) {
    const value = IN_384_DAYS_AT_HAND[at];
    x = value;
  } else {
    x = 0;
  }
  return (((x + bitOf(month > HESHVAN && 0 + (yearLength % 10) === 5)) | 0) - bitOf(month > KISLEV && 0 + (yearLength % 10) === 3)) | 0;
}

/** Returns the number of days in the year before `month`. */
export function hebrwcalDaysBeforeMonth(year: i32, yearLength: i32, month: i32): i32 {
  "use inline";
  return (leapMonthStart(yearLength, month) - (month > ADAR_1 && !hebrwcalIsLeapYear(year) ? 30 : 0)) | 0;
}

export function hebrwcalYearLength(year: i32): i32 {
  const x = hebrwcalDaysBefore((year + 1) | 0);
  let x2: i32;
  if (x >= -0x80000000n && x <= 0x7fffffffn) {
    x2 = int(x);
  } else {
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  const x3 = hebrwcalDaysBefore(year);
  let x4: i32;
  if (x3 >= -0x80000000n && x3 <= 0x7fffffffn) {
    x4 = int(x3);
  } else {
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  return (x2 - x4) | 0;
}

export function hebrwcalComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  const day: i64 = i64((julianDay - EPOCH) | 0);
  const months: i64 = divEuclidI64(day * DAY_PARTS, MONTH_PARTS);
  let year: i32 = int(divEuclidI64(wrapI64(wrapI64(19n * months) + 252n), 235n) & 0xffffffffn) | 0;
  let start: i64 = hebrwcalDaysBefore(year);
  if (day <= start) {
    year = (year - 1) | 0;
    start = hebrwcalDaysBefore(year);
  }
  const dayOfYear = int(wrapI64(day - start) & 0xffffffffn) | 0;
  const yearLength = int(wrapI64(hebrwcalDaysBefore((year + 1) | 0) - start) & 0xffffffffn) | 0;
  let month: i32 = 0;
  while (dayOfYear > hebrwcalDaysBeforeMonth(year, yearLength, (month + 1) | 0)) {
    month = (month + 1) | 0;
  }
  const dayOfMonth = (dayOfYear - hebrwcalDaysBeforeMonth(year, yearLength, month)) | 0;
  const pinned2 = Math.min(Math.max(year, 0 - LAST_YEAR), LAST_YEAR);
  calendarSetDateFields(cal, pinned2, month, dayOfMonth, dayOfYear);
}

/** Returns the Julian day before the first day of the month. */
export function hebrwcalMonthStart(year: i32, month: i32): i64 {
  const x = hebrwcalDaysBefore(year);
  let x2: i32;
  if (x >= -0x80000000n && x <= 0x7fffffffn) {
    x2 = int(x);
  } else {
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  let before: i32;
  if (month === 0) {
    before = 0;
  } else {
    const x3 = hebrwcalDaysBefore((year + 1) | 0);
    let x4: i32;
    if (x3 >= -0x80000000n && x3 <= 0x7fffffffn) {
      x4 = int(x3);
    } else {
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
    before = hebrwcalDaysBeforeMonth(year, (x4 - x2) | 0, month);
  }
  return i64(x2) + i64((before + EPOCH) | 0);
}

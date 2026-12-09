// Made by tools/from-rust/bun.sh.
import { bitOf, i64, int, wrapI64 } from "dough";
import { wrappingAdd } from "../rust/core.ts";
import { checkedAddI32, divEuclidI64, i32OfFloat, i64OfFloat, remEuclidI64, usizeOfInt } from "../rust/integers.ts";
import { checkedSubI32, remEuclidI32 } from "../rust/rare.ts";
import { DAYS_FROM_1_TO_1970, EPOCH_START_AS_JULIAN_DAY, JAN_1_1_JULIAN_DAY } from "./constants.ts";
import { UCAL_MARCH, UCAL_SUNDAY } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { GregoFields } from "./records-4.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { ONE_DAY } from "./tables-3.ts";
import { DAYS_BEFORE } from "./tables-5.ts";

/** Returns the day and the milliseconds in the day, which are negative if the quotient is rounded up. */
export function dayAndMillis(time: number): [number, i32] {
  "use inline";
  const day: number = Math.floor(+(time / ONE_DAY));
  const d: number = Math.floor(+time) - day * ONE_DAY;
  return [day, d < 2147483648 ? i32OfFloat(d) : -0x80000000];
}

export function gregoFieldsDefault(): GregoFields {
  "use inline";
  return new GregoFields(0, 0, 0, 0, 0, 0);
}

/** Zone data can name any month. Month 12 of a common year has the entry for January of a leap year. */
export function monthEntry_I16(table: Lasting<i16[]>, isLeap: boolean, month: i32): i16 {
  "use inline";
  const at = wrappingAdd(usizeOfInt(month), isLeap ? 12 : 0);
  return at < 24 ? table[at] : 0;
}

/** Zone data can name any month. Month 12 of a common year has the entry for January of a leap year. */
export function monthEntry_I8(table: Lasting<i8[]>, isLeap: boolean, month: i32): i8 {
  "use inline";
  const at = wrappingAdd(usizeOfInt(month), isLeap ? 12 : 0);
  return at < 24 ? table[at] : 0;
}

export function gregoIsLeapYear(year: i32): boolean {
  "use inline";
  return 0 + (year % 4) === 0 && (0 + (year % 100) !== 0 || 0 + (year % 400) === 0);
}

/** Returns the month and the day of the month. `day_of_year` counts from 1. */
export function monthAndDay(isLeap: boolean, dayOfYear: i32): [i32, i32] {
  const sinceMarch = (((dayOfYear - monthEntry_I16(DAYS_BEFORE, isLeap, UCAL_MARCH)) | 0) - 1) | 0;
  const month =
    sinceMarch < 0 ? bitOf(dayOfYear > 31) : (UCAL_MARCH + (0 + Math.trunc((((Math.imul(5, sinceMarch) | 0) + 2) | 0) / 153))) | 0;
  return [month, (dayOfYear - monthEntry_I16(DAYS_BEFORE, isLeap, month)) | 0];
}

/** Returns the Julian day before 1 January of the Julian calendar. */
export function julianYearStart(year: i32): i64 {
  "use inline";
  const years: i64 = i64(year) - 1n;
  return wrapI64(wrapI64(365n * years + (years >> 2n)) + i64(JAN_1_1_JULIAN_DAY - 3));
}

/** Returns the number of days to add to `julian_year_start` for the Gregorian calendar. */
export function gregorianShift(year: i32): i32 {
  "use inline";
  const centuries = int(divEuclidI64(i64(year) - 1n, 100n) & 0xffffffffn) | 0;
  return ((((centuries >> 2) - centuries) | 0) + 2) | 0;
}

export function fieldsToDay(year: i32, month: i32, dom: i32): i64 {
  const before = (((gregorianShift(year) + monthEntry_I16(DAYS_BEFORE, gregoIsLeapYear(year), month)) | 0) - EPOCH_START_AS_JULIAN_DAY) | 0;
  return wrapI64(wrapI64(julianYearStart(year) + i64(before)) + i64(dom));
}

/** Returns the year and the day of the year, which counts from 1. */
export function yearAndDay(daysSinceYear1: i32): [i32, i32] {
  const quarters: i64 = wrapI64(4n * i64(daysSinceYear1) + 3n);
  const centuries = int(divEuclidI64(quarters, 0x23ab1n) & 0xffffffffn) | 0;
  const quartersInCentury = (int(remEuclidI64(quarters, 0x23ab1n) & 0xffffffffn) | 3) >>> 0;
  const years = 0 + Math.trunc(quartersInCentury / 1461);
  const days = 0 + Math.trunc((quartersInCentury % 1461) / 4);
  return [((((Math.imul(100, centuries) | 0) + (years | 0)) | 0) + 1) | 0, ((days | 0) + 1) | 0];
}

export function dayToFields(daysSinceYear1: i32, mid: i32): GregoFields {
  const x: [i32, i32] = yearAndDay(daysSinceYear1);
  const year = x[0];
  const doy = x[1];
  const x2: [i32, i32] = monthAndDay(gregoIsLeapYear(year), doy);
  const month = x2[0];
  const dom = x2[1];
  const dow = (remEuclidI32((daysSinceYear1 + 1) | 0, 7) + UCAL_SUNDAY) | 0;
  return new GregoFields(year, (month << 24) >> 24, (dom << 24) >> 24, (dow << 24) >> 24, (doy << 16) >> 16, mid);
}

export function julianDayToFields(julianDay: i32): GregoFields {
  "use inline";
  const x: i32 | null = checkedSubI32(julianDay, EPOCH_START_AS_JULIAN_DAY);
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return dayToFields((x + DAYS_FROM_1_TO_1970) | 0, 0);
}

/** Returns the days since 1 January of the year 1, and the milliseconds in the day. */
export function timeToDay(time: number): [i32, i32] {
  const x: [number, i32] = dayAndMillis(time);
  const day: number = x[0];
  const mid = x[1];
  if (mid < 0) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const x2 = i64OfFloat(day);
  let x3: i32;
  if (x2 >= -0x80000000n && x2 <= 0x7fffffffn) {
    x3 = int(x2);
  } else {
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  const x4: i32 | null = checkedAddI32(x3, DAYS_FROM_1_TO_1970);
  if (x4 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return [x4, mid];
}

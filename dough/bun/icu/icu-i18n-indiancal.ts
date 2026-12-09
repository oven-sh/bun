// Made by tools/from-rust/bun.sh.
import { i64, int, wrapI64 } from "dough";
import { checkedAddI32 } from "../rust/integers.ts";
import { divEuclidI32, remEuclidI32 } from "../rust/rare.ts";
import { EPOCH_START_AS_JULIAN_DAY, INDIAN_ERA_START, INDIAN_YEAR_START } from "./constants.ts";
import { UCAL_JANUARY, UCAL_MARCH } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { Calendar } from "./records.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { fieldsToDay, gregoIsLeapYear } from "./icu-i18n-gregoimp.ts";
import { calendarSetDateFields } from "./icu-i18n-calendar-2.ts";

/** Returns the Julian day before the first day of the month. */
export function indiancalMonthStart(eyear: i32, month: i32): i64 {
  const x: i32 | null = checkedAddI32(eyear, divEuclidI32(month, 12));
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const gyear = (x + INDIAN_ERA_START) | 0;
  const month2 = remEuclidI32(month, 12);
  const firstLength = gregoIsLeapYear(gyear) ? 31 : 30;
  let daysBefore: i32;
  if (month2 === 0) {
    daysBefore = 0;
  } else {
    const months = (month2 - 1) | 0;
    daysBefore = (firstLength + (((Math.imul(30, months) | 0) + Math.min(months, 5)) | 0)) | 0;
  }
  const firstDay: i64 = wrapI64(
    wrapI64(fieldsToDay(gyear, UCAL_MARCH, (52 - firstLength) | 0) + i64(EPOCH_START_AS_JULIAN_DAY)) + i64(daysBefore),
  );
  return wrapI64(wrapI64(2n * firstDay) - 1n) / 2n;
}

export function indiancalComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  let gyear: i32 = cal.fields.gregorianDate.year;
  let yday: i32 =
    int(wrapI64(i64(julianDay) - wrapI64(fieldsToDay(gyear, UCAL_JANUARY, 1) + i64(EPOCH_START_AS_JULIAN_DAY))) & 0xffffffffn) | 0;
  if (yday < INDIAN_YEAR_START) {
    gyear = (gyear - 1) | 0;
    yday = (yday + (((((((gregoIsLeapYear(gyear) ? 31 : 30) + 155) | 0) + 90) | 0) + 10) | 0)) | 0;
  } else {
    yday = (yday - INDIAN_YEAR_START) | 0;
  }
  const mday = (yday - (gregoIsLeapYear(gyear) ? 31 : 30)) | 0;
  let month: i32;
  let dayOfMonth: i32;
  if (mday < 0) {
    month = 0;
    dayOfMonth = (yday + 1) | 0;
  } else {
    const months = Math.max(0 + Math.trunc(mday / 31), 0 + Math.trunc(((mday - 5) | 0) / 30));
    month = (months + 1) | 0;
    dayOfMonth = (((mday - (((Math.imul(30, months) | 0) + Math.min(months, 5)) | 0)) | 0) + 1) | 0;
  }
  calendarSetDateFields(cal, (gyear - INDIAN_ERA_START) | 0, month, dayOfMonth, (yday + 1) | 0);
}

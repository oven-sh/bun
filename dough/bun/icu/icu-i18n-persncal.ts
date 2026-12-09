// Made by tools/from-rust/bun.sh.
import { bitOf, i64, int, wrapI64 } from "dough";
import { ThrownUsize } from "../rust/lists.ts";
import { searchBy } from "../rust/vec.ts";
import { checkedAddI32, divEuclidI64, remEuclidI64 } from "../rust/integers.ts";
import { divEuclidI32, remEuclidI32 } from "../rust/rare.ts";
import { PERSIAN_EPOCH } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { Calendar } from "./records.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { NON_LEAP_YEARS } from "./tables-3.ts";
import { calendarSetDateFields } from "./icu-i18n-calendar-2.ts";

export function persncalIsLeapYear(year: i32): boolean {
  const year2: i64 = i64(year);
  const first = NON_LEAP_YEARS[0];
  let holds: boolean;
  if (year2 >= -0x8000n && year2 <= 0x7fffn) {
    const year3 = int(year2);
    holds = year3 >= first && !(searchBy(NON_LEAP_YEARS, x => (x < year3 ? -1 : bitOf(x > year3))) instanceof ThrownUsize);
  } else {
    holds = false;
  }
  let holds2: boolean = !holds;
  if (holds2) {
    const first2 = NON_LEAP_YEARS[0];
    const x = year2 - 1n;
    let holds3: boolean;
    if (x >= -0x8000n && x <= 0x7fffn) {
      const year3 = int(x);
      holds3 = year3 >= first2 && !(searchBy(NON_LEAP_YEARS, x2 => (x2 < year3 ? -1 : bitOf(x2 > year3))) instanceof ThrownUsize);
    } else {
      holds3 = false;
    }
    holds2 = holds3 || remEuclidI64(wrapI64(year2 * 25n + 11n), 33n) < 8n;
  }
  return holds2;
}

export function daysBeforeYear(year: i32): i64 {
  const leapDays = divEuclidI32(((Math.imul(year, 8) | 0) + 21) | 0, 33);
  const before: i64 = i64(year) - 1n;
  const x: i64 = wrapI64(365n * before + i64(leapDays));
  const first = NON_LEAP_YEARS[0];
  let holds: boolean;
  if (before >= -0x8000n && before <= 0x7fffn) {
    const year2 = int(before);
    holds = year2 >= first && !(searchBy(NON_LEAP_YEARS, x => (x < year2 ? -1 : bitOf(x > year2))) instanceof ThrownUsize);
  } else {
    holds = false;
  }
  return wrapI64(x - i64(bitOf(holds)));
}

/** Returns the Julian day before the first day of the month. */
export function persncalMonthStart(eyear: i32, month: i32): i64 {
  const x: i32 | null = checkedAddI32(eyear, divEuclidI32(month, 12));
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const month2 = remEuclidI32(month, 12);
  return wrapI64(wrapI64(PERSIAN_EPOCH - 1n + daysBeforeYear(x)) + i64(((Math.imul(30, month2) | 0) + Math.min(month2, 6)) | 0));
}

export function persncalComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  const days: i64 = i64(julianDay) - PERSIAN_EPOCH;
  let year: i32 = ((int(divEuclidI64(wrapI64(33n * days + 3n), 12053n) & 0xffffffffn) | 0) + 1) | 0;
  let dayOfYear: i32 = int(wrapI64(days - daysBeforeYear(year)) & 0xffffffffn) | 0;
  let holds: boolean = dayOfYear === 365;
  if (holds) {
    const first = NON_LEAP_YEARS[0];
    const x = i64(year);
    let holds2: boolean;
    if (x >= -0x8000n && x <= 0x7fffn) {
      const year2 = int(x);
      holds2 = year2 >= first && !(searchBy(NON_LEAP_YEARS, x2 => (x2 < year2 ? -1 : bitOf(x2 > year2))) instanceof ThrownUsize);
    } else {
      holds2 = false;
    }
    holds = holds2;
  }
  if (holds) {
    year = (year + 1) | 0;
    dayOfYear = 0;
  }
  const month = Math.max(0 + Math.trunc(dayOfYear / 31), 0 + Math.trunc(((dayOfYear - 6) | 0) / 30));
  const dayOfMonth = (((dayOfYear - (((Math.imul(30, month) | 0) + Math.min(month, 6)) | 0)) | 0) + 1) | 0;
  calendarSetDateFields(cal, year, month, dayOfMonth, (dayOfYear + 1) | 0);
}

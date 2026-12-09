// Made by tools/from-rust/bun.sh.
import { bitOf, floatOf, i64, int, wrapI64 } from "dough";
import { checkedAddI32, divEuclidI64, i32OfFloat, i64OfFloat, popcount32 } from "../rust/integers.ts";
import { divEuclidI32, remEuclidI32, wrappingShrU32 } from "../rust/rare.ts";
import { ASTRONOMICAL_EPOCH, CIVIL_EPOCH, DHU_AL_HIJJAH } from "./constants.ts";
import { UMALQURA_YEAR_START, U_ILLEGAL_ARGUMENT_ERROR, U_MILLIS_PER_DAY } from "./constants-3.ts";
import { Calendar } from "./records.ts";
import { CalendarType } from "./records-2.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { UMALQURA_MONTHLENGTH_AT_HAND, UM_AL_QURA_YR_START_ESTIMATE_FIX_AT_HAND } from "./tables-2.ts";
import { HIJRA_MILLIS, MONTH_CACHE, ONE_DAY, SYNODIC_MONTH } from "./tables-3.ts";
import { astroMoonAge, calendarCacheGet, calendarCachePut } from "./icu-i18n-astro.ts";
import { calendarSetDateFields } from "./icu-i18n-calendar-2.ts";

/** Returns the day on which a month of the astronomical calendar starts. `month` is counted from the epoch. */
export function trueMonthStart(month: i32): i32 {
  const start: i32 | null = calendarCacheGet(MONTH_CACHE, month);
  if (start !== null) return start;
  let origin: number = HIJRA_MILLIS + Math.floor(+((month as number) * SYNODIC_MONTH)) * ONE_DAY;
  if (islamcalMoonAge(origin) >= 0) {
    origin -= ONE_DAY;
    while (islamcalMoonAge(origin) >= 0) {
      origin -= ONE_DAY;
    }
  } else {
    origin += ONE_DAY;
    while (islamcalMoonAge(origin) < 0) {
      origin += ONE_DAY;
    }
  }
  const millis: i64 = i64OfFloat(Number(i64OfFloat(origin)) - HIJRA_MILLIS);
  const start2 = int(wrapI64(divEuclidI64(millis, i64(U_MILLIS_PER_DAY)) + 1n) & 0xffffffffn) | 0;
  calendarCachePut(MONTH_CACHE, month, start2);
  return start2;
}

/** Returns the angle between the moon and the sun, in degrees from -180 to 180. */
export function islamcalMoonAge(time: number): number {
  "use inline";
  const age: number = (astroMoonAge(time) * 180) / floatOf(0x400921fb54442d18n);
  if (age > 180) return age - 360;
  return age;
}

export function islamcalYearLength(extendedYear: i32): i32 {
  "use inline";
  const month = Math.imul((extendedYear - 1) | 0, 12) | 0;
  return (trueMonthStart((month + 12) | 0) - trueMonthStart(month)) | 0;
}

/** Returns the Julian day before the first day of a month of the civil or the Umm al-Qura calendar. */
export function islamcalMonthStart(cal: Pinned<Calendar>, eyear: i32, month: i32): i64 {
  const x: i32 | null = checkedAddI32(eyear, divEuclidI32(month, 12));
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const month2 = remEuclidI32(month, 12);
  const x2 = cal.calendarType;
  const start: i64 =
    x2 === CalendarType.IslamicUmalqura
      ? umalquraMonthStart(x, month2)
      : wrapI64(civilYearStart(x) + i64(((Math.imul(29, month2) | 0) + (0 + Math.trunc(((month2 + 1) | 0) / 2))) | 0));
  const x4 = cal.calendarType as CalendarType;
  return wrapI64(wrapI64(start + i64(x4 === CalendarType.IslamicTbla ? ASTRONOMICAL_EPOCH : CIVIL_EPOCH)) - 1n);
}

export function islamcalComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  const days = (julianDay - CIVIL_EPOCH) | 0;
  let month: i32 = i32OfFloat(Math.floor(+((days as number) / SYNODIC_MONTH)));
  const startDate = i32OfFloat(Math.floor(+((month as number) * SYNODIC_MONTH)));
  if (((days - startDate) | 0) >= 25 && islamcalMoonAge(cal.time) > 0) month = (month + 1) | 0;
  while (trueMonthStart(month) > days) {
    month = (month - 1) | 0;
  }
  const year = (divEuclidI32(month, 12) + 1) | 0;
  const monthOfYear = remEuclidI32(month, 12);
  const dayFrom = (month2: i32): i32 => (((days - trueMonthStart(month2)) | 0) + 1) | 0;
  calendarSetDateFields(cal, year, monthOfYear, dayFrom(month), dayFrom((month - monthOfYear) | 0));
}

/** Returns an estimate of the Gregorian year, which is exact for 1846 to 2138. */
export function relatedYear(year: i32): i32 {
  const shift =
    year >= 1397
      ? ((Math.imul(2, 0 + Math.trunc(((year - 1397) | 0) / 67)) | 0) + bitOf(0 + (((year - 1397) | 0) % 67) >= 33)) | 0
      : ((Math.imul(2, (0 + Math.trunc(((year - 1396) | 0) / 67) - 1) | 0) | 0) + bitOf(0 + ((0 - ((year - 1396) | 0)) % 67) <= 33)) | 0;
  return (((year + 579) | 0) - shift) | 0;
}

export function civilYearStart(year: i32): i64 {
  "use inline";
  return wrapI64(354n * (i64(year) - 1n) + divEuclidI64(wrapI64(3n + 11n * i64(year)), 30n));
}

export function civilMonthLength(extendedYear: i32, month: i32): i32 {
  "use inline";
  return (
    (((29 + (0 + (((month + 1) | 0) % 2))) | 0) +
      bitOf(month === DHU_AL_HIJJAH && remEuclidI32(((Math.imul(extendedYear, 11) | 0) + 14) | 0, 30) < 11)) |
    0
  );
}

export function civilComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  const x2 = cal.calendarType;
  const days: i64 = i64((julianDay - (x2 === CalendarType.IslamicTbla ? ASTRONOMICAL_EPOCH : CIVIL_EPOCH)) | 0);
  const year = int(divEuclidI64(wrapI64(wrapI64(30n * days) + 10646n), 10631n) & 0xffffffffn) | 0;
  const dayOfYear = int(wrapI64(days - civilYearStart(year)) & 0xffffffffn) | 0;
  const month = Math.min(0 + Math.trunc((Math.imul(2, dayOfYear) | 0) / 59), DHU_AL_HIJJAH);
  calendarSetDateFields(
    cal,
    year,
    month,
    (((dayOfYear - (((Math.imul(29, month) | 0) + (0 + Math.trunc(((month + 1) | 0) / 2))) | 0)) | 0) + 1) | 0,
    (dayOfYear + 1) | 0,
  );
}

export function umalquraYearStart(year: i32): i64 {
  const at = ((year - UMALQURA_YEAR_START) | 0) >>> 0;
  if (at < 301) {
    const fix = UM_AL_QURA_YR_START_ESTIMATE_FIX_AT_HAND[at];
    return wrapI64(i64OfFloat(354.3672 * (((year - UMALQURA_YEAR_START) | 0) as number) + 460322.05 + 0.5) + i64(fix));
  }
  return civilYearStart(year);
}

export function umalquraMonthStart(year: i32, month: i32): i64 {
  "use inline";
  const x: i64 = umalquraYearStart(year);
  let sum: i32 = 0;
  for (let i = 0; i < month; i++) {
    sum = sum + umalquraMonthLength(year, i);
  }
  return wrapI64(x + i64(sum));
}

export function umalquraMonthLength(extendedYear: i32, month: i32): i32 {
  const at = ((extendedYear - UMALQURA_YEAR_START) | 0) >>> 0;
  if (at < 301) {
    const bits = UMALQURA_MONTHLENGTH_AT_HAND[at];
    return 29 + (wrappingShrU32(bits, ((11 - month) | 0) >>> 0) & 1);
  }
  return civilMonthLength(extendedYear, month);
}

export function umalquraYearLength(extendedYear: i32): i32 {
  "use inline";
  const at = ((extendedYear - UMALQURA_YEAR_START) | 0) >>> 0;
  if (at < 301) {
    const bits = UMALQURA_MONTHLENGTH_AT_HAND[at];
    return 348 + popcount32(bits);
  }
  return 354 + bitOf(remEuclidI32(((Math.imul(extendedYear, 11) | 0) + 14) | 0, 30) < 11);
}

export function umalquraComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  const days: i64 = i64((julianDay - CIVIL_EPOCH) | 0);
  const civil = int(divEuclidI64(wrapI64(wrapI64(30n * days) + 10646n), 10631n) & 0xffffffffn) | 0;
  const year = (((civil + bitOf(days >= umalquraYearStart((civil + 1) | 0))) | 0) - bitOf(days < umalquraYearStart(civil))) | 0;
  const dayOfYear = int(wrapI64(wrapI64(days - umalquraYearStart(year)) + 1n) & 0xffffffffn) | 0;
  let month: i32 = 0 as i32;
  let day: i32 = dayOfYear;
  while (day > umalquraMonthLength(year, month)) {
    day = (day - umalquraMonthLength(year, month)) | 0;
    month = (month + 1) | 0;
  }
  calendarSetDateFields(cal, year, month, day, dayOfYear);
}

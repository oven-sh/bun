// Made by tools/from-rust/bun.sh.
import { bitOf, floatOf, int } from "dough";
import { pinned } from "../rust/vec.ts";
import { checkedAddI32, i32OfFloat, i64OfFloat } from "../rust/integers.ts";
import { numberCopysign } from "../rust/formatting.ts";
import { checkedSubI32, divEuclidI32, remEuclidI32 } from "../rust/rare.ts";
import { CYCLE_EPOCH, DAYS_FROM_1_TO_1970, EPOCH_START_AS_JULIAN_DAY, INTERNALLY_SET, LAST_YEAR } from "./constants.ts";
import { SYNODIC_GAP, UCAL_DECEMBER, UCAL_JULY } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { Astronomer, Calendar, CalendarField } from "./records.ts";
import { MonthInfo } from "./records-7.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { JD_EPOCH, JULIAN_EPOCH_MS, ONE_DAY, SYNODIC_MONTH, TROPICAL_YEAR } from "./tables-3.ts";
import { fieldsToDay, yearAndDay } from "./icu-i18n-gregoimp.ts";
import { astroSun, calendarCacheGet, calendarCachePut, timeOfAngle } from "./icu-i18n-astro.ts";
import {
  astronomerCached,
  astronomerIsLeapMonthBetween,
  astronomerLastNewYear,
  astronomerMajorSolarTerm,
  astronomerNewMoonNear,
  astronomerOf,
  astronomerSearch_Fn,
} from "./icu-i18n-chnsecal.ts";
import { calendarSetDateFields } from "./icu-i18n-calendar-2.ts";

/** `gyear` is the Gregorian year of `days`. */
export function astronomerMonthInfo(astronomer: Pinned<Astronomer>, gyear: i32, days: i32): MonthInfo {
  const x: i32 | null = calendarCacheGet(astronomer.setting.caches.winterSolstices, gyear);
  let x2: i32;
  if (x !== null) {
    x2 = x;
  } else {
    const day: number = astronomerSearch_Fn(astronomer, Number(fieldsToDay(gyear, UCAL_DECEMBER, 1)), (a: number): number => {
      return timeOfAngle(
        (a2: number): number => {
          return astroSun((a2 - JULIAN_EPOCH_MS) / ONE_DAY - JD_EPOCH)[0];
        },
        a,
        (floatOf(0x400921fb54442d18n) * 3) / 2,
        TROPICAL_YEAR,
        true,
      );
    });
    let result: i32 | null;
    try {
      const x3 = i64OfFloat(day);
      let x4: i32;
      if (x3 >= -0x80000000n && x3 <= 0x7fffffffn) {
        x4 = int(x3);
      } else {
        throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      }
      result = x4;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    let x3: i32;
    if (result !== null) {
      x3 = result;
    } else {
      astronomer.hasFailed = true as boolean;
      x3 = 0;
    }
    if (!astronomer.hasFailed) calendarCachePut(astronomer.setting.caches.winterSolstices, gyear, x3);
    x2 = x3;
  }
  let solsticeBefore: i32;
  let solsticeAfter: i32;
  if (days < x2) {
    const gyear2 = (gyear - 1) | 0;
    const x3: i32 | null = calendarCacheGet(astronomer.setting.caches.winterSolstices, gyear2);
    let x4: i32;
    if (x3 !== null) {
      x4 = x3;
    } else {
      const day: number = astronomerSearch_Fn(astronomer, Number(fieldsToDay(gyear2, UCAL_DECEMBER, 1)), (a: number): number => {
        return timeOfAngle(
          (a2: number): number => {
            return astroSun((a2 - JULIAN_EPOCH_MS) / ONE_DAY - JD_EPOCH)[0];
          },
          a,
          (floatOf(0x400921fb54442d18n) * 3) / 2,
          TROPICAL_YEAR,
          true,
        );
      });
      let result: i32 | null;
      try {
        const x5 = i64OfFloat(day);
        let x6: i32;
        if (x5 >= -0x80000000n && x5 <= 0x7fffffffn) {
          x6 = int(x5);
        } else {
          throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        }
        result = x6;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      let x5: i32;
      if (result !== null) {
        x5 = result;
      } else {
        astronomer.hasFailed = true as boolean;
        x5 = 0;
      }
      if (!astronomer.hasFailed) calendarCachePut(astronomer.setting.caches.winterSolstices, gyear2, x5);
      x4 = x5;
    }
    solsticeBefore = x4;
    solsticeAfter = x2;
  } else {
    const gyear2 = (gyear + 1) | 0;
    const x3: i32 | null = calendarCacheGet(astronomer.setting.caches.winterSolstices, gyear2);
    let x4: i32;
    if (x3 !== null) {
      x4 = x3;
    } else {
      const day: number = astronomerSearch_Fn(astronomer, Number(fieldsToDay(gyear2, UCAL_DECEMBER, 1)), (a: number): number => {
        return timeOfAngle(
          (a2: number): number => {
            return astroSun((a2 - JULIAN_EPOCH_MS) / ONE_DAY - JD_EPOCH)[0];
          },
          a,
          (floatOf(0x400921fb54442d18n) * 3) / 2,
          TROPICAL_YEAR,
          true,
        );
      });
      let result: i32 | null;
      try {
        const x5 = i64OfFloat(day);
        let x6: i32;
        if (x5 >= -0x80000000n && x5 <= 0x7fffffffn) {
          x6 = int(x5);
        } else {
          throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        }
        result = x6;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      let x5: i32;
      if (result !== null) {
        x5 = result;
      } else {
        astronomer.hasFailed = true as boolean;
        x5 = 0;
      }
      if (!astronomer.hasFailed) calendarCachePut(astronomer.setting.caches.winterSolstices, gyear2, x5);
      x4 = x5;
    }
    solsticeBefore = x2;
    solsticeAfter = x4;
  }
  if (!(days >= solsticeBefore && days < solsticeAfter)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const firstMoon = astronomerNewMoonNear(astronomer, (solsticeBefore + 1) | 0, true);
  const lastMoon = astronomerNewMoonNear(astronomer, (solsticeAfter + 1) | 0, false);
  const thisMoon = astronomerNewMoonNear(astronomer, (days + 1) | 0, false);
  const hasLeapMonth = synodicMonthsBetween(firstMoon, lastMoon) === 12;
  const newYear = astronomerLastNewYear(astronomer, gyear, days);
  let month: i32 = synodicMonthsBetween(firstMoon, thisMoon);
  if (hasLeapMonth && astronomerIsLeapMonthBetween(astronomer, firstMoon, thisMoon)) month = (month - 1) | 0;
  if (month < 1) month = (month + 12) | 0;
  let ordinalMonth: i32 = synodicMonthsBetween(newYear, thisMoon);
  if (ordinalMonth < 0) ordinalMonth = (ordinalMonth + 12) | 0;
  let holds: boolean = hasLeapMonth;
  if (holds) {
    let result: i32 | ThrownUErrorCode;
    try {
      result = astronomerMajorSolarTerm(astronomer, thisMoon);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let result2: i32 | ThrownUErrorCode;
    try {
      result2 = astronomerMajorSolarTerm(astronomer, astronomerNewMoonNear(astronomer, (thisMoon + SYNODIC_GAP) | 0, true));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    const x3: i32 | ThrownUErrorCode = result;
    const y = result2 as i32 | ThrownUErrorCode;
    holds =
      x3 instanceof ThrownUErrorCode ? y instanceof ThrownUErrorCode && x3.error === y.error : !(y instanceof ThrownUErrorCode) && x3 === y;
  }
  const isLeapMonth =
    holds && !astronomerIsLeapMonthBetween(astronomer, firstMoon, astronomerNewMoonNear(astronomer, (thisMoon - SYNODIC_GAP) | 0, false));
  if (astronomer.hasFailed) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return new MonthInfo(month, ordinalMonth, thisMoon, isLeapMonth);
}

/** `month` can be past the end of the year. */
export function astronomerMonthStart(astronomer: Pinned<Astronomer>, eyear: i32, month: i32, isLeapMonth: boolean): i32 {
  const x: i32 | null = checkedAddI32(eyear, divEuclidI32(month, 12));
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const x2: i32 | null = calendarCacheGet(astronomer.setting.caches.newYears, x);
  let x3: i32;
  if (x2 !== null) {
    x3 = x2;
  } else {
    const x4: i32 | null = checkedSubI32(x, 1);
    let x5: i32;
    if (x4 !== null) {
      x5 = x4;
    } else {
      astronomer.hasFailed = true as boolean;
      x5 = 0;
    }
    const solsticeBefore = astronomerCached(
      astronomer,
      astronomer.setting.caches.winterSolstices,
      x5,
      (astronomer2: Pinned<Astronomer>, gyear: i32): i32 => {
        const day: number = astronomerSearch_Fn(astronomer2, Number(fieldsToDay(gyear, UCAL_DECEMBER, 1)), (a: number): number => {
          return timeOfAngle(
            (a2: number): number => {
              return astroSun((a2 - JULIAN_EPOCH_MS) / ONE_DAY - JD_EPOCH)[0];
            },
            a,
            (floatOf(0x400921fb54442d18n) * 3) / 2,
            TROPICAL_YEAR,
            true,
          );
        });
        let result: i32 | null;
        try {
          const x6 = i64OfFloat(day);
          let x7: i32;
          if (x6 >= -0x80000000n && x6 <= 0x7fffffffn) {
            x7 = int(x6);
          } else {
            throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
          }
          const x72: i32 = x7;
          result = x72;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = null;
        }
        const result2: i32 | null = result;
        let x6: i32;
        if (result2 !== null) {
          x6 = result2;
        } else {
          astronomer2.hasFailed = true as boolean;
          x6 = 0;
        }
        const x62: i32 = x6;
        return x62;
      },
    );
    const solsticeAfter = astronomerCached(
      astronomer,
      astronomer.setting.caches.winterSolstices,
      x,
      (astronomer2: Pinned<Astronomer>, gyear: i32): i32 => {
        const day: number = astronomerSearch_Fn(astronomer2, Number(fieldsToDay(gyear, UCAL_DECEMBER, 1)), (a: number): number => {
          return timeOfAngle(
            (a2: number): number => {
              return astroSun((a2 - JULIAN_EPOCH_MS) / ONE_DAY - JD_EPOCH)[0];
            },
            a,
            (floatOf(0x400921fb54442d18n) * 3) / 2,
            TROPICAL_YEAR,
            true,
          );
        });
        let result: i32 | null;
        try {
          const x6 = i64OfFloat(day);
          let x7: i32;
          if (x6 >= -0x80000000n && x6 <= 0x7fffffffn) {
            x7 = int(x6);
          } else {
            throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
          }
          const x72: i32 = x7;
          result = x72;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = null;
        }
        const result2: i32 | null = result;
        let x6: i32;
        if (result2 !== null) {
          x6 = result2;
        } else {
          astronomer2.hasFailed = true as boolean;
          x6 = 0;
        }
        const x62: i32 = x6;
        return x62;
      },
    );
    const newMoon1 = astronomerNewMoonNear(astronomer, (solsticeBefore + 1) | 0, true);
    const newMoon2 = astronomerNewMoonNear(astronomer, (newMoon1 + SYNODIC_GAP) | 0, true);
    const newMoon11 = astronomerNewMoonNear(astronomer, (solsticeAfter + 1) | 0, false);
    let holds: boolean = synodicMonthsBetween(newMoon1, newMoon11) === 12;
    if (holds) {
      let result: i32 | ThrownUErrorCode;
      try {
        result = astronomerMajorSolarTerm(astronomer, newMoon1);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: i32 | ThrownUErrorCode = result;
      let result3: i32 | ThrownUErrorCode;
      try {
        result3 = astronomerMajorSolarTerm(astronomer, astronomerNewMoonNear(astronomer, (newMoon1 + SYNODIC_GAP) | 0, true));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      const x6: i32 | ThrownUErrorCode = result2;
      const y = result3 as i32 | ThrownUErrorCode;
      let holds2: boolean =
        x6 instanceof ThrownUErrorCode
          ? y instanceof ThrownUErrorCode && x6.error === y.error
          : !(y instanceof ThrownUErrorCode) && x6 === y;
      if (!holds2) {
        let result4: i32 | ThrownUErrorCode;
        try {
          result4 = astronomerMajorSolarTerm(astronomer, newMoon2);
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result4 = e;
        }
        let result5: i32 | ThrownUErrorCode;
        try {
          result5 = astronomerMajorSolarTerm(astronomer, astronomerNewMoonNear(astronomer, (newMoon2 + SYNODIC_GAP) | 0, true));
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result5 = e;
        }
        const x7: i32 | ThrownUErrorCode = result4;
        const y2 = result5 as i32 | ThrownUErrorCode;
        holds2 =
          x7 instanceof ThrownUErrorCode
            ? y2 instanceof ThrownUErrorCode && x7.error === y2.error
            : !(y2 instanceof ThrownUErrorCode) && x7 === y2;
      }
      holds = holds2;
    }
    const hasLeap11Or12 = holds;
    const day = hasLeap11Or12 ? astronomerNewMoonNear(astronomer, (newMoon2 + SYNODIC_GAP) | 0, true) : newMoon2;
    if (!astronomer.hasFailed) calendarCachePut(astronomer.setting.caches.newYears, x, day);
    x3 = day;
  }
  const month2 = remEuclidI32(month, 12);
  let newMoon: i32 = astronomerNewMoonNear(astronomer, (x3 + (Math.imul(month2, 29) | 0)) | 0, true);
  const x4: i32 | null = checkedAddI32(newMoon, DAYS_FROM_1_TO_1970);
  if (x4 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const info = astronomerMonthInfo(astronomer, yearAndDay(x4)[0], newMoon);
  if (month2 !== ((info.month - 1) | 0) || isLeapMonth !== info.isLeapMonth)
    newMoon = astronomerNewMoonNear(astronomer, (newMoon + SYNODIC_GAP) | 0, true);
  const x5: i32 | null = checkedAddI32((newMoon - 1) | 0, EPOCH_START_AS_JULIAN_DAY);
  if (x5 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  if (astronomer.hasFailed) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return x5;
}

/** Rounds to the nearest integer. */
export function synodicMonthsBetween(day1: i32, day2: i32): i32 {
  "use inline";
  const months: number = (((day2 - day1) | 0) as number) / SYNODIC_MONTH;
  return i32OfFloat(months + numberCopysign(+0.5, +months));
}

export function chnsecalYearLength(cal: Pinned<Calendar>, eyear: i32): i32 {
  const eyear2 = (eyear + 1) | 0;
  const room = pinned(astronomerOf(cal));
  const next = astronomerMonthStart(room, eyear2, 0, false);
  const room2 = pinned(astronomerOf(cal));
  return (next - astronomerMonthStart(room2, eyear, 0, false)) | 0;
}

export function chnsecalComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  const days = (julianDay - EPOCH_START_AS_JULIAN_DAY) | 0;
  const x = cal.fields.gregorianDate;
  const gyear = x.year;
  const gmonth = x.month;
  const astronomer = pinned(astronomerOf(cal));
  const info = astronomerMonthInfo(astronomer, gyear, days);
  const newYear = astronomerLastNewYear(astronomer, gyear, days);
  const year = info.month < 11 || gmonth >= UCAL_JULY ? gyear : (gyear - 1) | 0;
  calendarSetDateFields(
    cal,
    Math.min(Math.max(year, 0 - LAST_YEAR), LAST_YEAR),
    (info.month - 1) | 0,
    (((days - info.thisMoon) | 0) + 1) | 0,
    (((days - newYear) | 0) + 1) | 0,
  );
  const value = (divEuclidI32((year - CYCLE_EPOCH) | 0, 60) + 1) | 0;
  if (CalendarField.Era < 24) cal.fields.values[CalendarField.Era] = value;
  if (CalendarField.Era < 24) cal.fields.stamps[CalendarField.Era] = INTERNALLY_SET;
  const value2 = (remEuclidI32((year - CYCLE_EPOCH) | 0, 60) + 1) | 0;
  if (CalendarField.Year < 24) cal.fields.values[CalendarField.Year] = value2;
  if (CalendarField.Year < 24) cal.fields.stamps[CalendarField.Year] = INTERNALLY_SET;
  const value3 = info.ordinalMonth;
  if (CalendarField.OrdinalMonth < 24) cal.fields.values[CalendarField.OrdinalMonth] = value3;
  if (CalendarField.OrdinalMonth < 24) cal.fields.stamps[CalendarField.OrdinalMonth] = INTERNALLY_SET;
  const value4 = bitOf(info.isLeapMonth);
  if (CalendarField.IsLeapMonth < 24) cal.fields.values[CalendarField.IsLeapMonth] = value4;
  if (CalendarField.IsLeapMonth < 24) cal.fields.stamps[CalendarField.IsLeapMonth] = INTERNALLY_SET;
}

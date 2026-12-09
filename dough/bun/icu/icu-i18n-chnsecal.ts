// Made by tools/from-rust/bun.sh.
import { bitOf, floatOf, int, u64 } from "dough";
import { i32OfFloat, i64OfFloat } from "../rust/integers.ts";
import { checkedSubI32, remEuclidI32 } from "../rust/rare.ts";
import { EPOCH_YEAR } from "./constants.ts";
import { SYNODIC_GAP, UCAL_DECEMBER } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_MILLIS_PER_HOUR } from "./constants-3.ts";
import { Astronomer, Calendar } from "./records.ts";
import { CalendarType } from "./records-2.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { JD_EPOCH, JULIAN_EPOCH_MS, ONE_DAY, SYNODIC_MONTH, TROPICAL_YEAR } from "./tables-3.ts";
import { CHINESE, DANGI } from "./tables-6.ts";
import { fieldsToDay } from "./icu-i18n-gregoimp.ts";
import { astroMoonAge, astroSun, calendarCacheGet, calendarCachePut, timeOfAngle } from "./icu-i18n-astro.ts";
import { synodicMonthsBetween } from "./icu-i18n-chnsecal-2.ts";

/** GMT+8 until 1911 except GMT+7 in 1897, GMT+9 from 1912, in years of 365 days from 1970. */
export function offsetInKorea(millis: number): i32 | null {
  const startOf = (year: i32, hoursBefore: i32): number =>
    ((Math.imul((year - EPOCH_YEAR) | 0, 365) | 0) as number) * ONE_DAY - ((Math.imul(hoursBefore, U_MILLIS_PER_HOUR) | 0) as number);
  const hours = millis >= startOf(1912, 8) ? 9 : millis >= startOf(1897, 8) && millis < startOf(1898, 7) ? 7 : 8;
  return hours * U_MILLIS_PER_HOUR;
}

export function astronomerOf(cal: Pinned<Calendar>): Astronomer {
  "use inline";
  const setting = cal.calendarType === CalendarType.Dangi ? DANGI : CHINESE;
  return new Astronomer(setting, false);
}

export function astronomerCached(
  astronomer: Pinned<Astronomer>,
  cache: Lasting<u64[]>,
  gyear: i32,
  find: (a: Pinned<Astronomer>, b: i32) => i32,
): i32 {
  const x: i32 | null = calendarCacheGet(cache, gyear);
  let x2: i32;
  if (x !== null) {
    x2 = x;
  } else {
    const day = find(astronomer, gyear);
    if (!astronomer.hasFailed) calendarCachePut(cache, gyear, day);
    x2 = day;
  }
  return x2;
}

/** Calls `find` with the start of the day `from` and returns the day of its result, or 0 after a failure. */
export function astronomerSearch_Fn(astronomer: Pinned<Astronomer>, from: number, find: (a: number) => number): number {
  const millis: number = from * ONE_DAY;
  const number: i32 | null = astronomer.setting.zoneOffset(millis);
  let x: i32;
  if (number !== null) {
    x = number;
  } else {
    astronomer.hasFailed = true as boolean;
    x = 0;
  }
  const from2: number = millis - (x as number);
  if (astronomer.hasFailed) return 0;
  const found: number = find(from2);
  const number2: i32 | null = astronomer.setting.zoneOffset(found);
  let x2: i32;
  if (number2 !== null) {
    x2 = number2;
  } else {
    astronomer.hasFailed = true as boolean;
    x2 = 0;
  }
  const local: number = found + (x2 as number);
  if (astronomer.hasFailed as boolean) return 0;
  return Math.floor(+(local / ONE_DAY));
}

/** Calls `find` with the start of the day `from` and returns the day of its result, or 0 after a failure. */
export function astronomerSearch_Fn_2(astronomer: Pinned<Astronomer>, from: number, find: (a: number) => number): number {
  const millis: number = from * ONE_DAY;
  const number: i32 | null = astronomer.setting.zoneOffset(millis);
  let x: i32;
  if (number !== null) {
    x = number;
  } else {
    astronomer.hasFailed = true as boolean;
    x = 0;
  }
  const from2: number = millis - (x as number);
  if (astronomer.hasFailed) return 0;
  const found: number = find(from2);
  const number2: i32 | null = astronomer.setting.zoneOffset(found);
  let x2: i32;
  if (number2 !== null) {
    x2 = number2;
  } else {
    astronomer.hasFailed = true as boolean;
    x2 = 0;
  }
  const local: number = found + (x2 as number);
  if (astronomer.hasFailed as boolean) return 0;
  return Math.floor(+(local / ONE_DAY));
}

/** Returns the day of the first new moon on or after a day, or of the last one before it. */
export function astronomerNewMoonNear(astronomer: Pinned<Astronomer>, days: i32, after: boolean): i32 {
  const moons: Lasting<[i32, i32][]> = astronomer.setting.newMoons;
  let found: [i32, i32] | null = null;
  for (const item of moons) {
    if (days === Math.max(item[0], item[1])) {
      found = item;
      break;
    }
  }
  const result: [i32, i32] | null = found;
  if (result !== null) {
    const wrong = result[0];
    const right = result[1];
    days = (days + ((wrong - right) | 0)) | 0;
  }
  const d: number = astronomerSearch_Fn_2(astronomer, days as number, (from: number): number =>
    timeOfAngle(astroMoonAge, from, 0, SYNODIC_MONTH, after),
  );
  const found2 = d < 2147483648 ? i32OfFloat(d) : -0x80000000;
  let found3: [i32, i32] | null = null;
  for (const item of moons) {
    if (found2 === item[0]) {
      found3 = item;
      break;
    }
  }
  const result2: [i32, i32] | null = found3;
  return result2 !== null ? result2[1] : found2;
}

/** Returns the number, modulo 12, of the 30 degrees of longitude in which the sun is at the start of a day. */
export function astronomerMajorSolarTerm(astronomer: Pinned<Astronomer>, days: i32): i32 {
  if (astronomer.hasFailed) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const days2 = (days - bitOf(astronomer.setting.earlyTerms.includes(days))) | 0;
  const millis: number = (days2 as number) * ONE_DAY;
  const number: i32 | null = astronomer.setting.zoneOffset(millis);
  let x: i32;
  if (number !== null) {
    x = number;
  } else {
    astronomer.hasFailed = true as boolean;
    x = 0;
  }
  const twelfths: number =
    (6 * astroSun((millis - (x as number) - JULIAN_EPOCH_MS) / ONE_DAY - JD_EPOCH)[0]) / floatOf(0x400921fb54442d18n);
  return remEuclidI32(((twelfths < 2147483648 ? i32OfFloat(twelfths) : -0x80000000) + 2) | 0, 12);
}

/** Returns true if one of the months from `new_moon1` to `new_moon2`, both included, has no major solar term. */
export function astronomerIsLeapMonthBetween(astronomer: Pinned<Astronomer>, newMoon1: i32, newMoon2: i32): boolean {
  while (newMoon2 >= newMoon1) {
    let result: i32 | ThrownUErrorCode;
    try {
      result = astronomerMajorSolarTerm(astronomer, newMoon2);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let result2: i32 | ThrownUErrorCode;
    try {
      result2 = astronomerMajorSolarTerm(astronomer, astronomerNewMoonNear(astronomer, (newMoon2 + SYNODIC_GAP) | 0, true));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    const x: i32 | ThrownUErrorCode = result;
    const y = result2 as i32 | ThrownUErrorCode;
    if (x instanceof ThrownUErrorCode ? y instanceof ThrownUErrorCode && x.error === y.error : !(y instanceof ThrownUErrorCode) && x === y)
      return true;
    newMoon2 = astronomerNewMoonNear(astronomer, (newMoon2 - SYNODIC_GAP) | 0, false);
  }
  return false;
}

export function astronomerLastNewYear(astronomer: Pinned<Astronomer>, gyear: i32, days: i32): i32 {
  const x: i32 | null = calendarCacheGet(astronomer.setting.caches.newYears, gyear);
  let x2: i32;
  if (x !== null) {
    x2 = x;
  } else {
    const x3: i32 | null = checkedSubI32(gyear, 1);
    let x4: i32;
    if (x3 !== null) {
      x4 = x3;
    } else {
      astronomer.hasFailed = true as boolean;
      x4 = 0;
    }
    const solsticeBefore = astronomerCached(
      astronomer,
      astronomer.setting.caches.winterSolstices,
      x4,
      (astronomer2: Pinned<Astronomer>, gyear2: i32): i32 => {
        const day: number = astronomerSearch_Fn(astronomer2, Number(fieldsToDay(gyear2, UCAL_DECEMBER, 1)), (a: number): number => {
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
          const x62: i32 = x6;
          result = x62;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = null;
        }
        const result2: i32 | null = result;
        let x5: i32;
        if (result2 !== null) {
          x5 = result2;
        } else {
          astronomer2.hasFailed = true as boolean;
          x5 = 0;
        }
        const x52: i32 = x5;
        return x52;
      },
    );
    const solsticeAfter = astronomerCached(
      astronomer,
      astronomer.setting.caches.winterSolstices,
      gyear,
      (astronomer2: Pinned<Astronomer>, gyear2: i32): i32 => {
        const day: number = astronomerSearch_Fn(astronomer2, Number(fieldsToDay(gyear2, UCAL_DECEMBER, 1)), (a: number): number => {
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
          const x62: i32 = x6;
          result = x62;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = null;
        }
        const result2: i32 | null = result;
        let x5: i32;
        if (result2 !== null) {
          x5 = result2;
        } else {
          astronomer2.hasFailed = true as boolean;
          x5 = 0;
        }
        const x52: i32 = x5;
        return x52;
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
      const x5: i32 | ThrownUErrorCode = result2;
      const y = result3 as i32 | ThrownUErrorCode;
      let holds2: boolean =
        x5 instanceof ThrownUErrorCode
          ? y instanceof ThrownUErrorCode && x5.error === y.error
          : !(y instanceof ThrownUErrorCode) && x5 === y;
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
        const x6: i32 | ThrownUErrorCode = result4;
        const y2 = result5 as i32 | ThrownUErrorCode;
        holds2 =
          x6 instanceof ThrownUErrorCode
            ? y2 instanceof ThrownUErrorCode && x6.error === y2.error
            : !(y2 instanceof ThrownUErrorCode) && x6 === y2;
      }
      holds = holds2;
    }
    const hasLeap11Or12 = holds;
    const day = hasLeap11Or12 ? astronomerNewMoonNear(astronomer, (newMoon2 + SYNODIC_GAP) | 0, true) : newMoon2;
    if (!astronomer.hasFailed) calendarCachePut(astronomer.setting.caches.newYears, gyear, day);
    x2 = day;
  }
  if (days < x2) {
    const gyear2 = (gyear - 1) | 0;
    const x3: i32 | null = calendarCacheGet(astronomer.setting.caches.newYears, gyear2);
    let x4: i32;
    if (x3 !== null) {
      x4 = x3;
    } else {
      const x5: i32 | null = checkedSubI32(gyear2, 1);
      let x6: i32;
      if (x5 !== null) {
        x6 = x5;
      } else {
        astronomer.hasFailed = true as boolean;
        x6 = 0;
      }
      const x62: i32 = x6;
      const solsticeBefore = astronomerCached(
        astronomer,
        astronomer.setting.caches.winterSolstices,
        x62,
        (astronomer2: Pinned<Astronomer>, gyear3: i32): i32 => {
          const day: number = astronomerSearch_Fn(astronomer2, Number(fieldsToDay(gyear3, UCAL_DECEMBER, 1)), (a: number): number => {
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
            const x7 = i64OfFloat(day);
            let x8: i32;
            if (x7 >= -0x80000000n && x7 <= 0x7fffffffn) {
              x8 = int(x7);
            } else {
              throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
            }
            const x82: i32 = x8;
            result = x82;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = null;
          }
          const result2: i32 | null = result;
          let x7: i32;
          if (result2 !== null) {
            x7 = result2;
          } else {
            astronomer2.hasFailed = true as boolean;
            x7 = 0;
          }
          const x72: i32 = x7;
          return x72;
        },
      );
      const solsticeAfter = astronomerCached(
        astronomer,
        astronomer.setting.caches.winterSolstices,
        gyear2,
        (astronomer2: Pinned<Astronomer>, gyear3: i32): i32 => {
          const day: number = astronomerSearch_Fn(astronomer2, Number(fieldsToDay(gyear3, UCAL_DECEMBER, 1)), (a: number): number => {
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
            const x7 = i64OfFloat(day);
            let x8: i32;
            if (x7 >= -0x80000000n && x7 <= 0x7fffffffn) {
              x8 = int(x7);
            } else {
              throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
            }
            const x82: i32 = x8;
            result = x82;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = null;
          }
          const result2: i32 | null = result;
          let x7: i32;
          if (result2 !== null) {
            x7 = result2;
          } else {
            astronomer2.hasFailed = true as boolean;
            x7 = 0;
          }
          const x72: i32 = x7;
          return x72;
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
        const x7: i32 | ThrownUErrorCode = result2;
        const y = result3 as i32 | ThrownUErrorCode;
        let holds2: boolean =
          x7 instanceof ThrownUErrorCode
            ? y instanceof ThrownUErrorCode && x7.error === y.error
            : !(y instanceof ThrownUErrorCode) && x7 === y;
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
          const x8: i32 | ThrownUErrorCode = result4;
          const y2 = result5 as i32 | ThrownUErrorCode;
          holds2 =
            x8 instanceof ThrownUErrorCode
              ? y2 instanceof ThrownUErrorCode && x8.error === y2.error
              : !(y2 instanceof ThrownUErrorCode) && x8 === y2;
        }
        holds = holds2;
      }
      const hasLeap11Or12 = holds;
      const day = hasLeap11Or12 ? astronomerNewMoonNear(astronomer, (newMoon2 + SYNODIC_GAP) | 0, true) : newMoon2;
      if (!astronomer.hasFailed) calendarCachePut(astronomer.setting.caches.newYears, gyear2, day);
      x4 = day;
    }
    return x4;
  }
  return x2;
}

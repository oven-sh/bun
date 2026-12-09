"use dough";

export const SECOND = 1000;
export const MINUTE = 60000;
export const HOUR = 3600000;
export const DAY = 86400000;

export function modulo(x: int, by: int): int {
  return x - Math.floor(x / by) * by;
}

// Years that begin in March end with their leap day, and 400 of them have 146097 days. 719468 days lie between 0000-03-01 and 1970-01-01.

/** The number of the first day of a month, which counts from 0, in a year from -400000 on. */
export function firstDayOf(year: int, month: int): int {
  const y = (year + 1001 * 400 - (month < 2 ? 1 : 0)) >>> 0, century = Math.trunc(y / 100);
  const inYear = Math.trunc(((153 * (month < 2 ? month + 10 : month - 2) + 2) >>> 0) / 5);
  return y * 365 + (y >>> 2) - century + (century >>> 2) + inYear - 719468 - 1001 * 146097;
}

/** So many times 400 years are added, so that no day that a date can have is negative. */
const ERAS = 720;
let lastDay: PerThread<int> = -719468;
let lastCivil: PerThread<u32> = (ERAS * 400 * 512 + 2 * 32 + 1) >>> 0;

/** The year, four bits for the month and five for the date. Years are taken to begin in March, so that the leap day comes last. */
function civilOf(day: int): u32 {
  "use noinline";
  const quarters = ((day + 719468 + ERAS * 146097) * 4 + 3) >>> 0;
  const inCentury = (quarters % 146097 | 3) >>> 0;
  const inYear = (inCentury % 1461) >>> 2;
  const fifths = inYear * 5 + 2;
  const month = Math.trunc(fifths / 153);
  const year = Math.trunc(quarters / 146097) * 100 + Math.trunc(inCentury / 1461) + (month < 10 ? 0 : 1);
  lastDay = day;
  return (lastCivil = (year * 512 + (month < 10 ? month + 2 : month - 10) * 32 + Math.trunc((fifths % 153) / 5) + 1) >>> 0);
}

export class Civil implements Value {
  readonly year: int;
  readonly month: int;
  readonly date: int;

  constructor(time: int) {
    "use inline";
    const day = Math.floor(time / DAY);
    const all = day === lastDay ? lastCivil : civilOf(day);
    this.year = (all >>> 9) - ERAS * 400;
    this.month = (all >>> 5) & 15;
    this.date = all & 31;
  }
}

export function weekDay(day: int): int {
  return modulo(day + 4, 7);
}

export function makeTime(hour: number, minute: number, second: number, ms: number): number {
  return Math.trunc(hour) * HOUR + Math.trunc(minute) * MINUTE + Math.trunc(second) * SECOND + Math.trunc(ms);
}

export function makeDay(year: number, month: number, date: number): number {
  const m = Math.trunc(month), isInYear = m >= 0 && m < 12;
  const y = Math.trunc(year) + (isInYear ? 0 : Math.floor(m / 12));
  if (!(Math.abs(y) <= 400000)) return NaN;
  const rest = isInYear ? m : m % 12;
  return firstDayOf(y as int, (rest < 0 ? rest + 12 : rest) as int) + Math.trunc(date) - 1;
}

export function makeDate(day: number, time: number): number {
  return day * DAY + time;
}

export function timeClip(time: number): number {
  return Math.abs(time) <= 8.64e15 ? Math.trunc(time) + 0 : NaN;
}

export const MONTHS = "JanFebMarAprMayJunJulAugSepOctNovDec";
export const DAYS = "SunMonTueWedThuFriSat";

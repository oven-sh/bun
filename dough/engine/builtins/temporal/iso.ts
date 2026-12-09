"use dough";
// Dates and times of ISO 8601
import { makeLatin1, TextBuilder } from "dough";
import { throwRange } from "../../index.ts";
import { Civil } from "../date-math.ts";
import { AUTO, MINUTE } from "./options.ts";
import { DAY, floor, Mode, modulo, NS, roundNumber, signOf, Span, Unit } from "./span.ts";

export const isLeapYear = (year: number): boolean => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

export function daysInMonth(year: number, month: number): number {
  return month === 2 ? (isLeapYear(year) ? 29 : 28) : month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Since 1970-01-01. The month is one of the twelve. */
export function daysTo(year: number, month: number, day: number): number {
  const y = month < 3 ? year - 1 : year;
  const inYear = floor((153 * (month < 3 ? month + 9 : month - 3) + 2) / 5);
  return y * 365 + floor(y / 4) - floor(y / 100) + floor(y / 400) + inYear + day - 719469;
}

export const isValidDate = (year: number, month: number, day: number): boolean =>
  month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);

export const pad = (n: number, width: int): string => String(n).padStart(width, "0");

function putTwo(out: Uint8Array, at: int, n: int): void {
  out[at] = (48 + Math.trunc(n / 10)) & 255;
  out[at + 1] = (48 + (n % 10)) & 255;
}

export class IsoDate implements Value {
  constructor(
    readonly year: number,
    readonly month: number,
    readonly day: number,
  ) {}

  static ofDays(count: number): IsoDate {
    if (Math.abs(count) <= 1e8) {
      const c = new Civil((count | 0) * 86400000);
      return new IsoDate(c.year, c.month + 1, c.date);
    }
    const days = count + 719468;
    const era = floor(days / 146097);
    const inEra = days - era * 146097;
    const y = floor((inEra - floor(inEra / 1460) + floor(inEra / 36524) - floor(inEra / 146096)) / 365);
    const inYear = inEra - (365 * y + floor(y / 4) - floor(y / 100));
    const m = floor((5 * inYear + 2) / 153);
    return new IsoDate(y + era * 400 + (m < 10 ? 0 : 1), m < 10 ? m + 3 : m - 9, inYear - floor((153 * m + 2) / 5) + 1);
  }

  static checked(year: number, month: number, day: number): IsoDate {
    return isValidDate(year, month, day) ? new IsoDate(year, month, day) : throwRange("Temporal: the date is invalid");
  }

  get days(): number {
    return daysTo(this.year, this.month, this.day);
  }

  plusDays(count: number): IsoDate {
    return IsoDate.ofDays(this.days + count);
  }

  compare(other: IsoDate): number {
    return signOf(this.year - other.year || this.month - other.month || this.day - other.day);
  }

  withinLimits(): IsoDate {
    const fits = Math.abs(this.year) < 1e6 && this.days >= -100000001 && this.days <= 1e8;
    return fits ? new IsoDate(this.year, this.month, this.day) : throwRange("date time is out of range of ECMAScript representation");
  }

  monthWithinLimits(): IsoDate {
    const months = this.year * 12 + this.month;
    const fits = months >= -271821 * 12 + 4 && months <= 275760 * 12 + 9;
    return fits ? new IsoDate(this.year, this.month, this.day) : throwRange("year and month are out of range of ECMAScript representation");
  }

  get dayOfWeek(): number {
    return modulo(this.days + 3, 7) + 1;
  }

  /** It is in the same week, and tells the year that the week belongs to. */
  get thursday(): IsoDate {
    return this.plusDays(4 - this.dayOfWeek);
  }

  get yearText(): string {
    return this.year >= 0 && this.year <= 9999 ? pad(this.year, 4) : (this.year < 0 ? "-" : "+") + pad(Math.abs(this.year), 6);
  }

  toString(): string {
    if (this.year < 0 || this.year > 9999) return this.yearText + "-" + pad(this.month, 2) + "-" + pad(this.day, 2);
    const [year, month, day] = [this.year | 0, this.month | 0, this.day | 0];
    return makeLatin1(10, out => {
      putTwo(out, 0, Math.trunc(year / 100));
      putTwo(out, 2, year % 100);
      putTwo(out, 5, month);
      putTwo(out, 8, day);
      out[4] = out[7] = 45;
    });
  }
}

// A date with a time is a `Span` since 1970-01-01T00:00 on the same clock, and a time is a number of nanoseconds since midnight.

export function checkDays(days: number): void {
  if (Math.abs(days) > 1e8) throwRange("date time is out of range of ECMAScript representation");
}

export function clockWithinLimits(clock: Span): Span {
  const fits = clock.compare(new Span(-100000001, 0)) > 0 && clock.days <= 1e8;
  return fits ? clock : throwRange("date time is out of range of ECMAScript representation");
}

const PER_LARGER: number[] = [24, 60, 60, 1000, 1000, 1000];

export function partOfTime(ns: number, unit: Unit): number {
  return floor(ns / NS[unit]) % PER_LARGER[unit - Unit.Hour];
}

/** `parts` are the hours down to the nanoseconds. */
export function regulatedTime(parts: number[], rejects: boolean): number {
  let ns: number = 0;
  for (let i = 0; i < 6; i++) {
    if (rejects && (parts[i] < 0 || parts[i] >= PER_LARGER[i])) throwRange("Temporal: the time is out of range");
    ns += Math.min(Math.max(parts[i], 0), PER_LARGER[i] - 1) * NS[Unit.Hour + i];
  }
  return ns;
}

/** It can be a whole day. */
export function roundedTime(ns: number, increment: number, unit: Unit, mode: Mode): number {
  const over = unit <= Unit.Hour ? ns : ns % NS[unit - 1];
  return ns - over + roundNumber(over, NS[unit] * increment, mode);
}

export function roundedClock(clock: Span, increment: number, unit: Unit, mode: Mode): Span {
  return Span.of(clock.days, roundedTime(clock.ns, increment, unit, mode));
}

export function fractionText(ns: number, digits: number): string {
  if (ns === 0 && digits === AUTO) return "";
  const all = pad(ns, 9);
  let length = digits === AUTO ? 9 : digits | 0;
  if (digits === AUTO) while (length > 0 && all[length - 1] === "0") length--;
  return length === 0 ? "" : "." + all.slice(0, length);
}

export function timeText(ns: number, digits: number): string {
  const seconds = Math.floor(ns / 1e9) >>> 0;
  const out = new TextBuilder();
  const add = (n: int): void => (out.addCode(48 + Math.trunc(n / 10)), out.addCode(48 + (n % 10)));
  add(Math.trunc(seconds / 3600) % 24);
  out.addCode(58);
  add(Math.trunc(seconds / 60) % 60);
  if (digits === MINUTE) return out.finish();
  out.addCode(58);
  add(seconds % 60);
  out.add(fractionText(ns - seconds * 1e9, digits));
  return out.finish();
}

export const clockText = (clock: Span, digits: number): string => IsoDate.ofDays(clock.days).toString() + "T" + timeText(clock.ns, digits);

export function offsetText(ns: number): string {
  return (ns < 0 ? "-" : "+") + timeText(Math.abs(ns) % DAY, ns % 6e10 === 0 ? MINUTE : AUTO);
}

export const roundedOffsetText = (ns: number): string => offsetText(roundNumber(ns, 6e10, Mode.HalfExpand));

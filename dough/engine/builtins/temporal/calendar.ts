"use dough";
// What all calendars have in common
import { throwRange, throwType } from "../../index.ts";
import { daysTo, IsoDate, pad } from "./iso.ts";
import { DateSpan, floor, modulo, trunc, Unit } from "./span.ts";
import type { TimeZone } from "./zone.ts";

export class Era {
  constructor(
    readonly name: string,
    readonly alias: string,
    /** The year in which it has its year 1 */
    readonly first: number,
    readonly goesBack: boolean,
    /** The day on which it begins, if that is not the first of that year */
    readonly since: number = NaN,
  ) {}
}

export class Day implements Value {
  constructor(
    readonly year: number,
    /** From 1, leap months included */
    readonly month: number,
    readonly day: number,
  ) {}
}

/** What is not given is NaN or null. */
export class Fields {
  era: string | null = null;
  eraYear: number = NaN;
  year: number = NaN;
  month: number = NaN;
  monthCode: string | null = null;
  day: number = NaN;
  /** The hours down to the nanoseconds */
  readonly time: number[] = [NaN, NaN, NaN, NaN, NaN, NaN];
  offset: string | null = null;
  zone: TimeZone | null = null;
}

export const enum Kind {
  Date,
  YearMonth,
  MonthDay,
}

const outOfRange = (): never => throwRange("date time is out of range of ECMAScript representation");

export abstract class Calendar {
  /** The latest comes first. */
  constructor(
    readonly id: string,
    readonly eras: Era[],
  ) {}

  /** The number of the first day of a month that there is, since 1970-01-01 */
  abstract startOf(year: number, month: number): number;
  /** It is at most one off. */
  abstract yearNear(days: number): number;

  monthsIn(year: number): number {
    return 12;
  }

  monthsBefore(year: number): number {
    return year * this.monthsIn(year);
  }

  /** The inverse of that */
  yearOfMonth(months: number): number {
    return floor(months / this.monthsIn(0));
  }

  /** The place of the leap month, or 0 */
  leapMonthIn(year: number): number {
    return 0;
  }

  isValidCode(code: string): boolean {
    return code.length === 3 && code >= "M01" && code <= "M" + pad(this.monthsIn(0), 2);
  }

  /** What stands in for a leap month in a year that does not have it */
  withoutLeap(code: string): string {
    return code.slice(0, 3);
  }

  isLeapYear(year: number): boolean {
    return this.daysInYear(year) > 365;
  }

  /** The most that a month with that code has in any year */
  mostDaysIn(code: string): number {
    let most: number = 0;
    const near = this.yearNear(0);
    for (let year = near - 40; year < near + 40; year++) {
      if (this.hasCode(year, code)) most = Math.max(most, this.daysIn(year, this.monthOf(year, code)));
    }
    return most;
  }

  get isIso(): boolean {
    return this.id === "iso8601";
  }

  daysIn(year: number, month: number): number {
    return (month < this.monthsIn(year) ? this.startOf(year, month + 1) : this.startOf(year + 1, 1)) - this.startOf(year, month);
  }

  daysInYear(year: number): number {
    return this.startOf(year + 1, 1) - this.startOf(year, 1);
  }

  dayOf(date: IsoDate): Day {
    const days = date.days;
    let year = this.yearNear(days) + 1;
    while (this.startOf(year, 1) > days) year--;
    let month = Math.min(floor((days - this.startOf(year, 1)) / 29) + 1, this.monthsIn(year));
    while (this.startOf(year, month) > days) month--;
    return new Day(year, month, days - this.startOf(year, month) + 1);
  }

  dateOf(year: number, month: number, day: number): IsoDate {
    return IsoDate.ofDays(this.startOf(year, month) + day - 1);
  }

  codeOf(year: number, month: number): string {
    const leap = this.leapMonthIn(year);
    return "M" + pad(leap > 0 && month >= leap ? month - 1 : month, 2) + (month === leap ? "L" : "");
  }

  hasCode(year: number, code: string): boolean {
    return code.length === 3 || this.leapMonthIn(year) === Number(code.slice(1, 3)) + 1;
  }

  /** The year has it. */
  monthOf(year: number, code: string): number {
    const leap = this.leapMonthIn(year);
    const n = Number(code.slice(1, 3));
    return code.length === 4 || (leap > 0 && n >= leap) ? n + 1 : n;
  }

  private constrained(year: number, code: string, rejects: boolean): number {
    if (this.hasCode(year, code)) return this.monthOf(year, code);
    return rejects ? throwRange("Temporal: the year has no such month") : this.monthOf(year, this.withoutLeap(code));
  }

  eraOf(date: IsoDate, year: number): Era | null {
    return this.eras.find(era => era.goesBack || (isNaN(era.since) ? year >= era.first : date.days >= era.since)) ?? this.eras.at(-1) ?? null;
  }

  private regulated(year: number, month: number, day: number, rejects: boolean): IsoDate {
    if (Math.abs(year) > 1e6) outOfRange();
    const months = this.monthsIn(year);
    const most = this.daysIn(year, Math.min(month, months));
    if (rejects && (month > months || day > most)) throwRange("Temporal: the date is out of range");
    return this.dateOf(year, Math.min(month, months), Math.min(day, most));
  }

  /** The first of the month that is so many after the first month of the year */
  private balanced(year: number, months: number): Day {
    const all = this.monthsBefore(year) + months;
    const found = this.yearOfMonth(all);
    return new Day(found, all - this.monthsBefore(found) + 1, 1);
  }

  add(date: IsoDate, by: DateSpan, rejects: boolean): IsoDate {
    if (by.years === 0 && by.months === 0) return IsoDate.ofDays(date.days + by.weeks * 7 + by.days).withinLimits();
    const from = this.dayOf(date);
    const year = from.year + by.years;
    if (!this.isIso && (Math.abs(year) > 1e6 || Math.abs(by.months) > 1e7)) outOfRange();
    const to = this.balanced(year, this.constrained(year, this.codeOf(from.year, from.month), rejects) - 1 + by.months);
    const most = this.daysIn(to.year, to.month);
    if (rejects && from.day > most) throwRange("Temporal: the date is out of range");
    return IsoDate.ofDays(this.startOf(to.year, to.month) + Math.min(from.day, most) - 1 + by.weeks * 7 + by.days).withinLimits();
  }

  private surpasses(sign: number, from: Day, to: Day, years: number, months: number): boolean {
    const year = from.year + years;
    const code = this.codeOf(from.year, from.month);
    const target = this.codeOf(to.year, to.month);
    if (sign * (year - to.year || (code === target ? from.day - to.day : code > target ? 1 : -1)) > 0) return true;
    const moved = this.balanced(year, this.constrained(year, code, false) - 1 + months);
    return sign * (moved.year - to.year || moved.month - to.month || from.day - to.day) > 0;
  }

  until(one: IsoDate, two: IsoDate, largest: Unit): DateSpan {
    const sign = two.compare(one);
    if (largest >= Unit.Week || sign === 0) {
      const days = two.days - one.days;
      return largest === Unit.Week ? DateSpan.of(0, 0, trunc(days / 7), days % 7) : DateSpan.of(0, 0, 0, days);
    }
    const from = this.dayOf(one);
    const to = this.dayOf(two);
    let years = largest === Unit.Year ? to.year - from.year : 0;
    while (years !== 0 && this.surpasses(sign, from, to, years, 0)) years -= sign;
    const start = this.constrained(from.year + years, this.codeOf(from.year, from.month), false);
    let months = this.monthsBefore(to.year) + to.month - this.monthsBefore(from.year + years) - start;
    while (months !== 0 && this.surpasses(sign, from, to, years, months)) months -= sign;
    const moved = this.balanced(from.year + years, start - 1 + months);
    const reached = this.startOf(moved.year, moved.month) + Math.min(from.day, this.daysIn(moved.year, moved.month)) - 1;
    return DateSpan.of(years, months, 0, two.days - reached);
  }

  fieldsOf(date: IsoDate, kind: Kind): Fields {
    const { year, month, day } = this.dayOf(date);
    const f = new Fields();
    f.monthCode = this.codeOf(year, month);
    if (kind !== Kind.YearMonth) f.day = day;
    if (kind !== Kind.MonthDay) f.year = year;
    return f;
  }

  /** Changes `f`. */
  merge(f: Fields, more: Fields): Fields {
    const hasMonth = !isNaN(more.month) || more.monthCode !== null;
    if (hasMonth) f.month = more.month;
    if (hasMonth) f.monthCode = more.monthCode;
    if (!isNaN(more.year) || !isNaN(more.eraYear) || more.era !== null) f.year = more.year;
    f.era = more.era;
    f.eraYear = more.eraYear;
    if (!isNaN(more.day)) f.day = more.day;
    for (let i = 0; i < 6; i++) if (!isNaN(more.time[i])) f.time[i] = more.time[i];
    f.offset = more.offset ?? f.offset;
    return f;
  }

  private resolve(f: Fields, kind: Kind): void {
    const needsYear = kind !== Kind.MonthDay || (!this.isIso && (f.monthCode === null || !isNaN(f.month)));
    if (needsYear && isNaN(f.year) && (f.era === null || isNaN(f.eraYear))) throwType("year property must be present");
    if ((f.era === null) !== isNaN(f.eraYear)) throwType("era and eraYear must be provided together");
    if (kind !== Kind.YearMonth && isNaN(f.day)) throwType("day property must be present");
    if (isNaN(f.month) && f.monthCode === null) throwType("Either month or monthCode property must be provided");
    const name = f.era;
    if (name !== null) {
      const era = this.eras.find(e => e.name === name || e.alias === name) ?? throwRange("Temporal: the era is invalid");
      const year = era.goesBack ? era.first + 1 - f.eraYear : era.first - 1 + f.eraYear;
      if (!isNaN(f.year) && f.year !== year) throwRange("year and eraYear do not match");
      f.year = year;
    }
    const code = f.monthCode;
    if (code === null) return;
    if (!this.isValidCode(code)) throwRange("Invalid monthCode property");
    if (Math.abs(f.year) > 1e6 && !this.isIso) outOfRange();
    if (isNaN(f.year) && !this.isIso) return;
    const month = this.constrained(f.year, code, false);
    if (!isNaN(f.month) && f.month !== month) throwRange("month and monthCode properties must match if both are provided");
    f.month = month;
  }

  private toDate(f: Fields, rejects: boolean): IsoDate {
    if (f.monthCode !== null) this.constrained(f.year, f.monthCode, rejects);
    return this.regulated(f.year, f.month, f.day, rejects);
  }

  dateFrom(f: Fields, rejects: boolean): IsoDate {
    this.resolve(f, Kind.Date);
    return this.toDate(f, rejects).withinLimits();
  }

  yearMonthFrom(f: Fields, rejects: boolean): IsoDate {
    this.resolve(f, Kind.YearMonth);
    f.day = 1;
    return this.toDate(f, rejects).monthWithinLimits();
  }

  monthDayFrom(f: Fields, rejects: boolean): IsoDate {
    this.resolve(f, Kind.MonthDay);
    if (this.isIso) {
      const { month, day } = this.regulated(isNaN(f.year) ? 1972 : modulo(f.year, 400), f.month, f.day, rejects);
      return new IsoDate(1972, month, day);
    }
    if (!isNaN(f.year)) {
      const { year, month, day } = this.dayOf(this.toDate(f, rejects).withinLimits());
      return this.referenceFor(this.codeOf(year, month), day, rejects);
    }
    const most = this.mostDaysIn(f.monthCode!);
    if (rejects && f.day > most) throwRange("Temporal: the date is out of range");
    return this.referenceFor(f.monthCode!, Math.min(f.day, most), rejects);
  }

  /** The last such day from 1900 to 1972, or else the first up to 2035 */
  private referenceFor(code: string, day: number, rejects: boolean): IsoDate {
    const last = daysTo(1972, 12, 31);
    const find = (year: number): number => {
      const month = this.hasCode(year, code) ? this.monthOf(year, code) : 0;
      return month > 0 && day <= this.daysIn(year, month) ? this.startOf(year, month) + day - 1 : NaN;
    };
    const near = this.yearNear(last);
    for (let year = near + 1; year >= near - 76; year--) {
      const days = find(year);
      if (days <= last && days >= daysTo(1900, 1, 1)) return IsoDate.ofDays(days);
    }
    for (let year = near - 1; year <= near + 66; year++) {
      const days = find(year);
      if (days > last && days <= daysTo(2035, 12, 31)) return IsoDate.ofDays(days);
    }
    if (rejects || code.length === 3) throwRange("Temporal: there is no such day");
    return this.referenceFor(this.withoutLeap(code), day, rejects);
  }
}

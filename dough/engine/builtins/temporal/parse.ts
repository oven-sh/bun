"use dough";
// The texts that Temporal reads
import { asciiLower, ch } from "dough";
import { throwRange } from "../../index.ts";
import { daysInMonth, isValidDate } from "./iso.ts";
import { floor, NS, Unit } from "./span.ts";

export const enum Form {
  DateTime = 1,
  Zoned = 2,
  Instant = 4,
  Time = 8,
  MonthDay = 16,
  YearMonth = 32,
  Any = 63,
}

export class Parsed {
  /** These are NaN if they are not given. */
  year: number = NaN;
  month: number = NaN;
  day: number = NaN;
  time: number = NaN;
  offset: number = NaN;
  offsetHasSeconds = false;
  isUTC = false;
  zone: string | null = null;
  calendar: string | null = null;
}

const isDigit = (c: int): boolean => (c ^ 48) < 10;
const isLetter = (c: int): boolean => (c | 32) >= 97 && (c | 32) <= 122;

class Cursor {
  at = 0;

  constructor(readonly text: string) {}

  get isDone(): boolean {
    return this.at === this.text.length;
  }

  peek(): int {
    return this.at < this.text.length ? this.text.charCodeAt(this.at) : 0;
  }

  skip(among: string): boolean {
    const c = this.peek();
    for (let i = 0; i < among.length; i++) if (among.charCodeAt(i) === c) return this.at++, true;
    return false;
  }

  /** NaN if there are not so many, or if they say more than `most` */
  digits(count: int, most: number): number {
    let n: number = 0;
    for (let i = 0; i < count; i++) {
      if (this.at + i >= this.text.length || !isDigit(this.text.charCodeAt(this.at + i))) return NaN;
      n = n * 10 + (this.text.charCodeAt(this.at + i) ^ 48);
    }
    if (n > most) return NaN;
    this.at += count;
    return n;
  }

  /** In billionths. 0 if there is none. */
  fraction(): number {
    if (!this.skip(".,")) return 0;
    const from = this.at;
    while (isDigit(this.peek())) this.at++;
    const count = this.at - from;
    return count < 1 || count > 9 ? NaN : Number(this.text.slice(from, this.at).padEnd(9, "0"));
  }

  number(): number {
    const from = this.at;
    let n: number = 0;
    for (; isDigit(this.peek()); this.at++) n = n * 10 + (this.peek() ^ 48);
    return from === this.at ? NaN : n < 9e15 ? n : Number(this.text.slice(from, this.at));
  }

  /** Where the next letter is among these small ones, or -1 */
  letterIn(among: string): int {
    const c = this.peek() | 32;
    this.at++;
    for (let i = 0; i < among.length; i++) if (among.charCodeAt(i) === c) return i;
    return -1;
  }
}

class Reader extends Cursor {
  found = new Parsed();

  private year(): boolean {
    const isNegative = this.peek() === ch("-");
    const year = this.skip("+-") ? this.digits(6, 999999) : this.digits(4, 9999);
    this.found.year = isNegative ? 0 - year : year;
    return year > 0 || (year === 0 && !isNegative);
  }

  yearMonth(): boolean {
    if (!this.year()) return false;
    this.skip("-");
    this.found.day = 1;
    return (this.found.month = this.digits(2, 12)) > 0;
  }

  monthDay(): boolean {
    if (this.text.startsWith("--", this.at)) this.at += 2;
    const month = (this.found.month = this.digits(2, 12));
    this.skip("-");
    const day = (this.found.day = this.digits(2, 31));
    return month > 0 && day > 0 && day <= daysInMonth(1972, month);
  }

  date(): boolean {
    if (!this.year()) return false;
    const isExtended = this.skip("-");
    this.found.month = this.digits(2, 12);
    if (isExtended && !this.skip("-")) return false;
    this.found.day = this.digits(2, 31);
    return isValidDate(this.found.year, this.found.month, this.found.day);
  }

  /** Hours, and perhaps minutes and seconds */
  private clock(mostSeconds: number): number {
    const hours = this.digits(2, 23) * NS[Unit.Hour];
    const isExtended = this.skip(":");
    if (!isExtended && !isDigit(this.peek())) return hours;
    const minutes = hours + this.digits(2, 59) * NS[Unit.Minute];
    if (isExtended ? !this.skip(":") : !isDigit(this.peek())) return minutes;
    this.found.offsetHasSeconds = true;
    return minutes + Math.min(this.digits(2, mostSeconds), 59) * 1e9 + this.fraction();
  }

  time(): boolean {
    this.found.time = this.clock(60);
    this.found.offsetHasSeconds = false;
    return this.found.time >= 0;
  }

  /** There need not be one. */
  offset(mayBeZ: boolean): boolean {
    if (mayBeZ && this.skip("Zz")) return (this.found.isUTC = true);
    const isNegative = this.peek() === ch("-");
    if (!this.skip("+-")) return true;
    const size = this.clock(59);
    this.found.offset = isNegative ? 0 - size : size;
    return size >= 0;
  }

  annotations(): boolean {
    let isCritical = false;
    for (let isFirst = true; this.skip("["); isFirst = false) {
      const isFlagged = this.skip("!");
      const end = this.text.indexOf("]", this.at);
      if (end < 0) return false;
      const inside = this.text.slice(this.at, end);
      const equals = inside.indexOf("=");
      this.at = end + 1;
      if (equals < 0) {
        if (!isFirst || !isZoneId(inside)) return false;
        this.found.zone = inside;
        continue;
      }
      const key = inside.slice(0, equals);
      if (!isKey(key) || !isAnnotationValue(inside.slice(equals + 1))) return false;
      if (key !== "u-ca" ? isFlagged : this.found.calendar !== null && (isFlagged || isCritical)) return false;
      if (key !== "u-ca") continue;
      this.found.calendar ??= inside.slice(equals + 1);
      isCritical ||= isFlagged;
    }
    return this.isDone;
  }
}

function every(text: string, test: (c: int, i: int) => boolean): boolean {
  for (let i = 0; i < text.length; i++) if (!test(text.charCodeAt(i), i)) return false;
  return text !== "";
}

const isKey = (key: string): boolean =>
  every(key, (c, i) => (c >= 97 && c <= 122) || c === ch("_") || (i > 0 && (isDigit(c) || c === ch("-"))));

const isAnnotationValue = (value: string): boolean => value.split("-").every(part => every(part, c => isLetter(c) || isDigit(c)));

/** In nanoseconds, or NaN */
export function offsetIn(text: string, mayHaveSeconds: boolean): number {
  const r = new Reader(text);
  return r.offset(false) && r.isDone && (mayHaveSeconds || !r.found.offsetHasSeconds) ? r.found.offset : NaN;
}

export function offsetHasSeconds(text: string): boolean {
  const r = new Reader(text);
  return r.offset(false) && r.found.offsetHasSeconds;
}

export function isZoneId(text: string): boolean {
  if (text.startsWith("+") || text.startsWith("-")) return !isNaN(offsetIn(text, false));
  const fits = (c: int, i: int): boolean =>
    isLetter(c) || c === ch(".") || c === ch("_") || (i > 0 && (isDigit(c) || c === ch("-") || c === ch("+")));
  return text.split("/").every(part => every(part, fits));
}

function dateTime(text: string, forms: int): Parsed | null {
  const r = new Reader(text);
  if (!r.date()) return null;
  const hasTime = r.skip(" Tt");
  if (hasTime && !(r.time() && r.offset(true))) return null;
  if (!r.annotations()) return null;
  const { isUTC, offset, zone } = r.found;
  if ((forms & Form.Zoned) !== 0 && zone !== null) return r.found;
  if ((forms & Form.Instant) !== 0 && (isUTC || !isNaN(offset))) return r.found;
  const plain = Form.DateTime | Form.MonthDay | Form.YearMonth | (hasTime ? Form.Time : 0);
  return (forms & plain) !== 0 && !isUTC ? r.found : null;
}

function timeAlone(text: string): Parsed | null {
  const r = new Reader(text);
  const isMarked = r.skip("Tt");
  if (!r.time() || !r.offset(false)) return null;
  const end = r.at;
  if (!r.annotations()) return null;
  if (isMarked) return r.found;
  const asMonthDay = new Reader(text.slice(0, end));
  const asYearMonth = new Reader(text.slice(0, end));
  return (asMonthDay.monthDay() && asMonthDay.isDone) || (asYearMonth.yearMonth() && asYearMonth.isDone) ? null : r.found;
}

function partOfDate(text: string, hasYear: boolean): Parsed | null {
  const r = new Reader(text);
  if (!(hasYear ? r.yearMonth() : r.monthDay()) || !r.annotations()) return null;
  return asciiLower(r.found.calendar ?? "iso8601") === "iso8601" ? r.found : null;
}

export function tryToParse(text: string, forms: int): Parsed | null {
  return (
    dateTime(text, forms) ??
    ((forms & Form.Time) !== 0 ? timeAlone(text) : null) ??
    ((forms & Form.MonthDay) !== 0 ? partOfDate(text, false) : null) ??
    ((forms & Form.YearMonth) !== 0 ? partOfDate(text, true) : null)
  );
}

export function parse(text: string, forms: int): Parsed {
  return tryToParse(text, forms) ?? throwRange("'" + text.slice(0, 100) + "' is not a valid Temporal string");
}

export function parseCalendar(text: string): string {
  const parsed = tryToParse(text, Form.Any);
  if (parsed !== null) return parsed.calendar ?? "iso8601";
  return isAnnotationValue(text) ? text : throwRange("'" + text.slice(0, 100) + "' is not a valid calendar identifier");
}

/** By `Unit` */
export function parseDuration(text: string): number[] {
  const wrong = (): never => throwRange("'" + text.slice(0, 100) + "' is not a valid Duration string");
  const r = new Cursor(text);
  const parts: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const isNegative = text.startsWith("-");
  r.skip("+-");
  if (!r.skip("Pp") || r.isDone) wrong();
  let next = 0;
  while (!r.isDone) {
    if (next <= Unit.Hour && r.skip("Tt")) next = Unit.Hour + 10;
    const isTime = next >= 10;
    const whole = r.number();
    const before = r.at;
    const fraction = isTime ? r.fraction() : 0;
    const hasFraction = r.at > before;
    const unit = r.isDone ? -1 : r.letterIn(isTime ? "----hms" : "ymwd");
    if (isNaN(whole + fraction) || unit < next % 10 || (isTime && unit < Unit.Hour) || (hasFraction && !r.isDone)) wrong();
    parts[unit] = whole;
    next = unit + 1 + (isTime ? 10 : 0);
    let rest = hasFraction ? fraction * (NS[unit] / 1e9) : 0;
    for (let smaller = unit + 1; hasFraction && smaller <= Unit.Nanosecond; smaller++) {
      parts[smaller] = floor(rest / NS[smaller]);
      rest %= NS[smaller];
    }
  }
  return isNegative ? parts.map(n => 0 - n) : parts;
}

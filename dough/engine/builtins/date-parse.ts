"use dough";
import { HOUR, makeDate, makeDay, makeTime, MINUTE, MONTHS, timeClip } from "./date-math.ts";
import { toUTC } from "./date-zone.ts";

const BLANKS = "\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000\ufeff";

class Reader implements Value {
  /** What is there. 0 at the end. */
  now: u16;

  constructor(
    readonly text: string,
    public at: int = 0,
  ) {
    this.now = at < text.length ? text.charCodeAt(at) : 0;
  }

  next(): void {
    this.now = ++this.at < this.text.length ? this.text.charCodeAt(this.at) : 0;
  }

  skip(c: u16): boolean {
    if (this.now !== c) return false;
    this.next();
    return true;
  }

  isDigit(): boolean {
    return this.now >= 48 && this.now <= 57;
  }

  private isBlank(): boolean {
    return this.now >= 0xa0 && BLANKS.includes(this.text[this.at]);
  }

  /** All from "A" on that is not a blank. Gives its first four letters, in lower case, a byte each. 0 if there is nothing */
  word(): u32 {
    let start: u32 = 0;
    for (; this.now > 64 && !this.isBlank(); this.next()) if (start < 1 << 24) start = start * 256 + Math.min(this.now | 32, 255);
    return start;
  }

  isAfterTime(): boolean {
    const c = this.now;
    if (c === 0 || c === 32 || c === 43 || c === 45 || c === 9 || c === 10 || c === 12 || c === 13 || this.isBlank()) return true;
    return new Reader(this.text, this.at).word() === 122;
  }

  number(): int {
    let n = 0;
    for (; this.isDigit(); this.next()) n = Math.min(n * 10 + this.now - 48, 999999999);
    return n;
  }

  /** NaN unless there are that many digits. */
  digits(count: int): number {
    let n = 0;
    for (let i = 0; i < count; i++, this.next()) {
      if (!this.isDigit()) return NaN;
      n = n * 10 + this.now - 48;
    }
    return n;
  }

  milliseconds(): number {
    if (!this.isDigit()) return NaN;
    let ms = 0;
    for (let unit = 100; this.isDigit(); this.next(), unit = Math.trunc(unit / 10)) ms += (this.now - 48) * unit;
    return ms;
  }

  /** 1, -1 or 0. */
  sign(): int {
    return this.skip(43) ? 1 : this.skip(45) ? -1 : 0;
  }

  skipComment(): void {
    for (let depth = 1; depth > 0 && this.at < this.text.length; this.next()) depth += this.now === 40 ? 1 : this.now === 41 ? -1 : 0;
  }
}

function dayOf(year: number, month: number, date: number): number {
  return month >= 1 && month <= 12 && date >= 1 && date <= 31 ? makeDay(year, month - 1, date) : NaN;
}

function timeOf(hour: number, minute: number, second: number, ms: number): number {
  const time = makeTime(hour, minute, second, ms);
  return minute < 60 && second < 60 && time <= 24 * HOUR ? time : NaN;
}

function offsetOf(sign: int, hours: number, minutes: number): number {
  return hours < 24 && minutes < 60 ? sign * (hours * HOUR + minutes * MINUTE) : NaN;
}

/** The last one that did not depend on the zone */
let lastText: PerThread<string | null> = null;
let lastTime: PerThread<number> = NaN;
let wasLocal: PerThread<boolean> = false;

function fromLocal(time: number): number {
  wasLocal = true;
  return toUTC(time);
}

function parseISO(text: string): number {
  const r = new Reader(text);
  const sign = r.sign();
  const year = r.digits(sign === 0 ? 4 : 6);
  if (sign < 0 && year === 0) return NaN;
  const month = r.skip(45) ? r.digits(2) : 1;
  const day = dayOf(sign < 0 ? -year : year, month, r.skip(45) ? r.digits(2) : 1);
  if (r.at === text.length) return makeDate(day, 0);
  if (!r.skip(84) && !r.skip(116)) return NaN;
  const hour = r.digits(2);
  const minute = r.skip(58) ? r.digits(2) : NaN;
  const hasSeconds = r.skip(58);
  const second = hasSeconds ? r.digits(2) : 0;
  const time = makeDate(day, timeOf(hour, minute, second, hasSeconds && r.skip(46) ? r.milliseconds() : 0));
  if (r.at === text.length) return fromLocal(time);
  let offset = 0;
  if (!r.skip(90) && !r.skip(122)) {
    const ahead = r.sign();
    const hours = ahead === 0 ? NaN : r.digits(2);
    r.skip(58);
    offset = offsetOf(ahead, hours, r.digits(2));
  }
  return r.at === text.length ? time - offset : NaN;
}

function asWord(text: string): u32 {
  return new Reader(text).word();
}

const ZONES = "z ut utc gmt est edt cst cdt mst mdt pst pdt".split(" ").map(asWord);
const HOURS_BEHIND = [0, 0, 0, 0, 5, 4, 6, 5, 7, 6, 8, 7];
const MONTH_WORDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => asWord(MONTHS.slice(3 * i, 3 * i + 3)));
const AM = 0x616d;
const PM = 0x706d;

function monthOf(word: u32): int {
  return MONTH_WORDS.indexOf(word < 1 << 24 ? word : word >>> 8);
}

/** What `toString` and `toUTCString` print, and what else has always been accepted. */
function parseLegacy(text: string): number {
  const r = new Reader(text);
  const numbers: int[] = [];
  let month = -1;
  let hour = -1;
  let rest = 0;
  let offset: number | null = null;
  let hasOffset = false;
  while (r.now !== 0) {
    const from = r.at;
    const hasBegun = numbers.length > 0 || hour >= 0;
    const word = r.word();
    if (r.isDigit()) {
      if (word !== 0 && (month = monthOf(word)) < 0) return NaN;
      const first = r.at;
      const n = r.number();
      if (r.skip(58)) {
        if (hour >= 0 || !r.isDigit()) return NaN;
        hour = n;
        const minute = r.number();
        const hasSeconds = r.skip(58);
        const second = hasSeconds ? r.number() : 0;
        const hasFraction = hasSeconds && r.skip(46);
        if (!hasFraction && !r.isAfterTime()) return NaN;
        rest = timeOf(0, minute, second, hasFraction ? r.milliseconds() : 0);
        continue;
      }
      const isNegative = first === 1 && r.at === 7 && text.startsWith("-");
      if (isNegative && n === 0) return NaN;
      numbers.push(isNegative ? 0 - n : n);
      r.skip(45);
    } else if (word !== 0) {
      const zone = ZONES.indexOf(word);
      if ((word === AM || word === PM) && hour >= 0) {
        if (hour > 12) return NaN;
        hour = (hour % 12) + (word === PM ? 12 : 0);
      } else if (zone >= 0 && numbers.length > 0) {
        offset = (0 - HOURS_BEHIND[zone]) * HOUR;
      } else if (monthOf(word) >= 0) {
        month = monthOf(word);
        r.skip(45);
      } else if (hasBegun) {
        return NaN;
      }
    } else if (r.skip(40)) {
      r.skipComment();
    } else if ((offset === 0 || (offset === null && hour >= 0)) && !hasOffset && (r.now === 43 || r.now === 45)) {
      const sign = r.sign();
      const n = r.number();
      if (r.at - from === 1 || r.at - from > 5) return NaN;
      offset = r.at - from > 3 ? offsetOf(sign, Math.trunc(n / 100), n % 100) : offsetOf(sign, n, r.skip(58) ? r.number() : 0);
      hasOffset = true;
    } else {
      if (hasBegun && (r.now === 43 || r.now === 45 || r.now === 41)) return NaN;
      r.next();
    }
  }
  if (numbers.length === 0 || numbers.length > (month < 0 ? 3 : 2)) return NaN;
  numbers.push(1, 1);
  const startsWithYear = numbers[0] > 31 || numbers[0] <= 0;
  const at = startsWithYear ? 0 : month < 0 ? 2 : 1;
  const year = numbers[at] + (numbers[at] < 0 || numbers[at] > 99 ? 0 : numbers[at] < 50 ? 2000 : 1900);
  const first = startsWithYear ? 1 : 0;
  const day = month < 0 ? dayOf(year, numbers[first], numbers[first + 1]) : dayOf(year, month + 1, numbers[first]);
  const time = makeDate(day, timeOf(Math.max(hour, 0), 0, 0, rest));
  return offset === null ? fromLocal(time) : time - offset;
}

export function parseDate(text: string): number {
  if (text === lastText) return lastTime;
  wasLocal = false;
  const iso = parseISO(text);
  const time = timeClip(iso === iso ? iso : parseLegacy(text));
  if (!wasLocal && text.length < 80) (lastText = text), (lastTime = time);
  return time;
}

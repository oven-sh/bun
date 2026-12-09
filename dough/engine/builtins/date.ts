"use dough";
import { flat, TextBuilder } from "dough";
import * as E from "../index.ts";
import { Args, JSObject, Loose, method, P, realm, Shape, toNumber } from "../index.ts";
import type { JS } from "../index.ts";
import { Civil, DAY, DAYS, HOUR, makeDate, makeDay, makeTime, MINUTE, MONTHS, SECOND, timeClip } from "./date-math.ts";
import { parseDate } from "./date-parse.ts";
import { ageOfZone, IN_UTC, offsetAt, periodAt, toUTC, zoneNameAt } from "./date-zone.ts";

export class DateObject extends Loose {
  /** The parts that were asked for last. See `SHIFTS`. */
  day: i32 = 0;
  /** From bit 27 on in which zone. With 0 there they are yet to be found out. */
  clock: i32 = 0;

  constructor(
    shape: Shape,
    public time: number,
  ) {
    super(shape);
  }

  moveTo(time: number): number {
    this.clock = 0;
    return (this.time = time);
  }

  /** Unless it is invalid */
  hasParts(isLocal: boolean): boolean {
    "use inline";
    return this.clock >>> 27 === (isLocal ? ageOfZone : IN_UTC) || takeApart(this, isLocal);
  }

  className(): string {
    return "Date";
  }
}

function thisDate(self: JS): DateObject {
  if (!(self instanceof DateObject)) E.throwType("Type error");
  return self;
}

function toLocal(time: int): int {
  return time + offsetAt(time);
}

const enum Part {
  Year,
  Month,
  Date,
  Hours,
  Minutes,
  Seconds,
  Milliseconds,
  Day,
}

/** The day that was asked about last. */
let midnight: int = 0;
let today = new Civil(0);
let dayOfWeek: int = 4;

function turnTo(time: int): void {
  "use noinline";
  const day = Math.floor(time / DAY) | 0;
  midnight = day * DAY;
  today = new Civil(time);
  dayOfWeek = ((day + 4 + 7 * 20000000) >>> 0) % 7;
}

function sinceMidnight(time: int): u32 {
  if (time < midnight || time >= midnight + DAY) turnTo(time);
  return (time - midnight) >>> 0;
}

/** By `Part` */
export const SHIFTS: i32[] = [12, 8, 3, 22, 16, 10, 0, 0];
export const MASKS: i32[] = [-1, 15, 31, 31, 63, 63, 1023, 7];
export const isOfClock = (part: int): boolean => part >= Part.Hours && part <= Part.Milliseconds;

function takeApart(date: DateObject, isLocal: boolean): boolean {
  "use noinline";
  if (date.time !== date.time) return false;
  const since = sinceMidnight(isLocal ? toLocal(date.time as int) : (date.time as int));
  const minutes = Math.trunc(since / MINUTE), seconds = Math.trunc(since / SECOND) % 60;
  date.day = (today.year << 12) | (today.month << 8) | (today.date << 3) | dayOfWeek;
  date.clock = ((isLocal ? ageOfZone : IN_UTC) << 27) | (Math.trunc(minutes / 60) << 22) | (minutes % 60 << 16) | (seconds << 10) | since % SECOND;
  return true;
}

function partOf(time: int, part: Part): int {
  return partOfToday(sinceMidnight(time), part);
}

function partOfToday(since: u32, part: Part): int {
  switch (part) {
    case Part.Year:
      return today.year;
    case Part.Month:
      return today.month;
    case Part.Date:
      return today.date;
    case Part.Hours:
      return 0 + Math.trunc(since / HOUR);
    case Part.Minutes:
      return Math.trunc(since / MINUTE) % 60;
    case Part.Seconds:
      return Math.trunc(since / SECOND) % 60;
    case Part.Milliseconds:
      return since % SECOND;
    case Part.Day:
      return dayOfWeek;
  }
}

/** `MakeFullYear` */
function fullYear(year: number): number {
  const y = Math.trunc(year);
  return y >= 0 && y <= 99 ? 1900 + y : y;
}

function fromArguments(args: Args): number {
  const part = (i: int, otherwise: number): number => (i < args.length ? toNumber(args.at(i)) : otherwise);
  const year = part(0, NaN), month = part(1, 0), date = part(2, 1), hours = part(3, 0), minutes = part(4, 0), seconds = part(5, 0);
  return makeDate(makeDay(fullYear(year), month, date), makeTime(hours, minutes, seconds, part(6, 0)));
}

function fromValue(v: JS): number {
  if (v instanceof DateObject) return v.time;
  const p = E.toPrimitive(v, "default");
  return typeof p === "string" ? parseDate(p) : timeClip(toNumber(p));
}

/** `count` parts from `first` on become `a`, `b`, `c` and `d`. */
function setParts(date: DateObject, time: number, isLocal: boolean, first: Part, count: int, a: number, b: number, c: number, d: number): number {
  if (time !== time && first !== Part.Year) return NaN;
  const since = sinceMidnight(time !== time ? 0 : isLocal ? toLocal(time as int) : (time as int));
  const part = (which: Part): number => {
    const k = which - first;
    return k < 0 || k >= count ? partOfToday(since, which) : k === 0 ? a : k === 1 ? b : k === 2 ? c : d;
  };
  const made = first < Part.Hours ?
    makeDay(part(Part.Year), part(Part.Month), part(Part.Date)) * DAY + since :
    midnight + makeTime(part(Part.Hours), part(Part.Minutes), part(Part.Seconds), part(Part.Milliseconds));
  return date.moveTo(timeClip(isLocal ? toUTC(made) : made));
}

// ── text ──

function padded(n: int, length: int): string {
  return String(n).padStart(length, "0");
}

function addTwo(out: TextBuilder, before: u16, n: int): void {
  out.addCode(before);
  out.addCode(48 + Math.trunc(n / 10));
  out.addCode(48 + (n % 10));
}

function addName(out: TextBuilder, names: string, i: int): void {
  for (let at = i * 3; at < i * 3 + 3; at++) out.addCode(names.charCodeAt(at));
}

function addYear(out: TextBuilder, year: int): void {
  if (year < 0 || year > 9999) return out.add((year < 0 ? "-" : "") + padded(Math.abs(year), 4));
  addTwo(out, 48 + Math.trunc(year / 1000), Math.trunc(year / 10) % 100);
  out.addCode(48 + (year % 10));
}

function addClock(out: TextBuilder, before: u16, t: int): void {
  const since = sinceMidnight(t);
  addTwo(out, before, partOfToday(since, Part.Hours));
  addTwo(out, 58, partOfToday(since, Part.Minutes));
  addTwo(out, 58, partOfToday(since, Part.Seconds));
}

function addDate(out: TextBuilder, t: int): void {
  addName(out, DAYS, partOf(t, Part.Day));
  out.addCode(32);
  addName(out, MONTHS, today.month);
  addTwo(out, 32, today.date);
  out.addCode(32);
  addYear(out, today.year);
}

function offsetText(offset: int, between: string): string {
  const minutes = Math.trunc(Math.abs(offset) / MINUTE);
  return "GMT" + (offset < 0 ? "-" : "+") + padded(Math.trunc(minutes / 60) % 24, 2) + between + padded(minutes % 60, 2);
}

function zoneText(time: int): string {
  const name = zoneNameAt(time);
  const shown = typeof name === "string" ? name : name === 0 ? "GMT" : offsetText(name, ":");
  return flat(" " + offsetText(offsetAt(time), "") + " (" + shown + ")");
}

function fullText(time: int): string {
  const period = periodAt(time);
  const out = new TextBuilder();
  addDate(out, time + period.offset);
  addClock(out, 32, time + period.offset);
  out.add((period.shown ??= zoneText(time)));
  return out.finish();
}

function dateText(time: int): string {
  const out = new TextBuilder();
  addDate(out, toLocal(time));
  return out.finish();
}

const timeText = (time: int): string => fullText(time).slice(dateText(time).length + 1);

function utcText(t: int): string {
  const out = new TextBuilder();
  addName(out, DAYS, partOf(t, Part.Day));
  out.addCode(44);
  addTwo(out, 32, today.date);
  out.addCode(32);
  addName(out, MONTHS, today.month);
  out.addCode(32);
  addYear(out, today.year);
  addClock(out, 32, t);
  out.add(" GMT");
  return out.finish();
}

export function isoText(t: int): string {
  const inSecond = partOf(t, Part.Milliseconds);
  const year = today.year;
  const out = new TextBuilder();
  if (year >= 0 && year <= 9999) addYear(out, year);
  else out.add((year < 0 ? "-" : "+") + padded(Math.abs(year), 6));
  addTwo(out, 45, today.month + 1);
  addTwo(out, 45, today.date);
  addClock(out, 84, t);
  addTwo(out, 46, Math.trunc(inSecond / 10));
  out.addCode(48 + (inSecond % 10));
  out.addCode(90);
  return out.finish();
}

function minutesText(t: int): string {
  return ":" + padded(partOf(t, Part.Minutes), 2) + ":" + padded(partOf(t, Part.Seconds), 2);
}

function localeDateText(time: int): string {
  const c = new Civil(toLocal(time));
  return c.month + 1 + "/" + c.date + "/" + (c.year > 0 ? c.year : 1 - c.year);
}

function localeTimeText(time: int): string {
  const t = toLocal(time);
  const hours = partOf(t, Part.Hours);
  return (hours % 12 === 0 ? 12 : hours % 12) + minutesText(t) + (hours < 12 ? " AM" : " PM");
}

function textMethod(proto: JSObject, name: Atom, text: Own<(time: int) => string>): JSObject {
  return method(proto, name, 0, self => {
    const time = thisDate(self).time;
    return time === time ? text(time as int) : "Invalid Date";
  });
}

function installText(proto: JSObject): void {
  textMethod(proto, "toDateString", dateText);
  method(proto, "toISOString", 0, self => {
    const time = thisDate(self).time;
    if (time !== time) E.throwRange("Invalid Date");
    return isoText(time as int);
  });
  method(proto, "toJSON", 1, self => {
    const o = E.toObject(self);
    const time = E.toPrimitive(o, "number");
    return typeof time === "number" && !isFinite(time) ? null : E.call0(E.callableOr("toISOString is not a function", o.getProp("toISOString")), o);
  });
  textMethod(proto, "toLocaleDateString", localeDateText);
  textMethod(proto, "toLocaleString", time => localeDateText(time) + ", " + localeTimeText(time));
  textMethod(proto, "toLocaleTimeString", localeTimeText);
  textMethod(proto, "toString", fullText);
  textMethod(proto, "toTimeString", timeText);
  proto.append("toGMTString", textMethod(proto, "toUTCString", utcText), P.Hidden);
}

function installPart(proto: JSObject, name: string, part: Part, most: u8, isLocal: boolean): void {
  const [shift, mask, inClock] = [SHIFTS[part], MASKS[part], isOfClock(part)];
  method(proto, E.keyOfString("get" + name), 0, self => {
    const date = thisDate(self);
    return date.hasParts(isLocal) ? ((inClock ? date.clock : date.day) >> shift) & mask : NaN;
  });
  if (most === 0) return;
  method(proto, E.keyOfString("set" + name), most, (self, args) => {
    const date = thisDate(self);
    const time = date.time;
    const count = Math.max(Math.min(args.length, most), 1);
    const given = (i: int): number => (i < count ? toNumber(args.at(i)) : 0);
    const a = given(0), b = given(1), c = given(2);
    return setParts(date, time, isLocal, part, count, a, b, c, given(3));
  });
}

/** What tests have set the time to, or NaN, and in which realm */
export const clock = { fixed: NaN as number, of: null as E.Realm | null, skipped: 0 as int };

export function now(): number {
  return isNaN(clock.fixed) || clock.of !== realm ? E.dateToTell(Date.now()) + clock.skipped : clock.fixed;
}

const textOfNow = (time: number): string => (isNaN(time) ? "Invalid Date" : fullText(time as int));

export function installDate(): void {
  const proto = E.newProto(realm.objectProto);
  const c = E.constructor("Date", 7, proto, (self, args, newTarget) => {
    if (newTarget === undefined) return textOfNow(timeClip(now()));
    const time = args.length === 0 ? timeClip(now()) : args.length === 1 ? fromValue(args.at(0)) : timeClip(toUTC(fromArguments(args)));
    return new DateObject(
      E.shapeFor(newTarget, r => E.rootShape(r.intrinsic("Date.prototype"))),
      time,
    );
  });
  E.global("Date", c);
  method(c, "now", 0, () => now());
  method(c, "parse", 1, (self, args) => parseDate(E.toStr(args.at(0))));
  method(c, "UTC", 7, (self, args) => timeClip(fromArguments(args)));
  for (const isLocal of [true, false]) {
    const prefix = isLocal ? "" : "UTC";
    installPart(proto, prefix + "Date", Part.Date, 1, isLocal);
    installPart(proto, prefix + "Day", Part.Day, 0, isLocal);
    installPart(proto, prefix + "FullYear", Part.Year, 3, isLocal);
    installPart(proto, prefix + "Hours", Part.Hours, 4, isLocal);
    installPart(proto, prefix + "Milliseconds", Part.Milliseconds, 1, isLocal);
    installPart(proto, prefix + "Minutes", Part.Minutes, 3, isLocal);
    installPart(proto, prefix + "Month", Part.Month, 2, isLocal);
    installPart(proto, prefix + "Seconds", Part.Seconds, 2, isLocal);
  }
  method(proto, "getTime", 0, self => thisDate(self).time);
  method(proto, "getTimezoneOffset", 0, self => {
    const time = thisDate(self).time;
    return time !== time ? time : 0 - Math.trunc(offsetAt(time as int) / MINUTE);
  });
  method(proto, "getYear", 0, self => {
    const time = thisDate(self).time;
    return time !== time ? time : new Civil(toLocal(time as int)).year - 1900;
  });
  method(proto, "setTime", 1, (self, args) => thisDate(self).moveTo(timeClip(toNumber(args.at(0)))));
  method(proto, "setYear", 1, (self, args) => {
    const date = thisDate(self);
    const time = date.time;
    return setParts(date, time, true, Part.Year, 1, fullYear(toNumber(args.at(0))), 0, 0, 0);
  });
  installText(proto);
  method(proto, "valueOf", 0, self => thisDate(self).time);
  const toPrimitive = E.newNative("[Symbol.toPrimitive]", 1, (self, args) => {
    const o = E.objectOr("Date.prototype[Symbol.toPrimitive] expected |this| to be an object.", self);
    if (args.length === 0) E.throwType("Date.prototype[Symbol.toPrimitive] expected a first argument.");
    const hint = args.at(0);
    if (typeof hint !== "string") E.throwType("Primitive hint is not a string.");
    if (hint !== "string" && hint !== "default" && hint !== "number")
      E.throwType("Expected primitive hint to match one of 'default', 'number', 'string'.");
    return E.ordinaryToPrimitive(o, hint === "number" ? "number" : "string");
  });
  proto.append(E.symToPrimitive, toPrimitive, P.Configurable);
  realm.intrinsics.set("Date.toPrimitive", toPrimitive);
}

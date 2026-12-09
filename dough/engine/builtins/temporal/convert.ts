"use dough";
// From any value to what Temporal works with
import * as E from "../../index.ts";
import { JSObject, throwRange, throwType } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Calendar, Fields, Kind } from "./calendar.ts";
import { calendarNamed, ISO } from "./calendars.ts";
import { checkDays, IsoDate, regulatedTime } from "./iso.ts";
import { Duration, InCalendar, Instant, MonthDay, newDate, newDateTime, newDuration, newMonthDay, newYearMonth, newZoned } from "./objects.ts";
import { PlainDate, PlainDateTime, PlainTime, YearMonth, Zoned } from "./objects.ts";
import { disambiguationOf, integralNumber, Offset, offsetOptionOf, optionsOf, Pick, positiveNumber, rejects, wholeNumber } from "./options.ts";
import { Form, offsetIn, parse, parseCalendar, Parsed, parseDuration } from "./parse.ts";
import { Span, Unit } from "./span.ts";
import { TimeZone, zoneIn, zoneWithId } from "./zone.ts";

export const enum Want {
  Year = 1,
  Month = 2,
  Day = 4,
  Date = 7,
  Time = 8,
  Offset = 16,
  Zone = 32,
  /** One at least has to be there. */
  Some = 64,
  OnlyWithZone = 128,
}

function textOf(v: JS, what: string): string {
  return typeof v === "string" ? v : throwType("can only convert to " + what + " from object or string values");
}

export function toCalendar(v: JS): Calendar {
  if (v instanceof InCalendar) return v.calendar;
  return calendarNamed(parseCalendar(typeof v === "string" ? v : throwType("calendar must be a string")));
}

/** As constructors take it */
export function calendarArgument(v: JS): Calendar {
  return v === undefined ? ISO : calendarNamed(typeof v === "string" ? v : throwType("calendar must be a string"));
}

function calendarOf(o: JSObject): Calendar {
  if (o instanceof InCalendar) return o.calendar;
  const v = o.getProp("calendar");
  return v === undefined ? ISO : toCalendar(v);
}

export function toZone(v: JS): TimeZone {
  if (v instanceof Zoned) return v.zone;
  return zoneIn(typeof v === "string" ? v : throwType("time zone must be a string or ZonedDateTime"));
}

function toMonthCode(v: JS): string {
  const code = E.toPrimitive(v, "string");
  if (typeof code !== "string") throwType("monthCode must be a string");
  const isDigit = (i: int): boolean => (code.charCodeAt(i) ^ 48) < 10;
  const fits = (code.length === 3 || (code.length === 4 && code[3] === "L")) && code[0] === "M" && isDigit(1) && isDigit(2) && code !== "M00";
  return fits ? code : throwRange("Invalid monthCode property");
}

function toOffset(v: JS): string {
  const text = E.toPrimitive(v, "string");
  if (typeof text !== "string") throwType("offset must be a string");
  return isNaN(offsetIn(text, true)) ? throwRange("offset is not a valid UTC offset string") : text;
}

/** `PrepareCalendarFields` */
export function fieldsFrom(calendar: Calendar, o: JSObject, wants: int): Fields {
  const f = new Fields();
  let hasAny = false;
  const read = (want: Want, name: Atom, take: (v: JS) => void): void => {
    const v = (wants & want) === 0 ? undefined : o.getProp(name);
    if (v === undefined) return;
    hasAny = true;
    take(v);
  };
  const time = (name: Atom, unit: Unit): void => read(Want.Time, name, v => void (f.time[unit - Unit.Hour] = wholeNumber(v)));
  read(Want.Day, "day", v => void (f.day = positiveNumber(v)));
  if (calendar.eras.length > 0) read(Want.Year, "era", v => void (f.era = E.toStr(v)));
  if (calendar.eras.length > 0) read(Want.Year, "eraYear", v => void (f.eraYear = wholeNumber(v)));
  time("hour", Unit.Hour);
  time("microsecond", Unit.Microsecond);
  time("millisecond", Unit.Millisecond);
  time("minute", Unit.Minute);
  read(Want.Month, "month", v => void (f.month = positiveNumber(v)));
  read(Want.Month, "monthCode", v => void (f.monthCode = toMonthCode(v)));
  time("nanosecond", Unit.Nanosecond);
  read(Want.Offset, "offset", v => void (f.offset = toOffset(v)));
  time("second", Unit.Second);
  read(Want.Zone, "timeZone", v => void (f.zone = toZone(v)));
  if ((wants & Want.OnlyWithZone) !== 0 && f.zone === null) throwType("timeZone property must be present");
  read(Want.Year, "year", v => void (f.year = wholeNumber(v)));
  if ((wants & Want.Some) !== 0 && !hasAny) throwType("Object must contain at least one Temporal property");
  return f;
}

export const timeOf = (f: Fields, isStrict: boolean): number =>
  regulatedTime(
    f.time.map(n => n || 0),
    isStrict,
  );

/** `InterpretTemporalDateTimeFields` */
export function clockFrom(calendar: Calendar, f: Fields, isStrict: boolean): Span {
  const { days } = calendar.dateFrom(f, isStrict);
  return new Span(days, timeOf(f, isStrict));
}

export function expectPartial(v: JS): JSObject {
  const isPartial = v instanceof JSObject && !(v instanceof InCalendar || v instanceof PlainTime);
  if (!isPartial || E.getV(v, "calendar") !== undefined || E.getV(v, "timeZone") !== undefined) {
    throwType("argument must be an object without calendar and timeZone");
  }
  return v as JSObject;
}

const dateIn = (p: Parsed): IsoDate => new IsoDate(p.year, p.month, p.day);
const calendarIn = (p: Parsed): Calendar => calendarNamed(p.calendar ?? "iso8601");

/** Options that make no difference are looked at all the same. */
function checked<T>(value: T, options: JS): T {
  if (options !== undefined) rejects(optionsOf(options));
  return value;
}

const isStrict = (options: JS): boolean => options !== undefined && rejects(optionsOf(options));

export function toDate(v: JS, options: JS = undefined): PlainDate {
  if (v instanceof PlainDate || v instanceof PlainDateTime || v instanceof Zoned) return newDate(checked(v.isoDate(), options), v.calendar);
  if (v instanceof JSObject) {
    const calendar = calendarOf(v);
    const f = fieldsFrom(calendar, v, Want.Date);
    return newDate(calendar.dateFrom(f, isStrict(options)), calendar);
  }
  const p = parse(textOf(v, "PlainDate"), Form.DateTime);
  return newDate(dateIn(p), checked(calendarIn(p), options));
}

export function toTime(v: JS, options: JS = undefined): number {
  if (v instanceof PlainTime) return checked(v.ns, options);
  if (v instanceof PlainDateTime || v instanceof Zoned) return checked(v.clock.ns, options);
  if (!(v instanceof JSObject)) return checked(parse(textOf(v, "PlainTime"), Form.Time).time, options);
  const f = fieldsFrom(ISO, v, Want.Time | Want.Some);
  return timeOf(f, isStrict(options));
}

export function toDateTime(v: JS, options: JS = undefined): PlainDateTime {
  if (v instanceof PlainDateTime || v instanceof Zoned) return newDateTime(checked(v.clock, options), v.calendar);
  if (v instanceof PlainDate) return newDateTime(new Span(v.date.days, 0), checked(v.calendar, options));
  if (v instanceof JSObject) {
    const calendar = calendarOf(v);
    const f = fieldsFrom(calendar, v, Want.Date | Want.Time);
    return newDateTime(clockFrom(calendar, f, isStrict(options)), calendar);
  }
  const p = parse(textOf(v, "PlainDateTime"), Form.DateTime);
  return newDateTime(new Span(dateIn(p).days, p.time || 0), checked(calendarIn(p), options));
}

export function toYearMonth(v: JS, options: JS = undefined): YearMonth {
  if (v instanceof YearMonth) return newYearMonth(v.date, checked(v.calendar, options));
  if (v instanceof JSObject) {
    const calendar = calendarOf(v);
    const f = fieldsFrom(calendar, v, Want.Year | Want.Month);
    return newYearMonth(calendar.yearMonthFrom(f, isStrict(options)), calendar);
  }
  const p = parse(textOf(v, "PlainYearMonth"), Form.YearMonth);
  const calendar = checked(calendarIn(p), options);
  return newYearMonth(calendar.yearMonthFrom(calendar.fieldsOf(dateIn(p).monthWithinLimits(), Kind.YearMonth), false), calendar);
}

export function toMonthDay(v: JS, options: JS = undefined): MonthDay {
  if (v instanceof MonthDay) return newMonthDay(v.date, checked(v.calendar, options));
  if (v instanceof JSObject) {
    const calendar = calendarOf(v);
    const f = fieldsFrom(calendar, v, Want.Date);
    return newMonthDay(calendar.monthDayFrom(f, isStrict(options)), calendar);
  }
  const p = parse(textOf(v, "PlainMonthDay"), Form.MonthDay);
  const calendar = checked(calendarIn(p), options);
  if (calendar.isIso) return newMonthDay(new IsoDate(1972, p.month, p.day), calendar);
  return newMonthDay(calendar.monthDayFrom(calendar.fieldsOf(dateIn(p).withinLimits(), Kind.MonthDay), false), calendar);
}

export function toInstant(v: JS): Span {
  if (v instanceof Instant || v instanceof Zoned) return v.at;
  const p = parse(textOf(E.toPrimitive(v, "string"), "Instant"), Form.Instant);
  const at = Span.of(dateIn(p).days, p.time - (p.isUTC ? 0 : p.offset));
  checkDays(at.days);
  return at.asInstant();
}

function instantIn(p: Parsed, zone: TimeZone, pick: Pick, how: Offset): Span {
  if (isNaN(p.time)) return zone.startOfDay(dateIn(p));
  const clock = new Span(dateIn(p).days, p.time);
  return p.isUTC ? zone.interpret(clock, 0, pick, Offset.Use, false) : zone.interpret(clock, p.offset, pick, how, !p.offsetHasSeconds);
}

export const offsetOf = (f: Fields): number => (f.offset === null ? NaN : offsetIn(f.offset, true));

export function toZoned(v: JS, given: JS = undefined): Zoned {
  const calendar = v instanceof JSObject ? calendarOf(v) : null;
  const isMade = v instanceof Zoned;
  const wants = Want.Date | Want.Time | Want.Offset | Want.Zone | Want.OnlyWithZone;
  const f = v instanceof JSObject && !isMade ? fieldsFrom(calendar!, v, wants) : null;
  const p = calendar === null ? parse(textOf(v, "ZonedDateTime"), Form.Zoned) : null;
  const zone = p !== null ? zoneWithId(p.zone!) : f !== null ? f.zone! : toZone(v);
  const used = calendar ?? calendarIn(p!);
  const options = optionsOf(given);
  const pick = disambiguationOf(options);
  const how = offsetOptionOf(options, Offset.Reject);
  const strict = rejects(options);
  if (v instanceof Zoned) return newZoned(v.at, zone, used);
  return newZoned(p !== null ? instantIn(p, zone, pick, how) : zone.interpret(clockFrom(used, f!, strict), offsetOf(f!), pick, how, false), zone, used);
}

export function relativeTo(options: JSObject): PlainDate | Zoned | null {
  const v = options.getProp("relativeTo");
  if (v === undefined) return null;
  if (v instanceof Zoned || v instanceof PlainDate) return v;
  if (v instanceof PlainDateTime) return newDate(v.isoDate(), v.calendar);
  if (v instanceof JSObject) {
    const calendar = calendarOf(v);
    const f = fieldsFrom(calendar, v, Want.Date | Want.Time | Want.Offset | Want.Zone);
    const clock = clockFrom(calendar, f, false);
    const zone = f.zone;
    if (zone === null) return newDate(IsoDate.ofDays(clock.days), calendar);
    return newZoned(zone.interpret(clock, offsetOf(f), Pick.Compatible, Offset.Reject, false), zone, calendar);
  }
  const p = parse(textOf(v, "relativeTo"), Form.Zoned | Form.DateTime);
  const zone = p.zone === null ? null : zoneWithId(p.zone);
  const calendar = calendarIn(p);
  return zone === null ? newDate(dateIn(p), calendar) : newZoned(instantIn(p, zone, Pick.Compatible, Offset.Reject), zone, calendar);
}

/** What `o` does not have is as in `others`. */
export function partsFrom(o: JS, others: number[]): number[] {
  if (!(o instanceof JSObject)) throwType("argument must be an object");
  const parts = others.slice();
  let hasAny = false;
  const read = (name: Atom, unit: Unit): void => {
    const v = o.getProp(name);
    if (v !== undefined) parts[unit] = integralNumber(v);
    hasAny ||= v !== undefined;
  };
  read("days", Unit.Day);
  read("hours", Unit.Hour);
  read("microseconds", Unit.Microsecond);
  read("milliseconds", Unit.Millisecond);
  read("minutes", Unit.Minute);
  read("months", Unit.Month);
  read("nanoseconds", Unit.Nanosecond);
  read("seconds", Unit.Second);
  read("weeks", Unit.Week);
  read("years", Unit.Year);
  return hasAny ? parts : throwType("Object must contain at least one Temporal.Duration property");
}

export function toDuration(v: JS): Duration {
  if (v instanceof Duration) return newDuration(v.parts.slice());
  return newDuration(v instanceof JSObject ? partsFrom(v, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) : parseDuration(textOf(v, "Duration")));
}

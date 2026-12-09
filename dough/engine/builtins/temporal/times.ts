"use dough";
// PlainTime, PlainDateTime and Instant
import * as E from "../../index.ts";
import { Args, JSObject, throwRange } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Fields, Kind } from "./calendar.ts";
import { ISO } from "./calendars.ts";
import { calendarArgument, clockFrom, expectPartial, fieldsFrom, timeOf, toCalendar, toDateTime, toInstant, toTime, toZone, Want } from "./convert.ts";
import { clockText, clockWithinLimits, IsoDate, partOfTime, regulatedTime, roundedClock, roundedOffsetText, roundedTime, timeText } from "./iso.ts";
import { calendarGetters, calendarText, difference, durationArgument, expectSameCalendar, Members } from "./members.ts";
import { Instant, newDate, newDateTime, newInstant, newTime, newZoned, PlainDateTime, PlainTime } from "./objects.ts";
import { AUTO, checkIncrement, checkIncrementFor, differenceSettings, digitsOf, disambiguationOf, modeOf, optionsOf } from "./options.ts";
import { Precision, rejects, Rounding, roundingOf, showsCalendar, unitOf, wholeNumber } from "./options.ts";
import { roundedBetweenClocks } from "./relative.ts";
import { DAY, Length, Mode, NS, signOf, Span, Unit } from "./span.ts";
import { UTC } from "./zone.ts";

export function withTime(f: Fields, ns: number): Fields {
  for (let i = 0; i < 6; i++) f.time[i] = partOfTime(ns, Unit.Hour + i);
  return f;
}

const timeArguments = (args: Args): number[] => [0, 1, 2, 3, 4, 5].map(i => (args.at(i) === undefined ? 0 : wholeNumber(args.at(i))));

export function roundingUpToDay(given: JS): Rounding {
  const how = roundingOf(given, Unit.Day);
  if (how.smallest === Unit.Day) checkIncrement(how.increment, 1, true);
  else checkIncrementFor(how.smallest, how.increment);
  return how;
}

function between(one: Span, two: Span, how: Rounding, isSince: boolean): JS {
  return difference(Length.ofTime(two.minus(one).rounded(how.increment, how.smallest, how.mode)), how.largest, isSince);
}

export function definePlainTime(on: JSObject): void {
  const c = new Members<PlainTime>("PlainTime", v => (v instanceof PlainTime ? v : null));
  c.pair("add", "subtract", (t, args, isNegated) => newTime(durationArgument(args.at(0), isNegated).length().time.plusNs(t.ns).ns));
  c.method("with", 1, (t, args) => {
    const f = ISO.merge(withTime(new Fields(), t.ns), fieldsFrom(ISO, expectPartial(args.at(0)), Want.Time | Want.Some));
    return newTime(timeOf(f, rejects(optionsOf(args.at(1)))));
  });
  c.pair("until", "since", (t, args, isSince) => {
    const other = toTime(args.at(0));
    return between(new Span(0, t.ns), new Span(0, other), differenceSettings(isSince, args.at(1), Unit.Hour, Unit.Nanosecond, Unit.Hour), isSince);
  });
  c.method("round", 1, (t, args) => {
    const { smallest, increment, mode } = roundingOf(args.at(0), Unit.Hour);
    checkIncrementFor(smallest, increment);
    return newTime(roundedTime(t.ns, increment, smallest, mode) % DAY);
  });
  c.method("equals", 1, (t, args) => t.ns === toTime(args.at(0)));
  c.texts((t, given) => {
    const options = optionsOf(given);
    const digits = digitsOf(options);
    const mode = modeOf(options, Mode.Trunc);
    const how = new Precision(unitOf(options, "smallestUnit"), digits);
    return timeText(roundedTime(t.ns, how.increment, how.unit, mode) % DAY, how.digits);
  });
  c.refuseValueOf();
  c.partsOfTime(t => t.ns);
  const made = c.finish(on, 0, (args, shape) => {
    const ns = regulatedTime(timeArguments(args), true);
    return new PlainTime(shape(), ns);
  });
  E.method(made, "from", 1, (self, args) => newTime(toTime(args.at(0), args.at(1))));
  E.method(made, "compare", 2, (self, args) => signOf(toTime(args.at(0)) - toTime(args.at(1))));
}

export function definePlainDateTime(on: JSObject): void {
  const c = new Members<PlainDateTime>("PlainDateTime", v => (v instanceof PlainDateTime ? v : null));
  c.pair("add", "subtract", (t, args, isNegated) => {
    const { date, time } = durationArgument(args.at(0), isNegated).lengthInFullDays();
    const isStrict = rejects(optionsOf(args.at(1)));
    const later = time.plusNs(t.clock.ns);
    return newDateTime(new Span(t.calendar.add(t.isoDate(), date.withDays(later.days), isStrict).days, later.ns), t.calendar);
  });
  c.pair("until", "since", (t, args, isSince) => {
    const other = toDateTime(args.at(0));
    expectSameCalendar(t, other);
    const how = differenceSettings(isSince, args.at(1), Unit.Year, Unit.Nanosecond, Unit.Day);
    return difference(roundedBetweenClocks(t.clock, other.clock, t.calendar, how), how.largest, isSince);
  });
  c.method("with", 1, (t, args) => {
    const more = fieldsFrom(t.calendar, expectPartial(args.at(0)), Want.Date | Want.Time | Want.Some);
    const f = t.calendar.merge(withTime(t.calendar.fieldsOf(t.isoDate(), Kind.Date), t.clock.ns), more);
    return newDateTime(clockFrom(t.calendar, f, rejects(optionsOf(args.at(1)))), t.calendar);
  });
  c.method("withCalendar", 1, (t, args) => newDateTime(t.clock, toCalendar(args.at(0))));
  c.method("withPlainTime", 0, (t, args) => newDateTime(new Span(t.clock.days, args.at(0) === undefined ? 0 : toTime(args.at(0))), t.calendar));
  c.method("round", 1, (t, args) => {
    const { smallest, increment, mode } = roundingUpToDay(args.at(0));
    return newDateTime(roundedClock(t.clock, increment, smallest, mode), t.calendar);
  });
  c.method("equals", 1, (t, args) => {
    const other = toDateTime(args.at(0));
    return t.clock.compare(other.clock) === 0 && t.calendar === other.calendar;
  });
  c.method("toPlainDate", 0, t => newDate(t.isoDate(), t.calendar));
  c.method("toPlainTime", 0, t => newTime(t.clock.ns));
  c.method("toZonedDateTime", 1, (t, args) => {
    const zone = toZone(args.at(0));
    return newZoned(zone.instantFor(t.clock, disambiguationOf(optionsOf(args.at(1)))), zone, t.calendar);
  });
  c.texts((t, given) => {
    const options = optionsOf(given);
    const show = showsCalendar(options);
    const digits = digitsOf(options);
    const mode = modeOf(options, Mode.Trunc);
    const how = new Precision(unitOf(options, "smallestUnit"), digits);
    return clockText(clockWithinLimits(roundedClock(t.clock, how.increment, how.unit, mode)), how.digits) + calendarText(t.calendar, show);
  });
  c.refuseValueOf();
  calendarGetters(c, "calendarId year month monthCode day");
  c.partsOfTime(t => t.clock.ns);
  calendarGetters(c, "dayOfWeek dayOfYear weekOfYear yearOfWeek daysInWeek daysInMonth daysInYear monthsInYear inLeapYear era eraYear");
  const made = c.finish(on, 3, (args, shape) => {
    const [year, month, day] = [wholeNumber(args.at(0)), wholeNumber(args.at(1)), wholeNumber(args.at(2))];
    const time = timeArguments(args.from(3));
    const calendar = calendarArgument(args.at(9));
    const clock = clockWithinLimits(new Span(IsoDate.checked(year, month, day).withinLimits().days, regulatedTime(time, true)));
    return new PlainDateTime(shape(), clock, calendar);
  });
  E.method(made, "from", 1, (self, args) => toDateTime(args.at(0), args.at(1)));
  E.method(made, "compare", 2, (self, args) => toDateTime(args.at(0)).clock.compare(toDateTime(args.at(1)).clock));
}

export function instantOfBig(v: JS): Span {
  const n = E.toBigInt(v);
  return Math.abs(n.toNumber()) > 1e22 ? throwRange("The epoch nanoseconds are out of range") : Span.ofBig(n).asInstant();
}

export function instantOfMilliseconds(ms: number): Span {
  if (!Number.isInteger(ms) || Math.abs(ms) > 8.64e15) throwRange("Invalid integer number of Epoch Millseconds");
  return instantAt((ms + 0) as int);
}

export function instantAt(ms: int): Span {
  const days = Math.floor(ms / 86400000);
  return new Span(days, (ms - days * 86400000) * 1000000);
}

function textOfInstant(i: Instant, given: JS): string {
  if (given === undefined) return clockText(i.at, AUTO) + "Z";
  const options = optionsOf(given);
  const digits = digitsOf(options);
  const mode = modeOf(options, Mode.Trunc);
  const smallest = unitOf(options, "smallestUnit");
  const named = options.getProp("timeZone");
  const how = new Precision(smallest, digits);
  const zone = named === undefined ? UTC : toZone(named);
  const at = i.at.roundedAsInstant(how.increment, how.unit, mode);
  return clockText(zone.clockAt(at), how.digits) + (named === undefined ? "Z" : roundedOffsetText(zone.offsetAt(at)));
}

export function defineInstant(on: JSObject): void {
  const c = new Members<Instant>("Instant", v => (v instanceof Instant ? v : null));
  c.pair("add", "subtract", (i, args, isNegated) => {
    const by = durationArgument(args.at(0), isNegated);
    if (by.largestUnit <= Unit.Day) throwRange("Adding years, months, weeks, or days to an Instant is not allowed");
    return newInstant(i.at.plus(by.length().time).asInstant());
  });
  c.pair("until", "since", (i, args, isSince) => {
    const other = toInstant(args.at(0));
    return between(i.at, other, differenceSettings(isSince, args.at(1), Unit.Hour, Unit.Nanosecond, Unit.Second), isSince);
  });
  c.method("round", 1, (i, args) => {
    const { smallest, increment, mode } = roundingOf(args.at(0), Unit.Hour);
    checkIncrement(increment, DAY / NS[smallest], true);
    return newInstant(i.at.roundedAsInstant(increment, smallest, mode));
  });
  c.method("equals", 1, (i, args) => i.at.compare(toInstant(args.at(0))) === 0);
  c.method("toZonedDateTimeISO", 1, (i, args) => newZoned(i.at, toZone(args.at(0)), ISO));
  c.texts(textOfInstant);
  c.refuseValueOf();
  c.getter("epochMilliseconds", i => i.at.milliseconds);
  c.getter("epochNanoseconds", i => i.at.toBig());
  const made = c.finish(on, 1, (args, shape) => {
    const at = instantOfBig(args.at(0));
    return new Instant(shape(), at);
  });
  E.method(made, "from", 1, (self, args) => newInstant(toInstant(args.at(0))));
  E.method(made, "fromEpochMilliseconds", 1, (self, args) => newInstant(instantOfMilliseconds(E.toNumber(args.at(0)))));
  E.method(made, "fromEpochNanoseconds", 1, (self, args) => newInstant(instantOfBig(args.at(0))));
  E.method(made, "compare", 2, (self, args) => toInstant(args.at(0)).compare(toInstant(args.at(1))));
}

"use dough";
import * as E from "../../index.ts";
import { Args, JSObject, throwRange, throwType } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Kind } from "./calendar.ts";
import { calendarArgument, clockFrom, expectPartial, fieldsFrom, offsetOf, toCalendar, toTime, toZone, toZoned, Want } from "./convert.ts";
import { clockText, offsetText, roundedClock, roundedOffsetText } from "./iso.ts";
import { calendarGetters, calendarText, difference, durationArgument, expectSameCalendar, Members } from "./members.ts";
import { newDate, newDateTime, newInstant, newTime, newZoned, Zoned } from "./objects.ts";
import { differenceSettings, digitsOf, disambiguationOf, looksAhead, modeOf, Offset, offsetOptionOf, optionsOf } from "./options.ts";
import { optionsOrText, Pick, Precision, rejects, Show, showsCalendar, showsOffset, showsZone, unitOf } from "./options.ts";
import { addToZoned, roundedBetweenZoned } from "./relative.ts";
import { Mode, roundsUp, Span, Unit } from "./span.ts";
import { instantOfBig, roundingUpToDay, withTime } from "./times.ts";
import { zoneWithId } from "./zone.ts";

const movedTo = (z: Zoned, at: Span): Zoned => newZoned(at, z.zone, z.calendar);

function changed(z: Zoned, args: Args): JS {
  const more = fieldsFrom(z.calendar, expectPartial(args.at(0)), Want.Date | Want.Time | Want.Offset | Want.Some);
  const f = z.calendar.merge(withTime(z.calendar.fieldsOf(z.isoDate(), Kind.Date), z.clock.ns), more);
  const options = optionsOf(args.at(1));
  const pick = disambiguationOf(options);
  const how = offsetOptionOf(options, Offset.Prefer);
  const clock = clockFrom(z.calendar, f, rejects(options));
  return movedTo(z, z.zone.interpret(clock, f.offset === null ? z.zone.offsetAt(z.at) : offsetOf(f), pick, how, false));
}

function round(z: Zoned, given: JS): JS {
  const how = roundingUpToDay(given);
  if (how.changesNothing) return movedTo(z, z.at);
  if (how.smallest > Unit.Day) {
    const clock = roundedClock(z.clock, how.increment, how.smallest, how.mode);
    return movedTo(z, z.zone.interpret(clock, z.zone.offsetAt(z.at), Pick.Compatible, Offset.Prefer, false));
  }
  const start = z.zone.startOfDay(z.isoDate());
  const end = z.zone.startOfDay(z.isoDate().plusDays(1));
  const done = (z.at.compare(end) < 0 ? z.at : end.plusNs(-1)).minus(start);
  return movedTo(z, done.sign !== 0 && roundsUp(how.mode, false, done.plus(done).compare(end.minus(start)), false) ? end : start);
}

function toText(z: Zoned, given: JS): string {
  const options = optionsOf(given);
  const calendar = showsCalendar(options);
  const digits = digitsOf(options);
  const offset = showsOffset(options);
  const mode = modeOf(options, Mode.Trunc);
  const smallest = unitOf(options, "smallestUnit");
  const zone = showsZone(options);
  const how = new Precision(smallest, digits);
  const at = z.at.roundedAsInstant(how.increment, how.unit, mode);
  const name = zone === Show.Never ? "" : (zone === Show.Critical ? "[!" : "[") + z.zone.id + "]";
  const place = (offset === Show.Never ? "" : roundedOffsetText(z.zone.offsetAt(at))) + name;
  return clockText(z.zone.clockAt(at), how.digits) + place + calendarText(z.calendar, calendar);
}

export function defineZoned(on: JSObject): void {
  const c = new Members<Zoned>("ZonedDateTime", v => (v instanceof Zoned ? v : null));
  c.method("with", 1, changed);
  c.method("withPlainTime", 0, (z, args) => {
    if (args.at(0) === undefined) return movedTo(z, z.zone.startOfDay(z.isoDate()));
    return movedTo(z, z.zone.instantFor(new Span(z.clock.days, toTime(args.at(0))), Pick.Compatible));
  });
  c.method("withTimeZone", 1, (z, args) => newZoned(z.at, toZone(args.at(0)), z.calendar));
  c.method("withCalendar", 1, (z, args) => newZoned(z.at, z.zone, toCalendar(args.at(0))));
  c.pair("add", "subtract", (z, args, isNegated) => {
    const by = durationArgument(args.at(0), isNegated).length();
    return movedTo(z, addToZoned(z.at, z.zone, z.calendar, by, rejects(optionsOf(args.at(1)))));
  });
  c.pair("until", "since", (z, args, isSince) => {
    const other = toZoned(args.at(0));
    expectSameCalendar(z, other);
    const how = differenceSettings(isSince, args.at(1), Unit.Year, Unit.Nanosecond, Unit.Hour);
    if (how.largest <= Unit.Day && z.zone.primary !== other.zone.primary) throwRange("time zones must match for day-or-larger units");
    const length = roundedBetweenZoned(z.at, other.at, z.zone, z.calendar, how);
    return difference(length, how.largest <= Unit.Day ? Unit.Hour : how.largest, isSince);
  });
  c.method("round", 1, (z, args) => round(z, args.at(0)));
  c.method("startOfDay", 0, z => movedTo(z, z.zone.startOfDay(z.isoDate())));
  c.method("getTimeZoneTransition", 1, (z, args) => {
    const ms = z.zone.change(z.at, looksAhead(optionsOrText(args.at(0), "direction")));
    return isNaN(ms) ? null : movedTo(z, Span.ofUnits(ms, Unit.Millisecond));
  });
  c.method("equals", 1, (z, args) => {
    const other = toZoned(args.at(0));
    return z.at.compare(other.at) === 0 && z.zone.primary === other.zone.primary && z.calendar === other.calendar;
  });
  c.method("toInstant", 0, z => newInstant(z.at));
  c.method("toPlainDateTime", 0, z => newDateTime(z.clock, z.calendar));
  c.method("toPlainDate", 0, z => newDate(z.isoDate(), z.calendar));
  c.method("toPlainTime", 0, z => newTime(z.clock.ns));
  c.texts(toText);
  c.refuseValueOf();
  c.getter("epochNanoseconds", z => z.at.toBig());
  c.getter("timeZoneId", z => z.zone.id);
  calendarGetters(c, "calendarId year month monthCode day");
  c.partsOfTime(z => z.clock.ns);
  c.getter("offset", z => offsetText(z.zone.offsetAt(z.at)));
  c.getter("offsetNanoseconds", z => z.zone.offsetAt(z.at) + 0);
  calendarGetters(c, "dayOfWeek dayOfYear weekOfYear yearOfWeek");
  c.getter("hoursInDay", z => {
    const start = z.zone.startOfDay(z.isoDate());
    return z.zone.startOfDay(z.isoDate().plusDays(1)).minus(start).total(Unit.Hour);
  });
  calendarGetters(c, "daysInWeek daysInMonth daysInYear monthsInYear inLeapYear era eraYear");
  c.getter("epochMilliseconds", z => z.at.milliseconds);
  const made = c.finish(on, 2, (args, shape) => {
    const at = instantOfBig(args.at(0));
    const id = args.at(1);
    const zone = zoneWithId(typeof id === "string" ? id : throwType("time zone must be a string"));
    const calendar = calendarArgument(args.at(2));
    return new Zoned(shape(), at, zone, calendar);
  });
  E.method(made, "from", 1, (self, args) => toZoned(args.at(0), args.at(1)));
  E.method(made, "compare", 2, (self, args) => toZoned(args.at(0)).at.compare(toZoned(args.at(1)).at));
}

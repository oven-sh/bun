"use dough";
// PlainDate, PlainYearMonth and PlainMonthDay
import * as E from "../../index.ts";
import { JSObject, throwRange, throwType } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Kind } from "./calendar.ts";
import { ISO } from "./calendars.ts";
import { calendarArgument, expectPartial, fieldsFrom, toCalendar, toDate, toMonthDay, toTime, toYearMonth, toZone, Want } from "./convert.ts";
import { clockWithinLimits, IsoDate, pad } from "./iso.ts";
import { calendarGetters, calendarText, difference, durationArgument, expectSameCalendar, Members } from "./members.ts";
import { Dated, MonthDay, newDate, newDateTime, newMonthDay, newYearMonth, newZoned, PlainDate, YearMonth } from "./objects.ts";
import { differenceSettings, optionsOf, Pick, rejects, Rounding, Show, showsCalendar, wholeNumber } from "./options.ts";
import { roundedFrom } from "./relative.ts";
import { DateSpan, Length, Span, Unit } from "./span.ts";

const isSame = (a: Dated, b: Dated): boolean => a.date.compare(b.date) === 0 && a.calendar === b.calendar;

function between(self: Dated, one: IsoDate, two: IsoDate, exact: DateSpan, how: Rounding, finest: Unit, isSince: boolean): JS {
  const length = new Length(exact, new Span(0, 0));
  const isDone = exact.sign === 0 && one.compare(two) === 0;
  if (isDone || (how.smallest === finest && how.increment === 1)) return difference(length, Unit.Day, isSince);
  return difference(roundedFrom(new Span(one.days, 0), new Span(two.days, 0), self.calendar, length, how), Unit.Day, isSince);
}

function toZonedDateTime(self: PlainDate, item: JS): JS {
  const named = item instanceof JSObject ? item.getProp("timeZone") : undefined;
  const zone = toZone(named === undefined ? item : named);
  const time = named === undefined ? undefined : E.getV(item, "plainTime");
  if (time === undefined) return newZoned(zone.startOfDay(self.date), zone, self.calendar);
  return newZoned(zone.instantFor(clockWithinLimits(new Span(self.date.days, toTime(time))), Pick.Compatible), zone, self.calendar);
}

export function definePlainDate(on: JSObject): void {
  const c = new Members<PlainDate>("PlainDate", v => (v instanceof PlainDate ? v : null));
  c.method("toPlainMonthDay", 0, d => newMonthDay(d.calendar.monthDayFrom(d.calendar.fieldsOf(d.date, Kind.Date), false), d.calendar));
  c.method("toPlainYearMonth", 0, d => newYearMonth(d.calendar.yearMonthFrom(d.calendar.fieldsOf(d.date, Kind.Date), false), d.calendar));
  c.method("withCalendar", 1, (d, args) => newDate(d.date, toCalendar(args.at(0))));
  c.pair("add", "subtract", (d, args, isNegated) => {
    const by = durationArgument(args.at(0), isNegated).withoutTime();
    return newDate(d.calendar.add(d.date, by, rejects(optionsOf(args.at(1)))), d.calendar);
  });
  c.method("with", 1, (d, args) => {
    const more = fieldsFrom(d.calendar, expectPartial(args.at(0)), Want.Date | Want.Some);
    const f = d.calendar.merge(d.calendar.fieldsOf(d.date, Kind.Date), more);
    return newDate(d.calendar.dateFrom(f, rejects(optionsOf(args.at(1)))), d.calendar);
  });
  c.pair("until", "since", (d, args, isSince) => {
    const other = toDate(args.at(0));
    expectSameCalendar(d, other);
    const how = differenceSettings(isSince, args.at(1), Unit.Year, Unit.Day, Unit.Day);
    return between(d, d.date, other.date, d.calendar.until(d.date, other.date, how.largest), how, Unit.Day, isSince);
  });
  c.method("equals", 1, (d, args) => isSame(d, toDate(args.at(0))));
  c.method("toPlainDateTime", 0, (d, args) => newDateTime(new Span(d.date.days, args.at(0) === undefined ? 0 : toTime(args.at(0))), d.calendar));
  c.method("toZonedDateTime", 1, (d, args) => toZonedDateTime(d, args.at(0)));
  c.texts((d, options) => {
    if (options === undefined && d.calendar === ISO) return d.date.toString();
    return d.date.toString() + calendarText(d.calendar, showsCalendar(optionsOf(options)));
  });
  c.refuseValueOf();
  calendarGetters(c, "calendarId year month monthCode day dayOfWeek dayOfYear weekOfYear yearOfWeek daysInWeek daysInMonth daysInYear");
  calendarGetters(c, "monthsInYear inLeapYear era eraYear");
  const made = c.finish(on, 3, (args, shape) => {
    const [year, month, day] = [wholeNumber(args.at(0)), wholeNumber(args.at(1)), wholeNumber(args.at(2))];
    const calendar = calendarArgument(args.at(3));
    const date = IsoDate.checked(year, month, day).withinLimits();
    return new PlainDate(shape(), date, calendar);
  });
  E.method(made, "from", 1, (self, args) => toDate(args.at(0), args.at(1)));
  E.method(made, "compare", 2, (self, args) => toDate(args.at(0)).date.compare(toDate(args.at(1)).date));
}

function withRest(self: Dated, kind: Kind, item: JS): JS {
  if (!(item instanceof JSObject)) throwType("argument must be an object");
  const more = fieldsFrom(self.calendar, item, kind === Kind.YearMonth ? Want.Day : Want.Year);
  return newDate(self.calendar.dateFrom(self.calendar.merge(self.calendar.fieldsOf(self.date, kind), more), false), self.calendar);
}

function partialText(self: Dated, options: JS, short: string): string {
  const show = showsCalendar(optionsOf(options));
  return (show >= Show.Critical || !self.calendar.isIso ? self.date.toString() : short) + calendarText(self.calendar, show);
}

function firstDayOf(m: YearMonth): IsoDate {
  const f = m.calendar.fieldsOf(m.date, Kind.YearMonth);
  f.day = 1;
  return m.calendar.dateFrom(f, false);
}

export function defineYearMonth(on: JSObject): void {
  const c = new Members<YearMonth>("PlainYearMonth", v => (v instanceof YearMonth ? v : null));
  c.pair("add", "subtract", (m, args, isNegated) => {
    const by = durationArgument(args.at(0), isNegated);
    const isStrict = rejects(optionsOf(args.at(1)));
    if (by.parts.some((n, unit) => unit > Unit.Month && n !== 0)) throwRange("Only years and months can be added to a PlainYearMonth");
    const date = m.calendar.add(firstDayOf(m), by.length().date, isStrict);
    return newYearMonth(m.calendar.yearMonthFrom(m.calendar.fieldsOf(date, Kind.YearMonth), isStrict), m.calendar);
  });
  c.pair("until", "since", (m, args, isSince) => {
    const other = toYearMonth(args.at(0));
    expectSameCalendar(m, other);
    const how = differenceSettings(isSince, args.at(1), Unit.Year, Unit.Month, Unit.Year);
    if (isSame(m, other)) return difference(Length.ofTime(new Span(0, 0)), Unit.Day, false);
    const one = firstDayOf(m);
    const two = firstDayOf(other);
    return between(m, one, two, m.calendar.until(one, two, how.largest).withDays(0), how, Unit.Month, isSince);
  });
  c.method("toPlainDate", 1, (m, args) => withRest(m, Kind.YearMonth, args.at(0)));
  c.texts((m, options) => partialText(m, options, m.date.yearText + "-" + pad(m.date.month, 2)));
  c.method("with", 1, (m, args) => {
    const more = fieldsFrom(m.calendar, expectPartial(args.at(0)), Want.Year | Want.Month | Want.Some);
    const f = m.calendar.merge(m.calendar.fieldsOf(m.date, Kind.YearMonth), more);
    return newYearMonth(m.calendar.yearMonthFrom(f, rejects(optionsOf(args.at(1)))), m.calendar);
  });
  c.method("equals", 1, (m, args) => isSame(m, toYearMonth(args.at(0))));
  c.refuseValueOf();
  calendarGetters(c, "calendarId year month monthCode daysInMonth daysInYear monthsInYear inLeapYear era eraYear");
  const made = c.finish(on, 2, (args, shape) => {
    const [year, month] = [wholeNumber(args.at(0)), wholeNumber(args.at(1))];
    const calendar = calendarArgument(args.at(2));
    const date = IsoDate.checked(year, month, args.at(3) === undefined ? 1 : wholeNumber(args.at(3))).monthWithinLimits();
    return new YearMonth(shape(), date, calendar);
  });
  E.method(made, "from", 1, (self, args) => toYearMonth(args.at(0), args.at(1)));
  E.method(made, "compare", 2, (self, args) => toYearMonth(args.at(0)).date.compare(toYearMonth(args.at(1)).date));
}

export function defineMonthDay(on: JSObject): void {
  const c = new Members<MonthDay>("PlainMonthDay", v => (v instanceof MonthDay ? v : null));
  c.method("toPlainDate", 1, (m, args) => withRest(m, Kind.MonthDay, args.at(0)));
  c.texts((m, options) => partialText(m, options, pad(m.date.month, 2) + "-" + pad(m.date.day, 2)));
  c.method("with", 1, (m, args) => {
    const more = fieldsFrom(m.calendar, expectPartial(args.at(0)), Want.Date | Want.Some);
    const f = m.calendar.merge(m.calendar.fieldsOf(m.date, Kind.MonthDay), more);
    return newMonthDay(m.calendar.monthDayFrom(f, rejects(optionsOf(args.at(1)))), m.calendar);
  });
  c.method("equals", 1, (m, args) => isSame(m, toMonthDay(args.at(0))));
  c.refuseValueOf();
  calendarGetters(c, "calendarId day monthCode");
  const made = c.finish(on, 2, (args, shape) => {
    const [month, day] = [wholeNumber(args.at(0)), wholeNumber(args.at(1))];
    const calendar = calendarArgument(args.at(2));
    const date = IsoDate.checked(args.at(3) === undefined ? 1972 : wholeNumber(args.at(3)), month, day).withinLimits();
    return new MonthDay(shape(), date, calendar);
  });
  E.method(made, "from", 1, (self, args) => toMonthDay(args.at(0), args.at(1)));
}

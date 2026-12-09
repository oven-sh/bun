"use dough";
import { atom } from "dough";
import * as E from "../../index.ts";
import { Args, JSObject, throwRange } from "../../index.ts";
import type { JS } from "../../index.ts";
import { partsFrom, relativeTo, toDuration } from "./convert.ts";
import { fractionText } from "./iso.ts";
import { durationArgument, Members } from "./members.ts";
import { checkDuration, Duration, durationOf, newDuration, PlainDate, spanOf, Zoned } from "./objects.ts";
import { AUTO, checkIncrementFor, checkUnit, digitsOf, incrementOf, integralNumber, modeOf, optionsOf, optionsOrText } from "./options.ts";
import { Precision, Rounding, unitCalled, unitOf, UNITS } from "./options.ts";
import { addToZoned, roundedBetweenClocks, roundedBetweenZoned, totalBetweenClocks, totalBetweenZoned } from "./relative.ts";
import { DateSpan, Length, Mode, Span, Unit } from "./span.ts";

const larger = (a: Unit, b: Unit): Unit => (a < b ? a : b);
const needsOrigin = (): never => throwRange("Cannot work with years, months, or weeks without a relativeTo option");

function textOf(d: Duration, digits: number): string {
  const part = (unit: Unit, letter: string): string => (d.parts[unit] === 0 ? "" : Math.abs(d.parts[unit]) + letter);
  const seconds = spanOf(d.parts, Unit.Second).abs();
  const showsSeconds = seconds.sign !== 0 || d.largestUnit >= Unit.Second || digits !== AUTO;
  const last = showsSeconds ? seconds.countOf(Unit.Second) + fractionText(seconds.ns % 1e9, digits) + "S" : "";
  const time = part(Unit.Hour, "H") + part(Unit.Minute, "M") + last;
  const date = part(Unit.Year, "Y") + part(Unit.Month, "M") + part(Unit.Week, "W") + part(Unit.Day, "D");
  return (d.sign < 0 ? "-P" : "P") + date + (time === "" ? "" : "T" + time);
}

function toText(d: Duration, given: JS): string {
  const options = optionsOf(given);
  const digits = digitsOf(options);
  const mode = modeOf(options, Mode.Trunc);
  const smallest = unitOf(options, "smallestUnit");
  checkUnit(smallest, Unit.Second, Unit.Nanosecond);
  const how = new Precision(smallest, digits);
  if (how.unit === Unit.Nanosecond && how.increment === 1) return textOf(d, how.digits);
  const { date, time } = d.length();
  const rounded = new Length(date, time.rounded(how.increment, how.unit, mode));
  return textOf(durationOf(rounded, larger(d.largestUnit, Unit.Second)), how.digits);
}

/** What the clock shows when so much has passed since midnight of that day */
function clockAfter(d: Duration, from: PlainDate): Span {
  const { date, time } = d.lengthInFullDays();
  return new Span(from.calendar.add(from.date, date.withDays(time.days), false).days, time.ns);
}

const endOf = (d: Duration, from: Zoned): Span => addToZoned(from.at, from.zone, from.calendar, d.length(), false);

function round(d: Duration, given: JS): JS {
  const options = optionsOrText(given, "smallestUnit");
  const wanted = unitOf(options, "largestUnit");
  const from = relativeTo(options);
  const increment = incrementOf(options);
  const mode = modeOf(options, Mode.HalfExpand);
  const least = unitOf(options, "smallestUnit");
  checkUnit(least, Unit.Year, Unit.Nanosecond);
  if (least === Unit.Unset && wanted === Unit.Unset) throwRange("Cannot round without a smallestUnit or largestUnit option");
  const smallest = least === Unit.Unset ? Unit.Nanosecond : least;
  const largest = wanted < Unit.Auto ? wanted : larger(d.largestUnit, smallest);
  if (largest > smallest) throwRange("smallestUnit must be smaller than largestUnit");
  checkIncrementFor(smallest, increment);
  if (increment > 1 && largest !== smallest && smallest <= Unit.Day) throwRange("Cannot round to an increment while balancing to a larger unit");
  const how = new Rounding(largest, smallest, increment, mode);
  if (from instanceof Zoned) {
    return durationOf(roundedBetweenZoned(from.at, endOf(d, from), from.zone, from.calendar, how), largest <= Unit.Day ? Unit.Hour : largest);
  }
  if (from !== null) return durationOf(roundedBetweenClocks(new Span(from.date.days, 0), clockAfter(d, from), from.calendar, how), largest);
  if (d.largestUnit < Unit.Day || largest < Unit.Day) needsOrigin();
  return durationOf(Length.ofTime(d.lengthInFullDays().time.rounded(increment, smallest, mode)), largest);
}

function total(d: Duration, given: JS): number {
  if (typeof given === "string") return totalFrom(null, d, unitCalled(given, "unit"));
  const options = optionsOrText(given, "unit");
  return totalFrom(relativeTo(options), d, unitOf(options, "unit"));
}

function totalFrom(from: PlainDate | Zoned | null, d: Duration, unit: Unit): number {
  if (unit === Unit.Unset) throwRange("unit is required");
  checkUnit(unit, Unit.Year, Unit.Nanosecond);
  if (from instanceof Zoned) return totalBetweenZoned(from.at, endOf(d, from), from.zone, from.calendar, unit);
  if (from !== null) return totalBetweenClocks(new Span(from.date.days, 0), clockAfter(d, from), from.calendar, unit);
  return d.largestUnit < Unit.Day || unit < Unit.Day ? needsOrigin() : d.lengthInFullDays().time.total(unit);
}

function compare(args: Args): number {
  const one = toDuration(args.at(0));
  const two = toDuration(args.at(1));
  const from = relativeTo(optionsOf(args.at(2)));
  if (one.parts.every((n, i) => n === two.parts[i])) return 0;
  const largest = larger(one.largestUnit, two.largestUnit);
  if (from instanceof Zoned && largest <= Unit.Day) return endOf(one, from).compare(endOf(two, from));
  if (largest >= Unit.Day) return one.lengthInFullDays().time.compare(two.lengthInFullDays().time);
  if (!(from instanceof PlainDate)) return needsOrigin();
  const asTime = (d: Duration): Span => {
    const { date, time } = d.lengthInFullDays();
    return date.sign === 0 ? time : time.plus(new Span(from.calendar.add(from.date, date, false).days - from.date.days, 0)).asDuration();
  };
  return asTime(one).compare(asTime(two));
}

export function defineDuration(on: JSObject): void {
  const c = new Members<Duration>("Duration", v => (v instanceof Duration ? v : null));
  c.method("with", 1, (d, args) => newDuration(partsFrom(args.at(0), d.parts)));
  c.method("negated", 0, d => d.negated());
  c.method("abs", 0, d => newDuration(d.parts.map(n => Math.abs(n))));
  c.pair("add", "subtract", (d, args, isNegated) => {
    const other = durationArgument(args.at(0), isNegated);
    const largest = larger(d.largestUnit, other.largestUnit);
    if (largest < Unit.Day) throwRange("Cannot add or subtract durations with calendar units");
    const sum = d.lengthInFullDays().time.plus(other.lengthInFullDays().time).asDuration();
    return durationOf(new Length(new DateSpan(0, 0, 0, 0), sum), largest);
  });
  c.method("round", 1, (d, args) => round(d, args.at(0)));
  c.method("total", 1, (d, args) => total(d, args.at(0)));
  c.texts(toText);
  c.refuseValueOf();
  UNITS.forEach((name, unit) => c.getter(atom(name + "s"), d => d.parts[unit]));
  c.getter("sign", d => d.sign);
  c.getter("blank", d => d.sign === 0);
  const made = c.finish(on, 0, (args, shape) => {
    const parts = UNITS.map((name, i) => (args.at(i) === undefined ? 0 : integralNumber(args.at(i))));
    checkDuration(parts);
    return new Duration(shape(), parts);
  });
  E.method(made, "from", 1, (self, args) => toDuration(args.at(0)));
  E.method(made, "compare", 2, (self, args) => compare(args));
}

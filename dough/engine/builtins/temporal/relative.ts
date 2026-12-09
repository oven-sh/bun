"use dough";
// Sums and differences in which units have no fixed length
import * as E from "../../index.ts";
import type { Calendar } from "./calendar.ts";
import { clockWithinLimits, IsoDate } from "./iso.ts";
import { Pick, Rounding } from "./options.ts";
import { DateSpan, Length, Mode, ratio, roundNumber, roundsUp, signOf, Span, Unit } from "./span.ts";
import type { TimeZone } from "./zone.ts";

const NOTHING = new Length(new DateSpan(0, 0, 0, 0), new Span(0, 0));
const daysAtLeast = (unit: Unit): Unit => (unit < Unit.Day ? unit : Unit.Day);

export function addToZoned(at: Span, zone: TimeZone, calendar: Calendar, by: Length, rejects: boolean): Span {
  if (by.date.sign === 0) return at.plus(by.time).asInstant();
  const clock = zone.clockAt(at);
  const { days } = calendar.add(IsoDate.ofDays(clock.days), by.date, rejects);
  return zone.instantFor(clockWithinLimits(new Span(days, clock.ns)), Pick.Compatible).plus(by.time).asInstant();
}

function betweenClocks(one: Span, two: Span, calendar: Calendar, largest: Unit): Length {
  if (largest > Unit.Day) return Length.ofTime(two.minus(one));
  const borrowed = signOf(two.ns - one.ns) === signOf(one.days - two.days) ? signOf(two.ns - one.ns) : 0;
  const date = calendar.until(IsoDate.ofDays(one.days), IsoDate.ofDays(two.days + borrowed), largest);
  return new Length(date, Span.of(0 - borrowed, two.ns - one.ns));
}

function betweenZoned(one: Span, two: Span, zone: TimeZone, calendar: Calendar, largest: Unit): Length {
  const start = zone.clockAt(one);
  const end = zone.clockAt(two);
  if (start.days === end.days) return Length.ofTime(two.minus(one));
  const sign = two.compare(one);
  let back = signOf(end.ns - start.ns) === -sign ? 1 : 0;
  let time = two.minus(zone.instantFor(new Span(end.days - back * sign, start.ns), Pick.Compatible));
  while (time.sign === -sign && back < 2) time = two.minus(zone.instantFor(new Span(end.days - ++back * sign, start.ns), Pick.Compatible));
  return new Length(calendar.until(IsoDate.ofDays(start.days), IsoDate.ofDays(end.days - back * sign), daysAtLeast(largest)), time);
}

class Nudged implements Value {
  constructor(
    readonly length: Length,
    readonly at: Span,
    readonly hasGrown: boolean,
    readonly total: number,
  ) {}
}

class Window implements Value {
  constructor(
    readonly count: number,
    readonly from: DateSpan,
    readonly to: DateSpan,
    readonly start: Span,
    readonly end: Span,
  ) {}
}

/** Where a length is measured from */
class Origin implements Value {
  constructor(
    readonly at: Span,
    readonly clock: Span,
    readonly zone: TimeZone | null,
    readonly calendar: Calendar,
  ) {}

  private instantOn(days: number): Span {
    const clock = new Span(days, this.clock.ns);
    return this.zone === null ? clock : this.zone.instantFor(clock, Pick.Compatible);
  }

  private daysAfter(by: DateSpan): number {
    return this.calendar.add(IsoDate.ofDays(this.clock.days), by, false).days;
  }

  private window(date: DateSpan, step: number, unit: Unit, isShifted: boolean): Window {
    const { years, months, weeks, days } = date;
    const given = unit === Unit.Year ? years : unit === Unit.Month ? months : unit === Unit.Day ? days : weeks + (days - (days % 7)) / 7;
    const count = roundNumber(given, Math.abs(step), Mode.Trunc) + (isShifted ? step : 0);
    const upTo = (n: number): DateSpan => {
      if (unit <= Unit.Month) return unit === Unit.Year ? DateSpan.of(n, 0, 0, 0) : DateSpan.of(years, n, 0, 0);
      return unit === Unit.Week ? DateSpan.of(years, months, n, 0) : DateSpan.of(years, months, weeks, n);
    };
    const from = upTo(count);
    const to = upTo(count + step);
    const start = from.sign === 0 ? this.at : this.instantOn(this.daysAfter(from));
    return new Window(count, from, to, start, this.instantOn(this.daysAfter(to)));
  }

  toCalendarUnit(length: Length, target: Span, increment: number, unit: Unit, mode: Mode): Nudged {
    const sign = length.sign < 0 ? -1 : 1;
    const first = this.window(length.date, increment * sign, unit, false);
    const isOutside = target.compare(first.start) === -sign || target.compare(first.end) === sign;
    const w = isOutside ? this.window(length.date, increment * sign, unit, true) : first;
    const done = target.minus(w.start).abs();
    const all = w.end.minus(w.start).abs();
    const above = E.multiplyBigs(done.toBig(), E.bigFromNumber(increment * sign));
    const total = ratio(E.addBigs(E.multiplyBigs(all.toBig(), E.bigFromNumber(w.count)), above), all.toBig());
    const isOdd = (Math.abs(w.count) / increment) % 2 === 1;
    const isUp = done.compare(all) === 0 || (done.sign !== 0 && roundsUp(mode, sign < 0, done.plus(done).compare(all), isOdd));
    return new Nudged(new Length(isUp ? w.to : w.from, new Span(0, 0)), isUp ? w.end : w.start, isUp || isOutside, total);
  }

  private toZonedTime(length: Length, how: Rounding): Nudged {
    const sign = length.sign < 0 ? -1 : 1;
    const days = this.daysAfter(length.date);
    const start = this.instantOn(days);
    const end = this.instantOn(days + sign);
    const rounded = length.time.rounded(how.increment, how.smallest, how.mode);
    const beyond = rounded.minus(end.minus(start));
    if (beyond.sign === -sign) return new Nudged(new Length(length.date, rounded), start.plus(rounded), false, 0);
    const rest = beyond.rounded(how.increment, how.smallest, how.mode);
    return new Nudged(new Length(length.date.withDays(length.date.days + sign), rest), end.plus(rest), true, 0);
  }

  private toDayOrTime(length: Length, target: Span, how: Rounding): Nudged {
    const time = length.time.plus(new Span(length.date.days, 0)).asDuration();
    const rounded = time.rounded(how.increment, how.smallest, how.mode);
    const days = how.largest <= Unit.Day ? rounded.wholeDays : 0;
    const result = new Length(length.date.withDays(days), rounded.minus(new Span(days, 0)));
    return new Nudged(result, target.plus(rounded.minus(time)), signOf(rounded.wholeDays - time.wholeDays) === time.sign, 0);
  }

  private bubbled(sign: number, length: Length, at: Span, largest: Unit, smallest: Unit): Length {
    let result = length;
    for (let unit = smallest - 1; unit >= largest; unit--) {
      if (unit === Unit.Week && largest !== Unit.Week) continue;
      const { years, months, weeks } = result.date;
      const end =
        unit === Unit.Year
          ? DateSpan.of(years + sign, 0, 0, 0)
          : DateSpan.of(years, unit === Unit.Month ? months + sign : months, unit === Unit.Month ? 0 : weeks + sign, 0);
      if (at.compare(this.instantOn(this.daysAfter(end))) === -sign) break;
      result = new Length(end, new Span(0, 0));
    }
    return result;
  }

  private varies(unit: Unit): boolean {
    return unit < Unit.Day || (this.zone !== null && unit === Unit.Day);
  }

  rounded(length: Length, target: Span, how: Rounding): Length {
    const nudged = this.varies(how.smallest)
      ? this.toCalendarUnit(length, target, how.increment, how.smallest, how.mode)
      : this.zone !== null
        ? this.toZonedTime(length, how)
        : this.toDayOrTime(length, target, how);
    if (!nudged.hasGrown || how.smallest === Unit.Week) return nudged.length;
    return this.bubbled(length.sign < 0 ? -1 : 1, nudged.length, nudged.at, how.largest, daysAtLeast(how.smallest));
  }

  total(length: Length, target: Span, unit: Unit): number {
    if (this.varies(unit)) return this.toCalendarUnit(length, target, 1, unit, Mode.Trunc).total;
    return length.time.plus(new Span(length.date.days, 0)).asDuration().total(unit);
  }
}

/** Of what lies between two clocks */
export function roundedFrom(one: Span, two: Span, calendar: Calendar, length: Length, how: Rounding): Length {
  return new Origin(one, one, null, calendar).rounded(length, two, how);
}

export function roundedBetweenClocks(one: Span, two: Span, calendar: Calendar, how: Rounding): Length {
  if (one.compare(two) === 0) return NOTHING;
  const exact = betweenClocks(clockWithinLimits(one), clockWithinLimits(two), calendar, how.largest);
  return how.changesNothing ? exact : roundedFrom(one, two, calendar, exact, how);
}

export function totalBetweenClocks(one: Span, two: Span, calendar: Calendar, unit: Unit): number {
  if (one.compare(two) === 0) return 0;
  const exact = betweenClocks(clockWithinLimits(one), clockWithinLimits(two), calendar, unit);
  return new Origin(one, one, null, calendar).total(exact, two, unit);
}

export function roundedBetweenZoned(one: Span, two: Span, zone: TimeZone, calendar: Calendar, how: Rounding): Length {
  if (how.largest > Unit.Day) return Length.ofTime(two.minus(one).rounded(how.increment, how.smallest, how.mode));
  const exact = betweenZoned(one, two, zone, calendar, how.largest);
  return how.changesNothing ? exact : new Origin(one, zone.clockAt(one), zone, calendar).rounded(exact, two, how);
}

export function totalBetweenZoned(one: Span, two: Span, zone: TimeZone, calendar: Calendar, unit: Unit): number {
  if (unit > Unit.Day) return two.minus(one).total(unit);
  return new Origin(one, zone.clockAt(one), zone, calendar).total(betweenZoned(one, two, zone, calendar, unit), two, unit);
}

"use dough";
import * as E from "../../index.ts";
import { JSObject, Loose, realm, Shape, throwRange } from "../../index.ts";
import type { JS } from "../../index.ts";
import type { Calendar } from "./calendar.ts";
import { clockWithinLimits, IsoDate } from "./iso.ts";
import { DateSpan, DAY, floor, Length, NS, signOf, Span, Unit } from "./span.ts";
import type { TimeZone } from "./zone.ts";

const NAMES = ["Duration", "PlainDate", "PlainYearMonth", "PlainMonthDay", "PlainDateTime", "PlainTime", "Instant", "ZonedDateTime"];
const enum Of {
  Duration,
  PlainDate,
  PlainYearMonth,
  PlainMonthDay,
  PlainDateTime,
  PlainTime,
  Instant,
  ZonedDateTime,
}

const shapes: (Shape | null)[] = NAMES.map(() => null);
let shapesOf: E.Realm | null = null;
E.asCache(() => void ((shapesOf = null), shapes.fill(null)));

function shapeOf(kind: Of): Shape {
  if (shapesOf !== realm) (shapesOf = realm), shapes.fill(null);
  return (shapes[kind] ??= E.rootShape(realm.intrinsic("Temporal." + NAMES[kind] + ".prototype")));
}

export abstract class TemporalObject extends Loose {}

export abstract class InCalendar extends TemporalObject {
  constructor(
    shape: Shape,
    readonly calendar: Calendar,
  ) {
    super(shape);
  }

  abstract isoDate(): IsoDate;
}

export abstract class Dated extends InCalendar {
  constructor(
    shape: Shape,
    readonly date: IsoDate,
    calendar: Calendar,
  ) {
    super(shape, calendar);
  }

  isoDate(): IsoDate {
    return this.date;
  }
}

export class PlainDate extends Dated {}
export class YearMonth extends Dated {}
export class MonthDay extends Dated {}

export class PlainDateTime extends InCalendar {
  constructor(
    shape: Shape,
    readonly clock: Span,
    calendar: Calendar,
  ) {
    super(shape, calendar);
  }

  isoDate(): IsoDate {
    return IsoDate.ofDays(this.clock.days);
  }
}

export class Zoned extends InCalendar {
  constructor(
    shape: Shape,
    readonly at: Span,
    readonly zone: TimeZone,
    calendar: Calendar,
  ) {
    super(shape, calendar);
  }

  get clock(): Span {
    return this.zone.clockAt(this.at);
  }

  isoDate(): IsoDate {
    return IsoDate.ofDays(this.clock.days);
  }
}

export class PlainTime extends TemporalObject {
  constructor(
    shape: Shape,
    readonly ns: number,
  ) {
    super(shape);
  }
}

export class Instant extends TemporalObject {
  constructor(
    shape: Shape,
    readonly at: Span,
  ) {
    super(shape);
  }
}

/** Of the parts from that unit on */
export function spanOf(parts: number[], first: Unit): Span {
  let days: number = 0;
  let ns: number = 0;
  for (let unit = first; unit <= Unit.Nanosecond; unit++) {
    const long = parts[unit] * NS[unit];
    if (Math.abs(long) < DAY) ns += long;
    else if (unit === Unit.Day) days = parts[unit];
    else {
      const more = Span.ofUnits(parts[unit], unit);
      days += more.days;
      ns += more.ns;
    }
  }
  return Span.of(days, ns);
}

export function checkDuration(parts: number[]): void {
  let signs = 0;
  for (const part of parts) if (part !== 0) signs |= !(Math.abs(part) < 1e9) ? 3 : part > 0 ? 1 : 2;
  if (signs < 3) return;
  const sign = signOf(parts.find(n => n !== 0) ?? 0);
  for (let unit = 0; unit <= Unit.Nanosecond; unit++) {
    const most = unit < Unit.Day ? 4294967296 : (2e11 * DAY) / NS[unit];
    if (!(Math.abs(parts[unit]) < most) || parts[unit] * sign < 0) throwRange("Temporal.Duration properties must be finite and of consistent sign");
  }
  spanOf(parts, Unit.Day).asDuration();
}

export class Duration extends TemporalObject {
  /** By `Unit`. They have been checked. */
  constructor(
    shape: Shape,
    readonly parts: number[],
  ) {
    super(shape);
  }

  get sign(): number {
    return signOf(this.parts.find(n => n !== 0) ?? 0);
  }

  get largestUnit(): Unit {
    const found = this.parts.findIndex(n => n !== 0);
    return found < 0 ? Unit.Nanosecond : (found as Unit);
  }

  negated(): Duration {
    return new Duration(
      shapeOf(Of.Duration),
      this.parts.map(n => 0 - n),
    );
  }

  length(): Length {
    const p = this.parts;
    return new Length(new DateSpan(p[0], p[1], p[2], p[3]), spanOf(p, Unit.Hour));
  }

  /** The days count as time. */
  lengthInFullDays(): Length {
    const p = this.parts;
    return new Length(new DateSpan(p[0], p[1], p[2], 0), spanOf(p, Unit.Day));
  }

  withoutTime(): DateSpan {
    const { date, time } = this.lengthInFullDays();
    return date.withDays(time.wholeDays);
  }
}

export function newDuration(parts: Own<number[]>): Duration {
  checkDuration(parts);
  return new Duration(shapeOf(Of.Duration), parts);
}

/** `TemporalDurationFromInternal` */
export function durationOf(length: Length, largest: Unit): Duration {
  const { date, time } = length;
  const size = time.abs();
  const first = largest < Unit.Day ? Unit.Day : largest;
  const parts = [date.years, date.months, date.weeks, date.days, 0, 0, 0, 0, 0, 0];
  parts[first] += size.countOf(first) * time.sign;
  for (let unit = first + 1; unit <= Unit.Nanosecond; unit++) parts[unit] = floor((size.ns % NS[unit - 1]) / NS[unit]) * time.sign + 0;
  return newDuration(parts);
}

export const newDate = (date: IsoDate, calendar: Calendar): PlainDate =>
  new PlainDate(shapeOf(Of.PlainDate), date.withinLimits(), calendar);
export const newYearMonth = (date: IsoDate, calendar: Calendar): YearMonth =>
  new YearMonth(shapeOf(Of.PlainYearMonth), date.monthWithinLimits(), calendar);
export const newMonthDay = (date: IsoDate, calendar: Calendar): MonthDay =>
  new MonthDay(shapeOf(Of.PlainMonthDay), date.withinLimits(), calendar);
export const newDateTime = (clock: Span, calendar: Calendar): PlainDateTime =>
  new PlainDateTime(shapeOf(Of.PlainDateTime), clockWithinLimits(clock), calendar);
export const newTime = (ns: number): PlainTime => new PlainTime(shapeOf(Of.PlainTime), ns);
export const newInstant = (at: Span): Instant => new Instant(shapeOf(Of.Instant), at);
export const newZoned = (at: Span, zone: TimeZone, calendar: Calendar): Zoned => new Zoned(shapeOf(Of.ZonedDateTime), at, zone, calendar);

/** Whether all that they hold is equal */
export function areAlike(a: JSObject, b: JSObject): boolean {
  if (a instanceof Duration) return b instanceof Duration && a.parts.every((n, i) => n === b.parts[i]);
  if (a instanceof Instant) return b instanceof Instant && a.at.compare(b.at) === 0;
  if (a instanceof PlainTime) return b instanceof PlainTime && a.ns === b.ns;
  if (!(a instanceof InCalendar && b instanceof InCalendar) || a.calendar !== b.calendar) return false;
  if (a instanceof Zoned) return b instanceof Zoned && a.at.compare(b.at) === 0 && a.zone.id === b.zone.id;
  if (a instanceof PlainDateTime) return b instanceof PlainDateTime && a.clock.compare(b.clock) === 0;
  const isSameKind = a instanceof PlainDate === b instanceof PlainDate && a instanceof YearMonth === b instanceof YearMonth;
  return b instanceof Dated && isSameKind && a.isoDate().compare(b.date) === 0;
}

"use dough";
// Exact lengths of time, and how they are rounded
import * as E from "../../index.ts";
import { throwRange } from "../../index.ts";

const OUT_OF_RANGE = "Temporal.Duration properties must be finite and of consistent sign";

export const enum Unit {
  Year,
  Month,
  Week,
  Day,
  Hour,
  Minute,
  Second,
  Millisecond,
  Microsecond,
  Nanosecond,
  Auto,
  Unset,
}

export const enum Mode {
  Ceil,
  Floor,
  Expand,
  Trunc,
  HalfCeil,
  HalfFloor,
  HalfExpand,
  HalfTrunc,
  HalfEven,
}

export const DAY: number = 8.64e13;
/** By `Unit` */
export const NS: number[] = [NaN, NaN, NaN, DAY, 3.6e12, 6e10, 1e9, 1e6, 1e3, 1, NaN, NaN];

export const floor = (x: number): number => Math.floor(x) + 0;
export const trunc = (x: number): number => Math.trunc(x) + 0;
export const modulo = (x: number, by: number): number => (x >= 0 && x < by ? x + 0 : ((x % by) + by) % by);
export const signOf = (x: number): number => (x > 0 ? 1 : x < 0 ? -1 : 0);

const big = E.bigFromNumber;

/** The number that is nearest to the quotient */
export function ratio(a: E.JSBigInt, b: E.JSBigInt): number {
  const { quotient, rest } = E.divideBigs(E.bigOp(E.Arith.Shl, a, big(201)), E.bigOp(E.Arith.Shl, b, big(1)));
  const twice = E.bigOp(E.Arith.Shl, quotient, big(1));
  const sticky = rest.isZero() ? twice : E.addBigs(twice, big(a.isNegative !== b.isNegative ? -1 : 1));
  return sticky.toNumber() / 2 ** 201 + 0;
}

/** Whether what lies between two multiples goes to the one of the larger size. `half` compares what is over with half the distance. */
export function roundsUp(mode: Mode, isNegative: boolean, half: number, isOdd: boolean): boolean {
  if (mode === Mode.Ceil || mode === Mode.Floor) return isNegative === (mode === Mode.Floor);
  if (mode === Mode.Expand || mode === Mode.Trunc) return mode === Mode.Expand;
  if (half !== 0) return half > 0;
  if (mode === Mode.HalfCeil || mode === Mode.HalfFloor) return isNegative === (mode === Mode.HalfFloor);
  return mode === Mode.HalfEven ? isOdd : mode === Mode.HalfExpand;
}

/** Of a whole number that is small enough to be doubled */
export function roundNumber(x: number, step: number, mode: Mode): number {
  const size = Math.abs(x);
  const over = size % step;
  const isUp = over !== 0 && roundsUp(mode, x < 0, over * 2 - step, ((size - over) / step) % 2 === 1);
  return (size - over + (isUp ? step : 0)) * signOf(x) + 0;
}

export class Span implements Value {
  /** `ns` is not negative, and less than a day. */
  constructor(
    readonly days: number,
    readonly ns: number,
  ) {}

  static of(days: number, ns: number): Span {
    if (ns >= 0 && ns < DAY) return new Span(days + 0, ns + 0);
    const rest = modulo(ns, DAY);
    return new Span(days + (ns - rest) / DAY + 0, rest);
  }

  /** `count` is whole, but need not be below 2^53. */
  static ofUnits(count: number, unit: Unit): Span {
    const perDay = DAY / NS[unit];
    if (Math.abs(count) < perDay) return Span.of(0, count * NS[unit]);
    const rest = count % perDay;
    return Span.of(floor((count - rest) / perDay + 0.5), rest * NS[unit]);
  }

  static ofBig(n: E.JSBigInt): Span {
    const { quotient, rest } = E.divideBigs(n, big(DAY));
    return Span.of(quotient.toNumber(), rest.toNumber());
  }

  get sign(): number {
    return this.days < 0 ? -1 : this.days > 0 || this.ns > 0 ? 1 : 0;
  }

  /** Towards zero */
  get wholeDays(): number {
    return this.days < 0 && this.ns > 0 ? this.days + 1 : this.days;
  }

  /** Rounded down */
  get milliseconds(): number {
    return this.days * 86400000 + floor(this.ns / 1e6);
  }

  negated(): Span {
    return Span.of(0 - this.days, 0 - this.ns);
  }

  abs(): Span {
    return this.days < 0 ? this.negated() : new Span(this.days, this.ns);
  }

  plus(other: Span): Span {
    return Span.of(this.days + other.days, this.ns + other.ns);
  }

  minus(other: Span): Span {
    return Span.of(this.days - other.days, this.ns - other.ns);
  }

  plusNs(ns: number): Span {
    return Span.of(this.days, this.ns + ns);
  }

  compare(other: Span): number {
    return signOf(this.days - other.days || this.ns - other.ns);
  }

  toBig(): E.JSBigInt {
    return E.addBigs(E.multiplyBigs(big(this.days), big(DAY)), big(this.ns));
  }

  /** How many whole ones there are in what is not negative, as nearly as a number can tell */
  countOf(unit: Unit): number {
    const perDay = DAY / NS[unit];
    const rest = floor(this.ns / NS[unit]);
    if (this.days * perDay < 9e15) return this.days * perDay + rest;
    return E.addBigs(E.multiplyBigs(big(this.days), big(perDay)), big(rest)).toNumber();
  }

  total(unit: Unit): number {
    return Math.abs(this.days) < 100 ? (this.days * DAY + this.ns) / NS[unit] : ratio(this.toBig(), big(NS[unit]));
  }

  /** The step divides a day, or is a number of days. */
  private roundedAs(isNegative: boolean, increment: number, unit: Unit, mode: Mode): Span {
    if (unit === Unit.Day) {
      const over = modulo(this.days, increment);
      const half = Span.of(over * 2, this.ns * 2).compare(new Span(increment, 0));
      const isUp = (over !== 0 || this.ns !== 0) && roundsUp(mode, isNegative, half, modulo((this.days - over) / increment, 2) === 1);
      return new Span(this.days - over + (isUp ? increment : 0), 0);
    }
    const step = NS[unit] * increment;
    const over = this.ns % step;
    const isOdd = (modulo(this.days, 2) * ((DAY / step) % 2) + (this.ns - over) / step) % 2 === 1;
    return this.plusNs((over !== 0 && roundsUp(mode, isNegative, over * 2 - step, isOdd) ? step : 0) - over);
  }

  rounded(increment: number, unit: Unit, mode: Mode): Span {
    if (this.days >= 0) return this.roundedAs(false, increment, unit, mode).asDuration();
    return this.negated().roundedAs(true, increment, unit, mode).negated().asDuration();
  }

  roundedAsInstant(increment: number, unit: Unit, mode: Mode): Span {
    return this.roundedAs(false, increment, unit, mode);
  }

  /** It is less than 2^53 seconds. */
  get fitsDuration(): boolean {
    return this.abs().compare(new Span(104249991374, 27392e9)) < 0;
  }

  asDuration(): Span {
    return this.fitsDuration ? new Span(this.days, this.ns) : throwRange(OUT_OF_RANGE);
  }

  get fitsInstant(): boolean {
    return this.days >= -1e8 && (this.days < 1e8 || (this.days === 1e8 && this.ns === 0));
  }

  asInstant(): Span {
    return this.fitsInstant ? new Span(this.days, this.ns) : throwRange("Temporal: the instant is out of range");
  }
}

export class DateSpan implements Value {
  constructor(
    readonly years: number,
    readonly months: number,
    readonly weeks: number,
    readonly days: number,
  ) {}

  /** `CreateDateDurationRecord` */
  static of(years: number, months: number, weeks: number, days: number): DateSpan {
    const fits = Math.max(Math.abs(years), Math.abs(months), Math.abs(weeks)) < 4294967296 && Math.abs(days) <= 104249991374;
    return fits ? new DateSpan(years + 0, months + 0, weeks + 0, days + 0) : throwRange(OUT_OF_RANGE);
  }

  get sign(): number {
    return signOf(this.years || this.months || this.weeks || this.days);
  }

  withDays(days: number): DateSpan {
    return DateSpan.of(this.years, this.months, this.weeks, days);
  }
}

/** The internal duration record */
export class Length implements Value {
  constructor(
    readonly date: DateSpan,
    readonly time: Span,
  ) {}

  static ofTime(time: Span): Length {
    return new Length(new DateSpan(0, 0, 0, 0), time);
  }

  get sign(): number {
    return this.date.sign || this.time.sign;
  }
}

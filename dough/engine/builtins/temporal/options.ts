"use dough";
"use on demand";
import * as E from "../../index.ts";
import { JSObject, throwRange, throwType } from "../../index.ts";
import type { JS } from "../../index.ts";
import { floor, Mode, trunc, Unit } from "./span.ts";

export function wholeNumber(v: JS): number {
  const n = E.toNumber(v);
  return Number.isFinite(n) ? trunc(n) : throwRange("Temporal properties must be finite");
}

export function positiveNumber(v: JS): number {
  const n = wholeNumber(v);
  return n > 0 ? n : throwRange("Temporal: the value must be positive");
}

export function integralNumber(v: JS): number {
  const n = E.toNumber(v);
  return Number.isInteger(n) ? n + 0 : throwRange("Temporal.Duration properties must be integers");
}

export function optionsOf(v: JS): JSObject {
  if (v === undefined) return new E.Loose(E.rootShape(null));
  return v instanceof JSObject ? v : throwType("options argument is not an object or undefined");
}

/** A string stands for the option of that name. */
export function optionsOrText(v: JS, name: Atom): JSObject {
  if (v === undefined) throwType("Temporal: an options argument is required");
  if (typeof v !== "string") return optionsOf(v);
  const options = optionsOf(undefined);
  options.append(name, v, E.P.All);
  return options;
}

function choice(options: JSObject, name: Atom, among: string[], otherwise: int): int {
  const v = options.getProp(name);
  if (v === undefined) return otherwise;
  const found = among.indexOf(E.toStr(v));
  return found >= 0 ? found : throwRange(name + " must be one of " + among.join(", "));
}

/** The option `overflow` */
export const rejects = (options: JSObject): boolean => choice(options, "overflow", ["constrain", "reject"], 0) === 1;

export const enum Pick {
  Compatible,
  Earlier,
  Later,
  Reject,
}
export const disambiguationOf = (options: JSObject): Pick =>
  choice(options, "disambiguation", ["compatible", "earlier", "later", "reject"], 0) as Pick;

export const enum Offset {
  Prefer,
  Use,
  Ignore,
  Reject,
}
export const offsetOptionOf = (options: JSObject, otherwise: Offset): Offset =>
  choice(options, "offset", ["prefer", "use", "ignore", "reject"], otherwise) as Offset;

export const enum Show {
  Auto,
  Never,
  Critical,
  Always,
}
export const showsCalendar = (options: JSObject): Show => choice(options, "calendarName", ["auto", "never", "critical", "always"], 0) as Show;
export const showsZone = (options: JSObject): Show => choice(options, "timeZoneName", ["auto", "never", "critical"], 0) as Show;
export const showsOffset = (options: JSObject): Show => choice(options, "offset", ["auto", "never"], 0) as Show;

export function looksAhead(options: JSObject): boolean {
  const found = choice(options, "direction", ["next", "previous"], -1);
  return found >= 0 ? found === 0 : throwRange("direction is required");
}

const MODES = "ceil floor expand trunc halfCeil halfFloor halfExpand halfTrunc halfEven".split(" ");
export const modeOf = (options: JSObject, otherwise: Mode): Mode => choice(options, "roundingMode", MODES, otherwise) as Mode;

export function incrementOf(options: JSObject): number {
  const v = options.getProp("roundingIncrement");
  const n = v === undefined ? 1 : wholeNumber(v);
  return n >= 1 && n <= 1e9 ? n : throwRange("roundingIncrement is out of range");
}

export function checkIncrement(increment: number, dividend: number, mayBeAll: boolean): void {
  if (increment > (mayBeAll ? dividend : dividend - 1) || dividend % increment !== 0) throwRange("roundingIncrement does not divide evenly");
}

/** By what the next larger unit has of it, if there is such a number */
export function checkIncrementFor(unit: Unit, increment: number): void {
  if (unit > Unit.Day) checkIncrement(increment, unit === Unit.Hour ? 24 : unit <= Unit.Second ? 60 : 1000, false);
}

export const UNITS = "year month week day hour minute second millisecond microsecond nanosecond".split(" ");

export function unitOf(options: JSObject, name: Atom): Unit {
  const v = options.getProp(name);
  return v === undefined ? Unit.Unset : unitCalled(E.toStr(v), name);
}

export function unitCalled(text: string, name: string): Unit {
  const length = text.endsWith("s") ? text.length - 1 : text.length;
  const found = UNITS.findIndex(unit => unit.length === length && text.startsWith(unit));
  return found >= 0 ? (found as Unit) : text === "auto" ? Unit.Auto : throwRange(name + " is an invalid Temporal unit");
}

export function checkUnit(unit: Unit, first: Unit, last: Unit): void {
  if (unit !== Unit.Unset && (unit < first || unit > last)) throwRange("Temporal: this unit is not allowed here");
}

export const AUTO = -1;
export const MINUTE = -2;

export function digitsOf(options: JSObject): number {
  const v = options.getProp("fractionalSecondDigits");
  if (v === undefined) return AUTO;
  if (typeof v !== "number") return E.toStr(v) === "auto" ? AUTO : throwRange("fractionalSecondDigits must be 'auto' or 0 through 9");
  return floor(v) >= 0 && floor(v) <= 9 ? floor(v) : throwRange("fractionalSecondDigits must be 'auto' or 0 through 9");
}

export class Precision implements Value {
  /** A number of them, `AUTO` or `MINUTE` */
  readonly digits: number;
  readonly unit: Unit;
  readonly increment: number;

  constructor(smallest: Unit, given: number) {
    checkUnit(smallest, Unit.Minute, Unit.Nanosecond);
    const digits = smallest === Unit.Unset ? given : smallest === Unit.Minute ? MINUTE : (smallest - Unit.Second) * 3;
    const thousands = Math.ceil(Math.max(digits, 0) / 3);
    this.digits = digits;
    this.unit = digits === MINUTE ? Unit.Minute : digits === AUTO ? Unit.Nanosecond : ((Unit.Second + thousands) as Unit);
    this.increment = digits < 0 ? 1 : 10 ** (thousands * 3 - digits);
  }
}

export class Rounding implements Value {
  constructor(
    readonly largest: Unit,
    readonly smallest: Unit,
    readonly increment: number,
    readonly mode: Mode,
  ) {}

  get changesNothing(): boolean {
    return this.smallest === Unit.Nanosecond && this.increment === 1;
  }
}

const OPPOSITES = [Mode.Floor, Mode.Ceil, Mode.Expand, Mode.Trunc, Mode.HalfFloor, Mode.HalfCeil, Mode.HalfExpand, Mode.HalfTrunc, Mode.HalfEven];

/** `GetDifferenceSettings`, for the units from `first` to `last` */
export function differenceSettings(isSince: boolean, given: JS, first: Unit, last: Unit, usual: Unit): Rounding {
  const options = optionsOf(given);
  const wanted = unitOf(options, "largestUnit");
  const increment = incrementOf(options);
  const mode = modeOf(options, Mode.Trunc);
  const least = unitOf(options, "smallestUnit");
  if (wanted !== Unit.Auto) checkUnit(wanted, first, last);
  checkUnit(least, first, last);
  const smallest = least === Unit.Unset ? last : least;
  const largest = wanted < Unit.Auto ? wanted : usual < smallest ? usual : smallest;
  if (largest > smallest) throwRange("smallestUnit must be smaller than largestUnit");
  checkIncrementFor(smallest, increment);
  return new Rounding(largest, smallest, increment, isSince ? OPPOSITES[mode] : mode);
}

/** For the methods named `round`, but that of durations */
export function roundingOf(given: JS, first: Unit): Rounding {
  const options = optionsOrText(given, "smallestUnit");
  const increment = incrementOf(options);
  const mode = modeOf(options, Mode.HalfExpand);
  const unit = unitOf(options, "smallestUnit");
  if (unit === Unit.Unset) throwRange("smallestUnit is required");
  checkUnit(unit, first, Unit.Nanosecond);
  return new Rounding(unit, unit, increment, mode);
}

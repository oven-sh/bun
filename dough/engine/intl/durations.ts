"use dough";
"use on demand";
// Intl.DurationFormat
import { atom } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import { partsFrom } from "../builtins/temporal/convert.ts";
import { checkDuration, Duration, spanOf } from "../builtins/temporal/objects.ts";
import { parseDuration } from "../builtins/temporal/parse.ts";
import { Unit } from "../builtins/temporal/span.ts";
import { JSObject, Loose, Shape, throwRange, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { Amount } from "./amounts.ts";
import { Lists, listsFor, OF_UNITS } from "./lists.ts";
import { Among, NUMBERS, Resolution } from "./negotiation.ts";
import { joined, Look, lookFor } from "./numbers.ts";
import { Options, WIDTHS } from "./options.ts";
import { arrayOfParts, Called, Part, Record, Service, shapeOf } from "./service.ts";
import { canonicalLocales, idOf } from "./tags.ts";

const UNITS = ["year", "month", "week", "day", "hour", "minute", "second", "millisecond", "microsecond", "nanosecond"];
const PLURALS = UNITS.map<Atom>(unit => atom(unit + "s"));
const DISPLAYS = UNITS.map<Atom>(unit => atom(unit + "sDisplay"));
const STYLES = [...WIDTHS, "numeric", "2-digit"];
const BELOW_SECONDS = STYLES.slice(0, 4);
const WHOLE_STYLES = [...WIDTHS, "digital"];
const WHEN_SHOWN = ["auto", "always"];
const SHORT = 1;
const DIGITAL = 3;
const NUMERIC = 3;
const TWO_DIGITS = 4;

function partsOf(v: JS, method: string): number[] {
  if (v instanceof Duration) return v.parts.slice();
  if (typeof v !== "string" && !(v instanceof JSObject)) {
    throwType("Intl.DurationFormat.prototype." + method + " argument needs to be an object or a string");
  }
  const parts = typeof v === "string" ? parseDuration(v) : partsFrom(v, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  checkDuration(parts);
  return parts;
}

/** With the smaller units as a fraction, and without a sign */
function decimalOf(parts: number[], unit: int): string {
  const places = 3 * (Unit.Nanosecond - unit), digits = spanOf(parts, unit as Unit).abs().toBig().toString(10).padStart(places + 1, "0");
  return digits.slice(0, digits.length - places) + "." + digits.slice(digits.length - places);
}

class DurationFormat extends Loose {
  private readonly locale: string;
  private readonly data: string;
  private readonly system: string;
  private readonly style: int;
  private readonly styles: int[] = [];
  private readonly areAlwaysShown: boolean[] = [];
  private places = -1;
  private separator: string | null = null;
  private readonly looks: (Look | null)[] = UNITS.map(() => null);
  private found: Lists | null = null;

  constructor(shape: Shape, locales: JS, given: JS) {
    super(shape);
    const requested = canonicalLocales(locales), options = Options.strict(given);
    options.matcher();
    const system = options.numberingSystem(), resolution = new Resolution(Among.All, requested);
    this.system = resolution.resolve(NUMBERS, system);
    this.locale = resolution.locale;
    this.data = resolution.data;
    this.style = options.choice("style", WHOLE_STYLES, SHORT);
    for (let unit = 0; unit < UNITS.length; unit++) this.read(options, unit);
    this.places = options.count("fractionalDigits", 0, 9, -1);
  }

  /** `GetDurationUnitOptions` */
  private read(options: Options, unit: int): void {
    const isOfClock = unit >= Unit.Hour && unit <= Unit.Second, followsDigits = unit > 0 && this.styles[unit - 1] >= NUMERIC;
    const choose = (allowed: string[]): int => options.choice(PLURALS[unit], allowed, -1, "style must be either ");
    let style = isOfClock ? choose(STYLES) : unit > Unit.Second ? choose(BELOW_SECONDS) : choose(WIDTHS), isAlwaysShown = true;
    if (style < 0) {
      style = this.style === DIGITAL ? (unit < Unit.Hour ? SHORT : NUMERIC) : followsDigits ? NUMERIC : this.style;
      isAlwaysShown = isOfClock && style === NUMERIC;
    }
    const display = options.choice(DISPLAYS[unit], WHEN_SHOWN, isAlwaysShown ? 1 : 0, "display name must be either ");
    if (followsDigits && style < NUMERIC) throwRange("style option is inconsistent");
    this.styles.push(followsDigits && isOfClock ? TWO_DIGITS : style);
    this.areAlwaysShown.push(display === 1);
  }

  private find(unit: int, hasFraction: boolean): Look {
    const style = this.styles[unit], locale = this.data + "-u-nu-" + this.system;
    const digits = " group-off integer-width/*" + "00".slice(TWO_DIGITS - style);
    const how = style >= NUMERIC ? digits : " unit/" + UNITS[unit] + " unit-width-" + ["full-name", "short", "narrow"][style];
    const skeleton = how + (hasFraction ? " rounding-mode-down ." + (this.places < 0 ? "#########" : "0".repeat(this.places)) : "");
    return lookFor(locale, skeleton, () => new Look(locale, skeleton, true, null));
  }

  private findSeparator(): string {
    return Icu.resourceAt(idOf(this.data), "NumberElements/" + this.system + "/symbols/timeSeparator") ?? ":";
  }

  /** `PartitionDurationFormatPattern`, an item of the list at a time */
  private items(parts: number[], inDetail: boolean): Part[][] {
    const all: Part[][] = [];
    let sign = parts.some(part => part < 0) ? -1 : 1, isOnClock = false;
    for (let unit = 0; unit < UNITS.length; unit++) {
      const isLast = unit >= Unit.Second && unit < Unit.Nanosecond && this.styles[unit + 1] === NUMERIC;
      const hasLess = parts.some((part, i) => i > unit && part !== 0);
      const exact = isLast && hasLess ? decimalOf(parts, unit) : null, size = exact === null ? Math.abs(parts[unit]) : Number(exact);
      const isBetween = unit === Unit.Minute && isOnClock && (this.areAlwaysShown[Unit.Second] || hasLess);
      if (size !== 0 || this.areAlwaysShown[unit] || isBetween) {
        const look = (this.looks[unit] ??= this.find(unit, isLast));
        const amount = new Amount(sign * size, exact !== null && sign < 0 ? "-" + exact : exact);
        if (isOnClock) all[all.length - 1].push(new Part("literal", (this.separator ??= this.findSeparator())));
        else all.push([]);
        if (inDetail) all[all.length - 1].push(...look.parts(amount, UNITS[unit]));
        else all[all.length - 1].push(new Part("", look.text(amount)));
        isOnClock = this.styles[unit] >= NUMERIC;
        sign = 1;
      }
      if (isLast) break;
    }
    return all;
  }

  private get lists(): Lists {
    return (this.found ??= listsFor(this.data, OF_UNITS, this.style === DIGITAL ? SHORT : this.style));
  }

  text(parts: number[]): string {
    return this.lists.text(this.items(parts, false).map(joined));
  }

  parts(parts: number[]): Part[] {
    const items = this.items(parts, true), all: Part[] = [];
    let next = 0;
    for (const part of this.lists.parts(items.map(joined))) {
      if (part.type === "element") all.push(...items[next++]);
      else all.push(part);
    }
    return all;
  }

  tell(into: Record): void {
    into.set("locale", this.locale);
    into.set("numberingSystem", this.system);
    into.set("style", this.style === DIGITAL ? "digital" : WIDTHS[this.style]);
    for (let unit = 0; unit < UNITS.length; unit++) {
      into.set(PLURALS[unit], STYLES[this.styles[unit]]);
      into.set(DISPLAYS[unit], WHEN_SHOWN[this.areAlwaysShown[unit] ? 1 : 0]);
    }
    if (this.places >= 0) into.set("fractionalDigits", this.places);
  }
}

export function defineDurationFormat(on: JSObject): void {
  const c = new Service<DurationFormat>("DurationFormat", v => (v instanceof DurationFormat ? v : null));
  c.method("format", 1, (self, args) => self.text(partsOf(args.at(0), "format")));
  c.method("formatToParts", 1, (self, args) => arrayOfParts(self.parts(partsOf(args.at(0), "formatToParts")), "unit"));
  c.resolvedOptions((self, into) => self.tell(into));
  c.finish(on, 0, Called.WithNew, Among.All, (shape, args) => new DurationFormat(shape, args.at(0), args.at(1)));
}

export function textOfDuration(self: Duration, locales: JS, options: JS): string {
  return new DurationFormat(shapeOf("DurationFormat"), locales, options).text(self.parts);
}

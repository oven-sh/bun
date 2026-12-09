"use dough";
"use on demand";
// Intl.NumberFormat
import { asciiUpper } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import * as E from "../index.ts";
import { JSObject, JSSymbol, Loose, Shape, throwRange, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { Amount, amountOf, amountsOf, ofNumber } from "./amounts.ts";
import { COMPACT, Digits, NOTATIONS, skeletonOfNotation } from "./digits.ts";
import { Among, NUMBERS, Resolution } from "./negotiation.ts";
import { listOf, Options } from "./options.ts";
import { Around, Marks, QuickNumbers } from "./quick-numbers.ts";
import { arrayOfParts, bound, Called, failed, Part, Record, Service } from "./service.ts";
import { canonicalLocales, idOf, isCurrency, isEnglish, Last, Recent } from "./tags.ts";

export const UNITS = (
  "acre bit byte celsius centimeter day degree fahrenheit fluid-ounce foot gallon gigabit gigabyte gram hectare hour inch kilobit kilobyte " +
  "kilogram kilometer liter megabit megabyte meter microsecond mile mile-scandinavian milliliter millimeter millisecond minute month " +
  "nanosecond ounce percent petabyte pound second stone terabit terabyte week yard year"
).split(" ");
const PLACES = "BHD3 BIF0 BYR0 CLF4 CLP0 DJF0 GNF0 IQD3 ISK0 JOD3 JPY0 KMF0 KRW0 KWD3 LYD3 OMR3 PYG0 RWF0 TND3 UGX0 UYI0 VND0 VUV0 XAF0 XOF0 XPF0";
const STYLES = ["decimal", "percent", "currency", "unit"];
const CURRENCIES = ["code", "symbol", "narrowSymbol", "name"];
const UNIT_WIDTHS = ["short", "narrow", "long"];
const SIGNS = ["auto", "never", "always", "exceptZero", "negative"];
const SIGNS_OF_ICU = ["auto", "never", "always", "except-zero", "negative"];
const GROUPINGS = ["min2", "auto", "always"];
const enum Style {
  Decimal,
  Percent,
  Currency,
  Unit,
}

/** By the number that ICU has for the field */
const TYPES = (
  "integer fraction decimal exponentSeparator exponentMinusSign exponentInteger group currency percentSign literal sign unit compact " +
  "approximatelySign"
).split(" ");
const enum Field {
  Integer,
  Fraction,
  Point,
  Group = 6,
  Percent = 8,
  Sign = 10,
}
const NONE = -1;

/** For each unit of the text the innermost field. `spans` has `size` numbers for each, which end in the field, the start and the limit. */
function fieldsIn(length: int, spans: Lasting<i32[]>, size: int, takes: (at: int) => boolean): i32[] {
  const fields = new Array<i32>(length).fill(NONE), sizes = new Array<int>(length).fill(length + 1);
  for (let at = 0; at + size <= spans.length; at += size) {
    const [field, start, limit] = [spans[at + size - 3], spans[at + size - 2], spans[at + size - 1]];
    if (!takes(at)) continue;
    for (let i = start; i < limit && i < length; i++) if (limit - start < sizes[i]) (fields[i] = field), (sizes[i] = limit - start);
  }
  return fields;
}

function typeOf(field: i32, of: number, isUnit: boolean): string {
  if (field === Field.Integer) return isNaN(of) ? "nan" : isFinite(of) ? "integer" : "infinity";
  if (field === Field.Sign) return of < 0 || Object.is(of, -0) ? "minusSign" : "plusSign";
  if (field === Field.Percent && isUnit) return "unit";
  return field < 0 ? "literal" : (TYPES.at(field) ?? "unknown");
}

/** `of`, `more`: for the place where a part begins */
export function partsOfNumber(text: string, fields: i32[], of: (at: int) => number, isUnit: boolean, more: (at: int) => string): Part[] {
  const parts: Part[] = [];
  for (let start = 0, end = 0; start < text.length; start = end) {
    while (end < text.length && fields[end] === fields[start]) end++;
    parts.push(new Part(typeOf(fields[start], of(start), isUnit), text.slice(start, end), more(start)));
  }
  return parts;
}

export const enum Category {
  Date = 1,
  Number,
  DateSpan = 0x1005,
  NumberSpan = 0x1002,
}

export const fieldsOf = (value: Icu.Formatted, category: Category): i32[] => {
  const spans = value.spans.all();
  return fieldsIn(value.text.length, spans, 4, at => spans[at] === category);
};

/** The start wins where they overlap. */
export function sourcesIn(value: Icu.Formatted, category: Category): i32[] {
  const spans = value.spans.all(), sources = new Array<i32>(value.text.length).fill(NONE);
  for (let at = 0; at + 4 <= spans.length; at += 4) {
    if (spans[at] !== category) continue;
    for (let i = spans[at + 2]; i < spans[at + 3] && i < sources.length; i++) if (sources[i] !== 0) sources[i] = spans[at + 1];
  }
  return sources;
}

export const sourceOf = (span: i32): string => (span === 0 ? "startRange" : span === 1 ? "endRange" : "shared");

/** How often ICU is asked before it is worth it to learn from it */
const PATIENCE = 4;

/** All that are to look alike have the same. */
export class Look {
  private numbers: Pinned<Icu.Numbers> | null = null;
  private ranges: Pinned<Icu.Ranges> | null = null;
  quick: QuickNumbers | null = null;
  private asked = 0;

  constructor(
    private readonly locale: string,
    private readonly skeleton: string,
    private readonly isUnit: boolean,
    /** Null if there is too much to learn */
    private prepare: Own<((look: Look) => QuickNumbers | null) | null>,
  ) {}

  take(amount: Amount, called: string = "number"): Pinned<Icu.Numbers> {
    const it = (this.numbers ??= Icu.openNumbers(this.skeleton, idOf(this.locale))) ?? failed("initialize NumberFormat");
    return Icu.takeNumber(it, amount.near, amount.exact) ? it : E.throwType("Failed to format a " + called + ".");
  }

  takeRange(from: Amount, to: Amount, collapses: boolean): Pinned<Icu.Ranges> {
    const it = (this.ranges ??= Icu.openRanges(this.skeleton, idOf(this.locale), collapses)) ?? failed("initialize NumberFormat");
    const isExact = from.exact !== null || to.exact !== null;
    const isTaken = Icu.takeRange(it, from.near, to.near, isExact ? from.decimal : null, isExact ? to.decimal : null);
    return isTaken ? it : failed("format a range");
  }

  parts(amount: Amount, more: string = ""): Part[] {
    const it = this.take(amount), text = Icu.textOfNumber(it);
    const fields = fieldsIn(text.length, Icu.fieldsOfNumber(it).all(), 3, () => true);
    return partsOfNumber(text, fields, () => amount.like, this.isUnit, () => more);
  }

  partsOfRange(from: Amount, to: Amount): Part[] {
    const value = Icu.textOfRange(this.takeRange(from, to, true), true), spans = sourcesIn(value, Category.NumberSpan);
    const fields = fieldsOf(value, Category.Number);
    return partsOfNumber(value.text, fields, at => (spans[at] === 1 ? to : from).like, this.isUnit, at => sourceOf(spans[at]));
  }

  write(x: number): string {
    return (isFinite(x) ? this.quick?.write(x, null) : null) ?? this.ask(x);
  }

  private ask(x: number): string {
    if (this.prepare !== null && ++this.asked === PATIENCE) this.quick = this.prepare(this);
    if (this.quick === null || !isFinite(x)) return Icu.textOfNumber(this.take(ofNumber(x)));
    const parts = this.parts(new Amount(x, null)), text = joined(parts);
    const first = parts.findIndex(part => part.type === "integer");
    const last = parts.findLastIndex(part => part.type === "integer" || part.type === "fraction");
    const point = parts.find(part => part.type === "decimal")?.value ?? "";
    const seen = new Around(joined(parts.slice(0, first)), point, joined(parts.slice(last + 1)));
    if (first < 0 || this.quick.write(x, seen) !== text) this.quick = null;
    return text;
  }

  text(amount: Amount): string {
    return amount.exact === null ? this.write(amount.near) : Icu.textOfNumber(this.take(amount, "BigInt"));
  }

  /** Null if they do not follow each other. `shift`: by how many digits the style moves the point. */
  studyMarks(shift: int): Marks | null {
    const wholeOf = (digits: int): Part[] =>
      this.parts(new Amount(10 ** (digits - 1 - shift), null)).filter(part => part.type === "integer" || part.type === "group");
    const long = wholeOf(15), zero = long[long.length - 1].value.charCodeAt(long[long.length - 1].value.length - 1);
    if (long[0].value.charCodeAt(0) !== zero + 1) return null;
    if (long.length < 5) return new Marks(zero, "", 1, 1, 1000);
    const last = long[long.length - 1].value.length;
    let least = last + 1;
    while (wholeOf(least).length === 1) least++;
    return new Marks(zero, long[1].value, last, long[long.length - 3].value.length, least);
  }
}

export function joined(parts: Part[]): string {
  let text = "";
  for (const part of parts) text = E.concat(text, part.value);
  return text;
}

const looks = new Recent<Look>(64);

export function lookFor(locale: string, skeleton: string, make: () => Look): Look {
  const key = locale + skeleton;
  return looks.get(key) ?? looks.keep(key, make());
}

function isUnit(unit: string): boolean {
  const per = unit.indexOf("-per-");
  return per < 0 ? UNITS.includes(unit) : UNITS.includes(unit.slice(0, per)) && UNITS.includes(unit.slice(per + 5));
}

/** The place in `GROUPINGS`, or -1 for none */
function groupingIn(options: Options, otherwise: int): int {
  const v = options.value("useGrouping");
  if (v === undefined || v === true) return v === true ? 2 : otherwise;
  if (!E.toBoolean(v)) return -1;
  const text = E.toStr(v);
  if (text === "true" || text === "false") return otherwise;
  return GROUPINGS.includes(text) ? GROUPINGS.indexOf(text) : throwRange("useGrouping must be either true, false, " + listOf(GROUPINGS));
}

class NumberSettings {
  private readonly locale: string;
  private readonly data: string;
  private readonly system: string;
  private readonly style: Style;
  private readonly currency: string | null;
  private readonly currencyDisplay: int;
  private readonly isAccounting: boolean;
  private readonly unit: string | null;
  private readonly unitDisplay: int;
  private readonly notation: int;
  private readonly digits: Digits;
  private readonly isLong: boolean;
  private readonly grouping: int;
  private readonly sign: int;
  private found: Look | null = null;

  constructor(locales: JS, given: JS) {
    const requested = canonicalLocales(locales), options = Options.coerced(given);
    options.matcher();
    const system = options.numberingSystem(), resolution = new Resolution(Among.All, requested);
    this.system = resolution.resolve(NUMBERS, system);
    this.locale = resolution.locale;
    this.data = resolution.data;
    const style = (this.style = options.choice("style", STYLES, 0) as Style), currency = options.text("currency");
    if (currency !== null && !isCurrency(currency)) throwRange("currency is not a well-formed currency code");
    if (currency === null && style === Style.Currency) throwType("currency must be a string");
    this.currency = currency === null ? null : asciiUpper(currency);
    this.currencyDisplay = options.choice("currencyDisplay", CURRENCIES, 1);
    this.isAccounting = options.choice("currencySign", ["standard", "accounting"], 0) === 1;
    const unit = (this.unit = options.text("unit"));
    if (unit !== null && !isUnit(unit)) throwRange("unit is not a well-formed unit identifier");
    if (unit === null && style === Style.Unit) throwType("unit must be a string");
    this.unitDisplay = options.choice("unitDisplay", UNIT_WIDTHS, 0);
    const notation = (this.notation = options.choice("notation", NOTATIONS, 0));
    const isMoney = style === Style.Currency && notation === 0, listed = isMoney ? PLACES.indexOf(this.currency!) : -1;
    const cents = !isMoney ? 0 : listed < 0 ? 2 : PLACES.charCodeAt(listed + 3) - 48;
    this.digits = Digits.read(options, cents, isMoney ? cents : style === Style.Percent ? 0 : 3, notation);
    this.isLong = options.choice("compactDisplay", ["short", "long"], 0) === 1;
    this.grouping = groupingIn(options, notation === COMPACT ? 0 : 1);
    this.sign = options.choice("signDisplay", SIGNS, 0);
  }

  private get skeleton(): string {
    let text = this.style === Style.Percent ? " percent scale/100" : "", sign = SIGNS_OF_ICU[this.sign];
    if (this.style === Style.Currency) {
      text = " currency/" + this.currency! + " unit-width-" + ["iso-code", "short", "narrow", "full-name"][this.currencyDisplay];
      if (this.isAccounting && sign !== "never") sign = sign === "auto" ? "accounting" : "accounting-" + sign;
    }
    if (this.style === Style.Unit) text = " unit/" + this.unit! + " unit-width-" + ["short", "narrow", "full-name"][this.unitDisplay];
    const grouping = ["off", "min2", "auto", "on-aligned"][this.grouping + 1];
    return text + this.digits.skeleton + skeletonOfNotation(this.notation, this.isLong) + " sign-" + sign + " group-" + grouping;
  }

  private marksOfEnglish(): Marks {
    return new Marks(48, ",", 3, 3, this.grouping < 0 ? 1000 : this.grouping === 0 ? 5 : 4);
  }

  private newLook(locale: string, skeleton: string): Look {
    const { digits, style, notation } = this, shift = style === Style.Percent ? 2 : 0;
    const isPlain = isEnglish(this.data) && this.system === "latn";
    const hasPlurals = style === Style.Unit || (style === Style.Currency && this.currencyDisplay === 3) || notation === COMPACT;
    const isHard = digits.increment !== 1 || notation === 1 || notation === 2 || (hasPlurals && !isPlain);
    if (isHard) return new Look(locale, skeleton, style === Style.Unit, null);
    const look = new Look(locale, skeleton, style === Style.Unit, it => {
      const marks = isPlain ? this.marksOfEnglish() : digits.leastWhole > 1 ? null : it.studyMarks(shift);
      return marks === null ? null : new QuickNumbers(digits, marks, shift, notation === COMPACT);
    });
    if (!isPlain || style !== Style.Decimal || notation !== 0 || this.sign !== 0) return look;
    look.quick = new QuickNumbers(digits, this.marksOfEnglish(), 0, false);
    look.quick.knowsSigns();
    return look;
  }

  get look(): Look {
    if (this.found !== null) return this.found;
    const locale = this.data + "-u-nu-" + this.system, skeleton = this.skeleton;
    return (this.found = lookFor(locale, skeleton, () => this.newLook(locale, skeleton)));
  }

  tell(into: Record): void {
    into.set("locale", this.locale);
    into.set("numberingSystem", this.system);
    into.set("style", STYLES[this.style]);
    if (this.style === Style.Currency) {
      into.set("currency", this.currency);
      into.set("currencyDisplay", CURRENCIES[this.currencyDisplay]);
      into.set("currencySign", this.isAccounting ? "accounting" : "standard");
    }
    if (this.style === Style.Unit) into.set("unit", this.unit), into.set("unitDisplay", UNIT_WIDTHS[this.unitDisplay]);
    this.digits.tellCounts(into);
    into.set("useGrouping", this.grouping < 0 ? false : GROUPINGS[this.grouping]);
    into.set("notation", NOTATIONS[this.notation]);
    if (this.notation === COMPACT) into.set("compactDisplay", this.isLong ? "long" : "short");
    into.set("signDisplay", SIGNS[this.sign]);
    this.digits.tellRounding(into);
  }
}

const last = new Last<Look>();
export const lookOfNumbers = (locales: JS, options: JS): Look =>
  last.for(locales, options, () => new NumberSettings(locales, options).look);

class NumberFormat extends Loose {
  bound: JSObject | null = null;

  constructor(
    shape: Shape,
    readonly settings: NumberSettings,
  ) {
    super(shape);
  }
}

function boundTo(look: Look): JSObject {
  return bound(1, (self, args) => {
    const v = args.at(0);
    return typeof v === "number" ? look.write(v) : look.text(amountOf(v));
  });
}

export function defineNumberFormat(on: JSObject, fallback: JSSymbol): void {
  const c = new Service<NumberFormat>("NumberFormat", v => (v instanceof NumberFormat ? v : null), fallback);
  c.getter("format", self => (self.bound ??= boundTo(self.settings.look)));
  c.method("formatRange", 2, (self, args) => {
    const [from, to] = amountsOf(args.at(0), args.at(1));
    return Icu.textOfRange(self.settings.look.takeRange(from, to, true), false).text;
  });
  c.method("formatRangeToParts", 2, (self, args) => {
    const [from, to] = amountsOf(args.at(0), args.at(1));
    return arrayOfParts(self.settings.look.partsOfRange(from, to), "source");
  });
  c.method("formatToParts", 1, (self, args) => arrayOfParts(self.settings.look.parts(amountOf(args.at(0)))));
  c.resolvedOptions((self, into) => self.settings.tell(into));
  c.finish(on, 0, Called.OnObject, Among.All, (shape, args) => new NumberFormat(shape, new NumberSettings(args.at(0), args.at(1))));
}

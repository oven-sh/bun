"use dough";
"use on demand";
// Intl.RelativeTimeFormat
import * as Icu from "../../bun/icu/all.ts";
import * as E from "../index.ts";
import { Args, JSObject, Loose, Shape, throwRange } from "../index.ts";
import type { JS } from "../index.ts";
import { Among, NUMBERS, Resolution } from "./negotiation.ts";
import { Category, fieldsOf, partsOfNumber } from "./numbers.ts";
import { Options, WIDTHS } from "./options.ts";
import { arrayOfParts, Called, failed, Record, Service } from "./service.ts";
import { canonicalLocales, idOf, Recent } from "./tags.ts";

/** By the number that ICU has for them */
const UNITS = ["year", "quarter", "month", "week", "day", "hour", "minute", "second"];

const known = new Recent<Pinned<Icu.RelativeDateTimeFormatter>>(16);

class RelativeTimeFormat extends Loose {
  private readonly locale: string;
  private readonly data: string;
  private readonly system: string;
  private readonly style: int;
  private readonly isNumeric: boolean;
  private opened: Pinned<Icu.RelativeDateTimeFormatter> | null = null;

  constructor(shape: Shape, locales: JS, given: JS) {
    super(shape);
    const requested = canonicalLocales(locales), options = Options.coerced(given);
    options.matcher();
    const system = options.numberingSystem(), resolution = new Resolution(Among.All, requested);
    this.system = resolution.resolve(NUMBERS, system);
    this.locale = resolution.locale;
    this.data = resolution.data;
    this.style = options.choice("style", WIDTHS, 0);
    this.isNumeric = options.choice("numeric", ["always", "auto"], 0) === 0;
  }

  private open(): Pinned<Icu.RelativeDateTimeFormatter> {
    const tag = this.data + "-u-nu-" + this.system, key = tag + WIDTHS[this.style];
    return known.get(key) ?? known.keep(key, Icu.openRelativeTimes(idOf(tag), this.style & 3) ?? failed("initialize RelativeTimeFormat"));
  }

  write(args: Args, inParts: boolean): JS {
    const n = E.toNumber(args.at(0)), name = E.toStr(args.at(1));
    if (!isFinite(n)) throwRange("number argument must be finite");
    const unit = UNITS.indexOf(name.endsWith("s") ? name.slice(0, -1) : name);
    if (unit < 0) throwRange("unit argument is not a recognized unit type");
    const value = Icu.formatRelativeTime((this.opened ??= this.open()), n, unit, this.isNumeric, inParts) ?? failed("format relative time");
    if (!inParts) return value.text;
    const fields = fieldsOf(value, Category.Number);
    return arrayOfParts(partsOfNumber(value.text, fields, () => 1, false, at => (fields[at] < 0 ? "" : UNITS[unit])), "unit");
  }

  tell(into: Record): void {
    into.set("locale", this.locale);
    into.set("style", WIDTHS[this.style]);
    into.set("numeric", this.isNumeric ? "always" : "auto");
    into.set("numberingSystem", this.system);
  }
}

export function defineRelativeTimeFormat(on: JSObject): void {
  const c = new Service<RelativeTimeFormat>("RelativeTimeFormat", v => (v instanceof RelativeTimeFormat ? v : null));
  c.method("format", 2, (self, args) => self.write(args, false));
  c.method("formatToParts", 2, (self, args) => self.write(args, true));
  c.resolvedOptions((self, into) => self.tell(into));
  c.finish(on, 0, Called.WithNew, Among.All, (shape, args) => new RelativeTimeFormat(shape, args.at(0), args.at(1)));
}

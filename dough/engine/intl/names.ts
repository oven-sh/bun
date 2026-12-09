"use dough";
"use on demand";
// Intl.DisplayNames
import { asciiLower, asciiUpper } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import * as E from "../index.ts";
import { JSObject, Loose, Shape, throwRange, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { Among, Resolution } from "./negotiation.ts";
import { Options } from "./options.ts";
import { patternsOf } from "./patterns.ts";
import { Called, failed, Record, Service } from "./service.ts";
import { canonicalLocales, canonicalTag, idOf, isCurrency, isLanguageId, isRegion, isScript, isType } from "./tags.ts";

const STYLES = ["narrow", "short", "long"];
const TYPES = ["language", "region", "script", "currency", "calendar", "dateTimeField"];
/** By the number that ICU has for them */
const FIELDS = "era year quarter month weekOfYear - weekday - - day dayPeriod hour minute second - timeZoneName".split(" ");
const LONG = 2;

const enum Type {
  Language,
  Region,
  Script,
  Currency,
  Calendar,
  Field,
}

class DisplayNames extends Loose {
  private readonly locale: string;
  private readonly style: int;
  private readonly type: int;
  private readonly fallsBack: boolean;
  private readonly hasDialects: boolean;
  private opened: Pinned<Icu.LocaleDisplayNames> | null = null;

  constructor(shape: Shape, locales: JS, given: JS) {
    super(shape);
    const requested = canonicalLocales(locales), options = Options.strict(given);
    options.matcher();
    this.locale = new Resolution(Among.All, requested).locale;
    this.style = options.choice("style", STYLES, LONG);
    this.type = options.choice("type", TYPES, -1);
    if (this.type < 0) throwType("type must not be undefined");
    this.fallsBack = options.choice("fallback", ["code", "none"], 0) === 0;
    this.hasDialects = options.choice("languageDisplay", ["dialect", "standard"], 0) === 0;
  }

  private among(of: u8, code: string): string | null {
    const it = (this.opened ??= Icu.openNames(idOf(this.locale), this.hasDialects, this.style !== LONG));
    return Icu.nameAmong(it ?? failed("initialize DisplayNames"), of, code);
  }

  private written(code: string): string {
    const not = (what: string): never => throwRange("argument is not a " + what);
    if (this.type === Type.Language) return isLanguageId(code) ? canonicalTag(code) : not("language id");
    if (this.type === Type.Region) return isRegion(code) ? asciiUpper(code)! : not("region subtag");
    if (this.type === Type.Script) return isScript(code) ? asciiUpper(code.charAt(0))! + asciiLower(code.slice(1))! : not("script subtag");
    if (this.type === Type.Currency) return isCurrency(code) ? asciiUpper(code)! : not("well-formed currency code");
    if (this.type === Type.Calendar) return isType(code) ? asciiLower(code)! : not("calendar code");
    return code !== "-" && FIELDS.includes(code) ? code : not("dateTimeField code");
  }

  private nameOf(code: string): string | null {
    if (this.type === Type.Language) return this.among(0, idOf(code));
    if (this.type === Type.Script) return this.among(1, code);
    if (this.type === Type.Region) return this.among(2, code);
    if (this.type === Type.Calendar) return this.among(3, code === "gregory" ? "gregorian" : code === "ethioaa" ? "ethiopic-amete-alem" : code);
    if (this.type === Type.Currency) return Icu.nameOfCurrency(code, idOf(this.locale), [2, 0, 1][this.style]);
    return Icu.nameOfField(patternsOf(idOf(this.locale)), FIELDS.indexOf(code), LONG - this.style);
  }

  of(given: JS): JS {
    const code = this.written(E.toStr(given));
    return this.nameOf(code) ?? (this.fallsBack ? code : undefined);
  }

  tell(into: Record): void {
    into.set("locale", this.locale);
    into.set("style", STYLES[this.style]);
    into.set("type", TYPES[this.type]);
    into.set("fallback", this.fallsBack ? "code" : "none");
    if (this.type === Type.Language) into.set("languageDisplay", this.hasDialects ? "dialect" : "standard");
  }
}

export function defineDisplayNames(on: JSObject): void {
  const c = new Service<DisplayNames>("DisplayNames", v => (v instanceof DisplayNames ? v : null));
  c.method("of", 1, (self, args) => self.of(args.at(0)));
  c.resolvedOptions((self, into) => self.tell(into));
  c.finish(on, 2, Called.WithNew, Among.All, (shape, args) => new DisplayNames(shape, args.at(0), args.at(1)));
}

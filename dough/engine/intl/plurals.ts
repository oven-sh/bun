"use dough";
"use on demand";
// Intl.PluralRules
import * as Icu from "../../bun/icu/all.ts";
import * as E from "../index.ts";
import { JSObject, Loose, Shape } from "../index.ts";
import type { JS } from "../index.ts";
import { amountOf, amountsOf } from "./amounts.ts";
import { COMPACT, Digits, NOTATIONS, Prefers, skeletonOfNotation } from "./digits.ts";
import { Among, Resolution } from "./negotiation.ts";
import { Look, lookFor } from "./numbers.ts";
import { Options } from "./options.ts";
import { arrayOfTexts, Called, failed, Record, Service } from "./service.ts";
import { canonicalLocales, idOf, isEnglish, namesIn } from "./tags.ts";

const CATEGORIES = ["zero", "one", "two", "few", "many", "other"];

class PluralRules extends Loose {
  private readonly locale: string;
  private readonly isOrdinal: boolean;
  private readonly notation: int;
  private readonly isLong: boolean;
  private readonly digits: Digits;
  private opened: Pinned<Icu.PluralRules> | null = null;
  private found: Look | null = null;

  constructor(shape: Shape, locales: JS, given: JS) {
    super(shape);
    const requested = canonicalLocales(locales), options = Options.coerced(given);
    options.matcher();
    this.isOrdinal = options.plainChoice("type", ["cardinal", "ordinal"], 0) === 1;
    this.notation = options.choice("notation", NOTATIONS, 0);
    this.isLong = options.choice("compactDisplay", ["short", "long"], 0) === 1;
    this.digits = Digits.read(options, 0, 3, this.notation);
    this.locale = new Resolution(Among.All, requested).locale;
  }

  private get rules(): Pinned<Icu.PluralRules> {
    return (this.opened ??= Icu.openPlurals(idOf(this.locale), this.isOrdinal)) ?? failed("initialize PluralRules");
  }

  /** Ranges of these are not those of `NumberFormat`. */
  private get look(): Look {
    const skeleton = " " + this.digits.skeleton + skeletonOfNotation(this.notation, this.isLong);
    return (this.found ??= lookFor(this.locale, skeleton, () => new Look(this.locale, skeleton, false, null)));
  }

  private ofWhole(n: int): string {
    if (!isEnglish(this.locale)) return CATEGORIES[Icu.pluralOfWhole(this.rules, n)];
    if (!this.isOrdinal) return n === 1 ? "one" : "other";
    return n % 10 === 0 || n % 10 > 3 || Math.trunc(n / 10) % 10 === 1 ? "other" : CATEGORIES[n % 10];
  }

  select(v: JS): string {
    const { digits } = this, amount = amountOf(v), n = amount.near;
    if (amount.exact === null && !isFinite(n)) return "other";
    const isAsGiven = this.notation === 0 && digits.prefers === Prefers.Places && digits.leastPlaces === 0 && digits.increment === 1;
    if (isAsGiven && amount.exact === null && Number.isSafeInteger(n)) return this.ofWhole(Math.abs(n) as int);
    return CATEGORIES[Icu.pluralOfNumber(this.rules, this.look.take(amount))];
  }

  selectRange(from: JS, to: JS): string {
    const [a, b] = amountsOf(from, to);
    return CATEGORIES[Icu.pluralOfRange(this.rules, this.look.takeRange(a, b, false))];
  }

  tell(into: Record): void {
    const all = namesIn(Icu.allPlurals(this.rules));
    into.set("locale", this.locale);
    into.set("type", this.isOrdinal ? "ordinal" : "cardinal");
    into.set("notation", NOTATIONS[this.notation]);
    if (this.notation === COMPACT) into.set("compactDisplay", this.isLong ? "long" : "short");
    this.digits.tellCounts(into);
    into.set("pluralCategories", arrayOfTexts(CATEGORIES.filter(name => all.includes(name))));
    this.digits.tellRounding(into);
  }
}

export function definePluralRules(on: JSObject): void {
  const c = new Service<PluralRules>("PluralRules", v => (v instanceof PluralRules ? v : null));
  c.method("select", 1, (self, args) => self.select(args.at(0)));
  c.method("selectRange", 2, (self, args) => self.selectRange(args.at(0), args.at(1)));
  c.resolvedOptions((self, into) => self.tell(into));
  c.finish(on, 0, Called.WithNew, Among.All, (shape, args) => new PluralRules(shape, args.at(0), args.at(1)));
}

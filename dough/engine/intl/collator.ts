"use dough";
"use on demand";
// Intl.Collator
import * as E from "../index.ts";
import { JSObject, Loose, Shape } from "../index.ts";
import type { JS } from "../index.ts";
import { Among, collationsOf, Key, Resolution } from "./negotiation.ts";
import { Options } from "./options.ts";
import { Heeds, Order } from "./order.ts";
import { bound, Called, Record, Service } from "./service.ts";
import { canonicalLocales, idOf, Last, Recent } from "./tags.ts";

const CASES = ["upper", "lower", "false"];
const SENSITIVITIES = ["base", "accent", "case", "variant"];
const COLLATION = new Key("co", () => "default", (locale, value) => collationsOf(idOf(locale)).includes(value));
const NO_COLLATION = new Key("co", () => "default", () => false);
const CASE_FIRST = new Key("kf", () => "false", (locale, value) => CASES.includes(value));
const NUMERIC = new Key("kn", () => "false", (locale, value) => value === "true" || value === "false");

const orders = new Recent<Order>(32);

class CollatorSettings {
  private readonly locale: string;
  private readonly isForSearch: boolean;
  private readonly collation: string;
  private readonly isNumeric: boolean;
  private readonly caseFirst: int;
  private readonly heeds: Heeds;
  readonly order: Order;

  constructor(locales: JS, given: JS) {
    const requested = canonicalLocales(locales), options = Options.coerced(given);
    this.isForSearch = options.choice("usage", ["sort", "search"], 0) === 1;
    options.matcher();
    const [collation, isNumeric, caseFirst] = [options.type("collation"), options.flag("numeric"), options.oneOf("caseFirst", CASES)];
    const resolution = new Resolution(Among.Collators, requested);
    this.collation = resolution.resolve(this.isForSearch ? NO_COLLATION : COLLATION, collation);
    this.caseFirst = CASES.indexOf(resolution.resolve(CASE_FIRST, caseFirst));
    this.isNumeric = resolution.resolve(NUMERIC, isNumeric === null ? null : isNumeric ? "true" : "false") === "true";
    this.locale = resolution.locale;
    this.heeds = options.choice("sensitivity", SENSITIVITIES, Heeds.Variant) as Heeds;
    const ignores = options.flag("ignorePunctuation"), kind = this.isForSearch ? "search" : this.collation;
    const data = kind === "default" ? resolution.data : resolution.data + "-u-co-" + kind;
    const how = this.heeds + 4 * this.caseFirst + (this.isNumeric ? 16 : 0) + (ignores === null ? 0 : ignores ? 32 : 64);
    const key = data + String.fromCharCode(how);
    this.order = orders.get(key) ?? orders.keep(key, new Order(data, this.heeds, this.isNumeric, this.caseFirst, ignores));
  }

  tell(into: Record): void {
    into.set("locale", this.locale);
    into.set("usage", this.isForSearch ? "search" : "sort");
    into.set("sensitivity", SENSITIVITIES[this.heeds]);
    into.set("ignorePunctuation", this.order.isShifted);
    into.set("collation", this.collation);
    into.set("numeric", this.isNumeric);
    into.set("caseFirst", CASES[this.caseFirst]);
  }
}

const last = new Last<Order>();
export const orderFor = (locales: JS, options: JS): Order => last.for(locales, options, () => new CollatorSettings(locales, options).order);

class Collator extends Loose {
  bound: JSObject | null = null;

  constructor(
    shape: Shape,
    readonly settings: CollatorSettings,
  ) {
    super(shape);
  }
}

function boundTo(order: Order): JSObject {
  return bound(2, (self, args) => {
    const a = E.toStr(args.at(0));
    return order.of(a, E.toStr(args.at(1)));
  });
}

export function defineCollator(on: JSObject): void {
  const c = new Service<Collator>("Collator", v => (v instanceof Collator ? v : null));
  c.getter("compare", self => (self.bound ??= boundTo(self.settings.order)));
  c.resolvedOptions((self, into) => self.settings.tell(into));
  c.finish(on, 0, Called.Plainly, Among.Collators, (shape, args) => new Collator(shape, new CollatorSettings(args.at(0), args.at(1))));
}

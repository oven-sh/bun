"use dough";
"use on demand";
// Intl.ListFormat
import { lastingOf } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import * as E from "../index.ts";
import { JSObject, Loose, Shape } from "../index.ts";
import type { JS } from "../index.ts";
import { Among, Resolution } from "./negotiation.ts";
import { Options, WIDTHS } from "./options.ts";
import { arrayOfParts, Called, failed, Part, Record, Service } from "./service.ts";
import { canonicalLocales, idOf, Recent } from "./tags.ts";

const TYPES = ["conjunction", "disjunction", "unit"];
export const OF_UNITS = 2;

export class Lists {
  private opened: Pinned<Icu.ListFormatter> | null = null;

  constructor(
    private readonly locale: string,
    private readonly style: string,
  ) {}

  private value(items: string[], hasSpans: boolean): Icu.Formatted {
    const it = (this.opened ??= Icu.openLists(idOf(this.locale), this.style)) ?? failed("initialize ListFormat");
    const ends = lastingOf<u32>(items.length >>> 0, 0);
    let all = "";
    for (let i = 0; i < items.length; i++) ends[i] = (all = E.concat(all, items[i])).length >>> 0;
    return Icu.formatList(it, all, ends, hasSpans) ?? failed("format list of strings");
  }

  text(items: string[]): string {
    return items.length === 1 ? items[0] : this.value(items, false).text;
  }

  parts(items: string[]): Part[] {
    const { text, spans } = this.value(items, true), all = spans.all(), parts: Part[] = [];
    let end = 0;
    for (let at = 0; at < all.length; at += 4) {
      if (all[at + 2] > end) parts.push(new Part("literal", text.slice(end, all[at + 2])));
      parts.push(new Part("element", text.slice(all[at + 2], (end = all[at + 3]))));
    }
    if (end < text.length) parts.push(new Part("literal", text.slice(end)));
    return parts;
  }
}

const known = new Recent<Lists>(16);

export function listsFor(locale: string, type: int, width: int): Lists {
  const style = ["standard", "or", "unit"][type] + (width > 0 ? "-" + WIDTHS[width] : "");
  return known.get(locale + style) ?? known.keep(locale + style, new Lists(locale, style));
}

/** `StringListFromIterable` */
function stringsIn(list: JS): string[] {
  const all: string[] = [];
  if (list === undefined) return all;
  E.forEachOf(E.iterateQuietly(list), each => {
    all.push(typeof each === "string" ? each : E.throwType("Iterable passed to ListFormat includes non String"));
  });
  return all;
}

class ListFormat extends Loose {
  private readonly locale: string;
  private readonly type: int;
  private readonly style: int;
  readonly lists: Lists;

  constructor(shape: Shape, locales: JS, given: JS) {
    super(shape);
    const requested = canonicalLocales(locales), options = Options.strict(given);
    options.matcher();
    this.locale = new Resolution(Among.All, requested).locale;
    this.type = options.choice("type", TYPES, 0);
    this.style = options.choice("style", WIDTHS, 0);
    this.lists = listsFor(this.locale, this.type, this.style);
  }

  tell(into: Record): void {
    into.set("locale", this.locale);
    into.set("type", TYPES[this.type]);
    into.set("style", WIDTHS[this.style]);
  }
}

export function defineListFormat(on: JSObject): void {
  const c = new Service<ListFormat>("ListFormat", v => (v instanceof ListFormat ? v : null));
  c.method("format", 1, (self, args) => self.lists.text(stringsIn(args.at(0))));
  c.method("formatToParts", 1, (self, args) => arrayOfParts(self.lists.parts(stringsIn(args.at(0)))));
  c.resolvedOptions((self, into) => self.tell(into));
  c.finish(on, 0, Called.WithNew, Among.All, (shape, args) => new ListFormat(shape, args.at(0), args.at(1)));
}

"use dough";
"use on demand";
// Which locale it is going to be: ECMA-402, 9.2
import { asciiLower } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import { idOf, isEnglish, isRegion, isScript, keywordIn, namesIn, Recent, sorted, USUAL, withoutKeywords } from "./tags.ts";

export const enum Among {
  All,
  Collators,
}

const available: (Set<string> | null)[] = [null, null];

function listAvailable(among: Among): Set<string> {
  const all = new Set<string>();
  for (const id of namesIn(among === Among.All ? Icu.allLocales() : Icu.localesOfCollators())) {
    const parts = id.split("_");
    const isPlain = parts.length === 1 || isRegion(parts[parts.length - 1]) || isScript(parts[parts.length - 1]);
    all.add(isPlain ? parts.join("-") : (Icu.tagForLocale(id) ?? ""));
    if (parts.length === 3 && isPlain) all.add(parts[0] + "-" + parts[2]);
  }
  return all;
}

/** `LookupMatchingLocaleByPrefix`, for one that has no keywords */
function longestAvailable(among: Among, locale: string): string | null {
  if (isEnglish(locale)) return locale;
  const all = (available[among] ??= listAvailable(among));
  for (let prefix = locale; ; ) {
    if (all.has(prefix)) return prefix;
    const end = prefix.lastIndexOf("-");
    if (end < 0) return null;
    prefix = prefix.slice(0, end >= 2 && prefix.charAt(end - 2) === "-" ? end - 2 : end);
  }
}

export const supportedOf = (among: Among, requested: string[]): string[] =>
  requested.filter(tag => longestAvailable(among, withoutKeywords(tag)) !== null);

/** What a service has to say about a key of the extension `u` */
export class Key {
  constructor(
    readonly name: string,
    readonly usual: Own<(locale: string) => string>,
    readonly supports: Own<(locale: string, value: string) => boolean>,
  ) {}
}

/** `ResolveLocale`, key by key */
export class Resolution {
  /** Where the data come from */
  readonly data: string;
  private readonly requested: string;
  private keywords = "";

  constructor(among: Among, requested: string[]) {
    let [data, tag] = [USUAL, USUAL];
    for (const each of requested) {
      const found = longestAvailable(among, withoutKeywords(each));
      if (found === null) continue;
      [data, tag] = [found, each];
      break;
    }
    this.data = data;
    this.requested = tag;
  }

  /** The keys have to come in the order of the alphabet. */
  resolve(key: Key, option: string | null): string {
    let value: string | null = null, keyword = "";
    const wanted = this.requested === this.data ? null : keywordIn(this.requested, key.name);
    if (wanted !== null && key.supports(this.data, wanted || "true")) {
      value = wanted || "true";
      keyword = "-" + key.name + (wanted === "" ? "" : "-" + wanted);
    }
    const given = option === null || key.name !== "ca" ? option : canonicalCalendar(option);
    if (given !== null && given !== value && key.supports(this.data, given)) [value, keyword] = [given, ""];
    this.keywords += keyword;
    return value ?? key.usual(this.data);
  }

  get locale(): string {
    return this.keywords === "" ? this.data : this.data + "-u" + this.keywords;
  }
}

function canonicalCalendar(name: string): string {
  const lower = asciiLower(name) ?? name;
  return lower === "islamicc" ? "islamic-civil" : lower === "ethiopic-amete-alem" ? "ethioaa" : lower;
}

let systems: string[] | null = null;
const usualSystems = new Recent<string>(256);

/** Those with ten digits */
export function numberingSystems(): View<string[]> {
  return (systems ??= sorted(namesIn(Icu.allNumberingSystems()).filter(name => Icu.digitsOf(name) !== "")));
}

export function usualSystemOf(locale: string): string {
  if (isEnglish(locale)) return "latn";
  return usualSystems.get(locale) ?? usualSystems.keep(locale, Icu.numberingSystemOf(idOf(locale)) ?? "latn");
}

export const NUMBERS = new Key("nu", usualSystemOf, (locale, value) => value === "latn" || numberingSystems().includes(value));

/** The names are those of tags. */
export function calendarsOf(id: string, areCommon: boolean): string[] {
  return namesIn(Icu.calendarsOf(id, areCommon)).map(name => Icu.typeInTags("calendar", name) ?? name);
}

export function collationsOf(id: string | null): string[] {
  const all = namesIn(id === null ? Icu.allCollations() : Icu.collationsOf(id)).filter(name => name !== "standard" && name !== "search");
  return sorted(all.map(name => Icu.typeInTags("collation", name) ?? name));
}

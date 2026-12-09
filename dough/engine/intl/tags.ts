"use dough";
"use on demand";
// Language tags: ECMA-402, 6.2 and 9.2.1
import { asciiLower } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import * as E from "../index.ts";
import { JSObject, Loose, Shape, throwRange, throwType } from "../index.ts";
import type { JS } from "../index.ts";

const isLetter = (c: u16): boolean => ((c | 32) - 97) >>> 0 < 26;
const isDigit = (c: u16): boolean => (c - 48) >>> 0 < 10;

function consists(s: string, least: int, most: int, is: (c: u16) => boolean): boolean {
  if (s.length < least || s.length > most) return false;
  for (let i = 0; i < s.length; i++) if (!is(s.charCodeAt(i))) return false;
  return true;
}

const isWord = (s: string, least: int, most: int): boolean => consists(s, least, most, c => isLetter(c) || isDigit(c));
export const isLanguage = (s: string): boolean => s.length !== 4 && consists(s, 2, 8, isLetter);
export const isScript = (s: string): boolean => consists(s, 4, 4, isLetter);
export const isRegion = (s: string): boolean => consists(s, 2, 2, isLetter) || consists(s, 3, 3, isDigit);
export const isVariant = (s: string): boolean => isWord(s, 5, 8) || (isWord(s, 4, 4) && isDigit(s.charCodeAt(0)));
export const isCurrency = (s: string): boolean => consists(s, 3, 3, isLetter);
/** The production `type` */
export const isType = (s: string): boolean => s.split("-").every(part => isWord(part, 3, 8));

export function areVariants(parts: string[]): boolean {
  const seen = new Set<string>();
  for (const part of parts) if (isVariant(part)) seen.add(asciiLower(part)!);
  return seen.size === parts.length;
}

class Reader {
  at = 0;
  constructor(readonly parts: string[]) {}

  take(is: (part: string) => boolean): boolean {
    if (this.at >= this.parts.length || !is(this.parts[this.at])) return false;
    this.at++;
    return true;
  }

  /** How many */
  takeAll(is: (part: string) => boolean): int {
    const from = this.at;
    while (this.take(is));
    return this.at - from;
  }

  languageId(): boolean {
    if (!this.take(isLanguage)) return false;
    this.take(isScript);
    this.take(isRegion);
    const from = this.at;
    this.takeAll(isVariant);
    return areVariants(this.parts.slice(from, this.at));
  }

  private unicode(): boolean {
    const from = this.at;
    this.takeAll(part => isWord(part, 3, 8));
    while (this.take(part => isWord(part, 2, 2) && isLetter(part.charCodeAt(1)))) this.takeAll(part => isWord(part, 3, 8));
    return this.at > from;
  }

  private transformed(): boolean {
    const from = this.at;
    if (from < this.parts.length && isLanguage(this.parts[from]) && !this.languageId()) return false;
    while (this.take(part => part.length === 2 && isLetter(part.charCodeAt(0)) && isDigit(part.charCodeAt(1)))) {
      if (this.takeAll(part => isWord(part, 3, 8)) === 0) return false;
    }
    return this.at > from;
  }

  extensions(): boolean {
    let seen = "";
    while (this.take(part => isWord(part, 1, 1))) {
      const singleton = asciiLower(this.parts[this.at - 1])!;
      if (seen.includes(singleton)) return false;
      seen += singleton;
      const least = singleton === "x" ? 1 : 2;
      if (!(singleton === "u" ? this.unicode() : singleton === "t" ? this.transformed() : this.takeAll(part => isWord(part, least, 8)) > 0)) return false;
    }
    return true;
  }
}

export function isLanguageId(text: string): boolean {
  const r = new Reader(text.split("-"));
  return r.languageId() && r.at === r.parts.length;
}

export function isValidTag(text: string): boolean {
  const r = new Reader(text.split("-"));
  return r.languageId() && r.extensions() && r.at === r.parts.length;
}

/** What it forgets can be found again. */
export class Recent<T extends Copy> {
  private readonly all = new Map<string, T>();

  constructor(private readonly most: int) {}

  get(key: string): T | undefined {
    return this.all.get(key);
  }

  keep(key: string, value: T): T {
    if (this.all.size >= this.most) this.all.clear();
    if (key.length <= 256) this.all.set(key, value);
    return value;
  }
}

/** What has been made last for a locale that was given as a string, without options */
export class Last<T extends Copy> {
  private locale = "";
  private made: T | null = null;

  for(locales: JS, options: JS, make: () => T): T {
    if (typeof locales !== "string" || options !== undefined) return make();
    if (this.made !== null && locales === this.locale) return this.made;
    const made = make();
    this.locale = locales;
    return (this.made = made);
  }
}

const ids = new Recent<string>(256);
const canonical = new Recent<string>(256);

/** What ICU calls the locale */
export function idOf(tag: string): string {
  return ids.get(tag) ?? ids.keep(tag, Icu.localeForTag(tag) ?? "");
}

export const USUAL = "en-US";
export const isEnglish = (tag: JS): boolean => tag === USUAL || tag === "en";

export function canonicalTag(tag: string): string {
  if (isEnglish(tag)) return tag;
  const known = canonical.get(tag);
  if (known !== undefined) return known;
  const id = isValidTag(tag) ? Icu.localeForTag(tag) : null;
  return canonical.keep(tag, (id === null ? null : Icu.tagForLocale(id)) ?? throwRange(E.concat("invalid language tag: ", tag)));
}

/** What has been found out about a locale of ICU, by the number of the question */
export class Facts {
  private text: string | null = null;
  readonly answers: (JS | Empty)[] = [];
  readonly lists: (Gc<string[]> | null)[] = [];
  most: Facts | null = null;
  least: Facts | null = null;
  week: string | null = null;
  direction: string | null = null;

  constructor(readonly id: string) {}

  get tag(): string {
    return (this.text ??= Icu.tagForLocale(this.id) ?? "");
  }
}

export class Locale extends Loose {
  constructor(
    shape: Shape,
    readonly facts: Facts,
  ) {
    super(shape);
  }

  get id(): string {
    return this.facts.id;
  }

  get tag(): string {
    return this.facts.tag;
  }
}

/** `CanonicalizeLocaleList` */
export function canonicalLocales(locales: JS): string[] {
  if (locales === undefined) return [];
  if (typeof locales === "string") return [canonicalTag(locales)];
  if (locales instanceof Locale) return [canonicalTag(locales.tag)];
  const list = E.toObject(locales), seen = new Set<string>();
  for (let k = 0, count = E.lengthOf(list); k < count; k++) {
    const key = E.toKey(k);
    if (!list.has(key)) continue;
    const each = list.get(key, list);
    if (typeof each !== "string" && !(each instanceof JSObject)) throwType("locale value must be a string or object");
    seen.add(canonicalTag(each instanceof Locale ? each.tag : E.toStr(each)));
  }
  return [...seen];
}

/** Where the extension `u` of a canonical tag begins and ends */
function extensionIn(tag: string): [int, int] {
  const own = tag.indexOf("-x-"), from = tag.indexOf("-u-");
  if (from < 0 || (own >= 0 && own < from)) return [tag.length, tag.length];
  let to = from + 2;
  while (to < tag.length && tag.charAt(to + 2) !== "-") to = tag.includes("-", to + 1) ? tag.indexOf("-", to + 1) : tag.length;
  return [from, to];
}

export function withoutKeywords(tag: string): string {
  const [from, to] = extensionIn(tag);
  return tag.slice(0, from) + tag.slice(to);
}

/** Null if the key is not there */
export function keywordIn(tag: string, key: string): string | null {
  const [from, to] = extensionIn(tag);
  const parts = tag.slice(from + 3, to).split("-"), at = parts.indexOf(key);
  if (at < 0) return null;
  let end = at + 1;
  while (end < parts.length && parts[end].length > 2) end++;
  return parts.slice(at + 1, end).join("-");
}

export function sorted(names: Own<string[]>): string[] {
  names.sort();
  return names;
}

export const namesIn = (list: string | null): string[] => (list === null || list === "" ? [] : list.slice(0, -1).split(" "));

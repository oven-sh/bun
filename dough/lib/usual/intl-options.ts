import tags from "./intl-tags.txt" with { type: "text" };
import { $mustBeEnglish } from "./string.ts";

export function $option(options, name, otherwise) {
  return options !== undefined && name in options ? (check(options[name] !== null && options[name] !== ""), options[name] ?? otherwise) : otherwise;
}

function mustBeOneOf(name: string, given: string, among: string, start: string): string {
  const all = among.split(" ");
  if (all.includes(given)) return given;
  const quoted = all.map(it => '"' + it + '"'), last = quoted.pop()!;
  throw new RangeError(name + " must be " + start + quoted.join(", ") + (quoted.length > 1 ? ", or " : " or ") + last);
}

export function $chosen(options, name, among: string, otherwise: string, start: string = "either "): string {
  const given: string | null = $option(options, name, null);
  return given === null ? otherwise : mustBeOneOf(name, given, among, start);
}

export function $mustLackOption(options, name): void {
  check(!(options !== undefined && name in options && options[name] !== undefined));
}

function isOf(part: string, digits: boolean, letters: boolean): boolean {
  for (let i = 0; i < part.length; i++) if (!((part.charCodeAt(i) ^ 48) < 10 ? digits : letters && part[i] >= "a" && part[i] <= "z")) return false;
  return part !== "" && part.length <= 8;
}

function partsOfTag(tag: string): string[] {
  const all = (asciiLower(tag) ?? "").split("-"), seen = new Set<string>(), isNew = (part: string): boolean => seen.size < seen.add(part).size;
  let at = 1, isRight = isOf(all[0], false, true) && all[0].length > 1 && all[0].length !== 4;
  if (at < all.length && all[at].length === 4 && isOf(all[at], false, true)) at++;
  if (at < all.length && all[at].length === (isOf(all[at], false, true) ? 2 : isOf(all[at], true, false) ? 3 : -1)) at++;
  for (; at < all.length && all[at].length > 1; at++) isRight &&= isOf(all[at], true, true) && all[at].length > (isOf(all[at][0], true, false) ? 3 : 4) && isNew(all[at]);
  while (at < all.length) {
    const mark = all[at++], from = at;
    for (; at < all.length && (mark === "x" || all[at].length !== 1); at++) isRight &&= isOf(all[at], true, true) && (mark !== "u" || all[at].length > 2 || isOf(all[at][1], false, true));
    isRight &&= isOf(mark, true, true) && isNew(mark) && at > from;
  }
  if (!isRight) throw new RangeError("invalid language tag: " + tag);
  return all;
}

function inItsCase(tag: string): string {
  const all = tag.split("-").map(it => asciiLower(it) ?? it);
  return all.map((it, i) => (i === 0 || it.length === 3 || it.length > 4 ? it : it.length === 2 ? (asciiUpper(it) ?? it) : (asciiUpper(it[0]) ?? "") + it.slice(1))).join("-");
}

export function $languageIn(tag: string): string {
  try {
    const parts = partsOfTag(tag);
    if (parts.every(it => it.length > 1)) return inItsCase(parts.join("-"));
  } catch {}
  throw new RangeError("argument is not a language id");
}

export function $isOfLetters(part: string, areDigits: boolean): boolean {
  return isOf(part, areDigits, !areDigits);
}

/** Names and values take turns. What is undefined is left out. */
export function $inOrder(...all: unknown[]): $Shared<$Record<unknown>> {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>();
  for (let i = 0; i < all.length; i += 2) if (all[i + 1] !== undefined) made.$set(all[i] as string, all[i + 1]);
  return made;
}

/** The longest beginning for which there is something, or nothing */
function bestFor(parts: string[], isForOrder: boolean): string {
  const line = tags.indexOf("\n " + parts[0] + " |"), end = parts.findIndex(it => it.length === 1), left = parts.slice(0, end < 0 ? parts.length : end);
  if (line < 0) return tags.slice(0, tags.indexOf("\n")).includes(" " + parts[0] + " ") ? inItsCase(left.join("-")) : "";
  const there = tags.slice(line, tags.indexOf("\n", line + 1)).split("|")[isForOrder ? 2 : 1];
  while (left.length > 0 && !there.includes(" " + inItsCase(left.join("-")) + " ")) left.pop();
  return inItsCase(left.join("-"));
}

function tagsIn<L>(given: L): string[] {
  return $asMade(given, (it): string[] => {
    if (typeof it === "string") return [it];
    if ($isOpened() && $kindOf(it) === $Kind.Record && "baseName" in it) return [$textOf(it)];
    const all: string[] = [];
    if ($kindOf(it) !== $Kind.List) return check(it === undefined), all;
    for (const each of it) {
      if (typeof each !== "string" && (typeof each !== "object" || each === null)) throw new TypeError("locale value must be a string or object");
      all.push($textOf(each));
    }
    return all;
  });
}

/** What has been asked for, as far as there is something for it */
export class $Asked {
  readonly base: string;
  private readonly keywords = new Map<string, string>();
  private readonly heeded: string[] = [];

  constructor(given, isForOrder: boolean = false) {
    const found = tagsIn(given).map(it => partsOfTag(it)).find(it => bestFor(it, isForOrder) !== "");
    if (found === undefined) $mustBeEnglish();
    this.base = found === undefined ? "en-US" : bestFor(found, isForOrder);
    const own = found?.indexOf("x") ?? -1, from = found?.indexOf("u") ?? -1;
    let key = "";
    for (let at = from + 1; from > 0 && (own < 0 || from < own) && at < found!.length && found![at].length > 1; at++) {
      if (found![at].length > 2) key === "" || this.keywords.set(key, this.keywords.get(key)! + (this.keywords.get(key) === "" ? "" : "-") + found![at]);
      else if ((key = this.keywords.has(found![at]) ? "" : found![at]) !== "") this.keywords.set(key, "");
    }
  }

  /** The option, or else the keyword, if it is `among` those that there are. To be asked in the order of the keys. */
  value(key: string, option: string | null, among: string, otherwise: string): string {
    const word = this.keywords.get(key), isThere = (it: string): boolean => among.includes(" " + it + " "), written = word === "" ? "true" : (word ?? "");
    const holds = option !== null && isThere(option) ? option : isThere(written) ? written : otherwise;
    if (word !== undefined && holds === written) this.heeded.push(written === "true" ? key : key + "-" + written);
    return holds;
  }

  /** The name of the system, a blank, and its ten digits unless they are the usual ones */
  digits(options): string {
    const line = tags.split("\n", 3), name = this.value("nu", $wellFormed(options, "numberingSystem", "numbering system"), line[1], "latn"), at = line[2].indexOf(" " + name + "=") + name.length + 2;
    check(name === "latn" || (at > name.length + 1 && !["sv", "nb", "no", "ko"].includes(this.base.slice(0, 2))));
    return name === "latn" ? "latn " : name + " " + line[2].slice(at, at + 10);
  }

  get tag(): string {
    return this.heeded.length === 0 ? this.base : this.base + "-u-" + this.heeded.join("-");
  }
}

export function $wellFormed(options, name, what: string): string | null {
  const given: string | null = $option(options, name, null), lower = given === null ? null : (asciiLower(given) ?? "");
  if (lower !== null && !lower.split("-").every(it => isOf(it, true, true) && it.length > 2)) throw new RangeError(name + " is not a well-formed " + what + " value");
  return lower;
}

export function $inDigits(text: string, digits: string): string {
  if (digits === "latn ") return text;
  const out = new TextBuilder(), zero = digits.length - 10;
  for (let i = 0; i < text.length; i++) out.addCode((text.charCodeAt(i) ^ 48) < 10 ? digits.charCodeAt(zero + text.charCodeAt(i) - 48) : text.charCodeAt(i));
  return out.finish();
}

export function $localeIn<L>(given: L): string {
  return new $Asked(given).base;
}

export function $fieldsFor(all: string, tag: string): string[] {
  const locale = tag === "zh-Hant" ? "zh-TW" : tag.replace("-Hans", "").replace("-Hant", "");
  for (let at = all.indexOf(" " + locale + " "); ; at = all.indexOf(" " + locale + " ", at + 1)) {
    check(at >= 0 && !locale.includes(" "));
    const line = all.lastIndexOf("\n", at) + 1, bar = all.indexOf("|", line);
    if (all.charCodeAt(line) === 32 && at < bar) return all.slice(bar + 1, all.indexOf("\n", bar)).split("|");
  }
}

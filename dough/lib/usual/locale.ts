// How `Intl` orders strings, for the languages and characters of tools/usual-collation.ts. It traps on all else.
import table from "./collation.txt" with { type: "text" };
import { $Asked, $chosen, $option, $wellFormed } from "./intl-options.ts";
import { $mustBeEnglish } from "./string.ts";

const UP_TO = 0xe000, UNWRITTEN = 0xe100, LAST_MARK = 0xe1ff, PAIRS = 0xe200, USUAL = 2, MARKS = 64;
const ASCII = "\t\n\v\f\r _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz";

function spread(runs: string): int[] {
  const all: int[] = [];
  let isRun = false;
  for (const each of runs) {
    const c = each.codePointAt(0)!;
    if (isRun) for (let next = all[all.length - 1] + 1; next <= c; next++) all.push(next);
    else if (c !== UP_TO) all.push(c);
    isRun = c === UP_TO;
  }
  return all;
}

class Order {
  readonly first = new Uint16Array(0x1fb00);
  readonly second = new Map<int, int>();
  /** The third weight, the case, and what it is spelt like */
  readonly others = new Map<int, string>();
  readonly ignored = new Set<int>();
  /** Of letters that count as one. It is not known of all how. */
  readonly pairs: string[];
  readonly punctuation: int;
  readonly isUsual: boolean;

  constructor(readonly language: string) {
    const lines = table.split("\n"), line = lines.find(it => it.startsWith(" ") && it.slice(0, it.indexOf("\t")).includes(" " + language + " "));
    check(line !== undefined);
    const fields = line!.split("\t"), cut = lines[1].indexOf(" "), bases = spread("\t\n\v\f\r" + lines[1].slice(cut + 1));
    const marks = lines[0].slice(lines[0].indexOf("\t") + 1);
    this.pairs = fields[3] === "" ? [] : fields[3].split(" ");
    this.punctuation = parseInt(lines[1].slice(0, cut)) as int;
    this.isUsual = line!.includes(" en ");
    for (const c of spread(lines[0].slice(0, -marks.length - 1))) this.ignored.add(c);
    this.add(lines[2].split("\t"));
    for (const c of fields[2]) this.others.delete(c.charCodeAt(0));
    let rank = 0;
    for (const piece of fields[1].split(" ")) {
      const dash = piece.indexOf("-");
      if (dash < 0) this.others.delete(piece.charCodeAt(0)), (this.first[piece.charCodeAt(0)] = ++rank & 0xffff);
      else for (const c of bases.slice(parseInt(piece) as int, parseInt(piece.slice(dash + 1)) as int)) this.first[c] = ++rank & 0xffff;
    }
    for (let i = 0; i < marks.length; i++) this.second.set(marks.charCodeAt(i), MARKS + i);
    this.second.set(LAST_MARK, MARKS + marks.length);
    this.add(fields.slice(4));
  }

  private add(groups: string[]): void {
    for (const group of groups) {
      const size = group.charCodeAt(2) - 47;
      for (let at = 3; at < group.length; at += size) this.others.set(group.charCodeAt(at), group.slice(0, 2) + group.slice(at + 1, at + size));
    }
  }
}

const WAYS = "de phonebk ;es trad ;fi trad ;sv trad ;hi direct ;ja unihan ;ko searchjl unihan ;zh pinyin stroke unihan zhuyin ", orders: Order[] = [];

/** Most languages search as English sorts. */
function orderFor(locale: string, collation: string, isForSearch: boolean): Order {
  const parts = locale.split("-"), way = isForSearch && parts[0] === "de" ? "phonebk" : collation;
  check((parts.length === 1 || (parts.length === 2 && parts[1].length < 4)) && !(locale === "de-AT" && collation !== "") && !(isForSearch && "ca sk hr ko he".includes(parts[0])));
  const language = way !== "" ? parts[0] + "-u-co-" + way : isForSearch && !"es gl sv fi nb no tr is da".includes(parts[0]) ? "en" : parts[0], known = orders.find(it => it.language === language);
  if (known !== undefined) return known;
  const made = new Order(language);
  orders.push(made);
  return made;
}

function isSoughtOtherwise(c: int): boolean {
  return c === 0x338 || c === 0x2260 || (c >= 0x600 && c < 0x700);
}

/** The letters of Hangul that it is sought as, counted from the first of their kind */
function soughtAs(c: int): string {
  if (c < 0x1161) return "0 00 2 3 33 5 6 7 77 9 99 b c cc e f g h i".split(" ")[c - 0x1100];
  if (c < 0x11a8) return "0 0k 2 2k 4 4k 6 6k 8 80 80k 8k c d d4 d4k dk h i ik k".split(" ")[c - 0x1161];
  return "0 00 09 2 2c 2i 3 5 50 56 57 59 5g 5h 5i 6 7 79 9 99 b c e f g h i".split(" ")[c - 0x11a8];
}

function isDigit(c: int): boolean {
  return c >= 48 && c <= 57;
}

class Key {
  first = new TextBuilder();
  third = new TextBuilder();
  cases = new TextBuilder();
  readonly second: int[] = [];
  /** What has been put last is punctuation that does not count */
  isSkipping = false;
}

class Collator {
  private readonly locale: string;
  private readonly sensitivity: string;
  private readonly caseFirst: string;
  private readonly isNumeric: boolean;
  private readonly ignoresPunctuation: boolean;
  private readonly usage: string;
  private readonly collation: string;
  private readonly order: Order;
  private bound: ((a: string, b: string) => number) | null = null;

  constructor(locale?, options?) {
    const asked = new $Asked(locale, true), isNumeric: boolean | null = $option(options, "numeric", null);
    this.usage = $chosen(options, "usage", "sort search", "sort");
    const language = asked.base.split("-")[0], own = WAYS.split(";").find(it => it.startsWith(language + " "))?.slice(language.length) ?? " ", wanted = $wellFormed(options, "collation", "collation");
    this.collation = asked.value("co", wanted, this.usage === "sort" ? " emoji eor" + own : " ", "");
    this.caseFirst = asked.value("kf", $chosen(options, "caseFirst", "upper lower false", ""), " upper lower false ", "false");
    this.isNumeric = asked.value("kn", isNumeric === null ? null : $str(isNumeric), " true false ", "false") === "true";
    this.locale = asked.tag;
    this.sensitivity = $chosen(options, "sensitivity", "base accent case variant", "variant");
    this.ignoresPunctuation = $option(options, "ignorePunctuation", false);
    this.order = orderFor(asked.base.replace("-Hans", ""), this.collation, this.usage === "search");
  }

  get compare(): (a: string, b: string) => number {
    return (this.bound ??= (a, b) => this.$order(a, b));
  }

  resolvedOptions(): $Placed<{ locale: string; usage: string; sensitivity: string; ignorePunctuation: boolean; collation: string; numeric: boolean; caseFirst: string }> {
    check(!this.locale.startsWith("da") && !this.locale.startsWith("mt") && !this.locale.startsWith("th"));
    const { locale, usage, sensitivity, caseFirst } = this;
    return { locale, usage, sensitivity, ignorePunctuation: this.ignoresPunctuation, collation: this.collation || "default", numeric: this.isNumeric, caseFirst };
  }

  static $call(locale?, options?): Collator {
    return new Collator(locale, options);
  }

  private put(key: Key, first: int, second: int, third: int, letterCase: string): void {
    if (first > 0) key.isSkipping = this.ignoresPunctuation && first <= this.order.punctuation;
    if (key.isSkipping) return;
    check(letterCase !== "?" || (this.caseFirst === "false" && this.sensitivity !== "case"));
    const rank = letterCase === "m" ? 2 : (letterCase === "U") === (this.caseFirst === "upper") ? 1 : 3;
    if (first > 0) key.first.addCode(first & 0xffff), key.cases.addCode(rank);
    key.second.push(second);
    key.third.addCode((this.caseFirst === "false" ? third : rank * 64 + third) & 0xffff);
  }

  private putSpelt(key: Key, how: string): void {
    const third = parseInt(how[0], 36) as int;
    for (let i = 2; i < how.length; i++) {
      const c = how.charCodeAt(i), mark = this.order.second.get(c);
      if (mark !== undefined) this.put(key, 0, mark, USUAL, "l");
      else if (c < UNWRITTEN || c >= PAIRS) this.put(key, this.order.first[c], USUAL, third, how[1]);
      else if (!key.isSkipping) key.second[key.second.length - 1] = USUAL + 1 + c - UNWRITTEN;
    }
  }

  /** Where it ends */
  private putNumber(key: Key, s: string, from: int): int {
    let start = from, end = from;
    while (end < s.length && isDigit(s.charCodeAt(end))) end++;
    while (start + 1 < end && s.charCodeAt(start) === 48) start++;
    check(end - start < 255);
    this.put(key, this.order.first[48], USUAL, USUAL, "l");
    key.first.addCode((end - start) & 255);
    key.first.addPart(s, start, end);
    return end;
  }

  private putOne(key: Key, c: int, before: int): void {
    const order = this.order, how = order.others.get(c), mark = order.second.get(c);
    if ((c === 0xb7 || c === 0x387) && (before | 32) === 108) return this.putOne(key, LAST_MARK, 0);
    if (how !== undefined) return this.putSpelt(key, how);
    if (this.usage === "search" && c >= 0x1100 && c <= 0x11c2 && order.first[c] > 0) {
      for (const letter of soughtAs(c)) this.put(key, order.first[(c >= 0x1161 && c < 0x11a8 ? 0x1161 : 0x1100) + (parseInt(letter, 36) as int)], USUAL, USUAL, "l");
      return;
    }
    if (mark !== undefined) return check(c === LAST_MARK || (order.isUsual && before < 128)), this.put(key, 0, mark, USUAL, "l");
    if (c < order.first.length && order.first[c] > 0) return this.put(key, order.first[c], USUAL, USUAL, "l");
    if (c < 0xac00 || c > 0xd7a3) return check(c < 32 || (c >= 0x7f && c < 0xa0 && c !== 0x85) || order.ignored.has(c));
    const nth = c - 0xac00;
    this.putOne(key, 0x1100 + Math.trunc(nth / 588), 0);
    this.putOne(key, 0x1161 + (Math.trunc(nth / 28) % 21), 0);
    if (nth % 28 > 0) this.putOne(key, 0x11a7 + (nth % 28), 0);
  }

  private keyOf(s: string): string {
    const key = new Key(), pairs = this.order.pairs;
    for (let i = 0, before = 0; i < s.length; ) {
      const c = s.codePointAt(i)!, pair = pairs.length > 0 ? pairs.indexOf(s.slice(i, i + 2)) : -1;
      check((c < UP_TO || c > 0xf8ff) && (this.usage === "sort" || !isSoughtOtherwise(c)));
      if (this.isNumeric && isDigit(c)) i = this.putNumber(key, s, i);
      else this.putOne(key, pair < 0 ? c : PAIRS + pair, before), (i += pair >= 0 || c > 0xffff ? 2 : 1);
      before = c;
    }
    if (this.sensitivity === "base") return key.first.finish();
    key.first.addCode(0);
    if (this.sensitivity === "case") return key.first.finish() + key.cases.finish();
    if (this.locale === "fr-CA") key.second.reverse();
    for (const weight of key.second) key.first.addCode(weight & 0xffff);
    return this.sensitivity === "accent" ? key.first.finish() : key.first.finish() + "\0" + key.third.finish();
  }

  $order(a: string, b: string): int {
    const x = this.keyOf(a), y = this.keyOf(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
}

export { Collator as $$Collator };

/** -2 beyond the end, -1 for what is not plain */
function rankAt(s: string, i: int): int {
  const c = i < s.length ? s.charCodeAt(i) : -1;
  return c < 0 ? -2 : ASCII.indexOf($single(c >= 65 && c <= 90 ? c | 32 : c));
}

let usual: Collator | null = null;

function inEnglish(a: string, b: string): int {
  let tie = 0;
  for (let i = 0; i < a.length || i < b.length; i++) {
    const x = rankAt(a, i), y = rankAt(b, i);
    if (x === -1 || y === -1) return (usual ??= new Collator("en")).$order(a, b);
    if (x !== y) return x < y ? -1 : 1;
    if (tie === 0) tie = b.charCodeAt(i) - a.charCodeAt(i);
  }
  return tie === 0 ? 0 : tie < 0 ? -1 : 1;
}

export abstract class String$locale {
  localeCompare$1(other: string): int {
    $mustBeEnglish();
    return inEnglish(this, other);
  }

  localeCompare(other: string, locale?, options?): int {
    return options === undefined && (locale === "en" || locale === "en-US") ? inEnglish(this, other) : new Collator(locale, options).$order(this, other);
  }
}

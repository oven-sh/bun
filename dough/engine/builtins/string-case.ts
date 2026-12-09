"use dough";
import { commonPrefix, ifNarrow, Narrow, offsetOf, orderIfPlain, TextBuilder, unitsOf, Wide } from "dough";
import type { JS } from "../index.ts";
import * as E from "../index.ts";
import { CharSet, JSObject, method, normalize, toLowerCase, toStr, toUpperCase } from "../index.ts";
import { namedTextOf, textOf } from "./string.ts";

// An approximation of the root collation of Unicode: by letters, then by accents, then by case.

const SIGNS =
  "\t\n\v\f\r\x85\u2028\u2029 _-‐‒–—―・,、;:!¡?¿.。·'‹›\"«»()[]{}〈〉《》「」『』【】‖§¶@*/\\&#%‰‱†‡•‣‧′‵〃‸`^°©®+±÷×<=>¬|¦~";
const MONEY = "¤¢$£¥";
const CURRENCIES = 0x100000;
const DIGITS = 0x200000;
/** 0 for what is ignored. */
const ranks = new Int32Array(128);
for (let i = 0; i < SIGNS.length; i++) if (SIGNS.charCodeAt(i) < 128) ranks[SIGNS.charCodeAt(i)] = i + 1;
for (let i = 0; i < 10; i++) ranks[48 + i] = DIGITS + i;
for (let i = 0; i < 26; i++) ranks[65 + i] = ranks[97 + i] = DIGITS + 10 + 2 * i;
ranks[36] = CURRENCIES + MONEY.indexOf("$");
/** Each comes after the letter in front of it. */
const BEHIND = "iınŋqĸtŧzþ";
/** What stands for й, which is a letter of its own, where letters are taken apart */
const SHORT_I = 0xfdd0;

let letters: ForAll<CharSet | null> = null;
let marks: ForAll<CharSet | null> = null;

function isInvisible(c: u16): boolean {
  if (c < 0x2000) return (c < 0xa0 && c !== 0x85) || c === 0xad || c === 0x34f || c === 0x61c || c === 0x640;
  if (c < 0x2070) return (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || c >= 0x2060;
  return (c & 0xfff0) === 0xfe00 || c === 0xfeff;
}

function rankAbove(c: u16): int {
  "use noinline";
  if (isInvisible(c)) return 0;
  if (c === SHORT_I) return DIGITS + 2 * 0x438 + 1;
  const isScript = (c & 0xf800) === 0xd800 && (c < 0xd83c || c > 0xd83e);
  const alone = String.fromCharCode(c);
  if (isScript || (letters ??= E.propertySet(E.findProperty(null, "Alphabetic"))).has(c))
    return BEHIND.includes(alone) ? ranks[BEHIND.charCodeAt(BEHIND.indexOf(alone) - 1)] + 1 : DIGITS + 2 * c;
  if (MONEY.includes(alone) || (c & 0xffe0) === 0x20a0) return CURRENCIES + (c < 256 ? MONEY.indexOf(alone) : c);
  return SIGNS.indexOf(alone) + 1 || 256 + c;
}

export const rankOfAscii = (c: Int<0, 127>): i32 => ranks[c];

function rankOf(c: u16): int {
  return c < 128 ? ranks[c] : rankAbove(c);
}

const UNDECIDED = 2;

/** Lower case goes first if there is no other difference. Gives up at a unit above `most`. */
function compareRanks(a: string, b: string, most: u16): int {
  let byCase = 0;
  let same = 0;
  const shorter = Math.min(a.length, b.length);
  while (same < shorter && a.charCodeAt(same) === b.charCodeAt(same) && a.charCodeAt(same) < 128) same++;
  for (let i = same, j = same; ; i++, j++) {
    while (i < a.length && rankOf(a.charCodeAt(i)) === 0) i++;
    while (j < b.length && rankOf(b.charCodeAt(j)) === 0) j++;
    const x = i < a.length ? a.charCodeAt(i) : 0;
    const y = j < b.length ? b.charCodeAt(j) : 0;
    if ((x | y) > most) return UNDECIDED;
    if (rankOf(x) !== rankOf(y)) return rankOf(x) < rankOf(y) ? -1 : 1;
    if (x === 0) return byCase;
    if (byCase === 0 && x !== y) byCase = x > y ? -1 : 1;
  }
}

function isAccent(c: u16): boolean {
  return (marks ??= E.propertySet(E.findProperty(null, "Nonspacing_Mark"))).has(c);
}

function isUpper(c: u16): boolean {
  return toLowerCase(String.fromCharCode(c)).charCodeAt(0) !== c;
}

const SPELLED = "ßssæaeœoeøo łl đd ðd ħh ";
const ALIKE = "ςσ‘'’'‚'‛'“\"”\"„\"‟\"ぁあぃいぅうぇえぉおっつゃやゅゆょよゎわ";
const ACCENTS = "\u0332\u0313\u0314\u0301\u0300\u0306\u0302\u030c\u030a\u0342\u0308\u030b\u0303\u0307\u0338\u0327\u0328\u0304";

/** What differs from it in neither letter nor accent */
function folded(c: u16): u16 {
  if (c < 0x3c2 || c > 0x30f6) return c;
  const same = c >= 0x30a1 ? c - 0x60 : c;
  const at = ALIKE.indexOf(String.fromCharCode(same));
  return at >= 0 && at % 2 === 0 ? ALIKE.charCodeAt(at + 1) : same;
}

function withoutAccents(s: string): string {
  const out = new TextBuilder();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const at = c < 128 ? -1 : SPELLED.indexOf(s[i]);
    if (at >= 0) out.add(SPELLED.slice(at + 1, at + 3).trimEnd());
    else if (!isAccent(c)) out.addCode(c);
  }
  return out.finish();
}

function mapped(s: string, each: (c: u16) => u16): string {
  const out = new TextBuilder();
  for (let i = 0; i < s.length; i++) if (rankOf(s.charCodeAt(i)) !== 0) out.addCode(each(s.charCodeAt(i)));
  return out.finish();
}

/** In small letters and in parts, without what is ignored */
function takenApart(s: string): string {
  return mapped(toLowerCase(normalize(s, "NFKD")), folded).replaceAll("и\u0306", String.fromCharCode(SHORT_I));
}

function weightOfAccent(c: u16): int {
  return isAccent(c) ? ACCENTS.indexOf(String.fromCharCode(c)) + 1 || c : 0;
}

function weightOfForm(c: u16): int {
  return isUpper(c) ? 1 : c === 0x3c2 || c === 0xaa || c === 0xba || c === 0xb2 || c === 0xb3 || c === 0xb9 ? 2 : 0;
}

function compareFirstDifference(a: string, b: string, weightOf: (c: u16) => int): int {
  let i = 0;
  while (i < a.length && i < b.length && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  if (i === a.length || i === b.length) return i < a.length ? 1 : i < b.length ? -1 : 0;
  return (weightOf(a.charCodeAt(i)) - weightOf(b.charCodeAt(i)) || a.charCodeAt(i) - b.charCodeAt(i)) > 0 ? 1 : -1;
}

/** A digit for each letter */
function casesOf(s: string): string {
  const out = new TextBuilder();
  for (const part of mapped(normalize(s, "NFKD"), c => c))
    out.add((isUpper(part.charCodeAt(0)) ? "1" : "0").repeat(withoutAccents(toLowerCase(part)).length));
  return out.finish();
}

export function localeCompare(a: string, b: string): Int<-1, 1> {
  "use noinline";
  "use repeatable";
  const withFirst = (x: Narrow, i: int): Int<-1, 2> => ifNarrow<Int<-1, 2>>(b, (y, j) => compareNarrow(x, i, a.length, y, j, b.length), () => UNDECIDED);
  const quick = ifNarrow<Int<-1, 2>>(a, withFirst, () => UNDECIDED);
  if (quick !== UNDECIDED) return quick;
  const order = collation.best.usual(a, b);
  return order < 0 ? -1 : order > 0 ? 1 : 0;
}

export function orderOf(a: string, b: string): Int<-1, 1> {
  "use inline";
  const quick = orderIfPlain(a, b);
  return quick !== UNDECIDED ? quick : localeCompare(a, b);
}

/** By the first difference, if nothing there is ignored. */
function compareNarrow(a: Narrow, i: int, count: int, b: Narrow, j: int, otherCount: int): Int<-1, 2> {
  "use inline";
  const shorter = Math.min(count, otherCount);
  const same = commonPrefix(a, i, b, j, shorter);
  if (same < shorter) {
    const x = a.unit(i + same);
    const y = b.unit(j + same);
    if ((x | y) >= 128 || ranks[x] === ranks[y] || ranks[x] === 0 || ranks[y] === 0) return UNDECIDED;
    return ranks[x] < ranks[y] ? -1 : 1;
  }
  if (count === otherCount) return 0;
  const next = count > shorter ? a.unit(i + shorter) : b.unit(j + shorter);
  return next >= 128 || ranks[next] === 0 ? UNDECIDED : count > shorter ? 1 : -1;
}

const enum Stands {
  ForNothing = 1,
  ForOne,
  ForMore,
  /** It depends on what is beside it. */
  Unclear,
}

/** Above three bits of `Stands`: the rank of the first letter */
let spellings: PerThread<E.CodeMap | null> = null;

function learn(c: u16): i32 {
  "use noinline";
  const text = withoutAccents(takenApart(String.fromCharCode(c)));
  let first = 0;
  let count = 0;
  let isUnclear = (c & 0xf800) === 0xd800 || c === 0x306 || c === 0x419 || c === 0x439;
  for (let i = text.length - 1; i >= 0; i--) {
    const rank = rankOf(text.charCodeAt(i));
    if (rank !== 0) first = rank;
    if (rank !== 0) count++;
    isUnclear ||= E.isReordered(text.charCodeAt(i));
  }
  const all = (first << 3) | (isUnclear ? Stands.Unclear : count === 0 ? Stands.ForNothing : count === 1 ? Stands.ForOne : Stands.ForMore);
  spellings!.set(c, all);
  return all;
}

const spellingOf = (c: u16): i32 => (spellings ??= new E.CodeMap()).get(c) || learn(c);

function isSyllable(c: u16): boolean {
  return c >= 0xac00 && c <= 0xd7a3;
}

function byLetters<A extends Narrow | Wide, B extends Narrow | Wide>(a: A, from: int, count: int, b: B, start: int, otherCount: int): int {
  let i = 0;
  while (i < count && i < otherCount && a.unit(from + i) === b.unit(start + i)) i++;
  if (i === count && i === otherCount) return 0;
  let kinds = 0, byAccent = 0, byCase = 0;
  for (let j = i; ; i++, j++) {
    for (; i < count && spellingOf(a.unit(from + i)) === Stands.ForNothing; i++) kinds = Simple.Not;
    for (; j < otherCount && spellingOf(b.unit(start + j)) === Stands.ForNothing; j++) kinds = Simple.Not;
    const x = i < count ? a.unit(from + i) : 0;
    const y = j < otherCount ? b.unit(start + j) : 0;
    if (x === y && x !== 0) continue;
    if (x === y) return (kinds & Simple.Not) !== 0 ? UNDECIDED : (byAccent || byCase) < 0 ? -1 : (byAccent || byCase) > 0 ? 1 : 0;
    const p = spellingOf(x);
    const q = spellingOf(y);
    if (((p | q) & Stands.Unclear) !== 0) return UNDECIDED;
    if (p >> 3 !== q >> 3) return p < q ? -1 : 1;
    if ((p & 7) === Stands.ForOne && (q & 7) === Stands.ForOne) {
      const r = detailsOf(x), s = detailsOf(y);
      kinds |= r | s;
      byAccent ||= (r >> Simple.Shift) - (s >> Simple.Shift);
      byCase ||= (r & Simple.Upper) - (s & Simple.Upper);
      continue;
    }
    if (!isSyllable(x) || !isSyllable(y)) return UNDECIDED;
    const tail = (x - 0xac00) % 28;
    const other = (y - 0xac00) % 28;
    return x - tail === y - other && (tail === 0 || other === 0) ? UNDECIDED : x < y ? -1 : 1;
  }
}

function withSecond<A extends Narrow | Wide>(x: A, a: string, b: string): int {
  const y = unitsOf(b);
  if (y instanceof Narrow) return byLetters(x, offsetOf(a), a.length, y, offsetOf(b), b.length);
  return byLetters(x, offsetOf(a), a.length, y, offsetOf(b), b.length);
}

const enum Simple {
  Not = 1,
  Is = 2,
  Upper = 4,
  Shift = 3,
}

/** Whether a unit is a letter with at most one accent, which is above three bits of `Simple` */
let details: PerThread<E.CodeMap | null> = null;

function study(c: u16): i32 {
  "use noinline";
  const alone = String.fromCharCode(c);
  const parts = normalize(alone, "NFD");
  const lower = toLowerCase(parts);
  const isSimple =
    (spellingOf(c) & 7) === Stands.ForOne &&
    c !== 0x3a3 &&
    parts === normalize(alone, "NFKD") &&
    lower.length === parts.length &&
    lower.length <= 2 &&
    lower.slice(1) === parts.slice(1) &&
    withoutAccents(takenApart(alone)) === lower[0];
  const accent = lower.length === 2 ? weightOfAccent(lower.charCodeAt(1)) : 0;
  const all = isSimple ? (accent << Simple.Shift) | (lower === parts ? 0 : Simple.Upper) | Simple.Is : Simple.Not;
  details!.set(c, all);
  return all;
}

const detailsOf = (c: u16): i32 => (details ??= new E.CodeMap()).get(c) || study(c);

export const enum Heeds {
  Accents = 1,
  Case = 2,
  Numbers = 4,
  UpperFirst = 8,
  LowerFirst = 16,
}

const isDigit = (s: string, i: int): boolean => i < s.length && (s.charCodeAt(i) - 48) >>> 0 < 10;

function afterZeros(s: string, from: int): int {
  let i = from;
  while (s.charCodeAt(i) === 48 && isDigit(s, i + 1)) i++;
  return i;
}

function countDigits(s: string, from: int): int {
  let i = from;
  while (isDigit(s, i)) i++;
  return i - from;
}

function compareSimply(a: string, b: string, heeds: int): int {
  let byAccent = 0;
  let byCase = 0;
  let isInNumber = false;
  let i = 0;
  let j = 0;
  for (; i < a.length && j < b.length; i++, j++) {
    const areDigits = (heeds & Heeds.Numbers) !== 0 && isDigit(a, i) && isDigit(b, j);
    if (areDigits && !isInNumber) {
      i = afterZeros(a, i);
      j = afterZeros(b, j);
      const longer = countDigits(a, i) - countDigits(b, j);
      if (longer !== 0) return longer < 0 ? -1 : 1;
    }
    isInNumber = areDigits;
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(j);
    const p = detailsOf(x);
    const q = detailsOf(y);
    if (((p | q) & Simple.Not) !== 0) return UNDECIDED;
    if (x === y) continue;
    const order = (spellingOf(x) >> 3) - (spellingOf(y) >> 3);
    if (order !== 0) return order < 0 ? -1 : 1;
    if (byAccent === 0) byAccent = (p >> Simple.Shift) - (q >> Simple.Shift);
    if (byCase === 0) byCase = (p & Simple.Upper) - (q & Simple.Upper);
  }
  if (i < a.length) return (detailsOf(a.charCodeAt(i)) & Simple.Not) !== 0 ? UNDECIDED : 1;
  if (j < b.length) return (detailsOf(b.charCodeAt(j)) & Simple.Not) !== 0 ? UNDECIDED : -1;
  if (byAccent !== 0 && (heeds & Heeds.Accents) !== 0) return byAccent < 0 ? -1 : 1;
  if (byCase === 0 || (heeds & Heeds.Case) === 0) return 0;
  return byCase < 0 === ((heeds & Heeds.UpperFirst) === 0) ? -1 : 1;
}

/** So that the longer number comes later */
function withCountedDigits(s: string): string {
  const out = new TextBuilder();
  for (let i = 0; i < s.length; ) {
    if (!isDigit(s, i)) {
      out.addCode(s.charCodeAt(i++));
      continue;
    }
    const start = afterZeros(s, i);
    i = start + countDigits(s, start);
    out.add(String(i - start).padStart(10, "0") + s.slice(start, i));
  }
  return out.finish();
}

function byLevels(a: string, b: string, heeds: int): int {
  const x = takenApart(a);
  const y = takenApart(b);
  let order = compareRanks(withoutAccents(x), withoutAccents(y), 0xffff);
  if (order === 0 && (heeds & Heeds.Accents) !== 0) order = compareFirstDifference(x, y, weightOfAccent);
  if (order !== 0 || (heeds & Heeds.Case) === 0) return order;
  const isOnlyCase = (heeds & Heeds.Accents) === 0;
  if (isOnlyCase || heeds >= Heeds.UpperFirst) order = compareFirstDifference(casesOf(a), casesOf(b), c => 0);
  if (order !== 0 || isOnlyCase) return (heeds & Heeds.UpperFirst) !== 0 ? 0 - order : order;
  const visible = (s: string): string => mapped(normalize(s, "NFD"), c => c);
  return compareFirstDifference(visible(a), visible(b), weightOfForm);
}

/** `heeds` has the bits of `Heeds`. */
export function collate(a: string, b: string, heeds: int): int {
  const simple = compareSimply(a, b, heeds);
  if (simple !== UNDECIDED) return simple;
  return (heeds & Heeds.Numbers) !== 0 ? byLevels(withCountedDigits(a), withCountedDigits(b), heeds) : byLevels(a, b, heeds);
}

export function compareRoughly(a: string, b: string): int {
  const units = unitsOf(a);
  const known = units instanceof Narrow ? withSecond(units, a, b) : withSecond(units, a, b);
  if (known !== UNDECIDED) return known;
  const quick = compareRanks(a, b, 127);
  return quick !== UNDECIDED ? quick : collate(a, b, Heeds.Accents | Heeds.Case);
}

export class Collation {
  usual(a: string, b: string): int {
    return compareRoughly(a, b);
  }

  in(locales: JS, options: JS, a: string, b: string): int {
    return localeCompare(a, b);
  }
}

/** `Intl` knows better. */
export const collation = { best: new Collation() };

export function installCasing(proto: JSObject): void {
  method(proto, "localeCompare", 1, (self, args) => {
    const s = namedTextOf(self, "localeCompare"), that = toStr(args.at(0));
    return args.length < 2 ? orderOf(s, that) : collation.best.in(args.at(1), args.at(2), s, that);
  });
  method(proto, "normalize", 0, (self, args) => {
    const s = textOf(self);
    const form = args.at(0) === undefined ? "NFC" : toStr(args.at(0));
    if (form !== "NFC" && form !== "NFD" && form !== "NFKC" && form !== "NFKD") E.throwRange("argument does not match any normalization form");
    return normalize(s, form as E.Form);
  });
  method(proto, "toLocaleLowerCase", 0, self => toLowerCase(textOf(self)));
  method(proto, "toLocaleUpperCase", 0, self => toUpperCase(textOf(self)));
  method(proto, "toLowerCase", 0, self => toLowerCase(textOf(self)));
  method(proto, "toUpperCase", 0, self => toUpperCase(textOf(self)));
}

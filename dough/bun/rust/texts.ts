// Strings of JavaScript, and URLs. For what tools/from-rust/exact makes.
import { fixedOf, flat, isWithThreads, latin1, Narrow, offsetOf, Relaxed, TextBuilder, unitsOf, withUnits } from "dough";
import { collate as collateTexts, compareRoughly, Heeds } from "../../engine/builtins/string-case.ts";
import { At, BadPattern, compilePattern, Flag, interpretUnits, isInPair, parseFlags, PatternParser, registers, UNSET } from "../../engine/index.ts";
import { toLowerCase, toUpperCase } from "../../engine/unicode/case.ts";
import type { CharSet } from "../../engine/unicode/charset.ts";
import { normalize } from "../../engine/unicode/normalize.ts";
import { findProperty, propertySet } from "../../engine/unicode/properties.ts";
import { openRootCollator, orderOfUnits, RuleBasedCollator, setAttribute } from "../icu/all.ts";
import { changedUrl, parseUrl, Part as UrlPart, Scheme, Url, urlOfPath } from "../url/url.ts";
import { Buf, charIn, chars, startIn, utf8Of } from "./buf.ts";
import { bytesOf, kept } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { unreachable } from "./core.ts";
import { readWhatWasLeft } from "./icu.ts";
import { utf8 } from "./system.ts";
import { storeUnits, textOfUnits } from "./units.ts";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const encoder = new TextEncoder();

export const textOfUtf8 = (bytes: Uint8Array): string => decoder.decode(bytes);

/** How many units it takes, which are written as far as there is room */
export function normalizeInto(form: u8, units: Lasting<u16[]>, out: Lasting<u16[]>): usize {
  const text = normalize(textOfUnits(units), form === 0 ? "NFC" : form === 1 ? "NFD" : form === 2 ? "NFKC" : "NFKD");
  return storeUnits(out, text);
}

const NORMALIZATION = 4, STRENGTH = 5, NUMERIC = 7, ON = 17;
let usual: ForAll<Pinned<RuleBasedCollator> | null> = null;
let byNumbers: ForAll<Pinned<RuleBasedCollator> | null> = null;

function rootCollator(isNumericAndBase: boolean): Pinned<RuleBasedCollator> | null {
  try {
    const it = openRootCollator();
    if (it === null) return null;
    if (!isWithThreads()) readWhatWasLeft();
    setAttribute(it, NORMALIZATION, ON);
    if (isNumericAndBase) setAttribute(it, STRENGTH, 0), setAttribute(it, NUMERIC, ON);
    return it;
  } catch {
    return null;
  }
}

const isAscii = (units: Lasting<u16[]>): boolean => units.every(unit => unit < 128);

/** Numbers by their value, letters without accents and case */
export function collate(a: Lasting<u16[]>, b: Lasting<u16[]>, isNumericAndBase: boolean): i32 {
  const it = isAscii(a) && isAscii(b) ? null : isNumericAndBase ? (byNumbers ??= rootCollator(true)) : (usual ??= rootCollator(false));
  if (it !== null) return orderOfUnits(it, a, b);
  const [x, y] = [textOfUnits(a), textOfUnits(b)];
  return isNumericAndBase ? collateTexts(x, y, Heeds.Numbers) | 0 : compareRoughly(x, y) | 0;
}

const searchers: Lasting<u32[]> = [0];
/** Code changes as it runs. */
let inUse: PerThread<Gc<(Fixed<u32> | null)[]> | null> = null;

export class Searcher {
  readonly groups: Int<1, 32767>;
  readonly isUnicode: boolean;
  private readonly number: u32 = Relaxed.add(searchers, 0, 2);
  private readonly made: Lasting<(Gc<u32[]> | null)[]> = [null, null];

  constructor(
    private readonly source: string,
    private readonly flags: u8,
  ) {
    const parser = new PatternParser(source, flags, true);
    parser.parse();
    this.groups = parser.groups as Int<1, 32767>;
    this.isUnicode = (flags & (Flag.Unicode | Flag.UnicodeSets)) !== 0;
  }

  private compiled(isWide: boolean): u32[] {
    const parser = new PatternParser(this.source, this.flags, false), entry = (this.flags & Flag.Sticky) !== 0 ? At.Once : At.Search;
    try {
      return [...compilePattern(parser.parse(), isWide, this.isUnicode, this.groups, parser.hasBackrefs, entry, false)];
    } catch {
      return [...compilePattern(new PatternParser("[]", 0, false).parse(), isWide, false, 1, false, At.Once, false)];
    }
  }

  private takenUp(isWide: boolean): Fixed<u32> {
    "use cold";
    const all = (inUse ??= []), code = fixedOf<u32>((this.made[+isWide] ??= this.compiled(isWide)));
    while (all.length < this.number + 2) all.push(null);
    return (all[this.number + +isWide] = code);
  }

  code(isWide: boolean): Fixed<u32> {
    const all = inUse, at = this.number + +isWide;
    return (all !== null && at < all.length ? all[at] : null) ?? this.takenUp(isWide);
  }
}

export const flagsOf = (bits: u16): string => [..."dgimsuvy"].filter((_, i) => ((bits >> i) & 1) !== 0).join("");

export function newPattern(source: string, bits: u16): Searcher | null {
  try {
    return bits < 256 ? new Searcher(flat(source), parseFlags(flagsOf(bits))) : null;
  } catch (e) {
    if (e instanceof BadPattern || e instanceof RangeError) return null;
    throw e;
  }
}

export const groupsOfPattern = (it: Searcher): usize => it.groups;

export function findPattern(it: Searcher, text: string, start: u32, places: Lasting<u32[]>): boolean {
  if (start > text.length) return false;
  const units = unitsOf(text), begin = offsetOf(text), end = begin + text.length, from = begin + start;
  const isWide = !(units instanceof Narrow), isBehind = isWide && it.isUnicode && isInPair(units, begin, end, from);
  const isFound = interpretUnits(units, isBehind ? from - 1 : from, end, begin, it.code(isWide));
  for (let i = 0; isFound && i < 2 * it.groups; i++) places[i] = registers[i] === UNSET ? UNSET : registers[i] - begin;
  return isFound;
}

export function isCharBoundary(text: string, at: usize): boolean {
  return at === text.length || (at < text.length && (text.charCodeAt(at) & 0xc0) !== 0x80);
}

export function narrowUnits(text: string): Bytes | null {
  return withUnits<Bytes | null>(
    text,
    bytes => kept(bytes),
    () => null,
  );
}

export function percentDecoded(text: string): string {
  const bytes = encoder.encode(text);
  const made = new Buf(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] === 37 && i + 2 < bytes.length ? hexAt(bytes, i + 1) : -1;
    made.push(byte < 0 ? bytes[i] : byte & 255);
    if (byte >= 0) i += 2;
  }
  return textOfUtf8(made.bytes());
}

function hexAt(bytes: Uint8Array, at: usize): int {
  const DIGITS = "0123456789abcdef";
  const high = DIGITS.indexOf(String.fromCharCode(bytes[at] | (bytes[at] > 64 ? 32 : 0)));
  const low = DIGITS.indexOf(String.fromCharCode(bytes[at + 1] | (bytes[at + 1] > 64 ? 32 : 0)));
  return high < 0 || low < 0 ? -1 : high * 16 + low;
}

export const urlParsed = (text: string, base: Url | null): Url | null => parseUrl(text, base);
export const urlChanged = (url: Url, part: u8, text: string): Url | null => changedUrl(url, part as UrlPart, text);

/** Without what sets it apart from the other parts */
export function urlPart(url: Url, part: u8): string {
  if (part < 3) return part === 0 ? url.protocol.slice(0, -1) : part === 1 ? url.username : url.password;
  if (part < 6) return part === 3 ? url.host : part === 4 ? url.hostname : url.port;
  if (part < 9) return part === 6 ? url.pathname : part === 7 ? url.search.slice(1) : url.hash.slice(1);
  return part === 9 ? url.href : url.href.split("#")[0];
}

export const urlIsOpaque = (url: Url): boolean => url.isOpaque;
export const urlPathStart = (url: Url): usize => url.pathStart;
export const hrefOfPath = (path: string): string | null => urlOfPath(path)?.href ?? null;
export const pathOfUrl = (url: Url): string => (url.scheme === Scheme.File ? percentDecoded(url.pathname) : "");

export function withoutLeading(text: string, what: string): string {
  let at = 0;
  while (what.length > 0 && text.startsWith(what, at)) at += what.length;
  return text.slice(at);
}

export function withoutTrailing(text: string, what: string): string {
  let end = text.length;
  while (what.length > 0 && text.endsWith(what, end)) end -= what.length;
  return text.slice(0, end);
}

/** Of text in UTF-8 */
export function withoutLeadingThat(text: string, holds: (c: u32) => boolean): string {
  let at = 0;
  while (at < text.length) {
    const [c, count] = charIn(text, at);
    if (!holds(c)) break;
    at += count;
  }
  return text.slice(at);
}

export function withoutTrailingThat(text: string, holds: (c: u32) => boolean): string {
  let end = text.length;
  while (end > 0) {
    const start = startIn(text, end);
    if (!holds(charIn(text, start)[0])) break;
    end = start;
  }
  return text.slice(0, end);
}

export const isWhitespaceChar = (c: u32): boolean =>
  (c >= 9 && c <= 13) ||
  (c >= 0x2000 && c <= 0x200a) ||
  (c <= 0x3000 && " \x85\xa0\u1680\u2028\u2029\u202f\u205f\u3000".includes(String.fromCharCode(c)));

/** Of a string of Rust, whose code units are bytes */
export const trimmedText = (text: string): string => withoutTrailingThat(withoutLeadingThat(text, isWhitespaceChar), isWhitespaceChar);

let letters: ForAll<CharSet | null> = null;
let numbers: ForAll<CharSet | null> = null;
let capitals: ForAll<CharSet | null> = null;
let smalls: ForAll<CharSet | null> = null;
export const isUppercaseChar = (c: u32): boolean => (capitals ??= propertySet(findProperty(null, "Uppercase"))).has(c);
export const isLowercaseChar = (c: u32): boolean => (smalls ??= propertySet(findProperty(null, "Lowercase"))).has(c);
export const isAlphabeticChar = (c: u32): boolean => (letters ??= propertySet(findProperty(null, "Alphabetic"))).has(c);
export const isAlphanumericChar = (c: u32): boolean => isAlphabeticChar(c) || (numbers ??= propertySet(findProperty(null, "N"))).has(c);

/** Of UTF-8 */
export function inCase(text: string, isUpper: boolean): string {
  try {
    const it = textOfUtf8(bytesOf(text));
    return latin1(utf8(isUpper ? toUpperCase(it) : toLowerCase(it)));
  } catch {
    unreachable();
  }
}

export class Pieces {
  readonly all = new TextBuilder();
}
export const newPieces = (): Pieces => new Pieces();
export const addBytes = (to: Pieces, bytes: Bytes): void => to.all.add(latin1(bytes));
export const addText = (to: Pieces, text: string): void => to.all.add(text);
export const addUnit = (to: Pieces, unit: u16): void => to.all.addCode(unit);

export const toLowercaseChar = (c: u32): Lasting<u32[]> => chars(inCase(utf8Of(c), false));
export const toUppercaseChar = (c: u32): Lasting<u32[]> => chars(inCase(utf8Of(c), true));

export const debugFloat = (shown: string): string => (".eNi".split("").some(it => shown.includes(it)) ? shown : shown + ".0");

/** Of UTF-8 */
export function debugText(text: string): string {
  let all = '"';
  for (const it of textOfUtf8(bytesOf(text))) {
    const c = it.codePointAt(0)!;
    const named = '\0\t\n\r"\\'.indexOf(it);
    if (named >= 0) all += "\\" + '0tnr"\\'[named];
    else all += c < 0x20 || (c >= 0x7f && isHidden(c)) ? `\\u{${c.toString(16)}}` : it;
  }
  return latin1(utf8(all + '"'));
}

let hidden: ForAll<Gc<CharSet[]> | null> = null;

function isHidden(c: u32): boolean {
  return (hidden ??= ["C", "Z", "Grapheme_Extend"].map(name => propertySet(findProperty(null, name)))).some(it => it.has(c));
}

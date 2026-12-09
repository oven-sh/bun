"use dough";
import * as E from "./index.ts";
import { CharSet, fromPair, isLead, isTrail, NO_CHARS } from "./index.ts";
import type { CodePoint } from "./index.ts";

export const enum Flag {
  HasIndices = 1,
  Global = 2,
  IgnoreCase = 4,
  Multiline = 8,
  DotAll = 16,
  Unicode = 32,
  UnicodeSets = 64,
  Sticky = 128,
}

/** In the order of the bits. */
export const FLAG_LETTERS = "dgimsuvy";

export class BadPattern {
  constructor(readonly message: string) {}
}

export function parseFlags(text: string): u8 {
  let flags: u8 = 0;
  for (const letter of text) {
    const at = FLAG_LETTERS.indexOf(letter);
    if (at < 0 || (flags & (1 << at)) !== 0) throw new BadPattern("Invalid flags supplied to RegExp constructor.");
    flags |= 1 << at;
  }
  if ((flags & Flag.Unicode) !== 0 && (flags & Flag.UnicodeSets) !== 0) throw new BadPattern("Invalid flags supplied to RegExp constructor.");
  return flags;
}

function isDigit(c: i32): boolean {
  return c >= 48 && c <= 57;
}

function isLetter(c: i32): boolean {
  return (c | 32) >= 97 && (c | 32) <= 122;
}

function hexValue(c: i32): i32 {
  return isDigit(c) ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1;
}

export function isOneOf(c: i32, chars: string): boolean {
  for (let i = 0; i < chars.length; i++) if (chars.charCodeAt(i) === c) return true;
  return false;
}

/** What a class has. A string of one code point counts as a character. */
export class Members {
  strings: string[] = [];
  mayHaveStrings = false;
  constructor(public chars: CharSet) {}
}

let known: PerThread<Gc<Map<CharSet, CharSet>> | null> = null;

function foldedProperty(set: CharSet): CharSet {
  const foldedProperties = (known ??= new Map<CharSet, CharSet>());
  let folded = foldedProperties.get(set);
  if (folded === undefined) foldedProperties.set(set, (folded = E.ignoringCase(set, true)));
  return folded;
}

/** Reads characters and escapes. */
export class Scanner {
  pos: int = 0;
  readonly isUnicode: boolean;
  readonly hasSets: boolean;
  hasNames = false;

  constructor(
    readonly source: string,
    /** As modified by the groups around the position. */
    public flags: u8,
    /** The sets of characters are left empty. */
    readonly onlyChecks: boolean,
  ) {
    this.isUnicode = (flags & (Flag.Unicode | Flag.UnicodeSets)) !== 0;
    this.hasSets = (flags & Flag.UnicodeSets) !== 0;
  }

  fail(message: string): never {
    throw new BadPattern("Invalid regular expression: " + message);
  }

  ignoresCase(): boolean {
    return (this.flags & Flag.IgnoreCase) !== 0;
  }

  /** -1 beyond the end. */
  at(i: int): i32 {
    return i < this.source.length ? this.source.charCodeAt(i) : -1;
  }

  peek(): i32 {
    return this.at(this.pos);
  }

  eat(c: i32): boolean {
    if (this.peek() !== c) return false;
    this.pos++;
    return true;
  }

  eatText(text: string): boolean {
    if (!this.source.startsWith(text, this.pos)) return false;
    this.pos += text.length;
    return true;
  }

  nextCodePoint(): CodePoint {
    const c = this.source.codePointAt(this.pos)!;
    this.pos += c > 0xffff ? 2 : 1;
    return c;
  }

  next(): CodePoint {
    return this.isUnicode ? this.nextCodePoint() : this.source.charCodeAt(this.pos++);
  }

  digits(): string {
    const start = this.pos;
    while (isDigit(this.peek())) this.pos++;
    return this.source.slice(start, this.pos);
  }

  /** -1, and nothing is read, if there are not so many. */
  private hexDigits(count: int): i32 {
    let value = 0;
    for (let i = 0; i < count; i++) {
      const digit = hexValue(this.at(this.pos + i));
      if (digit < 0) return -1;
      value = value * 16 + digit;
    }
    this.pos += count;
    return value;
  }

  /** After `\u`. */
  unicodeEscape(isUnicode: boolean): i32 {
    if (isUnicode && this.eat(123)) {
      let value = 0;
      const start = this.pos;
      for (; hexValue(this.peek()) >= 0 && value <= 0x10ffff; this.pos++) value = value * 16 + hexValue(this.peek());
      return this.pos > start && value <= 0x10ffff && this.eat(125) ? value : -1;
    }
    const lead = this.hexDigits(4);
    if (!isUnicode || lead < 0 || !isLead(lead) || !this.eatText("\\u")) return lead;
    const trail = this.hexDigits(4);
    if (trail >= 0 && isTrail(trail)) return fromPair(lead, trail);
    this.pos -= trail < 0 ? 2 : 6;
    return lead;
  }

  private octal(first: i32): u8 {
    let value = first - 48;
    for (let more = first <= 51 ? 2 : 1; more > 0 && this.peek() >= 48 && this.peek() <= 55; more--) value = value * 8 + this.next() - 48;
    return value;
  }

  /** `at` is after the backslash. */
  refuseEscape(at: int): never {
    const c = this.at(at);
    if (c === 117) this.fail(this.at(at + 1) === 123 ? "invalid Unicode code point \\u{} escape" : "invalid Unicode \\u escape");
    if (!this.isUnicode) this.fail("invalid \\k<> named backreference");
    this.fail((c >= 48 && c <= 55 ? "invalid octal escape" : "invalid escaped character") + " for Unicode pattern");
  }

  /** After the backslash. */
  characterEscape(inClass: boolean): CodePoint {
    if (this.peek() < 0) this.fail("\\ at end of pattern");
    const c: CodePoint = this.source.charCodeAt(this.pos++);
    if (c >= 128) return c;
    const control = "tnvfr".indexOf(String.fromCharCode(c));
    if (control >= 0) return 9 + control;
    if (c === 99) {
      const letter = this.peek();
      if (isLetter(letter) || (inClass && !this.isUnicode && (isDigit(letter) || letter === 95))) return this.next() & 31;
      if (this.isUnicode) this.fail((letter < 0 ? "invalid escaped character" : "invalid \\c escape") + " for Unicode pattern");
      this.pos--;
      return 92;
    }
    const at = this.pos - 1;
    if (c === 48 && !isDigit(this.peek())) return 0;
    if (c >= 48 && c <= 55 && !this.isUnicode) return this.octal(c);
    const value = c === 120 ? this.hexDigits(2) : c === 117 ? this.unicodeEscape(this.isUnicode) : -1;
    if (value >= 0) return value;
    if (this.isUnicode ? !isOneOf(c, "^$\\.*+?()[]{}|/") : c === 107 && this.hasNames) this.refuseEscape(at);
    return c;
  }

  folded(set: CharSet): CharSet {
    return this.ignoresCase() && !this.onlyChecks ? E.ignoringCase(set, this.isUnicode) : set;
  }

  foldedText(text: string): string {
    if (!this.ignoresCase() || this.onlyChecks) return text;
    const circles = E.caseCircles(true);
    let result = "";
    for (const letter of text) {
      const c = letter.codePointAt(0)!;
      let least: int = c;
      for (let o = c + circles.get(c); o !== c; o += circles.get(o)) least = Math.min(least, o);
      result += String.fromCodePoint(least);
    }
    return result;
  }

  private word(): string {
    const start = this.pos;
    while (isLetter(this.peek()) || isDigit(this.peek()) || this.peek() === 95) this.pos++;
    return this.source.slice(start, this.pos);
  }

  private property(isNegated: boolean): Members {
    if (!this.eat(123)) this.fail("invalid property expression");
    let name: string | null = null;
    let value = this.word();
    if (this.eat(61)) {
      name = value;
      value = this.word();
    }
    if (!this.eat(125)) this.fail("invalid property expression");
    const property = E.findProperty(name, value);
    if (property >= 0) {
      if (this.onlyChecks) return new Members(NO_CHARS);
      const set = E.propertySet(property);
      if (!this.ignoresCase()) return new Members(isNegated ? set.complement() : set);
      return new Members(isNegated && this.hasSets ? foldedProperty(set).complement() : foldedProperty(isNegated ? set.complement() : set));
    }
    const ofStrings = this.hasSets && name === null ? E.findPropertyOfStrings(value) : -1;
    if (ofStrings < 0) this.fail("invalid property expression");
    if (isNegated) this.fail("negated class set may contain strings");
    const members = new Members(this.onlyChecks ? NO_CHARS : this.folded(E.singlesOfProperty(ofStrings)));
    if (!this.onlyChecks) members.strings = E.stringsOfProperty(ofStrings).map(s => this.foldedText(s));
    members.mayHaveStrings = true;
    return members;
  }

  /** After the backslash. Null, and nothing is read, if it is another escape. */
  classEscape(): Members | null {
    const c = this.peek();
    const isNegated = (c & 32) === 0;
    let set: CharSet;
    if ((c | 32) === 100) set = E.DIGITS;
    else if ((c | 32) === 115) set = E.SPACES;
    else if ((c | 32) === 119) set = this.isUnicode && this.ignoresCase() ? E.FOLDED_WORD_CHARS : E.WORD_CHARS;
    else if ((c | 32) === 112 && this.isUnicode) set = NO_CHARS;
    else return null;
    this.pos++;
    if (set === NO_CHARS) return this.property(isNegated);
    return new Members(isNegated && !this.onlyChecks ? set.complement() : set);
  }
}

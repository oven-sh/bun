"use dough";
import { decimalAt, findStopByte, Latin1 } from "dough";
import { SyntaxErr, T } from "./ast.ts";
import { mixed, Syntax, Text, Units, W } from "./text.ts";
import { isIdContinue, isIdStart } from "./unicode.ts";

const enum C {
  Other,
  /** May begin what is no token. */
  Trivia,
  Wide,
  Digit,
  Letter,
}

const classes = new Uint8Array(256);
for (let c = 0; c < 256; c++) classes[c] = c > 127 ? C.Wide : isIdStart(c) ? C.Letter : isIdContinue(c) ? C.Digit : C.Other;
for (const c of [9, 10, 11, 12, 13, 32, 45, 47, 60]) classes[c] = C.Trivia;

function hexValue(c: int): int {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return -1;
}

function isWideSpace(c: int): boolean {
  return c === 0xa0 || c === 0xfeff || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x202f || c === 0x205f || c === 0x3000;
}

export class LexState implements Value {
  constructor(
    readonly pos: i32,
    readonly tok: T,
    readonly start: i32,
    readonly prevEnd: i32,
    readonly nl: boolean,
    readonly str: string,
    readonly raw: string,
    readonly num: number,
    readonly id: u32,
    readonly escaped: boolean,
    readonly tail: boolean,
    readonly octal: boolean,
  ) {}
}

const AFTER_NUMBER = "No identifiers allowed directly after numeric literal";
export const OCTAL_ESCAPE = "The only valid numeric escape in strict mode is '\\0'";
export const OCTAL_NUMBER = "Decimal integer literals with a leading zero are forbidden in strict mode";
const REFUSED = new SyntaxErr("", 0);

export class Lexer {
  pos: i32 = 0;
  tok: T = T.EOF;
  start: i32 = 0;
  prevEnd: i32 = 0;
  /** A line terminator precedes the token. */
  nl = false;
  str = "";
  raw = "";
  num: number = 0;
  /** The number of the name. */
  id: u32 = 0;
  /** A name or a string with an escape, or a template part without a cooked value. */
  escaped = false;
  /** The template part ends the template. */
  tail = false;
  /** A legacy octal literal or escape. */
  octal = false;
  /** Nothing is kept, so long literals need no value. */
  skims = false;
  /** How many attempts are under way, for which it does not matter why they fail. */
  attempts: i32 = 0;
  readonly units: Units;
  private readonly flat: Latin1;
  readonly len: i32;
  private readonly hasHtmlComments: boolean;

  constructor(readonly text: Text) {
    this.units = text.units;
    this.flat = text.units.flat;
    this.len = text.units.length;
    this.hasHtmlComments = (text.syntax & (Syntax.Module | Syntax.TypeScript)) === 0;
    if (this.flat.text.startsWith("#!")) this.pos = this.endOfLine(0);
  }

  save(): LexState {
    return new LexState(
      this.pos,
      this.tok,
      this.start,
      this.prevEnd,
      this.nl,
      this.str,
      this.raw,
      this.num,
      this.id,
      this.escaped,
      this.tail,
      this.octal,
    );
  }

  restore(s: LexState): void {
    this.pos = s.pos;
    this.tok = s.tok;
    this.start = s.start;
    this.prevEnd = s.prevEnd;
    this.nl = s.nl;
    this.str = s.str;
    this.raw = s.raw;
    this.num = s.num;
    this.id = s.id;
    this.escaped = s.escaped;
    this.tail = s.tail;
    this.octal = s.octal;
  }

  fail(message: string, pos: i32): never {
    "use cold";
    throw this.attempts > 0 ? REFUSED : new SyntaxErr(message, pos, this.start >= this.len, this.start, this.pos);
  }

  /** 0 past the end, 255 for all that is above. */
  byte(i: int): u8 {
    return this.flat.bytes[i];
  }

  /** -1 past the end. */
  private codePointAt(i: int): int {
    return i < this.len ? this.units.codePointAt(i) : -1;
  }

  private isLineEnd(i: int): boolean {
    const c = this.byte(i);
    return c === 10 || c === 13 || (c === 255 && (this.units.at(i) | 1) === 0x2029);
  }

  private endOfLine(from: i32): i32 {
    let p = from;
    while (p < this.len && !this.isLineEnd(p)) p = findStopByte(this.flat.bytes, p + 1, 255, 255, 14);
    return Math.min(p, this.len);
  }

  private endOfRemark(from: i32): i32 {
    const c = this.flat.bytes[from + 2];
    if (c === 35 || c === 64) this.text.directives.push(from);
    return this.endOfLine(from);
  }

  private endOfComment(from: i32): i32 {
    const end = this.flat.text.indexOf("*/", from + 2);
    if (end < 0) this.fail("Multiline comment was not closed properly", from);
    for (let p = from; p < end && !this.nl; p++) this.nl = this.isLineEnd(p);
    return end + 2;
  }

  private afterTrivia(from: i32): i32 {
    const bytes = this.flat.bytes;
    let p = from;
    for (;;) {
      const c = bytes[p];
      if (c === 32 || c === 9 || c === 11 || c === 12) {
        p++;
      } else if (c === 10 || c === 13) {
        this.nl = true;
        p++;
      } else if (c === 47) {
        const d = bytes[p + 1];
        if (d === 47) p = this.endOfRemark(p);
        else if (d === 42) p = this.endOfComment(p);
        else return p;
      } else if (c > 127) {
        if (this.isLineEnd(p)) this.nl = true;
        else if (!isWideSpace(this.units.at(p))) return p;
        p++;
      } else if ((c === 60 || (c === 45 && this.nl)) && this.hasHtmlComments && this.flat.text.startsWith(c === 60 ? "<!--" : "-->", p)) {
        p = this.endOfLine(p);
      } else {
        return p;
      }
    }
  }

  /** The first byte of the next token. 47 if that takes more to find out. */
  nextByte(): u8 {
    const bytes = this.flat.bytes;
    let p = this.pos;
    while (bytes[p] === 32) p++;
    const c = bytes[p];
    return c < 32 || c > 126 ? 47 : c;
  }

  private punct(t: T, n: int): void {
    this.tok = t;
    this.pos += n;
  }

  /** `op`, or `opEq` when `=` follows. */
  private withEq(op: T, opEq: T, n: int): void {
    if (this.byte(this.pos + n) === 61) this.punct(opEq, n + 1);
    else this.punct(op, n);
  }

  next(): void {
    const bytes = this.flat.bytes;
    let p = this.pos;
    this.prevEnd = p;
    this.nl = p === 0;
    let c = bytes[p];
    if (c === 32) c = bytes[++p];
    let kind = classes[c];
    if (kind === C.Trivia || kind === C.Wide) {
      p = this.afterTrivia(p);
      c = bytes[p];
      kind = classes[c];
    }
    this.start = this.pos = p;
    this.escaped = this.octal = false;
    if (kind === C.Letter) return this.name();
    if (kind === C.Digit) return this.number();
    const d = bytes[p + 1];
    switch (c) {
      case 123:
        return this.punct(T.LBrace, 1);
      case 125:
        return this.punct(T.RBrace, 1);
      case 40:
        return this.punct(T.LParen, 1);
      case 41:
        return this.punct(T.RParen, 1);
      case 91:
        return this.punct(T.LBracket, 1);
      case 93:
        return this.punct(T.RBracket, 1);
      case 59:
        return this.punct(T.Semi, 1);
      case 44:
        return this.punct(T.Comma, 1);
      case 58:
        return this.punct(T.Colon, 1);
      case 64:
        return this.punct(T.At, 1);
      case 126:
        return this.punct(T.Tilde, 1);
      case 46:
        if (classes[d] === C.Digit) return this.number();
        return d === 46 && bytes[p + 2] === 46 ? this.punct(T.Ellipsis, 3) : this.punct(T.Dot, 1);
      case 63:
        if (d === 63) return this.withEq(T.Nullish, T.NullishEq, 2);
        return d === 46 && classes[bytes[p + 2]] !== C.Digit ? this.punct(T.QuestionDot, 2) : this.punct(T.Question, 1);
      case 43:
        return d === 43 ? this.punct(T.Inc, 2) : this.withEq(T.Plus, T.PlusEq, 1);
      case 45:
        return d === 45 ? this.punct(T.Dec, 2) : this.withEq(T.Minus, T.MinusEq, 1);
      case 42:
        return d === 42 ? this.withEq(T.StarStar, T.StarStarEq, 2) : this.withEq(T.Star, T.StarEq, 1);
      case 47:
        return this.withEq(T.Slash, T.SlashEq, 1);
      case 37:
        return this.withEq(T.Percent, T.PercentEq, 1);
      case 94:
        return this.withEq(T.Caret, T.CaretEq, 1);
      case 38:
        return d === 38 ? this.withEq(T.AndAnd, T.AndAndEq, 2) : this.withEq(T.Amp, T.AmpEq, 1);
      case 124:
        return d === 124 ? this.withEq(T.OrOr, T.OrOrEq, 2) : this.withEq(T.Bar, T.BarEq, 1);
      case 60:
        return d === 60 ? this.withEq(T.Shl, T.ShlEq, 2) : this.withEq(T.Lt, T.Le, 1);
      case 62:
        if (d !== 62) return this.withEq(T.Gt, T.Ge, 1);
        return bytes[p + 2] === 62 ? this.withEq(T.UShr, T.UShrEq, 3) : this.withEq(T.Shr, T.ShrEq, 2);
      case 61:
        if (d === 62) return this.punct(T.Arrow, 2);
        return d === 61 ? this.withEq(T.EqEq, T.EqEqEq, 2) : this.punct(T.Assign, 1);
      case 33:
        return d === 61 ? this.withEq(T.NotEq, T.NotEqEq, 2) : this.punct(T.Bang, 1);
      case 34:
      case 39:
        return this.string(c);
      case 96:
        this.pos++;
        return this.template();
      case 35:
        if (d !== 92 && !isIdStart(this.codePointAt(p + 1))) this.fail("Invalid character: '#'", p);
        this.name();
        this.tok = T.Private;
        return;
    }
    if (p >= this.len) this.tok = T.EOF;
    else if (c === 92 || isIdStart(this.codePointAt(p))) this.slowName();
    else this.refuseCharacter(p);
  }

  refuseCharacter(at: i32): never {
    "use cold";
    const c = this.codePointAt(at);
    const isShown = c > 32 && c < 127;
    this.fail("Invalid character: '" + (c === 0 ? "\\0" : isShown ? this.units.slice(at, at + 1) : "\\u" + c.toString(16).padStart(4, "0")) + "'", at);
  }

  private refuseName(what: string, at: i32, end: i32): never {
    "use cold";
    this.fail(what + " in identifier: '" + this.units.slice(this.start, end) + "'", at);
  }

  /** The backslash is at `at`. */
  refuseEscape(at: i32): never {
    "use cold";
    const c = this.byte(at + 1);
    if (at + 1 >= this.len) this.fail("Unexpected EOF", this.start);
    if (c === 120) this.fail("\\x can only be followed by a hex character sequence", at);
    this.fail(c === 117 ? "\\u can only be followed by a Unicode character sequence" : OCTAL_ESCAPE, at);
  }

  /** Cuts the token after its first character, which is `t`. */
  split(t: T): void {
    this.pos = this.start + 1;
    this.tok = t;
  }

  private named(id: u32): void {
    this.id = id;
    this.str = this.text.names.texts[id];
    this.tok = id < W.Implements ? ((T.Break + id) as T) : T.Name;
  }

  private name(): void {
    const bytes = this.flat.bytes;
    const from = this.pos;
    let hash: i32 = bytes[from];
    let p = from + 1;
    let c = bytes[p];
    for (; classes[c] >= C.Digit; c = bytes[++p]) hash = mixed(hash, c);
    if (c === 92 || c > 127) return this.slowName();
    this.pos = p;
    this.named(this.text.names.at(this.text, from, p, hash));
  }

  /** The next token, of which it does not matter what it is called. */
  nextAfterDot(): void {
    const bytes = this.flat.bytes;
    let p = this.pos;
    if (!this.skims || classes[bytes[p]] !== C.Letter) return this.next();
    let c = bytes[++p];
    while (classes[c] >= C.Digit) c = bytes[++p];
    if (c === 92 || c > 127) return this.next();
    this.prevEnd = this.start = this.pos;
    this.pos = p;
    this.nl = this.escaped = this.octal = false;
    this.tok = T.Name;
  }

  private slowName(): void {
    let s = this.byte(this.pos) === 35 ? "#" : "";
    const least = s.length;
    this.pos += least;
    for (;;) {
      let c = this.codePointAt(this.pos);
      if (c === 92) {
        const at = this.pos;
        if (this.byte(at + 1) !== 117) this.refuseName(at + 1 < this.len ? "Invalid escape" : "Incomplete unicode escape", at, at + 1);
        this.pos += 2;
        c = this.unicodeEscape();
        if (c < 0 || !(s.length === least ? isIdStart(c) : isIdContinue(c))) this.refuseName("Invalid unicode escape", at, this.pos);
        this.escaped = true;
      } else if (c >= 0 && isIdContinue(c)) {
        this.pos += c > 0xffff ? 2 : 1;
      } else {
        break;
      }
      s += String.fromCodePoint(c);
    }
    this.named(this.text.names.of(s));
  }

  /** After `\u`. -1 if malformed. */
  private unicodeEscape(): int {
    let v = 0;
    const isBraced = this.byte(this.pos) === 123;
    const from = isBraced ? ++this.pos : this.pos;
    while (isBraced || this.pos < from + 4) {
      const h = hexValue(this.byte(this.pos));
      if (h < 0) break;
      v = v * 16 + h;
      this.pos++;
      if (v > 0x10ffff) return -1;
    }
    if (!isBraced) return this.pos === from + 4 ? v : -1;
    if (this.pos === from || this.byte(this.pos) !== 125) return -1;
    this.pos++;
    return v;
  }

  /** Goes over digits of `radix`. True if there are separators among them. */
  private digits(radix: int): boolean {
    const from = this.pos;
    let separators = false;
    let last = 95;
    for (; ; this.pos++) {
      const c = this.byte(this.pos);
      if (c === 95) {
        if (last === 95) this.fail(AFTER_NUMBER, this.pos);
        separators = true;
      } else if (hexValue(c) < 0 || hexValue(c) >= radix) {
        break;
      }
      last = c;
    }
    if (this.pos > from && last === 95) this.fail(AFTER_NUMBER, this.pos);
    return separators;
  }

  private number(): void {
    const bytes = this.flat.bytes;
    let p = this.pos;
    let value = 0;
    let c = bytes[p];
    for (; classes[c] === C.Digit && p < this.start + 9; c = bytes[++p]) value = value * 10 + c - 48;
    this.tok = T.Num;
    if (classes[c] > C.Trivia || c === 46 || c === 92 || (bytes[this.start] === 48 && p > this.start + 1)) return this.slowNumber();
    this.pos = p;
    this.num = value;
  }

  private literal(): string {
    return this.units.slice(this.start, this.pos).replaceAll("_", "");
  }

  private slowNumber(): void {
    const first = this.byte(this.pos);
    const second = this.byte(this.pos + 1);
    const radix = first !== 48 ? 10 : (second | 32) === 120 ? 16 : (second | 32) === 111 ? 8 : (second | 32) === 98 ? 2 : 10;
    this.octal = first === 48 && classes[second] === C.Digit;
    if (first === 48 && second === 95) this.fail("Numeric literals may not begin with 0_", this.pos);
    if (radix !== 10) this.pos += 2;
    let separators = first !== 46 && this.digits(radix);
    if (radix !== 10 && this.pos === this.start + 2) {
      const kind = radix === 16 ? "hexadecimal" : radix === 8 ? "octal" : "binary";
      this.fail("No " + kind + " digits after '0" + String.fromCharCode(second | 32) + "'", this.start);
    }
    if (this.octal && separators) this.fail(AFTER_NUMBER, this.start);
    if (this.octal && !this.literal().includes("8") && !this.literal().includes("9")) {
      this.num = Number("0o" + this.literal());
    } else if (this.byte(this.pos) === 110 && !this.octal && first !== 46) {
      this.tok = T.BigInt;
      this.str = this.literal();
      this.pos++;
    } else if (radix !== 10) {
      this.num = Number(this.literal());
    } else {
      if (this.byte(this.pos) === 46) {
        this.pos++;
        separators = this.digits(10) || separators;
      }
      if ((this.byte(this.pos) | 32) === 101) {
        const sign = this.byte(++this.pos);
        const from = sign === 43 || sign === 45 ? ++this.pos : this.pos;
        if (classes[this.byte(from)] !== C.Digit) this.fail("Non-number found after exponent indicator", this.start);
        separators = this.digits(10) || separators;
      }
      if (!this.skims) this.num = separators ? Number(this.literal()) : decimalAt(this.flat.text, this.start, this.pos);
    }
    const c = this.byte(this.pos);
    if (classes[c] >= C.Digit || c === 92 || (c > 127 && isIdStart(this.codePointAt(this.pos)))) this.fail(AFTER_NUMBER, this.start);
  }

  /** After the backslash. Null if malformed. */
  private escape(inTemplate: boolean): string | null {
    if (this.pos >= this.len) return null;
    const c = this.units.at(this.pos++);
    const simple = c > 97 && c < 119 ? "btnvfr".indexOf(String.fromCharCode(c)) : -1;
    if (simple >= 0) return String.fromCharCode(8 + simple);
    if (c === 13 && this.byte(this.pos) === 10) this.pos++;
    if (c === 10 || c === 13 || (c | 1) === 0x2029) return "";
    if (c === 120) {
      const h = hexValue(this.byte(this.pos));
      const l = hexValue(this.byte(this.pos + 1));
      if (h < 0 || l < 0) return null;
      this.pos += 2;
      return String.fromCharCode(h * 16 + l);
    }
    if (c === 117) {
      const v = this.unicodeEscape();
      return v < 0 ? null : String.fromCodePoint(v);
    }
    if (c < 48 || c > 57) return String.fromCharCode(c);
    if (c === 48 && classes[this.byte(this.pos)] !== C.Digit) return "\0";
    if (inTemplate) return null;
    this.octal = true;
    if (c >= 56) return String.fromCharCode(c);
    let v = c - 48;
    for (let more = c <= 51 ? 2 : 1; more > 0 && (this.byte(this.pos) & 0xf8) === 48; more--) v = v * 8 + this.byte(this.pos++) - 48;
    if ((this.byte(this.pos) | 1) === 57 && (this.pos < 4 || this.byte(this.pos - 4) !== 92)) this.text.hasBrokenOctal = true;
    return String.fromCharCode(v);
  }

  private string(quote: u8): void {
    const bytes = this.flat.bytes;
    let from = this.pos + 1;
    let p = from;
    let s = "";
    for (let c = bytes[p]; c !== quote; c = bytes[p]) {
      if (c === 92) {
        this.pos = p + 1;
        const e = this.escape(false);
        if (e === null) this.refuseEscape(p);
        if (!this.skims || s.length < 12) s += this.units.slice(from, p) + e;
        from = p = this.pos;
        this.escaped = true;
      } else if (c <= 13 && (c === 10 || c === 13 || p >= this.len)) {
        this.fail("Unexpected EOF", this.start);
      } else {
        p = findStopByte(bytes, p + 1, quote, 92, 14);
      }
    }
    const matters =
      !this.skims ||
      (p - from <= 11 && (this.escaped || bytes[from] === 95 || bytes[from] === 99 || bytes[from] === 112 || bytes[from] === 117));
    this.str = matters ? s + this.units.slice(from, p) : "?";
    this.pos = p + 1;
    this.tok = T.Str;
  }

  /** Where the first one in the template is, if it is `escaped` */
  wrongEscape: i32 = 0;

  /** From after the backtick or the `}`. */
  private template(): void {
    const bytes = this.flat.bytes;
    const rawFrom = this.pos;
    let from = rawFrom;
    let p = from;
    let s = "";
    let sawReturn = false;
    this.escaped = false;
    for (let c = bytes[p]; c !== 96 && (c !== 36 || bytes[p + 1] !== 123); c = bytes[p]) {
      if (c === 92) {
        this.pos = p + 1;
        sawReturn ||= bytes[p + 1] === 13;
        const e = this.escape(true);
        if (e === null && !this.escaped) this.wrongEscape = p;
        if (e === null) this.escaped = true;
        else if (!this.skims) s += this.units.slice(from, p) + e;
        from = p = this.pos;
      } else if (c === 13) {
        s += this.units.slice(from, p) + "\n";
        from = p += bytes[p + 1] === 10 ? 2 : 1;
        sawReturn = true;
      } else if (c === 0 && p >= this.len) {
        this.fail("Unexpected EOF", this.start);
      } else {
        p++;
      }
    }
    if (!this.skims) {
      this.str = s + this.units.slice(from, p);
      this.raw = from === rawFrom ? this.str : this.units.slice(rawFrom, p);
      if (sawReturn) this.raw = this.raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
    }
    this.tail = bytes[p] === 96;
    this.pos = p + (this.tail ? 1 : 2);
    this.tok = T.Template;
  }

  /** The current token is `}`. */
  continueTemplate(): void {
    this.pos = this.start + 1;
    this.template();
  }

  /** The current token is `/` or `/=`. */
  regex(): void {
    let p = this.start + 1;
    let inClass = false;
    for (let c = this.byte(p); c !== 47 || inClass; c = this.byte(++p)) {
      if (c === 92) p++;
      else if (c === 91 || c === 93) inClass = c === 91;
      if (p >= this.len || this.isLineEnd(p))
        this.fail("Unterminated regular expression literal '" + this.units.slice(this.start, p) + "'", this.start);
    }
    this.str = this.units.slice(this.start + 1, p);
    const from = ++p;
    while (p < this.len && isIdContinue(this.codePointAt(p))) p++;
    if (this.byte(p) === 92) this.fail("Invalid regular expression: invalid flags", p);
    this.raw = this.units.slice(from, p);
    this.pos = p;
    this.tok = T.Regex;
  }

  // ── JSX ──

  /** The next token inside a tag, where names have hyphens and strings have no escapes. */
  nextInTag(): void {
    this.prevEnd = this.pos;
    const p = this.afterTrivia(this.pos);
    const c = this.byte(p);
    if (c === 34 || c === 39) {
      const end = this.flat.text.indexOf(c === 34 ? '"' : "'", p + 1);
      if (end < 0) this.fail("Unterminated string", p);
      this.start = p;
      this.str = this.units.slice(p + 1, end);
      this.pos = end + 1;
      this.tok = T.Str;
      return;
    }
    this.next();
    if (c === 62 || c === 47 || c === 61 || c === 60) return this.split(c === 62 ? T.Gt : c === 47 ? T.Slash : c === 61 ? T.Assign : T.Lt);
    if ((this.tok !== T.Name && this.tok < T.Break) || this.byte(this.pos) !== 45) return;
    while (this.byte(this.pos) === 45 || isIdContinue(this.codePointAt(this.pos))) this.pos++;
    this.named(this.text.names.of(this.units.slice(this.start, this.pos)));
  }

  /** The next token between tags. */
  nextChild(): void {
    this.prevEnd = this.start = this.pos;
    let p = this.pos;
    while (p < this.len && this.byte(p) !== 123 && this.byte(p) !== 60) p++;
    if (p >= this.len) this.fail("Unterminated JSX element", this.start);
    if (p === this.start) return this.split(this.byte(p) === 60 ? T.Lt : T.LBrace);
    this.str = this.units.slice(this.start, p);
    this.pos = p;
    this.tok = T.JsxText;
  }
}

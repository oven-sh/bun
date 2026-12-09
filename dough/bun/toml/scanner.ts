import { ch, i64, mulHigh, u64, wrapI64, wrapU64 } from "dough";
import { DateTimeKind } from "../ast/expr.ts";
import { Log } from "../ast/log.ts";
import {
  Vec8,
  display,
  encodeUtf8,
  hexDigitValue,
  indexOfText,
  invalidUtf8At,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiGraphic,
  isAsciiHexDigit,
  isAsciiLetter,
  isScalar,
  startsWithText,
} from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref, wrappingSub } from "../rust/core.ts";
import { parseDouble } from "../rust/numbers.ts";
import {
  ArrayItemKind,
  BARE_CR,
  HeaderSep,
  InlineKeyKind,
  KeySeg,
  KeyvalSep,
  LineStartKind,
  ListSep,
  MAX_SAFE_INTEGER,
  PErr,
  UNDERSCORE_IN_NUMBER,
  ValueDataKind,
  ValueToken,
  isBareKeyChar,
  locOf,
} from "./tokens.ts";
import type { ArrayItem, InlineKey, LineStart, ValueData } from "./tokens.ts";
import { ThrownPErr } from "./tokens.ts";

/**
 * Owns the byte cursor. The only component that reads source bytes; every
 * public method scans one token (or one fixed construct) for one grammar
 * position and skips exactly the leading trivia that position allows.
 */
export class Scanner implements Value {
  constructor(
    readonly src: Bytes,
    public pos: usize,
    readonly log: Log,
    readonly redact: boolean,
    /** The caller goes by the text of a number, so its value need not fit anything. */
    readonly keepsText: boolean,
  ) {}

  err(pos: usize, msg: string): PErr {
    return this.errFmt(pos, msg);
  }

  errFmt(pos: usize, args: string): PErr {
    this.log.addError(locOf(pos), args);
    return PErr.Syntax;
  }

  /** `{before} '{key}'{after}`; the key text is omitted when redacting. */
  errKeyed(pos: usize, before: string, key: Uint8Array, after: string): PErr {
    if (this.redact) return this.errFmt(pos, `${before}${after}`);
    return this.errFmt(pos, `${before} '${display(key)}'${after}`);
  }

  errChar(pos: usize, what: string): PErr {
    if (pos >= this.src.length) return this.errFmt(pos, `${what} end of file`);
    if (pos < this.src.length && this.redact) return this.errFmt(pos, `${what} (redacted)`);
    if (pos < this.src.length && isAsciiGraphic(this.src[pos])) {
      const c = this.src[pos];
      return this.errFmt(pos, `${what} '${String.fromCodePoint(c)}'`);
    }
    const c2 = this.src[pos];
    return this.errFmt(pos, `${what} (0x${c2.toString(16).toUpperCase().padStart(2, "0")})`);
  }

  /**
   * A bare word in value position is almost always an unquoted string,
   * which the old parser silently accepted; name the fix directly.
   */
  errUnquotedString(pos: usize): PErr {
    let end: usize = pos;
    while (end < this.src.length && isBareKeyChar(this.peekAt(end)) && end - pos < 64) end++;
    if (this.redact || end === pos) return this.err(pos, "Strings must be quoted");
    return this.errFmt(pos, `Strings must be quoted: "${display(this.src.subarray(pos, end))}"`);
  }

  peek(): u8 {
    return this.peekAt(this.pos);
  }

  peekAt(pos: usize): u8 {
    if (pos < this.src.length) return this.src[pos];
    return 0;
  }

  atEof(): boolean {
    return this.pos >= this.src.length;
  }

  /** Skips spaces and tabs (`ws` in the ABNF). */
  skipWs(): void {
    for (;;) {
      const c = this.peek();
      if (c !== ch(" ") && c !== ch("\t")) break;
      this.pos++;
    }
  }

  /** Consumes a newline (LF or CRLF). Returns an error for a bare CR. */
  expectNewline(): void {
    const c = this.peek();
    if (c === ch("\n")) {
      this.pos++;
      return;
    }
    if (c === ch("\r")) {
      if (this.peekAt(this.pos + 1) === ch("\n")) {
        this.pos += 2;
        return;
      }
      throw new ThrownPErr(this.err(this.pos, BARE_CR));
    }
    throw new ThrownPErr(this.errChar(this.pos, "Expected a newline but found"));
  }

  /**
   * Scans a `# comment` up to (not including) the line terminator,
   * rejecting control characters.
   */
  skipComment(): void {
    this.pos++;
    for (;;) {
      const c = this.peek();
      if (c === 0 && this.atEof()) return;
      if (c === ch("\n")) return;
      if (c === ch("\r")) {
        if (this.peekAt(this.pos + 1) === ch("\n")) return;
        throw new ThrownPErr(this.err(this.pos, BARE_CR));
      }
      if (c === ch("\t")) {
        this.pos++;
      } else {
        if (c < 0x20 || c === 0x7f) throw new ThrownPErr(this.errChar(this.pos, "Control character is not allowed in a comment:"));
        this.pos++;
      }
    }
  }

  /** Skips whitespace, comments, and newlines (`ws-comment-newline`). */
  skipWsCommentNewline(): void {
    for (;;) {
      const c = this.peek();
      switch (c) {
        case ch(" "):
        case ch("\t"):
          this.pos++;
          break;
        case ch("\n"):
        case ch("\r"):
          this.expectNewline();
          break;
        case ch("#"):
          this.skipComment();
          break;
        default:
          return;
      }
    }
  }

  /**
   * Whole-document validation and BOM handling, before any scanning.
   * Returns the position of the first content byte.
   */
  initDocument(): usize {
    // A TOML document must be valid UTF-8 as a whole.
    const validation = invalidUtf8At(this.src);
    if (validation >= 0) throw new ThrownPErr(this.err(validation, "Invalid UTF-8 byte sequence"));
    // Skip a leading byte-order mark.
    if (startsWithText(this.src, "\xef\xbb\xbf")) this.pos = 3;
    return this.pos;
  }

  scanLineStart(): LineStart {
    this.skipWsCommentNewline();
    if (this.atEof()) return { kind: LineStartKind.Eof };
    if (this.peek() === ch("[")) {
      const pos = this.pos;
      this.pos++;
      // `array-table-open = %x5B.5B`: the second bracket is adjacent.
      const aot = this.peek() === ch("[");
      if (aot) this.pos++;
      return { kind: LineStartKind.TableOpen, aot, pos };
    }
    return { kind: LineStartKind.Key, value: this.scanKeySegment() };
  }

  /** One key segment (bare, basic-quoted, or literal-quoted). */
  scanKeySegment(): KeySeg {
    const pos = this.pos;
    const c = this.peek();
    if (c === ch('"')) {
      const [text] = this.scanBasicString(false);
      return new KeySeg(text, pos);
    }
    if (c === ch("'")) {
      const [text] = this.scanLiteralString(false);
      return new KeySeg(text, pos);
    }
    if (isBareKeyChar(c)) {
      const start = this.pos;
      while (isBareKeyChar(this.peek())) this.pos++;
      return new KeySeg(this.src.subarray(start, this.pos), pos);
    }
    throw new ThrownPErr(this.errChar(pos, "Expected a key but found"));
  }

  /**
   * The segment after a dot or a table-open bracket (`dot-sep = ws "." ws`
   * and `std-table-open = "[" ws`: spaces/tabs only, then a key).
   */
  scanKeyAfterSep(): KeySeg {
    this.skipWs();
    return this.scanKeySegment();
  }

  /** After a key segment in a `key = value` path: `ws` then `.` or `=`. */
  scanKeyvalSep(): KeyvalSep {
    this.skipWs();
    const c = this.peek();
    if (c === ch(".")) {
      this.pos++;
      return KeyvalSep.Dot;
    }
    if (c === ch("=")) {
      this.pos++;
      return KeyvalSep.Equals;
    }
    throw new ThrownPErr(this.errChar(this.pos, "Expected '=' after a key but found"));
  }

  /**
   * After a key segment in a header: `ws` then `.` or the closing
   * bracket(s). `]]` must be adjacent (`array-table-close = %x5D.5D`).
   */
  scanHeaderSep(aot: boolean): HeaderSep {
    this.skipWs();
    const c = this.peek();
    if (c === ch(".")) {
      this.pos++;
      return HeaderSep.Dot;
    }
    if (c === ch("]")) {
      this.pos++;
      if (aot) {
        if (this.peek() !== ch("]"))
          throw new ThrownPErr(this.errChar(this.pos, "Expected ']]' to close an array-of-tables header but found"));
        this.pos++;
      }
      return HeaderSep.Close;
    }
    throw new ThrownPErr(
      aot
        ? this.errChar(this.pos, "Expected ']]' to close an array-of-tables header but found")
        : this.errChar(this.pos, "Expected ']' to close a table header but found"),
    );
  }

  /**
   * What begins an inline-table entry: `ws-comment-newline` then a key or
   * the closing brace (TOML 1.1 allows multi-line inline tables).
   */
  scanInlineKey(): InlineKey {
    this.skipWsCommentNewline();
    if (this.peek() === ch("}")) {
      this.pos++;
      return { kind: InlineKeyKind.Close };
    }
    if (this.atEof()) return { kind: InlineKeyKind.Eof, pos: this.pos };
    return { kind: InlineKeyKind.Key, value: this.scanKeySegment() };
  }

  /**
   * The value after `=`: `keyval-sep = ws %x3D ws` — spaces/tabs only,
   * never a newline or comment, then exactly one value.
   */
  scanValueRequired(): ValueToken {
    this.skipWs();
    const c = this.peek();
    if (c === ch("\n") || c === ch("\r"))
      throw new ThrownPErr(this.err(this.pos, "Missing value after '='; values must be on the same line"));
    if (c === 0 && this.atEof()) throw new ThrownPErr(this.err(this.pos, "Missing value after '='"));
    return this.scanValueToken();
  }

  /**
   * An array element position: `ws-comment-newline` then a value, the
   * closing bracket (empty array or trailing comma), or EOF.
   */
  scanArrayItem(): ArrayItem {
    this.skipWsCommentNewline();
    if (this.peek() === ch("]")) {
      this.pos++;
      return { kind: ArrayItemKind.Close };
    }
    if (this.atEof()) return { kind: ArrayItemKind.Eof, pos: this.pos };
    return { kind: ArrayItemKind.Value, value: this.scanValueToken() };
  }

  /** After a list element: `ws-comment-newline` then `,` or the closer. */
  scanListSep(close: u8, what: string): ListSep {
    this.skipWsCommentNewline();
    const c = this.peek();
    if (c === ch(",")) {
      this.pos++;
      return ListSep.Comma;
    }
    if (c === close) {
      this.pos++;
      return ListSep.Close;
    }
    throw new ThrownPErr(this.errChar(this.pos, what));
  }

  /**
   * After an expression: optional whitespace, optional comment, then a
   * newline or EOF.
   */
  scanLineEnd(after: string): void {
    this.skipWs();
    if (this.peek() === ch("#")) this.skipComment();
    if (this.atEof()) return;
    const c = this.peek();
    if (c === ch("\n") || c === ch("\r")) {
      this.expectNewline();
      return;
    }
    throw new ThrownPErr(this.errFmt(this.pos, `Expected a newline or end of file after ${after}`));
  }

  /**
   * One value token at the cursor (leading trivia already handled by the
   * mode wrappers). Scalars are fully decoded here.
   */
  scanValueToken(): ValueToken {
    const pos = this.pos;
    let data: ValueData;
    const c = this.peek();
    switch (c) {
      case ch('"'): {
        const [text, isAscii] = startsWithText(this.src, '"""', this.pos) ? this.scanBasicString(true) : this.scanBasicString(false);
        data = { kind: ValueDataKind.String, text, isAscii };
        break;
      }
      case ch("'"): {
        const [text, isAscii] = startsWithText(this.src, "'''", this.pos) ? this.scanLiteralString(true) : this.scanLiteralString(false);
        data = { kind: ValueDataKind.String, text, isAscii };
        break;
      }
      case ch("t"):
        this.expectKeyword("true");
        data = { kind: ValueDataKind.Boolean, value: true };
        break;
      case ch("f"):
        this.expectKeyword("false");
        data = { kind: ValueDataKind.Boolean, value: false };
        break;
      case ch("["):
        this.pos++;
        data = { kind: ValueDataKind.ArrayOpen };
        break;
      case ch("{"):
        this.pos++;
        data = { kind: ValueDataKind.InlineOpen };
        break;
      default:
        if (c === ch("i") || c === ch("n") || c === ch("+") || c === ch("-") || (c >= ch("0") && c <= ch("9"))) {
          data = this.scanNumberOrDatetime();
        } else {
          if (isAsciiLetter(c)) throw new ThrownPErr(this.errUnquotedString(pos));
          throw new ThrownPErr(this.errChar(pos, "Expected a value but found"));
        }
    }
    return new ValueToken(pos, data);
  }

  expectKeyword(word: string): void {
    const pos = this.pos;
    if (startsWithText(this.src, word, this.pos)) {
      const after = this.peekAt(this.pos + word.length);
      // A keyword must be followed by a value terminator, not more
      // bare characters: `truex` and `tru` are both errors.
      if (!isBareKeyChar(after)) {
        this.pos += word.length;
        return;
      }
    }
    throw new ThrownPErr(this.errUnquotedString(pos));
  }

  scanNumberOrDatetime(): ValueData {
    // Date/times start with an unsigned digit run: `DDDD-` or `DD:`.
    if (isAsciiDigit(this.peek())) {
      const d1 = this.digitRunLen(this.pos);
      if (d1 === 4 && this.peekAt(this.pos + 4) === ch("-")) {
        const [text, kind] = this.scanDatetimeFromDate();
        this.expectValueTerminator();
        return { kind: ValueDataKind.DateTime, text, sort: kind };
      }
      if (d1 === 2 && this.peekAt(this.pos + 2) === ch(":")) {
        const start = this.pos;
        this.scanTimeDigits();
        this.expectValueTerminator();
        return { kind: ValueDataKind.DateTime, text: this.src.subarray(start, this.pos), sort: DateTimeKind.LocalTime };
      }
    }
    return this.scanNumber();
  }

  digitRunLen(start: usize): usize {
    let i: usize = start;
    while (isAsciiDigit(this.peekAt(i))) i++;
    return i - start;
  }

  /** Exactly `n` ASCII digits starting at `pos`; returns their value. */
  readDigits(n: usize, what: string): u32 {
    let value: u32 = 0;
    for (let i = 0; i < n; i++) {
      const c = this.peek();
      if (!isAsciiDigit(c)) throw new ThrownPErr(this.err(this.pos, what));
      value = value * 10 + (c - ch("0"));
      this.pos++;
    }
    return value;
  }

  /**
   * `YYYY-MM-DD` and everything that may follow it (time, offset).
   * Returns the full source text of the literal and which kind it is.
   */
  scanDatetimeFromDate(): [Bytes, DateTimeKind] {
    const start = this.pos;
    const year = this.readDigits(4, "Invalid date: expected a 4-digit year");
    if (this.peek() !== ch("-")) throw new ThrownPErr(this.err(this.pos, "Invalid date: expected '-' after the year"));
    this.pos++;
    const month = this.readDigits(2, "Invalid date: expected a 2-digit month");
    if (this.peek() !== ch("-")) throw new ThrownPErr(this.err(this.pos, "Invalid date: expected '-' after the month"));
    this.pos++;
    const dayPos = this.pos;
    const day = this.readDigits(2, "Invalid date: expected a 2-digit day");
    if (month < 1 || month > 12) throw new ThrownPErr(this.err(start, "Invalid date: month must be between 01 and 12"));
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const maxDay =
      month === 1 || month === 3 || month === 5 || month === 7 || month === 8 || month === 10 || month === 12
        ? 31
        : month === 4 || month === 6 || month === 9 || month === 11
          ? 30
          : leap
            ? 29
            : 28;
    if (day < 1 || day > maxDay) throw new ThrownPErr(this.err(dayPos, "Invalid date: day is out of range for the month"));
    // Optional time part: 'T'/'t', or a space when a time clearly follows.
    let hasTime: boolean;
    const c = this.peek();
    if (c === ch("T") || c === ch("t")) {
      this.pos++;
      hasTime = true;
    } else if (
      c === ch(" ") &&
      isAsciiDigit(this.peekAt(this.pos + 1)) &&
      isAsciiDigit(this.peekAt(this.pos + 2)) &&
      this.peekAt(this.pos + 3) === ch(":")
    ) {
      this.pos++;
      hasTime = true;
    } else {
      hasTime = false;
    }
    if (!hasTime) return [this.src.subarray(start, this.pos), DateTimeKind.LocalDate];
    this.scanTimeDigits();
    // Optional offset.
    let hasOffset: boolean;
    const c2 = this.peek();
    if (c2 === ch("Z") || c2 === ch("z")) {
      this.pos++;
      hasOffset = true;
    } else if (c2 === ch("+") || c2 === ch("-")) {
      this.pos++;
      const hour = this.readDigits(2, "Invalid date-time offset: expected 2-digit hours");
      if (this.peek() !== ch(":"))
        throw new ThrownPErr(this.err(this.pos, "Invalid date-time offset: expected ':' between hours and minutes"));
      this.pos++;
      const minute = this.readDigits(2, "Invalid date-time offset: expected 2-digit minutes");
      if (hour > 23) throw new ThrownPErr(this.err(start, "Invalid date-time offset: hours must be between 00 and 23"));
      if (minute > 59) throw new ThrownPErr(this.err(start, "Invalid date-time offset: minutes must be between 00 and 59"));
      hasOffset = true;
    } else {
      hasOffset = false;
    }
    const kind = hasOffset ? DateTimeKind.OffsetDateTime : DateTimeKind.LocalDateTime;
    return [this.src.subarray(start, this.pos), kind];
  }

  /** `HH:MM[:SS[.frac]]` — seconds are optional in TOML 1.1. */
  scanTimeDigits(): void {
    const start = this.pos;
    const hour = this.readDigits(2, "Invalid time: expected 2-digit hours");
    if (this.peek() !== ch(":")) throw new ThrownPErr(this.err(this.pos, "Invalid time: expected ':' after hours"));
    this.pos++;
    const minute = this.readDigits(2, "Invalid time: expected 2-digit minutes");
    if (hour > 23) throw new ThrownPErr(this.err(start, "Invalid time: hours must be between 00 and 23"));
    if (minute > 59) throw new ThrownPErr(this.err(start, "Invalid time: minutes must be between 00 and 59"));
    // Seconds are optional in TOML 1.1.
    if (this.peek() === ch(":")) {
      this.pos++;
      const secPos = this.pos;
      const second = this.readDigits(2, "Invalid time: expected 2-digit seconds");
      // 60 covers leap seconds, per RFC 3339.
      if (second > 60) throw new ThrownPErr(this.err(secPos, "Invalid time: seconds must be between 00 and 60"));
      if (this.peek() === ch(".")) {
        this.pos++;
        if (!isAsciiDigit(this.peek()))
          throw new ThrownPErr(this.err(this.pos, "Invalid time: expected at least one digit of fractional seconds"));
        while (isAsciiDigit(this.peek())) this.pos++;
      }
    }
  }

  /** Validates an `_` between digits (per `is_digit`) and consumes it. */
  checkUnderscore(isDigit: (a: u8) => boolean): void {
    if (!isDigit(this.peekAt(wrappingSub(this.pos, 1))) || !isDigit(this.peekAt(this.pos + 1)))
      throw new ThrownPErr(this.err(this.pos, UNDERSCORE_IN_NUMBER));
    this.pos++;
  }

  /** Scans `digit (digit | _)*` with underscore placement validation. */
  scanDecimalDigits(): void {
    for (;;) {
      const c = this.peek();
      if (isAsciiDigit(c)) {
        this.pos++;
      } else if (c === ch("_")) {
        this.checkUnderscore((c2: u8): boolean => isAsciiDigit(c2));
      } else {
        return;
      }
    }
  }

  scanNumber(): ValueData {
    const start = this.pos;
    let negative: boolean;
    const c = this.peek();
    if (c === ch("-")) {
      this.pos++;
      negative = true;
    } else if (c === ch("+")) {
      this.pos++;
      negative = false;
    } else {
      negative = false;
    }
    // inf / nan, optionally signed. A longer bare word that merely starts
    // with them (`infinity`, `nanoseconds`) is an unquoted string.
    if (startsWithText(this.src, "inf", this.pos) && !isBareKeyChar(this.peekAt(this.pos + 3))) {
      this.pos += 3;
      this.expectValueTerminator();
      const value = negative ? -Infinity : Infinity;
      return { kind: ValueDataKind.Number, value };
    }
    if (startsWithText(this.src, "nan", this.pos) && !isBareKeyChar(this.peekAt(this.pos + 3))) {
      this.pos += 3;
      this.expectValueTerminator();
      // The sign of NaN is not observable in TOML.
      return { kind: ValueDataKind.Number, value: NaN };
    }
    // Radix-prefixed integers (unsigned only).
    if (this.peek() === ch("0")) {
      const at = this.peekAt(this.pos + 1);
      if (at === ch("x") || at === ch("o") || at === ch("b")) {
        if (negative || this.src[start] === ch("+"))
          throw new ThrownPErr(this.err(start, "A sign is not allowed on hexadecimal, octal, or binary integers"));
        return this.scanRadixInteger();
      }
    }
    if (!isAsciiDigit(this.peek())) {
      // An unsigned bare word (`linker = isolated`) is an unquoted
      // string; anything after a sign is a malformed number.
      if (start === this.pos && isAsciiLetter(this.peek())) throw new ThrownPErr(this.errUnquotedString(start));
      throw new ThrownPErr(this.errChar(this.pos, "Expected a number but found"));
    }
    // Integer part, accumulated as an unsigned magnitude so i64::MIN
    // (magnitude 2^63) is still distinguishable from a 64-bit overflow.
    const intStart = this.pos;
    let magnitude: u64 = 0n;
    let intOverflow: boolean = false;
    let digits: usize = 0;
    for (;;) {
      const c2 = this.peek();
      if (isAsciiDigit(c2)) {
        digits++;
        if (mulHigh(magnitude, 10n) === 0n && magnitude * 10n <= 0xffffffffffffffffn - u64(c2 - ch("0"))) {
          const v = magnitude * 10n;
          const v2 = v + u64(c2 - ch("0"));
          magnitude = v2;
        } else {
          intOverflow = true;
          magnitude = 0n;
        }
        this.pos++;
      } else if (c2 === ch("_")) {
        this.checkUnderscore((c3: u8): boolean => isAsciiDigit(c3));
      } else {
        break;
      }
    }
    if (digits > 1 && this.src[intStart] === ch("0")) throw new ThrownPErr(this.err(intStart, "Leading zeros are not allowed in numbers"));
    let isFloat: boolean = false;
    // Fractional part.
    if (this.peek() === ch(".")) {
      isFloat = true;
      this.pos++;
      if (!isAsciiDigit(this.peek())) throw new ThrownPErr(this.err(this.pos, "A decimal point must be followed by at least one digit"));
      this.scanDecimalDigits();
    }
    // Exponent part.
    const c2 = this.peek();
    if (c2 === ch("e") || c2 === ch("E")) {
      isFloat = true;
      this.pos++;
      const c3 = this.peek();
      if (c3 === ch("+") || c3 === ch("-")) this.pos++;
      if (!isAsciiDigit(this.peek())) throw new ThrownPErr(this.err(this.pos, "An exponent must contain at least one digit"));
      this.scanDecimalDigits();
    }
    this.expectValueTerminator();
    if (isFloat) {
      // Strip underscores and parse the whole literal as f64.
      const raw = this.src.subarray(start, this.pos);
      let value: number | null;
      if (indexOfText(raw, "_") >= 0) {
        const cleaned = new Vec8(raw.length);
        for (const c3 of raw) if (c3 !== ch("_")) cleaned.push(c3);
        value = parseDouble(cleaned.view());
      } else {
        value = parseDouble(raw);
      }
      let value2: number;
      if (value !== null) {
        value2 = value;
      } else {
        throw new ThrownPErr(this.err(start, "Invalid number"));
      }
      return { kind: ValueDataKind.Number, value: value2 };
    }
    const signedLimit: u64 = negative ? wrapU64(1n << 63n) : 0x7fffffffffffffffn;
    if (this.keepsText) return { kind: ValueDataKind.Number, value: 0 };
    if (intOverflow || magnitude > signedLimit) throw new ThrownPErr(this.err(start, "Integer is outside the 64-bit signed range"));
    if (magnitude > wrapU64(MAX_SAFE_INTEGER))
      throw new ThrownPErr(
        this.err(start, "Integer cannot be losslessly represented as a JavaScript number; it must be within +/-(2^53 - 1)"),
      );
    // magnitude <= 2^53 - 1, so the casts are exact.
    const signed: i64 = negative ? -wrapI64(magnitude) : wrapI64(magnitude);
    return { kind: ValueDataKind.Number, value: Number(signed) };
  }

  scanRadixInteger(): ValueData {
    const start = this.pos;
    const radixChar = this.peekAt(this.pos + 1);
    const radix: u64 = radixChar === ch("x") ? 16n : radixChar === ch("o") ? 8n : 2n;
    this.pos += 2;
    const isDigit = (c: u8): boolean => {
      if (radix === 16n) return isAsciiHexDigit(c);
      if (radix === 8n) return c >= ch("0") && c <= ch("7");
      return c === ch("0") || c === ch("1");
    };
    if (!isDigit(this.peek())) throw new ThrownPErr(this.err(this.pos, "Expected at least one digit after the radix prefix"));
    let value: u64 = 0n;
    let overflow: boolean = false;
    for (;;) {
      const c = this.peek();
      if (isDigit(c)) {
        const digit: u64 = u64(hexDigitValue(c)!);
        if (mulHigh(value, radix) === 0n && value * radix <= 0xffffffffffffffffn - digit) {
          const v = value * radix;
          const v2 = v + digit;
          value = v2;
        } else {
          overflow = true;
          value = 0n;
        }
        this.pos++;
      } else if (c === ch("_")) {
        this.checkUnderscore(isDigit);
      } else {
        if (isAsciiAlphanumeric(c)) throw new ThrownPErr(this.errChar(this.pos, "Invalid digit in number:"));
        break;
      }
    }
    this.expectValueTerminator();
    if (this.keepsText) return { kind: ValueDataKind.Number, value: 0 };
    if (overflow || value > 0x7fffffffffffffffn) throw new ThrownPErr(this.err(start, "Integer is outside the 64-bit signed range"));
    if (wrapI64(value) > MAX_SAFE_INTEGER)
      throw new ThrownPErr(
        this.err(start, "Integer cannot be losslessly represented as a JavaScript number; it must be within +/-(2^53 - 1)"),
      );
    return { kind: ValueDataKind.Number, value: Number(value) };
  }

  /**
   * A number or keyword value must be followed by something that can
   * legitimately come after a value.
   */
  expectValueTerminator(): void {
    const c = this.peek();
    if (c === 0 && this.atEof()) return;
    if (
      c === ch(" ") ||
      c === ch("\t") ||
      c === ch("\n") ||
      c === ch("\r") ||
      c === ch(",") ||
      c === ch("]") ||
      c === ch("}") ||
      c === ch("#")
    )
      return;
    throw new ThrownPErr(this.errChar(this.pos, "Unexpected character after a value:"));
  }

  /**
   * Counts the quote run at the cursor. Runs of 3-5 close a multi-line
   * string (the final 3 are the delimiter, up to 2 belong to the content);
   * longer runs are an error.
   */
  quoteRunClose(quote: u8): [usize, boolean] {
    let run: usize = 0;
    while (this.peekAt(this.pos + run) === quote) run++;
    if (run > 5) throw new ThrownPErr(this.err(this.pos, "Too many quotes at the end of a multi-line string"));
    return [run, run >= 3];
  }

  /**
   * Copies the borrowed prefix `src[start..end]` into a buffer the first
   * time decoding has to diverge from the source bytes.
   */
  static materialize(src: Bytes, start: usize, end: usize, buf: Ref<Vec8 | null>): View<Vec8> {
    if (buf.value === null) {
      const b = new Vec8(end - start + 16);
      b.add(src.subarray(start, end));
      buf.value = b;
    }
    return buf.value!;
  }

  /**
   * Returns (decoded bytes, is_ascii). The content borrows the source
   * until an escape, CRLF normalization, or quote-run handling forces a
   * copy — most strings have neither.
   */
  scanBasicString(multiline: boolean): [Bytes, boolean] {
    const openPos = this.pos;
    this.pos += multiline ? 3 : 1;
    if (multiline) {
      const c = this.peek();
      if (c === ch("\n")) {
        this.pos++;
      } else if (c === ch("\r") && this.peekAt(this.pos + 1) === ch("\n")) {
        this.pos += 2;
      }
    }
    const start = this.pos;
    const buf = new Ref<Vec8 | null>(null);
    const isAscii = new Ref<boolean>(true);
    for (;;) {
      if (this.atEof()) throw new ThrownPErr(this.err(openPos, "Unterminated string"));
      const c = this.peek();
      switch (c) {
        case ch('"'): {
          if (!multiline) {
            const taken = buf.value;
            buf.value = null;
            const text = taken !== null ? taken.finish() : this.src.subarray(start, this.pos);
            this.pos++;
            return [text, isAscii.value];
          }
          const [run, closes] = this.quoteRunClose(ch('"'));
          if (closes) {
            const extra = run - 3;
            let text: Bytes;
            const old = buf.value;
            buf.value = null;
            if (old !== null) {
              for (let i = 0; i < extra; i++) old.push(ch('"'));
              text = old.finish();
            } else {
              text = this.src.subarray(start, this.pos + extra);
            }
            this.pos += run;
            return [text, isAscii.value];
          }
          const b = buf.value;
          if (b !== null) for (let i = 0; i < run; i++) b.push(ch('"'));
          this.pos += run;
          break;
        }
        case ch("\\"): {
          // Line-ending backslash (multi-line only): trim all
          // whitespace up to the next non-whitespace character.
          if (multiline) {
            let i: usize = this.pos + 1;
            for (;;) {
              const at = this.peekAt(i);
              if (at !== ch(" ") && at !== ch("\t")) break;
              i++;
            }
            const at2 = this.peekAt(i);
            const atLineEnd = at2 === ch("\n") || (at2 === ch("\r") && this.peekAt(i + 1) === ch("\n"));
            if (atLineEnd) {
              Scanner.materialize(this.src, start, this.pos, buf);
              this.pos = i;
              for (;;) {
                const c2 = this.peek();
                if (c2 === ch(" ") || c2 === ch("\t") || c2 === ch("\n")) {
                  this.pos++;
                } else if (c2 === ch("\r") && this.peekAt(this.pos + 1) === ch("\n")) {
                  this.pos += 2;
                } else {
                  break;
                }
              }
              continue;
            }
          }
          const b = Scanner.materialize(this.src, start, this.pos, buf);
          this.scanEscape(b, isAscii);
          break;
        }
        case ch("\n"): {
          if (!multiline) throw new ThrownPErr(this.err(openPos, "Unterminated string; newlines must be escaped in basic strings"));
          const b = buf.value;
          if (b !== null) b.push(ch("\n"));
          this.pos++;
          break;
        }
        case ch("\r"):
          if (this.peekAt(this.pos + 1) !== ch("\n")) throw new ThrownPErr(this.err(this.pos, BARE_CR));
          if (!multiline) {
            // A CRLF in a single-line string is the same mistake
            // as a bare LF, so it gets the same diagnostic.
            throw new ThrownPErr(this.err(openPos, "Unterminated string; newlines must be escaped in basic strings"));
          }
          // CRLF normalizes to LF in multi-line strings.
          Scanner.materialize(this.src, start, this.pos, buf).push(ch("\n"));
          this.pos += 2;
          break;
        case ch("\t"): {
          const b = buf.value;
          if (b !== null) b.push(ch("\t"));
          this.pos++;
          break;
        }
        default: {
          if (c < 0x20 || c === 0x7f) throw new ThrownPErr(this.errChar(this.pos, "Control character must be escaped in a string:"));
          if (c >= 0x80) isAscii.value = false;
          const b = buf.value;
          if (b !== null) b.push(c);
          this.pos++;
        }
      }
    }
  }

  scanEscape(buf: Vec8, isAscii: Ref<boolean>): void {
    const escapePos = this.pos;
    this.pos++;
    const c = this.peek();
    this.pos++;
    switch (c) {
      case ch("b"):
        buf.push(0x08);
        break;
      case ch("t"):
        buf.push(ch("\t"));
        break;
      case ch("n"):
        buf.push(ch("\n"));
        break;
      case ch("f"):
        buf.push(0x0c);
        break;
      case ch("r"):
        buf.push(ch("\r"));
        break;
      case ch('"'):
        buf.push(ch('"'));
        break;
      case ch("\\"):
        buf.push(ch("\\"));
        break;
      case ch("e"):
        buf.push(0x1b);
        break;
      case ch("x"): {
        const cp = this.readHexCodepoint("hex escape", 2, escapePos);
        this.appendScalar(buf, cp, escapePos, isAscii);
        break;
      }
      case ch("u"): {
        const cp = this.readHexCodepoint("Unicode escape", 4, escapePos);
        this.appendScalar(buf, cp, escapePos, isAscii);
        break;
      }
      case ch("U"): {
        const cp = this.readHexCodepoint("Unicode escape", 8, escapePos);
        this.appendScalar(buf, cp, escapePos, isAscii);
        break;
      }
      default:
        if (c === 0 && this.atEof()) throw new ThrownPErr(this.err(escapePos, "Unterminated escape sequence"));
        this.pos--;
        throw new ThrownPErr(this.errChar(this.pos, "Invalid escape sequence:"));
    }
  }

  readHexCodepoint(what: string, digits: usize, escapePos: usize): u32 {
    let value: u32 = 0;
    for (let i = 0; i < digits; i++) {
      const d = hexDigitValue(this.peek());
      if (d === null) throw new ThrownPErr(this.errFmt(escapePos, `A ${what} must be followed by exactly ${digits} hex digits`));
      value = value * 16 + d;
      this.pos++;
    }
    return value;
  }

  appendScalar(buf: Vec8, cp: u32, escapePos: usize, isAscii: Ref<boolean>): void {
    if (!isScalar(cp)) throw new ThrownPErr(this.err(escapePos, "Escaped code point must be a Unicode scalar value"));
    if (cp >= 0x80) isAscii.value = false;
    const utf8: Inline<Uint8Array, 4> = new Uint8Array(4);
    const items = encodeUtf8(cp, utf8);
    for (const b of items) buf.push(b);
  }

  /**
   * Returns (decoded bytes, is_ascii). Literal strings have no escapes, so
   * the content borrows the source unless CRLF normalization forces a copy.
   */
  scanLiteralString(multiline: boolean): [Bytes, boolean] {
    const openPos = this.pos;
    this.pos += multiline ? 3 : 1;
    if (multiline) {
      const c = this.peek();
      if (c === ch("\n")) {
        this.pos++;
      } else if (c === ch("\r") && this.peekAt(this.pos + 1) === ch("\n")) {
        this.pos += 2;
      }
    }
    const start = this.pos;
    const buf = new Ref<Vec8 | null>(null);
    let isAscii: boolean = true;
    for (;;) {
      if (this.atEof()) throw new ThrownPErr(this.err(openPos, "Unterminated string"));
      const c = this.peek();
      switch (c) {
        case ch("'"): {
          if (!multiline) {
            const taken = buf.value;
            buf.value = null;
            const text = taken !== null ? taken.finish() : this.src.subarray(start, this.pos);
            this.pos++;
            return [text, isAscii];
          }
          const [run, closes] = this.quoteRunClose(ch("'"));
          if (closes) {
            const extra = run - 3;
            let text: Bytes;
            const old = buf.value;
            buf.value = null;
            if (old !== null) {
              for (let i = 0; i < extra; i++) old.push(ch("'"));
              text = old.finish();
            } else {
              text = this.src.subarray(start, this.pos + extra);
            }
            this.pos += run;
            return [text, isAscii];
          }
          const b = buf.value;
          if (b !== null) for (let i = 0; i < run; i++) b.push(ch("'"));
          this.pos += run;
          break;
        }
        case ch("\n"): {
          if (!multiline) throw new ThrownPErr(this.err(openPos, "Unterminated string; literal strings cannot contain newlines"));
          const b = buf.value;
          if (b !== null) b.push(ch("\n"));
          this.pos++;
          break;
        }
        case ch("\r"):
          if (this.peekAt(this.pos + 1) !== ch("\n")) throw new ThrownPErr(this.err(this.pos, BARE_CR));
          if (!multiline) {
            // A CRLF in a single-line string is the same mistake
            // as a bare LF, so it gets the same diagnostic.
            throw new ThrownPErr(this.err(openPos, "Unterminated string; literal strings cannot contain newlines"));
          }
          // CRLF normalizes to LF: switch to a copy if borrowing.
          Scanner.materialize(this.src, start, this.pos, buf).push(ch("\n"));
          this.pos += 2;
          break;
        case ch("\t"): {
          const b = buf.value;
          if (b !== null) b.push(ch("\t"));
          this.pos++;
          break;
        }
        default: {
          if (c < 0x20 || c === 0x7f) throw new ThrownPErr(this.errChar(this.pos, "Control character is not allowed in a literal string:"));
          if (c >= 0x80) isAscii = false;
          const b = buf.value;
          if (b !== null) b.push(c);
          this.pos++;
        }
      }
    }
  }
}

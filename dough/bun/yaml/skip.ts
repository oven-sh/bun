import { ch } from "dough";
import { hasCode } from "../rust/bytes.ts";
import { SourceTokenKind } from "./positions.ts";
import { isBChar, isNsAnchorChar, isNsChar, isNsDecDigit, isNsTagChar, isNsUriChar, isNsWordChar, isSWhite } from "./chars.ts";
import { ParseError, StringRangeStart } from "./strings.ts";
import { Parser, inc, remain } from "./documents.ts";
import { next } from "./plain.ts";
import { noteWritten } from "./scan.ts";
import { ThrownParseError } from "./strings.ts";

export function isChar(p: Parser, ch_: u8): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return p.input[pos] === ch_;
  return false;
}

export function trySkipChar(p: Parser, ch_: u8): void {
  if (!isChar(p, ch_)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  inc(p, 1);
}

function parserIsNsWordChar(p: Parser): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return isNsWordChar(p.input[pos]);
  return false;
}

/** ns-char */
export function parserIsNsChar(p: Parser): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return isNsChar(p.input[pos]);
  return false;
}

export function skipNsChars(p: Parser): void {
  while (parserIsNsChar(p)) inc(p, 1);
}

export function trySkipNsChars(p: Parser): void {
  if (!parserIsNsChar(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  skipNsChars(p);
}

export function parserIsNsTagChar(p: Parser): u8 | null {
  return isNsTagChar(remain(p));
}

export function skipNsTagChars(p: Parser): void {
  for (;;) {
    const len = parserIsNsTagChar(p);
    if (len === null) break;
    inc(p, len);
  }
}

export function trySkipNsTagChars(p: Parser): void {
  const firstLen = parserIsNsTagChar(p);
  if (firstLen === null) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  inc(p, firstLen);
  for (;;) {
    const len = parserIsNsTagChar(p);
    if (len === null) break;
    inc(p, len);
  }
}

function parserIsNsAnchorChar(p: Parser): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return isNsAnchorChar(p.input[pos]);
  return false;
}

export function trySkipNsAnchorChars(p: Parser): void {
  if (!parserIsNsAnchorChar(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  inc(p, 1);
  while (parserIsNsAnchorChar(p)) inc(p, 1);
}

/**
 * s-l-comments
 * positions `pos` on the next newline, or eof.
 */
export function trySkipToNewLine(p: Parser): void {
  let whitespace: boolean = false;
  if (parserIsSWhite(p)) {
    whitespace = true;
    skipSWhite(p);
  }
  if (isChar(p, ch("#"))) {
    if (!whitespace) throw new ThrownParseError(ParseError.UnexpectedCharacter);
    const start = p.pos;
    inc(p, 1);
    while (!isBCharOrEof(p)) {
      if (next(p) === 0) throw new ThrownParseError(ParseError.UnexpectedCharacter);
      inc(p, 1);
    }
    noteWritten(p, SourceTokenKind.Comment, start);
  }
  if (p.pos < p.input.length && !isChar(p, ch("\n")) && !isChar(p, ch("\r"))) throw new ThrownParseError(ParseError.UnexpectedCharacter);
}

export function isSWhiteOrBCharOrEofAt(p: Parser, n: usize): boolean {
  const pos = p.pos + n;
  if (pos < p.input.length) {
    const c = p.input[pos];
    return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
  }
  return true;
}

/**
 * True iff `self.pos` is at column 0 — i.e., start of input or
 * immediately after a b-break. Used by [203]/[204] doc-marker
 * recognition (which is line-starting, not just `line_indent == 0`).
 */
export function isAtLineStart(p: Parser): boolean {
  return p.pos === p.lineStartPos;
}

export function isSWhiteOrBCharAt(p: Parser, n: usize): boolean {
  const pos = p.pos + n;
  if (pos < p.input.length) {
    const c = p.input[pos];
    return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
  }
  return false;
}

export function isAnyOrEofAt(p: Parser, values: string, n: usize): boolean {
  const pos = p.pos + n;
  if (pos < p.input.length) return hasCode(values, p.input[pos]);
  return true;
}

export function isEof(p: Parser): boolean {
  return p.pos >= p.input.length;
}

export function parserIsBChar(p: Parser): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return isBChar(p.input[pos]);
  return false;
}

export function isBCharOrEof(p: Parser): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return isBChar(p.input[pos]);
  return true;
}

export function parserIsSWhite(p: Parser): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return isSWhite(p.input[pos]);
  return false;
}

export function isSWhiteAt(p: Parser, n: usize): boolean {
  const pos = p.pos + n;
  if (pos < p.input.length) return isSWhite(p.input[pos]);
  return false;
}

export function skipSWhite(p: Parser): void {
  while (parserIsSWhite(p)) inc(p, 1);
}

export function trySkipSWhite(p: Parser): void {
  if (!parserIsSWhite(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  while (parserIsSWhite(p)) inc(p, 1);
}

function parserIsNsDecDigit(p: Parser): boolean {
  const pos = p.pos;
  if (pos < p.input.length) return isNsDecDigit(p.input[pos]);
  return false;
}

function skipNsDecDigits(p: Parser): void {
  while (parserIsNsDecDigit(p)) inc(p, 1);
}

export function trySkipNsDecDigits(p: Parser): void {
  if (!parserIsNsDecDigit(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  skipNsDecDigits(p);
}

function skipNsWordChars(p: Parser): void {
  while (parserIsNsWordChar(p)) inc(p, 1);
}

export function trySkipNsWordChars(p: Parser): void {
  if (!parserIsNsWordChar(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  skipNsWordChars(p);
}

function parserIsNsUriChar(p: Parser): boolean {
  return isNsUriChar(remain(p));
}

export function skipNsUriChars(p: Parser): void {
  while (parserIsNsUriChar(p)) inc(p, 1);
}

export function stringRange(p: Parser): StringRangeStart {
  return new StringRangeStart(p.pos);
}

export function eqAscii(s: Uint8Array, lit: Uint8Array): boolean {
  let holds = false;
  if (s.length === lit.length) {
    let areAll: boolean = true;
    for (let i = 0; i < Math.min(s.length, lit.length); i++) {
      const a = s[i];
      const b = lit[i];
      if (a !== b) {
        areAll = false;
        break;
      }
    }
    if (areAll) holds = true;
  }
  return holds;
}

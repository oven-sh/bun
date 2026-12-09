import { ch } from "dough";
import { Cursor, NOTHING, Vec8, display, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { RadixInteger, parseDouble } from "../rust/numbers.ts";
import { indexOfInterestingInComment, indexOfSpaceOrNewlineOrNonAscii } from "../rust/search.ts";
import { Vec16 } from "../rust/vectors.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import { addSyntaxError, maybeDecodeJsxEntity, syntaxError } from "./by-hand.ts";
import { isIdentifierPart, isIdentifierStart, isWhitespace } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { SOURCE_RANGE_NONE, Source, SourceRange, locToUsize } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Lexer } from "./parser-lexer.ts";
import { step, stepWith } from "./parser-lexer-2.ts";
import { expected, expectedString, next, raw } from "./parser-lexer-3.ts";
import { nextInsideJsxElement } from "./parser-lexer-4.ts";
import { Span } from "./ast-nodes.ts";

export function fixWhitespaceAndDecodeJsxEntities(lexer: Lexer, text: Uint8Array, decoded: Vec16): void {
  let afterLastNonWhitespace: u32 | null = null;
  // Trim whitespace off the end of the first line
  let firstNonWhitespace: u32 | null = 0;
  const iterator = text;
  const cursor = new Cursor();
  while (cursor.advance(iterator)) {
    if (cursor.c === ch("\r") || cursor.c === ch("\n") || cursor.c === 0x2028 || cursor.c === 0x2029) {
      if (firstNonWhitespace !== null && afterLastNonWhitespace !== null) {
        const start: u32 = firstNonWhitespace;
        const end: u32 = afterLastNonWhitespace;
        // Newline
        if (decoded.length !== 0) decoded.push(ch(" "));
        // Trim whitespace off the start and end of lines in the middle
        decodeJsxEntities(lexer, text.subarray(start, end), decoded);
      }
      // Reset for the next line
      firstNonWhitespace = null;
    } else if (cursor.c !== ch("\t") && cursor.c !== ch(" ")) {
      if (!isWhitespace(cursor.c)) {
        afterLastNonWhitespace = cursor.i + cursor.width;
        if (firstNonWhitespace === null) firstNonWhitespace = cursor.i;
      }
    }
  }
  if (firstNonWhitespace !== null) {
    const start: u32 = firstNonWhitespace;
    if (decoded.length !== 0) decoded.push(ch(" "));
    decodeJsxEntities(lexer, text.subarray(start, text.length), decoded);
  }
}

function decodeJsxEntities(lexer: Lexer, text: Uint8Array, out: Vec16): void {
  const iterator = text;
  const cursor = new Cursor();
  while (cursor.advance(iterator)) {
    if (cursor.c === 0x26) maybeDecodeJsxEntity(lexer, text, cursor);
    out.addCodePoint(cursor.c >>> 0);
  }
}

export function expectInsideJsxElement(lexer: Lexer, token: T): void {
  if (lexer.token !== token) {
    expected(lexer, token);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  nextInsideJsxElement(lexer);
}

export function expectInsideJsxElementWithName(lexer: Lexer, token: T, name: Uint8Array): void {
  if (lexer.token !== token) {
    expectedString(lexer, name);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  nextInsideJsxElement(lexer);
}

export function scanRegExpValidateAndStep(lexer: Lexer): void {
  if (lexer.isAt(0x5c)) step(lexer);
  if (lexer.codePoint === ch("\r") || lexer.codePoint === ch("\n") || lexer.isAt(0x2028) || lexer.isAt(0x2029)) {
    // Newlines aren't allowed in regular expressions
    syntaxError(lexer);
  } else if (lexer.codePoint === -1) {
    // EOF
    syntaxError(lexer);
  } else {
    step(lexer);
  }
}

export function rescanCloseBraceAsTemplateToken(lexer: Lexer): void {
  if (!lexer.is(T.TCloseBrace)) expected(lexer, T.TCloseBrace);
  lexer.rescanCloseBraceAsTemplateToken = true;
  lexer.codePoint = 0x60;
  lexer.current = lexer.end;
  lexer.end--;
  next(lexer);
  lexer.rescanCloseBraceAsTemplateToken = false;
}

export function rawTemplateContents(lexer: Lexer): Bytes {
  let text: Bytes = NOTHING;
  if (lexer.is(T.TNoSubstitutionTemplateLiteral) || lexer.is(T.TTemplateTail)) {
    text = lexer.contents.subarray(lexer.start + 1, lexer.end - 1);
  } else if (lexer.is(T.TTemplateMiddle) || lexer.is(T.TTemplateHead)) {
    text = lexer.contents.subarray(lexer.start + 1, lexer.end - 2);
  }
  if (text.indexOf(ch("\r")) < 0) {
    // `text` already borrows `self.source: &'a Source<'a>` → `&'a [u8]`.
    return text;
  }
  // From the specification:
  //
  // 11.8.6.1 Static Semantics: TV and TRV
  //
  // TV excludes the code units of LineContinuation while TRV includes
  // them. <CR><LF> and <CR> LineTerminatorSequences are normalized to
  // <LF> for both TV and TRV. An explicit EscapeSequence is needed to
  // include a <CR> or <CR><LF> sequence.
  const bytes = Vec8.of(text);
  let end: usize = 0;
  let i: usize = 0;
  let c: u8;
  while (i < bytes.length) {
    c = bytes.view()[i];
    i++;
    if (c === ch("\r")) {
      // Convert '\r\n' into '\n'
      if (i < bytes.length && bytes.view()[i] === ch("\n")) i++;
      // Convert '\r' into '\n'
      c = ch("\n");
    }
    bytes.view()[end] = c;
    end++;
  }
  bytes.truncate(end);
  return kept(bytes.view());
}

export function parseNumericLiteralOrDot(lexer: Lexer, contents: Uint8Array): void {
  // Number or dot;
  const first = lexer.codePoint;
  stepWith(lexer, contents);
  // Dot without a digit after it;
  if (first === 0x2e && (lexer.codePoint < 0x30 || lexer.codePoint > 0x39)) {
    // "..."
    if (lexer.isAt(0x2e) && lexer.current < contents.length && contents[lexer.current] === ch(".")) {
      stepWith(lexer, contents);
      stepWith(lexer, contents);
      lexer.token = T.TDotDotDot;
      return;
    }
    // "."
    lexer.token = T.TDot;
    return;
  }
  let underscoreCount: usize = 0;
  let lastUnderscoreEnd: usize = 0;
  let hasDotOrExponent: boolean = first === 0x2e;
  let base: number = 0;
  lexer.isLegacyOctalLiteral = false;
  // Assume this is a number, but potentially change to a bigint later;
  lexer.token = T.TNumericLiteral;
  // Check for binary, octal, or hexadecimal literal;
  if (first === 0x30) {
    switch (lexer.codePoint) {
      case ch("b"):
      case ch("B"):
        base = 2;
        break;
      case ch("o"):
      case ch("O"):
        base = 8;
        break;
      case ch("x"):
      case ch("X"):
        base = 16;
        break;
      default:
        if ((lexer.codePoint >= ch("0") && lexer.codePoint <= ch("7")) || lexer.codePoint === ch("_")) {
          base = 8;
          lexer.isLegacyOctalLiteral = true;
        }
    }
  }
  if (base !== 0) {
    // Integer literal;
    let isFirst: boolean = true;
    let isInvalidLegacyOctalLiteral: boolean = false;
    const integer = new RadixInteger();
    const bitsPerDigit = base === 2 ? 1 : base === 8 ? 3 : 4;
    if (!lexer.isLegacyOctalLiteral) stepWith(lexer, contents);
    for (;;) {
      if (lexer.codePoint === ch("_")) {
        // Cannot have multiple underscores in a row;
        if (lastUnderscoreEnd > 0 && lexer.end === lastUnderscoreEnd + 1) syntaxError(lexer);
        // The first digit must exist;
        if (isFirst || lexer.isLegacyOctalLiteral) syntaxError(lexer);
        lastUnderscoreEnd = lexer.end;
        underscoreCount++;
      } else if (lexer.codePoint === ch("0") || lexer.codePoint === ch("1")) {
        integer.pushDigit(bitsPerDigit, (lexer.codePoint - 0x30) >>> 0);
      } else if (lexer.codePoint >= ch("2") && lexer.codePoint <= ch("7")) {
        if (base === 2) syntaxError(lexer);
        integer.pushDigit(bitsPerDigit, (lexer.codePoint - 0x30) >>> 0);
      } else if (lexer.codePoint === ch("8") || lexer.codePoint === ch("9")) {
        if (lexer.isLegacyOctalLiteral) {
          isInvalidLegacyOctalLiteral = true;
        } else if (base < 10) {
          syntaxError(lexer);
        }
        integer.pushDigit(bitsPerDigit, (lexer.codePoint - 0x30) >>> 0);
      } else if (lexer.codePoint >= ch("A") && lexer.codePoint <= ch("F")) {
        if (base !== 16) syntaxError(lexer);
        integer.pushDigit(bitsPerDigit, (lexer.codePoint + 10 - 0x41) >>> 0);
      } else if (lexer.codePoint >= ch("a") && lexer.codePoint <= ch("f")) {
        if (base !== 16) syntaxError(lexer);
        integer.pushDigit(bitsPerDigit, (lexer.codePoint + 10 - 0x61) >>> 0);
      } else {
        // The first digit must exist;
        if (isFirst) syntaxError(lexer);
        break;
      }
      stepWith(lexer, contents);
      isFirst = false;
    }
    lexer.number = integer.toNumber();
    const isBigIntegerLiteral = lexer.isAt(0x6e) && !hasDotOrExponent;
    // Slow path: do we need to re-scan the input as text?
    if (isBigIntegerLiteral || isInvalidLegacyOctalLiteral) {
      let text: Bytes = raw(lexer);
      // Can't use a leading zero for bigint literals;
      if (isBigIntegerLiteral && lexer.isLegacyOctalLiteral) syntaxError(lexer);
      // Filter out underscores;
      if (underscoreCount > 0) {
        const bytes = new Uint8Array(text.length - underscoreCount);
        let i: usize = 0;
        for (const char of text) {
          if (char !== ch("_")) {
            bytes[i] = char;
            i++;
          }
        }
        text = bytes;
      }
      // Store bigints as text to avoid precision loss;
      if (isBigIntegerLiteral) {
        lexer.identifier = text;
      } else if (isInvalidLegacyOctalLiteral) {
        const double = parseDouble(text);
        if (double !== null) {
          lexer.number = double;
        } else {
          addSyntaxError(lexer, lexer.start, `Invalid number ${display(text)}`);
        }
      }
    }
  } else {
    // Floating-point literal;
    const isInvalidLegacyOctalLiteral = first === 0x30 && (lexer.isAt(0x38) || lexer.isAt(0x39));
    // Initial digits;
    for (;;) {
      if (lexer.codePoint < 0x30 || lexer.codePoint > 0x39) {
        if (!lexer.isAt(0x5f)) break;
        // Cannot have multiple underscores in a row;
        if (lastUnderscoreEnd > 0 && lexer.end === lastUnderscoreEnd + 1) syntaxError(lexer);
        // The specification forbids underscores in this case;
        if (isInvalidLegacyOctalLiteral) syntaxError(lexer);
        lastUnderscoreEnd = lexer.end;
        underscoreCount++;
      }
      stepWith(lexer, contents);
    }
    // Fractional digits;
    if (first !== 0x2e && lexer.isAt(0x2e)) {
      // An underscore must not come last;
      if (lastUnderscoreEnd > 0 && lexer.end === lastUnderscoreEnd + 1) {
        lexer.end--;
        syntaxError(lexer);
      }
      hasDotOrExponent = true;
      stepWith(lexer, contents);
      if (lexer.isAt(0x5f)) syntaxError(lexer);
      for (;;) {
        if (lexer.codePoint < 0x30 || lexer.codePoint > 0x39) {
          if (!lexer.isAt(0x5f)) break;
          // Cannot have multiple underscores in a row;
          if (lastUnderscoreEnd > 0 && lexer.end === lastUnderscoreEnd + 1) syntaxError(lexer);
          lastUnderscoreEnd = lexer.end;
          underscoreCount++;
        }
        stepWith(lexer, contents);
      }
    }
    // Exponent;
    if (lexer.isAt(0x65) || lexer.isAt(0x45)) {
      // An underscore must not come last;
      if (lastUnderscoreEnd > 0 && lexer.end === lastUnderscoreEnd + 1) {
        lexer.end--;
        syntaxError(lexer);
      }
      hasDotOrExponent = true;
      stepWith(lexer, contents);
      if (lexer.isAt(0x2b) || lexer.isAt(0x2d)) stepWith(lexer, contents);
      if (lexer.codePoint < 0x30 || lexer.codePoint > 0x39) syntaxError(lexer);
      for (;;) {
        if (lexer.codePoint < 0x30 || lexer.codePoint > 0x39) {
          if (!lexer.isAt(0x5f)) break;
          // Cannot have multiple underscores in a row;
          if (lastUnderscoreEnd > 0 && lexer.end === lastUnderscoreEnd + 1) syntaxError(lexer);
          lastUnderscoreEnd = lexer.end;
          underscoreCount++;
        }
        stepWith(lexer, contents);
      }
    }
    // Take a slice of the text to parse;
    let text: Bytes = raw(lexer);
    // Filter out underscores;
    if (underscoreCount > 0) {
      let i: usize = 0;
      const bytes = new Uint8Array(text.length - underscoreCount);
      for (const char of text) {
        if (char !== ch("_")) {
          bytes[i] = char;
          i++;
        }
      }
      text = bytes;
    }
    if (lexer.isAt(0x6e) && !hasDotOrExponent) {
      // The only bigint literal that can start with 0 is "0n"
      if (text.length > 1 && first === 0x30) syntaxError(lexer);
      // Store bigints as text to avoid precision loss;
      lexer.identifier = text;
    } else if (!hasDotOrExponent && lexer.end - lexer.start < 10) {
      // Parse a 32-bit integer (very fast path);
      let number: u32 = 0;
      for (const c of text) number = number * 10 + (c - ch("0"));
      lexer.number = number;
    } else {
      const double = parseDouble(text);
      if (double !== null) {
        lexer.number = double;
      } else {
        addSyntaxError(lexer, lexer.start, "Invalid number");
      }
    }
  }
  // An underscore must not come last;
  if (lastUnderscoreEnd > 0 && lexer.end === lastUnderscoreEnd + 1) {
    lexer.end--;
    syntaxError(lexer);
  }
  // Handle bigint literals after the underscore-at-end check above;
  if (lexer.isAt(0x6e) && !hasDotOrExponent) {
    lexer.token = T.TBigIntegerLiteral;
    stepWith(lexer, contents);
  }
  // Identifiers can't occur immediately after numbers;
  if (isIdentifierStart506(lexer.codePoint)) syntaxError(lexer);
}

export function isIdentifierStart506(codepoint: i32): boolean {
  "use inline";
  return isIdentifierStart(codepoint);
}

export function isIdentifierContinue507(codepoint: i32): boolean {
  "use inline";
  return isIdentifierPart(codepoint);
}

export function rangeOfIdentifier503(source: Source, loc: Loc): SourceRange {
  const contents = source.contents;
  if (loc === -1 || loc >= contents.length) return SOURCE_RANGE_NONE;
  const iter = contents.subarray(locToUsize(loc));
  const cursor = new Cursor();
  let r: SourceRange = new SourceRange(loc, 0);
  if (iter.length === 0) return r;
  const text = iter;
  const end = text.length;
  if (!cursor.advance(iter)) return r;
  // Handle private names
  if (cursor.c === 0x23) {
    if (!cursor.advance(iter)) {
      r = r.withLen(1);
      return r;
    }
  }
  if (isIdentifierStart506(cursor.c) || cursor.c === 0x5c) {
    while (cursor.advance(iter)) {
      if (cursor.c === 0x5c) {
        if (cursor.i + 2 < end && text[cursor.i + 1] === ch("u") && text[cursor.i + 2] === ch("{")) {
          cursor.i += 2;
          while (cursor.i < end) {
            if (text[cursor.i] === ch("}")) {
              cursor.i++;
              break;
            }
            cursor.i++;
          }
        }
      } else if (!isIdentifierContinue507(cursor.c)) {
        r = r.withLen(cursor.i);
        return r;
      }
    }
    r = r.withLen(cursor.i);
  }
  return r;
}

export const enum CommentKind {
  SingleLine,
  MultiLine,
}

/** Whether a `__PURE__` match at this position marks the next call. */
export const enum PureAnnotation {
  Allow,
  Ignore,
}

function isNewline(c: i32): boolean {
  return c === 0x0d || c === 0x0a || c === 0x2028 || c === 0x2029;
}

/**
 * "//# sourceMappingURL=data:/adspaoksdpkz"
 *                       ^^^^^^^^^^^^^^^^^^
 */
export function scanSourceMappingUrlValue(start: usize, offsetForErrors: usize, chunk: Bytes, result: Ref<Span | null>): usize {
  const urlAndRestOfCode = chunk.subarray(PREFIX);
  let urlLen: usize;
  brk: {
    const delimiterPosInArg = indexOfSpaceOrNewlineOrNonAscii(urlAndRestOfCode, 0);
    if (delimiterPosInArg >= 0) {
      // SIMD found the delimiter at index 'delimiter_pos_in_arg' relative to url start.
      // The argument's length is exactly this index.
      urlLen = delimiterPosInArg;
      break brk;
    }
    // SIMD found no delimiter in the entire url.
    // The argument is the whole chunk.
    urlLen = urlAndRestOfCode.length;
    break brk;
  }
  // Now we have the correct argument length (url_len) and the argument text.
  const url = urlAndRestOfCode.subarray(0, urlLen);
  // Calculate absolute start location of the argument
  const absoluteArgStart = start + offsetForErrors + PREFIX;
  result.value = new Span(url, new SourceRange(absoluteArgStart, urlLen));
  // Return total length consumed from the start of the chunk
  return PREFIX + urlLen;
}

const PREFIX = 18;

export function scan(offset: usize, pragma: Uint8Array, text: Bytes, allowNewline: boolean): Span | null {
  let text2: Bytes = text.subarray(pragma.length);
  let iter: View<Uint8Array> = text2;
  let cursor: Cursor = new Cursor();
  if (!cursor.advance(iter)) return null;
  // One or more whitespace characters
  if (!isWhitespace(cursor.c)) return null;
  while (isWhitespace(cursor.c)) if (!cursor.advance(iter)) break;
  const start = cursor.i;
  text2 = text2.subarray(cursor.i);
  cursor = new Cursor();
  iter = text2;
  cursor.advance(iter);
  let i: usize = 0;
  while (!isWhitespace(cursor.c) && (!allowNewline || !isNewline(cursor.c))) {
    i += cursor.width;
    if (i >= text2.length) break;
    if (!cursor.advance(iter)) break;
  }
  return new Span(text2.subarray(0, i), new SourceRange(start + offset + pragma.length, i));
}

/**
 * Byte offset of the next character `scan_multi_line_comment_body` has to
 * inspect one code point at a time: the first `*` (potential `* /`
 * terminator), `\r` / `\n` (newline tracking for ASI), or non-ASCII byte
 * (U+2028/U+2029 and other multi-byte sequences). Returns `text_.len()` when
 * the rest of the input has no such byte — the comment is unterminated, so
 * the caller's next `step()` lands on EOF and reports the error.
 */
export function skipToInterestingCharacterInMultilineComment(text: Uint8Array): usize {
  const it = indexOfInterestingInComment(text);
  return it >= 0 ? it : text.length;
}

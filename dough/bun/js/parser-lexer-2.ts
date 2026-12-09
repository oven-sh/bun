import { ch } from "dough";
import { NOTHING, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfNeedsEscape } from "../rust/search.ts";
import { Vec16 } from "../rust/vectors.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { addLexerError, addSyntaxError, invalidEscape, nextCodePoint, syntaxError } from "./by-hand.ts";
import { isIdentifier, kept16 } from "./base/text.ts";
import { NoT, T, keyword } from "./ast-lexer-tables.ts";
import { SourceRange, locToUsize, usize2loc } from "./ast.ts";
import {
  IdentifierKind,
  Lexer,
  ScanResult,
  StringLiteralRawKind,
  decodeEscapeSequences,
  innerStringLiteralCreate,
  innerStringLiteralNeedsDecode,
  innerStringLiteralSuffixLen,
  loc,
} from "./parser-lexer.ts";
import type { InnerStringLiteral } from "./parser-lexer.ts";
import { expected, isContextualKeyword, next, raw } from "./parser-lexer-3.ts";
import { nextInsideJsxElement, utf16ToString } from "./parser-lexer-4.ts";
import { isIdentifierContinue507 } from "./parser-lexer-5.ts";

function parseStringLiteralInner<QUOTE extends Exact<u8>>(quote: QUOTE, lexer: Lexer, contents: Uint8Array): InnerStringLiteral {
  "use noinline";
  let suffixLen: u8 = quote === 0 ? 0 : 1;
  let needsDecode: boolean = false;
  stringLiteral: for (;;) {
    switch (lexer.codePoint) {
      case ch("\\"):
        needsDecode = true;
        stepWith(lexer, contents);
        // Handle Windows CRLF
        if (lexer.isAt(0x0d)) {
          stepWith(lexer, contents);
          if (lexer.isAt(0x0a)) stepWith(lexer, contents);
          continue;
        }
        if (lexer.codePoint === ch("`") || lexer.codePoint === ch("'") || lexer.codePoint === ch('"') || lexer.codePoint === ch("\\")) {
          stepWith(lexer, contents);
          continue;
        }
        break;
      case -1:
        if (quote !== 0) addSyntaxError(lexer, lexer.start, "Unterminated string literal");
        break stringLiteral;
      case ch("\r"):
        if (quote !== 0x60) addSyntaxError(lexer, lexer.start, "Unterminated string literal");
        // Template literals require newline normalization
        needsDecode = true;
        break;
      case ch("\n"):
        if (quote === 0) break stringLiteral;
        if (quote !== ch("`")) addSyntaxError(lexer, lexer.start, "Unterminated string literal");
        break;
      case ch("$"):
        if (quote === 0x60) {
          stepWith(lexer, contents);
          if (lexer.isAt(0x7b)) {
            suffixLen = 2;
            stepWith(lexer, contents);
            if (lexer.rescanCloseBraceAsTemplateToken) {
              lexer.token = T.TTemplateMiddle;
            } else {
              lexer.token = T.TTemplateHead;
            }
            break stringLiteral;
          }
          continue;
        }
        break;
      default: {
        const c = lexer.codePoint;
        if (c === quote) {
          stepWith(lexer, contents);
          break stringLiteral;
        }
        if (lexer.codePoint >= 0x80) {
          needsDecode = true;
        } else if (quote !== 0) {
          const off = indexOfNeedsEscape(contents.subarray(lexer.current), quote & 0xff);
          lexer.current = off >= 0 ? lexer.current + off : contents.length;
        }
      }
    }
    stepWith(lexer, contents);
  }
  return innerStringLiteralCreate(suffixLen, needsDecode);
}

export function lexerParseStringLiteral<QUOTE extends Exact<u8>>(quote: QUOTE, lexer: Lexer): void {
  if (quote !== 0x60) {
    lexer.token = T.TStringLiteral;
  } else if (lexer.rescanCloseBraceAsTemplateToken) {
    lexer.token = T.TTemplateTail;
  } else {
    lexer.token = T.TNoSubstitutionTemplateLiteral;
  }
  const contents = lexer.contents;
  stepWith(lexer, contents);
  const stringLiteralDetails = parseStringLiteralInner(quote, lexer, contents);
  // Reset string literal
  const base = quote === 0 ? lexer.start : lexer.start + 1;
  const suffixLen = innerStringLiteralSuffixLen(stringLiteralDetails);
  const endPos = lexer.end >= suffixLen ? lexer.end - suffixLen : lexer.end;
  const sliceEnd = Math.min(contents.length, Math.max(base, endPos));
  const raw = contents.subarray(base, sliceEnd);
  if (innerStringLiteralNeedsDecode(stringLiteralDetails)) {
    lexer.stringLiteralRaw = { kind: StringLiteralRawKind.NeedsDecode, value: raw };
  } else {
    lexer.stringLiteralRaw = { kind: StringLiteralRawKind.Ascii, value: raw };
  }
  lexer.stringLiteralStart = lexer.start;
}

export function remaining(lexer: Lexer): Bytes {
  return lexer.contents.subarray(lexer.current);
}

/** PERF: `contents` threaded by value — see [`Self::next_codepoint_with`]. */
export function stepWith(lexer: Lexer, contents: Uint8Array): void {
  "use inline";
  lexer.codePoint = nextCodePoint(lexer, contents);
  // Track the approximate number of newlines in the file so we can preallocate
  // the line offset table in the printer for source maps. The line offset table
  // is the #1 highest allocation in the heap profile, so this is worth doing.
  // This count is approximate because it handles "\n" and "\r\n" (the common
  // cases) but not "\r" or " " or " ". Getting this wrong is harmless
  // because it's only a preallocation. The array will just grow if it's too small.
}

export function step(lexer: Lexer): void {
  "use inline";
  const contents = lexer.contents;
  stepWith(lexer, contents);
}

export function expect(lexer: Lexer, token: T): void {
  "use inline";
  if (lexer.token !== token) expected(lexer, token);
  next(lexer);
}

export function expectOrInsertSemicolon(lexer: Lexer): void {
  "use inline";
  if (lexer.is(T.TSemicolon) || (!lexer.hasNewlineBefore && !lexer.is(T.TCloseBrace) && !lexer.is(T.TEndOfFile)))
    expect(lexer, T.TSemicolon);
}

export function addUnsupportedSyntaxError(lexer: Lexer, msg: Uint8Array): void {
  "use cold";
  addLexerError(lexer, lexer.end, 0, `Unsupported syntax: ${display(msg)}`);
  throw new ThrownFailure(Failure.SyntaxError);
}

export function scanIdentifierWithEscapes(lexer: Lexer, kind: IdentifierKind): ScanResult {
  "use cold";
  const result = new ScanResult(T.TEndOfFile, NOTHING);
  // First pass: scan over the identifier to see how long it is
  for (;;) {
    // Scan a unicode escape sequence. There is at least one because that's
    // what caused us to get on this slow path in the first place.
    if (lexer.isAt(0x5c)) {
      step(lexer);
      if (!lexer.isAt(0x75)) addSyntaxError(lexer, locToUsize(loc(lexer)), `${invalidEscape(lexer.codePoint)}`);
      step(lexer);
      if (lexer.isAt(0x7b)) {
        // Variable-length
        step(lexer);
        while (!lexer.isAt(0x7d)) {
          if (
            (lexer.codePoint >= ch("0") && lexer.codePoint <= ch("9")) ||
            (lexer.codePoint >= ch("a") && lexer.codePoint <= ch("f")) ||
            (lexer.codePoint >= ch("A") && lexer.codePoint <= ch("F"))
          ) {
            step(lexer);
          } else {
            syntaxError(lexer);
          }
        }
        step(lexer);
      } else {
        for (let i = 0; i < 4; i++) {
          if (
            (lexer.codePoint >= ch("0") && lexer.codePoint <= ch("9")) ||
            (lexer.codePoint >= ch("a") && lexer.codePoint <= ch("f")) ||
            (lexer.codePoint >= ch("A") && lexer.codePoint <= ch("F"))
          ) {
            step(lexer);
          } else {
            syntaxError(lexer);
          }
        }
      }
      continue;
    }
    if (!isIdentifierContinue507(lexer.codePoint)) break;
    step(lexer);
  }
  // Second pass: re-use our existing escape sequence parser
  const originalText = raw(lexer);
  const tmp = lexer.tempBufferU16;
  lexer.tempBufferU16 = new Vec16();
  tmp.reserve(originalText.length);
  const decodeRes = attemptFailure(() => decodeEscapeSequences(lexer, lexer.start, originalText, tmp));
  if (decodeRes instanceof ThrownFailure) {
    const e = decodeRes.error;
    tmp.truncate(0);
    lexer.tempBufferU16 = tmp;
    throw new ThrownFailure(e);
  }
  result.contents = utf16ToString(lexer, kept16(tmp.view()));
  tmp.truncate(0);
  lexer.tempBufferU16 = tmp;
  const identifier = kind !== IdentifierKind.Private ? result.contents : result.contents.subarray(1);
  if (!isIdentifier(identifier)) {
    const it = new SourceRange(usize2loc(lexer.start), lexer.end - lexer.start);
    addLexerError(lexer, it.loc, it.len, `Invalid identifier: "${display(result.contents)}"`);
  }
  // Escaped keywords are not allowed to work as actual keywords, but they are
  // allowed wherever we allow identifiers or keywords. For example:
  //
  //   // This is an error (equivalent to "var var;")
  //   var var;
  //
  //   // This is an error (equivalent to "var foo;" except for this rule)
  //   var foo;
  //
  //   // This is an fine (equivalent to "foo.var;")
  //   foo.var;
  //
  if (keyword(result.contents) !== NoT.None) {
    result.token = T.TEscapedKeyword;
  } else {
    result.token = T.TIdentifier;
  }
  return result;
}

export function expectContextualKeyword(lexer: Lexer, keyword: Bytes): void {
  if (!isContextualKeyword(lexer, keyword)) {
    addLexerError(lexer, lexer.start, 0, `Expected "${display(keyword)}" but found "${display(raw(lexer))}"`);
    throw new ThrownFailure(Failure.UnexpectedSyntax);
  }
  next(lexer);
}

function maybeExpandEquals(lexer: Lexer): void {
  if (lexer.codePoint === ch(">")) {
    // "=" + ">" = "=>"
    lexer.token = T.TEqualsGreaterThan;
    step(lexer);
  } else if (lexer.codePoint === ch("=")) {
    // "=" + "=" = "=="
    lexer.token = T.TEqualsEquals;
    step(lexer);
    if (lexer.isAt(0x3d)) {
      // "=" + "==" = "==="
      lexer.token = T.TEqualsEqualsEquals;
      step(lexer);
    }
  }
}

export function expectLessThan<IS_INSIDE_JSX_ELEMENT extends Exact<boolean>>(
  isInsideJsxElement: IS_INSIDE_JSX_ELEMENT,
  lexer: Lexer,
): void {
  switch (lexer.token as T) {
    case T.TLessThan:
      if (isInsideJsxElement) {
        nextInsideJsxElement(lexer);
      } else {
        next(lexer);
      }
      break;
    case T.TLessThanEquals:
      lexer.token = T.TEquals;
      lexer.start++;
      maybeExpandEquals(lexer);
      break;
    case T.TLessThanLessThan:
      lexer.token = T.TLessThan;
      lexer.start++;
      break;
    case T.TLessThanLessThanEquals:
      lexer.token = T.TLessThanEquals;
      lexer.start++;
      break;
    default:
      expected(lexer, T.TLessThan);
  }
}

export function expectGreaterThan<IS_INSIDE_JSX_ELEMENT extends Exact<boolean>>(
  isInsideJsxElement: IS_INSIDE_JSX_ELEMENT,
  lexer: Lexer,
): void {
  switch (lexer.token as T) {
    case T.TGreaterThan:
      if (isInsideJsxElement) {
        nextInsideJsxElement(lexer);
      } else {
        next(lexer);
      }
      break;
    case T.TGreaterThanEquals:
      lexer.token = T.TEquals;
      lexer.start++;
      maybeExpandEquals(lexer);
      break;
    case T.TGreaterThanGreaterThanEquals:
      lexer.token = T.TGreaterThanEquals;
      lexer.start++;
      break;
    case T.TGreaterThanGreaterThanGreaterThanEquals:
      lexer.token = T.TGreaterThanGreaterThanEquals;
      lexer.start++;
      break;
    case T.TGreaterThanGreaterThan:
      lexer.token = T.TGreaterThan;
      lexer.start++;
      break;
    case T.TGreaterThanGreaterThanGreaterThan:
      lexer.token = T.TGreaterThanGreaterThan;
      lexer.start++;
      break;
    default:
      expected(lexer, T.TGreaterThan);
  }
}

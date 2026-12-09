import { ch } from "dough";
import { bytesOf, display, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfAny } from "../rust/search.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import { MsgData } from "./base/log.ts";
import { tokenOfName } from "./base/keywords.ts";
import { addLexerError, syntaxError } from "./by-hand.ts";
import { endOfAsciiName, endOfBlanks, isWhitespace } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { Comment } from "./ast-g.ts";
import { Location } from "./ast.ts";
import { IdentifierKind, Lexer, addRangeErrorWithNotes, loc, peek, tokenToStringGet } from "./parser-lexer.ts";
import { addUnsupportedSyntaxError, lexerParseStringLiteral, scanIdentifierWithEscapes, stepWith } from "./parser-lexer-2.ts";
import { range, scanLegacyHtmlCloseComment, scanMultiLineCommentBody, scanPragma, scanSingleLineComment } from "./parser-lexer-4.ts";
import {
  CommentKind,
  PureAnnotation,
  isIdentifierContinue507,
  isIdentifierStart506,
  parseNumericLiteralOrDot,
  rangeOfIdentifier503,
} from "./parser-lexer-5.ts";

const BYTES_LEGACY_SPACE_HTML_MINUS_LIKE_SPACE_COMMENTS_SPACE_28_22_3c_21_MINUS_MINUS_22_29 = bytesOf('legacy HTML-like comments ("<!--")');
const BYTES_END_SPACE_OF_SPACE_FILE = bytesOf("end of file");

/**
 * PERF: `next()` is the dispatch boundary between the parser and the
 * lexer's inner scanners; the parser calls it from hundreds of sites
 * (directly and via `expect()`). We deliberately *don't* mark it
 * `#[inline(never)]` — that turned every `lexer.next()` site into a real
 * call + caller-saved-register spill; we want it partial-inlinable at
 * leaf call sites (the EOF/`TSemicolon`/`TIdentifier`
 * fast tails fold into the caller and the bulky switch stays out of line).
 * To make that tractable for LLVM we instead anchor `#[inline(never)]` /
 * `#[cold]` on the *heavy, rare* sub-scanners (`scan_identifier_with_escapes`,
 * `parse_string_literal_inner`, `add_*error`) so this body stays small
 * enough that the partial-inliner extracts a clean cold region instead of
 * splitting the identifier scanner out as its own symbol (the failure mode
 * observed in `build/create-next` profiles that originally motivated the
 * `#[inline(never)]` here). The genuinely hot, tiny scanners
 * (`latin1_identifier_continue_length`, `parse_numeric_literal_or_dot`,
 * `parse_string_literal::<QUOTE>`) stay `#[inline]`/`#[inline(always)]` so
 * they merge *into* this body.
 */
export function next(lexer: Lexer): void {
  lexer.hasNewlineBefore = lexer.end === 0;
  lexer.hasPureCommentBefore = false;
  lexer.prevTokenWasAwaitKeyword = false;
  const contents = lexer.contents;
  loop: for (;;) {
    lexer.start = lexer.end;
    lexer.token = T.TEndOfFile;
    switch (lexer.codePoint) {
      case -1:
        lexer.token = T.TEndOfFile;
        break;
      case ch("#"):
        if (lexer.start === 0 && contents.length > 1 && contents[1] === ch("!")) {
          // "#!/usr/bin/env node"
          lexer.token = T.THashbang;
          for (;;) {
            stepWith(lexer, contents);
            if (lexer.codePoint === ch("\r") || lexer.codePoint === ch("\n") || lexer.isAt(0x2028) || lexer.isAt(0x2029)) break;
            if (lexer.codePoint === -1) break;
          }
          lexer.identifier = raw(lexer);
        } else {
          // "#foo"
          stepWith(lexer, contents);
          if (lexer.isAt(0x5c)) {
            lexer.identifier = scanIdentifierWithEscapes(lexer, IdentifierKind.Private).contents;
          } else {
            if (!isIdentifierStart506(lexer.codePoint)) syntaxError(lexer);
            stepWith(lexer, contents);
            while (isIdentifierContinue507(lexer.codePoint)) stepWith(lexer, contents);
            if (lexer.isAt(0x5c)) {
              lexer.identifier = scanIdentifierWithEscapes(lexer, IdentifierKind.Private).contents;
            } else {
              lexer.identifier = raw(lexer);
            }
          }
          lexer.token = T.TPrivateIdentifier;
          break loop;
        }
        break;
      case ch("\r"):
      case ch("\n"):
      case 0x2028:
      case 0x2029:
        lexer.hasNewlineBefore = true;
        lexer.current = endOfBlanks(contents, lexer.current);
        stepWith(lexer, contents);
        continue;
      case ch("\t"):
      case ch(" "):
        // Consumes the remaining white space at once: an indented line has many of these
        // characters.
        lexer.current = endOfBlanks(contents, lexer.current);
        stepWith(lexer, contents);
        continue;
      case ch("("):
        stepWith(lexer, contents);
        lexer.token = T.TOpenParen;
        break;
      case ch(")"):
        stepWith(lexer, contents);
        lexer.token = T.TCloseParen;
        break;
      case ch("["):
        stepWith(lexer, contents);
        lexer.token = T.TOpenBracket;
        break;
      case ch("]"):
        stepWith(lexer, contents);
        lexer.token = T.TCloseBracket;
        break;
      case ch("{"):
        stepWith(lexer, contents);
        lexer.token = T.TOpenBrace;
        break;
      case ch("}"):
        stepWith(lexer, contents);
        lexer.token = T.TCloseBrace;
        break;
      case ch(","):
        stepWith(lexer, contents);
        lexer.token = T.TComma;
        break;
      case ch(":"):
        stepWith(lexer, contents);
        lexer.token = T.TColon;
        break;
      case ch(";"):
        stepWith(lexer, contents);
        lexer.token = T.TSemicolon;
        break;
      case ch("@"):
        stepWith(lexer, contents);
        if (lexer.jscBuiltinSyntax && isIdentifierStart506(lexer.codePoint)) {
          while (isIdentifierContinue507(lexer.codePoint)) stepWith(lexer, contents);
          lexer.identifier = raw(lexer);
          lexer.token = T.TIdentifier;
        } else {
          lexer.token = T.TAt;
        }
        break;
      case ch("~"):
        stepWith(lexer, contents);
        lexer.token = T.TTilde;
        break;
      case ch("?"):
        // '?' or '?.' or '??' or '??='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("?")) {
          stepWith(lexer, contents);
          if (lexer.codePoint === ch("=")) {
            stepWith(lexer, contents);
            lexer.token = T.TQuestionQuestionEquals;
          } else {
            lexer.token = T.TQuestionQuestion;
          }
        } else if (lexer.codePoint === ch(".")) {
          lexer.token = T.TQuestion;
          const current = lexer.current;
          // Lookahead to disambiguate with 'a?.1:b'
          if (current < contents.length) {
            const c = contents[current];
            if (c < ch("0") || c > ch("9")) {
              stepWith(lexer, contents);
              lexer.token = T.TQuestionDot;
            }
          }
        } else {
          lexer.token = T.TQuestion;
        }
        break;
      case ch("%"):
        // '%' or '%='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TPercentEquals;
        } else {
          lexer.token = T.TPercent;
        }
        break;
      case ch("&"):
        // '&' or '&=' or '&&' or '&&='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TAmpersandEquals;
        } else if (lexer.codePoint === ch("&")) {
          stepWith(lexer, contents);
          if (lexer.codePoint === ch("=")) {
            stepWith(lexer, contents);
            lexer.token = T.TAmpersandAmpersandEquals;
          } else {
            lexer.token = T.TAmpersandAmpersand;
          }
        } else {
          lexer.token = T.TAmpersand;
        }
        break;
      case ch("|"):
        // '|' or '|=' or '||' or '||='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TBarEquals;
        } else if (lexer.codePoint === ch("|")) {
          stepWith(lexer, contents);
          if (lexer.codePoint === ch("=")) {
            stepWith(lexer, contents);
            lexer.token = T.TBarBarEquals;
          } else {
            lexer.token = T.TBarBar;
          }
        } else {
          lexer.token = T.TBar;
        }
        break;
      case ch("^"):
        // '^' or '^='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TCaretEquals;
        } else {
          lexer.token = T.TCaret;
        }
        break;
      case ch("+"):
        // '+' or '+=' or '++'
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TPlusEquals;
        } else if (lexer.codePoint === ch("+")) {
          stepWith(lexer, contents);
          lexer.token = T.TPlusPlus;
        } else {
          lexer.token = T.TPlus;
        }
        break;
      case ch("-"):
        // '+' or '+=' or '++'
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TMinusEquals;
        } else if (lexer.codePoint === ch("-")) {
          stepWith(lexer, contents);
          if (lexer.isAt(0x3e) && lexer.hasNewlineBefore) {
            // Genuinely almost-never taken — kept out of `next()`'s
            // body so it doesn't share I-cache with the hot arms.
            scanLegacyHtmlCloseComment(lexer);
            continue;
          }
          lexer.token = T.TMinusMinus;
        } else {
          lexer.token = T.TMinus;
        }
        break;
      case ch("*"):
        // '*' or '*=' or '**' or '**='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TAsteriskEquals;
        } else if (lexer.codePoint === ch("*")) {
          stepWith(lexer, contents);
          if (lexer.codePoint === ch("=")) {
            stepWith(lexer, contents);
            lexer.token = T.TAsteriskAsteriskEquals;
          } else {
            lexer.token = T.TAsteriskAsterisk;
          }
        } else {
          lexer.token = T.TAsterisk;
        }
        break;
      case ch("/"):
        // '/' or '/=' or '//' or '/* ... */'
        stepWith(lexer, contents);
        switch (lexer.codePoint) {
          case ch("="):
            stepWith(lexer, contents);
            lexer.token = T.TSlashEquals;
            break;
          case ch("/"):
            scanSingleLineComment(lexer);
            scanCommentText(lexer, false);
            continue;
          case ch("*"):
            // The `/* ... */` scan loop + its SIMD skip is pulled
            // out of line so it doesn't bloat the hot ASCII
            // identifier / whitespace / punctuator arms of
            // `next()` (`scan_single_line_comment` is outlined the
            // same way).
            scanMultiLineCommentBody(lexer);
            scanCommentText(lexer, true);
            continue;
          default:
            lexer.token = T.TSlash;
        }
        break;
      case ch("="):
        // '=' or '=>' or '==' or '==='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch(">")) {
          stepWith(lexer, contents);
          lexer.token = T.TEqualsGreaterThan;
        } else if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          if (lexer.codePoint === ch("=")) {
            stepWith(lexer, contents);
            lexer.token = T.TEqualsEqualsEquals;
          } else {
            lexer.token = T.TEqualsEquals;
          }
        } else {
          lexer.token = T.TEquals;
        }
        break;
      case ch("<"):
        // '<' or '<<' or '<=' or '<<=' or '<!--'
        stepWith(lexer, contents);
        switch (lexer.codePoint) {
          case ch("="):
            stepWith(lexer, contents);
            lexer.token = T.TLessThanEquals;
            break;
          case ch("<"):
            stepWith(lexer, contents);
            if (lexer.codePoint === ch("=")) {
              stepWith(lexer, contents);
              lexer.token = T.TLessThanLessThanEquals;
            } else {
              lexer.token = T.TLessThanLessThan;
            }
            break;
          case ch("!"):
            if (isText(peek(lexer, 2), "--")) {
              addUnsupportedSyntaxError(lexer, BYTES_LEGACY_SPACE_HTML_MINUS_LIKE_SPACE_COMMENTS_SPACE_28_22_3c_21_MINUS_MINUS_22_29);
              return;
            }
            lexer.token = T.TLessThan;
            break;
          default:
            lexer.token = T.TLessThan;
        }
        break;
      case ch(">"):
        // '>' or '>>' or '>>>' or '>=' or '>>=' or '>>>='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          lexer.token = T.TGreaterThanEquals;
        } else if (lexer.codePoint === ch(">")) {
          stepWith(lexer, contents);
          if (lexer.codePoint === ch("=")) {
            stepWith(lexer, contents);
            lexer.token = T.TGreaterThanGreaterThanEquals;
          } else if (lexer.codePoint === ch(">")) {
            stepWith(lexer, contents);
            if (lexer.codePoint === ch("=")) {
              stepWith(lexer, contents);
              lexer.token = T.TGreaterThanGreaterThanGreaterThanEquals;
            } else {
              lexer.token = T.TGreaterThanGreaterThanGreaterThan;
            }
          } else {
            lexer.token = T.TGreaterThanGreaterThan;
          }
        } else {
          lexer.token = T.TGreaterThan;
        }
        break;
      case ch("!"):
        // '!' or '!=' or '!=='
        stepWith(lexer, contents);
        if (lexer.codePoint === ch("=")) {
          stepWith(lexer, contents);
          if (lexer.codePoint === ch("=")) {
            stepWith(lexer, contents);
            lexer.token = T.TExclamationEqualsEquals;
          } else {
            lexer.token = T.TExclamationEquals;
          }
        } else {
          lexer.token = T.TExclamation;
        }
        break;
      case ch("'"):
        lexerParseStringLiteral(39, lexer);
        break;
      case ch('"'):
        lexerParseStringLiteral(34, lexer);
        break;
      case ch("`"):
        lexerParseStringLiteral(96, lexer);
        break;
      default:
        if (
          lexer.codePoint === ch("_") ||
          lexer.codePoint === ch("$") ||
          (lexer.codePoint >= ch("a") && lexer.codePoint <= ch("z")) ||
          (lexer.codePoint >= ch("A") && lexer.codePoint <= ch("Z"))
        ) {
          lexer.current = endOfAsciiName(contents, lexer.current);
          stepWith(lexer, contents);
          if (lexer.codePoint >= 0x80) while (isIdentifierContinue507(lexer.codePoint)) stepWith(lexer, contents);
          if (!lexer.isAt(0x5c)) {
            // this code is so hot that if you save lexer.raw() into a temporary variable
            // it shows up in profiling
            lexer.identifier = raw(lexer);
            lexer.token = tokenOfName(lexer.keywords, contents, lexer.start, lexer.identifier);
          } else {
            const scanResult = scanIdentifierWithEscapes(lexer, IdentifierKind.Normal);
            lexer.identifier = scanResult.contents;
            lexer.token = scanResult.token;
          }
        } else if (lexer.codePoint === ch("\\")) {
          const scanResult = scanIdentifierWithEscapes(lexer, IdentifierKind.Normal);
          lexer.identifier = scanResult.contents;
          lexer.token = scanResult.token;
        } else if (lexer.codePoint === ch(".") && lexer.current < contents.length && contents[lexer.current] > ch("9")) {
          stepWith(lexer, contents);
          lexer.token = T.TDot;
        } else if (lexer.codePoint === ch(".") || (lexer.codePoint >= ch("0") && lexer.codePoint <= ch("9"))) {
          parseNumericLiteralOrDot(lexer, contents);
        } else {
          // Check for unusual whitespace characters
          if (isWhitespace(lexer.codePoint)) {
            stepWith(lexer, contents);
            continue;
          }
          if (isIdentifierStart506(lexer.codePoint)) {
            stepWith(lexer, contents);
            while (isIdentifierContinue507(lexer.codePoint)) stepWith(lexer, contents);
            if (lexer.isAt(0x5c)) {
              const scanResult = scanIdentifierWithEscapes(lexer, IdentifierKind.Normal);
              lexer.identifier = scanResult.contents;
              lexer.token = scanResult.token;
            } else {
              lexer.token = T.TIdentifier;
              lexer.identifier = raw(lexer);
            }
            break loop;
          }
          lexer.end = lexer.current;
          lexer.token = T.TSyntaxError;
          // Mirror the `next_inside_jsx_element` fix (#30959): advance
          // `code_point`/`current` past the bad byte so a subsequent
          // recovery `next()` dispatches on the *following* byte rather
          // than re-dispatching on the still-in-`code_point` bad byte.
          // In the main lexer the byte that falls through to this arm
          // is invalid in main-lexer context too, so re-dispatch
          // currently stays in `TSyntaxError` and the duplicate-scope
          // panic isn't reachable — but keeping the `current > end`
          // invariant consistent across both dispatch tables means
          // future recovery code doesn't have to reason about one arm
          // that leaves the lexer with `current == end`. `end` was
          // already advanced above, so the error range `[start, end)`
          // is unchanged.
          stepWith(lexer, contents);
        }
    }
    return;
  }
}

export function expected(lexer: Lexer, token: T): void {
  "use cold";
  if (lexer.isLogDisabled) throw new ThrownFailure(Failure.Backtrack);
  if (tokenToStringGet(token).length !== 0) {
    expectedString(lexer, tokenToStringGet(token));
    return;
  }
  unexpected(lexer);
}

export function unexpected(lexer: Lexer): void {
  "use cold";
  let found: Bytes;
  block: {
    lexer.start = Math.min(lexer.start, lexer.end);
    let it2: string;
    if (lexer.start === lexer.contents.length) {
      found = BYTES_END_SPACE_OF_SPACE_FILE;
      break block;
    }
    found = raw(lexer);
    break block;
    found = bytesOf(it2);
  }
  const it2 = range(lexer);
  addLexerError(lexer, it2.loc, it2.len, `Unexpected ${display(found)}`);
}

export function raw(lexer: Lexer): Bytes {
  "use inline";
  return lexer.contents.subarray(lexer.start, lexer.end);
}

export function isContextualKeyword(lexer: Lexer, keyword: Bytes): boolean {
  return lexer.is(T.TIdentifier) && isSame(raw(lexer), keyword);
}

export function expectedString(lexer: Lexer, text: Uint8Array): void {
  "use cold";
  if (lexer.prevTokenWasAwaitKeyword) {
    const notes: MsgData[] = [new MsgData("", null)];
    if (lexer.fnOrArrowStartLoc !== -1)
      notes[0] = new MsgData(
        'Consider adding the "async" keyword here',
        Location.initOrNull(lexer.source, rangeOfIdentifier503(lexer.source, lexer.fnOrArrowStartLoc)),
      );
    const notesPtrEnd = lexer.fnOrArrowStartLoc !== -1 ? 1 : 0;
    addRangeErrorWithNotes(lexer, range(lexer), '"await" can only be used inside an "async" function', notes.slice(0, notesPtrEnd));
    return;
  }
  if (lexer.contents.length !== lexer.start) {
    const it = range(lexer);
    addLexerError(lexer, it.loc, it.len, `Expected ${display(text)} but found "${display(raw(lexer))}"`);
    return;
  }
  const it = range(lexer);
  addLexerError(lexer, it.loc, it.len, `Expected ${display(text)} but found end of file`);
}

function scanCommentText(lexer: Lexer, forPragma: boolean): void {
  const text = lexer.contents.subarray(lexer.start, lexer.end);
  const hasLegalAnnotation = text.length > 2 && text[2] === ch("!");
  const isMultilineComment = text.length > 1 && text[1] === ch("*");
  if (lexer.trackComments) {
    // Save the original comment text so we can subtract comments from the
    // character frequency analysis used by symbol minification
    lexer.allComments.push(range(lexer));
  }
  // Omit the trailing "*/" from the checks below
  const endCommentText = isMultilineComment ? text.length - 2 : text.length;
  if (hasLegalAnnotation || lexer.preserveAllCommentsBefore) {
    if (isMultilineComment) {
    }
    lexer.commentsToPreserveBefore.push(new Comment(loc(lexer), text));
  }
  if (!forPragma) return;
  let rest: Bytes = text.subarray(0, endCommentText);
  for (;;) {
    const i = indexOfAny(rest, "@#");
    if (i < 0) break;
    const c = rest[i];
    rest = rest.subarray(Math.min(i + 1, rest.length));
    if (c === ch("@") || c === ch("#")) {
      const chunk = rest;
      const offset = scanPragma(lexer, lexer.start + i + (text.length - rest.length), chunk, CommentKind.MultiLine, PureAnnotation.Allow);
      rest = rest.subarray(Math.min(offset, rest.length));
    }
  }
}

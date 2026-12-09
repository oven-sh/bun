import { ch } from "dough";
import { NOTHING, bytesOf, display, isScalar, kept, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { indexOfNewlineOrNonAsciiOrHashOrAt } from "../rust/search.ts";
import { Vec16 } from "../rust/vectors.ts";
import { ThrownFailure, attemptFailure } from "./base/failure.ts";
import { Log } from "./base/log.ts";
import { addLexerError, addSyntaxError, syntaxError } from "./by-hand.ts";
import { isAllWhitespace, isWhitespace, kept16, startsWithWord, toUtf8 } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { SOURCE_RANGE_NONE, Source, SourceRange } from "./ast.ts";
import { EString } from "./ast-e-2.ts";
import { JSXPragma, Lexer, StringLiteralRawKind, decodeEscapeSequences } from "./parser-lexer.ts";
import { remaining, step, stepWith } from "./parser-lexer-2.ts";
import { expected, raw } from "./parser-lexer-3.ts";
import {
  CommentKind,
  PureAnnotation,
  fixWhitespaceAndDecodeJsxEntities,
  isIdentifierContinue507,
  isIdentifierStart506,
  scan,
  scanRegExpValidateAndStep,
  scanSourceMappingUrlValue,
  skipToInterestingCharacterInMultilineComment,
} from "./parser-lexer-5.ts";
import { lexer } from "./parser-p.ts";
import { Span } from "./ast-nodes.ts";

const BYTES_JSX = bytesOf("jsx");
const BYTES_JSXFRAG = bytesOf("jsxFrag");
const BYTES_JSXRUNTIME = bytesOf("jsxRuntime");
const BYTES_JSXIMPORTSOURCE = bytesOf("jsxImportSource");

/**
 * Scans the body of a `/* ... * /` block comment, starting with
 * `self.code_point` positioned on the `*` of the opening `/*`. On a
 * successful close (`* /`) it returns with the iterator just past the `/`.
 *
 * PERF: pulled out of `next()` (which is the single largest non-JSC symbol)
 * so the multi-line body + its SIMD skip don't share I-cache with the hot
 * ASCII identifier / whitespace / punctuator arms. `#[inline(never)]`
 * (not `#[cold]`) because block comments, while rare per-token, are common
 * enough in real source that we don't want the branch pessimized.
 */
export function scanMultiLineCommentBody(lexer: Lexer): void {
  "use noinline";
  const contents = lexer.contents;
  // Consume the `*` of the opening `/*`.
  stepWith(lexer, contents);
  for (;;) {
    switch (lexer.codePoint) {
      case ch("*"):
        stepWith(lexer, contents);
        if (lexer.isAt(0x2f)) {
          stepWith(lexer, contents);
          return;
        }
        break;
      case ch("\r"):
      case ch("\n"):
      case 0x2028:
      case 0x2029:
        stepWith(lexer, contents);
        lexer.hasNewlineBefore = true;
        break;
      case -1:
        lexer.start = lexer.end;
        addSyntaxError(lexer, lexer.start, 'Expected "*/" to terminate multi-line comment');
        break;
      default:
        if (lexer.codePoint < 128) {
          const remainder = contents.subarray(lexer.current);
          if (remainder.length > 0) {
            lexer.current += skipToInterestingCharacterInMultilineComment(remainder);
            lexer.end = Math.max(lexer.current - 1, 0);
            stepWith(lexer, contents);
            continue;
          }
        }
        stepWith(lexer, contents);
    }
  }
}

/**
 * Handles the legacy `-->` HTML single-line close comment: emits the
 * warning and consumes the rest of the line. Entered with `self.code_point`
 * on the `>` of `-->`.
 *
 * PERF: this is essentially never taken in real code — keep it fully out of
 * `next()`'s body so it never costs the hot arms any I-cache.
 */
export function scanLegacyHtmlCloseComment(lexer: Lexer): void {
  "use cold";
  // Consume the `>` of `-->`.
  step(lexer);
  lexer.log.warning(lexer.source, range(lexer), 'Treating "-->" as the start of a legacy HTML single-line comment');
  for (;;) {
    if (lexer.codePoint === ch("\r") || lexer.codePoint === ch("\n") || lexer.isAt(0x2028) || lexer.isAt(0x2029) || lexer.codePoint === -1)
      return;
    step(lexer);
  }
}

/**
 * This scans a "// comment" in a single pass over the input.
 *
 * PERF: outlined for the same reason as `scan_multi_line_comment_body` —
 * keep the SIMD newline scan, arena allocation, and pragma scanning out of
 * `next()`'s hot ASCII arms. `#[inline(never)]` (not `#[cold]`) because
 * `//` comments are common enough that we don't want the branch pessimized.
 */
export function scanSingleLineComment(lexer: Lexer): void {
  "use noinline";
  const contents = lexer.contents;
  // Only the first `#` / `@` of a `//` comment can start a `__PURE__` annotation.
  let firstMarker: boolean = true;
  for (;;) {
    const relativeIndex = indexOfNewlineOrNonAsciiOrHashOrAt(contents.subarray(lexer.current));
    if (relativeIndex >= 0) {
      const absoluteIndex = lexer.current + relativeIndex;
      lexer.current = absoluteIndex;
      stepWith(lexer, contents);
      switch (lexer.codePoint) {
        case ch("\r"):
        case ch("\n"):
        case 0x2028:
        case 0x2029:
          // Is it a line terminator?
          // Found the end of the comment line.
          return;
        case -1:
          return;
        case ch("#"):
        case ch("@"): {
          const pragmaTriggerPos = lexer.end;
          const pure: PureAnnotation =
            firstMarker && isAllWhitespace(contents.subarray(lexer.start + 2, pragmaTriggerPos))
              ? PureAnnotation.Allow
              : PureAnnotation.Ignore;
          firstMarker = false;
          const chunk = remaining(lexer);
          lexer.current += scanPragma(lexer, pragmaTriggerPos, chunk, CommentKind.SingleLine, pure);
          continue;
        }
        default:
          // Non-ASCII (but not LS/PS), etc. Treat as normal comment char.
          // The character was consumed by step(). Let the outer loop continue.
          continue;
      }
    }
    // Highway found nothing until EOF
    // Consume the rest of the line.
    lexer.end = contents.length;
    lexer.current = contents.length;
    lexer.codePoint = -1;
    return;
  }
}

/**
 * Scans the string for a pragma.
 * offset is used when there's an issue with the JSX pragma later on.
 * Returns the byte length to advance by if found, otherwise 0.
 */
export function scanPragma(lexer: Lexer, offsetForErrors: usize, chunk: Bytes, comment: CommentKind, pure: PureAnnotation): usize {
  // A `//` comment ends at the line break, so a pragma argument stops there.
  const allowNewline = comment === CommentKind.SingleLine;
  if (pure === PureAnnotation.Allow && !lexer.hasPureCommentBefore) {
    if (startsWithWord(chunk, "__PURE__")) {
      lexer.hasPureCommentBefore = true;
      return 8;
    }
  }
  if (startsWithWord(chunk, "jsx")) {
    const span = scan(lexer.start + offsetForErrors, BYTES_JSX, chunk, allowNewline);
    if (span !== null) {
      lexer.jsxPragma.jsx = span;
      return 3 + (span.range.len > 0 ? span.range.len : 0);
    }
  } else if (startsWithWord(chunk, "jsxFrag")) {
    const span = scan(lexer.start + offsetForErrors, BYTES_JSXFRAG, chunk, allowNewline);
    if (span !== null) {
      lexer.jsxPragma.jsxFrag = span;
      return 7 + (span.range.len > 0 ? span.range.len : 0);
    }
  } else if (startsWithWord(chunk, "jsxRuntime")) {
    const span = scan(lexer.start + offsetForErrors, BYTES_JSXRUNTIME, chunk, allowNewline);
    if (span !== null) {
      lexer.jsxPragma.jsxRuntime = span;
      return 10 + (span.range.len > 0 ? span.range.len : 0);
    }
  } else if (startsWithWord(chunk, "jsxImportSource")) {
    const span = scan(lexer.start + offsetForErrors, BYTES_JSXIMPORTSOURCE, chunk, allowNewline);
    if (span !== null) {
      lexer.jsxPragma.jsxImportSource = span;
      return 15 + (span.range.len > 0 ? span.range.len : 0);
    }
  } else if (chunk.length > 18 && startsWithText(chunk, " sourceMappingURL=")) {
    // Check includes space for prefix
    const start = lexer.start;
    const sourceMappingUrl = new Ref<Span | null>(lexer.sourceMappingUrl);
    const sourceMappingUrlValue = scanSourceMappingUrlValue(start, offsetForErrors, chunk, sourceMappingUrl);
    lexer.sourceMappingUrl = sourceMappingUrl.value;
    return sourceMappingUrlValue;
  }
  return 0;
}

export function range(lexer: Lexer): SourceRange {
  return new SourceRange(lexer.start | 0, (lexer.end - lexer.start) | 0);
}

/**
 * `log` is *not* tied to `'a`: the lexer stores it as `NonNull<Log>` (see
 * the `log` field doc) and the caller must keep the pointee alive for the
 * lexer's lifetime. The looser bound lets `'a` (which `Ast<'a>` borrows
 * through `arena`) outlive a stack-local scratch log.
 */
export function initWithoutReading(log: Log, source: Source): Lexer {
  // Deref `Cow<'static,[u8]>` once; the resulting `&[u8]` borrows
  // `*source` (lifetime `'a`) regardless of Cow arm, so it is sound to
  // cache for the lexer's lifetime.
  const contents = source.contents;
  return new Lexer(
    log,
    source,
    contents,
    0,
    0,
    0,
    0,
    SOURCE_RANGE_NONE,
    T.TEndOfFile,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    [],
    -1,
    NOTHING,
    JSXPragma.initial(),
    null,
    0,
    false,
    -1,
    false,
    -1,
    null,
    { kind: StringLiteralRawKind.Ascii, value: NOTHING },
    0,
    new Vec16(),
    false,
    false,
    [],
  );
}

export function toEString(lexer: Lexer): EString {
  const stringLiteralRaw = lexer.stringLiteralRaw;
  if (stringLiteralRaw.kind === StringLiteralRawKind.Ascii) {
    const raw = stringLiteralRaw.value;
    return EString.init(raw);
  }
  if (stringLiteralRaw.kind === StringLiteralRawKind.Utf16) {
    const utf16 = stringLiteralRaw.value;
    return EString.wide(utf16);
  }
  const raw2 = stringLiteralRaw.value;
  const tmp = lexer.tempBufferU16;
  lexer.tempBufferU16 = new Vec16();
  tmp.reserve(raw2.length);
  // `raw` starts one byte after the opening
  // quote/backtick (see `base` in `parse_string_literal`); pass the
  // content-start offset so `start + iter.i` inside the decoder
  // lines up with absolute positions in the source.
  const res = attemptFailure(() => decodeEscapeSequences(lexer, lexer.stringLiteralStart + 1, raw2, tmp));
  if (res instanceof ThrownFailure) {
    const e = res.error;
    tmp.truncate(0);
    lexer.tempBufferU16 = tmp;
    throw new ThrownFailure(e);
  }
  const found = tmp.view().findIndex(c => c > 127);
  const firstNonAscii = found >= 0 ? found : null;
  // prefer to store an ascii e.string rather than a utf-16 one. ascii takes less memory, and `+` folding is not yet supported on utf-16.
  let out: EString;
  if (firstNonAscii !== null) {
    const dup = kept16(tmp.view());
    out = EString.wide(dup);
  } else {
    const result = new Uint8Array(tmp.length);
    result.set(tmp.view());
    out = EString.init(result);
  }
  tmp.truncate(0);
  lexer.tempBufferU16 = tmp;
  return out;
}

export function toUtf8EString(lexer: Lexer): EString {
  const res = toEString(lexer);
  res.toUtf8();
  return res;
}

export function scanRegExp(lexer: Lexer): void {
  lexer.regexFlagsStart = null;
  for (;;) {
    if (lexer.codePoint === ch("/")) {
      step(lexer);
      let hasSetFlagsStart: boolean = false;
      let flags: i32 = 0;
      while (isIdentifierContinue507(lexer.codePoint)) {
        if (
          lexer.codePoint === ch("d") ||
          lexer.codePoint === ch("g") ||
          lexer.codePoint === ch("i") ||
          lexer.codePoint === ch("m") ||
          lexer.codePoint === ch("s") ||
          lexer.codePoint === ch("u") ||
          lexer.codePoint === ch("y") ||
          lexer.codePoint === ch("v")
        ) {
          if (!hasSetFlagsStart) {
            lexer.regexFlagsStart = (lexer.end - lexer.start) & 0xffff;
            hasSetFlagsStart = true;
          }
          const flag = MAX_FLAG - lexer.codePoint;
          if (((flags >> flag) & 1) !== 0)
            addLexerError(
              lexer,
              lexer.current,
              0,
              `Duplicate flag "${String.fromCodePoint(isScalar(lexer.codePoint >>> 0) ? lexer.codePoint >>> 0 : 0xfffd)}" in regular expression`,
            );
          flags = flags | (1 << flag);
          step(lexer);
        } else {
          addLexerError(
            lexer,
            lexer.current,
            0,
            `Invalid flag "${String.fromCodePoint(isScalar(lexer.codePoint >>> 0) ? lexer.codePoint >>> 0 : 0xfffd)}" in regular expression`,
          );
          step(lexer);
        }
      }
      return;
    }
    if (lexer.codePoint === ch("[")) {
      step(lexer);
      while (!lexer.isAt(0x5d)) scanRegExpValidateAndStep(lexer);
      step(lexer);
    } else {
      scanRegExpValidateAndStep(lexer);
    }
  }
}

const MAX_FLAG = ch("y");

export function utf16ToString(lexer: Lexer, js: Lasting<Uint16Array>): Bytes {
  // Transcode into a temporary Vec and dupe into the arena.
  const owned = toUtf8(js);
  return kept(owned.view());
}

export function nextInsideJsxElement(lexer: Lexer): void {
  lexer.hasNewlineBefore = false;
  loop: for (;;) {
    lexer.start = lexer.end;
    lexer.token = T.TEndOfFile;
    switch (lexer.codePoint) {
      case -1:
        lexer.token = T.TEndOfFile;
        break;
      case ch("\r"):
      case ch("\n"):
      case 0x2028:
      case 0x2029:
        step(lexer);
        lexer.hasNewlineBefore = true;
        continue;
      case ch("\t"):
      case ch(" "):
        step(lexer);
        continue;
      case ch("."):
        step(lexer);
        lexer.token = T.TDot;
        break;
      case ch("="):
        step(lexer);
        lexer.token = T.TEquals;
        break;
      case ch("{"):
        step(lexer);
        lexer.token = T.TOpenBrace;
        break;
      case ch("}"):
        step(lexer);
        lexer.token = T.TCloseBrace;
        break;
      case ch("<"):
        step(lexer);
        lexer.token = T.TLessThan;
        break;
      case ch(">"):
        step(lexer);
        lexer.token = T.TGreaterThan;
        break;
      case ch("/"):
        // '/' or '//' or '/* ... */'
        step(lexer);
        if (lexer.codePoint === ch("/")) {
          for (;;) {
            step(lexer);
            if (lexer.codePoint === ch("\r") || lexer.codePoint === ch("\n") || lexer.isAt(0x2028) || lexer.isAt(0x2029)) break;
            if (lexer.codePoint === -1) break;
          }
          continue;
        }
        if (lexer.codePoint === ch("*")) {
          step(lexer);
          multiLineComment: for (;;) {
            switch (lexer.codePoint) {
              case ch("*"):
                step(lexer);
                if (lexer.isAt(0x2f)) {
                  step(lexer);
                  break multiLineComment;
                }
                break;
              case ch("\r"):
              case ch("\n"):
              case 0x2028:
              case 0x2029:
                step(lexer);
                lexer.hasNewlineBefore = true;
                break;
              case -1:
                lexer.start = lexer.end;
                addSyntaxError(lexer, lexer.start, 'Expected "*/" to terminate multi-line comment');
                break;
              default:
                step(lexer);
            }
          }
          continue;
        }
        lexer.token = T.TSlash;
        break;
      case ch("'"):
        step(lexer);
        parseJsxStringLiteral(39, lexer);
        break;
      case ch('"'):
        step(lexer);
        parseJsxStringLiteral(34, lexer);
        break;
      default:
        if (isWhitespace(lexer.codePoint)) {
          step(lexer);
          continue;
        }
        if (isIdentifierStart506(lexer.codePoint)) {
          step(lexer);
          while (isIdentifierContinue507(lexer.codePoint) || lexer.isAt(0x2d)) step(lexer);
          // Parse JSX namespaces. These are not supported by React or TypeScript
          // but someone using JSX syntax in more obscure ways may find a use for
          // them. A namespaced name is just always turned into a string so you
          // can't use this feature to reference JavaScript identifiers.
          if (lexer.isAt(0x3a)) {
            step(lexer);
            if (isIdentifierStart506(lexer.codePoint)) {
              while (isIdentifierContinue507(lexer.codePoint) || lexer.isAt(0x2d)) step(lexer);
            } else {
              addSyntaxError(lexer, range(lexer).endI(), `Expected identifier after "${display(raw(lexer))}" in namespaced JSX name`);
            }
          }
          lexer.identifier = raw(lexer);
          lexer.token = T.TIdentifier;
          break loop;
        }
        lexer.end = lexer.current;
        lexer.token = T.TSyntaxError;
        // Advance `code_point`/`current` past the bad byte so that a
        // subsequent recovery `next()` (e.g. via `expect(...)` inside
        // `parse_jsx_prop_value_identifier`) dispatches on the *following*
        // byte instead of re-dispatching on the still-in-`code_point` bad
        // byte. Without this step the recovery `next()` synthesises a
        // zero-length token at the offset of the next byte, and the byte
        // after that then gets tokenised a second time at the same
        // `start` — the parser pushes two `FunctionArgs` scopes at that
        // offset in `parse_paren_expr` and trips the strict-monotonicity
        // debug assertion in `push_scope_for_parse_pass` (see #30959).
        // `end` was already advanced above, so the step below only moves
        // `current`/`code_point` forward and leaves the error range
        // `[start, end)` intact.
        step(lexer);
    }
    return;
  }
}

function parseJsxStringLiteral<QUOTE extends Exact<u8>>(quote: QUOTE, lexer: Lexer): void {
  let backslash: SourceRange = SOURCE_RANGE_NONE;
  let needsDecode: boolean = false;
  stringLiteral: for (;;) {
    switch (lexer.codePoint) {
      case -1:
        syntaxError(lexer);
        break;
      case ch("&"):
        needsDecode = true;
        step(lexer);
        break;
      case ch("\\"): {
        backslash = new SourceRange(lexer.end, 1);
        step(lexer);
        // JSX string literals do not support escaping
        // They're "pre" escaped
        const c = lexer.codePoint;
        if (c === 0x75 || c === 0x0c || c === 0 || c === 0x09 || c === 0x0b || c === 0x08) needsDecode = true;
        continue;
      }
      default: {
        const c = lexer.codePoint;
        if (c === quote) {
          if (backslash.len > 0) {
            backslash = backslash.withLen(backslash.len + 1);
            lexer.previousBackslashQuoteInJsx = backslash;
          }
          step(lexer);
          break stringLiteral;
        }
        // Non-ASCII strings need the slow path
        if (lexer.codePoint >= 0x80) needsDecode = true;
        step(lexer);
      }
    }
    backslash = SOURCE_RANGE_NONE;
  }
  lexer.token = T.TStringLiteral;
  const rawContentSlice = lexer.contents.subarray(lexer.start + 1, lexer.end - 1);
  if (needsDecode) {
    const tmp = lexer.tempBufferU16;
    lexer.tempBufferU16 = new Vec16();
    tmp.reserve(rawContentSlice.length);
    const res = attemptFailure(() => fixWhitespaceAndDecodeJsxEntities(lexer, rawContentSlice, tmp));
    if (res instanceof ThrownFailure) {
      const e = res.error;
      tmp.truncate(0);
      lexer.tempBufferU16 = tmp;
      throw new ThrownFailure(e);
    }
    lexer.stringLiteralRaw = { kind: StringLiteralRawKind.Utf16, value: kept16(tmp.view()) };
    tmp.truncate(0);
    lexer.tempBufferU16 = tmp;
  } else {
    lexer.stringLiteralRaw = { kind: StringLiteralRawKind.Ascii, value: rawContentSlice };
  }
}

export function expectJsxElementChild(lexer: Lexer, token: T): void {
  if (lexer.token !== token) expected(lexer, token);
  nextJsxElementChild(lexer);
}

export function nextJsxElementChild(lexer: Lexer): void {
  lexer.hasNewlineBefore = false;
  const originalStart = lexer.end;
  for (;;) {
    lexer.start = lexer.end;
    lexer.token = T.TEndOfFile;
    switch (lexer.codePoint) {
      case -1:
        lexer.token = T.TEndOfFile;
        break;
      case ch("{"):
        step(lexer);
        lexer.token = T.TOpenBrace;
        break;
      case ch("<"):
        step(lexer);
        lexer.token = T.TLessThan;
        break;
      default: {
        let needsFixing: boolean = false;
        stringLiteral: for (;;) {
          switch (lexer.codePoint) {
            case -1:
              syntaxError(lexer);
              break;
            case ch("&"):
            case ch("\r"):
            case ch("\n"):
            case 0x2028:
            case 0x2029:
              needsFixing = true;
              step(lexer);
              break;
            case ch("{"):
            case ch("<"):
              break stringLiteral;
            default:
              // Non-ASCII strings need the slow path
              needsFixing = needsFixing || lexer.codePoint >= 0x80;
              step(lexer);
          }
        }
        lexer.token = T.TStringLiteral;
        const rawContentSlice = lexer.contents.subarray(originalStart, lexer.end);
        if (needsFixing) {
          const tmp = lexer.tempBufferU16;
          lexer.tempBufferU16 = new Vec16();
          tmp.reserve(rawContentSlice.length);
          const res = attemptFailure(() => fixWhitespaceAndDecodeJsxEntities(lexer, rawContentSlice, tmp));
          if (res instanceof ThrownFailure) {
            const e = res.error;
            tmp.truncate(0);
            lexer.tempBufferU16 = tmp;
            throw new ThrownFailure(e);
          }
          lexer.stringLiteralRaw = { kind: StringLiteralRawKind.Utf16, value: kept16(tmp.view()) };
          const wasEmpty = tmp.length === 0;
          tmp.truncate(0);
          lexer.tempBufferU16 = tmp;
          if (wasEmpty) {
            lexer.hasNewlineBefore = true;
            continue;
          }
        } else {
          lexer.stringLiteralRaw = { kind: StringLiteralRawKind.Ascii, value: rawContentSlice };
        }
      }
    }
    break;
  }
}

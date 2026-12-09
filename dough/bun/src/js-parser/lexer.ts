"use on demand";
import { Buf, utf8Of } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiBlank, isSame, isText, startsWithText } from "../../rust/bytes.ts";
import { Ref, failureOf, unreachable } from "../../rust/core.ts";
import { Formatter, displayed } from "../../rust/formatting.ts";
import {
  asUtf8,
  indexOfInterestingCharacterInMultilineComment,
  indexOfInterestingCharacterInStringLiteral,
  indexOfNewlineOrNonAsciiOrHashOrAt,
} from "../../rust/highway.ts";
import { fromU32, saturatingMulI64 } from "../../rust/integers.ts";
import { type Aim, Ptr } from "../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, i64, int, letters, subarray, wrapI64 } from "dough";
import type { EString } from "../ast/e.ts";
import { Comment } from "../ast/g.ts";
import {
  Data,
  LOC_EMPTY,
  type Loc,
  type Log,
  RANGE_NONE,
  Range,
  type Source,
  addDefaultError_Lexer,
  addError,
  addRangeError,
  addSyntaxError,
  locEql,
  locIsEmpty,
  locToUsize,
  rangeData,
  syntaxError_Lexer,
  usize2loc,
} from "../ast/index.ts";
import { T, TOKEN_TO_STRING, jsxentityGet, keyword } from "../ast/lexer-tables.ts";
import { Span } from "../ast/nodes.ts";
import { IS_NATIVE } from "../bun-core/env.ts";
import { ParseIntError, RadixInteger, ThrownParseIntError, hexDigitValueU32, parseInt } from "../bun-core/fmt.ts";
import { pushCodepointUtf16 } from "../bun-core/index.ts";
import { isIdentifier, isIdentifierPart, isIdentifierStart as stringIdentifierIsIdentifierStart } from "../bun-core/string/identifier.ts";
import {
  Cursor,
  NewCodePointIterator,
  UNICODE_REPLACEMENT,
  contains,
  hasPrefixComptime,
  hasPrefixWithWordBoundary,
  immutableIndexOfChar,
  immutableIndexOfSpaceOrNewlineOrNonAscii,
  indexOf,
  indexOfAny,
  isAllWhitespace,
  nextCodepointMultibyte,
  peekNCodepointsWtf8,
  toUtf8AllocWithType,
} from "../bun-core/string/immutable.ts";
import { isWhitespace } from "../bun-core/string/index.ts";
import { integerBitSetInitEmpty, integerBitSetIsSet, integerBitSetSet } from "../collections/bit-set.ts";
import { i32TryFromTryFrom, i32TryFromWide } from "../common/answers.ts";
import { ThrownInvalidCharacter } from "../common/records.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillDefault_U8 } from "../model/alloc/mimalloc-arena.ts";
import { fmtParseDouble } from "../model/core/fmt.ts";
import { toEString } from "../model/js-parser/lexer.ts";

const TREATING_AS_THE: Bytes = letters('Treating "-->" as the start of a legacy HTML single-line comment');

const TOKEN_TO_STRING_AT_HAND: Inline<Lasting<Bytes[]>, 107> = TOKEN_TO_STRING.slice();

class ToPrevErrorLocOfLexer extends Ptr<i32> {
  constructor(private readonly it: Pinned<Lexer>) {
    super();
  }

  get(): i32 {
    return this.it.prevErrorLoc;
  }

  set(x: i32): void {
    this.it.prevErrorLoc = x;
  }
}

export function errorFmt(self: JsParserLexerError, f: Formatter): true | null {
  "use inline";
  f.add(FromFrom(self));
  return true;
}

function tokenToStringGet(token: T): Bytes {
  return TOKEN_TO_STRING_AT_HAND[token];
}

class JSXPragma implements Value {
  constructor(
    public _jsx: Span,
    public _jsxFrag: Span,
    public _jsxRuntime: Span,
    public _jsxImportSource: Span,
  ) {}

  copy(): JSXPragma {
    return new JSXPragma(this._jsx, this._jsxFrag, this._jsxRuntime, this._jsxImportSource);
  }

  become(this: Pinned<JSXPragma>, other: JSXPragma): void {
    this._jsx = other._jsx;
    this._jsxFrag = other._jsxFrag;
    this._jsxRuntime = other._jsxRuntime;
    this._jsxImportSource = other._jsxImportSource;
  }

  static default(): JSXPragma {
    "use inline";
    return new JSXPragma(
      /* _jsx */ Span.default(),
      /* _jsxFrag */ Span.default(),
      /* _jsxRuntime */ Span.default(),
      /* _jsxImportSource */ Span.default(),
    );
  }

  jsx(this: Pinned<JSXPragma>): Span | null {
    "use inline";
    if (this._jsx.text.length > 0) return this._jsx;
    return null;
  }

  jsxFrag(this: Pinned<JSXPragma>): Span | null {
    "use inline";
    if (this._jsxFrag.text.length > 0) return this._jsxFrag;
    return null;
  }

  jsxRuntime(this: Pinned<JSXPragma>): Span | null {
    "use inline";
    if (this._jsxRuntime.text.length > 0) return this._jsxRuntime;
    return null;
  }

  jsxImportSource(this: Pinned<JSXPragma>): Span | null {
    "use inline";
    if (this._jsxImportSource.text.length > 0) return this._jsxImportSource;
    return null;
  }
}

export function FromFrom(error: JsParserLexerError): string {
  "use inline";
  switch (error) {
    case JsParserLexerError.UTF8Fail:
      return "UTF8Fail";
    case JsParserLexerError.OutOfMemory:
      return "OutOfMemory";
    case JsParserLexerError.SyntaxError:
      return "SyntaxError";
    case JsParserLexerError.UnexpectedSyntax:
      return "UnexpectedSyntax";
    case JsParserLexerError.ParserError:
      return "ParserError";
    default:
      return "Backtrack";
  }
}

export const enum JsParserLexerError {
  UTF8Fail,
  OutOfMemory,
  SyntaxError,
  UnexpectedSyntax,
  ParserError,
  Backtrack,
}

/** The current string literal, before `toEString`. */
export const enum StringLiteralRawKind {
  /** ASCII source text without escapes. */
  Ascii,
  /** Already decoded into the arena. */
  Utf16,
  /** Source text with escapes (ie '\n') still to be converted to their values (ie 0x0A). */
  NeedsDecode,
}
export type StringLiteralRaw =
  | { readonly kind: StringLiteralRawKind.Ascii; readonly value: Bytes }
  | { readonly kind: StringLiteralRawKind.Utf16; readonly value: Lasting<u16[]> }
  | { readonly kind: StringLiteralRawKind.NeedsDecode; readonly value: Bytes };

/** `packed struct(u8) { suffix_len: u2, needs_decode: bool, _padding: u5 = 0 }` */
type InnerStringLiteral = u8;

function newInnerStringLiteral(suffixLen: u8, needsDecode: boolean): InnerStringLiteral {
  "use inline";
  return (suffixLen & 3) | (bitOf(needsDecode) << 2);
}

function innerStringLiteralSuffixLen(self: InnerStringLiteral): u8 {
  return self & 3;
}

function innerStringLiteralNeedsDecode(self: InnerStringLiteral): boolean {
  "use inline";
  return ((self >> 2) & 1) !== 0;
}

const enum IdentifierKind {
  Normal,
  Private,
}

class ScanResult implements Value {
  constructor(
    readonly token: T,
    readonly contents: Bytes,
  ) {}

  withContents(value: Bytes): ScanResult {
    "use inline";
    return new ScanResult(this.token, value);
  }

  withToken(value: T): ScanResult {
    "use inline";
    return new ScanResult(value, this.contents);
  }
}

/**
 * POD snapshot of all backtrack-relevant lexer state.
 *
 * Backtracking can't snapshot the lexer with a full struct copy because
 * `Lexer` owns heap-backed buffers and a `Log` pointer. Instead, callers do:
 *
 * ```ignore
 * let snap = p.lexer.snapshot();
 * /* speculative parse * /
 * p.lexer.restore(&snap);
 * ```
 *
 * This struct is `Copy` and intentionally excludes `log`, `source`, `arena`
 * (shared/unique borrows that never change across a backtrack) and the three
 * growable `Vec` buffers (captured as lengths only — `restore()` truncates).
 */
export class LexerSnapshot implements Value {
  constructor(
    readonly current: usize,
    readonly start: usize,
    readonly end: usize,
    readonly approximateNewlineCount: usize,
    readonly previousBackslashQuoteInJsx: Range,
    readonly token: T,
    readonly hasNewlineBefore: boolean,
    readonly hasPureCommentBefore: boolean,
    readonly hasReactHooksSuppressionBefore: boolean,
    readonly hasReactHooksBlockSuppression: boolean,
    readonly preserveAllCommentsBefore: boolean,
    readonly isLegacyOctalLiteral: boolean,
    readonly isLogDisabled: boolean,
    readonly codePoint: i32,
    readonly identifier: Bytes,
    readonly jsxPragma: Inline<Pinned<JSXPragma>>,
    readonly sourceMappingUrl: Span | null,
    readonly number: number,
    readonly rescanCloseBraceAsTemplateToken: boolean,
    readonly prevErrorLoc: Loc,
    readonly prevTokenWasAwaitKeyword: boolean,
    readonly fnOrArrowStartLoc: Loc,
    readonly regexFlagsStart: u16 | null,
    readonly stringLiteralRaw: StringLiteralRaw,
    readonly stringLiteralStart: usize,
    readonly trackComments: boolean,
    readonly trackReactSuppressions: boolean,
    readonly allCommentsLen: usize,
    readonly commentsToPreserveBeforeLen: usize,
  ) {}
}

/**
 * `'a` is the lifetime of the source contents (arena/source-owned slices like
 * `identifier` and `stringLiteralRaw` borrow from the source or from
 * the parser arena). The `Log` is *not* tied to `'a`; see the `log` field doc.
 */
export class Lexer implements Value {
  constructor(
    /**
     * Raw pointer to the caller-owned `Log`. The parser holds a second
     * aliasing pointer to the same `Log`; Rust cannot store two `&mut Log`
     * to the same allocation (Stacked-Borrows UB), so both the lexer and the
     * parser keep `NonNull<Log>` and reborrow at use sites via `log()`. The
     * `init*` constructors take a plain `&mut Log` (not tied to `'a`); the
     * caller must keep the pointee alive for the lexer's lifetime — see
     * `initWithoutReading`.
     */
    public log: Log,
    readonly source: Pinned<Source>,
    /**
     * Cached `source.contents()` slice. With `source: &'a Source` plus
     * `Source.contents: Cow<'a,[u8]>`, every inlined `step()` was a
     * 3-load dependent chain (`this.source` → Cow tag/ptr → Cow len) that
     * LLVM could not hoist (perf-annotate showed `mov 0x70(%rbx),%rax` at
     * ~8% of `next()` cycles). Caching the deref'd `&'a [u8]` here collapses
     * that to a single fat-ptr field load — but a *struct field* load LLVM
     * still won't hoist out of the token loop (perf-annotate of `next()`
     * showed `mov 0x80(%rbx),%rsi` at ~7.7% of its samples). The hot paths
     * therefore copy this into a local `let contents: &[u8]` once per
     * `next()` / `scanSingleLineComment()` / `parseStringLiteral()`
     * call and thread it by value into every hot sub-scanner
     * (`stepWith()`, `nextCodepointWith()`, `parseStringLiteralInner()`,
     * `parseNumericLiteralOrDot()`), so the ptr+len stays in a register
     * for the whole token loop. `source` is kept for
     * error-reporting paths that need `path` / `identifierName`.
     */
    readonly contents: Bytes,
    public current: usize,
    public start: usize,
    public end: usize,
    public approximateNewlineCount: usize,
    public previousBackslashQuoteInJsx: Range,
    public token: T,
    public hasNewlineBefore: boolean,
    public hasPureCommentBefore: boolean,
    /**
     * Set (and never cleared by `next()`) once an `eslint-disable[-next-line]`
     * comment naming `react-hooks/rules-of-hooks` or `react-hooks/exhaustive-deps`
     * has been scanned. The parser reads this at function-body close to set
     * `flags::Function.HasReactHooksSuppression` / `E.Arrow.hasReactHooksSuppression`.
     */
    public hasReactHooksSuppressionBefore: boolean,
    /**
     * Sticky variant of the above: set when the suppression comment is a bare
     * `eslint-disable` (no `-next-line` suffix). Never cleared by the
     * parser, so it applies to every subsequent function in the file.
     */
    public hasReactHooksBlockSuppression: boolean,
    public preserveAllCommentsBefore: boolean,
    public isLegacyOctalLiteral: boolean,
    public isLogDisabled: boolean,
    readonly commentsToPreserveBefore: Inline<Pinned<Vec<Comment>>>,
    public codePoint: i32,
    public identifier: Bytes,
    readonly jsxPragma: Inline<Pinned<JSXPragma>>,
    public sourceMappingUrl: Span | null,
    public number: number,
    public rescanCloseBraceAsTemplateToken: boolean,
    public prevErrorLoc: Loc,
    public prevTokenWasAwaitKeyword: boolean,
    public fnOrArrowStartLoc: Loc,
    public regexFlagsStart: u16 | null,
    public stringLiteralRaw: StringLiteralRaw,
    public stringLiteralStart: usize,
    readonly tempBufferU16: Inline<Pinned<Vec<u16>>>,
    public trackComments: boolean,
    public trackReactSuppressions: boolean,
    /** `@name`, an intrinsic in the source of one of JavaScriptCore's builtins, is a name like any other. */
    public jscBuiltinSyntax: boolean,
    readonly allComments: Inline<Pinned<Vec<Range>>>,
  ) {}

  moved(): Lexer {
    return new Lexer(
      this.log,
      this.source,
      this.contents,
      this.current,
      this.start,
      this.end,
      this.approximateNewlineCount,
      this.previousBackslashQuoteInJsx,
      this.token,
      this.hasNewlineBefore,
      this.hasPureCommentBefore,
      this.hasReactHooksSuppressionBefore,
      this.hasReactHooksBlockSuppression,
      this.preserveAllCommentsBefore,
      this.isLegacyOctalLiteral,
      this.isLogDisabled,
      this.commentsToPreserveBefore.moved(),
      this.codePoint,
      this.identifier,
      this.jsxPragma.copy(),
      this.sourceMappingUrl,
      this.number,
      this.rescanCloseBraceAsTemplateToken,
      this.prevErrorLoc,
      this.prevTokenWasAwaitKeyword,
      this.fnOrArrowStartLoc,
      this.regexFlagsStart,
      this.stringLiteralRaw,
      this.stringLiteralStart,
      this.tempBufferU16.moved(),
      this.trackComments,
      this.trackReactSuppressions,
      this.jscBuiltinSyntax,
      this.allComments.moved(),
    );
  }

  lexerLogIsLogDisabled(this: Pinned<Lexer>): boolean {
    return this.isLogDisabled;
  }

  prevErrorLocMut(this: Pinned<Lexer>): Aim<Loc> {
    return new ToPrevErrorLocOfLexer(this);
  }

  lexerLogSource(this: Pinned<Lexer>): Pinned<Source> {
    return this.source;
  }

  lexerLogStart(this: Pinned<Lexer>): usize {
    return this.start;
  }

  logMut(this: Pinned<Lexer>): Log {
    return this.log;
  }

  static syntaxErr(): JsParserLexerError {
    return JsParserLexerError.SyntaxError;
  }

  /**
   * Reborrow the shared `Log`. The `&self` receiver lets call sites pass
   * other `self.*` fields as arguments without a borrow-checker conflict;
   * callers must not hold two results of `log()` (or a result alongside the
   * parser's `P.log()`) live at once.
   */
  getLog(this: Pinned<Lexer>): Log {
    return this.log;
  }

  loc(this: Pinned<Lexer>): Loc {
    return usize2loc(this.start);
  }

  addRangeErrorWithNotes(this: Pinned<Lexer>, r: Range, args: string, notes: Lasting<Data[]>): void {
    "use cold";
    if (this.isLogDisabled) return;
    if (locEql(this.prevErrorLoc, r.loc)) return;
    // The Log API takes an owned `Box<[Data]>` here (error path only,
    // allocation cost is moot).
    const notesOwned = vecOf(notes.map(x => x.clone())).all();
    this.getLog().addRangeErrorFmtWithNotes(this.source, r, notesOwned, args);
    this.prevErrorLoc = r.loc;
  }

  /**
   * Capture a `Copy` snapshot of all backtrack-relevant state. See
   * `LexerSnapshot` doc.
   */
  snapshot(this: Pinned<Lexer>): Pinned<LexerSnapshot> {
    return new LexerSnapshot(
      this.current,
      this.start,
      this.end,
      this.approximateNewlineCount,
      this.previousBackslashQuoteInJsx,
      this.token,
      this.hasNewlineBefore,
      this.hasPureCommentBefore,
      this.hasReactHooksSuppressionBefore,
      this.hasReactHooksBlockSuppression,
      this.preserveAllCommentsBefore,
      this.isLegacyOctalLiteral,
      this.isLogDisabled,
      this.codePoint,
      this.identifier,
      this.jsxPragma.copy(),
      this.sourceMappingUrl,
      this.number,
      this.rescanCloseBraceAsTemplateToken,
      this.prevErrorLoc,
      this.prevTokenWasAwaitKeyword,
      this.fnOrArrowStartLoc,
      this.regexFlagsStart,
      this.stringLiteralRaw,
      this.stringLiteralStart,
      this.trackComments,
      this.trackReactSuppressions,
      this.allComments.length,
      this.commentsToPreserveBefore.length,
    );
  }

  /**
   * Rewind to a prior `snapshot()`: copy each scalar field and
   * truncate the Vecs to their snapshotted lengths. `log`/`source`/`arena`
   * are left untouched.
   */
  restore(this: Pinned<Lexer>, original: Pinned<LexerSnapshot>): void {
    // Keep this field list in sync with `snapshot()` and the Lexer struct fields.
    this.current = original.current;
    this.start = original.start;
    this.end = original.end;
    this.approximateNewlineCount = original.approximateNewlineCount;
    this.previousBackslashQuoteInJsx = original.previousBackslashQuoteInJsx;
    this.token = original.token;
    this.hasNewlineBefore = original.hasNewlineBefore;
    this.hasPureCommentBefore = original.hasPureCommentBefore;
    this.hasReactHooksSuppressionBefore = original.hasReactHooksSuppressionBefore;
    this.hasReactHooksBlockSuppression = original.hasReactHooksBlockSuppression;
    this.preserveAllCommentsBefore = original.preserveAllCommentsBefore;
    this.isLegacyOctalLiteral = original.isLegacyOctalLiteral;
    this.isLogDisabled = original.isLogDisabled;
    this.codePoint = original.codePoint;
    this.identifier = original.identifier;
    this.jsxPragma.become(original.jsxPragma);
    this.sourceMappingUrl = original.sourceMappingUrl;
    this.number = original.number;
    this.rescanCloseBraceAsTemplateToken = original.rescanCloseBraceAsTemplateToken;
    this.prevErrorLoc = original.prevErrorLoc;
    this.prevTokenWasAwaitKeyword = original.prevTokenWasAwaitKeyword;
    this.fnOrArrowStartLoc = original.fnOrArrowStartLoc;
    this.regexFlagsStart = original.regexFlagsStart;
    this.stringLiteralRaw = original.stringLiteralRaw;
    this.stringLiteralStart = original.stringLiteralStart;
    this.trackComments = original.trackComments;
    this.trackReactSuppressions = original.trackReactSuppressions;
    this.allComments.truncate(original.allCommentsLen);
    this.commentsToPreserveBefore.truncate(original.commentsToPreserveBeforeLen);
  }

  /**
   * Look ahead at the next n codepoints without advancing the iterator.
   * If fewer than n codepoints are available, then return the remainder of the string.
   */
  peek(this: Pinned<Lexer>, n: usize): Bytes {
    "use inline";
    return peekNCodepointsWtf8(this.contents, this.current, n);
  }

  isIdentifierOrKeyword(this: Pinned<Lexer>): boolean {
    return this.token >= 69;
  }

  decodeEscapeSequences(this: Pinned<Lexer>, start: usize, text: Bytes, buf: Pinned<Vec<u16>>): void {
    const iterator = NewCodePointIterator.init(text);
    let iter = Cursor.default();
    for (;;) {
      const ref = new Ref<Cursor>(iter);
      const result = iterator.next(ref);
      iter = ref.value;
      if (!result) break;
      const width = iter.width;
      if (iter.c === 13) {
        // From the specification:
        //
        // 11.8.6.1 Static Semantics: TV and TRV
        //
        // TV excludes the code units of LineContinuation while TRV includes
        // them. <CR><LF> and <CR> LineTerminatorSequences are normalized to
        // <LF> for both TV and TRV. An explicit EscapeSequence is needed to
        // include a <CR> or <CR><LF> sequence.
        // Convert '\r\n' into '\n'
        const nextI = iter.i + 1;
        iter = iter.withI((iter.i + bitOf(nextI < text.length && text[nextI] === 10)) >>> 0);
        // Convert '\r' into '\n'
        buf.push(10);
        continue;
      }
      if (iter.c === 92) {
        const ref = new Ref<Cursor>(iter);
        const result = iterator.next(ref);
        iter = ref.value;
        if (!result) return;
        const c = iter.c;
        const iterWidth = iter.width;
        switch (c) {
          case 98:
            // https://mathiasbynens.be/notes/javascript-escapes#single
            buf.push(8);
            continue;
          case 102:
            buf.push(12);
            continue;
          case 110:
            buf.push(10);
            continue;
          case 118:
            // Vertical tab is invalid JSON
            // We're going to allow it.
            buf.push(11);
            continue;
          case 116:
            buf.push(9);
            continue;
          case 114:
            buf.push(13);
            continue;
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55: {
            // legacy octal literals
            const octalStart = Math.max(iter.i + iterWidth - 2, 0);
            // 1-3 digit octal
            let isBad: boolean = false;
            let value = i64((c - 48) | 0);
            let prev = iter;
            const ref = new Ref<Cursor>(iter);
            const result = iterator.next(ref);
            iter = ref.value;
            if (!result) {
              if (value === 0n) {
                buf.push(0);
                return;
              }
              syntaxError_Lexer(this);
              return;
            }
            const iterC = iter.c;
            switch (iterC) {
              case 48:
              case 49:
              case 50:
              case 51:
              case 52:
              case 53:
              case 54:
              case 55: {
                value = wrapI64(wrapI64(value * 8n) + i64((iterC - 48) | 0));
                prev = iter;
                const ref = new Ref<Cursor>(iter);
                const result = iterator.next(ref);
                iter = ref.value;
                if (!result) {
                  syntaxError_Lexer(this);
                  return;
                }
                const c = iter.c;
                switch (c) {
                  case 48:
                  case 49:
                  case 50:
                  case 51:
                  case 52:
                  case 53:
                  case 54:
                  case 55: {
                    const temp = wrapI64(wrapI64(value * 8n) + i64((c - 48) | 0));
                    if (temp < 0x100n) value = temp;
                    else iter = prev;
                    break;
                  }
                  case 56:
                  case 57:
                    isBad = true;
                    break;
                  default:
                    iter = prev;
                }
                break;
              }
              case 56:
              case 57:
                isBad = true;
                break;
              default:
                iter = prev;
            }
            iter = iter.withC(int(value));
            if (isBad) {
              // `octalStart` is text-relative like `iter.i`;
              // map back to absolute source position the same
              // way every sibling error path does (e.g.
              // `start + hex_start` in the `\u{}` branch).
              try {
                addRangeError(this, new Range(start + octalStart, iter.i - octalStart), "Invalid legacy octal literal");
              } catch (e) {
                if (!(e instanceof ThrownJsParserLexerError)) throw e;
                unreachable();
              }
            }
            break;
          }
          case 56:
          case 57:
            iter = iter.withC(c);
            break;
          case 120: {
            // 2-digit hexadecimal
            let value: i32 = 0;
            const ref = new Ref<Cursor>(iter);
            const result = iterator.next(ref);
            iter = ref.value;
            if (!result) {
              syntaxError_Lexer(this);
              return;
            }
            let c: i32 = iter.c;
            let width: u8 = iter.width;
            const d = hexDigitValueU32(c >>> 0);
            if (d !== null) {
              value = Math.imul(value, 16) | 0 | d;
            } else {
              this.end = Math.max(start + iter.i - width, 0);
              syntaxError_Lexer(this);
              return;
            }
            const ref2 = new Ref<Cursor>(iter);
            const iteratorResult = iterator.next(ref2);
            iter = ref2.value;
            if (!iteratorResult) {
              syntaxError_Lexer(this);
              return;
            }
            c = iter.c;
            width = iter.width;
            const d2 = hexDigitValueU32(c >>> 0);
            if (d2 !== null) {
              value = Math.imul(value, 16) | 0 | d2;
            } else {
              this.end = Math.max(start + iter.i - width, 0);
              syntaxError_Lexer(this);
              return;
            }
            iter = iter.withC(value);
            break;
          }
          case 117: {
            // We're going to make this an i64 so we don't risk integer overflows
            // when people do weird things
            let value: i64 = 0n;
            const ref = new Ref<Cursor>(iter);
            const result = iterator.next(ref);
            iter = ref.value;
            if (!result) {
              syntaxError_Lexer(this);
              return;
            }
            let c: i32 = iter.c;
            let width2: u8 = iter.width;
            // variable-length
            if (c === 123) {
              // `iter.i` is the byte offset of `{` inside `text`;
              // back up past `\` and `u` only. `width3` is the
              // width of `{` itself, which `iter.i` already points
              // at — subtracting it lands one character too early.
              const hexStart = Math.max(Math.max(iter.i - width, 0) - iterWidth, 0);
              let isFirst: boolean = true;
              let isOutOfRange: boolean = false;
              for (;;) {
                const ref = new Ref<Cursor>(iter);
                const result = iterator.next(ref);
                iter = ref.value;
                if (!result) {
                  // Ran out of literal before the closing `}`.
                  syntaxError_Lexer(this);
                  return;
                }
                c = iter.c;
                if (c === 125) {
                  if (isFirst) {
                    this.end = Math.max(start + iter.i - width2, 0);
                    syntaxError_Lexer(this);
                    return;
                  }
                  break;
                }
                const d = hexDigitValueU32(c >>> 0);
                if (d !== null) {
                  // Saturate: `isOutOfRange` is sticky, so any
                  // digit count still reports the range error.
                  value = saturatingMulI64(value, 16n) | i64(d);
                } else {
                  this.end = Math.max(start + iter.i - width2, 0);
                  syntaxError_Lexer(this);
                  return;
                }
                // '\U0010FFFF
                // copied from golang utf8.MaxRune
                if (value > 0x10ffffn) isOutOfRange = true;
                isFirst = false;
              }
              if (isOutOfRange) {
                addRangeError(this, new Range(start + hexStart, Math.max(iter.i - hexStart, 0)), "Unicode escape sequence is out of range");
                return;
              }
            } else {
              // fixed-length
              // Fixed-length
              let j: usize = 0;
              while (j < 4) {
                const d = hexDigitValueU32(c >>> 0);
                if (d !== null) {
                  value = wrapI64(value * 16n) | i64(d);
                } else {
                  this.end = Math.max(start + iter.i - width2, 0);
                  syntaxError_Lexer(this);
                  return;
                }
                if (j < 3) {
                  const ref = new Ref<Cursor>(iter);
                  const result = iterator.next(ref);
                  iter = ref.value;
                  if (!result) {
                    syntaxError_Lexer(this);
                    return;
                  }
                  c = iter.c;
                  width2 = iter.width;
                }
                j++;
              }
            }
            // @truncate
            iter = iter.withC(int(value & 0xffffffffn) | 0);
            break;
          }
          case 13: {
            // Make sure Windows CRLF counts as a single newline
            const nextI = iter.i + 1;
            iter = iter.withI((iter.i + bitOf(nextI < text.length && text[nextI] === 10)) >>> 0);
            // Ignore line continuations. A line continuation is not an escaped newline.
            // Ignore line continuations. A line continuation is not an escaped newline.
            continue;
          }
          case 10:
          case 8232:
          case 8233:
            continue;
          default:
            iter = iter.withC(c);
        }
      }
      if (iter.c === -1) {
        addDefaultError_Lexer(this, letters("Unexpected end of file"));
        return;
      }
      const c = iter.c;
      pushCodepointUtf16(buf, c >>> 0);
    }
  }

  parseStringLiteralInner(this: Pinned<Lexer>, contents: Bytes): InnerStringLiteral {
    "use noinline";
    const suffixLen: u8 = 1;
    let needsDecode: boolean = false;
    outer: for (;;) {
      matched: {
        switch (this.codePoint as i32) {
          case 92:
            needsDecode = true;
            this.stepWith(contents);
            // Handle Windows CRLF
            if ((this.codePoint as i32) === 13) {
              this.stepWith(contents);
              if (this.codePoint === 10) this.stepWith(contents);
              continue;
            }
            if (this.codePoint === 96 || this.codePoint === 39 || this.codePoint === 34 || this.codePoint === 92) {
              // 0 cannot be in this list because it may be a legacy octal literal
              this.stepWith(contents);
              continue;
            }
            break matched;
          case -1:
            // This indicates the end of the file
            addDefaultError_Lexer(this, letters("Unterminated string literal"));
            break outer;
          case 13:
            addDefaultError_Lexer(this, letters("Unterminated string literal"));
            // Template literals require newline normalization
            needsDecode = true;
            break matched;
          case 10:
            // Implicitly-quoted strings end when they reach a newline OR end of file
            // This only applies to .env
            addDefaultError_Lexer(this, letters("Unterminated string literal"));
            break matched;
          case 36:
            break matched;
        }
        const c = this.codePoint;
        if (c === 34) {
          // exit condition (const-generic param can't be a pattern; guard is fine —
          // the literal arms above still lower to a jump table)
          this.stepWith(contents);
          break;
        }
        // Non-ASCII strings need the slow path
        if (this.codePoint >= 128) {
          needsDecode = true;
        } else if (IS_NATIVE) {
          const remainder = contents.subarray(this.current);
          if (remainder.length >= 0x1000) {
            const off = lexerIndexOfInterestingCharacterInStringLiteral(remainder, 34);
            if (off !== null) {
              this.current += off;
              this.end = Math.max(this.current - 1, 0);
              this.stepWith(contents);
              continue;
            }
            this.current += remainder.length;
            this.stepWith(contents);
            continue;
          }
        }
      }
      this.stepWith(contents);
    }
    return newInnerStringLiteral(suffixLen, needsDecode);
  }

  parseStringLiteralInner39(this: Pinned<Lexer>, contents: Bytes): InnerStringLiteral {
    "use noinline";
    const suffixLen: u8 = 1;
    let needsDecode: boolean = false;
    outer: for (;;) {
      matched: {
        switch (this.codePoint as i32) {
          case 92:
            needsDecode = true;
            this.stepWith(contents);
            // Handle Windows CRLF
            if ((this.codePoint as i32) === 13) {
              this.stepWith(contents);
              if (this.codePoint === 10) this.stepWith(contents);
              continue;
            }
            if (this.codePoint === 96 || this.codePoint === 39 || this.codePoint === 34 || this.codePoint === 92) {
              // 0 cannot be in this list because it may be a legacy octal literal
              this.stepWith(contents);
              continue;
            }
            break matched;
          case -1:
            // This indicates the end of the file
            addDefaultError_Lexer(this, letters("Unterminated string literal"));
            break outer;
          case 13:
            addDefaultError_Lexer(this, letters("Unterminated string literal"));
            // Template literals require newline normalization
            needsDecode = true;
            break matched;
          case 10:
            // Implicitly-quoted strings end when they reach a newline OR end of file
            // This only applies to .env
            addDefaultError_Lexer(this, letters("Unterminated string literal"));
            break matched;
          case 36:
            break matched;
        }
        const c = this.codePoint;
        if (c === 39) {
          // exit condition (const-generic param can't be a pattern; guard is fine —
          // the literal arms above still lower to a jump table)
          this.stepWith(contents);
          break;
        }
        // Non-ASCII strings need the slow path
        if (this.codePoint >= 128) {
          needsDecode = true;
        } else if (IS_NATIVE) {
          const remainder = contents.subarray(this.current);
          if (remainder.length >= 0x1000) {
            const off = lexerIndexOfInterestingCharacterInStringLiteral(remainder, 39);
            if (off !== null) {
              this.current += off;
              this.end = Math.max(this.current - 1, 0);
              this.stepWith(contents);
              continue;
            }
            this.current += remainder.length;
            this.stepWith(contents);
            continue;
          }
        }
      }
      this.stepWith(contents);
    }
    return newInnerStringLiteral(suffixLen, needsDecode);
  }

  parseStringLiteralInner96(this: Pinned<Lexer>, contents: Bytes): InnerStringLiteral {
    "use noinline";
    let suffixLen: u8 = 1;
    let needsDecode: boolean = false;
    outer: for (;;) {
      matched: {
        switch (this.codePoint as i32) {
          case 92:
            needsDecode = true;
            this.stepWith(contents);
            // Handle Windows CRLF
            if (this.codePoint === 13) {
              this.stepWith(contents);
              if ((this.codePoint as i32) === 10) this.stepWith(contents);
              continue;
            }
            if (this.codePoint === 96 || this.codePoint === 39 || this.codePoint === 34 || this.codePoint === 92) {
              // 0 cannot be in this list because it may be a legacy octal literal
              this.stepWith(contents);
              continue;
            }
            break matched;
          case -1:
            // This indicates the end of the file
            addDefaultError_Lexer(this, letters("Unterminated string literal"));
            break outer;
          case 13:
            // Template literals require newline normalization
            needsDecode = true;
            break matched;
          case 10:
            break matched;
          case 36:
            // Implicitly-quoted strings end when they reach a newline OR end of file
            // This only applies to .env
            this.stepWith(contents);
            if (this.codePoint === 123) {
              suffixLen = 2;
              this.stepWith(contents);
              this.token = this.rescanCloseBraceAsTemplateToken ? T.TTemplateMiddle : T.TTemplateHead;
              break outer;
            }
            continue;
        }
        const c = this.codePoint;
        if (c === 96) {
          // exit condition (const-generic param can't be a pattern; guard is fine —
          // the literal arms above still lower to a jump table)
          this.stepWith(contents);
          break;
        }
        // Non-ASCII strings need the slow path
        if (this.codePoint >= 128) needsDecode = true;
      }
      this.stepWith(contents);
    }
    return newInnerStringLiteral(suffixLen, needsDecode);
  }

  parseStringLiteral(this: Pinned<Lexer>): void {
    this.token = T.TStringLiteral;
    // quote is 0 when parsing JSON from .env
    // .env values may not always be quoted.
    // PERF: keep the source slice register-resident through the hot string
    // body loop — see `nextCodepointWith`.
    const contents = this.contents;
    this.stepWith(contents);
    const stringLiteralDetails = this.parseStringLiteralInner(contents);
    // Reset string literal
    const base = this.start + 1;
    const suffixLen = innerStringLiteralSuffixLen(stringLiteralDetails);
    const endPos = this.end >= suffixLen ? this.end - suffixLen : this.end;
    const sliceEnd = Math.min(contents.length, Math.max(base, endPos));
    const raw = contents.subarray(base, sliceEnd);
    this.stringLiteralRaw = innerStringLiteralNeedsDecode(stringLiteralDetails)
      ? { kind: StringLiteralRawKind.NeedsDecode, value: raw }
      : { kind: StringLiteralRawKind.Ascii, value: raw };
    this.stringLiteralStart = this.start;
  }

  parseStringLiteral39(this: Pinned<Lexer>): void {
    this.token = T.TStringLiteral;
    // quote is 0 when parsing JSON from .env
    // .env values may not always be quoted.
    // PERF: keep the source slice register-resident through the hot string
    // body loop — see `nextCodepointWith`.
    const contents = this.contents;
    this.stepWith(contents);
    const stringLiteralDetails = this.parseStringLiteralInner39(contents);
    // Reset string literal
    const base = this.start + 1;
    const suffixLen = innerStringLiteralSuffixLen(stringLiteralDetails);
    const endPos = this.end >= suffixLen ? this.end - suffixLen : this.end;
    const sliceEnd = Math.min(contents.length, Math.max(base, endPos));
    const raw = contents.subarray(base, sliceEnd);
    this.stringLiteralRaw = innerStringLiteralNeedsDecode(stringLiteralDetails)
      ? { kind: StringLiteralRawKind.NeedsDecode, value: raw }
      : { kind: StringLiteralRawKind.Ascii, value: raw };
    this.stringLiteralStart = this.start;
  }

  parseStringLiteral96(this: Pinned<Lexer>): void {
    if (this.rescanCloseBraceAsTemplateToken) this.token = T.TTemplateTail as T;
    else this.token = T.TNoSubstitutionTemplateLiteral;
    // quote is 0 when parsing JSON from .env
    // .env values may not always be quoted.
    // PERF: keep the source slice register-resident through the hot string
    // body loop — see `nextCodepointWith`.
    const contents = this.contents;
    this.stepWith(contents);
    const stringLiteralDetails = this.parseStringLiteralInner96(contents);
    // Reset string literal
    const base = this.start + 1;
    const suffixLen = innerStringLiteralSuffixLen(stringLiteralDetails);
    const endPos = this.end >= suffixLen ? this.end - suffixLen : this.end;
    const sliceEnd = Math.min(contents.length, Math.max(base, endPos));
    const raw = contents.subarray(base, sliceEnd);
    this.stringLiteralRaw = innerStringLiteralNeedsDecode(stringLiteralDetails)
      ? { kind: StringLiteralRawKind.NeedsDecode, value: raw }
      : { kind: StringLiteralRawKind.Ascii, value: raw };
    this.stringLiteralStart = this.start;
  }

  remaining(this: Pinned<Lexer>): Bytes {
    return this.contents.subarray(this.current);
  }

  /**
   * Note: split into an `#[inline(always)]` ASCII/EOF fast path plus
   * an outlined multibyte tail. `step()` is called from ~50 sites inside
   * the giant `next()` switch and inlines into it; with the multibyte
   * decode in the same body LLVM declined to inline `next_codepoint`
   * (showing as a separate ~2.7% symbol). The fast path is now 4 insns
   * (bounds cmp, load, cmp 0x80, store) so it folds into every `step()`
   * site.
   *
   * PERF: takes `contents: &[u8]` by value (a `Copy` fat-ptr) instead of
   * reloading `this.contents` from the struct. With `this.contents`, every
   * inlined site re-emitted `mov 0x80(%rbx),%rsi` to fetch the slice ptr+len
   * (perf-annotate of `next()` showed that single load at ~7.7% of `next()`
   * samples) — LLVM couldn't prove the field load loop-invariant across the
   * intervening `&mut self` writes. As a by-value SSA parameter it stays in
   * a register for the whole token loop.
   * Callers outside the hot loop use the thin `step()` wrapper
   * below, which loads `this.contents` once.
   */
  nextCodepointWith(this: Pinned<Lexer>, contents: Bytes): i32 {
    "use inline";
    const at = this.current;
    if (at >= contents.length) {
      this.end = contents.length;
      return -1;
    }
    const first = contents[at];
    this.end = this.current;
    // ASCII fast path, lifted explicitly so the multibyte branch
    // is out of the per-byte hot loop entirely.
    if (first < 128) {
      this.current++;
      return first;
    }
    const ref = new Ref<usize>(this.current);
    const result = nextCodepointMultibyte(contents, ref, first);
    this.current = ref.value;
    return result;
  }

  /** PERF: `contents` threaded by value — see `nextCodepointWith`. */
  stepWith(this: Pinned<Lexer>, contents: Bytes): void {
    "use inline";
    this.codePoint = this.nextCodepointWith(contents);
    // Track the approximate number of newlines in the file so we can preallocate
    // the line offset table in the printer for source maps. The line offset table
    // is the #1 highest allocation in the heap profile, so this is worth doing.
    // This count is approximate because it handles "\n" and "\r\n" (the common
    // cases) but not "\r" or " " or " ". Getting this wrong is harmless
    // because it's only a preallocation. The array will just grow if it's too small.
    this.approximateNewlineCount += bitOf(this.codePoint === 10);
  }

  step(this: Pinned<Lexer>): void {
    this.stepWith(this.contents);
  }

  expect(this: Pinned<Lexer>, token: T): void {
    "use inline";
    if (this.token !== token) this.expected(token);
    this.next();
  }

  expectOrInsertSemicolon(this: Pinned<Lexer>): void {
    "use inline";
    if (
      this.token === T.TSemicolon ||
      (!this.hasNewlineBefore && (this.token as T) !== T.TCloseBrace && (this.token as T) !== T.TEndOfFile)
    )
      this.expect(T.TSemicolon);
  }

  addUnsupportedSyntaxError(this: Pinned<Lexer>, msg: Bytes): void {
    "use cold";
    addError(this, this.end, `Unsupported syntax: ${asUtf8(msg)}`);
    throw new ThrownJsParserLexerError(JsParserLexerError.SyntaxError);
  }

  scanIdentifierWithEscapes(this: Pinned<Lexer>, kind: IdentifierKind): ScanResult {
    "use cold";
    let result: ScanResult = new ScanResult(T.TEndOfFile, NOTHING);
    // First pass: scan over the identifier to see how long it is
    for (;;) {
      // Scan a unicode escape sequence. There is at least one because that's
      // what caused us to get on this slow path in the first place.
      if (this.codePoint === 92) {
        this.step();
        if ((this.codePoint as i32) !== 117) {
          addSyntaxError(this, locToUsize(this.loc()), displayed(new InvalidEscapeSequenceFormatter(this.codePoint)));
        }
        this.step();
        if ((this.codePoint as i32) === 123) {
          // Variable-length
          this.step();
          while ((this.codePoint as i32) !== 125) {
            switch (this.codePoint as i32) {
              case 48:
              case 49:
              case 50:
              case 51:
              case 52:
              case 53:
              case 54:
              case 55:
              case 56:
              case 57:
              case 97:
              case 98:
              case 99:
              case 100:
              case 101:
              case 102:
              case 65:
              case 66:
              case 67:
              case 68:
              case 69:
              case 70:
                this.step();
                break;
              default:
                syntaxError_Lexer(this);
            }
          }
          this.step();
        } else {
          // Fixed-length
          for (let i = 0; i < 4; i++) {
            switch (this.codePoint as i32) {
              case 48:
              case 49:
              case 50:
              case 51:
              case 52:
              case 53:
              case 54:
              case 55:
              case 56:
              case 57:
              case 97:
              case 98:
              case 99:
              case 100:
              case 101:
              case 102:
              case 65:
              case 66:
              case 67:
              case 68:
              case 69:
              case 70:
                this.step();
                break;
              default:
                syntaxError_Lexer(this);
            }
          }
        }
        continue;
      }
      if (!isIdentifierContinue(this.codePoint)) break;
      this.step();
    }
    // Second pass: re-use our existing escape sequence parser
    const originalText = this.raw();
    const tmp = pinned(this.tempBufferU16.taken());
    tmp.reserve(originalText.length);
    const decodeRes = failureOf(() => this.decodeEscapeSequences(this.start, originalText, tmp), ThrownJsParserLexerError);
    if (decodeRes instanceof ThrownJsParserLexerError) {
      const e = decodeRes.error;
      tmp.length = 0;
      this.tempBufferU16.become(tmp);
      throw new ThrownJsParserLexerError(e);
    }
    const next = this.utf16ToString(tmp.all());
    result = result.withContents(next);
    tmp.length = 0;
    this.tempBufferU16.become(tmp);
    const identifier = kind !== IdentifierKind.Private ? result.contents : result.contents.subarray(1);
    if (!isIdentifier(identifier)) {
      const len = this.end - this.start;
      addRangeError(this, new Range(usize2loc(this.start), len), `Invalid identifier: "${asUtf8(result.contents)}"`);
    }
    // result.contents = result.contents; (no-op)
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
    result = result.withToken(keyword(result.contents) !== null ? T.TEscapedKeyword : T.TIdentifier);
    return result;
  }

  expectContextualKeyword(this: Pinned<Lexer>, keyword: Bytes): void {
    if (!this.isContextualKeyword(keyword)) {
      addError(this, this.start, `Expected "${asUtf8(keyword)}" but found "${asUtf8(this.raw())}"`);
      throw new ThrownJsParserLexerError(JsParserLexerError.UnexpectedSyntax);
    }
    this.next();
  }

  maybeExpandEquals(this: Pinned<Lexer>): void {
    if (this.codePoint === 62) {
      // "=" + ">" = "=>"
      this.token = T.TEqualsGreaterThan as T;
      this.step();
    } else if (this.codePoint === 61) {
      // "=" + "=" = "=="
      this.token = T.TEqualsEquals as T;
      this.step();
      if (this.codePoint === 61) {
        // "=" + "==" = "==="
        this.token = T.TEqualsEqualsEquals;
        this.step();
      }
    }
  }

  expectLessThan(this: Pinned<Lexer>): void {
    switch (this.token) {
      case T.TLessThan:
        this.next();
        break;
      case T.TLessThanEquals:
        this.token = T.TEquals as T;
        this.start++;
        this.maybeExpandEquals();
        break;
      case T.TLessThanLessThan:
        this.token = T.TLessThan as T;
        this.start++;
        break;
      case T.TLessThanLessThanEquals:
        this.token = T.TLessThanEquals;
        this.start++;
        break;
      default:
        this.expected(T.TLessThan);
    }
  }

  expectGreaterThan<IS_INSIDE_JSX_ELEMENT extends Exact<boolean>>(this: Pinned<Lexer>, isInsideJsxElement: IS_INSIDE_JSX_ELEMENT): void {
    switch (this.token) {
      case T.TGreaterThan:
        if (isInsideJsxElement) this.nextInsideJsxElement();
        else this.next();
        break;
      case T.TGreaterThanEquals:
        this.token = T.TEquals as T;
        this.start++;
        this.maybeExpandEquals();
        break;
      case T.TGreaterThanGreaterThanEquals:
        this.token = T.TGreaterThanEquals as T;
        this.start++;
        break;
      case T.TGreaterThanGreaterThanGreaterThanEquals:
        this.token = T.TGreaterThanGreaterThanEquals as T;
        this.start++;
        break;
      case T.TGreaterThanGreaterThan:
        this.token = T.TGreaterThan as T;
        this.start++;
        break;
      case T.TGreaterThanGreaterThanGreaterThan:
        this.token = T.TGreaterThanGreaterThan;
        this.start++;
        break;
      default:
        this.expected(T.TGreaterThan);
    }
  }

  /**
   * PERF: `next()` is the dispatch boundary between the parser and the
   * lexer's inner scanners; the parser calls it from hundreds of sites
   * (directly and via `expect()`). We deliberately *don't* mark it
   * `#[inline(never)]` — that turned every `lexer.next()` site into a real
   * call + caller-saved-register spill; we want it partial-inlinable at
   * leaf call sites (the EOF/`TSemicolon`/`TIdentifier`
   * fast tails fold into the caller and the bulky switch stays out of line).
   * To make that tractable for LLVM we instead anchor `#[inline(never)]` /
   * `#[cold]` on the *heavy, rare* sub-scanners (`scanIdentifierWithEscapes`,
   * `parseStringLiteralInner`, `add_*error`) so this body stays small
   * enough that the partial-inliner extracts a clean cold region instead of
   * splitting the identifier scanner out as its own symbol (the failure mode
   * observed in `build/create-next` profiles that originally motivated the
   * `#[inline(never)]` here). The genuinely hot, tiny scanners
   * (`latin1IdentifierContinueLength`, `parseNumericLiteralOrDot`,
   * `parseStringLiteral::<QUOTE>`) stay `#[inline]`/`#[inline(always)]` so
   * they merge *into* this body.
   */
  next(this: Pinned<Lexer>): void {
    this.hasNewlineBefore = this.end === 0;
    this.hasPureCommentBefore = false;
    this.prevTokenWasAwaitKeyword = false;
    // PERF: bind the source slice once so every inlined `step()` in the
    // token loop below reads a register-resident `Copy` fat-ptr instead of
    // reloading `this.contents` (`mov 0x80(%rbx),%rsi`) at ~50 sites. See
    // `nextCodepointWith`. `this.contents` is never reassigned during a
    // `next()` call, so `contents == self.contents` throughout.
    const contents = this.contents;
    outer: for (;;) {
      this.start = this.end as usize;
      this.token = T.TEndOfFile as T;
      switch (this.codePoint as i32) {
        case -1:
          this.token = T.TEndOfFile as T;
          break;
        case 35:
          if (this.start === 0 && contents.length > 1 && contents[1] === ch("!")) {
            // "#!/usr/bin/env node"
            this.token = T.THashbang as T;
            outer2: for (;;) {
              this.stepWith(contents);
              switch (this.codePoint as i32) {
                case 13:
                case 10:
                case 8232:
                case 8233:
                case -1:
                  break outer2;
              }
            }
            this.identifier = this.raw();
          } else {
            // "#foo"
            this.stepWith(contents);
            if ((this.codePoint as i32) === 92) {
              this.identifier = this.scanIdentifierWithEscapes(IdentifierKind.Private).contents;
            } else {
              if (!isIdentifierStart(this.codePoint)) syntaxError_Lexer(this);
              this.stepWith(contents);
              while (isIdentifierContinue(this.codePoint)) this.stepWith(contents);
              if ((this.codePoint as i32) === 92) this.identifier = this.scanIdentifierWithEscapes(IdentifierKind.Private).contents;
              else this.identifier = this.raw();
            }
            this.token = T.TPrivateIdentifier as T;
            break outer;
          }
          break;
        case 13:
        case 10:
        case 8232:
        case 8233:
          this.hasNewlineBefore = true;
          this.stepWith(contents);
          continue;
        case 9:
        case 32:
          // Consumes the remaining white space at once: an indented line has many of these
          // characters.
          for (;;) {
            const at = this.current;
            if (!(at < contents.length && (contents[at] === 32 || contents[at] === 9))) break;
            this.current++;
          }
          this.stepWith(contents);
          continue;
        case 40:
          this.stepWith(contents);
          this.token = T.TOpenParen as T;
          break;
        case 41:
          this.stepWith(contents);
          this.token = T.TCloseParen as T;
          break;
        case 91:
          this.stepWith(contents);
          this.token = T.TOpenBracket as T;
          break;
        case 93:
          this.stepWith(contents);
          this.token = T.TCloseBracket as T;
          break;
        case 123:
          this.stepWith(contents);
          this.token = T.TOpenBrace as T;
          break;
        case 125:
          this.stepWith(contents);
          this.token = T.TCloseBrace as T;
          break;
        case 44:
          this.stepWith(contents);
          this.token = T.TComma as T;
          break;
        case 58:
          this.stepWith(contents);
          this.token = T.TColon as T;
          break;
        case 59:
          this.stepWith(contents);
          this.token = T.TSemicolon as T;
          break;
        case 64:
          this.stepWith(contents);
          if (this.jscBuiltinSyntax && isIdentifierStart(this.codePoint)) {
            while (isIdentifierContinue(this.codePoint)) this.stepWith(contents);
            this.identifier = this.raw();
            this.token = T.TIdentifier as T;
          } else {
            this.token = T.TAt as T;
          }
          break;
        case 126:
          this.stepWith(contents);
          this.token = T.TTilde as T;
          break;
        case 63:
          // '?' or '?.' or '??' or '??='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 63) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 61) {
              this.stepWith(contents);
              this.token = T.TQuestionQuestionEquals as T;
            } else {
              this.token = T.TQuestionQuestion as T;
            }
          } else if ((this.codePoint as i32) === 46) {
            this.token = T.TQuestion as T;
            const current = this.current;
            // Lookahead to disambiguate with 'a?.1:b'
            if (current < contents.length) {
              const c = contents[current];
              if (c < ch("0") || c > ch("9")) {
                this.stepWith(contents);
                this.token = T.TQuestionDot as T;
              }
            }
          } else {
            this.token = T.TQuestion as T;
          }
          break;
        case 37:
          // '%' or '%='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TPercentEquals as T;
          } else {
            this.token = T.TPercent as T;
          }
          break;
        case 38:
          // '&' or '&=' or '&&' or '&&='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TAmpersandEquals as T;
          } else if ((this.codePoint as i32) === 38) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 61) {
              this.stepWith(contents);
              this.token = T.TAmpersandAmpersandEquals as T;
            } else {
              this.token = T.TAmpersandAmpersand as T;
            }
          } else {
            this.token = T.TAmpersand as T;
          }
          break;
        case 124:
          // '|' or '|=' or '||' or '||='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TBarEquals as T;
          } else if ((this.codePoint as i32) === 124) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 61) {
              this.stepWith(contents);
              this.token = T.TBarBarEquals as T;
            } else {
              this.token = T.TBarBar as T;
            }
          } else {
            this.token = T.TBar as T;
          }
          break;
        case 94:
          // '^' or '^='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TCaretEquals as T;
          } else {
            this.token = T.TCaret as T;
          }
          break;
        case 43:
          // '+' or '+=' or '++'
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TPlusEquals as T;
          } else if ((this.codePoint as i32) === 43) {
            this.stepWith(contents);
            this.token = T.TPlusPlus as T;
          } else {
            this.token = T.TPlus as T;
          }
          break;
        case 45:
          // '+' or '+=' or '++'
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TMinusEquals as T;
          } else if ((this.codePoint as i32) === 45) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 62 && this.hasNewlineBefore) {
              // Genuinely almost-never taken — kept out of `next()`'s
              // body so it doesn't share I-cache with the hot arms.
              this.scanLegacyHtmlCloseComment();
              continue;
            }
            this.token = T.TMinusMinus as T;
          } else {
            this.token = T.TMinus as T;
          }
          break;
        case 42:
          // '*' or '*=' or '**' or '**='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TAsteriskEquals as T;
          } else if ((this.codePoint as i32) === 42) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 61) {
              this.stepWith(contents);
              this.token = T.TAsteriskAsteriskEquals as T;
            } else {
              this.token = T.TAsteriskAsterisk as T;
            }
          } else {
            this.token = T.TAsterisk as T;
          }
          break;
        case 47:
          // '/' or '/=' or '//' or '/* ... */'
          this.stepWith(contents);
          switch (this.codePoint as i32) {
            case 61:
              this.stepWith(contents);
              this.token = T.TSlashEquals as T;
              break;
            case 47:
              this.scanSingleLineComment();
              this.scanCommentText(false);
              continue;
            case 42:
              // The `/* ... */` scan loop + its SIMD skip is pulled
              // out of line so it doesn't bloat the hot ASCII
              // identifier / whitespace / punctuator arms of
              // `next()` (`scanSingleLineComment` is outlined the
              // same way).
              this.scanMultiLineCommentBody();
              this.scanCommentText(true);
              continue;
            default:
              this.token = T.TSlash as T;
          }
          break;
        case 61:
          // '=' or '=>' or '==' or '==='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 62) {
            this.stepWith(contents);
            this.token = T.TEqualsGreaterThan as T;
          } else if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 61) {
              this.stepWith(contents);
              this.token = T.TEqualsEqualsEquals as T;
            } else {
              this.token = T.TEqualsEquals as T;
            }
          } else {
            this.token = T.TEquals as T;
          }
          break;
        case 60:
          // '<' or '<<' or '<=' or '<<=' or '<!--'
          this.stepWith(contents);
          switch (this.codePoint as i32) {
            case 61:
              this.stepWith(contents);
              this.token = T.TLessThanEquals as T;
              break;
            case 60:
              this.stepWith(contents);
              if ((this.codePoint as i32) === 61) {
                this.stepWith(contents);
                this.token = T.TLessThanLessThanEquals as T;
              } else {
                this.token = T.TLessThanLessThan as T;
              }
              break;
            case 33:
              // Handle legacy HTML-style comments
              if (isText(this.peek("--".length), "--")) {
                this.addUnsupportedSyntaxError(letters('legacy HTML-like comments ("<!--")'));
                return;
              }
              this.token = T.TLessThan as T;
              break;
            default:
              this.token = T.TLessThan as T;
          }
          break;
        case 62:
          // '>' or '>>' or '>>>' or '>=' or '>>=' or '>>>='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            this.token = T.TGreaterThanEquals as T;
          } else if ((this.codePoint as i32) === 62) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 61) {
              this.stepWith(contents);
              this.token = T.TGreaterThanGreaterThanEquals as T;
            } else if ((this.codePoint as i32) === 62) {
              this.stepWith(contents);
              if ((this.codePoint as i32) === 61) {
                this.stepWith(contents);
                this.token = T.TGreaterThanGreaterThanGreaterThanEquals as T;
              } else {
                this.token = T.TGreaterThanGreaterThanGreaterThan as T;
              }
            } else {
              this.token = T.TGreaterThanGreaterThan as T;
            }
          } else {
            this.token = T.TGreaterThan as T;
          }
          break;
        case 33:
          // '!' or '!=' or '!=='
          this.stepWith(contents);
          if ((this.codePoint as i32) === 61) {
            this.stepWith(contents);
            if ((this.codePoint as i32) === 61) {
              this.stepWith(contents);
              this.token = T.TExclamationEqualsEquals as T;
            } else {
              this.token = T.TExclamationEquals as T;
            }
          } else {
            this.token = T.TExclamation as T;
          }
          break;
        case 39:
          this.parseStringLiteral39();
          break;
        case 34:
          this.parseStringLiteral();
          break;
        case 96:
          this.parseStringLiteral96();
          break;
        case 95:
        case 36:
        case 97:
        case 98:
        case 99:
        case 100:
        case 101:
        case 102:
        case 103:
        case 104:
        case 105:
        case 106:
        case 107:
        case 108:
        case 109:
        case 110:
        case 111:
        case 112:
        case 113:
        case 114:
        case 115:
        case 116:
        case 117:
        case 118:
        case 119:
        case 120:
        case 121:
        case 122:
        case 65:
        case 66:
        case 67:
        case 68:
        case 69:
        case 70:
        case 71:
        case 72:
        case 73:
        case 74:
        case 75:
        case 76:
        case 77:
        case 78:
        case 79:
        case 80:
        case 81:
        case 82:
        case 83:
        case 84:
        case 85:
        case 86:
        case 87:
        case 88:
        case 89:
        case 90: {
          const advance = latin1IdentifierContinueLength(contents.subarray(this.current));
          this.end = this.current + advance;
          this.current = this.end as usize;
          this.stepWith(contents);
          if (this.codePoint >= 128) {
            while (isIdentifierContinue(this.codePoint)) this.stepWith(contents);
          }
          if ((this.codePoint as i32) !== 92) {
            // this code is so hot that if you save lexer.raw() into a temporary variable
            // it shows up in profiling
            this.identifier = this.raw();
            this.token = keyword(this.identifier) ?? T.TIdentifier;
          } else {
            const scanResult = this.scanIdentifierWithEscapes(IdentifierKind.Normal);
            this.identifier = scanResult.contents;
            this.token = scanResult.token;
          }
          break;
        }
        case 92: {
          const scanResult = this.scanIdentifierWithEscapes(IdentifierKind.Normal);
          this.identifier = scanResult.contents;
          this.token = scanResult.token;
          break;
        }
        case 46:
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
          this.parseNumericLiteralOrDot(contents);
          break;
        default:
          // Check for unusual whitespace characters
          if (isWhitespace(this.codePoint)) {
            this.stepWith(contents);
            continue;
          }
          if (isIdentifierStart(this.codePoint)) {
            this.stepWith(contents);
            while (isIdentifierContinue(this.codePoint)) this.stepWith(contents);
            if ((this.codePoint as i32) === 92) {
              const scanResult = this.scanIdentifierWithEscapes(IdentifierKind.Normal);
              this.identifier = scanResult.contents;
              this.token = scanResult.token;
            } else {
              this.token = T.TIdentifier as T;
              this.identifier = this.raw();
            }
            break outer;
          }
          this.end = this.current;
          this.token = T.TSyntaxError;
          // Mirror the `nextInsideJsxElement` fix (#30959): advance
          // `codePoint`/`current` past the bad byte so a subsequent
          // recovery `next()` dispatches on the *following* byte rather
          // than re-dispatching on the still-in-`codePoint` bad byte.
          // In the main lexer the byte that falls through to this arm
          // is invalid in main-lexer context too, so re-dispatch
          // currently stays in `TSyntaxError` and the duplicate-scope
          // panic isn't reachable — but keeping the `current > end`
          // invariant consistent across both dispatch tables means
          // future recovery code doesn't have to reason about one arm
          // that leaves the lexer with `current == end`. `end` was
          // already advanced above, so the error range `[start, end)`
          // is unchanged.
          this.stepWith(contents);
      }
      return;
    }
  }

  expected(this: Pinned<Lexer>, token: T): void {
    "use cold";
    if (this.isLogDisabled) throw new ThrownJsParserLexerError(JsParserLexerError.Backtrack);
    if (tokenToStringGet(token).length !== 0) {
      this.expectedString(tokenToStringGet(token));
      return;
    }
    this.unexpected();
  }

  unexpected(this: Pinned<Lexer>): void {
    "use cold";
    this.start = Math.min(this.start, this.end);
    const found = this.start === this.contents.length ? letters("end of file") : this.raw();
    addRangeError(this, this.range(), `Unexpected ${asUtf8(found)}`);
  }

  raw(this: Pinned<Lexer>): Bytes {
    "use inline";
    // `self.contents: &'a [u8]` — slice carries `'a` directly.
    return this.contents.subarray(this.start, this.end);
  }

  isContextualKeyword(this: Pinned<Lexer>, keyword: Bytes): boolean {
    "use inline";
    return this.token === T.TIdentifier && isSame(this.raw(), keyword);
  }

  expectedString(this: Pinned<Lexer>, text: Bytes): void {
    "use cold";
    if (this.prevTokenWasAwaitKeyword) {
      let notes: [Data] = [Data.default()];
      if (!locIsEmpty(this.fnOrArrowStartLoc)) {
        notes = [
          rangeData(
            this.source,
            rangeOfIdentifier(this.source, this.fnOrArrowStartLoc),
            letters('Consider adding the "async" keyword here'),
          ),
        ];
      }
      const notesPtr = subarray([notes[0]], 0, bitOf(!locIsEmpty(this.fnOrArrowStartLoc)));
      this.addRangeErrorWithNotes(this.range(), '"await" can only be used inside an "async" function', notesPtr);
      return;
    }
    if (this.contents.length !== this.start) {
      addRangeError(this, this.range(), `Expected ${asUtf8(text)} but found "${asUtf8(this.raw())}"`);
      return;
    }
    addRangeError(this, this.range(), `Expected ${asUtf8(text)} but found end of file`);
  }

  scanCommentText(this: Pinned<Lexer>, forPragma: boolean): void {
    const text = this.contents.subarray(this.start, this.end);
    const hasLegalAnnotation = text.length > 2 && text[2] === ch("!");
    const isMultilineComment = text.length > 1 && text[1] === ch("*");
    // Save the original comment text so we can subtract comments from the
    // character frequency analysis used by symbol minification
    if (this.trackComments) this.allComments.push(this.range());
    // Omit the trailing "*/" from the checks below
    const endCommentText = isMultilineComment ? text.length - 2 : text.length;
    if (this.trackReactSuppressions && !(this.hasReactHooksSuppressionBefore && this.hasReactHooksBlockSuppression)) {
      const body = text.subarray(0, endCommentText);
      const i = indexOf(body, letters("eslint-disable"));
      if (i !== null) {
        const after = body.subarray(i + 14);
        // Only `eslint-disable[-next-line] <rule>` with a word boundary; not `-line`.
        let matched: [boolean, Bytes] | null;
        if (hasPrefixComptime(after, letters("-next-line"))) {
          const rest = after.subarray(10);
          matched = rest.length === 0 || isAsciiBlank(rest[0]) ? [false, rest] : null;
        } else if (after.length === 0 || isAsciiBlank(after[0])) {
          matched = [true, after];
        } else {
          matched = null;
        }
        if (matched !== null) {
          const [isBlock, rest] = matched;
          if (contains(rest, letters("react-hooks/rules-of-hooks")) || contains(rest, letters("react-hooks/exhaustive-deps"))) {
            this.hasReactHooksSuppressionBefore = true;
            if (isBlock) this.hasReactHooksBlockSuppression = true;
          }
        }
      }
    }
    if (hasLegalAnnotation || this.preserveAllCommentsBefore) {
      // text = lexer.removeMultilineCommentIndent(lexer.source.contents[0..lexer.start], text);
      this.commentsToPreserveBefore.push(new Comment(text));
    }
    if (!forPragma) return;
    let rest = text.subarray(0, endCommentText);
    for (;;) {
      const i = indexOfAny(rest, letters("@#"));
      if (i === null) break;
      const c = rest[i];
      rest = rest.subarray(Math.min(i + 1, rest.length));
      if (c === ch("@") || c === ch("#")) {
        const offset = this.scanPragma(this.start + i + (text.length - rest.length), rest, CommentKind.MultiLine, PureAnnotation.Allow);
        // The min is necessary because the file could end
        // with a pragma and hasPrefixWithWordBoundary
        // returns true when that "word boundary" is EOF
        rest = rest.subarray(Math.min(offset, rest.length));
      }
    }
  }

  /**
   * Scans the body of a `/* ... * /` block comment, starting with
   * `this.codePoint` positioned on the `*` of the opening `/*`. On a
   * successful close (`* /`) it returns with the iterator just past the `/`.
   *
   * PERF: pulled out of `next()` (which is the single largest non-JSC symbol)
   * so the multi-line body + its SIMD skip don't share I-cache with the hot
   * ASCII identifier / whitespace / punctuator arms. `#[inline(never)]`
   * (not `#[cold]`) because block comments, while rare per-token, are common
   * enough in real source that we don't want the branch pessimized.
   */
  scanMultiLineCommentBody(this: Pinned<Lexer>): void {
    "use noinline";
    // PERF: keep the source slice register-resident — see `nextCodepointWith`.
    const contents = this.contents;
    // Consume the `*` of the opening `/*`.
    this.stepWith(contents);
    for (;;) {
      switch (this.codePoint) {
        case 42:
          this.stepWith(contents);
          if ((this.codePoint as i32) === 47) {
            this.stepWith(contents);
            return;
          }
          break;
        case 13:
        case 10:
        case 8232:
        case 8233:
          this.stepWith(contents);
          this.hasNewlineBefore = true;
          break;
        case -1:
          this.start = this.end;
          addSyntaxError(this, this.start, 'Expected "*/" to terminate multi-line comment');
          break;
        default:
          if (this.codePoint < 128) {
            const remainder = contents.subarray(this.current);
            if (remainder.length >= 0x200) {
              const more = skipToInterestingCharacterInMultilineComment(remainder);
              this.current += more;
              this.end = Math.max(this.current - 1, 0);
              this.stepWith(contents);
              continue;
            }
          }
          this.stepWith(contents);
      }
    }
  }

  /**
   * Handles the legacy `-->` HTML single-line close comment: emits the
   * warning and consumes the rest of the line. Entered with `this.codePoint`
   * on the `>` of `-->`.
   *
   * PERF: this is essentially never taken in real code — keep it fully out of
   * `next()`'s body so it never costs the hot arms any I-cache.
   */
  scanLegacyHtmlCloseComment(this: Pinned<Lexer>): void {
    "use cold";
    // Consume the `>` of `-->`.
    this.step();
    this.getLog().addRangeWarning(this.source, this.range(), TREATING_AS_THE);
    for (;;) {
      switch (this.codePoint) {
        case 13:
        case 10:
        case 8232:
        case 8233:
        case -1:
          return;
      }
      this.step();
    }
  }

  /**
   * This scans a "// comment" in a single pass over the input.
   *
   * PERF: outlined for the same reason as `scanMultiLineCommentBody` —
   * keep the SIMD newline scan, arena allocation, and pragma scanning out of
   * `next()`'s hot ASCII arms. `#[inline(never)]` (not `#[cold]`) because
   * `//` comments are common enough that we don't want the branch pessimized.
   */
  scanSingleLineComment(this: Pinned<Lexer>): void {
    "use noinline";
    // PERF: keep the source slice register-resident — see `nextCodepointWith`.
    const contents = this.contents;
    // Only the first `#` / `@` of a `//` comment can start a `__PURE__` annotation.
    let firstMarker: boolean = true;
    for (;;) {
      // Find index of newline (ASCII/Unicode), non-ASCII, '#', or '@'.
      const relativeIndex = indexOfNewlineOrNonAsciiOrHashOrAt(contents.subarray(this.current));
      if (relativeIndex !== null) {
        const absoluteIndex = this.current + relativeIndex;
        // Move TO the interesting char
        this.current = absoluteIndex;
        // Consume the interesting char, sets code_point, advances current
        this.stepWith(contents);
        switch (this.codePoint) {
          case 13:
          case 10:
          case 8232:
          case 8233:
            // Is it a line terminator?
            // Found the end of the comment line.
            // Stop scanning. Lexer state is ready for the next token.
            // EOF? Stop.
            return;
          case -1:
            return;
          case 35:
          case 64: {
            const pragmaTriggerPos = this.end;
            const pure =
              firstMarker && isAllWhitespace(contents.subarray(this.start + 2, pragmaTriggerPos))
                ? PureAnnotation.Allow
                : PureAnnotation.Ignore;
            firstMarker = false;
            const chunk = this.remaining();
            const more = this.scanPragma(pragmaTriggerPos, chunk, CommentKind.SingleLine, pure);
            this.current += more;
            // Non-ASCII (but not LS/PS), etc. Treat as normal comment char.
            // The character was consumed by step(). Let the outer loop continue.
            continue;
          }
          default:
            continue;
        }
      } else {
        // Highway found nothing until EOF
        // Consume the rest of the line.
        this.end = contents.length;
        this.current = contents.length;
        // Set EOF state
        this.codePoint = -1;
        // unreachable
        return;
      }
    }
  }

  /**
   * Scans the string for a pragma.
   * offset is used when there's an issue with the JSX pragma later on.
   * Returns the byte length to advance by if found, otherwise 0.
   */
  scanPragma(this: Pinned<Lexer>, offsetForErrors: usize, chunk: Bytes, comment: CommentKind, pure: PureAnnotation): usize {
    // A `//` comment ends at the line break, so a pragma argument stops there.
    const allowNewline = comment === CommentKind.SingleLine;
    if (pure === PureAnnotation.Allow && !this.hasPureCommentBefore) {
      if (hasPrefixWithWordBoundary(chunk, letters("__PURE__"))) {
        this.hasPureCommentBefore = true;
        return "__PURE__".length;
      }
    }
    if (hasPrefixWithWordBoundary(chunk, letters("jsx"))) {
      const span = pragmaArgScan(this.start + offsetForErrors, letters("jsx"), chunk, allowNewline);
      if (span !== null) {
        this.jsxPragma._jsx = span;
        return "jsx".length + (span.range.len > 0 ? span.range.len : 0);
      }
    } else if (hasPrefixWithWordBoundary(chunk, letters("jsxFrag"))) {
      const span = pragmaArgScan(this.start + offsetForErrors, letters("jsxFrag"), chunk, allowNewline);
      if (span !== null) {
        this.jsxPragma._jsxFrag = span;
        return "jsxFrag".length + (span.range.len > 0 ? span.range.len : 0);
      }
    } else if (hasPrefixWithWordBoundary(chunk, letters("jsxRuntime"))) {
      const span = pragmaArgScan(this.start + offsetForErrors, letters("jsxRuntime"), chunk, allowNewline);
      if (span !== null) {
        this.jsxPragma._jsxRuntime = span;
        return "jsxRuntime".length + (span.range.len > 0 ? span.range.len : 0);
      }
    } else if (hasPrefixWithWordBoundary(chunk, letters("jsxImportSource"))) {
      const span = pragmaArgScan(this.start + offsetForErrors, letters("jsxImportSource"), chunk, allowNewline);
      if (span !== null) {
        this.jsxPragma._jsxImportSource = span;
        return "jsxImportSource".length + (span.range.len > 0 ? span.range.len : 0);
      }
    } else if (chunk.length > " sourceMappingURL=".length && startsWithText(chunk, " sourceMappingURL=")) {
      // Check includes space for prefix
      const ref = new Ref<Span | null>(this.sourceMappingUrl);
      const result = pragmaArgScanSourceMappingUrlValue(this.start, offsetForErrors, chunk, ref);
      this.sourceMappingUrl = ref.value;
      return result;
    }
    return 0;
  }

  range(this: Pinned<Lexer>): Range {
    // Saturate on overflow.
    const x = this.end - this.start;
    return new Range(usize2loc(this.start), x <= 0x7fffffff ? x : 0x7fffffff);
  }

  /**
   * `log` is *not* tied to `'a`: the lexer stores it as `NonNull<Log>` (see
   * the `log` field doc) and the caller must keep the pointee alive for the
   * lexer's lifetime. The looser bound lets `'a` (which `Ast<'a>` borrows
   * through `arena`) outlive a stack-local scratch log.
   */
  static initWithoutReading(log: Log, source: Pinned<Source>): Lexer {
    // Deref `Cow<'static,[u8]>` once; the resulting `&[u8]` borrows
    // `*source` (lifetime `'a`) regardless of Cow arm, so it is sound to
    // cache for the lexer's lifetime.
    const contents = source.getContents();
    return new Lexer(
      log,
      source,
      contents,
      /* current */ 0,
      /* start */ 0,
      /* end */ 0,
      /* approximateNewlineCount */ 0,
      /* previousBackslashQuoteInJsx */ RANGE_NONE,
      /* token */ T.TEndOfFile,
      /* hasNewlineBefore */ false,
      /* hasPureCommentBefore */ false,
      /* hasReactHooksSuppressionBefore */ false,
      /* hasReactHooksBlockSuppression */ false,
      /* preserveAllCommentsBefore */ false,
      /* isLegacyOctalLiteral */ false,
      /* isLogDisabled */ false,
      /* commentsToPreserveBefore */ new Vec<Comment>(),
      /* codePoint */ -1,
      /* identifier */ NOTHING,
      JSXPragma.default(),
      /* sourceMappingUrl */ null,
      /* number */ 0,
      /* rescanCloseBraceAsTemplateToken */ false,
      /* prevErrorLoc */ LOC_EMPTY,
      /* prevTokenWasAwaitKeyword */ false,
      /* fnOrArrowStartLoc */ LOC_EMPTY,
      /* regexFlagsStart */ null,
      { kind: StringLiteralRawKind.Ascii, value: NOTHING },
      /* stringLiteralStart */ 0,
      /* tempBufferU16 */ new Vec<u16>(),
      /* trackComments */ false,
      /* trackReactSuppressions */ false,
      /* jscBuiltinSyntax */ false,
      /* allComments */ new Vec<Range>(),
    );
  }

  toUtf8EString(this: Pinned<Lexer>): EString {
    "use inline";
    const res = pinned(toEString(this));
    res.toUtf8();
    return res.moved();
  }

  scanRegExp(this: Pinned<Lexer>): void {
    this.regexFlagsStart = null as u16 | null;
    for (;;) {
      if (this.codePoint === 47) {
        this.step();
        let hasSetFlagsStart: boolean = false;
        let flags = integerBitSetInitEmpty();
        while (isIdentifierContinue(this.codePoint)) {
          switch (this.codePoint as i32) {
            case 100:
            case 103:
            case 105:
            case 109:
            case 115:
            case 117:
            case 121:
            case 118: {
              if (!hasSetFlagsStart) {
                this.regexFlagsStart = (this.end - this.start) & 0xffff;
                hasSetFlagsStart = true;
              }
              const flag = (MAX_FLAG - this.codePoint) & 255;
              if (integerBitSetIsSet(flags, flag, 22)) {
                addError(this, this.current, `Duplicate flag "${utf8Of(fromU32(this.codePoint >>> 0) ?? 65533)}" in regular expression`);
              }
              flags = integerBitSetSet(flags, flag, 22);
              this.step();
              break;
            }
            default:
              addError(this, this.current, `Invalid flag "${utf8Of(fromU32(this.codePoint >>> 0) ?? 65533)}" in regular expression`);
              this.step();
          }
        }
        return;
      }
      if (this.codePoint === 91) {
        this.step();
        while ((this.codePoint as i32) !== 93) this.scanRegExpValidateAndStep();
        this.step();
      } else {
        this.scanRegExpValidateAndStep();
      }
    }
  }

  utf16ToString(this: Pinned<Lexer>, js: Lasting<u16[]>): Bytes {
    "use inline";
    // Transcode into a temporary Vec and dupe into the arena.
    const owned = pinned(toUtf8AllocWithType(js));
    return allocSliceCopy2(owned.bytes());
  }

  nextInsideJsxElement(this: Pinned<Lexer>): void {
    this.hasNewlineBefore = false;
    outer: for (;;) {
      this.start = this.end;
      this.token = T.TEndOfFile as T;
      switch (this.codePoint) {
        case -1:
          this.token = T.TEndOfFile as T;
          break;
        case 13:
        case 10:
        case 8232:
        case 8233:
          this.step();
          this.hasNewlineBefore = true;
          continue;
        case 9:
        case 32:
          this.step();
          continue;
        case 46:
          this.step();
          this.token = T.TDot as T;
          break;
        case 61:
          this.step();
          this.token = T.TEquals as T;
          break;
        case 123:
          this.step();
          this.token = T.TOpenBrace as T;
          break;
        case 125:
          this.step();
          this.token = T.TCloseBrace as T;
          break;
        case 60:
          this.step();
          this.token = T.TLessThan as T;
          break;
        case 62:
          this.step();
          this.token = T.TGreaterThan as T;
          break;
        case 47:
          // '/' or '//' or '/* ... */'
          this.step();
          if (this.codePoint === 47) {
            outer2: for (;;) {
              this.step();
              switch (this.codePoint as i32) {
                case 13:
                case 10:
                case 8232:
                case 8233:
                case -1:
                  break outer2;
              }
            }
            continue;
          }
          if ((this.codePoint as i32) === 42) {
            this.step();
            outer2: for (;;) {
              switch (this.codePoint) {
                case 42:
                  this.step();
                  if (this.codePoint === 47) {
                    this.step();
                    break outer2;
                  }
                  break;
                case 13:
                case 10:
                case 8232:
                case 8233:
                  this.step();
                  this.hasNewlineBefore = true;
                  break;
                case -1:
                  this.start = this.end;
                  addSyntaxError(this, this.start, 'Expected "*/" to terminate multi-line comment');
                  break;
                default:
                  this.step();
              }
            }
            continue;
          }
          this.token = T.TSlash as T;
          break;
        case 39:
          this.step();
          this.parseJsxStringLiteral(39);
          break;
        case 34:
          this.step();
          this.parseJsxStringLiteral(34);
          break;
        default:
          if (isWhitespace(this.codePoint)) {
            this.step();
            continue;
          }
          if (isIdentifierStart(this.codePoint)) {
            this.step();
            while (isIdentifierContinue(this.codePoint) || (this.codePoint as i32) === 45) this.step();
            // Parse JSX namespaces. These are not supported by React or TypeScript
            // but someone using JSX syntax in more obscure ways may find a use for
            // them. A namespaced name is just always turned into a string so you
            // can't use this feature to reference JavaScript identifiers.
            if ((this.codePoint as i32) === 58) {
              this.step();
              if (isIdentifierStart(this.codePoint)) {
                while (isIdentifierContinue(this.codePoint) || (this.codePoint as i32) === 45) this.step();
              } else {
                addSyntaxError(this, this.range().endI(), `Expected identifier after "${asUtf8(this.raw())}" in namespaced JSX name`);
              }
            }
            this.identifier = this.raw();
            this.token = T.TIdentifier as T;
            break outer;
          }
          this.end = this.current;
          this.token = T.TSyntaxError;
          // Advance `codePoint`/`current` past the bad byte so that a
          // subsequent recovery `next()` (e.g. via `expect(...)` inside
          // `parseJsxPropValueIdentifier`) dispatches on the *following*
          // byte instead of re-dispatching on the still-in-`codePoint` bad
          // byte. Without this step the recovery `next()` synthesises a
          // zero-length token at the offset of the next byte, and the byte
          // after that then gets tokenised a second time at the same
          // `start` — the parser pushes two `FunctionArgs` scopes at that
          // offset in `parseParenExpr` and trips the strict-monotonicity
          // debug assertion in `pushScopeForParsePass` (see #30959).
          // `end` was already advanced above, so the step below only moves
          // `current`/`codePoint` forward and leaves the error range
          // `[start, end)` intact.
          this.step();
      }
      return;
    }
  }

  parseJsxStringLiteral<QUOTE extends Exact<number>>(this: Pinned<Lexer>, quote: QUOTE): void {
    let backslash = RANGE_NONE;
    let needsDecode: boolean = false;
    for (;;) {
      matched: {
        switch (this.codePoint) {
          case -1:
            syntaxError_Lexer(this);
            break matched;
          case 38:
            needsDecode = true;
            this.step();
            break matched;
          case 92: {
            backslash = new Range(this.end, 1);
            this.step();
            // JSX string literals do not support escaping
            // They're "pre" escaped
            // vertical tab
            const c = this.codePoint as i32;
            if (c === 117 || c === 12 || c === 0 || c === 9 || c === 11 || c === 8) needsDecode = true;
            continue;
          }
        }
        const c = this.codePoint;
        if (c === quote) {
          if (backslash.len > 0) {
            backslash = backslash.withLen((backslash.len + 1) | 0);
            this.previousBackslashQuoteInJsx = backslash;
          }
          this.step();
          break;
        }
        // Non-ASCII strings need the slow path
        if (this.codePoint >= 128) needsDecode = true;
        this.step();
      }
      backslash = RANGE_NONE;
    }
    this.token = T.TStringLiteral;
    const rawContentSlice = this.contents.subarray(this.start + 1, this.end - 1);
    if (needsDecode) {
      const tmp = pinned(this.tempBufferU16.taken());
      tmp.reserve(rawContentSlice.length);
      const res = failureOf(() => this.fixWhitespaceAndDecodeJsxEntities(rawContentSlice, tmp), ThrownJsParserLexerError);
      if (res instanceof ThrownJsParserLexerError) {
        const e = res.error;
        tmp.length = 0;
        this.tempBufferU16.become(tmp);
        throw new ThrownJsParserLexerError(e);
      }
      this.stringLiteralRaw = { kind: StringLiteralRawKind.Utf16, value: allocSliceCopy<u16>(tmp.all()) } as StringLiteralRaw;
      tmp.length = 0;
      this.tempBufferU16.become(tmp);
    } else {
      this.stringLiteralRaw = { kind: StringLiteralRawKind.Ascii, value: rawContentSlice } as StringLiteralRaw;
    }
  }

  expectJsxElementChild(this: Pinned<Lexer>, token: T): void {
    "use inline";
    if (this.token !== token) this.expected(token);
    this.nextJsxElementChild();
  }

  nextJsxElementChild(this: Pinned<Lexer>): void {
    this.hasNewlineBefore = false;
    const originalStart = this.end;
    for (;;) {
      this.start = this.end;
      this.token = T.TEndOfFile as T;
      switch (this.codePoint) {
        case -1:
          this.token = T.TEndOfFile as T;
          break;
        case 123:
          this.step();
          this.token = T.TOpenBrace as T;
          break;
        case 60:
          this.step();
          this.token = T.TLessThan as T;
          break;
        default: {
          let needsFixing: boolean = false;
          outer2: for (;;) {
            switch (this.codePoint) {
              case -1:
                syntaxError_Lexer(this);
                break;
              case 38:
              case 13:
              case 10:
              case 8232:
              case 8233:
                needsFixing = true;
                this.step();
                break;
              case 123:
              case 60:
                break outer2;
              default:
                // Non-ASCII strings need the slow path
                needsFixing = needsFixing || this.codePoint >= 128;
                this.step();
            }
          }
          this.token = T.TStringLiteral;
          const rawContentSlice = this.contents.subarray(originalStart, this.end);
          if (needsFixing) {
            const tmp = pinned(this.tempBufferU16.taken());
            tmp.reserve(rawContentSlice.length);
            const res = failureOf(() => this.fixWhitespaceAndDecodeJsxEntities(rawContentSlice, tmp), ThrownJsParserLexerError);
            if (res instanceof ThrownJsParserLexerError) {
              const e = res.error;
              tmp.length = 0;
              this.tempBufferU16.become(tmp);
              throw new ThrownJsParserLexerError(e);
            }
            this.stringLiteralRaw = { kind: StringLiteralRawKind.Utf16, value: allocSliceCopy<u16>(tmp.all()) } as StringLiteralRaw;
            const wasEmpty = tmp.length === 0;
            tmp.length = 0;
            this.tempBufferU16.become(tmp);
            if (wasEmpty) {
              this.hasNewlineBefore = true;
              continue;
            }
          } else {
            this.stringLiteralRaw = { kind: StringLiteralRawKind.Ascii, value: rawContentSlice } as StringLiteralRaw;
          }
        }
      }
      break;
    }
  }

  fixWhitespaceAndDecodeJsxEntities(this: Pinned<Lexer>, text: Bytes, decoded: Pinned<Vec<u16>>): void {
    let afterLastNonWhitespace: u32 | null = null;
    // Trim whitespace off the end of the first line
    let firstNonWhitespace: u32 | null = 0;
    const iterator = NewCodePointIterator.init(text);
    let cursor = Cursor.default();
    for (;;) {
      const ref = new Ref<Cursor>(cursor);
      const result = iterator.next(ref);
      cursor = ref.value;
      if (!result) break;
      switch (cursor.c) {
        case 13:
        case 10:
        case 8232:
        case 8233:
          if (firstNonWhitespace !== null && afterLastNonWhitespace !== null) {
            // Newline
            if (decoded.length !== 0) decoded.push(32);
            // Trim whitespace off the start and end of lines in the middle
            this.decodeJsxEntities(text.subarray(firstNonWhitespace, afterLastNonWhitespace), decoded);
          }
          // Reset for the next line
          firstNonWhitespace = null;
          break;
        case 9:
        case 32:
          break;
        default:
          // Check for unusual whitespace characters
          if (!isWhitespace(cursor.c)) {
            afterLastNonWhitespace = (cursor.i + cursor.width) >>> 0;
            if (firstNonWhitespace === null) firstNonWhitespace = cursor.i;
          }
      }
    }
    if (firstNonWhitespace !== null) {
      if (decoded.length !== 0) decoded.push(32);
      this.decodeJsxEntities(text.subarray(firstNonWhitespace), decoded);
    }
  }

  maybeDecodeJsxEntity(this: Pinned<Lexer>, text: Bytes, cursor: Ref<Cursor>): void {
    const length = immutableIndexOfChar(text.subarray(cursor.value.width + cursor.value.i), ch(";"));
    if (length !== null) {
      const end = cursor.value.width + cursor.value.i;
      const entity = text.subarray(end, end + length);
      if (entity.length === 0) return;
      if (entity[0] === ch("#")) {
        let number = entity.subarray(1);
        let base: u8 = 10;
        if (number.length > 1 && number[0] === ch("x")) {
          number = number.subarray(1);
          base = 16;
        }
        // Note: bytes-based integer parse — source bytes are
        // not guaranteed UTF-8 so we never round-trip through &str (PORTING.md §Strings).
        // Also reject values outside the Unicode range (0..=0x10FFFF); otherwise
        // `pushCodepointUtf16` hits `debug_assert`s in `u16Lead`/`u16Trail`
        // (release builds would silently encode garbage surrogate pairs).
        let result: i32 | ThrownParseIntError;
        try {
          result = parseInt<i32>(number, base, i32TryFromTryFrom, i32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = e;
        }
        let x: i32;
        if (!(result instanceof ThrownParseIntError) && result >= 0 && result <= 0x10ffff) {
          x = result;
        } else {
          if (!(result instanceof ThrownParseIntError)) {
            addError(this, this.start, `JSX entity escape is too big: ${asUtf8(entity)}`);
            x = UNICODE_REPLACEMENT;
          } else {
            if (!(result instanceof ThrownParseIntError)) unreachable();
            const err = result.error;
            if (err === ParseIntError.InvalidCharacter) {
              addError(this, this.start, `Invalid JSX entity escape: ${asUtf8(entity)}`);
            } else {
              addError(this, this.start, `JSX entity escape is too big: ${asUtf8(entity)}`);
            }
            x = UNICODE_REPLACEMENT;
          }
        }
        cursor.value = cursor.value.withC(x);
        cursor.value = cursor.value.withI((cursor.value.i + ((length + 1) >>> 0)) >>> 0);
        cursor.value = cursor.value.withWidth(1);
        return;
      }
      const ent = jsxentityGet(entity);
      if (ent !== null) {
        cursor.value = cursor.value.withC(ent);
        cursor.value = cursor.value.withI((cursor.value.i + ((length + 1) >>> 0)) >>> 0);
      }
    }
  }

  decodeJsxEntities(this: Pinned<Lexer>, text: Bytes, out: Pinned<Vec<u16>>): void {
    const iterator = NewCodePointIterator.init(text);
    let cursor = Cursor.default();
    for (;;) {
      const ref = new Ref<Cursor>(cursor);
      const result = iterator.next(ref);
      cursor = ref.value;
      if (!result) break;
      if (cursor.c === 38) {
        const ref = new Ref<Cursor>(cursor);
        this.maybeDecodeJsxEntity(text, ref);
        cursor = ref.value;
      }
      pushCodepointUtf16(out, cursor.c >>> 0);
    }
  }

  expectInsideJsxElement(this: Pinned<Lexer>, token: T): void {
    "use inline";
    if (this.token !== token) {
      this.expected(token);
      throw new ThrownJsParserLexerError(JsParserLexerError.SyntaxError);
    }
    this.nextInsideJsxElement();
  }

  expectInsideJsxElementWithName(this: Pinned<Lexer>, token: T, name: Bytes): void {
    "use inline";
    if (this.token !== token) {
      this.expectedString(name);
      throw new ThrownJsParserLexerError(JsParserLexerError.SyntaxError);
    }
    this.nextInsideJsxElement();
  }

  scanRegExpValidateAndStep(this: Pinned<Lexer>): void {
    "use inline";
    if (this.codePoint === 92) this.step();
    switch (this.codePoint) {
      case 13:
      case 10:
      case 8232:
      case 8233:
        // Newlines aren't allowed in regular expressions
        // EOF
        syntaxError_Lexer(this);
        break;
      case -1:
        syntaxError_Lexer(this);
        break;
      default:
        this.step();
    }
  }

  getRescanCloseBraceAsTemplateToken(this: Pinned<Lexer>): void {
    "use inline";
    if (this.token !== T.TCloseBrace) this.expected(T.TCloseBrace);
    this.rescanCloseBraceAsTemplateToken = true;
    this.codePoint = 96;
    this.current = this.end;
    this.end--;
    this.next();
    this.rescanCloseBraceAsTemplateToken = false;
  }

  rawTemplateContents(this: Pinned<Lexer>): Bytes {
    let text = NOTHING;
    const token = this.token;
    if (token === T.TNoSubstitutionTemplateLiteral || token === T.TTemplateTail) {
      text = this.contents.subarray(this.start + 1, this.end - 1);
    } else if (token === T.TTemplateMiddle || token === T.TTemplateHead) {
      text = this.contents.subarray(this.start + 1, this.end - 2);
    }
    // `text` already borrows `self.source: &'a Source<'a>` → `&'a [u8]`.
    if (immutableIndexOfChar(text, 13) === null) return text;
    // From the specification:
    //
    // 11.8.6.1 Static Semantics: TV and TRV
    //
    // TV excludes the code units of LineContinuation while TRV includes
    // them. <CR><LF> and <CR> LineTerminatorSequences are normalized to
    // <LF> for both TV and TRV. An explicit EscapeSequence is needed to
    // include a <CR> or <CR><LF> sequence.
    const bytes = pinned(Buf.of(text));
    let end: usize = 0;
    let i: usize = 0;
    let c: u8;
    while (i < bytes.length) {
      c = bytes.room[i];
      i++;
      if (c === 13) {
        // Convert '\r\n' into '\n'
        if (i < bytes.length && bytes.room[i] === 10) i++;
        // Convert '\r' into '\n'
        c = 10;
      }
      bytes.room[end] = c;
      end++;
    }
    bytes.truncate(end);
    return allocSliceCopy2(bytes.bytes());
  }

  parseNumericLiteralOrDot(this: Pinned<Lexer>, contents: Bytes): void {
    // Number or dot;
    const first = this.codePoint;
    this.stepWith(contents);
    // Dot without a digit after it;
    if (first === 46 && (this.codePoint < 48 || this.codePoint > 57)) {
      // "..."
      if (this.codePoint === 46 && this.current < contents.length && contents[this.current] === ch(".")) {
        this.stepWith(contents);
        this.stepWith(contents);
        this.token = T.TDotDotDot as T;
        return;
      }
      // "."
      this.token = T.TDot as T;
      return;
    }
    let underscoreCount: usize = 0;
    let lastUnderscoreEnd: usize = 0;
    let hasDotOrExponent = first === 46;
    let base = Math.fround(0);
    this.isLegacyOctalLiteral = false;
    // Assume this is a number, but potentially change to a bigint later;
    this.token = T.TNumericLiteral as T;
    // Check for binary, octal, or hexadecimal literal;
    if (first === 48) {
      switch (this.codePoint) {
        case 98:
        case 66:
          base = Math.fround(2);
          break;
        case 111:
        case 79:
          base = Math.fround(8);
          break;
        case 120:
        case 88:
          base = Math.fround(16);
          break;
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 95:
          base = Math.fround(8);
          this.isLegacyOctalLiteral = true;
          break;
      }
    }
    if (base !== Math.fround(0)) {
      // Integer literal;
      let isFirst: boolean = true;
      let isInvalidLegacyOctalLiteral: boolean = false;
      let integer = RadixInteger.default();
      const bitsPerDigit = base === Math.fround(2) ? 1 : base === Math.fround(8) ? 3 : 4;
      if (!this.isLegacyOctalLiteral) this.stepWith(contents);
      outer: for (;;) {
        switch (this.codePoint) {
          case 95:
            // Cannot have multiple underscores in a row;
            if (lastUnderscoreEnd > 0 && this.end === lastUnderscoreEnd + 1) syntaxError_Lexer(this);
            // The first digit must exist;
            if (isFirst || this.isLegacyOctalLiteral) syntaxError_Lexer(this);
            lastUnderscoreEnd = this.end;
            underscoreCount++;
            break;
          case 48:
          case 49: {
            const ref = new Ref<RadixInteger>(integer);
            ref.value = ref.value.pushDigit(bitsPerDigit, ((this.codePoint - 48) | 0) >>> 0);
            integer = ref.value;
            break;
          }
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55: {
            if (base === Math.fround(2)) syntaxError_Lexer(this);
            const ref = new Ref<RadixInteger>(integer);
            ref.value = ref.value.pushDigit(bitsPerDigit, ((this.codePoint - 48) | 0) >>> 0);
            integer = ref.value;
            break;
          }
          case 56:
          case 57: {
            if (this.isLegacyOctalLiteral) isInvalidLegacyOctalLiteral = true;
            else if (base < Math.fround(10)) syntaxError_Lexer(this);
            const ref = new Ref<RadixInteger>(integer);
            ref.value = ref.value.pushDigit(bitsPerDigit, ((this.codePoint - 48) | 0) >>> 0);
            integer = ref.value;
            break;
          }
          case 65:
          case 66:
          case 67:
          case 68:
          case 69:
          case 70: {
            if (base !== Math.fround(16)) syntaxError_Lexer(this);
            const ref = new Ref<RadixInteger>(integer);
            ref.value = ref.value.pushDigit(bitsPerDigit, ((((this.codePoint + 10) | 0) - 65) | 0) >>> 0);
            integer = ref.value;
            break;
          }
          case 97:
          case 98:
          case 99:
          case 100:
          case 101:
          case 102: {
            if (base !== Math.fround(16)) syntaxError_Lexer(this);
            const ref = new Ref<RadixInteger>(integer);
            ref.value = ref.value.pushDigit(bitsPerDigit, ((((this.codePoint + 10) | 0) - 97) | 0) >>> 0);
            integer = ref.value;
            break;
          }
          default:
            // The first digit must exist;
            if (isFirst) syntaxError_Lexer(this);
            break outer;
        }
        this.stepWith(contents);
        isFirst = false;
      }
      this.number = integer.toF64();
      const isBigIntegerLiteral = this.codePoint === 110 && !hasDotOrExponent;
      // Slow path: do we need to re-scan the input as text?
      if (isBigIntegerLiteral || isInvalidLegacyOctalLiteral) {
        let text = this.raw();
        // Can't use a leading zero for bigint literals;
        if (isBigIntegerLiteral && this.isLegacyOctalLiteral) syntaxError_Lexer(this);
        if (underscoreCount > 0) {
          const bytes = allocSliceFillDefault_U8(text.length - underscoreCount);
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
          // Store bigints as text to avoid precision loss;
          this.identifier = text;
        } else if (isInvalidLegacyOctalLiteral) {
          // The specification forbids underscores in this case;
          let num: number | ThrownInvalidCharacter;
          try {
            num = fmtParseDouble(text);
          } catch (e) {
            if (!(e instanceof ThrownInvalidCharacter)) throw e;
            num = e;
          }
          if (!(num instanceof ThrownInvalidCharacter)) {
            this.number = num;
          } else {
            addSyntaxError(this, this.start, `Invalid number ${asUtf8(text)}`);
          }
        }
      }
    } else {
      // Floating-point literal;
      const isInvalidLegacyOctalLiteral = first === 48 && (this.codePoint === 56 || this.codePoint === 57);
      // Initial digits;
      for (;;) {
        if (this.codePoint < 48 || this.codePoint > 57) {
          if ((this.codePoint as i32) !== 95) break;
          // Cannot have multiple underscores in a row;
          // Cannot have multiple underscores in a row;
          // Cannot have multiple underscores in a row;
          if (lastUnderscoreEnd > 0 && (this.end as usize) === lastUnderscoreEnd + 1) syntaxError_Lexer(this);
          if (isInvalidLegacyOctalLiteral) syntaxError_Lexer(this);
          lastUnderscoreEnd = this.end as usize;
          underscoreCount++;
        }
        this.stepWith(contents);
      }
      // Fractional digits;
      if (first !== 46 && (this.codePoint as i32) === 46) {
        // An underscore must not come last;
        if (lastUnderscoreEnd > 0 && (this.end as usize) === lastUnderscoreEnd + 1) {
          this.end--;
          syntaxError_Lexer(this);
        }
        hasDotOrExponent = true;
        this.stepWith(contents);
        if ((this.codePoint as i32) === 95) syntaxError_Lexer(this);
        for (;;) {
          if (this.codePoint < 48 || this.codePoint > 57) {
            if ((this.codePoint as i32) !== 95) break;
            if (lastUnderscoreEnd > 0 && (this.end as usize) === lastUnderscoreEnd + 1) syntaxError_Lexer(this);
            lastUnderscoreEnd = this.end as usize;
            underscoreCount++;
          }
          this.stepWith(contents);
        }
      }
      // Exponent;
      if ((this.codePoint as i32) === 101 || (this.codePoint as i32) === 69) {
        // An underscore must not come last;
        if (lastUnderscoreEnd > 0 && (this.end as usize) === lastUnderscoreEnd + 1) {
          this.end--;
          syntaxError_Lexer(this);
        }
        hasDotOrExponent = true;
        this.stepWith(contents);
        if ((this.codePoint as i32) === 43 || (this.codePoint as i32) === 45) this.stepWith(contents);
        if (this.codePoint < 48 || this.codePoint > 57) syntaxError_Lexer(this);
        for (;;) {
          if (this.codePoint < 48 || this.codePoint > 57) {
            if ((this.codePoint as i32) !== 95) break;
            if (lastUnderscoreEnd > 0 && this.end === lastUnderscoreEnd + 1) syntaxError_Lexer(this);
            lastUnderscoreEnd = this.end;
            underscoreCount++;
          }
          this.stepWith(contents);
        }
      }
      // Take a slice of the text to parse;
      let text = this.raw();
      // Filter out underscores;
      // Filter out underscores;
      if (underscoreCount > 0) {
        let i: usize = 0;
        const bytes = allocSliceFillDefault_U8(text.length - underscoreCount);
        for (const char of text) {
          if (char !== ch("_")) {
            bytes[i] = char;
            i++;
          }
        }
        text = bytes;
      }
      if (this.codePoint === 110 && !hasDotOrExponent) {
        // The only bigint literal that can start with 0 is "0n"
        if (text.length > 1 && first === 48) syntaxError_Lexer(this);
        this.identifier = text;
      } else if (!hasDotOrExponent && this.end - this.start < 10) {
        // Parse a 32-bit integer (very fast path);
        let number: u32 = 0;
        for (const c of text) number = ((Math.imul(number, 10) >>> 0) + ((c - ch("0")) & 255)) >>> 0;
        this.number = number;
      } else {
        // Parse a double-precision floating-point number
        let num: number | ThrownInvalidCharacter;
        try {
          num = fmtParseDouble(text);
        } catch (e) {
          if (!(e instanceof ThrownInvalidCharacter)) throw e;
          num = e;
        }
        if (!(num instanceof ThrownInvalidCharacter)) this.number = num;
        else addSyntaxError(this, this.start, "Invalid number");
      }
    }
    // An underscore must not come last;
    if (lastUnderscoreEnd > 0 && this.end === lastUnderscoreEnd + 1) {
      this.end--;
      syntaxError_Lexer(this);
    }
    // Handle bigint literals after the underscore-at-end check above;
    if (this.codePoint === 110 && !hasDotOrExponent) {
      this.token = T.TBigIntegerLiteral;
      this.stepWith(contents);
    }
    // Identifiers can't occur immediately after numbers;
    if (isIdentifierStart(this.codePoint)) syntaxError_Lexer(this);
  }
}

const MAX_FLAG: u8 = ch("y");

export function isIdentifierStart(codepoint: i32): boolean {
  return stringIdentifierIsIdentifierStart(codepoint);
}

export function isIdentifierContinue(codepoint: i32): boolean {
  return isIdentifierPart(codepoint);
}

export function rangeOfIdentifier(source: Pinned<Source>, loc: Loc): Range {
  const contents = source.contents;
  if (loc === -1 || loc >= cowDeref_U8s(contents).length) return RANGE_NONE;
  const iter = NewCodePointIterator.init(cowDeref_U8s(contents).subarray(locToUsize(loc)));
  let cursor = Cursor.default();
  let r: Range = new Range(loc, 0);
  if (iter.bytes.length === 0) return r;
  const text = iter.bytes;
  const end = text.length;
  const ref = new Ref<Cursor>(cursor);
  const result = iter.next(ref);
  cursor = ref.value;
  if (!result) return r;
  // Handle private names
  if (cursor.c === 35) {
    const ref = new Ref<Cursor>(cursor);
    const result = iter.next(ref);
    cursor = ref.value;
    if (!result) {
      r = r.withLen(1);
      return r;
    }
  }
  if (isIdentifierStart(cursor.c) || cursor.c === 92) {
    for (;;) {
      const ref = new Ref<Cursor>(cursor);
      const result = iter.next(ref);
      cursor = ref.value;
      if (!result) break;
      if (cursor.c === 92) {
        // Search for the end of the identifier
        // Skip over bracketed unicode escapes such as "\u{10000}"
        if ((cursor.i + 2) >>> 0 < end && text[cursor.i + 1] === ch("u") && text[cursor.i + 2] === ch("{")) {
          cursor = cursor.withI((cursor.i + 2) >>> 0);
          while (cursor.i < end) {
            if (text[cursor.i] === ch("}")) {
              cursor = cursor.withI((cursor.i + 1) >>> 0);
              break;
            }
            cursor = cursor.withI((cursor.i + 1) >>> 0);
          }
        }
      } else if (!isIdentifierContinue(cursor.c)) {
        r = r.withLen(cursor.i);
        return r;
      }
    }
    r = r.withLen(cursor.i);
  }
  return r;
}

function latin1IdentifierContinueLength(name: Bytes): usize {
  "use inline";
  // We don't use SIMD for this because the input will be very short.
  return latin1IdentifierContinueLengthScalar(name);
}

function latin1IdentifierContinueLengthScalar(name: Bytes): usize {
  "use inline";
  for (let i = 0; i < name.length; i++) {
    const c = name[i];
    switch (c) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
      case ch("$"):
      case ch("_"):
        break;
      default:
        return i;
    }
  }
  return name.length;
}

const enum CommentKind {
  SingleLine,
  MultiLine,
}

/** Whether a `__PURE__` match at this position marks the next call. */
const enum PureAnnotation {
  Allow,
  Ignore,
}

function pragmaArgIsNewline(c: i32): boolean {
  "use inline";
  return c === 13 || c === 10 || c === 8232 || c === 8233;
}

/**
 * "//# sourceMappingURL=data:/adspaoksdpkz"
 *                       ^^^^^^^^^^^^^^^^^^
 */
function pragmaArgScanSourceMappingUrlValue(start: usize, offsetForErrors: usize, chunk: Bytes, result: Ref<Span | null>): usize {
  // Slice containing only the potential argument
  const urlAndRestOfCode = chunk.subarray(PREFIX);
  const delimiterPosInArg = immutableIndexOfSpaceOrNewlineOrNonAscii(urlAndRestOfCode, 0);
  let urlLen: usize;
  if (delimiterPosInArg !== null) {
    // SIMD found the delimiter at index 'delimiter_pos_in_arg' relative to url start.
    // The argument's length is exactly this index.
    urlLen = delimiterPosInArg;
  } else {
    // SIMD found no delimiter in the entire url.
    // The argument is the whole chunk.
    urlLen = urlAndRestOfCode.length;
  }
  // Now we have the correct argument length (url_len) and the argument text.
  const url = urlAndRestOfCode.subarray(0, urlLen);
  // Calculate absolute start location of the argument
  const absoluteArgStart = start + offsetForErrors + PREFIX;
  // Correct length
  // Correct start
  result.value = new Span(url, new Range(absoluteArgStart, urlLen));
  // Return total length consumed from the start of the chunk
  // Correct total length
  return PREFIX + urlLen;
}

const PREFIX: u32 = " sourceMappingURL=".length >>> 0;

function pragmaArgScan(offset_: usize, pragma: Bytes, text_: Bytes, allowNewline: boolean): Span | null {
  let text = text_.subarray(pragma.length);
  let iter = NewCodePointIterator.init(text);
  let cursor = Cursor.default();
  const ref = new Ref<Cursor>(cursor);
  const result = iter.next(ref);
  cursor = ref.value;
  if (!result) return null;
  // One or more whitespace characters
  if (!isWhitespace(cursor.c)) return null;
  while (isWhitespace(cursor.c)) {
    const ref = new Ref<Cursor>(cursor);
    const result = iter.next(ref);
    cursor = ref.value;
    if (!result) break;
  }
  const start = cursor.i;
  text = text.subarray(cursor.i);
  cursor = Cursor.default();
  iter = NewCodePointIterator.init(text);
  const ref2 = new Ref<Cursor>(cursor);
  iter.next(ref2);
  cursor = ref2.value;
  let i: usize = 0;
  while (!isWhitespace(cursor.c) && (!allowNewline || !pragmaArgIsNewline(cursor.c))) {
    i += cursor.width;
    if (i >= text.length) break;
    const ref = new Ref<Cursor>(cursor);
    const result = iter.next(ref);
    cursor = ref.value;
    if (!result) break;
  }
  const loc = (((start + offset_) >>> 0) + pragma.length) >>> 0;
  return new Span(text.subarray(0, i), new Range(loc, i));
}

/**
 * Byte offset of the next character `scanMultiLineCommentBody` has to
 * inspect one code point at a time: the first `*` (potential `* /`
 * terminator), `\r` / `\n` (newline tracking for ASI), or non-ASCII byte
 * (U+2028/U+2029 and other multi-byte sequences). Returns `text_.len()` when
 * the rest of the input has no such byte — the comment is unterminated, so
 * the caller's next `step()` lands on EOF and reports the error.
 */
function skipToInterestingCharacterInMultilineComment(text_: Bytes): usize {
  return indexOfInterestingCharacterInMultilineComment(text_) ?? text_.length;
}

function lexerIndexOfInterestingCharacterInStringLiteral(text_: Bytes, quote: u8): usize | null {
  return indexOfInterestingCharacterInStringLiteral(text_, quote);
}

class InvalidEscapeSequenceFormatter implements Value {
  constructor(readonly codePoint: i32) {}

  fmt(writer: Formatter): true | null {
    switch (this.codePoint) {
      case 34:
        writer.add("Unexpected escaped double quote '\"'");
        return true;
      case 39:
        writer.add('Unexpected escaped single quote "\'"');
        return true;
      case 96:
        writer.add("Unexpected escaped backtick '`'");
        return true;
      case 92:
        writer.add("Unexpected escaped backslash '\\'");
        return true;
      default:
        writer.add("Unexpected escape sequence");
        return true;
    }
  }
}

export class ThrownJsParserLexerError {
  constructor(readonly error: JsParserLexerError) {}
}

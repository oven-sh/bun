import { ch, i64, int } from "dough";
import { Cursor, hexDigitValue } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { truncate } from "../rust/core.ts";
import { Vec16 } from "../rust/vectors.ts";
import { Log, MsgData } from "./base/log.ts";
import type { Keyword } from "./base/keywords.ts";
import { addLexerError, addSyntaxError, keywordTable, syntaxError } from "./by-hand.ts";
import { peekCodePoints, saturatedTimes16 } from "./base/text.ts";
import { T, TOKEN_TO_STRING } from "./ast-lexer-tables.ts";
import { Comment } from "./ast-g.ts";
import { Source, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Span } from "./ast-nodes.ts";

export function tokenToStringGet(token: T): Bytes {
  "use inline";
  return TOKEN_TO_STRING.index(token);
}

export class JSXPragma implements Value {
  constructor(
    public jsx: Span,
    public jsxFrag: Span,
    public jsxRuntime: Span,
    public jsxImportSource: Span,
  ) {}

  static initial(): JSXPragma {
    return new JSXPragma(Span.initial(), Span.initial(), Span.initial(), Span.initial());
  }

  getJsx(): Span | null {
    if (this.jsx.text.length > 0) return this.jsx;
    return null;
  }

  getJsxFrag(): Span | null {
    if (this.jsxFrag.text.length > 0) return this.jsxFrag;
    return null;
  }

  getJsxRuntime(): Span | null {
    if (this.jsxRuntime.text.length > 0) return this.jsxRuntime;
    return null;
  }

  getJsxImportSource(): Span | null {
    if (this.jsxImportSource.text.length > 0) return this.jsxImportSource;
    return null;
  }

  copy(): JSXPragma {
    return new JSXPragma(this.jsx, this.jsxFrag, this.jsxRuntime, this.jsxImportSource);
  }
}

/** The current string literal, before `to_e_string`. */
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
  | { readonly kind: StringLiteralRawKind.Utf16; readonly value: Lasting<Uint16Array> }
  | { readonly kind: StringLiteralRawKind.NeedsDecode; readonly value: Bytes };

/** `packed struct(u8) { suffix_len: u2, needs_decode: bool, _padding: u5 = 0 }` */
export type InnerStringLiteral = u8;

export function innerStringLiteralCreate(suffixLen: u8, needsDecode: boolean): InnerStringLiteral {
  "use inline";
  return (suffixLen & 3) | (((needsDecode ? 1 : 0) << 2) & 0xff);
}

export function innerStringLiteralSuffixLen(innerStringLiteral: InnerStringLiteral): u8 {
  "use inline";
  return innerStringLiteral & 3;
}

export function innerStringLiteralNeedsDecode(innerStringLiteral: InnerStringLiteral): boolean {
  "use inline";
  return ((innerStringLiteral >> 2) & 1) !== 0;
}

export const enum IdentifierKind {
  Normal,
  Private,
}

export class ScanResult implements Value {
  constructor(
    public token: T,
    public contents: Bytes,
  ) {}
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
    readonly previousBackslashQuoteInJsx: SourceRange,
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
    readonly jsxPragma: JSXPragma,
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
 * `identifier` and `string_literal_raw` borrow from the source or from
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
     * `init_without_reading`.
     */
    public log: Log,
    readonly source: Source,
    /**
     * Cached `source.contents()` slice. With `source: &'a Source` plus
     * `Source.contents: Cow<'a,[u8]>`, every inlined `step()` was a
     * 3-load dependent chain (`self.source` → Cow tag/ptr → Cow len) that
     * LLVM could not hoist (perf-annotate showed `mov 0x70(%rbx),%rax` at
     * ~8% of `next()` cycles). Caching the deref'd `&'a [u8]` here collapses
     * that to a single fat-ptr field load — but a *struct field* load LLVM
     * still won't hoist out of the token loop (perf-annotate of `next()`
     * showed `mov 0x80(%rbx),%rsi` at ~7.7% of its samples). The hot paths
     * therefore copy this into a local `let contents: &[u8]` once per
     * `next()` / `scan_single_line_comment()` / `parse_string_literal()`
     * call and thread it by value into every hot sub-scanner
     * (`step_with()`, `next_codepoint_with()`, `parse_string_literal_inner()`,
     * `parse_numeric_literal_or_dot()`), so the ptr+len stays in a register
     * for the whole token loop. `source` is kept for
     * error-reporting paths that need `path` / `identifier_name`.
     */
    readonly contents: Bytes,
    public current: usize,
    public start: usize,
    public end: usize,
    public approximateNewlineCount: usize,
    public previousBackslashQuoteInJsx: SourceRange,
    public token: T,
    public hasNewlineBefore: boolean,
    public hasPureCommentBefore: boolean,
    /**
     * Set (and never cleared by `next()`) once an `eslint-disable[-next-line]`
     * comment naming `react-hooks/rules-of-hooks` or `react-hooks/exhaustive-deps`
     * has been scanned. The parser reads this at function-body close to set
     * `flags::Function::HasReactHooksSuppression` / `E::Arrow::has_react_hooks_suppression`.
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
    public commentsToPreserveBefore: Comment[],
    public codePoint: i32,
    public identifier: Bytes,
    public jsxPragma: JSXPragma,
    public sourceMappingUrl: Span | null,
    public number: number,
    public rescanCloseBraceAsTemplateToken: boolean,
    public prevErrorLoc: Loc,
    public prevTokenWasAwaitKeyword: boolean,
    public fnOrArrowStartLoc: Loc,
    public regexFlagsStart: u16 | null,
    public stringLiteralRaw: StringLiteralRaw,
    public stringLiteralStart: usize,
    public tempBufferU16: Vec16,
    public trackComments: boolean,
    /** `@name`, an intrinsic in the source of one of JavaScriptCore's builtins, is a name like any other. */
    public jscBuiltinSyntax: boolean,
    readonly allComments: SourceRange[],
  ) {}

  readonly keywords: Fixed<Keyword> = keywordTable();

  is(token: T): boolean {
    return this.token === token;
  }

  isAt(c: i32): boolean {
    return this.codePoint === c;
  }
}

export function loc(lexer: Lexer): Loc {
  "use inline";
  return lexer.start | 0;
}

export function addRangeErrorWithNotes(lexer: Lexer, r: SourceRange, args: string, notes: MsgData[]): void {
  "use cold";
  if (lexer.isLogDisabled) return;
  if (lexer.prevErrorLoc === r.loc) return;
  // The Log API takes an owned `Box<[Data]>` here (error path only,
  // allocation cost is moot).
  const notesOwned = notes.slice();
  lexer.log.errorWithNotes(lexer.source, r, args, notesOwned);
  lexer.prevErrorLoc = r.loc;
}

/**
 * Capture a `Copy` snapshot of all backtrack-relevant state. See
 * `LexerSnapshot` doc.
 */
export function snapshot(lexer: Lexer): LexerSnapshot {
  return new LexerSnapshot(
    lexer.current,
    lexer.start,
    lexer.end,
    lexer.approximateNewlineCount,
    lexer.previousBackslashQuoteInJsx,
    lexer.token,
    lexer.hasNewlineBefore,
    lexer.hasPureCommentBefore,
    lexer.hasReactHooksSuppressionBefore,
    lexer.hasReactHooksBlockSuppression,
    lexer.preserveAllCommentsBefore,
    lexer.isLegacyOctalLiteral,
    lexer.isLogDisabled,
    lexer.codePoint,
    lexer.identifier,
    lexer.jsxPragma.copy(),
    lexer.sourceMappingUrl,
    lexer.number,
    lexer.rescanCloseBraceAsTemplateToken,
    lexer.prevErrorLoc,
    lexer.prevTokenWasAwaitKeyword,
    lexer.fnOrArrowStartLoc,
    lexer.regexFlagsStart,
    lexer.stringLiteralRaw,
    lexer.stringLiteralStart,
    lexer.trackComments,
    false,
    lexer.allComments.length,
    lexer.commentsToPreserveBefore.length,
  );
}

/**
 * Rewind to a prior `snapshot()`: copy each scalar field and
 * truncate the Vecs to their snapshotted lengths. `log`/`source`/`arena`
 * are left untouched.
 */
export function restore(lexer: Lexer, original: LexerSnapshot): void {
  // Keep this field list in sync with `snapshot()` and the Lexer struct fields.
  lexer.current = original.current;
  lexer.start = original.start;
  lexer.end = original.end;
  lexer.approximateNewlineCount = original.approximateNewlineCount;
  lexer.previousBackslashQuoteInJsx = original.previousBackslashQuoteInJsx;
  lexer.token = original.token;
  lexer.hasNewlineBefore = original.hasNewlineBefore;
  lexer.hasPureCommentBefore = original.hasPureCommentBefore;
  lexer.hasReactHooksSuppressionBefore = original.hasReactHooksSuppressionBefore;
  lexer.hasReactHooksBlockSuppression = original.hasReactHooksBlockSuppression;
  lexer.preserveAllCommentsBefore = original.preserveAllCommentsBefore;
  lexer.isLegacyOctalLiteral = original.isLegacyOctalLiteral;
  lexer.isLogDisabled = original.isLogDisabled;
  lexer.codePoint = original.codePoint;
  lexer.identifier = original.identifier;
  lexer.jsxPragma = original.jsxPragma.copy();
  lexer.sourceMappingUrl = original.sourceMappingUrl;
  lexer.number = original.number;
  lexer.rescanCloseBraceAsTemplateToken = original.rescanCloseBraceAsTemplateToken;
  lexer.prevErrorLoc = original.prevErrorLoc;
  lexer.prevTokenWasAwaitKeyword = original.prevTokenWasAwaitKeyword;
  lexer.fnOrArrowStartLoc = original.fnOrArrowStartLoc;
  lexer.regexFlagsStart = original.regexFlagsStart;
  lexer.stringLiteralRaw = original.stringLiteralRaw;
  lexer.stringLiteralStart = original.stringLiteralStart;
  lexer.trackComments = original.trackComments;
  truncate(lexer.allComments, original.allCommentsLen);
  truncate(lexer.commentsToPreserveBefore, original.commentsToPreserveBeforeLen);
}

/**
 * Look ahead at the next n codepoints without advancing the iterator.
 * If fewer than n codepoints are available, then return the remainder of the string.
 */
export function peek(lexer: Lexer, n: usize): Bytes {
  "use inline";
  return peekCodePoints(lexer.contents, lexer.current, n);
}

export function isIdentifierOrKeyword(lexer: Lexer): boolean {
  "use inline";
  return lexer.token >= 69;
}

export function decodeEscapeSequences(lexer: Lexer, start: usize, text: Uint8Array, buf: Vec16): void {
  const iterator = text;
  let iter: Cursor = new Cursor();
  while (iter.advance(iterator)) {
    const width = iter.width;
    if (iter.c === ch("\r")) {
      // Convert '\r\n' into '\n'
      const nextI = iter.i + 1;
      iter.i += nextI < text.length && text[nextI] === ch("\n") ? 1 : 0;
      // Convert '\r' into '\n'
      buf.push(ch("\n"));
      continue;
    }
    if (iter.c === ch("\\")) {
      if (!iter.advance(iterator)) return;
      const { c: c2, width: width2 } = iter;
      switch (c2) {
        case ch("b"):
          buf.push(0x08);
          continue;
        case ch("f"):
          buf.push(0x0c);
          continue;
        case ch("n"):
          buf.push(0x0a);
          continue;
        case ch("v"):
          // Vertical tab is invalid JSON
          // We're going to allow it.
          buf.push(0x0b);
          continue;
        case ch("t"):
          buf.push(0x09);
          continue;
        case ch("r"):
          buf.push(0x0d);
          continue;
        default:
          if (c2 >= ch("0") && c2 <= ch("7")) {
            const octalStart = Math.max(iter.i + width2 - 2, 0);
            // 1-3 digit octal
            let isBad: boolean = false;
            let value: i64 = i64(c2 - 0x30);
            let prev: Cursor = iter.copy();
            if (!iter.advance(iterator)) {
              if (value === 0n) {
                buf.push(0);
                return;
              }
              syntaxError(lexer);
              return;
            }
            const c3 = iter.c;
            if (c3 >= ch("0") && c3 <= ch("7")) {
              value = value * 8n + i64(c3 - 0x30);
              prev = iter.copy();
              if (!iter.advance(iterator)) {
                syntaxError(lexer);
                return;
              }
              const c4 = iter.c;
              if (c4 >= ch("0") && c4 <= ch("7")) {
                const temp: i64 = value * 8n + i64(c4 - 0x30);
                if (temp < 256n) {
                  value = temp;
                } else {
                  iter = prev.copy();
                }
              } else if (c4 === ch("8") || c4 === ch("9")) {
                isBad = true;
              } else {
                iter = prev.copy();
              }
            } else if (c3 === ch("8") || c3 === ch("9")) {
              isBad = true;
            } else {
              iter = prev;
            }
            iter.c = int(value);
            if (isBad) {
              // `octal_start` is text-relative like `iter.i`;
              // map back to absolute source position the same
              // way every sibling error path does (e.g.
              // `start + hex_start` in the `\u{}` branch).
              const it = new SourceRange(start + octalStart, iter.i - octalStart);
              addLexerError(lexer, it.loc, it.len, "Invalid legacy octal literal");
            }
          } else if (c2 === ch("8") || c2 === ch("9")) {
            iter.c = c2;
          } else if (c2 === ch("x")) {
            let value: i32 = 0;
            let c3: i32;
            let width3: u8;
            if (!iter.advance(iterator)) {
              syntaxError(lexer);
              return;
            }
            c3 = iter.c;
            width3 = iter.width;
            const d = hexDigitValue(c3 >>> 0);
            if (d !== null) {
              value = (value * 16) | d;
            } else {
              lexer.end = Math.max(start + iter.i - width3, 0);
              syntaxError(lexer);
              return;
            }
            if (!iter.advance(iterator)) {
              syntaxError(lexer);
              return;
            }
            c3 = iter.c;
            width3 = iter.width;
            const d2 = hexDigitValue(c3 >>> 0);
            if (d2 !== null) {
              value = (value * 16) | d2;
            } else {
              lexer.end = Math.max(start + iter.i - width3, 0);
              syntaxError(lexer);
              return;
            }
            iter.c = value;
          } else if (c2 === ch("u")) {
            // We're going to make this an i64 so we don't risk integer overflows
            // when people do weird things
            let value: i64 = 0n;
            if (!iter.advance(iterator)) {
              syntaxError(lexer);
              return;
            }
            let c3: i32 = iter.c;
            let width3: u8 = iter.width;
            // variable-length
            if (c3 === 0x7b) {
              // `iter.i` is the byte offset of `{` inside `text`;
              // back up past `\` and `u` only. `width3` is the
              // width of `{` itself, which `iter.i` already points
              // at — subtracting it lands one character too early.
              const hexStart = Math.max(Math.max(iter.i - width, 0) - width2, 0);
              let isFirst: boolean = true;
              let isOutOfRange: boolean = false;
              for (;;) {
                if (!iter.advance(iterator)) {
                  // Ran out of literal before the closing `}`.
                  syntaxError(lexer);
                  return;
                }
                c3 = iter.c;
                if (c3 === 0x7d) {
                  if (isFirst) {
                    lexer.end = Math.max(start + iter.i - width3, 0);
                    syntaxError(lexer);
                    return;
                  }
                  break;
                }
                const d = hexDigitValue(c3 >>> 0);
                if (d !== null) {
                  value = saturatedTimes16(value) | i64(d);
                } else {
                  lexer.end = Math.max(start + iter.i - width3, 0);
                  syntaxError(lexer);
                  return;
                }
                // '\U0010FFFF
                // copied from golang utf8.MaxRune
                if (value > 1114111n) isOutOfRange = true;
                isFirst = false;
              }
              if (isOutOfRange) {
                const it = new SourceRange(start + hexStart, Math.max(iter.i - hexStart, 0));
                addLexerError(lexer, it.loc, it.len, "Unicode escape sequence is out of range");
                return;
              }
            } else {
              // Fixed-length
              let j: usize = 0;
              while (j < 4) {
                const d = hexDigitValue(c3 >>> 0);
                if (d !== null) {
                  value = (value * 16n) | i64(d);
                } else {
                  lexer.end = Math.max(start + iter.i - width3, 0);
                  syntaxError(lexer);
                  return;
                }
                if (j < 3) {
                  if (!iter.advance(iterator)) {
                    syntaxError(lexer);
                    return;
                  }
                  c3 = iter.c;
                  width3 = iter.width;
                }
                j++;
              }
            }
            iter.c = int(value & 0xffffffffn) | 0;
          } else {
            if (c2 === ch("\r")) {
              // Make sure Windows CRLF counts as a single newline
              const nextI = iter.i + 1;
              iter.i += nextI < text.length && text[nextI] === ch("\n") ? 1 : 0;
              // Ignore line continuations. A line continuation is not an escaped newline.
              continue;
            }
            if (c2 === ch("\n") || c2 === 0x2028 || c2 === 0x2029) {
              // Ignore line continuations. A line continuation is not an escaped newline.
              continue;
            }
            iter.c = c2;
          }
      }
    }
    if (iter.c === -1) {
      addSyntaxError(lexer, lexer.start, "Unexpected end of file");
      return;
    }
    const c = iter.c;
    buf.addCodePoint(c >>> 0);
  }
}

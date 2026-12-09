"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix, trimAscii, trimAsciiEnd, trimAsciiStart } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isSame,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../rust/core.ts";
import { usizeOf } from "../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { ch, i64, letters, subarray, u64 } from "dough";
import { body, hasBom, intoTextIntoText, slice } from "../ahead.ts";
import { contains, immutableLastIndexOfChar, indexOfCharUsize, startsWithCaseInsensitiveAscii } from "../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceStart } from "../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../collections/index-sort.ts";
import { u32AndU32CmpOrd2 } from "../common/answers.ts";
import { Stmt } from "./ast/stmt.ts";
import type { IntoTextIntoText } from "./context.ts";
import type { File } from "./runner.ts";
import { lineOf } from "./source.ts";
import { Span, type SpannedSpan, spannedSpan } from "./span.ts";
import { TokenKind, type TokensToken, commentsAfter, commentsBefore, commentsIn } from "./tokens/index.ts";
import { isOnOneLine } from "./utils/ast-utils.ts";
import { matchDirectivesPattern } from "./utils/directives.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";

const END_OF_FILE_HEADER_TABLE: Lasting<Bytes[]> = [letters("disable-next-line"), letters("deno-lint-ignore")];
const HAS_FILE_LEVEL_TAG_TABLE: Lasting<Bytes[]> = [letters("jsx"), letters("jest-"), letters("vitest-")];

/**
 * Directives that ignore the whole file. Each one has a next-line directive as a prefix: `biome-ignore-all` starts
 * with `biome-ignore`.
 */
const FILE_IGNORE_DIRECTIVES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("biome-ignore-all"),
  letters("deno-lint-ignore-file"),
  letters("deno-fmt-ignore-file"),
  letters("dprint-ignore-file"),
];

const IS_NEXT_LINE_DIRECTIVE_TABLE: Lasting<Bytes[]> = [
  FILE_IGNORE_DIRECTIVES[0],
  FILE_IGNORE_DIRECTIVES[1],
  FILE_IGNORE_DIRECTIVES[2],
  FILE_IGNORE_DIRECTIVES[3],
];

export function intoFixIntoFix<T extends IntoFixIntoFix>(self: T, given: File): Pinned<Fix> | null {
  "use inline";
  if (self === null) return null;
  if (Array.isArray(self) && self.length === 2) return intoFix(self, given);
  if (self instanceof Vec) return vecIntoFix(self, given);
  return self.intoFix(given);
}

export type IntoFixIntoFix = null | [Pinned<Fix>, Pinned<Fix>] | Vec<Pinned<Fix>> | Fix;

export function intoFixFirstFix<T extends IntoFixFirstFix>(self: T): Pinned<Fix> | null {
  "use inline";
  if (self === null) return null;
  if (Array.isArray(self) && self.length === 2) return firstFix(self);
  if (self instanceof Vec) return vecFirstFix(self);
  return self.firstFix();
}

export type IntoFixFirstFix = null | [Pinned<Fix>, Pinned<Fix>] | Vec<Pinned<Fix>> | Fix;

/** Replaces `span` with `text`. */
export class Fix implements Value {
  constructor(
    public span: Span,
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  moved(): Fix {
    return new Fix(this.span, this.text.moved());
  }

  become(this: Pinned<Fix>, other: Fix): void {
    this.span = other.span;
    this.text.become(other.text);
  }

  clone(this: Pinned<Fix>): Fix {
    return new Fix(this.span, this.text.clone());
  }

  equals(this: Pinned<Fix>, fix: Pinned<Fix>): boolean {
    return this.span.equals(fix.span) && isSame(this.text.bytes(), fix.text.bytes());
  }

  static owned(span: Span, text: Cow<Bytes, Pinned<Buf>>): Fix {
    "use cold";
    const buf: Pinned<Buf> = text.kind === CowKind.Borrowed ? Buf.of(text.value) : text.value;
    return new Fix(span, buf.moved());
  }

  intoFix(this: Pinned<Fix>, given: File): Pinned<Fix> | null {
    return this;
  }

  firstFix(this: Pinned<Fix>): Pinned<Fix> | null {
    return this;
  }
}

/** The safety level of a change that `--fix` doesn't apply: oxlint's `FixKind`. ESLint only has the first kind. */
export const enum SuggestionKind {
  /** It may change what the program does. `--fix-suggestions` applies it. */
  Suggestion,
  /** It may break the program. `--fix-dangerously` applies it. */
  DangerousFix,
  /** Only both flags together apply it. */
  DangerousSuggestion,
}

/** The surroundings of `span` in `text`, for deciding what else to remove along with it. */
export class Removal implements Value {
  constructor(
    public text: Bytes,
    readonly span: Span,
    /** `span` with the spaces and tabs on both sides of it. */
    readonly withSpaces: Span,
    /** True if nothing comes before it on its first line. */
    readonly startsLine: boolean,
    /** The length of the line break after it. `null` if something else follows on its last line, 0 at the end of the text. */
    readonly lineBreak: u32 | null,
  ) {}

  static of(text: Bytes, span: Span): Removal {
    const before = span.start <= text.length ? cut(text, 0, span.start) : NOTHING;
    const after = span.end <= text.length ? cut(text, span.end) : NOTHING;
    const x = before.length;
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      const byte = before[i];
      if (!(byte === 32 || byte === 9)) break;
      count++;
    }
    const start = x - count;
    let count2 = 0;
    for (const item of after) {
      if (!(item === 32 || item === 9)) break;
      count2++;
    }
    return new Removal(
      text,
      span,
      /* withSpaces */ Span.new(start >>> 0, (span.end + (count2 >>> 0)) >>> 0),
      start <= before.length && (start === 0 || (start >= 1 && (before[start - 1] === 10 || before[start - 1] === 13))),
      /* lineBreak */ count2 <= after.length && after.length - count2 >= 2 && after[count2] === 13 && after[count2 + 1] === 10
        ? 2
        : count2 <= after.length && after.length - count2 >= 1 && (after[count2] === 10 || after[count2] === 13)
          ? 1
          : (count2 <= after.length && after.length - count2 === 0) || count2 > after.length
            ? 0
            : null,
    );
  }

  /**
   * Returns the whole lines that `span` is on, including the last line break, if nothing else is on them. Removing
   * that doesn't leave an empty line behind, which `bun fmt --check` would complain about. An adjacent empty line is
   * included if it would end up first or last in a block or in the file, or next to another empty line.
   */
  wholeLines(this: Pinned<Removal>): Span | null {
    const lineBreak = this.lineBreak;
    if (!(lineBreak !== null && this.startsLine)) return null;
    const lines = Span.new(this.withSpaces.start, (this.withSpaces.end + lineBreak) >>> 0);
    if (lines.start > this.text.length) return null;
    if (lines.end > this.text.length) return null;
    const before = cut(this.text, 0, lines.start);
    const after = cut(this.text, lines.end);
    // The previous line with its start offset, and the next line with its length.
    const rest = stripSuffix(before, "\n");
    let previous: [Bytes, u32] | null;
    if (rest !== null) {
      const lastIndex = immutableLastIndexOfChar(rest, 10);
      const start = lastIndex !== null ? lastIndex + 1 : 0;
      previous = [start <= rest.length ? cut(rest, start) : NOTHING, start >>> 0];
    } else {
      previous = null;
    }
    const index = indexOfCharUsize(after, 10);
    const nextLen = index !== null ? index + 1 : after.length;
    const next = trimAscii(nextLen <= after.length ? cut(after, 0, nextLen) : NOTHING);
    if (next.length === 0 && after.length !== 0) {
      const isLeftOver = previous === null || holdsFor(previous[0], line => isBlankLine(line) || endsWithText(trimAsciiEnd(line), "{"));
      return Span.new(lines.start, (lines.end + (isLeftOver ? nextLen >>> 0 : 0)) >>> 0);
    }
    if (previous !== null) {
      const [line, start] = previous;
      if (isBlankLine(line) && (after.length === 0 || startsWithText(next, "}"))) return Span.new(start, lines.end);
    }
    return lines;
  }

  /**
   * Returns the span to remove so that removing `span` doesn't leave an empty line, trailing whitespace or a doubled
   * space behind.
   */
  withoutLeftovers(this: Pinned<Removal>): Span {
    const lines = this.wholeLines();
    if (lines !== null) return lines;
    if (this.lineBreak !== null) return this.withSpaces;
    // Remove the spaces after it too, unless they're all that separates two words.
    const before = this.span.start <= this.text.length ? (this.span.start > 0 ? this.text[this.span.start - 1] : null) : null;
    if (before !== null) {
      if (isAsciiAlphanumeric(before) || before === 95 || before === 36 || before >= 128) return this.span;
    }
    return Span.new(this.span.start, this.withSpaces.end);
  }
}

/** True if the line has only spaces, tabs and the `\r` of a `\r\n`. */
function isBlankLine(line: Bytes): boolean {
  "use inline";
  return line.every(x => x === 32 || x === 9 || x === 13);
}

/** V8's maximum string length. `" ".repeat(n)` throws beyond it. */
export const MAX_STRING_LENGTH: u64 = 0x1fffffe8n; // (1n << 29) - 24n

/**
 * True if `content` has a file-level `@tag` such as `@ts-nocheck` or `@license`. The tag must be a whole word, so
 * `@bun/types` doesn't match.
 */
function hasFileLevelTag(content: Bytes): boolean {
  let from: usize = 0;
  for (;;) {
    const at = indexOfCharUsize(from <= content.length ? cut(content, from) : NOTHING, ch("@"));
    if (at === null) break;
    const at2 = from + at;
    const start = from + at + 1;
    const rest = start <= content.length ? cut(content, start) : NOTHING;
    let count = 0;
    for (const item of rest) {
      if (!(isAsciiAlphanumeric(item) || item === 45)) break;
      count++;
    }
    const name = count <= rest.length ? cut(rest, 0, count) : NOTHING;
    from = start + count;
    let before: u8 | null;
    if (at2 >= 1) {
      const at = at2 - 1;
      before = at < content.length ? content[at] : null;
    } else {
      before = null;
    }
    // `@jsxImportSource`, `@jest-environment`, `@vitest-environment`
    const isPragma = HAS_FILE_LEVEL_TAG_TABLE.some(x => startsWith(name, x));
    if (
      (TAGS.some(other => isSame(other, name)) || isPragma) &&
      (before === null || holdsFor(before, byte => isAsciiBlank(byte) || byte === 42 || byte === 47))
    ) {
      if (from >= content.length || holdsFor(content[from], byte => isAsciiBlank(byte) || byte === 42)) return true;
    }
  }
  return false;
}

const TAGS: Lasting<Bytes[]> = [
  letters("ts-nocheck"),
  letters("ts-check"),
  letters("bun"),
  letters("license"),
  letters("preserve"),
  letters("copyright"),
  letters("file"),
  letters("fileoverview"),
  letters("overview"),
  letters("module"),
  letters("packageDocumentation"),
  letters("flow"),
  letters("noflow"),
  letters("format"),
  letters("prettier"),
  letters("noformat"),
  letters("noprettier"),
];

/** True if `content`, a comment's text, begins a license header. */
function startsLicense(content: Bytes): boolean {
  let count = 0;
  for (const item of content) {
    if (!(item === 42 || isAsciiBlank(item))) break;
    count++;
  }
  const text = count <= content.length ? cut(content, count) : NOTHING;
  return startsWithCaseInsensitiveAscii(text, letters("copyright")) || contains(content, letters("SPDX-License-Identifier"));
}

/**
 * True if a comment applies to the whole file, judging by its text. That covers the `#!` line, pragmas that only work
 * above all code (`// @ts-nocheck`, `/// <reference path="a" />`, `/** @jsx h * /`), linter directives that apply from
 * their position on (`/* eslint-disable * /`), licenses, and file docs (`/** @module * /`). `bun fmt` keeps these
 * comments above the imports it sorts. `text` is the whole comment and `content` is the part between its delimiters.
 */
export function isFileLevelComment(text: Bytes, content: Bytes): boolean {
  const content2 = trimJsWhitespace(content);
  const rest = stripPrefix(text, "///");
  const isTripleSlashDirective = rest !== null && startsWithText(trimAsciiStart(rest), "<");
  // The bundler preserves `//!` and `/*!` comments.
  const holds =
    startsWithText(text, "#!") ||
    isTripleSlashDirective ||
    (2 < text.length && text[2] === ch("!")) ||
    isSomeAnd(matchDirectivesPattern(content2), it => it.startsWith("eslint") && !it.endsWith("line"));
  let holds2 = holds;
  if (!holds2) {
    const all: Lasting<Bytes[]> = [letters("oxlint-disable"), letters("oxlint-enable")];
    holds2 = all.some(x => {
      const rest = stripPrefixBytes(content2, x);
      return rest !== null && (rest.length === 0 || isAsciiBlank(rest[0]));
    });
  }
  let holds3 = holds2;
  if (!holds3) {
    const all: Lasting<Bytes[]> = [
      FILE_IGNORE_DIRECTIVES[0],
      FILE_IGNORE_DIRECTIVES[1],
      FILE_IGNORE_DIRECTIVES[2],
      FILE_IGNORE_DIRECTIVES[3],
    ];
    holds3 = all.some(x => {
      const rest = stripPrefixBytes(content2, x);
      return rest !== null && (rest.length === 0 || isAsciiBlank(rest[0]));
    });
  }
  return holds3 || startsLicense(content2) || hasFileLevelTag(content2);
}

function isFileLevelToken(comment: TokensToken): boolean {
  return isFileLevelComment(comment.text(), comment.value());
}

/**
 * True if `comment` is a directive for the next line, statement or expression. The reader can be a compiler, a linter,
 * a formatter, a coverage tool or a bundler.
 */
function isNextLineDirective(comment: TokensToken): boolean {
  // TypeScript also reads `/// @ts-ignore` and `/** @ts-ignore */`.
  const text = comment.text();
  let count = 0;
  for (const item of text) {
    if (!(item === 47 || item === 42 || isAsciiBlank(item))) break;
    count++;
  }
  const content = count <= text.length ? cut(text, count) : NOTHING;
  // TypeScript matches by prefix, so `@ts-ignore-next-line` works too.
  return DIRECTIVES.some(x => startsWith(content, x)) && !IS_NEXT_LINE_DIRECTIVE_TABLE.some(x => startsWith(content, x));
}

const DIRECTIVES: Lasting<Bytes[]> = [
  letters("@ts-expect-error"),
  letters("@ts-ignore"),
  letters("$Flow"),
  letters("eslint-disable-next-line"),
  letters("oxlint-disable-next-line"),
  letters("tslint:disable-next-line"),
  letters("biome-ignore"),
  letters("deno-lint-ignore"),
  letters("deno-fmt-ignore"),
  letters("dprint-ignore"),
  letters("prettier-ignore"),
  letters("oxfmt-ignore"),
  letters("istanbul ignore next"),
  letters("istanbul ignore if"),
  letters("istanbul ignore else"),
  letters("c8 ignore next"),
  letters("v8 ignore next"),
  letters("v8 ignore if"),
  letters("v8 ignore else"),
  letters("node:coverage ignore next"),
  letters("#__"),
  letters("@__"),
];

/**
 * True if tools attach `comment` to the code after it. It's either a next-line directive or a doc comment like
 * `/** @type {A} * /`.
 */
function isAttachedToNextCode(comment: TokensToken): boolean {
  return startsWithText(comment.text(), "/**") || isNextLineDirective(comment);
}

export function newFixer(file: File): File {
  return file;
}

/**
 * Returns `byte` repeated `count` times, or `null` if that would be longer than `MAX_STRING_LENGTH`. Rules must
 * use this for any text whose length comes from a number in the options. See
 * `Cx.repeatCount`.
 */
export function fixerRepeat(self: File, byte: u8, count: u64): Pinned<Buf> | null {
  "use inline";
  return count <= MAX_STRING_LENGTH ? Buf.filled(usizeOf(count), byte) : null;
}

/**
 * True if every comment in the span that `fix` replaces also appears in the new text. Rules don't offer a fix that
 * drops a comment.
 */
export function fixerKeepsComments(self: File, fix: Pinned<Fix>): boolean {
  const comments = pinned(commentsIn(self, fix.span));
  let found: boolean = true;
  for (let next = comments.next(); next !== null; next = comments.next()) {
    if (!contains(fix.text.bytes(), next.text())) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * Returns the end of the trailing comments on the same line as `at`, which is the end of a statement. Returns `at`
 * if code follows them on that line, or if one of them applies to the code after it.
 */
export function fixerEndWithTrailingComments(self: File, at: u32): u32 {
  let end: u32 = at;
  const iterator = pinned(commentsAfter(self, Span.empty(at)));
  for (let comment: TokensToken | null = iterator.next(); comment !== null; comment = iterator.next()) {
    if (!isOnOneLine(self, Span.empty(end).between(comment.span()))) break;
    if (isAttachedToNextCode(comment)) return at;
    end = comment.raw.end;
  }
  if (pinned(Removal.of(self.hir.text, Span.new(at, end))).lineBreak !== null) return end;
  return at;
}

/**
 * Returns the end of the part that must stay at the top of the file. That part is the `#!` line, directives like
 * `"use strict"` with their trailing comments, file-level comments like `// @ts-nocheck` or a license, and
 * comments separated from the first statement by an empty line (TypeScript calls these detached). Every comment
 * above one of these is included. Comments directly above the first statement belong to that statement and aren't
 * included. Returns `null` if the file has none of these.
 */
function fixerEndOfFileHeader(self: File): u32 | null {
  let sum: Stmt | null = null;
  for (const stmt of body(self).each(Stmt)) {
    if (stmt.directive() === null) break;
    sum = stmt;
  }
  let end: u32 | null = sum !== null ? fixerEndWithTrailingComments(self, sum.span().end) : null;
  const startOfText = hasBom(self) ? 3 : 0;
  // A license written as `//` lines continues through the last consecutive `//` line.
  let endOfLicense: u32 | null = null as u32 | null;
  const iterator = pinned(commentsAfter(self, Span.empty(end ?? startOfText)));
  const all = pinned(new Vec<TokensToken>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  let comments = all.all();
  for (;;) {
    const left = comments;
    if (left.length > 0) comments = subarray(left, 1);
    if (left.length === 0) break;
    const comment = left[0];
    if (isNextLineDirective(comment)) {
      // `// eslint-disable-next-line` above `/// <reference path="a" />` applies to that comment's line.
      // Other directives, like `// @ts-ignore` and `// prettier-ignore`, apply to the next line of code.
      const appliesToAnyLine = END_OF_FILE_HEADER_TABLE.some(x => contains(comment.text(), x));
      if (comments.length > 0) {
        const next = comments[0];
        if (appliesToAnyLine && isFileLevelToken(next)) continue;
      }
      break;
    }
    const continuesLicense = endOfLicense !== null && (lineOf(self, endOfLicense) + 1) >>> 0 === lineOf(self, comment.raw.start);
    const isInLicense = comment.raw.kind === TokenKind.Line && (continuesLicense || startsLicense(trimAscii(comment.value())));
    endOfLicense = isInLicense ? comment.raw.end : null;
    const isDetached = lineOf(self, fixerSkipWhiteSpace(self, comment.raw.end)) > (lineOf(self, comment.raw.end) + 1) >>> 0;
    if (isInLicense || isDetached || isFileLevelToken(comment)) end = comment.raw.end;
  }
  return end;
}

/**
 * Returns the offset for a new first statement. It's after the part that must stay at the top, and before the
 * first statement and the comments attached to it.
 */
export function fixerStartOfFirstStatement(self: File): u32 {
  "use inline";
  return fixerSkipWhiteSpace(self, fixerEndOfFileHeader(self) ?? 0);
}

function fixerSkipWhiteSpace(self: File, at: u32): u32 {
  const rest = at <= self.hir.text.length ? cut(self.hir.text, at) : NOTHING;
  return (at + ((rest.length - trimJsWhitespaceStart(rest).length) >>> 0)) >>> 0;
}

/**
 * Inserts `statement` [before the file's other statements](Self::start_of_first_statement). `statement` is a whole
 * line without its line break.
 */
export function fixerInsertFirstStatement(self: File, statement: Bytes): Fix {
  const text = self.hir.text;
  const index = indexOfCharUsize(text, 10);
  const firstLine = index !== null ? (index <= text.length ? cut(text, 0, index) : null) : null;
  const lineBreak = firstLine !== null && firstLine.length >= 1 && firstLine[firstLine.length - 1] === 13 ? letters("\r\n") : letters("\n");
  const after = fixerEndOfFileHeader(self);
  if (after === null) {
    const startOfText = Span.empty(hasBom(self) ? 3 : 0);
    return fixerInsertBefore<Span, Pinned<Buf>>(self, startOfText, concat(statement, lineBreak));
  }
  const whitespace = Span.new(after, fixerSkipWhiteSpace(self, after));
  // Both arms produce the same text here. This one makes the same edit as oxlint, and the help message quotes
  // the edit.
  const at = immutableLastIndexOfChar(slice(self, whitespace), 10);
  if ((at !== null && at === 0) || at === null)
    return fixerInsertAfter<Span, Pinned<Buf>>(self, Span.empty(after), concat(lineBreak, statement));
  const line = Span.empty((((after + (at >>> 0)) >>> 0) + 1) >>> 0);
  return fixerInsertBefore<Span, Pinned<Buf>>(self, line, concat(statement, lineBreak));
}

/**
 * True if a comment directly before `at` is a next-line directive like `// @ts-expect-error` or
 * `// eslint-disable-next-line`. A fix that moves `at` away from it, or inserts something in between, makes the
 * directive apply to other code.
 */
export function fixerHasDirectiveBefore<U extends SpannedSpan>(self: File, at: U): boolean {
  const comments = pinned(commentsBefore(self, at));
  let found: boolean = false;
  for (let next = comments.next(); next !== null; next = comments.next()) {
    if (isNextLineDirective(next)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * True if `Fixer::has_directive_before` is true, or a `/** .. * /` doc comment precedes `at`. Skips the file's
 * header, like a license or `/** @fileoverview * /`, because it isn't attached to `at`.
 */
export function fixerHasDirectiveOrDocBefore(self: File, at: Span): boolean {
  const endOfFileHeader = fixerEndOfFileHeader(self) ?? 0;
  const comments = pinned(commentsBefore(self, at));
  let found: boolean = false;
  for (let it = comments.next(); it !== null; it = comments.next()) {
    if (it.raw.end > endOfFileHeader && isAttachedToNextCode(it)) {
      found = true;
      break;
    }
  }
  return found;
}

/** `replaceText`, `replaceTextRange` */
export function fixerReplace<U extends SpannedSpan, V extends IntoTextIntoText>(self: File, at: U, text: V): Fix {
  "use inline";
  return Fix.owned(spannedSpan(at), intoTextIntoText(text));
}

/** `replaceText`, `replaceTextRange` */
export function fixerReplace2<U extends { span(): Span }, V extends IntoTextIntoText>(self: File, at: U, text: V): Fix {
  return Fix.owned(at.span(), intoTextIntoText(text));
}

/** `remove`, `removeRange` */
export function fixerRemove<U extends { span(): Span }>(self: File, at: U): Fix {
  "use inline";
  return new Fix(at.span(), new Buf());
}

/** `insertTextBefore`, `insertTextBeforeRange` */
export function fixerInsertBefore<U extends { span(): Span }, V extends IntoTextIntoText>(self: File, at: U, text: V): Fix {
  "use inline";
  return Fix.owned(Span.empty(at.span().start), intoTextIntoText(text));
}

/** `insertTextBefore`, `insertTextBeforeRange` */
export function fixerInsertBefore2<U extends SpannedSpan, V extends IntoTextIntoText>(self: File, at: U, text: V): Fix {
  return Fix.owned(Span.empty(spannedSpan(at).start), intoTextIntoText(text));
}

/** `insertTextAfter`, `insertTextAfterRange` */
export function fixerInsertAfter<U extends { span(): Span }, V extends IntoTextIntoText>(self: File, at: U, text: V): Fix {
  "use inline";
  return Fix.owned(Span.empty(at.span().end), intoTextIntoText(text));
}

function vecFirstFix(self: Pinned<Vec<Pinned<Fix>>>): Pinned<Fix> | null {
  return self.length > 0 ? self.room[0] : null;
}

export function vecIntoFix(self: Pinned<Vec<Pinned<Fix>>>, file: File): Pinned<Fix> | null {
  if (self.length <= 1) return self.length > 0 ? self.pop() : null;
  sortSliceByKey(self.all(), (fix: Pinned<Fix>): [u32, u32] => [fix.span.start, fix.span.end], u32AndU32CmpOrd2);
  if (self.length === 0) return null;
  if (self.length === 0) return null;
  const start = self.room[0].span.start;
  const end = self.room[self.length - 1].span.end;
  const text = pinned(new Buf());
  let at: u32 = start;
  for (const fix of self.all()) {
    if (fix.span.start < at) return null;
    text.add(slice(file, Span.before(at, fix.span)));
    text.add(fix.text.bytes());
    at = fix.span.end;
  }
  return new Fix(Span.new(start, Math.max(end, at)), text.moved());
}

function firstFix(self: [Pinned<Fix>, Pinned<Fix>]): Pinned<Fix> | null {
  "use inline";
  const all: Lasting<Pinned<Fix>[]> = [self[0], self[1]];
  return 2 > 0 ? all[0] : null;
}

function intoFix(self: [Pinned<Fix>, Pinned<Fix>], file: File): Pinned<Fix> | null {
  "use inline";
  return vecIntoFix(vecOf([self[0], self[1]]), file);
}

/**
 * ESLint's `SourceCodeFixer.applyFixes`: applies the `fixes` that don't overlap an earlier one, and returns the new
 * text, or `null` if nothing was applied.
 */
export function applyFixes(text: Bytes, fixes: Pinned<Vec<Pinned<Fix>>>): Pinned<Buf> | null {
  sortSliceByKey(fixes.all(), (fix: Pinned<Fix>): [u32, u32] => [fix.span.start, fix.span.end], u32AndU32CmpOrd2);
  const out = pinned(new Buf(text.length));
  // ESLint starts at -1, so that an insertion at 0 doesn't count as a conflict.
  let last: i64 = -1n;
  let at: usize = 0;
  let applied: boolean = false;
  for (const fix of fixes.all()) {
    const { start, end } = fix.span;
    if (last >= i64(start) || start > end) continue;
    // A range can extend past the end of the text, as with `String.prototype.slice`.
    const start2 = Math.min(start, text.length);
    out.add(cut(text, Math.min(at, start2), start2));
    out.add(fix.text.bytes());
    at = Math.min(end, text.length);
    last = i64(end);
    applied = true;
  }
  out.add(cut(text, at));
  return applied ? out : null;
}

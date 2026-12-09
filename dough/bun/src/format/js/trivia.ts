"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiBlank, isText, startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { trimRight } from "../../bun-alloc/index.ts";
import { containsChar, indexOfAny } from "../../bun-core/string/immutable.ts";
import { jsLineBreakLenBack, trimJsWhitespace, trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import {
  buildersText,
  emptyLine,
  expandParent,
  hardLineBreak,
  inBlockIndent,
  inGroup,
  inLineSuffix,
  inSoftBlockIndent,
  lineSuffix,
  lineSuffixBoundary,
  maybeSpace,
  softLineBreakOrSpace,
  space,
} from "../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../ir/formatter.ts";
import type { AstNodes } from "./ast-nodes.ts";
import { type CommentList, commentIsIndentableBlock } from "./comments.ts";
import { writeComment } from "./jsdoc/index.ts";
import { sourceTextAllBytes, sourceTextByteAt, sourceTextLinesAfter, sourceTextTextFor } from "./source-text.ts";
import { HtmlRoot, flavorIsOxfmt } from "../options.ts";
import type { CommentsComment } from "../../lint/ast/comments.ts";
import { Span } from "../../lint/span.ts";

function withIndentOfFormatDanglingComments(
  formatDanglingComments: FormatDanglingComments,
  value: DanglingIndentMode,
): FormatDanglingComments {
  switch (formatDanglingComments.kind) {
    case FormatDanglingCommentsKind.Owner:
      return { isFormatDanglingComments: true, kind: FormatDanglingCommentsKind.Owner, node: formatDanglingComments.node, indent: value };
    case FormatDanglingCommentsKind.Comments:
      return {
        isFormatDanglingComments: true,
        kind: FormatDanglingCommentsKind.Comments,
        comments: formatDanglingComments.comments,
        indent: value,
      };
  }
}

/**
 * 0 if something is before `comment` on its line, 1 if nothing is, 2 if the previous line is also empty: Prettier's
 * `hasNewline(.., { backwards: true })` and `isPreviousLineEmpty`.
 */
function linesBefore(comment: CommentsComment, f: Pinned<IrFormatterFormatter>): usize {
  const before = sourceTextTextFor(f.sourceText(), Span.before(0, comment.span()));
  const before2 = withoutLastLine(before);
  if (before2 === null) return 0;
  return 1 + bitOf(withoutLastLine(before2) !== null);
}

/**
 * Strips `text`'s trailing spaces and tabs and the line break before them. Returns `null` if there's no line break
 * there.
 */
function withoutLastLine(text: Bytes): Bytes | null {
  const text2 = trimRight(text, letters(" \t"));
  const len = jsLineBreakLenBack(text2);
  if (len === 0) return null;
  return cut(text2, 0, text2.length - len);
}

/** The leading comments that `node` owns. */
export function leadingComments(node: AstNodes): FormatLeadingComments {
  return { isFormatLeadingComments: true, kind: FormatLeadingCommentsKind.Owner, value: node };
}

export const enum FormatLeadingCommentsKind {
  Owner,
  Comments,
}
export type FormatLeadingComments =
  | { readonly isFormatLeadingComments: true; readonly kind: FormatLeadingCommentsKind.Owner; readonly value: AstNodes }
  | { readonly isFormatLeadingComments: true; readonly kind: FormatLeadingCommentsKind.Comments; readonly value: CommentList };

export function formatLeadingCommentsFmt(self: FormatLeadingComments, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  let comments: CommentList;
  switch (self.kind) {
    case FormatLeadingCommentsKind.Owner: {
      if (f.isQuiet()) return;
      const node = self.value;
      comments = f.comments().ofNode(node).leading;
      break;
    }
    case FormatLeadingCommentsKind.Comments:
      comments = self.value;
      break;
  }
  if (!comments.isEmpty()) writeLeadingComments(comments, f);
}

/**
 * `a ⏎ /* comment * /; ⏎ b`: the `;`, which belongs to `a`, is printed before the comment. oxfmt keeps the comment on
 * its own line, so the line breaks after it are counted from the end of the `;`. Prettier puts it on `b`'s line.
 */
export function commentBeforeSemicolonKeepsItsLine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** The end of `comment`, which leads something. See `commentBeforeSemicolonKeepsItsLine`. */
function endIncludingPreviousStatementSemicolon(comment: CommentsComment, f: Pinned<IrFormatterFormatter>): u32 {
  const end = comment.span().end;
  if (!comment.hasNewlineBefore() || !commentBeforeSemicolonKeepsItsLine(f)) return end;
  const all = f.sourceText();
  const rest = end <= all.length ? cut(all, end) : null;
  const all2 = rest ?? NOTHING;
  let count = 0;
  for (const item of all2) {
    if (!isAsciiBlank(item)) break;
    count++;
  }
  const whitespaceLen = count >>> 0;
  const x = sourceTextByteAt(f.sourceText(), (end + whitespaceLen) >>> 0);
  if (x !== null && x === ch(";")) return (((end + whitespaceLen) >>> 0) + 1) >>> 0;
  return end;
}

/**
 * Prettier's `mergeNestledJsdocComments`: `/** .. * //** .. * /`, which JSDoc uses for a function's overloads. The two
 * comments stay together, with no space between them.
 */
function isNestledJsdocComment(comment: CommentsComment, next: CommentsComment | null): boolean {
  return next !== null && next.span().start === comment.span().end && commentIsIndentableBlock(comment) && commentIsIndentableBlock(next);
}

function isNestledJsdocCommentAfter(previous: CommentsComment | null, comment: CommentsComment): boolean {
  return previous !== null && isNestledJsdocComment(previous, comment);
}

function writeLeadingComments(comments: CommentList, f: Pinned<IrFormatterFormatter>): void {
  "use cold";
  const iterator = pinned(comments.iter());
  let count = 0;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    const i = count++;
    if (!f.commentsMut().markPrinted(comment)) continue;
    commentFmt(comment, f);
    if (isNestledJsdocComment(comment, comments.get(i + 1))) continue;
    const linesAfter = Math.max(
      sourceTextLinesAfter(f.sourceText(), comment.span().end),
      sourceTextLinesAfter(f.sourceText(), endIncludingPreviousStatementSemicolon(comment, f)),
    );
    const isBlock = comment.isBlock();
    if (isBlock && linesAfter === 0) space().fmt(f);
    else if (isBlock && linesAfter === 1 && linesBefore(comment, f) === 0) softLineBreakOrSpace().fmt(f);
    else if (linesAfter === 0 || linesAfter === 1) hardLineBreak().fmt(f);
    else emptyLine().fmt(f);
  }
}

/** The trailing comments that `node` owns. */
export function trailingComments(node: AstNodes): FormatTrailingComments {
  return { isFormatTrailingComments: true, kind: FormatTrailingCommentsKind.Owner, value: node };
}

export const enum FormatTrailingCommentsKind {
  Owner,
  Comments,
}
export type FormatTrailingComments =
  | { readonly isFormatTrailingComments: true; readonly kind: FormatTrailingCommentsKind.Owner; readonly value: AstNodes }
  | { readonly isFormatTrailingComments: true; readonly kind: FormatTrailingCommentsKind.Comments; readonly value: CommentList };

export function formatTrailingCommentsFmt(self: FormatTrailingComments, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  let comments: CommentList;
  switch (self.kind) {
    case FormatTrailingCommentsKind.Owner: {
      if (f.isQuiet()) return;
      const node = self.value;
      comments = f.comments().ofNode(node).trailing;
      break;
    }
    case FormatTrailingCommentsKind.Comments:
      comments = self.value;
      break;
  }
  if (!comments.isEmpty()) writeTrailingComments(comments, f);
}

function writeTrailingComments(comments: CommentList, f: Pinned<IrFormatterFormatter>): void {
  "use cold";
  let totalLinesBefore: usize = 0;
  // `a; // b` and `; // c` on the next line: the comment before the empty statement was printed separately.
  const comment = comments.first();
  let comment2: CommentsComment | null;
  if (comment !== null) {
    const f2 = (first: CommentsComment): CommentsComment | null => {
      const previous = f.comments().lastPrinted();
      if (previous === null) return null;
      if (first.span().start < previous.span().end) return null;
      const between = previous.span().between(first.span());
      const isOnlyEmptyStatements = sourceTextAllBytes(f.sourceText(), between, b => isAsciiBlank(b) || b === ch(";"));
      return previous.isLine() && isOnlyEmptyStatements ? previous : null;
    };
    comment2 = f2(comment);
  } else {
    comment2 = null;
  }
  let previousComment = comment2;
  const iterator = pinned(comments.intoIter());
  for (;;) {
    const comment = iterator.next();
    if (comment === null) break;
    if (!f.commentsMut().markPrinted(comment)) continue;
    if (isNestledJsdocCommentAfter(previousComment, comment)) {
      if (totalLinesBefore > 0) lineSuffix(comment).fmt(f);
      else commentFmt(comment, f);
      previousComment = comment as CommentsComment | null;
      continue;
    }
    const before = linesBefore(comment, f);
    totalLinesBefore += before;
    const isAfterLineComment = previousComment !== null && previousComment.isLine();
    // An own-line comment at the end of a block or an object is a trailing comment of the node before it, and stays
    // on its own line:
    //
    //     {
    //       x: 1,
    //       y: 2
    //       // A comment
    //     }
    if (totalLinesBefore > 0 || isAfterLineComment) {
      inLineSuffix(f, f2 => {
        switch (before) {
          case 0:
            if (isAfterLineComment) {
              hardLineBreak().fmt(f2);
              break;
            }
            space().fmt(f2);
            break;
          case 1:
            hardLineBreak().fmt(f2);
            break;
          default:
            emptyLine().fmt(f2);
        }
        commentFmt(comment, f2);
      });
      write(f, expandParent());
    } else {
      // Only a byte order mark is before it.
      const isFirstInFile = isText(sourceTextTextFor(f.sourceText(), Span.before(0, comment.span())), "\xef\xbb\xbf");
      const content = (f2: Pinned<IrFormatterFormatter>): void => {
        write(f2, maybeSpace(!isFirstInFile), comment);
      };
      if (comment.isLine()) {
        inLineSuffix(f, content);
        write(f, expandParent());
      } else content(f);
    }
    previousComment = comment as CommentsComment | null;
  }
}

/** The dangling comments that `node` owns. */
export function danglingComments(node: AstNodes): FormatDanglingComments {
  "use inline";
  return { isFormatDanglingComments: true, kind: FormatDanglingCommentsKind.Owner, node, indent: DanglingIndentMode.None };
}

export const enum FormatDanglingCommentsKind {
  Owner,
  Comments,
}
export type FormatDanglingComments =
  | {
      readonly isFormatDanglingComments: true;
      readonly kind: FormatDanglingCommentsKind.Owner;
      readonly node: AstNodes;
      readonly indent: DanglingIndentMode;
    }
  | {
      readonly isFormatDanglingComments: true;
      readonly kind: FormatDanglingCommentsKind.Comments;
      readonly comments: CommentList;
      readonly indent: DanglingIndentMode;
    };

export const enum DanglingIndentMode {
  /** On their own lines, indented. */
  Block,
  /** On their own lines, indented, unless it's a single block comment that fits. */
  Soft,
  /** Each on its own line. */
  None,
}

export function formatDanglingCommentsWithBlockIndent(self: FormatDanglingComments): FormatDanglingComments {
  "use inline";
  return formatDanglingCommentsWithIndentMode(self, DanglingIndentMode.Block);
}

export function formatDanglingCommentsWithSoftBlockIndent(self: FormatDanglingComments): FormatDanglingComments {
  "use inline";
  return formatDanglingCommentsWithIndentMode(self, DanglingIndentMode.Soft);
}

function formatDanglingCommentsWithIndentMode(self: FormatDanglingComments, mode: DanglingIndentMode): FormatDanglingComments {
  "use inline";
  let indent = self.indent;
  indent = mode;
  self = withIndentOfFormatDanglingComments(self, indent);
  return self;
}

export function formatDanglingCommentsFmt(self: FormatDanglingComments, f: Pinned<IrFormatterFormatter>): void {
  let comments: CommentList;
  let indent: DanglingIndentMode;
  switch (self.kind) {
    case FormatDanglingCommentsKind.Owner: {
      if (f.isQuiet()) return;
      const { node, indent: indent2 } = self;
      comments = f.comments().ofNode(node).dangling;
      indent = indent2;
      break;
    }
    case FormatDanglingCommentsKind.Comments: {
      const { comments: comments2, indent: indent2 } = self;
      comments = comments2;
      indent = indent2;
      break;
    }
  }
  if (!comments.isEmpty()) writeDanglingComments(comments, indent, f);
}

function writeDanglingComments(comments: CommentList, indent: DanglingIndentMode, f: Pinned<IrFormatterFormatter>): void {
  "use cold";
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    let previousComment: CommentsComment | null = null;
    const iterator = pinned(comments.intoIter());
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (!f2.commentsMut().markPrinted(comment)) continue;
      const needsLineBreak = previousComment !== null && !isNestledJsdocCommentAfter(previousComment, comment);
      write(f2, needsLineBreak ? hardLineBreak() : null, comment);
      previousComment = comment as CommentsComment | null;
    }
    if (indent === DanglingIndentMode.Soft) {
      if (previousComment !== null && previousComment.isLine()) {
        hardLineBreak().fmt(f2);
        return;
      }
    }
  };
  switch (indent) {
    case DanglingIndentMode.Block:
      {
        inBlockIndent(f, content);
      }
      return;
    case DanglingIndentMode.Soft:
      {
        inGroup(f, () => {
          inSoftBlockIndent(f, content);
        });
      }
      return;
    default:
      content(f);
      return;
  }
}

/**
 * oxfmt leaves comments in place between a head and its body, between a `}` and the keyword after it, and between a
 * callee and the `(`. Prettier attaches each to a node, which can be in the body or in the parentheses.
 *
 * ```js
 * function a() // comment      function a() {
 * {}                             // comment
 *                              }
 * ```
 */
export function commentsStayBetweenHeadAndBody(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * oxfmt hands its document for a Vue file's script to Prettier, whose printer strips the whitespace before a line
 * break.
 */
function isPrintedByPrettierForOxfmt(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return flavorIsOxfmt(f.options().flavor) && f.options().inHtml.root !== HtmlRoot.None;
}

/** Prettier's `printComment`. */
export function commentFmt(self: CommentsComment, f: Pinned<IrFormatterFormatter>): void {
  const content = self.text();
  if (self.isLine()) {
    // `-->` starts a comment at the start of a line only. oxfmt prints `var --> comment`.
    if (startsWithText(content, "-->")) hardLineBreak().fmt(f);
    buildersText(trimJsWhitespaceEnd(content)).fmt(f);
    return;
  }
  if (writeComment(self, f)) return;
  if (commentIsIndentableBlock(self)) {
    // In Markdown, two spaces at the end of a line are a line break.
    const isJsdoc =
      startsWithText(content, "/**") &&
      (!(3 < content.length && content[3] === ch("*")) || flavorIsOxfmt(f.options().flavor)) &&
      !isPrintedByPrettierForOxfmt(f);
    let rest: Bytes | null = content;
    const next = (): Bytes | null => {
      const text2 = rest;
      if (text2 === null) return null;
      const at = indexOfAny(text2, letters("\n\r"));
      if (at === null) {
        rest = null;
        return text2;
      }
      const len = startsWithText(cut(text2, at), "\r\n") ? 2 : 1;
      rest = cut(text2, at + len);
      return cut(text2, 0, at);
    };
    const all = pinned(new Vec<Bytes>());
    for (let item = next(); item !== null; item = next()) all.push(item);
    let lines = all.all();
    const left = lines;
    if (left.length > 0) lines = subarray(left, 1);
    const first = left.length > 0 ? left[0] : NOTHING;
    lineSuffixBoundary().fmt(f);
    buildersText(trimJsWhitespaceEnd(first)).fmt(f);
    // A comment waiting in a line suffix would otherwise be printed at this comment's first line break.
    // Prettier prints `a; /**⏎// b⏎ * c⏎ */` for `a // b⏎; /**⏎ * c⏎ */`.
    for (;;) {
      const left = lines;
      if (left.length > 0) lines = subarray(left, 1);
      if (left.length === 0) break;
      const line = left[0];
      const trimmed = trimJsWhitespace(line);
      write(f, hardLineBreak(), " ", buildersText(trimmed));
      // A line break inside a text keeps the spaces before it. The hard line break that follows only
      // indents.
      if (isJsdoc && !isText(trimmed, "*") && endsWithText(line, "  ") && lines.length > 0) buildersText(letters("  \n")).fmt(f);
    }
    return;
  }
  if (!containsChar(content, 13)) {
    buildersText(content).fmt(f);
    return;
  }
  f.writeBuiltText(out => {
    let rest: Bytes | null = content;
    const next = (): Bytes | null => {
      const text2 = rest;
      if (text2 === null) return null;
      const at = indexOfAny(text2, letters("\n\r"));
      if (at === null) {
        rest = null;
        return text2;
      }
      const len = startsWithText(cut(text2, at), "\r\n") ? 2 : 1;
      rest = cut(text2, at + len);
      return cut(text2, 0, at);
    };
    let count = 0;
    for (let index = next(); index !== null; index = next()) {
      const i = count++;
      if (i > 0) out.push(10);
      out.add(index);
    }
  });
}

export function asLeadingComments(comments: CommentList): FormatLeadingComments {
  "use inline";
  return { isFormatLeadingComments: true, kind: FormatLeadingCommentsKind.Comments, value: comments };
}

export function asTrailingComments(comments: CommentList): FormatTrailingComments {
  "use inline";
  return { isFormatTrailingComments: true, kind: FormatTrailingCommentsKind.Comments, value: comments };
}

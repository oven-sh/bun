"use on demand";
"use among threads";
import { stripPrefix, stripPrefixBytes, trimAsciiStart } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isText, startsWithText } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { partitionPoint } from "../../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { containsChar, split } from "../../../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../../../bun-core/string/immutable/whitespace.ts";
import { LineMode } from "../../../ir/element.ts";
import { isIndentableText, isTypeCastText } from "../../comments.ts";
import type { Emitter } from "./call.ts";
import { emitterKind, emitterNode, giveUp, isChainRoot, slice, sourceText } from "./index.ts";
import {
  blockIndent,
  boundary,
  emitterText,
  emitterToken,
  expandParent,
  group,
  groupIf,
  hardLine,
  isFlat,
  lineOf,
  lineSuffix,
  mayBreak,
  softBlockIndent,
  space,
} from "./sink.ts";
import type { Comment } from "../lexer.ts";
import { COMMENT, COMPUTED, K, NONE, type Node, PARENS, TARGET } from "../tree.ts";
import { sourceTextLinesAfter } from "../../source-text.ts";
import { type Flavor, flavorIsIgnoreComment } from "../../../options.ts";
import { isPreviousLineEmpty } from "../../../text.ts";
import { Span } from "../../../../lint/span.ts";

function commentsContent(comment: Comment, src: Bytes): Bytes {
  "use inline";
  const end = (comment.end - (comment.isLine ? 0 : 2)) >>> 0;
  const from = comment.start + 2;
  return from <= end && end <= src.length ? cut(src, from, end) : NOTHING;
}

/** False if it affects how the code around it is printed. */
export function isInert(comment: Comment, src: Bytes, flavor: Flavor): boolean {
  const content = commentsContent(comment, src);
  const all = trimJsWhitespaceStart(content);
  return !(all.length > 0 && (all[0] === 112 || all[0] === 111) && flavorIsIgnoreComment(flavor, trimJsWhitespace(content)));
}

/** True if `comment` is printed as it is on a line that starts with `indentation`. */
export function isCommentSettled(comment: Comment, src: Bytes, indentation: Bytes, flavor: Flavor): boolean {
  const text = comment.start <= comment.end && comment.end <= src.length ? cut(src, comment.start, comment.end) : NOTHING;
  if (!isInert(comment, src, flavor)) return false;
  if (comment.isLine) return trimJsWhitespaceEnd(text).length === text.length;
  if (!isIndentableText(commentsContent(comment, src))) return true;
  const lines = split(text, letters("\n"));
  const first = lines.next() ?? NOTHING;
  if (trimJsWhitespaceEnd(first).length !== first.length) return false;
  let found: boolean = true;
  for (let line = lines.iteratorNext(); line !== null; line = lines.iteratorNext()) {
    const rest = stripPrefixBytes(line, indentation);
    const rest2 = rest !== null ? stripPrefix(rest, " *") : null;
    if (!(rest2 !== null && trimJsWhitespaceEnd(rest2).length === rest2.length)) {
      found = false;
      break;
    }
  }
  return found;
}

export function commentsBetween(self: Pinned<Emitter>, from: u32, to: u32): Lasting<Comment[]> {
  const first = partitionPoint(self.comments, 0, self.comments.length, it => it.start < from);
  const rest: Lasting<Comment[]> = first <= self.comments.length ? subarray(self.comments, first) : [];
  let count = 0;
  for (const item of rest) {
    if (item.start >= to) break;
    count++;
  }
  return count <= rest.length ? subarray(rest, 0, count) : [];
}

function emitterComment(self: Pinned<Emitter>, comment: Comment): void {
  const text = slice(self, comment.start, comment.end);
  if (!isInert(comment, self.src, self.f.options().flavor)) {
    giveUp(self);
    return;
  }
  if (comment.isLine) {
    emitterText(self, trimJsWhitespaceEnd(text));
    return;
  }
  if (isIndentableText(commentsContent(comment, self.src))) {
    const lines = split(text, letters("\n"));
    boundary(self);
    emitterText(self, trimJsWhitespaceEnd(lines.next() ?? NOTHING));
    for (let line = lines.iteratorNext(); line !== null; line = lines.iteratorNext()) {
      if (endsWithText(line, "  ")) giveUp(self);
      hardLine(self);
      emitterToken(self, " ");
      emitterText(self, trimJsWhitespace(line));
    }
    return;
  }
  emitterText(self, text);
}

function looksLikeTypeCast(self: Pinned<Emitter>, comment: Comment): boolean {
  const content = commentsContent(comment, self.src);
  return !comment.isLine && startsWithText(content, "*") && isTypeCastText(content);
}

function endsLine(self: Pinned<Emitter>, comment: Comment): boolean {
  "use inline";
  return comment.isLine || sourceTextLinesAfter(sourceText(self), comment.end) > 0;
}

/** True if one of `comments` is printed with a line break after it. */
export function hasLineBreakAfter(self: Pinned<Emitter>, comments: Lasting<Comment[]>): boolean {
  return comments.some(x => endsLine(self, x));
}

export function hasIndentableBlock(self: Pinned<Emitter>, comments: Lasting<Comment[]>): boolean {
  "use inline";
  return comments.some(x => {
    const content = commentsContent(x, self.src);
    return !x.isLine && containsChar(content, 10) && isIndentableText(content);
  });
}

/** The comments that only whitespace separates from `at` and from each other. */
function commentsBefore(self: Pinned<Emitter>, at: u32): Lasting<Comment[]> {
  const end = partitionPoint(self.comments, 0, self.comments.length, it => it.start < at);
  const before: Lasting<Comment[]> = end <= self.comments.length ? subarray(self.comments, 0, end) : [];
  let count = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const it = before[i];
    const end = it.end;
    const old = at;
    at = it.start;
    const gap = slice(self, end, old);
    if (trimAsciiStart(gap).length !== 0) break;
    count++;
  }
  const from = end - count;
  return from <= before.length ? subarray(before, from) : [];
}

function outerStart(self: Pinned<Emitter>, node: Node): u32 {
  const before = slice(self, Math.max(node.start - 1, 0), node.start);
  return (node.start - bitOf(node.has(PARENS) && isText(before, "("))) >>> 0;
}

/** The comments before `id`, which isn't the first thing in `parent`. */
export function commentsLeading(self: Pinned<Emitter>, parent: Node, id: u32): Lasting<Comment[]> {
  "use inline";
  if (parent.has(COMMENT)) return commentsBefore(self, outerStart(self, emitterNode(self, id)));
  return [];
}

/** The comments between the JSX element `id` and its `(`. */
export function commentsInParentheses(self: Pinned<Emitter>, parent: u32, id: u32): Lasting<Comment[]> {
  const parent2 = emitterNode(self, parent);
  const node = emitterNode(self, id);
  if (!parent2.has(COMMENT) || !node.has(PARENS)) return [];
  const comments = commentsBefore(self, node.start);
  if (hasIndentableBlock(self, comments) || !comments.every(x => x.isFirstOnLine)) giveUp(self);
  return comments;
}

/** The line comment that only `gap` separates from `id`, which is in `parent`. */
export function lineCommentAfter(self: Pinned<Emitter>, parent: Node, id: u32, gap: Bytes): Lasting<Comment[]> {
  if (!parent.has(COMMENT)) return [];
  const node = emitterNode(self, id);
  const end = (node.end + bitOf(node.has(PARENS))) >>> 0;
  const start = (((end + (gap.length >>> 0)) >>> 0) + 1) >>> 0;
  const bytes = stripPrefixBytes(slice(self, end, (start + 2) >>> 0), gap);
  if (bytes !== null && isText(bytes, " //")) return commentsBetween(self, start, (start + 1) >>> 0);
  return [];
}

/** `comments` are known to lead `id` if they start their lines, or are on the line of `id`. */
export function leadingCommentsOf(self: Pinned<Emitter>, id: u32, comments: Lasting<Comment[]>): void {
  "use inline";
  if (comments.length !== 0) {
    checkOwnerOfLeadingComments(self, id, comments);
    leadingComments(self, comments);
  }
}

/** The same, but the first one can also end the line that it's on. */
export function commentsAfterOperator(self: Pinned<Emitter>, id: u32, comments: Lasting<Comment[]>): void {
  if (comments.length >= 1) {
    const first = comments[0];
    const rest = subarray(comments, 1);
    if (first.isLine) {
      checkOwnerOfLeadingComments(self, id, comments);
      leadingComment(self, first);
      leadingComments(self, rest);
      return;
    }
  }
  leadingCommentsOf(self, id, comments);
}

function checkOwnerOfLeadingComments(self: Pinned<Emitter>, id: u32, comments: Lasting<Comment[]>): void {
  const node = emitterNode(self, id);
  const at = outerStart(self, node);
  const hasRule =
    at < self.src.length && self.src[at] === ch("(")
      ? comments.some(x => looksLikeTypeCast(self, x))
      : at < self.src.length && self.src[at] === ch("`") && comments.some(x => !x.isLine);
  if (hasRule || isChainExpressionWithoutComments(self, id)) {
    giveUp(self);
  }
}

function isChainExpressionWithoutComments(self: Pinned<Emitter>, id: u32): boolean {
  return !self.isJavascript && !self.isOxfmt && isChainRoot(self, id);
}

function leadingComments(self: Pinned<Emitter>, comments: Lasting<Comment[]>): void {
  "use inline";
  for (const comment of comments) {
    if (!comment.isFirstOnLine && endsLine(self, comment)) {
      giveUp(self);
      return;
    }
    leadingComment(self, comment);
  }
}

function leadingComment(self: Pinned<Emitter>, comment: Comment): void {
  emitterComment(self, comment);
  const after = sourceTextLinesAfter(sourceText(self), comment.end);
  if (after === 0) {
    space(self);
    return;
  }
  if (after === 1) {
    hardLine(self);
    return;
  }
  lineOf(self, LineMode.Empty);
}

/** For comments that are printed at the end of the line. See [`Emitter::flush_trailing_comments`]. */
export function trailingComments(self: Pinned<Emitter>, comments: Lasting<Comment[]>): void {
  for (let i = 0; i < comments.length; i++) {
    const comment = comments[i];
    if (!comment.isFirstOnLine && (i > 0 || !comment.isLine)) {
      giveUp(self);
      return;
    }
    lineSuffix(self, e => {
      trailingComment(e, comment);
    });
    expandParent(self);
  }
}

/** Before the line break that follows [`Emitter::trailing_comments`]. */
export function flushTrailingComments(self: Pinned<Emitter>, comments: Lasting<Comment[]>): void {
  if (self.flat.isOn && comments.length !== 0) {
    mayBreak(self);
    for (const comment of comments) {
      trailingComment(self, comment);
    }
  }
}

function trailingComment(self: Pinned<Emitter>, comment: Comment): void {
  "use inline";
  if (!comment.isFirstOnLine) {
    space(self);
  } else if (isPreviousLineEmpty(self.src, comment.start)) {
    lineOf(self, LineMode.Empty);
  } else {
    hardLine(self);
  }
  emitterComment(self, comment);
}

function commentsOnTheirOwnLines(self: Pinned<Emitter>, comments: Lasting<Comment[]>): void {
  "use inline";
  for (let i = 0; i < comments.length; i++) {
    const comment = comments[i];
    if (i > 0) {
      if (!comment.isFirstOnLine) {
        giveUp(self);
        return;
      }
      hardLine(self);
    }
    emitterComment(self, comment);
  }
}

/** In `{}` or `[]` */
export function danglingComments(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (isFlat(self) || !node.has(COMMENT)) return;
  const comments = commentsBetween(self, node.start, node.end);
  const parent = emitterNode(self, node.parent);
  const kind = parent.kind;
  let affectsParent: boolean;
  switch (kind) {
    case K.JsxContainer:
    case K.JsxSpreadAttr:
    case K.Unary:
    case K.Await:
    case K.Extends:
    case K.Template:
    case K.TemplateType:
      affectsParent = true;
      break;
    default:
      affectsParent = parent.a === id && parent.has(COMPUTED);
  }
  if ((affectsParent && !self.isOxfmt) || comments.some(x => looksLikeTypeCast(self, x))) {
    giveUp(self);
    return;
  }
  group(self, e => {
    softBlockIndent(e, e2 => {
      commentsOnTheirOwnLines(e2, comments);
      if (comments.length > 0 && comments[comments.length - 1].isLine) {
        hardLine(e2);
        return;
      }
    });
  });
}

export function commentsInJsxBraces(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (isFlat(self) || !node.has(COMMENT)) return;
  const comments = commentsBetween(self, node.start, node.end);
  if (comments.some(x => x.isLine)) {
    blockIndent(self, e => {
      commentsOnTheirOwnLines(e, comments);
    });
    return;
  }
  commentsOnTheirOwnLines(self, comments);
}

/** True if there's a comment before, between or after the items of `owner`, which starts with its list. */
export function hasCommentsAroundItems(self: Pinned<Emitter>, owner: u32): boolean {
  "use inline";
  const node = emitterNode(self, owner);
  return node.has(COMMENT) && findCommentsAroundItems(self, node);
}

function findCommentsAroundItems(self: Pinned<Emitter>, owner: Node): boolean {
  let from: u32 = owner.start;
  for (const id of self.tree.listOf(owner)) {
    const idNode = emitterNode(self, id);
    if (containsChar(slice(self, from, idNode.start), ch("/"))) return true;
    from = idNode.end;
  }
  return containsChar(slice(self, from, owner.end), ch("/"));
}

/** The comments after the item `id` of `owner`. */
export function commentsAfterItem(self: Pinned<Emitter>, owner: Node, id: u32, next: u32 | null): After {
  const end = emitterNode(self, id).end;
  let rest = commentsBetween(self, end, next !== null ? emitterNode(self, next).start : owner.end);
  let beforeSeparator: Lasting<Comment[]> = [];
  if (rest.length >= 1) {
    const first = rest[0];
    if (owner.kind === K.Args && !first.isLine && first.start === (end + 1) >>> 0 && !first.isFirstOnLine) {
      const lhs = subarray(rest, 0, 1);
      const lhs2 = subarray(rest, 1);
      beforeSeparator = lhs;
      rest = lhs2;
    }
  }
  let len: usize;
  done: {
    if (next !== null) {
      const kind = owner.kind;
      if (!(kind === K.Specifiers || kind === K.Union)) {
        let count = 0;
        for (const item of rest) {
          if (!(!item.isFirstOnLine && endsLine(self, item))) break;
          count++;
        }
        len = count;
        break done;
      }
    }
    len = rest.length;
  }
  const atEndOfLine = subarray(rest, 0, len);
  const leadingNext = subarray(rest, len);
  return new After(beforeSeparator, atEndOfLine, leadingNext);
}

export function commentsAfterUnionMember(self: Pinned<Emitter>, union: Node, id: u32, next: u32 | null): void {
  const comments = commentsAfterItem(self, union, id, next).atEndOfLine;
  if (comments.length !== 0) {
    if (emitterNode(self, id).has(PARENS) || comments.some(x => looksLikeTypeCast(self, x))) {
      giveUp(self);
      return;
    }
    trailingComments(self, comments);
    flushTrailingComments(self, comments);
  }
}

/**
 * Writes the list of `owner`, which is after the offset `open`, with the comments between the items. `between`
 * is given two items and the first comment that leads the second one.
 */
export function items(
  self: Pinned<Emitter>,
  owner: u32,
  open: u32,
  between: (a: Pinned<Emitter>, b: u32, c: u32, d: Span | null) => void,
  emitter: (a: Pinned<Emitter>, b: u32) => void,
  after: (a: Pinned<Emitter>, b: u32, c: boolean) => void,
): void {
  const node = emitterNode(self, owner);
  const list = self.tree.listOf(node);
  const hasComments = node.has(COMMENT);
  const nodeKind = node.kind;
  const isArray = nodeKind === K.Array || nodeKind === K.ArrayPattern;
  let comments: Lasting<Comment[]>;
  if (hasComments && list.length > 0) {
    const first = list[0];
    comments = commentsBetween(self, open, emitterNode(self, first).start);
  } else {
    comments = [];
  }
  let leading = comments;
  let previous: u32 = NONE;
  for (let i = 0; i < list.length; i++) {
    const id = list[i];
    if (i > 0) {
      let first: Span | null;
      if (leading.length > 0) {
        const it = leading[0];
        first = Span.new(it.start, it.end);
      } else {
        first = null;
      }
      between(self, previous, id, first);
    }
    const at = i + 1;
    const next = at < list.length ? list[at] : null;
    const idKind = emitterKind(self, id);
    const isGrouped =
      idKind !== K.Hole && !(idKind === K.Spread && node.has(TARGET)) && (isArray || (hasComments && node.kind === K.Tuple));
    if (!hasComments) {
      groupIf(self, isGrouped, e => {
        emitter(e, id);
      });
      after(self, id, next === null);
    } else {
      const following = commentsAfterItem(self, node, id, next);
      checkOwnerOfComments(self, node, id, leading, following);
      groupIf(self, isGrouped, e => {
        leadingComments(e, leading);
        emitter(e, id);
        for (const comment of following.beforeSeparator) {
          space(e);
          emitterComment(e, comment);
        }
        trailingComments(e, following.atEndOfLine);
      });
      after(self, id, next === null);
      flushTrailingComments(self, following.atEndOfLine);
      leading = following.leadingNext;
    }
    previous = id;
  }
}

function checkOwnerOfComments(self: Pinned<Emitter>, list: Node, comments: u32, leading: Lasting<Comment[]>, after: After): void {
  const hasTrailing = !(after.beforeSeparator.length === 0 && after.atEndOfLine.length === 0);
  if (leading.length === 0 && !hasTrailing) return;
  const node = emitterNode(self, comments);
  const all = after.beforeSeparator;
  const atEndOfLine = after.atEndOfLine;
  const kind = node.kind;
  const holds =
    kind === K.Jsx
      ? node.has(PARENS) || !(list.kind === K.Args || list.kind === K.Array)
      : kind === K.Intersection || kind === K.Hole
        ? true
        : (kind as K) === K.Union;
  const holds2 =
    holds ||
    (hasTrailing && node.has(PARENS)) ||
    !(after.beforeSeparator.length === 0 || after.atEndOfLine.length === 0) ||
    holdsFor(list.kind, kind => !(kind === K.Args || kind === K.Params || kind === K.Array) && !leading.every(x => x.isFirstOnLine));
  let holds3 = holds2;
  if (!holds3) {
    let holds = list.kind === K.Specifiers;
    if (holds) {
      let found: boolean = true;
      outer: {
        for (const item of all) {
          if (!endsLine(self, item)) {
            found = false;
            break outer;
          }
        }
        for (const item of atEndOfLine) {
          if (!endsLine(self, item)) {
            found = false;
            break outer;
          }
        }
      }
      holds = !found;
    }
    holds3 = holds;
  }
  let hasRule2 = holds3;
  if (!hasRule2) {
    let found: boolean = false;
    outer: {
      for (const item of all) {
        if (looksLikeTypeCast(self, item)) {
          found = true;
          break outer;
        }
      }
      for (const item of atEndOfLine) {
        if (looksLikeTypeCast(self, item)) {
          found = true;
          break outer;
        }
      }
    }
    hasRule2 = found;
  }
  if (hasRule2) {
    giveUp(self);
    return;
  }
  checkOwnerOfLeadingComments(self, comments, leading);
}

class After implements Value {
  constructor(
    readonly beforeSeparator: Lasting<Comment[]>,
    readonly atEndOfLine: Lasting<Comment[]>,
    readonly leadingNext: Lasting<Comment[]>,
  ) {}
}

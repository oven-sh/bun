"use on demand";
"use among threads";
import { stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiAlphanumeric, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { divCeil } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, filled, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, u64, wrapU64 } from "dough";
import { indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { type AstNodes, astNodesKind } from "./ast-nodes.ts";
import { type Marker, Options, OwnerKind, Placement, attach } from "./attach/index.ts";
import { hasBabelTree as contextHasBabelTree } from "./context.ts";
import { type OwnedIds, Owners } from "./owners.ts";
import { type Flavor, type FormatOptions, flavorIsIgnoreComment, flavorIsOxfmt } from "../options.ts";
import { CommentsComment, comment } from "../../lint/ast/comments.ts";
import { extension } from "../../lint/ast/index.ts";
import type { Node } from "../../lint/ast/walk.ts";
import type { File } from "../../lint/runner.ts";
import type { Span } from "../../lint/span.ts";

export function commentIsIndentableBlock(self: CommentsComment): boolean {
  "use inline";
  return self.isMultilineBlock() && isIndentableText(self.content());
}

export function commentLooksLikeTypeCast(self: CommentsComment): boolean {
  "use inline";
  return self.isBlock() && startsWithText(self.content(), "*") && isTypeCastText(self.content());
}

export function commentIsIgnoreComment(self: CommentsComment, flavor: Flavor): boolean {
  // Like JavaScript's `trim()`, this also strips no-break spaces.
  const content = trimJsWhitespaceStart(self.content());
  // Few comments get past this.
  return content.length > 0 && (content[0] === 112 || content[0] === 111) && flavorIsIgnoreComment(flavor, trimJsWhitespace(content));
}

/** `content` is the text between `/*` and `* /`. */
export function isIndentableText(content: Bytes): boolean {
  let rest: Bytes | null = content;
  const next = (): Bytes | null => {
    const text = rest;
    if (text === null) return null;
    const at = indexOfAny(text, letters("\n\r"));
    if (at === null) {
      rest = null;
      return text;
    }
    const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
    rest = cut(text, at + len);
    return cut(text, 0, at);
  };
  const all = pinned(new Vec<Bytes>());
  let count = 0;
  for (let item = next(); item !== null; item = next()) {
    if (!(count++ >= 1)) continue;
    all.push(item);
  }
  let lines = all.all();
  if (lines.length === 0) return false;
  for (;;) {
    const left = lines;
    if (left.length > 0) lines = subarray(left, 1);
    if (left.length === 0) break;
    const line = left[0];
    const line2 = trimJsWhitespaceStart(line);
    // The last line continues with the `*` of `*/`.
    if (!startsWithText(line2, "*") && !(line2.length === 0 && lines.length === 0)) return false;
  }
  return true;
}

/** True if `content` has an `@type` or `@satisfies` tag. */
export function isTypeCastText(content: Bytes): boolean {
  let rest = content;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("@"));
    if (at === null) break;
    rest = cut(rest, at + 1);
    const all: Lasting<Bytes[]> = [letters("type"), letters("satisfies")];
    for (const tag of all) {
      const after = stripPrefixBytes(rest, tag);
      if (after !== null) {
        if (!(after.length > 0 && (isAsciiAlphanumeric(after[0]) || after[0] === ch("_")))) return true;
      }
    }
  }
  return false;
}

const enum IdsKind {
  Listed,
  Consecutive,
}
type Ids =
  | { readonly kind: IdsKind.Listed; readonly value: Lasting<u32[]> }
  | { readonly kind: IdsKind.Consecutive; readonly first: u32; readonly len: u32 };

/** A list of comments, stored as ids. */
export class CommentList implements Value {
  constructor(
    /** `null` only for an empty list. */
    readonly file: File | null,
    readonly ids: Ids,
  ) {}

  static empty(): CommentList {
    return new CommentList(null, { kind: IdsKind.Listed, value: [] });
  }

  len(): usize {
    "use inline";
    const ids = this.ids;
    if (ids.kind === IdsKind.Listed) {
      const ids2 = ids.value;
      return ids2.length;
    }
    return ids.len;
  }

  isEmpty(): boolean {
    "use inline";
    return this.len() === 0;
  }

  get(index: usize): CommentsComment | null {
    const ids = this.ids;
    let id: u32;
    switch (ids.kind) {
      case IdsKind.Listed: {
        const ids2 = ids.value;
        if (index >= ids2.length) return null;
        id = ids2[index];
        break;
      }
      case IdsKind.Consecutive: {
        const first = ids.first;
        if (index < ids.len) {
          id = (first + (index >>> 0)) >>> 0;
          break;
        }
        return null;
      }
    }
    const astFile = this.file;
    if (astFile === null) return null;
    return comment(astFile, id);
  }

  first(): CommentsComment | null {
    return this.get(0);
  }

  last(): CommentsComment | null {
    const len = this.len();
    if (len < 1) return null;
    return this.get(len - 1);
  }

  iter(): CommentIter {
    "use inline";
    return new CommentIter(this, 0, this.len());
  }

  /** The comments from index `from` up to, but not including, index `to`. */
  slice(from: usize, to: usize): CommentList {
    const toLen = Math.min(to, this.len());
    const from2 = Math.min(from, toLen);
    const ids2 = this.ids;
    const ids: Ids =
      ids2.kind === IdsKind.Listed
        ? { kind: IdsKind.Listed, value: from2 <= toLen && toLen <= ids2.value.length ? subarray(ids2.value, from2, toLen) : [] }
        : { kind: IdsKind.Consecutive, first: (ids2.first + (from2 >>> 0)) >>> 0, len: (toLen - from2) >>> 0 };
    return new CommentList(this.file, ids);
  }

  splitLast(): [CommentsComment, CommentList] | null {
    const comment = this.last();
    if (comment === null) return null;
    return [comment, this.slice(0, this.len() - 1)];
  }

  splitAt(index: usize): [CommentList, CommentList] {
    return [this.slice(0, index), this.slice(index, this.len())];
  }

  /**
   * Splits off the leading run of comments that are on the same line as the token before them, if that line ends
   * after one of them. Otherwise splits off nothing.
   */
  splitAtEndOfLine(): [CommentList, CommentList] {
    const iterator = pinned(this.iter());
    let found: usize | null = null;
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.hasNewlineBefore()) break;
      if (next.hasNewlineAfter()) {
        found = count;
        break;
      }
      count++;
    }
    const count2 = found !== null ? found + 1 : 0;
    return this.splitAt(count2);
  }

  static default(): CommentList {
    return CommentList.empty();
  }

  intoIter(): CommentIter {
    return this.iter();
  }
}

export class CommentIter implements Value {
  constructor(
    readonly list: CommentList,
    public front: usize,
    public back: usize,
  ) {}

  next(this: Pinned<CommentIter>): CommentsComment | null {
    "use inline";
    if (this.front >= this.back) return null;
    this.front++;
    return this.list.get(this.front - 1);
  }

  nextBack(this: Pinned<CommentIter>): CommentsComment | null {
    "use inline";
    if (this.front >= this.back) return null;
    this.back--;
    return this.list.get(this.back);
  }
}

/** The comments attached to one node. */
export class OwnedComments implements Value {
  constructor(
    readonly leading: CommentList,
    readonly trailing: CommentList,
    readonly dangling: CommentList,
    /** Prettier's `hasNodeIgnoreComment`: the node isn't formatted, and its source text is copied. */
    readonly isIgnored: boolean,
  ) {}

  static NONE(): OwnedComments {
    return new OwnedComments(
      /* leading */ CommentList.empty(),
      /* trailing */ CommentList.empty(),
      /* dangling */ CommentList.empty(),
      /* isIgnored */ false,
    );
  }

  isEmpty(): boolean {
    return this.leading.isEmpty() && this.trailing.isEmpty() && this.dangling.isEmpty();
  }
}

/** A comment's attachment, without the owner. */
export class AttachmentInfo implements Value {
  constructor(
    readonly placement: Placement,
    readonly marker: Marker,
    /**
     * The `AstKind` of the owner, for error messages. `u8::MAX` if the owner isn't a
     * node.
     */
    readonly ownerKind: u8,
  ) {}
}

/** Comment data that the formatter computes once per file. */
export class FileComments implements Value {
  constructor(
    /** Indexed by comment id. */
    readonly attachments: Inline<Pinned<Vec<AttachmentInfo>>>,
    readonly owners: Owners,
    readonly castParens: Inline<Pinned<Vec<u32>>>,
    readonly hasIgnoreComments: boolean,
  ) {}

  static EMPTY(): Pinned<FileComments> {
    return new FileComments(
      /* attachments */ new Vec<AttachmentInfo>(),
      Owners.EMPTY(),
      /* castParens */ new Vec<u32>(),
      /* hasIgnoreComments */ false,
    );
  }
}

let NO_COMMENTS_HERE: PerThread<Pinned<FileComments> | null> = null;

export function NO_COMMENTS(): Pinned<FileComments> {
  return (NO_COMMENTS_HERE ??= FileComments.EMPTY());
}

/**
 * Only Babel, which Prettier uses for JavaScript, keeps the parentheses after `/** @type {T} * /` in its tree. In
 * TypeScript they're ordinary parentheses. oxfmt keeps them there too.
 */
function keepsTypeCasts(file: File, flavor: Flavor, hasBabelTree: boolean): boolean {
  "use inline";
  return hasBabelTree || file.isJs || flavorIsOxfmt(flavor);
}

/**
 * Returns the sorted offsets of every `(` that directly follows a type cast comment. If such a `(` wraps an
 * expression, Prettier keeps the `ParenthesizedExpression`.
 */
export function castParens(file: File, flavor: Flavor, hasBabelTree: boolean): Vec<u32> {
  if (!keepsTypeCasts(file, flavor, hasBabelTree)) return new Vec<u32>();
  const text = file.hir.text;
  const end = file.hir.comments.length;
  const all = pinned(new Vec<CommentsComment>());
  all.reserve(end);
  for (let i = 0; i < end; i++) all.push(new CommentsComment(file, i));
  let comments = all.all();
  const castParens2 = pinned(new Vec<u32>());
  for (;;) {
    const left = comments;
    if (left.length > 0) comments = subarray(left, 1);
    if (left.length === 0) break;
    const comment = left[0];
    const nextTokenStart = comment.nextTokenStart();
    if (nextTokenStart < text.length && text[nextTokenStart] === ch("(")) {
      if ((comments.length === 0 || comments[0].span().start > nextTokenStart) && commentLooksLikeTypeCast(comment))
        castParens2.push(nextTokenStart);
    }
  }
  return castParens2.moved();
}

/** Attaches the comments of `file`. The result is cached in the file, so it lives as long as the handles. */
export function forFile(file: File, options: Pinned<FormatOptions>): Pinned<FileComments> {
  const comments = extension(file, () => {
    const babelTree = contextHasBabelTree(file, options);
    const parens = pinned(castParens(file, options.flavor, babelTree));
    const attachOptions = new Options(babelTree, options.experimentalTernaries, options.flavor);
    const attached = pinned(attach(file, parens.all(), attachOptions));
    const all = attached.attachments.all();
    const attachments = pinned(new Vec<AttachmentInfo>());
    attachments.reserve(all.length);
    for (const item of all) {
      const { placement: x, marker: x2, owner: x3 } = item;
      const ownerKind = x3.kind === OwnerKind.Node ? astNodesKind(x3.value) : 255;
      attachments.push(new AttachmentInfo(x, x2, ownerKind));
    }
    const hasIgnoreComments = attached.hasIgnoreComments;
    const owners = Owners.new(file, attached);
    return new FileComments(attachments.moved(), owners, parens.moved(), hasIgnoreComments);
  });
  const mine = NO_COMMENTS();
  return comments ?? mine;
}

/** See `Comments.snapshot`. */
type CommentSnapshot = usize;

export class Comments implements Value {
  constructor(
    /** `null` if the document isn't JavaScript, in which case there are no comments. */
    readonly file: File | null,
    readonly flavor: Flavor,
    readonly fileComments: Pinned<FileComments>,
    /**
     * The result of the last search by offset. Nodes are mostly printed in source order, so the next search starts
     * here.
     */
    public searchHint: u32,
    /**
     * The inclusive range of offsets for which the last search result still holds: from just after the start of the
     * previous comment to the start of the comment that was found, or `u32::MAX` if none was.
     */
    public searchedOffsets: [u32, u32],
    /** One bit per comment id. */
    readonly printedBitset: Inline<Pinned<Vec<u64>>>,
    /** The ids of the printed comments, in the order in which they were printed. */
    readonly printedLog: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Comments {
    return new Comments(
      this.file,
      this.flavor,
      this.fileComments,
      this.searchHint,
      this.searchedOffsets,
      this.printedBitset.moved(),
      this.printedLog.moved(),
    );
  }

  static new(file: File | null, flavor: Flavor, fileComments: Pinned<FileComments>): Comments {
    "use inline";
    return new Comments(
      file,
      flavor,
      fileComments,
      /* searchHint */ 0,
      /* searchedOffsets */ [1, 0],
      /* printedBitset */ vecOf<u64>(filled<u64>(divCeil(fileComments.attachments.length, 64), 0n)),
      /* printedLog */ new Vec<u32>(),
    );
  }

  /** Returns the number of comments. All ids are below this. */
  count(this: Pinned<Comments>): u32 {
    return this.fileComments.attachments.length;
  }

  comment(this: Pinned<Comments>, id: u32): CommentsComment | null {
    const comment2 = id < this.count() ? (this.file !== null ? comment(this.file, id) : null) : undefined;
    if (comment2 === undefined) return null;
    return comment2;
  }

  list(this: Pinned<Comments>, ids: Lasting<u32[]>): CommentList {
    "use inline";
    return new CommentList(this.file, { kind: IdsKind.Listed, value: ids });
  }

  owned(this: Pinned<Comments>, ids: OwnedIds): OwnedComments {
    return new OwnedComments(this.list(ids.leading), this.list(ids.trailing), this.list(ids.dangling), ids.isIgnored);
  }

  /** The comments attached to `node`. */
  ofNode(this: Pinned<Comments>, node: AstNodes): OwnedComments {
    return this.owned(this.fileComments.owners.ofNode(node));
  }

  /** Prettier's `hasComment(node)`. For an expression, see `utils::typecast::hasComments`. */
  hasComments(this: Pinned<Comments>, node: AstNodes): boolean {
    "use inline";
    return !this.ofNode(node).isEmpty();
  }

  /**
   * True if one of the `AstNodes` backed by `raw` owns a comment or is ignored. Cheaper than building the `AstNodes`
   * and calling `Comments.ofNode`.
   */
  isOwner(this: Pinned<Comments>, raw: Node): boolean {
    "use inline";
    return this.fileComments.owners.isOwner(raw);
  }

  /** The comments attached to the name or literal key that starts at `start`. */
  ofName(this: Pinned<Comments>, start: u32): OwnedComments {
    "use inline";
    return this.owned(this.fileComments.owners.ofName(start));
  }

  /** The comments attached to the type cast parentheses that open at `openParen`. */
  ofCastParens(this: Pinned<Comments>, openParen: u32): OwnedComments {
    "use inline";
    return this.owned(this.fileComments.owners.ofCastParens(openParen));
  }

  /** True if `node` is copied from the source because of a `prettier-ignore` comment. */
  isIgnored(this: Pinned<Comments>, node: AstNodes): boolean {
    "use inline";
    return this.fileComments.hasIgnoreComments && this.fileComments.owners.ofNode(node).isIgnored;
  }

  attachment(this: Pinned<Comments>, comment: CommentsComment): AttachmentInfo | null {
    "use inline";
    const at = comment.id;
    return at < this.fileComments.attachments.length ? this.fileComments.attachments.room[at] : null;
  }

  /** The id of the first comment that starts at or after `offset`. */
  firstIdAtOrAfter(this: Pinned<Comments>, offset: u32): u32 {
    "use inline";
    const [first, last]: [u32, u32] = this.searchedOffsets;
    if (first <= offset && offset <= last) return this.searchHint;
    return this.searchFirstIdAtOrAfter(offset);
  }

  searchFirstIdAtOrAfter(this: Pinned<Comments>, offset: u32): u32 {
    let id: u32 = Math.min(this.searchHint, this.count());
    let steps: u32 = 0;
    for (;;) {
      let holds: boolean = id > 0;
      if (holds) {
        const id2 = (id - 1) >>> 0;
        const comment = this.comment(id2);
        holds = !(comment !== null && comment.span().start < offset);
      }
      if (!(holds && steps < MAX_STEPS)) break;
      id = (id - 1) >>> 0;
      steps = (steps + 1) >>> 0;
    }
    for (;;) {
      const comment = this.comment(id);
      if (!(comment !== null && comment.span().start < offset && steps < MAX_STEPS)) break;
      id = (id + 1) >>> 0;
      steps = (steps + 1) >>> 0;
    }
    if (steps === MAX_STEPS) {
      const high = this.count();
      let low: u32 = 0;
      let high2: u32 = high;
      while (low < high2) {
        const middle = (low + Math.trunc(((high2 - low) >>> 0) / 2)) >>> 0;
        const comment = this.comment(middle);
        if (comment !== null && comment.span().start < offset) low = (middle + 1) >>> 0;
        else high2 = middle;
      }
      id = low;
    }
    this.searchHint = id;
    let x: u32 | null;
    if (id >= 1) {
      const id2 = id - 1;
      const comment = this.comment(id2);
      x = comment !== null ? comment.span().start : null;
    } else {
      x = null;
    }
    const x2 = x !== null ? (x + 1) >>> 0 : 0;
    const comment = this.comment(id);
    const x3 = comment !== null ? comment.span().start : null;
    this.searchedOffsets = [x2, x3 ?? 0xffffffff];
    return id;
  }

  /** Every comment of the file. */
  all(this: Pinned<Comments>): CommentList {
    "use inline";
    return new CommentList(this.file, { kind: IdsKind.Consecutive, first: 0, len: this.count() });
  }

  /** The comments that start inside `span`, printed or not. */
  commentsInSpan(this: Pinned<Comments>, span: Span): CommentList {
    const first = this.firstIdAtOrAfter(span.start);
    const end = this.count();
    let count = 0;
    for (let item = first; item < end; item++) {
      const comment = this.comment(item);
      if (!(comment !== null && comment.span().start < span.end)) break;
      count++;
    }
    const len = count >>> 0;
    return new CommentList(this.file, { kind: IdsKind.Consecutive, first, len });
  }

  hasCommentInSpan(this: Pinned<Comments>, span: Span): boolean {
    "use inline";
    this.firstIdAtOrAfter(span.start);
    return this.searchedOffsets[1] < span.end;
  }

  /** The comments between the token that starts at `tokenStart` and the token before it. */
  commentsDirectlyBefore(this: Pinned<Comments>, tokenStart: u32): CommentList {
    const end = this.firstIdAtOrAfter(tokenStart);
    let count = 0;
    for (let item = end - 1; item >= 0; item--) {
      const comment = this.comment(item);
      if (!(comment !== null && comment.nextTokenStart() === tokenStart)) break;
      count++;
    }
    const len = count >>> 0;
    return new CommentList(this.file, { kind: IdsKind.Consecutive, first: (end - len) >>> 0, len });
  }

  /**
   * The first of the comments directly before the token at `tokenStart` that is a leading comment. The ones before
   * it trail the previous node.
   */
  firstLeadingCommentBefore(this: Pinned<Comments>, tokenStart: u32): CommentsComment | null {
    const iterator = pinned(this.commentsDirectlyBefore(tokenStart).iter());
    let found: CommentsComment | null = null;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      const attachment = this.attachment(comment);
      if (attachment !== null && attachment.placement === Placement.Leading) {
        found = comment;
        break;
      }
    }
    return found;
  }

  /** True if there's a comment between the token that starts at `tokenStart` and the token before it. */
  hasCommentBefore(this: Pinned<Comments>, tokenStart: u32): boolean {
    return !this.commentsDirectlyBefore(tokenStart).isEmpty();
  }

  /** True if one of the comments directly before the token at `tokenStart` ends its line. */
  hasLeadingOwnLineComment(this: Pinned<Comments>, tokenStart: u32): boolean {
    const iterator = pinned(this.commentsDirectlyBefore(tokenStart).iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.hasNewlineAfter()) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * True if printing the node at `span` has to deal with comments at all. That's the case if a comment starts inside
   * it, a node inside it owns a comment located elsewhere, or it contains type cast parentheses.
   */
  hasCommentOrOwnerIn(this: Pinned<Comments>, span: Span): boolean {
    return this.hasCommentInSpan(span) || this.fileComments.owners.hasRelocatedOwnerIn(span) || this.hasCastParenthesisIn(span);
  }

  /**
   * `/** @type {T} * / (a).b`: the comment is before the member access, but the parentheses it applies to are inside
   * it.
   */
  hasCastParenthesisIn(this: Pinned<Comments>, span: Span): boolean {
    "use inline";
    const castParens = this.fileComments.castParens;
    if (castParens.length === 0) return false;
    const first = partitionPoint(castParens.room, 0, castParens.length, openParen => openParen < span.start);
    return first < castParens.length && castParens.room[first] < span.end;
  }

  hasTypeCastComments(this: Pinned<Comments>): boolean {
    return this.fileComments.castParens.length !== 0;
  }

  /** True if the `(` at `openParen` directly follows a type cast comment. */
  isCastParenthesis(this: Pinned<Comments>, openParen: u32): boolean {
    "use inline";
    return !(searchBy(this.fileComments.castParens.all(), x => orderOf(x, openParen)) instanceof ThrownUsize);
  }

  isSuppressionComment(this: Pinned<Comments>, comment: CommentsComment): boolean {
    return this.fileComments.hasIgnoreComments && commentIsIgnoreComment(comment, this.flavor);
  }

  isPrinted(this: Pinned<Comments>, comment: CommentsComment): boolean {
    "use inline";
    const at = Math.trunc(comment.id / 64);
    return at < this.printedBitset.length && (this.printedBitset.room[at] & wrapU64(1n << u64(comment.id % 64))) !== 0n;
  }

  /**
   * Call before printing `comment`. Returns false if it was already printed, in which case it must not be printed
   * again.
   */
  markPrinted(this: Pinned<Comments>, comment: CommentsComment): boolean {
    const at = Math.trunc(comment.id / 64);
    if (at >= this.printedBitset.length) return false;
    const bit = wrapU64(1n << u64(comment.id % 64));
    if ((this.printedBitset.room[at] & bit) !== 0n) return false;
    this.printedBitset.room[at] |= bit;
    this.printedLog.push(comment.id);
    return true;
  }

  /** Marks every comment inside `span` as printed, because the source text of `span` was copied to the output. */
  markPrintedIn(this: Pinned<Comments>, span: Span): void {
    const iterator = pinned(this.commentsInSpan(span).intoIter());
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) this.markPrinted(comment);
  }

  /** The comment that was printed last. */
  lastPrinted(this: Pinned<Comments>): CommentsComment | null {
    "use inline";
    if (this.printedLog.length === 0) return null;
    return this.comment(this.printedLog.room[this.printedLog.length - 1]);
  }

  /** True if the last printed comment is a line comment that starts after `offset`. */
  hasPrintedLineCommentAfter(this: Pinned<Comments>, offset: u32): boolean {
    const comment = this.lastPrinted();
    return comment !== null && comment.isLine() && comment.span().start > offset;
  }

  /** For speculative formatting. `Comments.restore` unmarks everything printed since the snapshot. */
  snapshot(this: Pinned<Comments>): CommentSnapshot {
    return this.printedLog.length;
  }

  restore(this: Pinned<Comments>, snapshot: CommentSnapshot): void {
    for (const id of this.printedLog.drainFrom(snapshot)) {
      const at = Math.trunc(id / 64);
      if (at < this.printedBitset.length) this.printedBitset.room[at] &= wrapU64(~wrapU64(1n << u64(id % 64)));
    }
  }
}

const MAX_STEPS: u32 = 4;

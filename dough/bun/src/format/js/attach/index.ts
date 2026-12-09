"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { sortSlice_U32 } from "../../../collections/index-sort.ts";
import { type AstNodes, equalsAstNodes } from "../ast-nodes.ts";
import { handleComment } from "./rules.ts";
import { AttachContext, type SurroundingNodes } from "./surrounding-nodes.ts";
import { commentIsIgnoreComment, commentLooksLikeTypeCast } from "../comments.ts";
import { type Flavor, flavorIsOxfmt } from "../../options.ts";
import { CommentsComment, comment as astCommentsComment, withoutSemicolon } from "../../../lint/ast/comments.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import type { File } from "../../../lint/runner.ts";
import { tokenLen } from "../../../lint/tokens/index.ts";

const FMT_TABLE_8: Inline<Lasting<usize[]>, 7> = [0, 5, 24, 35, 43, 50, 66];

export function equalsOwner(owner: Owner, owner2: Owner): boolean {
  switch (owner.kind) {
    case OwnerKind.Node:
      return owner2.kind === OwnerKind.Node && equalsAstNodes(owner.value, owner2.value);
    case OwnerKind.Name:
      return owner2.kind === OwnerKind.Name && owner.value === owner2.value;
    case OwnerKind.CastParens:
      return owner2.kind === OwnerKind.CastParens && owner.first.eq2(owner2.first) && owner.second === owner2.second;
  }
}

export function placementFmt(self: Placement, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case Placement.Leading:
      x = "Leading";
      break;
    case Placement.Trailing:
      x = "Trailing";
      break;
    default:
      x = "Dangling";
      break;
  }
  f.add(x);
  return true;
}

export const enum Placement {
  Leading,
  Trailing,
  Dangling,
}

export function markerFmt(self: Marker, f: Formatter): true | null {
  "use inline";
  f.add("None CommentBeforeArrow Implements Extends Mixins ClosingFragment InIgnoredNode".slice(FMT_TABLE_8[self]).split(" ")[0]);
  return true;
}

/** Prettier's `comment.marker`. It distinguishes dangling comments of one node that are printed in different places. */
export const enum Marker {
  None,
  /** `(a /* comment * /) => b` */
  CommentBeforeArrow,
  /** Before the `implements` keyword of a class. */
  Implements,
  /** Before the `extends` keyword of a class or an interface. */
  Extends,
  /** Before the `mixins` keyword of Flow's `declare class`. */
  Mixins,
  /** In the `</>` of a fragment, which is a node for Prettier. A comment in the `<>` has no marker. */
  ClosingFragment,
  /**
   * The comment is inside an ignored node, so it's copied along with the node's source text. Prettier doesn't attach
   * such a comment at all.
   */
  InIgnoredNode,
}

/** The thing a comment is attached to. */
export const enum OwnerKind {
  Node,
  /** An identifier or a literal key, given by its start offset. For Prettier it's an `Identifier` or `Literal` node. */
  Name,
  /**
   * The parentheses after a `/** @type {T} * /` cast: the expression inside them and the offset of the `(`. For
   * Prettier it's Babel's `ParenthesizedExpression` node.
   */
  CastParens,
}
export type Owner =
  | { readonly kind: OwnerKind.Node; readonly value: AstNodes }
  | { readonly kind: OwnerKind.Name; readonly value: u32 }
  | { readonly kind: OwnerKind.CastParens; readonly first: Expr; readonly second: u32 };

export class Attachment implements Value {
  constructor(
    readonly owner: Owner,
    readonly placement: Placement,
    readonly marker: Marker,
    /** Prettier's `comment.unignore`: a `prettier-ignore` comment that doesn't apply to its owner. */
    readonly isUnignored: boolean,
    /** A `prettier-ignore` comment that applies to its owner. */
    readonly ignoresOwner: boolean,
  ) {}

  withIsUnignored(value: boolean): Attachment {
    "use inline";
    return new Attachment(this.owner, this.placement, this.marker, /* isUnignored */ value, this.ignoresOwner);
  }

  withIgnoresOwner(value: boolean): Attachment {
    "use inline";
    return new Attachment(this.owner, this.placement, this.marker, this.isUnignored, /* ignoresOwner */ value);
  }

  withOwner(value: Owner): Attachment {
    "use inline";
    return new Attachment(/* owner */ value, this.placement, this.marker, this.isUnignored, this.ignoresOwner);
  }

  withPlacement(value: Placement): Attachment {
    "use inline";
    return new Attachment(this.owner, /* placement */ value, this.marker, this.isUnignored, this.ignoresOwner);
  }

  static new(owner: Owner, placement: Placement): Attachment {
    return new Attachment(owner, placement, Marker.None, /* isUnignored */ false, /* ignoresOwner */ false);
  }

  static leading(owner: Owner): Attachment {
    return Attachment.new(owner, Placement.Leading);
  }

  static trailing(owner: Owner): Attachment {
    return Attachment.new(owner, Placement.Trailing);
  }

  static dangling(owner: Owner): Attachment {
    return Attachment.new(owner, Placement.Dangling);
  }

  static danglingWithMarker(owner: Owner, marker: Marker): Attachment {
    const base = Attachment.dangling(owner);
    return new Attachment(base.owner, base.placement, marker, base.isUnignored, base.ignoresOwner);
  }
}

export class Attached implements Value {
  constructor(
    /** Indexed by comment id. */
    readonly attachments: Inline<Pinned<Vec<Attachment>>>,
    /** Prettier's `node.prettierIgnore`: nodes that are ignored because of a comment attached to a different node. */
    readonly ignoredNodes: Inline<Pinned<Vec<Owner>>>,
    /**
     * Sorted start offsets of the owners that aren't next to their comment, or don't contain their dangling comment.
     * If a node's span contains neither a comment nor one of these offsets, nothing inside it owns a comment.
     */
    readonly relocatedOwnerStarts: Inline<Pinned<Vec<u32>>>,
    public hasIgnoreComments: boolean,
  ) {}

  moved(): Attached {
    return new Attached(this.attachments.moved(), this.ignoredNodes.moved(), this.relocatedOwnerStarts.moved(), this.hasIgnoreComments);
  }
}

export class Options implements Value {
  constructor(
    /** Prettier would parse this file with Babel instead of typescript-estree. Their trees differ in a few places. */
    readonly hasBabelTree: boolean,
    readonly experimentalTernaries: boolean,
    readonly flavor: Flavor,
  ) {}
}

/** Prettier's `comment.placement`. */
export const enum TextPosition {
  /** Only whitespace before the comment on its line. */
  OwnLine,
  /** Code before the comment and only whitespace after it. */
  EndOfLine,
  /** Code after the comment on its line. */
  Remaining,
}

/** Everything a rule can look at. */
export class CommentContext implements Value {
  constructor(
    readonly comment: CommentsComment,
    readonly isIgnoreComment: boolean,
    readonly textPosition: TextPosition,
    readonly nodes: Inline<Pinned<SurroundingNodes>>,
    readonly isLastComment: boolean,
  ) {}
}

/** True if only spaces and tabs separate two consecutive comments. */
function areOnSameLine(first: CommentsComment, second: CommentsComment): boolean {
  return first.nextTokenStart() === second.nextTokenStart() && !second.hasNewlineBefore();
}

/**
 * Prettier's `isOwnLineComment` and `isEndOfLineComment`. A run of comments on one line that share the same preceding
 * (or following) node is classified as a whole.
 *
 * Caches the run of the last comment looked up, so a long run is walked once instead of once per comment.
 */
class TextPositions implements Value {
  constructor(
    /** The comments from `.0` to `.1` are a run with the same preceding node. */
    public withSamePrecedingNode: [usize, usize],
    /** Same, for the following node. */
    public withSameFollowingNode: [usize, usize],
  ) {}

  static NOTHINGCACHED(): Pinned<TextPositions> {
    return new TextPositions([1, 0], [1, 0]);
  }

  of(this: Pinned<TextPositions>, file: File, nodes: Lasting<SurroundingNodes[]>, id: usize): TextPosition {
    const [first, last] = this.withSamePrecedingNode;
    if (!(first <= id && id <= last)) {
      let first2: usize = id;
      let last2: usize = id;
      if (nodes[id].precedingNode !== null) {
        while (first2 > 0) {
          if (!areOnSameLine(astCommentsComment(file, (first2 - 1) >>> 0), astCommentsComment(file, first2 >>> 0))) break;
          const owner = nodes[first2 - 1].precedingNode;
          const precedingNode = nodes[first2].precedingNode;
          if (!(owner === null || precedingNode === null ? owner === null && precedingNode === null : equalsOwner(owner, precedingNode)))
            break;
          first2--;
        }
        while (last2 + 1 < nodes.length) {
          const id = last2 + 1;
          if (!areOnSameLine(astCommentsComment(file, (id - 1) >>> 0), astCommentsComment(file, id >>> 0))) break;
          const owner = nodes[id - 1].precedingNode;
          const precedingNode = nodes[id].precedingNode;
          if (!(owner === null || precedingNode === null ? owner === null && precedingNode === null : equalsOwner(owner, precedingNode)))
            break;
          last2++;
        }
      }
      this.withSamePrecedingNode = [first2, last2];
    }
    if (astCommentsComment(file, this.withSamePrecedingNode[0] >>> 0).hasNewlineBefore()) return TextPosition.OwnLine;
    const [first2, last2] = this.withSameFollowingNode;
    if (!(first2 <= id && id <= last2)) {
      let last: usize = id;
      while (
        nodes[id].followingNode !== null &&
        last + 1 < nodes.length &&
        areOnSameLine(astCommentsComment(file, last >>> 0), astCommentsComment(file, (last + 1) >>> 0))
      ) {
        const owner = nodes[last + 1].followingNode;
        const followingNode = nodes[id].followingNode;
        if (!(owner === null || followingNode === null ? owner === null && followingNode === null : equalsOwner(owner, followingNode)))
          break;
        last++;
      }
      this.withSameFollowingNode = [id, last];
    }
    if (astCommentsComment(file, this.withSameFollowingNode[1] >>> 0).hasNewlineAfter()) return TextPosition.EndOfLine;
    return TextPosition.Remaining;
  }
}

/**
 * The default for a comment that no rule handles. Returns `null` for a comment between two nodes on the same line,
 * which `breakTies` decides.
 */
function attachByTextPosition(textPosition: TextPosition, nodes: Pinned<SurroundingNodes>, program: Owner): Attachment | null {
  const { precedingNode, followingNode } = nodes;
  if (textPosition === TextPosition.Remaining && precedingNode !== null && followingNode !== null) return null;
  if (textPosition === TextPosition.OwnLine && followingNode !== null) return Attachment.leading(followingNode);
  if (precedingNode !== null) return Attachment.trailing(precedingNode);
  if (precedingNode === null && followingNode !== null) return Attachment.leading(followingNode);
  return Attachment.dangling(nodes.enclosingNode ?? program);
}

/**
 * Prettier's `breakTies`. `ties` are consecutive comments between the same two nodes on one line. The ones at the end
 * that are separated from the following node only by whitespace and `(` become its leading comments. The rest become
 * trailing comments of the preceding node.
 */
function breakTies(
  cx: Pinned<AttachContext>,
  ties: Pinned<Vec<usize>>,
  nodes: Lasting<SurroundingNodes[]>,
  attachments: Lasting<Attachment[]>,
): void {
  let surroundingNodes: Pinned<SurroundingNodes> | null;
  if (ties.length > 0) {
    const at = ties.room[0];
    surroundingNodes = at < nodes.length ? nodes[at] : null;
  } else {
    surroundingNodes = null;
  }
  if (!(surroundingNodes !== null && surroundingNodes.precedingNode !== null && surroundingNodes.followingNode !== null)) {
    ties.length = 0;
    return;
  }
  const precedingNode = surroundingNodes.precedingNode;
  const followingNode = surroundingNodes.followingNode;
  let gapEnd: u32 = cx.startOf(followingNode);
  let firstLeading: usize = ties.length;
  while (firstLeading > 0) {
    const comment = astCommentsComment(cx.file, ties.room[firstLeading - 1] >>> 0).span();
    if (!cx.isGap(comment.end, gapEnd)) break;
    gapEnd = comment.start;
    firstLeading--;
  }
  const all = ties.drainFrom(0);
  for (let index = 0; index < all.length; index++) {
    const id = all[index];
    let lhs: Owner;
    let lhs2: Placement;
    if (index < firstLeading) {
      lhs = precedingNode;
      lhs2 = Placement.Trailing;
    } else {
      lhs = followingNode;
      lhs2 = Placement.Leading;
    }
    attachments[id] = attachments[id].withOwner(lhs);
    attachments[id] = attachments[id].withPlacement(lhs2);
  }
}

/**
 * True if an ignore comment that trails `owner` applies to it in the oxfmt flavor. For Prettier every comment of a
 * node counts. For oxfmt the comment has to come right after the node, with nothing but separators between them, and
 * end its line.
 *
 * ```js
 * a  +  b; // prettier-ignore            is copied
 * f(a  +  b /* prettier-ignore * /);      is formatted: the comment doesn't end its line
 * (a  +  b) // prettier-ignore           is formatted: a `)` is between the two
 *   .c;
 * ```
 */
function trailingIgnoreCommentCountsForOxfmt(
  cx: Pinned<AttachContext>,
  comment: CommentsComment,
  owner: Owner,
  textPosition: TextPosition,
): boolean {
  const text = cx.file.hir.text;
  let ownerEnd: usize;
  if (owner.kind === OwnerKind.Name) {
    const start = owner.value;
    // `spanOf` returns an empty span for a name.
    const name = start <= text.length ? cut(text, start) : NOTHING;
    ownerEnd = start + tokenLen(name);
  } else {
    ownerEnd = withoutSemicolon(cx.file, cx.spanOf(owner)).end;
  }
  const to = comment.prevTokenEnd();
  const between = ownerEnd <= to && to <= text.length ? cut(text, ownerEnd, to) : NOTHING;
  if (textPosition !== TextPosition.EndOfLine) return false;
  let found: boolean = true;
  for (const item of between) {
    let holds: boolean;
    switch (item) {
      case 32:
      case 9:
      case 61:
      case 58:
      case 44:
      case 59:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** `castParens`: see `castParens`. */
export function attach(file: File, castParens: Lasting<u32[]>, options: Options): Attached {
  const cx = pinned(AttachContext.new(file, castParens, options));
  const program = cx.program();
  const nodes = pinned(cx.surroundingNodesOfAllComments());
  const attached = pinned(
    new Attached(
      /* attachments */ vecOf<Attachment>(filled<Attachment>(nodes.length, Attachment.dangling(program))),
      /* ignoredNodes */ new Vec<Owner>(),
      /* relocatedOwnerStarts */ new Vec<u32>(),
      /* hasIgnoreComments */ false,
    ),
  );
  const ties = pinned(new Vec<usize>());
  const textPositions = TextPositions.NOTHINGCACHED();
  const end = file.hir.comments.length;
  for (let id = 0; id < end; id++) {
    const comment = new CommentsComment(file, id);
    // The common case. See `AttachContext.listElementsAround`.
    if (nodes.room[id].isBeforeListElement && comment.hasNewlineBefore()) {
      const followingNode = nodes.room[id].followingNode;
      if (followingNode !== null) {
        const ignoresOwner = commentIsIgnoreComment(comment, options.flavor);
        attached.hasIgnoreComments ||= ignoresOwner;
        const base = Attachment.leading(followingNode);
        attached.attachments.room[id] = new Attachment(base.owner, base.placement, base.marker, base.isUnignored, ignoresOwner);
        continue;
      }
    }
    const context = pinned(
      new CommentContext(
        comment,
        commentIsIgnoreComment(comment, options.flavor),
        textPositions.of(file, nodes.all(), id),
        nodes.room[id].copy(),
        /* isLastComment */ id + 1 === nodes.length,
      ),
    );
    attached.hasIgnoreComments ||= context.isIgnoreComment;
    let ignoredNode: Owner | null = null;
    // `handleClosureTypeCastComments` is the only rule that doesn't check the enclosing node.
    const hasNoRule =
      context.nodes.isBeforeListElement && (context.textPosition !== TextPosition.EndOfLine || !commentLooksLikeTypeCast(comment));
    let attachment2: Attachment | null;
    if (hasNoRule) {
      attachment2 = null;
    } else {
      const ref = new Ref<Owner | null>(ignoredNode);
      const result = handleComment(cx, context, ref);
      ignoredNode = ref.value;
      attachment2 = result;
    }
    const attachment = attachment2 ?? attachByTextPosition(context.textPosition, context.nodes, program);
    attached.attachments.room[id] = attached.attachments.room[id].withIsUnignored(ignoredNode !== null);
    attached.attachments.room[id] = attached.attachments.room[id].withIgnoresOwner(context.isIgnoreComment && ignoredNode === null);
    const owner = ignoredNode;
    if (owner !== null) attached.ignoredNodes.push(owner);
    if (attachment === null) {
      if (ties.length > 0) {
        const owner = nodes.room[ties.room[ties.length - 1]].followingNode;
        const followingNode = nodes.room[id].followingNode;
        if (!(owner === null || followingNode === null ? owner === null && followingNode === null : equalsOwner(owner, followingNode)))
          breakTies(cx, ties, nodes.all(), attached.attachments.all());
      }
      ties.push(id);
      continue;
    }
    const node = nodes.room[id];
    const { enclosingNode, precedingNode, followingNode } = node;
    // `class A // comment ⏎ {}`: the comment dangles from the body but isn't inside it.
    const isOutsideOfOwner = attachment.placement === Placement.Dangling && !cx.spanOf(attachment.owner).contains(comment.span());
    let holds = isOutsideOfOwner;
    if (!holds) {
      const owner = attachment.owner;
      holds = !(
        (owner === null || enclosingNode === null ? owner === null && enclosingNode === null : equalsOwner(owner, enclosingNode)) ||
        (owner === null || precedingNode === null ? owner === null && precedingNode === null : equalsOwner(owner, precedingNode)) ||
        (owner === null || followingNode === null ? owner === null && followingNode === null : equalsOwner(owner, followingNode)) ||
        (owner === null || program === null ? owner === null && program === null : equalsOwner(owner, program))
      );
    }
    if (holds) attached.relocatedOwnerStarts.push(cx.startOf(attachment.owner));
    // `interface A {⏎ // prettier-ignore ⏎}`: for oxfmt a comment in an empty node ignores nothing.
    const isUnignored =
      ignoredNode !== null || attachment.isUnignored || (flavorIsOxfmt(options.flavor) && attachment.placement === Placement.Dangling);
    attached.attachments.room[id] = new Attachment(
      attachment.owner,
      attachment.placement,
      attachment.marker,
      isUnignored,
      /* ignoresOwner */ context.isIgnoreComment && !isUnignored,
    );
  }
  breakTies(cx, ties, nodes.all(), attached.attachments.all());
  if (flavorIsOxfmt(options.flavor) && attached.hasIgnoreComments) {
    const end = file.hir.comments.length;
    for (let id = 0; id < end; id++) {
      const comment = new CommentsComment(file, id);
      if (
        attached.attachments.room[id].ignoresOwner &&
        attached.attachments.room[id].placement === Placement.Trailing &&
        !trailingIgnoreCommentCountsForOxfmt(cx, comment, attached.attachments.room[id].owner, textPositions.of(file, nodes.all(), id))
      ) {
        attached.attachments.room[id] = attached.attachments.room[id].withIgnoresOwner(false);
        attached.attachments.room[id] = attached.attachments.room[id].withIsUnignored(true);
      }
    }
  }
  for (const ignoredNode of attached.ignoredNodes.all()) attached.relocatedOwnerStarts.push(cx.startOf(ignoredNode));
  // `let a: /* comment */ | B`: the comment belongs to `B`, but the printers reach `B` through the union `| B`, which
  // doesn't contain the comment.
  for (const attachment of attached.attachments.all()) {
    if (!cx.isOnlyMemberOfUnion(attachment.owner)) continue;
    attached.relocatedOwnerStarts.push(cx.startOf(attachment.owner));
  }
  sortSlice_U32(attached.relocatedOwnerStarts.all());
  return attached.moved();
}

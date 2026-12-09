"use on demand";
"use among threads";
import { holdsFor, orderOf, unreachable, wrappingSub } from "../../../../rust/core.ts";
import { ThrownUsize, lastPositionFrom } from "../../../../rust/lists.ts";
import { Records, partitionOfRecords, searchRecords } from "../../../../rust/records.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import {
  type Case,
  type Comment,
  type EnumMember,
  type ExportSpec,
  type Expr,
  type ImportSpec,
  type Member,
  type Modifier,
  type NodeOrName,
  NodeOrNameKind,
  type Param,
  type PatElem,
  type PatId,
  type PatKind,
  type PatProp,
  type Prop,
  STMT_ID_NONE,
  type Stmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  type TupleElem,
  type TypeNode,
  type TypeParam,
  type VarDecl,
  equalsNodeOrName,
  fileInPat,
  nodeOrNameDefault,
  stmtIdIsNone,
} from "../../hir.ts";
import { fileInPopExpr } from "../../hir/expr-flags.ts";
import { type FileInGrowable, type NodeData, NodeDataKind } from "../../node.ts";
import type { Parser } from "./expr.ts";
import type { Checkpoint } from "./index.ts";

/** A finished node that could be the preceding or the following node of a comment. */
class Candidate implements Value {
  constructor(
    public node: NodeOrName,
    public start: u32,
    public end: u32,
  ) {}

  copy(): Candidate {
    return new Candidate(this.node, this.start, this.end);
  }

  become(this: Pinned<Candidate>, other: Candidate): void {
    this.node = other.node;
    this.start = other.start;
    this.end = other.end;
  }

  static default(): Candidate {
    return new Candidate(nodeOrNameDefault(), 0, 0);
  }

  isNone(this: Pinned<Candidate>): boolean {
    return this.node.kind === NodeOrNameKind.None;
  }

  /** An identifier can be reported both as a name and as the node that consists of it. The node wins. */
  isNameOf(this: Pinned<Candidate>, other: Pinned<Candidate>): boolean {
    "use inline";
    return (
      this.node.kind === NodeOrNameKind.Name &&
      other.node.kind === NodeOrNameKind.Node &&
      this.start === other.start &&
      this.end === other.end
    );
  }

  /**
   * Both end before the comment. The better one ends later. If they end at the same offset, one contains the other,
   * and the outer one is better.
   */
  isBetterPrecedingNodeThan(this: Pinned<Candidate>, other: Pinned<Candidate>): boolean {
    "use inline";
    if (this.isNameOf(other)) return false;
    return other.isNone() || this.end > other.end || (this.end === other.end && this.start <= other.start);
  }

  /** Both start after the comment. The better one starts earlier, or is the outer one. */
  isBetterFollowingNodeThan(this: Pinned<Candidate>, other: Pinned<Candidate>): boolean {
    "use inline";
    if (this.isNameOf(other)) return false;
    return other.isNone() || this.start < other.start || (this.start === other.start && this.end >= other.end);
  }

  isInside(this: Pinned<Candidate>, start: u32, end: u32): boolean {
    "use inline";
    return this.start >= start && this.end <= end;
  }
}

/**
 * The comments between two tokens, whose enclosing node isn't finished yet. Nodes start and end at tokens, so all of
 * these comments have the same surrounding nodes.
 */
class PendingComments implements Value {
  constructor(
    public firstId: u32,
    public count: u32,
    /** Where the first one starts. */
    public start: u32,
    readonly preceding: Inline<Pinned<Candidate>>,
    readonly following: Inline<Pinned<Candidate>>,
  ) {}

  moved(): PendingComments {
    return new PendingComments(this.firstId, this.count, this.start, this.preceding.copy(), this.following.copy());
  }

  become(this: Pinned<PendingComments>, other: PendingComments): void {
    this.firstId = other.firstId;
    this.count = other.count;
    this.start = other.start;
    this.preceding.become(other.preceding);
    this.following.become(other.following);
  }

  copy(): PendingComments {
    return new PendingComments(this.firstId, this.count, this.start, this.preceding.copy(), this.following.copy());
  }
}

/**
 * The index of the last element of a growing list that meets a condition. Each call only looks at the elements added
 * since the previous call, so a long run of elements that don't meet the condition isn't rescanned every time.
 */
class LastMatch implements Value {
  constructor(
    public checkedLen: usize,
    public index: usize | null,
  ) {}

  become(this: Pinned<LastMatch>, other: LastMatch): void {
    this.checkedLen = other.checkedLen;
    this.index = other.index;
  }

  static default(): LastMatch {
    return new LastMatch(0, null);
  }

  update<T>(this: Pinned<LastMatch>, list: Lasting<T[]>, meetsCondition: (a: T) => boolean): usize | null {
    this.truncate(list.length);
    const added: Lasting<T[]> = this.checkedLen <= list.length ? subarray(list, this.checkedLen) : [];
    const position = lastPositionFrom(0, added.length, i => meetsCondition(added[i]));
    if (position !== null) this.index = this.checkedLen + position;
    this.checkedLen = list.length;
    return this.index;
  }

  /** Call when the list is truncated to `len` elements. */
  truncate(this: Pinned<LastMatch>, len: usize): void {
    "use inline";
    if (this.checkedLen > len) this.become(LastMatch.default());
  }
}

export class CommentTracker implements Value {
  constructor(
    /** Sorted by id, which is source order. */
    readonly pending: Inline<Pinned<Records<PendingComments>>>,
    /** See `finish_list!`. The last pending comments, in reverse order. Empty at any other time. */
    readonly setAside: Inline<Pinned<Records<PendingComments>>>,
    /** How many of the lexer's comments have been added to `pending` so far. */
    public trackedCount: u32,
    /** The previous value of every pending comment that was changed or removed, so that a rollback can restore it. */
    readonly undoLog: Inline<Pinned<Records<PendingComments>>>,
    /** Start and end of the last identifier that was parsed as a name. */
    public lastName: [u32, u32],
    /**
     * The last node that changed a pending comment, and the length of `undoLog` before it did. See
     * `Parser.unfinishNode`.
     */
    public lastFinished: [NodeOrName, usize],
    /** A hole in an array literal and the `{}` of `<a>{}</a>` are zero-width expressions. */
    readonly lastExprWithWidth: Inline<Pinned<LastMatch>>,
    readonly lastNonEmptyStmt: Inline<Pinned<LastMatch>>,
  ) {}

  static default(): CommentTracker {
    "use inline";
    return new CommentTracker(
      new Records<PendingComments>(),
      /* setAside */ new Records<PendingComments>(),
      /* trackedCount */ 0,
      /* undoLog */ new Records<PendingComments>(),
      /* lastName */ [0, 0],
      /* lastFinished */ [nodeOrNameDefault(), 0],
      /* lastExprWithWidth */ LastMatch.default(),
      /* lastNonEmptyStmt */ LastMatch.default(),
    );
  }

  /**
   * Restores the pending comments to what they were when `undoLog` had `len` entries, except for the comments from
   * `discardedFrom` on.
   */
  takeRoomOf(this: Pinned<CommentTracker>, other: Pinned<CommentTracker>): void {
    this.pending.takeRoomOf(other.pending);
    this.setAside.takeRoomOf(other.setAside);
    this.undoLog.takeRoomOf(other.undoLog);
  }

  undoUntil(this: Pinned<CommentTracker>, len: usize, discardedFrom: u32): void {
    while (this.undoLog.length > len) {
      if (this.undoLog.length === 0) break;
      const previous = this.undoLog.pop();
      if (previous.firstId >= discardedFrom) continue;
      const pending = this.pending;
      const index = searchRecords(pending.all(), x => orderOf(x.firstId, previous.firstId));
      if (!(index instanceof ThrownUsize)) {
        pending.room[index].become(previous);
      } else {
        const index2 = index.error;
        pending.insert(index2, previous.copy());
      }
    }
    this.lastFinished = [{ kind: NodeOrNameKind.None }, 0];
  }

  /**
   * The fast path. Most finished nodes that matter are either after the last pending comments, or before them and no
   * closer to the comments before those. In both cases only one candidate of the last pending comments can change.
   * Returns false for any other node.
   */
  updateOnlyLastPendingComments(this: Pinned<CommentTracker>, finished: Pinned<Candidate>): boolean {
    "use inline";
    if (this.pending.length === 0) return false;
    const last = this.pending.room[this.pending.length - 1];
    const earlier = subarray(this.pending.room, 0, this.pending.length - 1);
    const isAfterLast = finished.start > last.start;
    // The earlier comments already have a following node that starts before `finished`, so `finished` isn't closer
    // to them.
    const isOnlyBeforeLast =
      finished.end <= last.start &&
      (earlier.length === 0 ||
        holdsFor(earlier[earlier.length - 1], comments => !comments.following.isNone() && comments.following.start < finished.start));
    if (!isAfterLast && !isOnlyBeforeLast) return false;
    this.lastFinished = [finished.node, this.undoLog.length];
    const isBetter = isAfterLast ? finished.isBetterFollowingNodeThan(last.following) : finished.isBetterPrecedingNodeThan(last.preceding);
    if (isBetter) {
      this.undoLog.push(last.copy());
      if (isAfterLast) last.following.become(finished);
      else last.preceding.become(finished);
    }
    return true;
  }

  /**
   * The slow path, for a node that `CommentTracker.updateOnlyLastPendingComments` returned false for. The
   * node isn't empty. `comments` is all of the file's comments so far.
   */
  updateAllPendingComments(this: Pinned<CommentTracker>, finished: Pinned<Candidate>, comments: Lasting<Comment[]>): void {
    "use noinline";
    const { node, start, end } = finished;
    this.lastFinished = [node, this.undoLog.length];
    const { pending, undoLog } = this;
    // `pending` is in source order: comments before the node, inside it, and after it.
    let afterNode: usize;
    done: {
      if (pending.length > 0) {
        const last = pending.room[pending.length - 1];
        if (last.start >= end) {
          afterNode = partitionOfRecords(pending.room, 0, pending.length, comment => comment.start < end);
          break done;
        }
      }
      afterNode = pending.length;
    }
    // The preceding node of a later comment ends at least as late as that of an earlier one. So if the node isn't
    // better for one comment, it isn't better for the comments after it either. Without this, a long list in which
    // every element has a comment would take quadratic time, because its elements are finished after the whole
    // list.
    const all: Lasting<PendingComments[]> = afterNode <= pending.length ? subarray(pending.room, afterNode, pending.length) : [];
    for (const item of all) {
      if (!finished.isBetterPrecedingNodeThan(item.preceding)) break;
      undoLog.push(item.copy());
      item.preceding.become(finished);
    }
    let index: usize = afterNode;
    while (index > 0 && pending.room[index - 1].start >= start) index--;
    // A candidate outside the enclosing node isn't one of its children.
    if (index < afterNode) {
      let following: Pinned<Candidate> = Candidate.default();
      const drain = pending.drain(index, afterNode).all();
      for (let i = drain.length - 1; i >= 0; i--) {
        const comment = pinned(drain[i].copy());
        undoLog.push(comment.copy());
        if (!comment.following.isNone()) following = comment.following.copy();
        const from = comment.firstId;
        const to = (comment.firstId + comment.count) >>> 0;
        const comments2: Lasting<Comment[]> = from <= to && to <= comments.length ? subarray(comments, from, to) : [];
        for (let i2 = 0; i2 < comments2.length; i2++) {
          comments2[i2] = comments2[i2].withEnclosingNode(node);
          const candidate = pinned(comment.preceding.copy());
          const isInside = candidate.isInside(start, end);
          comments2[i2] = comments2[i2].withPrecedingNode(isInside ? candidate.node : { kind: NodeOrNameKind.None });
          const followingCandidate = pinned(following.copy());
          const followingCandidateIsInside = followingCandidate.isInside(start, end);
          comments2[i2] = comments2[i2].withFollowingNode(
            followingCandidateIsInside ? followingCandidate.node : { kind: NodeOrNameKind.None },
          );
        }
      }
    }
    if (index >= 1) {
      const last = index - 1;
      const pendingComments = last < pending.length ? pending.room[last] : null;
      if (pendingComments !== null && finished.isBetterFollowingNodeThan(pendingComments.following)) {
        undoLog.push(pendingComments.copy());
        pendingComments.following.become(finished);
      }
    }
  }

  /** Drops the comments from `firstId` on. They're added again when the next node is finished. */
  discardCommentsFrom(this: Pinned<CommentTracker>, firstId: u32): void {
    "use inline";
    const keepLen = partitionOfRecords(this.pending.room, 0, this.pending.length, comments => comments.firstId < firstId);
    this.pending.truncate(keepLen);
    this.trackedCount = firstId;
  }
}

/** The part of a `Checkpoint` that belongs to the `CommentTracker`. */
export class CommentCheckpoint implements Value {
  constructor(
    readonly trackedCount: u32,
    readonly undoLogLen: u32,
    readonly lastName: [u32, u32],
  ) {}

  static default(): CommentCheckpoint {
    return new CommentCheckpoint(0, 0, [0, 0]);
  }
}

export function enumMemberAsNode(self: EnumMember, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.EnumMember, value: index }, self.pos, self.loc.end];
}

export function exportSpecAsNode(self: ExportSpec, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.ExportSpec, value: index }, self.start, self.end];
}

export function memberAsNode(self: Member, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.Member, value: index }, self.start, self.loc.end];
}

export function modifierAsNode(self: Modifier, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  return null;
}

export function paramAsNode(self: Param, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.Param, value: index }, self.pos, self.loc.end];
}

export function propAsNode(self: Prop, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.Prop, value: index }, self.start, self.end];
}

export function importSpecAsNode(self: ImportSpec, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.ImportSpec, value: index }, self.start, self.end];
}

export function patElemAsNode(self: PatElem, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.PatElem, value: index }, self.start, self.end];
}

export function patPropAsNode(self: PatProp, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.PatProp, value: index }, self.pos, self.end];
}

export function caseAsNode(self: Case, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.Case, value: index }, self.pos, self.end];
}

export function tupleElemAsNode(self: TupleElem, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.TupleElem, value: index }, self.start, self.end];
}

export function typeParamAsNode(self: TypeParam, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  return [{ kind: NodeDataKind.TypeParam, value: index }, self.start, self.end];
}

export function varDeclAsNode(self: VarDecl, index: u32, file: FileInGrowable): [NodeData, u32, u32] | null {
  "use inline";
  const at = self.pat;
  if (at >= file.pats.length) return null;
  const start = file.pats.room[at].pos;
  return [{ kind: NodeDataKind.VarDecl, value: index }, start, self.loc.end];
}

/**
 * Must be called for every node, before the node is pushed to its list. This is on the hot path. It's one
 * comparison unless the node can affect a pending comment.
 */
export function finishNode<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  node: NodeData,
  start: u32,
  end: u32,
): void {
  "use inline";
  if (self.comments2 && start <= self.lx.maxRelevantNodeStart) {
    updatePendingComments(self, { kind: NodeOrNameKind.Node, value: node }, start, end);
  }
}

export function finishStatement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  id: StmtId,
  kind: StmtKind,
  start: u32,
  end: u32,
): void {
  "use inline";
  if (self.comments2 && start <= self.lx.maxRelevantNodeStart) updatePendingCommentsForStatement(self, id, kind, start, end);
}

/** Call after consuming an identifier that is a name. Names are fields of nodes in the HIR, but nodes in ESTree. */
export function finishName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, start: u32, end: u32): void {
  "use inline";
  if (!self.comments2) return;
  if (start <= self.lx.maxRelevantNodeStart) updatePendingComments(self, { kind: NodeOrNameKind.Name, value: start }, start, end);
  self.comments.lastName = [start, end];
}

/** True if the last call to `Parser.finishName` was for a name that ends at `end`. */
export function hasFinishedNameThatEndsAt<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  end: u32,
): boolean {
  return self.comments2 && self.comments.lastName[1] === end;
}

/**
 * Undoes `Parser.finishNode` for the most recently finished node.
 *
 * Call it when the parser removes that node because it turns out to be something else. For example, the `a` of
 * `a: b` is parsed as an expression before the `:` shows that it's a label. The removed node's id will be reused,
 * so no comment may keep it. Also call it for a node that stays but isn't a node in ESTree, or has a different
 * range there.
 */
export function unfinishNode<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, node: NodeData): void {
  "use inline";
  if (self.comments2 && equalsNodeOrName(self.comments.lastFinished[0], { kind: NodeOrNameKind.Node, value: node })) {
    undoLastFinishedNode(self);
  }
}

/** Removes the last expression, which nothing refers to. */
export function popExpr<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Expr | null {
  "use inline";
  const last = Math.max(self.f.exprs.length - 1, 0);
  if (self.comments2) {
    unfinishNode(self, { kind: NodeDataKind.Expr, value: last >>> 0 });
    self.comments.lastExprWithWidth.truncate(last);
  }
  if (self.f.farNames.length > 0 && self.f.farNames.room[self.f.farNames.length - 1][0] === last)
    self.f.farNames.length > 0 ? self.f.farNames.pop() : null;
  return fileInPopExpr(self.f);
}

/** Removes the last type, which nothing refers to. */
export function popType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNode | null {
  "use inline";
  const last = Math.max(self.f.types.length - 1, 0) >>> 0;
  unfinishNode(self, { kind: NodeDataKind.Type, value: last });
  return self.f.types.length > 0 ? self.f.types.pop() : null;
}

/** The same for a word that was parsed as a name and turns out to be a keyword: `import type a = b`. */
export function unfinishName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, start: u32): void {
  "use inline";
  if (!self.comments2) return;
  if (equalsNodeOrName(self.comments.lastFinished[0], { kind: NodeOrNameKind.Name, value: start })) undoLastFinishedNode(self);
  if (self.comments.lastName[0] === start) self.comments.lastName = [0, 0];
}

function undoLastFinishedNode<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  self.comments.undoUntil(self.comments.lastFinished[1], 0xffffffff);
  self.lx.maxRelevantNodeStart = 0xffffffff;
}

export function addPat<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: PatKind,
  start: u32,
  end: u32,
): PatId {
  "use inline";
  finishNode(self, { kind: NodeDataKind.Pat, value: self.f.pats.length }, start, end);
  return fileInPat(self.f, kind, start, end);
}

function updatePendingCommentsForStatement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  id: StmtId,
  kind: StmtKind,
  start: u32,
  end: u32,
): void {
  "use cold";
  // Prettier never attaches a comment to a stray `;` in a statement list.
  if (!self.options.attachComments || kind.kind === StmtKindTag.Empty) return;
  // It does attach to a `;` that is the body of another statement, as in `while (a) /* comment */;`.
  let bodies: [StmtId, StmtId];
  switch (kind.kind) {
    case StmtKindTag.If:
      bodies = [kind.yes, kind.no];
      break;
    case StmtKindTag.For:
      bodies = [kind.body, STMT_ID_NONE];
      break;
    case StmtKindTag.ForIn:
      bodies = [kind.body, STMT_ID_NONE];
      break;
    case StmtKindTag.ForOf:
      bodies = [kind.body, STMT_ID_NONE];
      break;
    case StmtKindTag.While:
      bodies = [kind.body, STMT_ID_NONE];
      break;
    case StmtKindTag.DoWhile:
      bodies = [kind.body, STMT_ID_NONE];
      break;
    case StmtKindTag.Labeled:
      bodies = [kind.body, STMT_ID_NONE];
      break;
    case StmtKindTag.With:
      bodies = [kind.body, STMT_ID_NONE];
      break;
    default:
      bodies = [STMT_ID_NONE, STMT_ID_NONE];
  }
  for (const body of [bodies[0], bodies[1]] as const) {
    const stmt = body < self.f.stmts.length ? self.f.stmts.room[body] : null;
    if (stmt !== null && stmt.kind.kind === StmtKindTag.Empty) {
      updatePendingComments(self, { kind: NodeOrNameKind.Node, value: { kind: NodeDataKind.Stmt, value: body } }, stmt.start, stmt.loc.end);
    }
  }
  const end2 = endWithoutSemicolon(self, kind, end);
  updatePendingComments(self, { kind: NodeOrNameKind.Node, value: { kind: NodeDataKind.Stmt, value: id } }, start, end2);
}

/**
 * Prettier treats the `;` that terminates a JavaScript statement as outside the statement, so a comment right
 * before the `;` comes after the statement. Such a comment has recorded where the statement's last real token
 * ends.
 */
function endWithoutSemicolon<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: StmtKind,
  end: u32,
): u32 {
  const at = wrappingSub(end, 1);
  if (!(at < self.lx.src.length && self.lx.src[at] === ch(";"))) return end;
  // Statements like `if (a) b;` end where their last child statement ends.
  outer: for (;;) {
    let lastChild: StmtId;
    switch (kind.kind) {
      case StmtKindTag.Debugger:
      case StmtKindTag.Expr:
      case StmtKindTag.Var:
      case StmtKindTag.Return:
      case StmtKindTag.DoWhile:
      case StmtKindTag.Throw:
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
      case StmtKindTag.Import:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportDefault:
        break outer;
      case StmtKindTag.If: {
        const yes = kind.yes;
        if (stmtIdIsNone(kind.no)) {
          lastChild = yes;
          break;
        }
        lastChild = kind.no;
        break;
      }
      case StmtKindTag.For:
        lastChild = kind.body;
        break;
      case StmtKindTag.ForIn:
        lastChild = kind.body;
        break;
      case StmtKindTag.ForOf:
        lastChild = kind.body;
        break;
      case StmtKindTag.While:
        lastChild = kind.body;
        break;
      case StmtKindTag.Labeled:
        lastChild = kind.body;
        break;
      case StmtKindTag.With:
        lastChild = kind.body;
        break;
      default:
        return end;
    }
    if (lastChild < self.f.stmts.length) {
      const statement = self.f.stmts.room[lastChild];
      kind = statement.kind;
    } else {
      return end;
    }
  }
  const all = self.lx.comments.all();
  let lastComment: Comment | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item.pos < end) {
      lastComment = item;
      break;
    }
  }
  if (lastComment !== null) {
    if (
      (lastComment.nextTokenStart + 1) >>> 0 === end &&
      lastComment.nextTokenStart < self.lx.src.length &&
      self.lx.src[lastComment.nextTokenStart] === ch(";")
    )
      return lastComment.prevTokenEnd;
  }
  return end;
}

/**
 * Call before moving a finished node's end. The comments after it aren't processed until the next node is
 * finished, and by then they'd be inside this one.
 */
export function beforeNodeGrows<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (self.comments2 && self.options.attachComments) addNewPendingComments(self, pinned(Candidate.default()));
}

/** Adds the comments that the lexer has scanned since the last call. `finished` is the node being finished. */
function addNewPendingComments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  finished: Pinned<Candidate>,
): void {
  "use inline";
  if (self.comments.trackedCount !== self.lx.comments.length) addPendingCommentsSince(self, self.comments.trackedCount, finished);
}

function addPendingCommentsSince<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  firstNew: usize,
  finished: Pinned<Candidate>,
): void {
  "use noinline";
  // The usual case, `a; // comment`: the node being finished ends at the token before the comments. No node ends
  // later, and this one contains every node that ended there earlier, so it's the preceding node. The caller sets
  // it.
  // This doesn't apply to an expression or a type: `Parser.unfinishNode` would leave the comments without the
  // previous best node. The only other node that gets unfinished is the inner statement of `namespace a.b {}`,
  // and the outer one ends at the same offset.
  if (firstNew < self.lx.comments.length) {
    const first = self.lx.comments.room[firstNew];
    if (first.prevTokenEnd === finished.end && finished.start < finished.end) {
      const node = finished.node;
      const x = node.kind === NodeOrNameKind.Node && !(node.value.kind === NodeDataKind.Expr || node.value.kind === NodeDataKind.Type);
      if (x && self.lx.comments.length > 0 && self.lx.comments.room[self.lx.comments.length - 1].nextTokenStart === first.nextTokenStart) {
        self.comments.pending.push(
          new PendingComments(
            /* firstId */ firstNew >>> 0,
            /* count */ self.lx.comments.length - firstNew,
            /* start */ first.pos,
            /* preceding */ Candidate.default(),
            /* following */ Candidate.default(),
          ),
        );
        self.comments.trackedCount = self.lx.comments.length;
        return;
      }
    }
  }
  addPendingCommentsAfterAnyNode(self, firstNew);
}

/**
 * No node was finished since the lexer scanned the comments, so the best preceding node so far is the most
 * recently finished node, which is the last element of one of the node lists.
 */
function addPendingCommentsAfterAnyNode<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  firstNew: usize,
): void {
  "use noinline";
  const file = self.f;
  const lastExpr = self.comments.lastExprWithWidth.update(file.exprs.all(), e => e.pos < e.end);
  const lastStmt = self.comments.lastNonEmptyStmt.update(file.stmts.all(), statement => {
    return statement.kind.kind !== StmtKindTag.Empty;
  });
  const [nameStart, nameEnd] = self.comments.lastName;
  let newComments: Lasting<Comment[]> =
    firstNew <= self.lx.comments.length ? subarray(self.lx.comments.room, firstNew, self.lx.comments.length) : [];
  let firstId: u32 = firstNew >>> 0;
  while (newComments.length > 0) {
    const first = newComments[0];
    let count = 0;
    for (const newComment of newComments) {
      if (newComment.nextTokenStart !== first.nextTokenStart) break;
      count++;
    }
    const x2 = count >>> 0;
    const { pos: x3, pos: commentStart } = first;
    const best = pinned(Candidate.default());
    // The name comes first so that a node with the same range replaces it.
    const node: NodeOrName = { kind: NodeOrNameKind.Name, value: nameStart };
    const candidate = pinned(new Candidate(node, nameStart, nameEnd));
    if (nameStart < nameEnd && nameEnd <= commentStart && candidate.isBetterPrecedingNodeThan(best)) best.become(candidate);
    if (lastExpr !== null) {
      const f = (index: usize): [usize, Expr] | null => {
        if (index >= file.exprs.length) return null;
        return [index, file.exprs.room[index]];
      };
      const expr = f(lastExpr);
      if (expr !== null) {
        const [index, e] = expr;
        const node: NodeData = { kind: NodeDataKind.Expr, value: index >>> 0 };
        const node2: NodeOrName = { kind: NodeOrNameKind.Node, value: node };
        const { pos: start, end } = e;
        const candidate = pinned(new Candidate(node2, start, end));
        if (start < end && end <= commentStart && candidate.isBetterPrecedingNodeThan(best)) best.become(candidate);
      }
    }
    if (lastStmt !== null) {
      const f = (index: usize): [usize, Stmt] | null => {
        if (index >= file.stmts.length) return null;
        return [index, file.stmts.room[index]];
      };
      const stmt = f(lastStmt);
      if (stmt !== null) {
        const [index, statement] = stmt;
        const node: NodeData = { kind: NodeDataKind.Stmt, value: index >>> 0 };
        const node2: NodeOrName = { kind: NodeOrNameKind.Node, value: node };
        const start = statement.start;
        const end = statement.loc.end;
        const candidate = pinned(new Candidate(node2, start, end));
        if (start < end && end <= commentStart && candidate.isBetterPrecedingNodeThan(best)) best.become(candidate);
      }
    }
    if (file.types.length > 0) {
      const ty = file.types.room[file.types.length - 1];
      const node: NodeData = { kind: NodeDataKind.Type, value: lastIndex(file.types.all()) };
      const node2: NodeOrName = { kind: NodeOrNameKind.Node, value: node };
      const { pos: start, end } = ty;
      const candidate = pinned(new Candidate(node2, start, end));
      if (start < end && end <= commentStart && candidate.isBetterPrecedingNodeThan(best)) best.become(candidate);
    }
    if (file.pats.length > 0) {
      const pat = file.pats.room[file.pats.length - 1];
      const node: NodeData = { kind: NodeDataKind.Pat, value: lastIndex(file.pats.all()) };
      const node2: NodeOrName = { kind: NodeOrNameKind.Node, value: node };
      const { pos: start, end } = pat;
      const candidate = pinned(new Candidate(node2, start, end));
      if (start < end && end <= commentStart && candidate.isBetterPrecedingNodeThan(best)) best.become(candidate);
    }
    if (best.node.kind === NodeOrNameKind.Name) {
      // A list element can end with a name: the `B` of `<B>(/* comment */ c) => d` is a type parameter.
      const lastListElements: Lasting<([NodeData, u32, u32] | null)[]> = [
        file.varDecls.length > 0 ? varDeclAsNode(file.varDecls.room[file.varDecls.length - 1], lastIndex(file.varDecls.all()), file) : null,
        file.params.length > 0 ? paramAsNode(file.params.room[file.params.length - 1], lastIndex(file.params.all()), file) : null,
        file.typeParams.length > 0
          ? typeParamAsNode(file.typeParams.room[file.typeParams.length - 1], lastIndex(file.typeParams.all()), file)
          : null,
        file.props.length > 0 ? propAsNode(file.props.room[file.props.length - 1], lastIndex(file.props.all()), file) : null,
        file.members.length > 0 ? memberAsNode(file.members.room[file.members.length - 1], lastIndex(file.members.all()), file) : null,
        file.cases.length > 0 ? caseAsNode(file.cases.room[file.cases.length - 1], lastIndex(file.cases.all()), file) : null,
        file.patProps.length > 0 ? patPropAsNode(file.patProps.room[file.patProps.length - 1], lastIndex(file.patProps.all()), file) : null,
        file.patElems.length > 0 ? patElemAsNode(file.patElems.room[file.patElems.length - 1], lastIndex(file.patElems.all()), file) : null,
        file.enumMembers.length > 0
          ? enumMemberAsNode(file.enumMembers.room[file.enumMembers.length - 1], lastIndex(file.enumMembers.all()), file)
          : null,
        file.importSpecs.length > 0
          ? importSpecAsNode(file.importSpecs.room[file.importSpecs.length - 1], lastIndex(file.importSpecs.all()), file)
          : null,
        file.exportSpecs.length > 0
          ? exportSpecAsNode(file.exportSpecs.room[file.exportSpecs.length - 1], lastIndex(file.exportSpecs.all()), file)
          : null,
        file.tupleElems.length > 0
          ? tupleElemAsNode(file.tupleElems.room[file.tupleElems.length - 1], lastIndex(file.tupleElems.all()), file)
          : null,
      ];
      for (const lastListElement of lastListElements) {
        if (lastListElement === null) continue;
        const [node, start, end] = lastListElement;
        const node2: NodeOrName = { kind: NodeOrNameKind.Node, value: node };
        const candidate = pinned(new Candidate(node2, start, end));
        if (start < end && end <= commentStart && candidate.isBetterPrecedingNodeThan(best)) best.become(candidate);
      }
    }
    self.comments.pending.push(
      new PendingComments(
        /* firstId */ firstId,
        /* count */ x2,
        /* start */ x3,
        /* preceding */ best.copy(),
        /* following */ Candidate.default(),
      ),
    );
    newComments = count <= newComments.length ? subarray(newComments, count) : [];
    firstId = (firstId + (count >>> 0)) >>> 0;
  }
  self.comments.trackedCount = self.lx.comments.length;
}

function lastIndex<T>(list: Lasting<T[]>): u32 {
  return Math.max(list.length - 1, 0) >>> 0;
}

/**
 * Called when a node from `start` to `end` is finished. The call is cold for `bun lint` and `bun check`, which
 * never make it. The work is in a separate function so that it isn't optimized as cold code.
 */
function updatePendingComments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  node: NodeOrName,
  start: u32,
  end: u32,
): void {
  "use cold";
  if (self.options.attachComments) updatePendingCommentsForNode(self, node, start, end);
}

function updatePendingCommentsForNode<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  node: NodeOrName,
  start: u32,
  end: u32,
): void {
  "use noinline";
  const finished = pinned(new Candidate(node, start, end));
  addNewPendingComments(self, finished);
  if (start < end && self.comments.updateOnlyLastPendingComments(finished)) {
    updateMaxRelevantNodeStart(self);
    return;
  }
  if (start < end) self.comments.updateAllPendingComments(finished, self.lx.comments.all());
  updateMaxRelevantNodeStart(self);
}

/**
 * See `finish_list!`. Not inlined, because lists are finished in recursive functions and inlining would add this
 * function's stack usage to every nesting level.
 */
export function finishListElements<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
  len: u32,
  asNode: (a: FileInGrowable, b: u32) => [NodeData, u32, u32] | null,
): void {
  "use noinline";
  const end = (start + len) >>> 0;
  for (let index = end - 1; index >= start; index--) {
    const node = asNode(self.f, index);
    if (node !== null) {
      const [node2, nodeStart, nodeEnd] = node;
      finishNode(self, node2, nodeStart, nodeEnd);
      // A hole in an array has zero width and doesn't count as a comment's neighbor:
      // `[a, , /* comment */ b]`.
      if (nodeStart < nodeEnd) setAsidePendingCommentsAfter(self, nodeStart);
    }
  }
  putBackPendingComments(self);
}

function setAsidePendingCommentsAfter<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
): void {
  const { pending, setAside } = self.comments;
  for (;;) {
    const comments = pending.length > 0 && pending.room[pending.length - 1].start >= start ? (() => pinned(pending.pop()))() : null;
    if (comments === null) break;
    setAside.push(comments.copy());
  }
  updateMaxRelevantNodeStart(self);
}

function putBackPendingComments<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const pending = self.comments.pending;
  const all = self.comments.setAside.drainFrom(0);
  for (let i = all.length - 1; i >= 0; i--) pending.push(all[i].copy());
  updateMaxRelevantNodeStart(self);
}

/**
 * A node that starts after the following node of the last pending comment isn't inside, before or directly after
 * any pending comment, so `Parser.finishNode` can skip it.
 */
function updateMaxRelevantNodeStart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  let maxRelevantNodeStart: u32;
  if (self.comments.pending.length === 0) {
    maxRelevantNodeStart = 0;
  } else {
    done2: {
      if (self.comments.pending.length > 0) {
        const comment = self.comments.pending.room[self.comments.pending.length - 1];
        if (comment.following.isNone()) {
          maxRelevantNodeStart = 0xffffffff;
          break done2;
        }
      }
      if (self.comments.pending.length === 0) unreachable();
      const comment = self.comments.pending.room[self.comments.pending.length - 1];
      maxRelevantNodeStart = comment.following.start;
    }
  }
  self.lx.maxRelevantNodeStart = maxRelevantNodeStart;
}

/** Call at the end of the file. The comments that are still pending aren't inside any node. */
export function resolveTopLevelComments<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  if (!self.comments2 || !self.options.attachComments) return;
  addNewPendingComments(self, pinned(Candidate.default()));
  let following: NodeOrName = { kind: NodeOrNameKind.None };
  const all = self.comments.pending.drainFrom(0);
  for (let i = all.length - 1; i >= 0; i--) {
    const comment = pinned(all[i].copy());
    if (!comment.following.isNone()) following = comment.following.node;
    const from = comment.firstId;
    const to = (comment.firstId + comment.count) >>> 0;
    const comments: Lasting<Comment[]> = from <= to && to <= self.lx.comments.length ? subarray(self.lx.comments.room, from, to) : [];
    for (let i2 = 0; i2 < comments.length; i2++) {
      comments[i2] = comments[i2].withEnclosingNode({ kind: NodeOrNameKind.None });
      comments[i2] = comments[i2].withPrecedingNode(comment.preceding.node);
      comments[i2] = comments[i2].withFollowingNode(following);
    }
  }
  self.comments.undoLog.length = 0;
  self.comments.lastFinished = [{ kind: NodeOrNameKind.None }, 0];
}

export function commentCheckpoint<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): CommentCheckpoint {
  "use inline";
  if (!self.comments2) return CommentCheckpoint.default();
  return new CommentCheckpoint(self.comments.trackedCount, self.comments.undoLog.length, self.comments.lastName);
}

export function rollbackComments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  to: Pinned<Checkpoint>,
): void {
  if (!self.comments2 || !self.options.attachComments) return;
  // Comments that were first seen after the checkpoint will be seen again. There can be thousands, so drop them
  // without restoring them first.
  self.comments.discardCommentsFrom(to.comments.trackedCount);
  self.comments.undoUntil(to.comments.undoLogLen, to.comments.trackedCount);
  self.comments.lastExprWithWidth.truncate(self.f.exprs.length);
  self.comments.lastNonEmptyStmt.truncate(self.f.stmts.length);
  self.comments.lastName = to.comments.lastName;
  self.lx.maxRelevantNodeStart = 0xffffffff;
}

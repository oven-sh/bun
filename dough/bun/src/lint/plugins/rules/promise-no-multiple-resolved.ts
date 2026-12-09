"use on demand";
"use among threads";
import { USIZE_MAX, orderOf } from "../../../../rust/core.ts";
import { checkedAddUsize } from "../../../../rust/integers.ts";
import { aim, aimed } from "../../../../rust/pointers.ts";
import { Records, roomyRecords } from "../../../../rust/records.ts";
import { Vec, filled, madeTimes, pinned, reversePart, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { bitOf, subarray, swap } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfU32, OfUsizeAndUsize } from "../../../common/manuals.ts";
import { FnBodyKind, type Func, Param } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import { StepKind } from "../../code-path/analyzer.ts";
import { type CodePath, EventKind, type Segment, stepsOfCodePath_StmtStmtTags2StmtStmtTag } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import { isPromiseConstructor } from "../oxlint/promise.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type SemanticSymbol, referenceList } from "../../semantic/index.ts";
import { lineOf, mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import "../../../model/rustc-hash.ts";
import { HashMap, Values } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * This rule warns of paths that resolve multiple times in executor functions of Promise constructors.
 *
 * oxlint walks the basic blocks of its control flow graph. Here a block is a segment of the function's code path,
 * except that two kinds of segments are merged. See `Blocks.new`.
 */
export class NoMultipleResolved implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "no-multiple-resolved", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoMultipleResolved {
    return new NoMultipleResolved();
  }

  start(file: File): true | null {
    return mentionsBit(file, PROMISE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMultipleResolved>>): void {
    const newExpr = e.asNew();
    if (newExpr === null) return;
    const executor = getPromiseConstructorInlineExecutor(newExpr);
    if (executor === null) return;
    const index = 0 as usize;
    const params = executor.params().get(index, Param);
    const resolveSymbol = params !== null && !params.isRest() ? params.pat().symbol() : null;
    const index2 = 1 as usize;
    const executorParams = executor.params().get(index2, Param);
    const resolveFinder = new ResolveFinder(
      resolveSymbol,
      executorParams !== null && !executorParams.isRest() ? executorParams.pat().symbol() : null,
    );
    // The executor and each function inside it are checked separately. A function can only have a problem if it
    // refers to the two resolvers at least twice.
    const referencesIn = pinned(IdMap.default<Func, u32>(() => HashMap.default2<u32, u32, typeof OfU32>(OfU32)));
    const diagnostics = pinned(new Vec<[Message, Expr, Expr]>());
    const all: Lasting<(SemanticSymbol | null)[]> = [resolveFinder.resolveSymbol, resolveFinder.rejectSymbol];
    for (const part of all) {
      if (part === null) continue;
      const ofVariable = referenceList(part.file).ofVariable(part.index);
      const list = referenceList(part.file).all.all();
      for (const item of ofVariable) {
        const reference = new Reference(part.file, list[item]);
        const node = reference.scope().variableScope().node();
        if (node.kind !== NodeKind.Func) continue;
        const func = node.value;
        const to = referencesIn.ids.getOrInsertWithVec(func.id, () => 0);
        aim<u32>(to, (aimed<u32>(to) + 1) >>> 0);
        if (aimed<u32>(to) === 2 && func.kind() !== FnKind.StaticBlock) promiseNoMultipleResolvedCheck(func, resolveFinder, diagnostics);
      }
    }
    const messages = diagnostics.all();
    for (const [message, resolved, prevResolved] of messages) {
      cx.report(resolved, message)
        .data("line", String(lineOf(cx.base.file, prevResolved.span().end)))
        .drop();
    }
  }
}

const ALREADY_RESOLVED: Message = Message.new(
  "",
  "Promise should not be resolved multiple times. Promise is already resolved on line {{line}}.",
);

const POTENTIALLY_ALREADY_RESOLVED: Message = Message.new(
  "",
  "Promise should not be resolved multiple times. Promise is potentially resolved on line {{line}}.",
);

/** Returns the function in `new Promise(function (resolve, reject) {})`. */
function getPromiseConstructorInlineExecutor(newExpr: Call): Func | null {
  const executor = newExpr.args().first(Expr);
  if (!(executor !== null && newExpr.args().getLen(Expr) === 1 && isPromiseConstructor(newExpr))) return null;
  const fn = executor.asFn();
  return fn !== null && !executor.isParenthesized() ? fn : null;
}

const enum ResolvedKind {
  Certain,
  Potential,
  None,
}

class BlockResolvedInfo implements Value {
  constructor(
    public resolved: Expr | null,
    public kind: ResolvedKind,
    public throwableAfterResolved: boolean,
  ) {}

  moved(): BlockResolvedInfo {
    return new BlockResolvedInfo(this.resolved, this.kind, this.throwableAfterResolved);
  }

  become(this: Pinned<BlockResolvedInfo>, other: BlockResolvedInfo): void {
    this.resolved = other.resolved;
    this.kind = other.kind;
    this.throwableAfterResolved = other.throwableAfterResolved;
  }
}

/** The resolver calls and throwable expressions found in the expression statements that start in a segment. */
class Found implements Value {
  constructor(
    readonly resolved: Inline<Pinned<Vec<Expr>>>,
    public lastThrowableExprSpan: Span | null,
  ) {}

  moved(): Found {
    return new Found(this.resolved.moved(), this.lastThrowableExprSpan);
  }

  become(this: Pinned<Found>, other: Found): void {
    this.resolved.become(other.resolved);
    this.lastThrowableExprSpan = other.lastThrowableExprSpan;
  }

  static default(): Found {
    return new Found(new Vec<Expr>(64), null);
  }
}

class ResolveFinder implements Value {
  constructor(
    readonly resolveSymbol: SemanticSymbol | null,
    readonly rejectSymbol: SemanticSymbol | null,
  ) {}

  /**
   * Finds the calls to `resolve` and `reject` in `expression`. Doesn't look inside functions, or inside a call's
   * callee and arguments. `isInTryBlock`: the expression is in the block of a `try` that has a `catch`, so
   * expressions that can throw are recorded.
   */
  visitExpression(expression: Expr, isInTryBlock: boolean, found: Pinned<Found>): void {
    const steps = pinned(
      vecOf<VisitExpressionVisit>([{ kind: VisitExpressionVisitKind.Enter, value: { kind: NodeKind.Expr, value: expression } }]),
    );
    while (steps.length > 0) {
      const step = steps.pop();
      let node: Node;
      switch (step.kind) {
        case VisitExpressionVisitKind.Leave:
          found.lastThrowableExprSpan = step.value;
          continue;
        case VisitExpressionVisitKind.Enter:
          if (step.value.kind === NodeKind.Func || step.value.kind === NodeKind.Type) continue;
          node = step.value;
          break;
      }
      const node2 = node as Node;
      if (node2.kind === NodeKind.Expr) {
        const e = node2.value;
        const kind = e.kind();
        matched: {
          switch (kind.kind) {
            case ExprKindTag.Call: {
              const callExpr = kind.value;
              const callee = callExpr.callee();
              const calleeSymbol = callee.symbol();
              const symbol = calleeSymbol !== null && !callee.isParenthesized() ? calleeSymbol : null;
              if (
                symbol !== null &&
                ((symbol === null || this.resolveSymbol === null
                  ? symbol === null && this.resolveSymbol === null
                  : symbol.eq(this.resolveSymbol)) ||
                  (symbol === null || this.rejectSymbol === null
                    ? symbol === null && this.rejectSymbol === null
                    : symbol.eq(this.rejectSymbol)))
              ) {
                found.resolved.push(e);
              } else if (isInTryBlock) {
                found.lastThrowableExprSpan = e.span();
              }
              continue;
            }
            case ExprKindTag.Dot:
              if (e.isPrivateMember() || e.isJsxTagName()) break matched;
              if (isInTryBlock) break;
              break matched;
            case ExprKindTag.New:
            case ExprKindTag.ImportCall:
            case ExprKindTag.Yield:
            case ExprKindTag.Index:
              if (isInTryBlock) break;
              break matched;
            default:
              break matched;
          }
          steps.push({ kind: VisitExpressionVisitKind.Leave, value: e.span() });
        }
      }
      const first = steps.length;
      nodeForEachChild(node, child => {
        steps.push({ kind: VisitExpressionVisitKind.Enter, value: child });
      });
      if (first <= steps.length) {
        const children = subarray(steps.room, first, steps.length);
        reversePart(children, 0, children.length);
      }
    }
  }
}

const enum VisitExpressionVisitKind {
  Enter,
  Leave,
}
type VisitExpressionVisit =
  | { readonly kind: VisitExpressionVisitKind.Enter; readonly value: Node }
  | { readonly kind: VisitExpressionVisitKind.Leave; readonly value: Span };

/** The block of a `try` statement that's currently being walked. */
class TryBlock implements Value {
  constructor(
    public block: Stmt,
    public handler: Stmt | null,
    /** The segments inside it, except those in the block of a nested `try` statement. */
    readonly segments: Inline<Pinned<Vec<Segment>>>,
  ) {}

  moved(): TryBlock {
    return new TryBlock(this.block, this.handler, this.segments.moved());
  }

  become(this: Pinned<TryBlock>, other: TryBlock): void {
    this.block = other.block;
    this.handler = other.handler;
    this.segments.become(other.segments);
  }
}

/** The data collected by walking a function's code path. */
class Walk implements Value {
  constructor(
    public codePath: CodePath | null,
    /** A segment, and another one that's active at the same time, which happens in a `finally` block. */
    readonly concurrentSegments: Inline<Pinned<Vec<[Segment, Segment]>>>,
    /** The first segment of each `catch`, and the segments in the block of its `try` statement. */
    readonly catchStarts: Inline<Pinned<Vec<[Segment, Pinned<Vec<Segment>>]>>>,
    /** The segments that start in the block of a `try` statement that has a `catch`. */
    readonly inTryBlock: Inline<Pinned<IdSet<Segment>>>,
    /** Keyed by segment id. */
    readonly found: Inline<Pinned<HashMap<u32, Pinned<Found>, typeof OfU32, Records<Found>>>>,
  ) {}

  moved(): Walk {
    return new Walk(this.codePath, this.concurrentSegments.moved(), this.catchStarts.moved(), this.inTryBlock.moved(), this.found.moved());
  }

  static default(): Walk {
    "use inline";
    return new Walk(
      /* codePath */ null,
      /* concurrentSegments */ new Vec<[Segment, Segment]>(),
      /* catchStarts */ new Vec<[Segment, Pinned<Vec<Segment>>]>(),
      /* inTryBlock */ IdSet.default(),
      /* found */ HashMap.default2_2(OfU32),
    );
  }

  static new(func: Func, resolveFinder: ResolveFinder): Walk {
    const root: Node = { kind: NodeKind.Func, value: func };
    const walk = pinned(Walk.default());
    const currentSegments = pinned(new Vec<Segment>(64));
    const tryBlocks = pinned(new Records<TryBlock>());
    // The number of enclosing `try` blocks that have a `catch`.
    let tryBlockDepth: usize = 0;
    // Keyed by `catch` block: the segments in the block of its `try` statement. Removed once the `catch` starts.
    const trySegmentsByCatch = pinned(
      IdMap.default<Stmt, Pinned<Vec<Segment>>>(() => HashMap.default2<u32, Pinned<Vec<Segment>>, typeof OfU32>(OfU32)),
    );
    const iterator = pinned(stepsOfCodePath_StmtStmtTags2StmtStmtTag(root, [StmtTag.Expr, StmtTag.Try], StmtTag.Block));
    for (let step = iterator.next(); step !== null; step = iterator.next()) {
      switch (step.kind) {
        case StepKind.Event: {
          const x = step.value;
          switch (x.kind) {
            case EventKind.CodePathStart: {
              const { first: path, second: node } = x;
              if (nodeEq(node, root)) {
                walk.codePath = path;
                continue;
              }
              break;
            }
            case EventKind.SegmentStart: {
              const { first: segment, second: node } = x;
              if (walk.codePath !== null && walk.codePath.eq(segment.codePath())) {
                if (currentSegments.length > 0) {
                  const first = currentSegments.room[0];
                  walk.concurrentSegments.push([segment, first]);
                }
                currentSegments.push(segment);
                const catchStart = node.kind === NodeKind.Stmt ? trySegmentsByCatch.remove<Stmt, Pinned<Vec<Segment>>>(node.value) : null;
                if (catchStart !== null) {
                  walk.catchStarts.push([segment, catchStart]);
                  continue;
                }
                const last = tryBlocks.length - 1;
                if (tryBlocks.length > 0 && tryBlocks.room[last].handler !== null) {
                  const innermost = tryBlocks.room[last];
                  innermost.segments.push(segment);
                }
                if (tryBlockDepth > 0) walk.inTryBlock.insert(segment);
                continue;
              }
              break;
            }
            case EventKind.SegmentEnd: {
              const segment = x.first;
              let kept = 0;
              for (let i = 0; i < currentSegments.length; i++) {
                if (!currentSegments.room[i].eq(segment)) swap(currentSegments.room, kept++, i);
              }
              currentSegments.length = kept;
              continue;
            }
          }
          break;
        }
        case StepKind.Enter:
          if (step.value.kind === NodeKind.Stmt) {
            const statement = step.value.value;
            const kind = statement.kind();
            if (kind.kind === StmtKindTag.Try) {
              const block = kind.block;
              const handler = kind.handler;
              tryBlockDepth += bitOf(handler !== null);
              tryBlocks.push(new TryBlock(block, handler, handler !== null ? vecCopied(currentSegments.all()) : new Vec<Segment>()));
            } else if (kind.kind === StmtKindTag.Expr) {
              const e = kind.value;
              if (currentSegments.length > 0) {
                const segment = currentSegments.room[0];
                const x = tryBlockDepth > 0;
                const found = walk.found.getOrInsertWith(segment.id, () => Found.default());
                resolveFinder.visitExpression(e, x, found);
              }
            }
            continue;
          }
          break;
        case StepKind.Exit:
          if (step.value.kind === NodeKind.Stmt) {
            const block = step.value.value;
            if (tryBlocks.length > 0 && tryBlocks.room[tryBlocks.length - 1].block.eq(block)) {
              const tryBlock: Pinned<TryBlock> | null = tryBlocks.length > 0 ? tryBlocks.pop() : null;
              if (tryBlock !== null && tryBlock.handler !== null) {
                const handler = tryBlock.handler;
                const segments = tryBlock.segments;
                tryBlockDepth--;
                trySegmentsByCatch.insert(handler, segments);
              }
              continue;
            }
          }
          break;
      }
    }
    return walk.moved();
  }
}

/** A tree that only grows at its leaves and can be climbed in a logarithmic number of steps. Node 0 is the root. */
class Tree implements Value {
  constructor(
    readonly parent: Inline<Pinned<Vec<usize>>>,
    /** An ancestor further up. See "jump pointers". */
    readonly jump: Inline<Pinned<Vec<usize>>>,
    readonly depth: Inline<Pinned<Vec<usize>>>,
  ) {}

  static new(len: usize): Tree {
    "use inline";
    return new Tree(vecOf(filled(len, 0)), vecOf(filled(len, 0)), vecOf(filled(len, 0)));
  }

  withParent(this: Pinned<Tree>, node: usize): usize {
    "use inline";
    return node < this.parent.length ? this.parent.room[node] : 0;
  }

  withJump(this: Pinned<Tree>, node: usize): usize {
    "use inline";
    return node < this.jump.length ? this.jump.room[node] : 0;
  }

  withDepth(this: Pinned<Tree>, node: usize): usize {
    "use inline";
    return node < this.depth.length ? this.depth.room[node] : 0;
  }

  add(this: Pinned<Tree>, node: usize, parent: usize): void {
    const near = this.withJump(parent);
    const far = this.withJump(this.withJump(parent));
    const jump = this.withDepth(parent) - this.withDepth(near) === this.withDepth(near) - this.withDepth(far) ? far : parent;
    const depth = this.withDepth(parent) + 1;
    const all: Lasting<[Pinned<Vec<usize>>, usize][]> = [
      [this.parent, parent],
      [this.jump, jump],
      [this.depth, depth],
    ];
    for (const [all2, value] of all) if (node < all2.length) all2.room[node] = value;
  }

  /** Returns `node`'s ancestor at `depth`, which must not be deeper than `node`. */
  ancestorAt(this: Pinned<Tree>, node: usize, depth: usize): usize {
    let at: usize = node;
    while (this.withDepth(at) > depth) at = this.withDepth(this.withJump(at)) >= depth ? this.withJump(at) : this.withParent(at);
    return at;
  }

  lowestCommonAncestor(this: Pinned<Tree>, a: usize, b: usize): usize {
    const depth = Math.min(this.withDepth(a), this.withDepth(b));
    const a2 = this.ancestorAt(a, depth);
    const b2 = this.ancestorAt(b, depth);
    let a3: usize = a2;
    let b3: usize = b2;
    while (a3 !== b3) {
      let lhs: usize;
      let lhs2: usize;
      if (this.withJump(a3) === this.withJump(b3)) {
        lhs = this.withParent(a3);
        lhs2 = this.withParent(b3);
      } else {
        lhs = this.withJump(a3);
        lhs2 = this.withJump(b3);
      }
      a3 = lhs;
      b3 = lhs2;
    }
    return a3;
  }

  isAncestor(this: Pinned<Tree>, ancestor: usize, node: usize): boolean {
    return this.withDepth(ancestor) <= this.withDepth(node) && this.ancestorAt(node, this.withDepth(ancestor)) === ancestor;
  }
}

/**
 * Union-find lookup: returns the representative of `segment`'s set. `sets` maps each segment to another one in the
 * same set, or to itself.
 */
function find(sets: Lasting<usize[]>, segment: usize): usize {
  let at: usize = segment;
  for (;;) {
    if (!(at < sets.length && sets[at] !== at)) break;
    const parent = sets[at];
    const above = parent < sets.length ? sets[parent] : parent;
    if (at < sets.length) sets[at] = above;
    at = parent;
  }
  return at;
}

const NOT_SEEN: usize = USIZE_MAX;

const IN_PROGRESS: usize = 0x7ffffffffffe;

/**
 * A function's blocks, indexed by block number. They're numbered in reverse postorder, so a block comes after all its
 * predecessors except those that reach it through a back edge.
 */
class Blocks implements Value {
  constructor(
    /**
     * Each block's predecessors, without back edges. A block after a loop also gets the sources of the back edges to
     * the loop's start.
     */
    readonly incoming: Pinned<Vec<Pinned<Vec<usize>>>>,
    /** Each block's successors, without back edges. */
    readonly outgoing: Pinned<Vec<Pinned<Vec<usize>>>>,
    /** True if the block has any successor, back edges included. */
    readonly hasSuccessor: Pinned<Vec<boolean>>,
    readonly isCatchStart: Pinned<Vec<boolean>>,
    readonly isInTryBlock: Pinned<Vec<boolean>>,
    readonly found: Pinned<Records<Found>>,
  ) {}

  /**
   * A block is a reachable segment. These are merged into one block:
   * - The segments of a `finally` block that are active at the same time.
   * - A segment in the block of a `try` statement and the one it continues in after the first expression that can
   *   throw.
   *
   * As in oxlint's graph, everything in the block of a `try` statement has an edge to its `catch`.
   */
  static new(walk: Pinned<Walk>): Blocks | null {
    const codePath = walk.codePath;
    if (codePath === null) return null;
    const initialSegment = codePath.initialSegment();
    const segments = pinned(vecOf<Segment>([initialSegment]));
    const numberOf2 = pinned(IdMap.default<Segment, usize>(() => HashMap.default2<u32, usize, typeof OfU32>(OfU32)));
    numberOf2.insert(initialSegment, 0);
    let at: usize = 0;
    for (;;) {
      if (at >= segments.length) break;
      const segment = segments.room[at];
      at++;
      for (const next of segment.nextSegments().all()) {
        const to = numberOf2.ids.getOrInsertWithUsize(next.id, () => {
          segments.push(next);
          return segments.length - 1;
        });
      }
    }
    const all = walk.catchStarts.all();
    const set: Pinned<IdSet<Segment>> = IdSet.default();
    for (const item of all) set.insert(item[0]);
    // Union-find over the segment numbers. Each entry is another segment in the same set, or the segment itself.
    const end = segments.length;
    const sets = pinned(new Vec<usize>());
    sets.reserve(end);
    for (let item = 0; item < end; item++) sets.push(item);
    const walkSegments = walk.concurrentSegments.all();
    for (const [segment, first] of walkSegments) {
      const segment2 = numberOf2.get(segment);
      const first2 = numberOf2.get(first);
      if (segment2 !== null && first2 !== null) {
        const sets2 = sets.all();
        const a = find(sets2, segment2);
        const with_ = find(sets2, first2);
        if (a < sets2.length) sets2[a] = with_;
      }
    }
    const segments2 = segments.all();
    for (let i = 0; i < segments2.length; i++) {
      const segment = segments2[i];
      const list = pinned(segment.prevSegments());
      if (list.length === 1) {
        const prev = list.room[0];
        if (!set.contains(segment)) {
          const next = pinned(prev.nextSegments());
          if (next.length > 1 && next.all().every(x => x.eq(segment) || set.contains(x))) {
            const prev2 = numberOf2.get(prev);
            if (prev2 !== null) {
              const sets2 = sets.all();
              const a = find(sets2, i);
              const with_ = find(sets2, prev2);
              if (a < sets2.length) sets2[a] = with_;
            }
          }
        }
      }
    }
    const each = pinned(new Vec<usize>(64));
    const setSuccessors = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(segments.length, () => each.clone())));
    // Each set's successors, indexed by its representative's number.
    const edges = pinned(HashSet.default2<[usize, usize], typeof OfUsizeAndUsize>(OfUsizeAndUsize));
    const segments3 = segments.all();
    for (let i = 0; i < segments3.length; i++) {
      const segment = segments3[i];
      for (const next of segment.nextSegments().all()) {
        const next2 = numberOf2.get(next);
        if (next2 !== null && !set.contains(next)) {
          const sets2 = sets.all();
          const from = find(sets2, i);
          const to = find(sets2, next2);
          if (from !== to && edges.insert([from, to]) && from < setSuccessors.length) setSuccessors.room[from].push(to);
        }
      }
    }
    const segments4 = walk.catchStarts.all();
    for (const [catchStart, inTryBlock] of segments4) {
      const catchStart2 = numberOf2.get(catchStart);
      if (catchStart2 !== null) {
        for (const segment of inTryBlock.all()) {
          const segment2 = numberOf2.get(segment);
          if (segment2 === null) continue;
          const sets2 = sets.all();
          const from = find(sets2, segment2);
          const to = find(sets2, catchStart2);
          if (from !== to && edges.insert([from, to]) && from < setSuccessors.length) setSuccessors.room[from].push(to);
        }
      }
    }
    // Number the sets in reverse postorder. An edge to a set that's still on the stack is a back edge.
    const postorder = pinned(new Vec<usize>());
    const state = pinned(vecOf<usize>(filled<usize>(segments.length, NOT_SEEN)));
    // For each set: `NOT_SEEN`, `IN_PROGRESS`, or its index in the postorder.
    const backEdges = pinned(HashSet.default2<[usize, usize], typeof OfUsizeAndUsize>(OfUsizeAndUsize));
    const first = find(sets.all(), 0);
    const stack = pinned(vecOf<[usize, usize]>([[first, 0]]));
    if (first < state.length) state.room[first] = IN_PROGRESS;
    for (;;) {
      const last = stack.length - 1;
      if (stack.length === 0) break;
      const [set2, done] = stack.room[last];
      stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
      // Visit the last successor first, so that the first one comes first after reversing.
      let x: usize | null;
      if (set2 < setSuccessors.length) {
        const setSuccessor = setSuccessors.room[set2];
        const y = done + 1;
        if (setSuccessor.length >= y) {
          const at = setSuccessor.length - y;
          x = at < setSuccessor.length ? setSuccessor.room[at] : null;
        } else {
          x = null;
        }
      } else {
        x = null;
      }
      const next: usize | null = x;
      if (next === null) {
        if (set2 < state.length) state.room[set2] = postorder.length;
        postorder.push(set2);
        if (stack.length > 0) stack.pop();
        continue;
      }
      if (next < state.length && state.room[next] === NOT_SEEN) {
        if (next < state.length) state.room[next] = IN_PROGRESS;
        stack.push([next, 0]);
      } else if (next < state.length && state.room[next] === IN_PROGRESS) {
        backEdges.insert([set2, next]);
      }
    }
    const len = postorder.length;
    // Returns a set's block number.
    const each2 = pinned(new Vec<usize>(64));
    const incoming = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(len, () => each2.clone())));
    const each3 = pinned(new Vec<usize>(64));
    const outgoing = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(len, () => each3.clone())));
    const hasSuccessor = pinned(vecOf<boolean>(filled<boolean>(len, false)));
    const isCatchStart = pinned(vecOf<boolean>(filled<boolean>(len, false)));
    const isInTryBlock = pinned(vecOf<boolean>(filled<boolean>(len, false)));
    const records = pinned(new Records<Found>());
    records.reserve(len);
    for (let i = 0; i < len; i++) records.push(Found.default());
    const blocks = new Blocks(incoming, outgoing, hasSuccessor, isCatchStart, isInTryBlock, /* found */ records);
    const each4 = pinned(new Vec<usize>(64));
    const forward = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(len, () => each4.clone())));
    const each5 = pinned(new Vec<usize>(64));
    const back = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(len, () => each5.clone())));
    // Each block's predecessors through forward edges, and through back edges.
    const postorderAll = postorder.all();
    const count = postorderAll.length;
    for (let from = 0; from < count; from++) {
      const postorderAllSet = postorderAll[postorderAll.length - 1 - from];
      const all: Lasting<Pinned<Vec<usize>>[]> = postorderAllSet < setSuccessors.length ? [setSuccessors.room[postorderAllSet]] : [];
      for (const part of all) {
        for (const next of part.all()) {
          if (next >= state.length) continue;
          const f = (it: usize): usize | null => {
            const addUsize = checkedAddUsize(it, 1);
            if (addUsize === null) return null;
            return len >= addUsize ? len - addUsize : null;
          };
          const to = f(state.room[next]);
          if (to === null) continue;
          const isBack = backEdges.has([postorderAllSet, next]);
          const edgeList = isBack ? back : forward;
          if (to < edgeList.length) edgeList.room[to].push(from);
          if (from < blocks.outgoing.length && !isBack) blocks.outgoing.room[from].push(to);
          if (from < blocks.hasSuccessor.length) blocks.hasSuccessor.room[from] = true;
        }
      }
    }
    const addedTo = pinned(vecOf<usize>(filled<usize>(len, USIZE_MAX)));
    // The last block that each block was added to as a predecessor, to avoid duplicates.
    const blocksAll = blocks.incoming.all();
    for (let block = 0; block < blocksAll.length; block++) {
      const incoming = blocksAll[block];
      const all: Lasting<Pinned<Vec<usize>>[]> = block < forward.length ? [forward.room[block]] : [];
      for (const part of all) {
        for (const before of part.all()) {
          const all: Lasting<Pinned<Vec<usize>>[]> = before < back.length ? [back.room[before]] : [];
          for (const part of all) {
            for (const it of part.all()) {
              if (it >= block) continue;
              if (it < addedTo.length && addedTo.room[it] !== block) {
                addedTo.room[it] = block;
                incoming.push(it);
              }
            }
          }
          for (const it of [before] as const) {
            if (it < addedTo.length && addedTo.room[it] !== block) {
              addedTo.room[it] = block;
              incoming.push(it);
            }
          }
        }
      }
    }
    const found = pinned(walk.found.moved());
    const segments5 = segments.all();
    for (let i = 0; i < segments5.length; i++) {
      const segment = segments5[i];
      const set2 = find(sets.all(), i);
      if (set2 >= state.length) continue;
      const f = (it: usize): usize | null => {
        const addUsize = checkedAddUsize(it, 1);
        if (addUsize === null) return null;
        return len >= addUsize ? len - addUsize : null;
      };
      const block = f(state.room[set2]);
      if (block === null) continue;
      if (block < blocks.isCatchStart.length && set.contains(segment)) blocks.isCatchStart.room[block] = true;
      if (block < blocks.isInTryBlock.length && walk.inTryBlock.contains(segment)) blocks.isInTryBlock.room[block] = true;
      const foundI = found.find(segment.id);
      const segmentFound: Pinned<Found> | null = foundI !== null ? found.rows.remove_3<Pinned<Found>, Records<Found>, Found>(foundI) : null;
      const blockFound: Pinned<Found> | null = block < blocks.found.length ? blocks.found.room[block] : null;
      if (segmentFound !== null && blockFound !== null) {
        blockFound.resolved.add(segmentFound.resolved.all());
        const last = blockFound.lastThrowableExprSpan;
        const lastLastThrowableExprSpan = segmentFound.lastThrowableExprSpan;
        let best: Span | null = null;
        let top: u32 | null = null;
        for (const item of [last, lastLastThrowableExprSpan] as const) {
          if (item === null) continue;
          const key = item.start;
          if (top === null || orderOf(key, top) >= 0) {
            best = item;
            top = key;
          }
        }
        blockFound.lastThrowableExprSpan = best;
      }
    }
    for (const item of blocks.found.all()) sortSliceUnstableByKey(item.resolved.all(), it => it.spannedSpan().start, u32Cmp);
    return blocks;
  }

  outGoingBlockCount(block: usize): usize {
    "use inline";
    const count = block < this.outgoing.length ? this.outgoing.room[block].length : 0;
    if (count === 0) return bitOf(block < this.hasSuccessor.length && this.hasSuccessor.room[block] === true);
    return count;
  }
}

function promiseNoMultipleResolvedCheck(func: Func, resolveFinder: ResolveFinder, diagnostics: Pinned<Vec<[Message, Expr, Expr]>>): void {
  if (func.body().kind !== FnBodyKind.Block) return;
  const walk = pinned(Walk.new(func, resolveFinder));
  const iterator: Pinned<Values<u32, Pinned<Found>, Found>> = new Values<u32, Pinned<Found>, Found>(
    walk.found.iter<Pinned<Found>, Found, Records<Found>>(),
  );
  let sum: usize = 0;
  for (;;) {
    const next = iterator.next<Pinned<Found>, Found>();
    if (next === null) break;
    sum += next.resolved.length;
  }
  if (sum < 2) return;
  const blocks = Blocks.new(walk);
  if (blocks === null) return;
  // What each block resolves by itself.
  const resolvedInfos = pinned(roomyRecords<BlockResolvedInfo>(blocks.found.length));
  const all = blocks.found.all();
  for (let block = 0; block < all.length; block++) {
    const found = all[block];
    let throwableAfterResolved: boolean = block < blocks.isInTryBlock.length && blocks.isInTryBlock.room[block] === true;
    if (throwableAfterResolved) {
      const span = found.lastThrowableExprSpan;
      done: {
        if (found.resolved.length > 0 && span !== null) {
          const resolved = found.resolved.room[found.resolved.length - 1];
          if (span.start > resolved.spannedSpan().end) {
            throwableAfterResolved = true;
            break done;
          }
        }
        const incoming: Lasting<usize[]> = block < blocks.incoming.length ? blocks.incoming.room[block].all() : [];
        throwableAfterResolved =
          incoming.length !== 0 && incoming.every(x => x < resolvedInfos.length && resolvedInfos.room[x].throwableAfterResolved);
      }
    }
    const firstResolved = found.resolved.length > 0 ? found.resolved.room[0] : null;
    if (firstResolved !== null) {
      const exprs = found.resolved.all();
      for (let i = 1; i < exprs.length; i++) diagnostics.push([ALREADY_RESOLVED, exprs[i], firstResolved]);
    }
    resolvedInfos.push(
      new BlockResolvedInfo(firstResolved, firstResolved !== null ? ResolvedKind.Certain : ResolvedKind.None, throwableAfterResolved),
    );
  }
  // The dominator and post-dominator trees. In the trees a block's node is its number plus one.
  const len = blocks.found.length;
  const dominators = pinned(Tree.new(len + 1));
  const postDominators = pinned(Tree.new(len + 1));
  for (let block = 0; block < len; block++) {
    const all: Lasting<usize[]> = block < blocks.incoming.length ? blocks.incoming.room[block].all() : [];
    let sum: usize | null = null;
    for (const item of all) {
      const item2 = item + 1;
      sum = sum === null ? item2 : dominators.lowestCommonAncestor(sum, item2);
    }
    const parent = sum ?? 0;
    dominators.add(block + 1, parent);
  }
  for (let block = len - 1; block >= 0; block--) {
    const all: Lasting<Pinned<Vec<usize>>[]> = block < blocks.outgoing.length ? [blocks.outgoing.room[block]] : [];
    let sum: usize | null = null;
    for (const part of all) {
      for (const item of part.all()) {
        const item2 = item + 1;
        sum = sum === null ? item2 : postDominators.lowestCommonAncestor(sum, item2);
      }
    }
    const parent = sum ?? 0;
    postDominators.add(block + 1, parent);
  }
  for (let block = 1; block < len; block++) {
    const incoming: Lasting<usize[]> = block < blocks.incoming.length ? blocks.incoming.room[block].all() : [];
    const isCatchStart = block < blocks.isCatchStart.length && blocks.isCatchStart.room[block] === true;
    let certainResolvedNum: usize = 0;
    let firstCertainResolved: Expr | null = null;
    let firstPotentialResolved: Expr | null = null;
    for (const before of incoming) {
      if (before >= resolvedInfos.length) continue;
      const resolvedInfo = resolvedInfos.room[before];
      if (isCatchStart && !resolvedInfo.throwableAfterResolved) continue;
      switch (resolvedInfo.kind) {
        case ResolvedKind.Certain:
          certainResolvedNum++;
          firstCertainResolved = firstCertainResolved ?? resolvedInfo.resolved;
          break;
        case ResolvedKind.Potential:
          if (firstPotentialResolved === null && blocks.outGoingBlockCount(before) === 1) firstPotentialResolved = resolvedInfo.resolved;
          break;
        default:
          break;
      }
    }
    let prevResolved: Expr | null;
    let prevResolvedKind: ResolvedKind;
    if (certainResolvedNum === incoming.length && incoming.length !== 0) {
      // All paths to the block are certain.
      prevResolved = firstCertainResolved;
      prevResolvedKind = ResolvedKind.Certain;
    } else if (firstCertainResolved !== null) {
      prevResolved = firstCertainResolved;
      prevResolvedKind = ResolvedKind.Potential;
    } else if (firstPotentialResolved !== null) {
      prevResolved = firstPotentialResolved;
      prevResolvedKind = ResolvedKind.Potential;
    } else {
      // Where branches join again, the state is the same as where they split.
      const dominator = dominators.withParent(block + 1);
      const joins = incoming.length > 1 && !isCatchStart && dominator !== 0 && postDominators.isAncestor(block + 1, dominator);
      let blockResolvedInfo: Pinned<BlockResolvedInfo> | null;
      if (dominator >= 1 && joins) {
        const at = dominator - 1;
        blockResolvedInfo = at < resolvedInfos.length ? resolvedInfos.room[at] : null;
      } else {
        blockResolvedInfo = null;
      }
      if (blockResolvedInfo !== null) {
        const resolvedInfo = blockResolvedInfo as Pinned<BlockResolvedInfo>;
        prevResolved = resolvedInfo.resolved;
        prevResolvedKind = resolvedInfo.kind;
      } else {
        prevResolved = null;
        prevResolvedKind = ResolvedKind.None;
      }
    }
    if (prevResolvedKind === ResolvedKind.None) continue;
    if (block >= resolvedInfos.length) return;
    const resolvedInfo = resolvedInfos.room[block];
    if ((resolvedInfo.kind as ResolvedKind) !== ResolvedKind.Certain) {
      resolvedInfo.resolved = prevResolved;
      resolvedInfo.kind = prevResolvedKind as ResolvedKind;
    } else {
      const resolved = resolvedInfo.resolved;
      if (prevResolved !== null && resolved !== null) {
        const isCertain2 = (prevResolvedKind as ResolvedKind) === ResolvedKind.Certain;
        diagnostics.push([isCertain2 ? ALREADY_RESOLVED : POTENTIALLY_ALREADY_RESOLVED, resolved, prevResolved]);
      }
    }
  }
}

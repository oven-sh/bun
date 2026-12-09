"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { ownedAgain } from "../../../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../../../rust/threads.ts";
import { Vec, partitionPoint, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, bitOf, subarray } from "dough";
import { AccessedNameKind, WORTHWHILE_FAR_SKIP, rootKey } from "../../../ahead.ts";
import { AssignmentKind, type FlowId, FlowKind, FlowTargetKind, ParentKind, flowAntecedents, flowIdIsSome } from "../../bind/index.ts";
import type { Checker, FlowIndexes, ResolvesKey, Walk } from "../flow.ts";
import { checkerBound, checkerHir } from "../index.ts";
import { indexesOfParts } from "../shared-indexes.ts";
import { StmtKindTag, stmtIdIsSome } from "../../hir.ts";
import type { FileId } from "../../program.ts";
import { sharedSortUnstable3, sharedSortUnstable9, sharedSortUnstable_U32AndU32AndU32AndU32 } from "../../util.ts";

class DominatedNode implements Value {
  constructor(
    readonly dominator: u32,
    readonly jump: u32,
    readonly depth: u32,
    readonly start: u32,
  ) {}
}

export class FlowDominators implements Value {
  constructor(
    public file: FileId | null,
    public index: Pinned<DominatorIndex>,
    /**
     * Indexed like `DominatorIndex.calls`, each entry combined with its own index by an exclusive or, so that the list begins with
     * zeros.
     */
    readonly lastBusyCall: Inline<Pinned<Vec<u32>>>,
  ) {}

  become(this: Pinned<FlowDominators>, other: FlowDominators): void {
    this.file = other.file;
    this.index = other.index;
    this.lastBusyCall.become(other.lastBusyCall);
  }

  static default(): FlowDominators {
    "use inline";
    return new FlowDominators(null, DominatorIndex.default(), new Vec<u32>());
  }
}

export class DominatorIndex implements Value {
  readonly others: Inline<Lasting<i32[]>, 1> = [0];

  readonly conditionsAt: Inline<Lasting<(Pinned<Vec<[u32, u32]>> | null)[]>, 1>;

  get conditions(): Pinned<Vec<[u32, u32]>> | null {
    return this.conditionsAt[0];
  }

  set conditions(x: Pinned<Vec<[u32, u32]>> | null) {
    this.conditionsAt[0] = x;
  }

  constructor(
    readonly nodes: Inline<Pinned<Vec<DominatedNode>>>,
    readonly enclosingLoop: Inline<Pinned<Vec<u32>>>,
    readonly startsOfMany: Inline<Pinned<Vec<u32>>>,
    readonly tests: Inline<Pinned<Vec<[u32, u32, u32]>>>,
    readonly testsByProperty: Inline<Pinned<Vec<[u32, u32, u32, u32]>>>,
    readonly aboutAnything: Inline<Pinned<Vec<[u32, u32]>>>,
    conditions: Pinned<Vec<[u32, u32]>> | null,
    readonly calls: Inline<Pinned<Vec<[u32, u32]>>>,
    /** Indexed by flow node. */
    readonly below: Inline<Pinned<Vec<BelowNode>>>,
    /**
     * Indexed like `Bound.flowEdges`: where the stretch of edges from this one on ends, in which
     * each edge is a later node than the edge before it.
     */
    readonly ascendingEdgesEnd: Inline<Pinned<Vec<u32>>>,
    /**
     * Indexed by flow node: the most `getTypeAtFlowNode` invocations in progress when a walk from
     * the node reaches the start of its function without a back edge.
     */
    readonly invocationsUpTo: Inline<Pinned<Vec<u32>>>,
  ) {
    this.conditionsAt = [conditions];
  }

  clear(this: Pinned<DominatorIndex>): void {
    this.nodes.length = 0;
    this.enclosingLoop.length = 0;
    this.startsOfMany.length = 0;
    this.tests.length = 0;
    this.testsByProperty.length = 0;
    this.aboutAnything.length = 0;
    this.conditions = null;
    this.calls.length = 0;
    this.below.length = 0;
    this.ascendingEdgesEnd.length = 0;
    this.invocationsUpTo.length = 0;
  }

  static default(): DominatorIndex {
    "use inline";
    return new DominatorIndex(
      /* nodes */ new Vec<DominatedNode>(),
      /* enclosingLoop */ new Vec<u32>(),
      /* startsOfMany */ new Vec<u32>(),
      /* tests */ new Vec<[u32, u32, u32]>(),
      /* testsByProperty */ new Vec<[u32, u32, u32, u32]>(),
      /* aboutAnything */ new Vec<[u32, u32]>(),
      /* conditions */ null,
      /* calls */ new Vec<[u32, u32]>(),
      new Vec<BelowNode>(),
      /* ascendingEdgesEnd */ new Vec<u32>(),
      /* invocationsUpTo */ new Vec<u32>(),
    );
  }

  add(this: Pinned<DominatorIndex>, node: u32, dominator: u32 | null): void {
    if (dominator === null) {
      this.nodes.push(new DominatedNode(/* dominator */ node, /* jump */ node, /* depth */ 0, /* start */ node));
      return;
    }
    const above = this.nodes.room[dominator];
    const near = above.jump;
    const far = this.nodes.room[above.jump].jump;
    const isDoubled =
      (this.nodes.room[dominator].depth - this.nodes.room[near].depth) >>> 0 ===
      (this.nodes.room[near].depth - this.nodes.room[far].depth) >>> 0;
    this.nodes.push(new DominatedNode(dominator, /* jump */ isDoubled ? far : dominator, (above.depth + 1) >>> 0, above.start));
  }

  findCommon(this: Pinned<DominatorIndex>, a: u32, b: u32): u32 | null {
    while (a !== b) {
      if (this.nodes.room[a].depth < this.nodes.room[b].depth) {
        const old = a;
        a = b;
        b = old;
      }
      if (this.nodes.room[a].depth > this.nodes.room[b].depth) {
        const far = this.nodes.room[a].jump;
        a = this.nodes.room[far].depth >= this.nodes.room[b].depth ? far : this.nodes.room[a].dominator;
      } else {
        if (this.nodes.room[a].depth === 0) return null;
        if (this.nodes.room[a].jump !== this.nodes.room[b].jump) {
          const next = this.nodes.room[b].jump;
          a = this.nodes.room[a].jump;
          b = next;
        } else {
          const next = this.nodes.room[b].dominator;
          a = this.nodes.room[a].dominator;
          b = next;
        }
      }
    }
    return a;
  }

  findHighestFrom(this: Pinned<DominatorIndex>, node: u32, least: u32): u32 {
    "use inline";
    for (;;) {
      const here = this.nodes.room[node];
      const up = here.dominator;
      if (up === node || up < least) return node;
      const far = here.jump;
      node = far >= least ? far : up;
    }
  }

  findLastTestAbout(this: Pinned<DominatorIndex>, root: u32, start: u32, upTo: u32): u32 {
    const after = partitionPoint(this.tests.room, 0, this.tests.length, ([x, givenX, x2]) => {
      return (orderOf(x, root) || orderOf(givenX, start) || orderOf(x2, upTo)) <= 0;
    });
    if (after > 0) {
      const itsRoot = this.tests.room[after - 1][0];
      const itsStart = this.tests.room[after - 1][1];
      const node = this.tests.room[after - 1][2];
      if (itsRoot === root && itsStart === start) return node;
    }
    return 0;
  }

  findLastTestAboutProperty(this: Pinned<DominatorIndex>, root: u32, first: u32, start: u32, upTo: u32): u32 {
    const tests = this.testsByProperty;
    const after = partitionPoint(tests.room, 0, tests.length, ([x, givenX, x2, x3]) => {
      return (orderOf(x, root) || orderOf(givenX, first) || orderOf(x2, start) || orderOf(x3, upTo)) <= 0;
    });
    if (after > 0) {
      const itsRoot = tests.room[after - 1][0];
      const itsFirst = tests.room[after - 1][1];
      const itsStart = tests.room[after - 1][2];
      const node = tests.room[after - 1][3];
      if (itsRoot === root && itsFirst === first && itsStart === start) return node;
    }
    return 0;
  }

  findLastAboutAnything(this: Pinned<DominatorIndex>, start: u32, upTo: u32): u32 {
    return DominatorIndex.findLastOf(this.aboutAnything.all(), start, upTo);
  }

  findFirstTestAboutAfter(this: Pinned<DominatorIndex>, root: u32, start: u32, after: u32): u32 {
    const at = partitionPoint(this.tests.room, 0, this.tests.length, ([x, givenX, x2]) => {
      return (orderOf(x, root) || orderOf(givenX, start) || orderOf(x2, after)) <= 0;
    });
    if (at < this.tests.length) {
      const itsRoot = this.tests.room[at][0];
      const itsStart = this.tests.room[at][1];
      const node = this.tests.room[at][2];
      if (itsRoot === root && itsStart === start) return node;
    }
    return 0xffffffff;
  }

  static findFirstAfter(nodes: Lasting<[u32, u32][]>, start: u32, after: u32): u32 {
    const at = partitionPoint(nodes, 0, nodes.length, ([x, givenX]) => {
      return (orderOf(x, start) || orderOf(givenX, after)) <= 0;
    });
    if (at < nodes.length) {
      const itsStart = nodes[at][0];
      const node = nodes[at][1];
      if (itsStart === start) return node;
    }
    return 0xffffffff;
  }

  /**
   * The last node up to `flow` and the first node after it that is a test about `root`, concerns
   * every reference, or is a call. 0 and `u32::MAX` if there is none.
   */
  findTestsAndCallsAround(this: Pinned<DominatorIndex>, root: u32, start: u32, flow: u32): [u32, u32] {
    const last = Math.max(
      Math.max(this.findLastTestAbout(root, start, flow), this.findLastAboutAnything(start, flow)),
      DominatorIndex.findLastOf(this.calls.all(), start, flow),
    );
    const next = Math.min(
      Math.min(this.findFirstTestAboutAfter(root, start, flow), DominatorIndex.findFirstAfter(this.aboutAnything.all(), start, flow)),
      DominatorIndex.findFirstAfter(this.calls.all(), start, flow),
    );
    return [last, next];
  }

  static findLastOf(nodes: Lasting<[u32, u32][]>, start: u32, upTo: u32): u32 {
    const after = partitionPoint(nodes, 0, nodes.length, ([x, givenX]) => {
      return (orderOf(x, start) || orderOf(givenX, upTo)) <= 0;
    });
    if (after > 0) {
      const itsStart = nodes[after - 1][0];
      const node = nodes[after - 1][1];
      if (itsStart === start) return node;
    }
    return 0;
  }
}

/** What a flow node dominates. */
class BelowNode implements Value {
  constructor(
    /** The last node it dominates. */
    readonly last: u32,
    /** How many nodes it dominates, itself included. */
    readonly count: u32,
    /** The highest `invocationsUpTo` among the nodes it dominates. */
    readonly mostInvocations: u32,
    /**
     * Among the loops whose label it dominates and is not, the most invocations that a walk adds
     * between the label and its return to it round a back edge.
     */
    readonly longestTurn: u32,
  ) {}

  withLast(value: u32): BelowNode {
    "use inline";
    return new BelowNode(/* last */ value, this.count, this.mostInvocations, this.longestTurn);
  }

  withCount(value: u32): BelowNode {
    "use inline";
    return new BelowNode(this.last, /* count */ value, this.mostInvocations, this.longestTurn);
  }

  withMostInvocations(value: u32): BelowNode {
    "use inline";
    return new BelowNode(this.last, this.count, /* mostInvocations */ value, this.longestTurn);
  }

  withLongestTurn(value: u32): BelowNode {
    "use inline";
    return new BelowNode(this.last, this.count, this.mostInvocations, /* longestTurn */ value);
  }
}

/** A loop whose nodes are being numbered. */
class OpenLoop implements Value {
  constructor(
    readonly label: u32,
    readonly last: u32,
    readonly mostInvocations: u32,
    readonly longestTurnInside: u32,
  ) {}

  withMostInvocations(value: u32): OpenLoop {
    "use inline";
    return new OpenLoop(this.label, this.last, /* mostInvocations */ value, this.longestTurnInside);
  }

  withLongestTurnInside(value: u32): OpenLoop {
    "use inline";
    return new OpenLoop(this.label, this.last, this.mostInvocations, /* longestTurnInside */ value);
  }
}

export class TestRoots implements Value {
  constructor(
    readonly roots: Inline<Pinned<Vec<[u32, u32]>>>,
    public concernsAnything: boolean,
  ) {}

  add(this: Pinned<TestRoots>, root: u32, first: u32): void {
    "use inline";
    if (root === 0) {
      this.concernsAnything = true;
      return;
    }
    this.roots.push([root, first]);
  }

  bailsOnComputedKey(this: Pinned<TestRoots>, given: ResolvesKey): boolean {
    "use inline";
    this.concernsAnything = true;
    return true;
  }
}

function indexFlowDominators(self: Checker, file: FileId): void {
  "use noinline";
  const indexes = indexesOfParts(self, file);
  let index: Pinned<DominatorIndex>;
  if (indexes !== null) {
    const sharedIndex = sharedIndexOfDominators(self, file, indexes.flow);
    index = ownedAgain(sharedIndex, sharedIndex.others);
  } else {
    const own = self.ownDominators ?? pinned(DominatorIndex.default());
    self.ownDominators = null;
    self.flowMemo.dominators.file = null;
    index = createIndexOfDominators(self, file, own);
    if (index.nodes.length <= 0x10000) self.ownDominators = index;
  }
  const dominators = self.flowMemo.dominators;
  dominators.file = file;
  dominators.index = index;
  dominators.lastBusyCall.length = 0;
  dominators.lastBusyCall.resize(index.calls.length, 0);
}

function sharedIndexOfDominators(self: Checker, file: FileId, indexes: Pinned<FlowIndexes>): Pinned<DominatorIndex> {
  const create = (): Pinned<DominatorIndex> => createIndexOfDominators(self, file, DominatorIndex.default());
  makeOnce(indexes.dominatorsAt, 0, () => create());
  return indexes.dominatorsAt[0]!;
}

function createIndexOfDominators(self: Checker, file: FileId, index: Pinned<DominatorIndex>): Pinned<DominatorIndex> {
  const bound = checkerBound(self, file);
  const count = bound.flow.length;
  index.clear();
  index.nodes.reserve(count);
  index.enclosingLoop.reserve(count);
  index.invocationsUpTo.reserve(count);
  index.below.reserve(count);
  const hir = checkerHir(self, file);
  const mark = self.idsInUse.mark();
  const turns = pinned(vecOf<u32>(self.idsInUse.filled(count, 0)));
  const open = pinned(new Vec<OpenLoop>());
  const all = bound.flow;
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    const i2 = i >>> 0;
    while (open.length > 0 && open.room[open.length - 1].last < i2) {
      const closed = open.length > 0 ? open.pop() : null;
      if (closed !== null) {
        const atLabel = index.invocationsUpTo.room[closed.label];
        const turn = (((Math.max(closed.mostInvocations - atLabel, 0) + 1) >>> 0) + closed.longestTurnInside) >>> 0;
        turns.room[closed.label] = turn;
        const last = open.length - 1;
        if (open.length > 0) {
          open.room[last] = open.room[last].withMostInvocations(Math.max(open.room[last].mostInvocations, closed.mostInvocations));
          open.room[last] = open.room[last].withLongestTurnInside(Math.max(open.room[last].longestTurnInside, turn));
        }
      }
    }
    index.enclosingLoop.push(open.length > 0 ? open.room[open.length - 1].label : 0);
    // As in `indexNarrowingSubjects`.
    let invocations: u32;
    matched: {
      switch (node.kind) {
        case FlowKind.Start:
        case FlowKind.StartInvoked:
          invocations = 0;
          break matched;
        case FlowKind.Assign: {
          const target = node.target;
          switch (target.kind) {
            case FlowTargetKind.Pat:
              invocations = 0;
              break matched;
            case FlowTargetKind.Var: {
              const d = target.value;
              const stmt = bound.varStmt[d];
              let isOfForIn = stmtIdIsSome(stmt);
              if (isOfForIn) {
                const parentOfStmt = bound.parentOfStmt(stmt);
                isOfForIn = parentOfStmt.kind === ParentKind.Stmt && hir.stmts[parentOfStmt.value].kind.kind === StmtKindTag.ForIn;
              }
              invocations = bitOf(isOfForIn);
              break matched;
            }
            case FlowTargetKind.Expr:
              invocations = bitOf(bound.getAssignmentTargetKind(hir, target.value) === AssignmentKind.Compound);
              break matched;
          }
          break;
        }
      }
      invocations = 1;
    }
    const nodeAntecedents = flowAntecedents(node, bound.flowEdges);
    let mostInvocations: u32 = 1;
    for (const nodeAntecedent of nodeAntecedents) {
      if (!(flowIdIsSome(nodeAntecedent) && nodeAntecedent < i2)) continue;
      mostInvocations = Math.max(mostInvocations, (index.invocationsUpTo.room[nodeAntecedent] + invocations) >>> 0);
    }
    index.invocationsUpTo.push(mostInvocations);
    const last = open.length - 1;
    if (open.length > 0) open.room[last] = open.room[last].withMostInvocations(Math.max(open.room[last].mostInvocations, mostInvocations));
    let dominator: u32 | null;
    matched2: {
      let start: u32;
      let len: u32;
      switch (node.kind) {
        case FlowKind.Unreachable:
        case FlowKind.Start:
        case FlowKind.StartInvoked:
          dominator = null;
          break matched2;
        case FlowKind.Assign: {
          const before = node.before;
          dominator = before < i2 ? before : null;
          break matched2;
        }
        case FlowKind.ArrayMutation: {
          const before = node.before;
          dominator = before < i2 ? before : null;
          break matched2;
        }
        case FlowKind.Call: {
          const before = node.before;
          dominator = before < i2 ? before : null;
          break matched2;
        }
        case FlowKind.Cond: {
          const before = node.before;
          dominator = before < i2 ? before : null;
          break matched2;
        }
        case FlowKind.Switch: {
          const before = node.before;
          dominator = before < i2 ? before : null;
          break matched2;
        }
        case FlowKind.Reduce: {
          const before = node.before;
          dominator = before < i2 ? before : null;
          break matched2;
        }
        case FlowKind.Label: {
          const { start: start2, len: len2 } = node;
          start = start2;
          len = len2;
          break;
        }
        case FlowKind.Loop: {
          const { start: start2, len: len2 } = node;
          start = start2;
          len = len2;
          break;
        }
      }
      const edges = bound.edges(start, len);
      if (node.kind === FlowKind.Loop) {
        let best: u32 | null = null;
        let top: u32 | null = null;
        for (const edge of edges) {
          if (!flowIdIsSome(edge)) continue;
          if (top === null || orderOf(edge, top) >= 0) {
            best = edge;
            top = edge;
          }
        }
        open.push(new OpenLoop(/* label */ i2, Math.max(best ?? i2, i2), mostInvocations, /* longestTurnInside */ 0));
      }
      let left = edges;
      let first: u32 | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const before = left2[0];
        if (before >= i2) continue;
        first = before;
        break;
      }
      let sum: u32 | null = first;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const before = left2[0];
        if (before >= i2) continue;
        const f = (common: u32 | null, edge: u32): u32 | null => {
          if (common === null) return null;
          return index.findCommon(common, edge);
        };
        sum = f(sum, before);
      }
      dominator = sum;
    }
    index.add(i2, dominator);
  }
  while (open.length !== 0) {
    const closed = open.length > 0 ? open.pop() : null;
    if (closed !== null) {
      const atLabel = index.invocationsUpTo.room[closed.label];
      const turn = (((Math.max(closed.mostInvocations - atLabel, 0) + 1) >>> 0) + closed.longestTurnInside) >>> 0;
      turns.room[closed.label] = turn;
      const last = open.length - 1;
      if (open.length > 0) {
        open.room[last] = open.room[last].withMostInvocations(Math.max(open.room[last].mostInvocations, closed.mostInvocations));
        open.room[last] = open.room[last].withLongestTurnInside(Math.max(open.room[last].longestTurnInside, turn));
      }
    }
  }
  const counts = pinned(vecOf<u32>(self.idsInUse.filled(count, 0)));
  for (const node of index.nodes.all()) {
    const at = node.start;
    counts.room[at] = (counts.room[at] + 1) >>> 0;
  }
  const farWalk = self.flowMemo.farWalk ?? WORTHWHILE_FAR_SKIP;
  const countsAll = counts.all();
  for (let item = 0; item < countsAll.length; item++) {
    if (countsAll[item] <= farWalk) continue;
    index.startsOfMany.push(item >>> 0);
  }
  const flow = bound.flow;
  for (let i = 0; i < flow.length; i++) {
    const node = flow[i];
    const i2 = i >>> 0;
    const start = index.nodes.room[i].start;
    if (counts.room[start] <= farWalk) continue;
    switch (node.kind) {
      case FlowKind.Call:
        index.calls.push([start, i2]);
        break;
      case FlowKind.Switch:
      case FlowKind.Reduce:
        index.aboutAnything.push([start, i2]);
        break;
      case FlowKind.Cond: {
        const expr = node.expr;
        const about = pinned(new TestRoots(new Vec<[u32, u32]>(64), false));
        self.noteTest(file, expr, 0, about);
        for (const root of about.roots.all()) index.tests.push([root[0], start, i2]);
        for (const root of about.roots.all()) index.testsByProperty.push([root[0], root[1], start, i2]);
        if (about.concernsAnything) index.aboutAnything.push([start, i2]);
        break;
      }
    }
  }
  sharedSortUnstable9(index.tests.all());
  sharedSortUnstable_U32AndU32AndU32AndU32(index.testsByProperty.all());
  sharedSortUnstable3<u32, u32>(index.aboutAnything.all());
  sharedSortUnstable3<u32, u32>(index.calls.all());
  for (let i = 0; i < count; i++) {
    index.below.push(
      new BelowNode(/* last */ i >>> 0, /* count */ 1, /* mostInvocations */ index.invocationsUpTo.room[i], /* longestTurn */ 0),
    );
  }
  for (let node = count - 1; node >= 0; node--) {
    const up = index.nodes.room[node].dominator;
    if (up !== node) {
      const inner = index.below.room[node];
      index.below.room[up] = index.below.room[up].withLast(Math.max(index.below.room[up].last, inner.last));
      index.below.room[up] = index.below.room[up].withCount((index.below.room[up].count + inner.count) >>> 0);
      index.below.room[up] = index.below.room[up].withMostInvocations(
        Math.max(index.below.room[up].mostInvocations, inner.mostInvocations),
      );
      index.below.room[up] = index.below.room[up].withLongestTurn(
        Math.max(Math.max(index.below.room[up].longestTurn, inner.longestTurn), turns.room[node]),
      );
    }
  }
  const edges = bound.flowEdges;
  index.ascendingEdgesEnd.reserve(edges.length);
  index.ascendingEdgesEnd.resize(edges.length, 0);
  const end = edges.length;
  for (let at = end - 1; at >= 0; at--) {
    const at2 = at + 1;
    let x: u32;
    done: {
      if (at2 < edges.length) {
        const next = edges[at2];
        if (flowIdIsSome(edges[at]) && flowIdIsSome(next) && edges[at] < next) {
          x = index.ascendingEdgesEnd.room[at + 1];
          break done;
        }
      }
      x = ((at >>> 0) + 1) >>> 0;
    }
    index.ascendingEdgesEnd.room[at] = x;
  }
  self.idsInUse.release(mark);
  return index;
}

function findLastCondition(self: Checker, file: FileId, start: u32, upTo: u32): u32 {
  const flow = checkerBound(self, file).flow;
  const index = self.flowMemo.dominators.index;
  const { nodes, startsOfMany } = index;
  if (index.conditionsAt[0] === null) {
    const turn = beginOnce(addressOfElement(index.conditionsAt, 0));
    try {
      if (index.conditionsAt[0] === null) {
        index.conditionsAt[0] = null;
        const all = nodes.all();
        const count = Math.min(flow.length, all.length);
        const conditions = pinned(new Vec<[u32, u32]>());
        for (let item = 0; item < count; item++) {
          const node = flow[item];
          const allItem = all[item];
          if (node.kind !== FlowKind.Cond) continue;
          const start = allItem.start;
          const item2 = item >>> 0;
          if (!!(searchBy(startsOfMany.all(), x => orderOf(x, start)) instanceof ThrownUsize)) continue;
          conditions.push([start, item2]);
        }
        sharedSortUnstable3<u32, u32>(conditions.all());
        index.conditionsAt[0] = conditions;
      }
    } finally {
      endOnce(turn);
    }
  }
  const conditions = index.conditionsAt[0]!;
  return DominatorIndex.findLastOf(conditions.all(), start, upTo);
}

/**
 * Returns the index in `calls` of the last call at or in front of `from` that is not known to be idle, or that
 * this question does not go past, and `u32::MAX` if there is none.
 *
 * `last_busy_call[i]` is at most `i`, every call behind it up to `i` is idle, and AN ENTRY ONLY MOVES DOWN.
 * So nothing is evaluated between the chase and the writes: an evaluation can come in here again over the same
 * calls and move the entries further down, and what the chase found in front of it would move them up again.
 */
function findLastCallNotKnownToBeIdle(self: Checker, file: FileId, start: u32, least: u32, from: u32): u32 {
  const memo = self.flowMemo;
  let at: u32 = from;
  let found: u32;
  for (;;) {
    const known = (memo.dominators.lastBusyCall.room[at] ^ at) >>> 0;
    if (known === 0xffffffff) {
      found = 0xffffffff;
      break;
    }
    if (known !== at) {
      at = known;
      continue;
    }
    const [itsStart, flow] = memo.dominators.index.calls.room[at];
    if (itsStart !== start || flow <= least || !memo.isIdleCall(file, flow)) {
      found = at;
      break;
    }
    if (at >= 1) {
      const before = at - 1;
      at = before;
    } else {
      found = 0xffffffff;
      break;
    }
  }
  let at2: u32 = from;
  while (at2 !== found) {
    const at = at2;
    const old = memo.dominators.lastBusyCall.room[at];
    memo.dominators.lastBusyCall.room[at] = (found ^ at2) >>> 0;
    const known = (old ^ at2) >>> 0;
    if (known === 0xffffffff || (known === at2 && at2 === 0)) break;
    at2 = known === at2 ? (at2 - 1) >>> 0 : known;
  }
  return found;
}

function findLastBusyCallBetween(self: Checker, file: FileId, start: u32, least: u32, upTo: u32): u32 {
  const bound = checkerBound(self, file);
  const calls = self.flowMemo.dominators.index.calls;
  const after = partitionPoint(calls.room, 0, calls.length, ([x, givenX]) => {
    return (orderOf(x, start) || orderOf(givenX, upTo)) <= 0;
  });
  if (after < 1) return 0;
  const from = after - 1;
  for (;;) {
    const found = findLastCallNotKnownToBeIdle(self, file, start, least, from >>> 0);
    let node: u32;
    if (!(found < self.flowMemo.dominators.index.calls.length)) return 0;
    const itsStart = self.flowMemo.dominators.index.calls.room[found][0];
    const node2 = self.flowMemo.dominators.index.calls.room[found][1];
    if (itsStart !== start) return 0;
    node = node2;
    const item = bound.flow[node];
    if (item.kind !== FlowKind.Call) return node;
    const call = item.call;
    if (node <= least) return node;
    const [signature, isCached] = self.effectsSignatureAndIsCached(file, call);
    if (isCached) self.noteSettledCall(file, node, signature === null);
    if (self.flowMemo.dominators.file !== file) return 0xffffffff;
    // Only calls that are now known to be idle are passed, so each iteration ends here or knows one more call.
    if (!self.flowMemo.isIdleCall(file, node)) return node;
  }
}

/**
 * FOR SPEED. `at..end` are antecedents of one label, as indices of `Bound.flowEdges`. Returns
 * how many of those after the first have the type that the reference has at the first: they
 * lie below one dominator of the first, and between that dominator and the last of them
 * nothing concerns the reference, nor comes round to them in a loop. Each store in a `try`
 * block is an antecedent of the handler's label. `countAntecedentsWithTypeOf` leaps over
 * those of one run, and a loop ends a run. Without this, n references behind a `try` block of
 * n loops take n * n walks. Returns beside it how much deeper than the walk from the first a
 * walk from one of the others may get.
 */
export function countAntecedentsBelowDominatorWithTypeOf(self: Checker, walk: Pinned<Walk>, at: u32, end: u32): [usize, u32] {
  "use noinline";
  return findAntecedentsBelowDominatorWithTypeOf(self, walk, at, end) ?? [0, 0];
}

function findAntecedentsBelowDominatorWithTypeOf(self: Checker, walk: Pinned<Walk>, at: u32, end: u32): [usize, u32] | null {
  const reference = walk.reference;
  const file = reference.file;
  const root = rootKey(reference.root);
  if (
    root === 0 ||
    reference.unresolved !== 0 ||
    self.task.file !== file ||
    walk.reduced.length !== 0 ||
    self.isAutomaticType(walk.declared)
  )
    return null;
  if (self.flowMemo.runs.file !== file) self.indexFlowRuns(file);
  if (self.flowMemo.dominators.file !== file) indexFlowDominators(self, file);
  const bound = checkerBound(self, file);
  const { runs, dominators: index } = self.flowMemo;
  const end2 = Math.min(index.index.ascendingEdgesEnd.room[at], end);
  const all = bound.edges(at, (end2 - at) >>> 0);
  if (all.length === 0) return null;
  if (all.length - 1 < 1) return null;
  const edge = all[0];
  const later = subarray(all, 1);
  const start = index.index.nodes.room[edge].start;
  if (searchBy(index.index.startsOfMany.all(), x => orderOf(x, start)) instanceof ThrownUsize) return null;
  const [lastAssignment, nextAssignment]: [u32, u32] = runs.index.nodesAbout(root, reference, edge);
  const [last, next]: [u32, u32] = index.index.findTestsAndCallsAround(root, start, edge);
  const least = Math.max(last, lastAssignment);
  const next2 = Math.min(next, nextAssignment);
  let least2: u32 = least;
  let label: u32 = index.index.enclosingLoop.room[edge];
  while (label > least2) {
    const item = bound.flow[label];
    if (item.kind !== FlowKind.Loop) return null;
    const edges = bound.edges(item.start, item.len);
    let sum: u32 = label;
    for (const edge of edges) {
      if (!flowIdIsSome(edge)) continue;
      sum = Math.max(sum, edge);
    }
    const lastAssignment = runs.index.nodesAbout(root, reference, sum)[0];
    const last = index.index.findTestsAndCallsAround(root, start, sum)[0];
    if (Math.max(last, lastAssignment) > label) {
      least2 = label;
      break;
    }
    label = index.index.enclosingLoop.room[label];
  }
  let limit: u32 = next2;
  if (next2 !== 0xffffffff) {
    let label: u32 = index.index.enclosingLoop.room[next2];
    while (label > edge) {
      limit = label;
      label = index.index.enclosingLoop.room[label];
    }
  }
  const dominator = index.index.findHighestFrom(edge, least2);
  const below = index.index.below.room[dominator];
  if ((((below.last - dominator) >>> 0) + 1) >>> 0 !== below.count) return null;
  const deeper = (Math.max(below.mostInvocations - index.index.invocationsUpTo.room[edge], 0) + below.longestTurn) >>> 0;
  const count = partitionPoint(later, 0, later.length, later => later < limit && later <= below.last);
  return [count, deeper];
}

/**
 * How many invocations a walk has in progress at most between `flow` and `arrivedAt`, which
 * dominates it, and how many more at most in a turn of a loop between them.
 */
export function countInvocationsPassedBySkip(self: Checker, flow: FlowId, arrivedAt: FlowId): [u32, u32] {
  "use inline";
  const index = self.flowMemo.dominators;
  const upTo = index.index.invocationsUpTo;
  return [Math.max(upTo.room[flow] - upTo.room[arrivedAt], 0), index.index.below.room[arrivedAt].longestTurn];
}

export function skipToDominator(self: Checker, walk: Pinned<Walk>, flow: FlowId): [FlowId, u32] | null {
  "use noinline";
  const reference = walk.reference;
  const file = reference.file;
  const root = rootKey(reference.root);
  if (root === 0 || reference.unresolved !== 0 || self.task.file !== file || walk.reduced.length !== 0) return null;
  if (self.flowMemo.runs.file !== file) self.indexFlowRuns(file);
  const x = checkerBound(self, file).flow[flow];
  let upTo: u32;
  if (x.kind === FlowKind.Loop) {
    const { start, len } = x;
    const all = checkerBound(self, file).edges(start, len);
    let sum: u32 = flow;
    for (const item of all) {
      if (!flowIdIsSome(item)) continue;
      sum = Math.max(sum, item);
    }
    upTo = sum;
  } else {
    upTo = flow;
  }
  const lastAssignment = self.flowMemo.runs.index.nodesAbout(root, reference, upTo)[0];
  const isAutomatic = self.isAutomaticType(walk.declared);
  const lastChange = isAutomatic ? Math.max(lastAssignment, self.flowMemo.runs.index.lastMutationAbout(root, upTo)) : lastAssignment;
  const worthwhile = self.flowMemo.farWalk ?? WORTHWHILE_FAR_SKIP;
  if (isAutomatic && Math.max(flow - lastChange, 0) <= worthwhile) return null;
  if (self.flowMemo.dominators.file !== file) indexFlowDominators(self, file);
  const index = self.flowMemo.dominators;
  const start = index.index.nodes.room[flow].start;
  if (searchBy(index.index.startsOfMany.all(), x => orderOf(x, start)) instanceof ThrownUsize) return null;
  const accessedName = reference.path.length > 0 ? reference.path.room[0].name : null;
  let lastTest: u32;
  if (accessedName === null) {
    lastTest = index.index.findLastTestAbout(root, start, upTo);
  } else if (accessedName !== null && accessedName.kind === AccessedNameKind.Some) {
    const name = accessedName.value;
    lastTest = Math.max(
      index.index.findLastTestAboutProperty(root, 0, start, upTo),
      index.index.findLastTestAboutProperty(root, (name + 1) >>> 0, start, upTo),
    );
  } else {
    lastTest = index.index.findLastTestAboutProperty(root, 0, start, upTo);
  }
  const least = Math.max(
    Math.max(Math.max(lastChange, index.index.enclosingLoop.room[flow]), lastTest),
    index.index.findLastAboutAnything(start, upTo),
  );
  const least2 = isAutomatic ? Math.max(least, findLastCondition(self, file, start, upTo)) : least;
  const index2 = self.flowMemo.dominators;
  if (index2.index.nodes.room[flow].dominator < least2 || least2 > flow) return null;
  const least3 = Math.max(least2, findLastBusyCallBetween(self, file, start, least2, upTo));
  if (least3 > flow) return null;
  const index3 = self.flowMemo.dominators;
  if (index3.file !== file) return null;
  const arrivedAt = index3.index.findHighestFrom(flow, least3);
  const passed = (index3.index.nodes.room[flow].depth - index3.index.nodes.room[arrivedAt].depth) >>> 0;
  return arrivedAt !== flow ? [arrivedAt, passed] : null;
}

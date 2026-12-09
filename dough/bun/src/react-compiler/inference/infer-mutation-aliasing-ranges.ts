"use on demand";
"use among threads";
import { Ref, orderOf } from "../../../rust/core.ts";
import { divCeil } from "../../../rust/integers.ts";
import { type Aim, Ptr, aim, aimed } from "../../../rust/pointers.ts";
import { Records, roomyRecords } from "../../../rust/records.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { int } from "dough";
import { OfU32AndIncomingAndU32 } from "../../common/manuals.ts";
import type { Rc } from "../../model/alloc/rcs/rc.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { CompilerDiagnostic, type SourceLocation, ThrownCompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type AliasingEffect,
  AliasingEffectKind,
  type BasicBlock,
  type BlockId,
  Effect,
  type EvaluationOrder,
  type FunctionId,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  type ParamPattern,
  Place,
  type Terminal,
  TerminalKind,
  cloneAliasingEffect,
  evaluationOrderCmp,
  getEffectsOfTerminal,
  isJsxType,
  isPrimitiveType,
  paramPatternPlace,
  paramPatternPlaceMut,
  terminalEvaluationOrder,
} from "../hir/index.ts";
import { ValueKind, ValueReason } from "../hir/type-config.ts";
import { forEachInstructionValueLvalueMut, forEachInstructionValueOperandMut, forEachTerminalOperandMut } from "../hir/visitors.ts";

class ToAliasesOfNode extends Ptr<List> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): List {
    return this.it.aliases;
  }

  set(x: List): void {
    this.it.aliases = x;
  }
}

class ToCapturesOfNode extends Ptr<List> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): List {
    return this.it.captures;
  }

  set(x: List): void {
    this.it.captures = x;
  }
}

class ToCreatedFromOfNode extends Ptr<List> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): List {
    return this.it.createdFrom;
  }

  set(x: List): void {
    this.it.createdFrom = x;
  }
}

class ToLocalOfNode extends Ptr<MutationInfo | null> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): MutationInfo | null {
    return this.it.local;
  }

  set(x: MutationInfo | null): void {
    this.it.local = x;
  }
}

class ToMaybeAliasesOfNode extends Ptr<List> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): List {
    return this.it.maybeAliases;
  }

  set(x: List): void {
    this.it.maybeAliases = x;
  }
}

class ToTransitiveOfNode extends Ptr<MutationInfo | null> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): MutationInfo | null {
    return this.it.transitive;
  }

  set(x: MutationInfo | null): void {
    this.it.transitive = x;
  }
}

export function incomingEq(self: Incoming, other: Incoming): boolean {
  return self === other;
}

function mutationKindCmp(self: MutationKind, other: MutationKind): int {
  return orderOf(self, other);
}

const enum MutationKind {
  Conditional = 1,
  Definite,
}

const enum EdgeKind {
  Capture,
  Alias,
  MaybeAlias,
}

export function incomingHash_55(self: Incoming, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/**
 * The lists of a node that hold where its value comes from. Each has a node once, with the index
 * of the first edge from it.
 */
export const enum Incoming {
  CreatedFrom,
  Captures,
  Aliases,
  MaybeAliases,
}

/** An item of a `List`. */
class Link implements Value {
  constructor(
    readonly index: u32,
    readonly node: u32,
    readonly kind: EdgeKind,
    readonly next: u32,
  ) {}

  withNext(value: u32): Link {
    "use inline";
    return new Link(this.index, this.node, this.kind, /* next */ value);
  }
}

/** A list, in the order of insertion, whose items are in `AliasingState.links`. */
class List implements Value {
  constructor(
    readonly first: u32,
    readonly last: u32,
  ) {}

  withFirst(value: u32): List {
    "use inline";
    return new List(value, this.last);
  }

  withLast(value: u32): List {
    "use inline";
    return new List(this.first, value);
  }

  push(links: Pinned<Vec<Link>>, index: u32, node: u32, kind: EdgeKind): List {
    let self: List = this;
    const at = links.length;
    links.push(new Link(index, node, kind, /* next */ LIST_NONE));
    const at2 = self.last;
    if (at2 < links.length) links.room[at2] = links.room[at2].withNext(at);
    else self = self.withFirst(at);
    self = self.withLast(at);
    return self;
  }
}

/** Past the end of any `links`. */
const LIST_NONE: u32 = 0xffffffff;

const LIST_EMPTY: List = new List(LIST_NONE, LIST_NONE);

/**
 * A table by identifier. A function expression has a few stretches of the identifiers of its
 * component, so there are only the pages that were written to.
 */
class ByIdentifier<T> implements Value {
  constructor(
    /** Which of the pages in `entries` it is, counted from one. Zero: none. */
    readonly pages: Inline<Pinned<Vec<u32>>>,
    readonly entries: Inline<Pinned<Vec<T>>>,
    readonly empty: T,
  ) {}

  static new<T>(identifiers: usize, empty: T): ByIdentifier<T> {
    "use inline";
    return new ByIdentifier<T>(vecOf(filled(divCeil(identifiers, 32), 0)), new Vec<T>(), empty);
  }

  get(this: Pinned<ByIdentifier<T>>, id: IdentifierId): T {
    "use inline";
    const page = this.pages.room[Math.trunc(id / 32)];
    if (page === 0) return this.empty;
    return this.entries.room[(page - 1) * 32 + (id % 32)];
  }
}

class MutationInfo implements Value {
  constructor(
    readonly kind: MutationKind,
    readonly loc: SourceLocation | null,
  ) {}
}

const enum NodeValueKind {
  /** Something was created from the identifier, which has no node, or none yet. */
  Missing,
  Object,
  Phi,
  Function,
}
type NodeValue =
  | { readonly kind: NodeValueKind.Missing }
  | { readonly kind: NodeValueKind.Object }
  | { readonly kind: NodeValueKind.Phi }
  | { readonly kind: NodeValueKind.Function; readonly functionId: FunctionId };

class Node implements Value {
  constructor(
    public id: IdentifierId,
    /** Of this node alone: another node made for the same identifier has another. */
    public serial: u32,
    public createdFrom: List,
    public captures: List,
    public aliases: List,
    public maybeAliases: List,
    public edges: List,
    public transitive: MutationInfo | null,
    public local: MutationInfo | null,
    public lastMutated: u32,
    public mutationReason: true | null,
    public value: NodeValue,
    /** The last walk that came here and the kind that it came with: see `AliasingState.arrival`. */
    public arrival: u32,
  ) {}

  moved(): Node {
    return new Node(
      this.id,
      this.serial,
      this.createdFrom,
      this.captures,
      this.aliases,
      this.maybeAliases,
      this.edges,
      this.transitive,
      this.local,
      this.lastMutated,
      this.mutationReason,
      this.value,
      this.arrival,
    );
  }

  become(this: Pinned<Node>, other: Node): void {
    this.id = other.id;
    this.serial = other.serial;
    this.createdFrom = other.createdFrom;
    this.captures = other.captures;
    this.aliases = other.aliases;
    this.maybeAliases = other.maybeAliases;
    this.edges = other.edges;
    this.transitive = other.transitive;
    this.local = other.local;
    this.lastMutated = other.lastMutated;
    this.mutationReason = other.mutationReason;
    this.value = other.value;
    this.arrival = other.arrival;
  }
}

const enum Direction {
  Backwards,
  Forwards,
}

class QueueEntry implements Value {
  constructor(
    readonly place: u32,
    readonly transitive: boolean,
    readonly direction: Direction,
    readonly kind: MutationKind,
  ) {}
}

class AliasingState implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<Node>>>,
    /** Where the node of an identifier is, counted from one. Zero: nowhere. */
    readonly nodeOf: Inline<Pinned<ByIdentifier<u32>>>,
    readonly links: Inline<Pinned<Vec<Link>>>,
    /** What is in the incoming lists that are too long to look through. */
    readonly longLists: Inline<Pinned<HashSet<[u32, Incoming, u32], typeof OfU32AndIncomingAndU32>>>,
    public serials: u32,
    public walks: u32,
    readonly queue: Inline<Pinned<Vec<QueueEntry>>>,
    /**
     * Whether a transitive walk that no index holds back goes along every edge both ways,
     * however it came to the node: there is no phi, and each edge is still in the lists of both
     * its ends.
     */
    public isSymmetric: boolean,
  ) {}

  static new(identifiers: usize, instructions: usize): AliasingState {
    "use inline";
    return new AliasingState(
      /* nodes */ roomyRecords<Node>(instructions),
      /* nodeOf */ ByIdentifier.new<u32>(identifiers, 0),
      /* links */ roomy<Link>(instructions * 2),
      /* longLists */ HashSet.default2(OfU32AndIncomingAndU32),
      /* serials */ 0,
      /* walks */ 0,
      new Vec<QueueEntry>(),
      /* isSymmetric */ true,
    );
  }

  create(this: Pinned<AliasingState>, id: IdentifierId, value: NodeValue): u32 {
    this.serials = (this.serials + 1) >>> 0;
    if (value.kind === NodeValueKind.Phi || value.kind === NodeValueKind.Missing) this.isSymmetric = false;
    const node = pinned(
      new Node(
        id,
        this.serials,
        /* createdFrom */ LIST_EMPTY,
        /* captures */ LIST_EMPTY,
        /* aliases */ LIST_EMPTY,
        /* maybeAliases */ LIST_EMPTY,
        /* edges */ LIST_EMPTY,
        /* transitive */ null,
        /* local */ null,
        /* lastMutated */ 0,
        /* mutationReason */ null,
        value,
        /* arrival */ 0,
      ),
    );
    const at = Math.trunc(id / 32);
    if (this.nodeOf.pages.room[at] === 0) {
      const len = this.nodeOf.entries.length + 32;
      this.nodeOf.entries.resize(len, this.nodeOf.empty);
      this.nodeOf.pages.room[at] = Math.trunc(len / 32);
    }
    const at2 = (this.nodeOf.pages.room[at] - 1) * 32 + (id % 32);
    if (this.nodeOf.entries.room[at2] === 0) {
      this.nodes.push(node);
      this.nodeOf.entries.room[at2] = this.nodes.length;
    } else {
      this.nodes.room[this.nodeOf.entries.room[at2] - 1].become(node);
      this.isSymmetric = false;
    }
    return (this.nodeOf.entries.room[at2] - 1) >>> 0;
  }

  at(this: Pinned<AliasingState>, id: IdentifierId): u32 | null {
    const x = this.nodeOf.get(id);
    if (x < 1) return null;
    const at = x - 1;
    const isMissing = this.nodes.room[at].value.kind === NodeValueKind.Missing;
    return !isMissing ? at : null;
  }

  node(this: Pinned<AliasingState>, id: IdentifierId): Pinned<Node> | null {
    "use inline";
    const x = this.at(id);
    if (x === null) return null;
    return this.nodes.room[x];
  }

  /** `from` goes into a list of `into`, if it is not in the list. */
  addIncoming(this: Pinned<AliasingState>, which: Incoming, index: u32, from: u32, into: u32): void {
    const node = this.nodes.room[into];
    let list: Aim<List>;
    switch (which) {
      case Incoming.CreatedFrom:
        list = new ToCreatedFromOfNode(node);
        break;
      case Incoming.Captures:
        list = new ToCapturesOfNode(node);
        break;
      case Incoming.Aliases:
        list = new ToAliasesOfNode(node);
        break;
      default:
        list = new ToMaybeAliasesOfNode(node);
        break;
    }
    let len: usize = 0;
    let at: u32 = aimed<List>(list).first;
    const next = (): Link | null => {
      const at2 = at;
      if (at2 >= this.links.length) return null;
      const link = this.links.room[at2];
      at = link.next;
      return link;
    };
    const most = SHORT + 1;
    let count = 0;
    while (count < most) {
      const link = next();
      if (link === null) break;
      count++;
      if (link.node === from) return;
      len++;
    }
    if (len >= SHORT) {
      if (len === SHORT) {
        let at: u32 = aimed<List>(list).first;
        const next = (): Link | null => {
          const at2 = at;
          if (at2 >= this.links.length) return null;
          const link = this.links.room[at2];
          at = link.next;
          return link;
        };
        for (let value = next(); value !== null; value = next()) {
          const serial = node.serial;
          const value2 = value.node;
          this.longLists.insert([serial, which, value2]);
        }
      }
      if (!this.longLists.insert([node.serial, which, from])) return;
    }
    const ref = new Ref<List>(aimed(list));
    ref.value = ref.value.push(this.links, index, from, EdgeKind.Alias);
    aim<List>(list, ref.value);
  }

  createFrom(this: Pinned<AliasingState>, index: u32, from: IdentifierId, into: IdentifierId): void {
    const into2 = this.create(into, { kind: NodeValueKind.Object });
    const from2 = this.at(from);
    let from3: u32;
    if (from2 !== null) {
      this.nodes.room[from2].edges = this.nodes.room[from2].edges.push(this.links, index, into2, EdgeKind.Alias);
      from3 = from2;
    } else {
      const x = this.nodeOf.get(from);
      if (x >= 1) {
        const missing = x - 1;
        from3 = missing;
      } else {
        from3 = this.create(from, { kind: NodeValueKind.Missing });
      }
    }
    this.addIncoming(Incoming.CreatedFrom, index, from3, into2);
  }

  connect(this: Pinned<AliasingState>, kind: EdgeKind, which: Incoming, index: u32, from: IdentifierId, into: IdentifierId): void {
    const from2 = this.at(from);
    const into2 = this.at(into);
    if (!(from2 !== null && into2 !== null)) return;
    this.nodes.room[from2].edges = this.nodes.room[from2].edges.push(this.links, index, into2, kind);
    this.addIncoming(which, index, from2, into2);
  }

  capture(this: Pinned<AliasingState>, index: u32, from: IdentifierId, into: IdentifierId): void {
    this.connect(EdgeKind.Capture, Incoming.Captures, index, from, into);
  }

  assign(this: Pinned<AliasingState>, index: u32, from: IdentifierId, into: IdentifierId): void {
    this.connect(EdgeKind.Alias, Incoming.Aliases, index, from, into);
  }

  maybeAlias(this: Pinned<AliasingState>, index: u32, from: IdentifierId, into: IdentifierId): void {
    this.connect(EdgeKind.MaybeAlias, Incoming.MaybeAliases, index, from, into);
  }

  isMutated(this: Pinned<AliasingState>, id: IdentifierId): boolean {
    const node = this.node(id);
    return node !== null && (node.local !== null || node.transitive !== null);
  }

  /**
   * What `Node.arrival` is not less than if the walk at hand has come to the node with this kind
   * or a stronger one.
   */
  arrival(this: Pinned<AliasingState>, kind: MutationKind): u32 {
    "use inline";
    return ((this.walks << 2) | kind) >>> 0;
  }

  render(this: Pinned<AliasingState>, index: u32, start: IdentifierId, env: Pinned<Environment>): void {
    const start2 = this.at(start);
    if (start2 === null) return;
    this.walks = (this.walks + 1) >>> 0;
    const arrival = this.arrival(MutationKind.Definite);
    const queue = pinned(vecOf<u32>([start2]));
    while (queue.length > 0) {
      const current = queue.pop();
      const node = this.nodes.room[current];
      if (node.arrival >= arrival) continue;
      node.arrival = arrival;
      if (node.transitive !== null || node.local !== null) continue;
      const x = node.value;
      switch (x.kind) {
        case NodeValueKind.Missing:
          continue;
        case NodeValueKind.Function:
          appendFunctionErrors(env, x.functionId);
          break;
        case NodeValueKind.Object:
        case NodeValueKind.Phi:
          break;
      }
      const all: Lasting<List[]> = [node.createdFrom, node.aliases, node.captures];
      for (const list of all) {
        let at: u32 = list.first;
        const next = (): Link | null => {
          const at2 = at;
          if (at2 >= this.links.length) return null;
          const link = this.links.room[at2];
          at = link.next;
          return link;
        };
        for (let link = next(); link !== null; link = next()) {
          if (link.index >= index) continue;
          queue.push(link.node);
        }
      }
    }
  }

  mutate(
    this: Pinned<AliasingState>,
    index: u32,
    start: IdentifierId,
    end: EvaluationOrder | null,
    transitive: boolean,
    startKind: MutationKind,
    loc: SourceLocation | null,
    reason: true | null,
    env: Pinned<Environment>,
    shouldRecordErrors: boolean,
  ): void {
    const start2 = this.at(start);
    if (start2 === null) return;
    this.walks = (this.walks + 1) >>> 0;
    const queue = pinned(this.queue.taken());
    queue.push(new QueueEntry(/* place */ start2, transitive, Direction.Backwards, startKind));
    while (queue.length > 0) {
      const entry = queue.pop();
      const arrival = this.arrival(entry.kind);
      const conditionalArrival = this.arrival(MutationKind.Conditional);
      const at = entry.place;
      const node = this.nodes.room[at];
      if (node.arrival >= arrival || node.value.kind === NodeValueKind.Missing) continue;
      node.arrival = arrival;
      if (node.mutationReason === null) node.mutationReason = reason;
      node.lastMutated = Math.max(node.lastMutated, index);
      if (end !== null) {
        const at = node.id;
        const ident = env.identifiers.room[at];
        ident.mutableRange.end = Math.max(ident.mutableRange.end, end);
      }
      const x = node.value as NodeValue;
      if (x.kind === NodeValueKind.Function) {
        const functionId = x.functionId;
        if (node.transitive === null && node.local === null && shouldRecordErrors) appendFunctionErrors(env, functionId);
      }
      const info: Aim<MutationInfo | null> = entry.transitive ? new ToTransitiveOfNode(node) : new ToLocalOfNode(node);
      const mutationInfo: MutationInfo | null = aimed(info);
      if (mutationInfo === null || mutationKindCmp(mutationInfo.kind, entry.kind) < 0)
        aim<MutationInfo | null>(info, new MutationInfo(entry.kind, loc));
      const nodeIsPhi = (node.value as NodeValue).kind === NodeValueKind.Phi;
      const { edges, createdFrom, aliases, maybeAliases, captures } = node;
      // A node that the walk has come to with the kind is passed over when its turn comes.
      const nodes = this.nodes;
      // Forward edges: Capture a -> b, Alias a -> b: mutate(a) => mutate(b)
      let edgesAt: u32 = edges.first;
      const next = (): Link | null => {
        const at = edgesAt;
        if (at >= this.links.length) return null;
        const link = this.links.room[at];
        edgesAt = link.next;
        return link;
      };
      for (let edge = next(); edge !== null; edge = next()) {
        if (edge.index >= index) break;
        // MaybeAlias edges downgrade to conditional mutation
        let kind: MutationKind;
        let arrival2: u32;
        if (edge.kind === EdgeKind.MaybeAlias) {
          kind = MutationKind.Conditional;
          arrival2 = conditionalArrival;
        } else {
          kind = entry.kind;
          arrival2 = arrival;
        }
        const entry2 = new QueueEntry(/* place */ edge.node, entry.transitive, Direction.Forwards, kind);
        if (nodes.room[entry2.place].arrival < arrival2) queue.push(entry2);
      }
      let createdFromAt: u32 = createdFrom.first;
      const next2 = (): Link | null => {
        const at = createdFromAt;
        if (at >= this.links.length) return null;
        const link = this.links.room[at];
        createdFromAt = link.next;
        return link;
      };
      for (let alias = next2(); alias !== null; alias = next2()) {
        if (alias.index >= index) continue;
        const entry2 = new QueueEntry(/* place */ alias.node, /* transitive */ true, Direction.Backwards, entry.kind);
        if (nodes.room[entry2.place].arrival < arrival) queue.push(entry2);
      }
      if (entry.direction === Direction.Backwards || !nodeIsPhi) {
        // Backward alias edges
        let at: u32 = aliases.first;
        const next = (): Link | null => {
          const at2 = at;
          if (at2 >= this.links.length) return null;
          const link = this.links.room[at2];
          at = link.next;
          return link;
        };
        for (let alias = next(); alias !== null; alias = next()) {
          if (alias.index >= index) continue;
          const entry2 = new QueueEntry(/* place */ alias.node, entry.transitive, Direction.Backwards, entry.kind);
          if (nodes.room[entry2.place].arrival < arrival) queue.push(entry2);
        }
        // MaybeAlias backward edges (downgrade to conditional)
        let maybeAliasesAt: u32 = maybeAliases.first;
        const next2 = (): Link | null => {
          const at10 = maybeAliasesAt;
          if (at10 >= this.links.length) return null;
          const link = this.links.room[at10];
          maybeAliasesAt = link.next;
          return link;
        };
        for (let alias = next2(); alias !== null; alias = next2()) {
          if (alias.index >= index) continue;
          const entry2 = new QueueEntry(/* place */ alias.node, entry.transitive, Direction.Backwards, MutationKind.Conditional);
          if (nodes.room[entry2.place].arrival < conditionalArrival) queue.push(entry2);
        }
      }
      // Only transitive mutations affect captures backward
      if (entry.transitive) {
        let at: u32 = captures.first;
        const next = (): Link | null => {
          const at2 = at;
          if (at2 >= this.links.length) return null;
          const link = this.links.room[at2];
          at = link.next;
          return link;
        };
        for (let capture = next(); capture !== null; capture = next()) {
          if (capture.index >= index) continue;
          const entry2 = new QueueEntry(/* place */ capture.node, entry.transitive, Direction.Backwards, entry.kind);
          if (nodes.room[entry2.place].arrival < arrival) queue.push(entry2);
        }
      }
    }
    this.queue.become(queue);
  }
}

const SHORT: usize = 8;

/** The legacy effect of each place of the instruction at hand. */
class OperandEffects implements Value {
  constructor(
    public instruction: u32,
    /** The instruction that the effect is of, and the effect. */
    readonly effects: Inline<Pinned<ByIdentifier<[u32, Effect]>>>,
  ) {}

  static new(identifiers: usize): OperandEffects {
    "use inline";
    return new OperandEffects(0, ByIdentifier.new<[u32, Effect]>(identifiers, [0, Effect.Unknown]));
  }

  nextInstruction(this: Pinned<OperandEffects>): void {
    this.instruction = (this.instruction + 1) >>> 0;
  }

  insert(this: Pinned<OperandEffects>, id: IdentifierId, effect: Effect): void {
    const next = this.instruction;
    const at = Math.trunc(id / 32);
    if (this.effects.pages.room[at] === 0) {
      const len = this.effects.entries.length + 32;
      this.effects.entries.resize(len, this.effects.empty);
      this.effects.pages.room[at] = Math.trunc(len / 32);
    }
    const at2 = (this.effects.pages.room[at] - 1) * 32 + (id % 32);
    this.effects.entries.room[at2] = [next, effect];
  }

  get(this: Pinned<OperandEffects>, id: IdentifierId): Effect | null {
    const [instruction, effect]: [u32, Effect] = this.effects.get(id);
    return instruction === this.instruction ? effect : null;
  }
}

/** A value that no mutation has given a range has the range of the instruction that makes it. */
function startRangeAt(ident: Pinned<Identifier>, evalOrder: EvaluationOrder): void {
  "use inline";
  if (ident.mutableRange.start === 0) ident.mutableRange.start = evalOrder;
  if (ident.mutableRange.end === 0) ident.mutableRange.end = Math.max((evalOrder + 1) >>> 0, ident.mutableRange.end);
}

function appendFunctionErrors(env: Pinned<Environment>, functionId: FunctionId): void {
  const func = env.functions.room[functionId];
  const effects = func.aliasingEffects;
  if (effects !== null) {
    // Collect errors first to avoid borrow conflict
    const all = effects.all();
    const errors = pinned(new Records<CompilerDiagnostic>());
    for (const item of all) {
      const compilerDiagnostic: Pinned<CompilerDiagnostic> | null =
        item.kind === AliasingEffectKind.Impure ||
        item.kind === AliasingEffectKind.MutateFrozen ||
        item.kind === AliasingEffectKind.MutateGlobal
          ? item.error.it.value.clone()
          : null;
      if (compilerDiagnostic === null) continue;
      errors.push(compilerDiagnostic);
    }
    for (const error of errors.all()) env.recordDiagnostic(error);
  }
}

/**
 * Infers mutable ranges for identifiers and populates Place effects.
 *
 * Returns the externally-visible effects of the function (mutations of
 * params/context-vars, aliasing between params/context-vars/return).
 *
 * Corresponds to TS `inferMutationAliasingRanges(fn, {isFunctionExpression})`.
 */
export function inferMutationAliasingRanges(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  isFunctionExpression: boolean,
): Vec<AliasingEffect> {
  const functionEffects = pinned(new Vec<AliasingEffect>());
  // =========================================================================
  // Part 1: Build data flow graph and infer mutable ranges
  // =========================================================================
  const state = pinned(AliasingState.new(env.identifiers.length, func.instructions.length));
  const pendingPhis = pinned(IdMap.new<Pinned<Vec<PendingPhiOperand>>>());
  const mutations = pinned(new Records<PendingMutation>());
  const renders = pinned(new Vec<PendingRender>());
  let index: u32 = 0;
  const shouldRecordErrors = !isFunctionExpression && env.enableValidations();
  // Create nodes for params, context vars, and return
  for (const param of func.params.all()) state.create(paramPatternPlace(param).identifier, { kind: NodeValueKind.Object });
  for (const item of func.context.all()) state.create(item.identifier, { kind: NodeValueKind.Object });
  state.create(func.returns.identifier, { kind: NodeValueKind.Object });
  const seenBlocks = pinned(IdBitSet.new<BlockId>());
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = keys[i];
    const block = entriesValues[i];
    // Process phis
    for (const phi of block.phis.all()) {
      state.create(phi.place.identifier, { kind: NodeValueKind.Phi });
      const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const count = Math.min(keys.length, entriesValues.length);
      for (let i2 = 0; i2 < count; i2++) {
        const pred = keys[i2];
        const operand = entriesValues[i2];
        if (!seenBlocks.contains(pred)) {
          pendingPhis
            .entry(pred)
            .orDefault()
            .push(new PendingPhiOperand(operand.identifier, phi.place.identifier, index));
          index = (index + 1) >>> 0;
        } else {
          state.assign(index, operand.identifier, phi.place.identifier);
          index = (index + 1) >>> 0;
        }
      }
    }
    seenBlocks.insert(blockId);
    // Process instruction effects
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const { id: instrEvalOrder, effects } = instr;
      if (effects === null) continue;
      for (const effect of effects.all()) {
        // Other effects (Freeze, ImmutableCapture, Apply) are no-ops here
        let value: Pinned<Place>;
        let error: Pinned<Rc<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>>;
        arm2: {
          switch (effect.kind) {
            case AliasingEffectKind.Create:
              state.create(effect.into.identifier, { kind: NodeValueKind.Object });
              continue;
            case AliasingEffectKind.CreateFunction: {
              const { into, functionId } = effect;
              state.create(into.identifier, { kind: NodeValueKind.Function, functionId });
              continue;
            }
            case AliasingEffectKind.CreateFrom: {
              const { from, into } = effect;
              state.createFrom(index, from.identifier, into.identifier);
              index = (index + 1) >>> 0;
              continue;
            }
            case AliasingEffectKind.Assign: {
              const { from, into } = effect;
              if (state.at(into.identifier) === null) state.create(into.identifier, { kind: NodeValueKind.Object });
              state.assign(index, from.identifier, into.identifier);
              index = (index + 1) >>> 0;
              continue;
            }
            case AliasingEffectKind.Alias: {
              const { from, into } = effect;
              state.assign(index, from.identifier, into.identifier);
              index = (index + 1) >>> 0;
              continue;
            }
            case AliasingEffectKind.MaybeAlias: {
              const { from, into } = effect;
              state.maybeAlias(index, from.identifier, into.identifier);
              index = (index + 1) >>> 0;
              continue;
            }
            case AliasingEffectKind.Capture: {
              const { from, into } = effect;
              state.capture(index, from.identifier, into.identifier);
              index = (index + 1) >>> 0;
              continue;
            }
            case AliasingEffectKind.MutateTransitive:
              value = effect.value;
              break;
            case AliasingEffectKind.MutateTransitiveConditionally:
              value = effect.value;
              break;
            case AliasingEffectKind.Mutate: {
              const { value, reason } = effect;
              mutations.push(
                new PendingMutation(
                  index,
                  /* id */ instrEvalOrder,
                  /* transitive */ false,
                  MutationKind.Definite,
                  /* place */ value.identifier,
                  value.loc,
                  reason,
                ),
              );
              index = (index + 1) >>> 0;
              continue;
            }
            case AliasingEffectKind.MutateConditionally: {
              const value = effect.value;
              mutations.push(
                new PendingMutation(
                  index,
                  /* id */ instrEvalOrder,
                  /* transitive */ false,
                  MutationKind.Conditional,
                  /* place */ value.identifier,
                  value.loc,
                  /* reason */ null,
                ),
              );
              index = (index + 1) >>> 0;
              continue;
            }
            case AliasingEffectKind.MutateFrozen:
              error = effect.error;
              break arm2;
            case AliasingEffectKind.MutateGlobal:
              error = effect.error;
              break arm2;
            case AliasingEffectKind.Impure:
              error = effect.error;
              break arm2;
            case AliasingEffectKind.Render: {
              const place = effect.place;
              renders.push(new PendingRender(index, place.identifier));
              index = (index + 1) >>> 0;
              functionEffects.push(cloneAliasingEffect(effect));
              continue;
            }
            default:
              continue;
          }
          const isTransitiveConditional = (effect as AliasingEffect).kind === AliasingEffectKind.MutateTransitiveConditionally;
          mutations.push(
            new PendingMutation(
              index,
              /* id */ instrEvalOrder,
              /* transitive */ true,
              isTransitiveConditional ? MutationKind.Conditional : MutationKind.Definite,
              /* place */ value.identifier,
              value.loc,
              /* reason */ null,
            ),
          );
          index = (index + 1) >>> 0;
          continue;
        }
        if (shouldRecordErrors) env.recordDiagnostic(error.it.value.clone());
        functionEffects.push(cloneAliasingEffect(effect));
      }
    }
    // Process pending phis for this block
    const blockPhis = pendingPhis.swapRemove(blockId);
    if (blockPhis !== null) {
      for (const pending of blockPhis.all()) state.assign(pending.index, pending.from, pending.into);
    }
    // Handle return terminal
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return) {
      const value = terminal.value;
      state.assign(index, value.identifier, func.returns.identifier);
      index = (index + 1) >>> 0;
    }
    // Handle terminal effects (MaybeThrow and Return)
    if (
      (terminal.kind === TerminalKind.MaybeThrow && terminal.effects !== null) ||
      (terminal.kind === TerminalKind.Return && terminal.effects !== null)
    ) {
      const effects = getEffectsOfTerminal(terminal)!;
      for (const effect of effects.all()) {
        // Expected for MaybeThrow terminals, skip
        // TS: CompilerError.invariant(effect.kind === 'Freeze', ...)
        // We skip non-Alias, non-Freeze effects
        if (effect.kind === AliasingEffectKind.Alias) {
          const { from, into } = effect;
          state.assign(index, from.identifier, into.identifier);
          index = (index + 1) >>> 0;
        } else if (effect.kind === AliasingEffectKind.Freeze) {
        }
      }
    }
  }
  // Process mutations
  for (const mutation of mutations.all()) {
    state.mutate(
      mutation.index,
      mutation.place,
      (mutation.id + 1) >>> 0,
      mutation.transitive,
      mutation.kind,
      mutation.loc,
      mutation.reason,
      env,
      shouldRecordErrors,
    );
  }
  // Process renders
  if (shouldRecordErrors) {
    for (const render of renders.all()) state.render(render.index, render.place, env);
  }
  // Collect function effects for context vars and params
  // NOTE: TS iterates [...fn.context, ...fn.params] — context first, then params
  for (const item of func.context.all()) collectParamEffects(state, item, functionEffects);
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    collectParamEffects(state, place, functionEffects);
  }
  // Set effect on mutated params/context vars
  const paramPatterns = func.params.all();
  for (let i = 0; i < paramPatterns.length; i++) {
    const ref = new Ref<ParamPattern>(paramPatterns[i]);
    const place2 = paramPatternPlaceMut(ref);
    paramPatterns[i] = ref.value;
    if (state.isMutated(place2.identifier)) place2.effect = Effect.Capture as Effect;
  }
  for (const item of func.context.all()) if (state.isMutated(item.identifier)) item.effect = Effect.Capture as Effect;
  // =========================================================================
  // Part 2: Add legacy operand-specific effects based on instruction effects
  //         and mutable ranges. Also fix up mutable range start values.
  // =========================================================================
  const operandEffects = pinned(OperandEffects.new(env.identifiers.length));
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    // Process phis
    if (block.phis.length !== 0) {
      const firstInstrId =
        block.instructions.length > 0 ? func.instructions.room[block.instructions.room[0]].id : terminalEvaluationOrder(block.terminal);
      for (const phi of block.phis.all()) {
        const at = phi.place.identifier;
        const ident = env.identifiers.room[at];
        const isMutatedAfterCreation = evaluationOrderCmp(ident.mutableRange.end, firstInstrId) > 0;
        phi.place.effect = Effect.Store;
        for (const item of phi.operands.valuesMut<Pinned<Place>, Records<Place>, Place>()) {
          item.effect = isMutatedAfterCreation ? Effect.Capture : Effect.Read;
        }
        if (isMutatedAfterCreation && ident.mutableRange.start === 0) ident.mutableRange.start = Math.max(firstInstrId - 1, 0);
      }
    }
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const evalOrder = instr.id;
      // Set lvalue effect to ConditionallyMutate and fix up mutable range
      // This covers the top-level lvalue
      startRangeAt(env.identifiers.room[instr.lvalue.identifier], evalOrder);
      instr.lvalue.effect = Effect.ConditionallyMutate;
      // Also handle value-level lvalues (DeclareLocal, StoreLocal, etc.)
      const ref = new Ref<InstructionValue>(instr.value);
      forEachInstructionValueLvalueMut(ref, place => {
        startRangeAt(env.identifiers.room[place.identifier], evalOrder);
        place.effect = Effect.ConditionallyMutate;
      });
      instr.value = ref.value;
      const effects = instr.effects;
      if (effects === null) {
        // Set operand effects to Read
        const ref = new Ref<InstructionValue>(instr.value);
        forEachInstructionValueOperandMut(ref, place => {
          place.effect = Effect.Read;
        });
        instr.value = ref.value;
        continue;
      }
      // Compute operand effects from instruction effects
      operandEffects.nextInstruction();
      for (const effect of effects.all()) {
        // no-op, Read is the default
        // no-op
        let from: Pinned<Place>;
        let into: Pinned<Place>;
        let value: Pinned<Place>;
        arm2: {
          switch (effect.kind) {
            case AliasingEffectKind.Assign: {
              const { from: from2, into: into2 } = effect;
              from = from2;
              into = into2;
              break;
            }
            case AliasingEffectKind.Alias: {
              const { from: from2, into: into2 } = effect;
              from = from2;
              into = into2;
              break;
            }
            case AliasingEffectKind.Capture: {
              const { from: from2, into: into2 } = effect;
              from = from2;
              into = into2;
              break;
            }
            case AliasingEffectKind.CreateFrom: {
              const { from: from2, into: into2 } = effect;
              from = from2;
              into = into2;
              break;
            }
            case AliasingEffectKind.MaybeAlias: {
              const { from: from2, into: into2 } = effect;
              from = from2;
              into = into2;
              break;
            }
            case AliasingEffectKind.CreateFunction:
            case AliasingEffectKind.Create:
              continue;
            case AliasingEffectKind.Mutate:
              // no-op
              operandEffects.insert(effect.value.identifier, Effect.Store);
              continue;
            case AliasingEffectKind.Apply:
              throw new ThrownCompilerDiagnostic(
                CompilerDiagnostic.from(
                  coldInvariant("[AnalyzeFunctions] Expected Apply effects to be replaced with more precise effects", null, null),
                ),
              );
            case AliasingEffectKind.MutateTransitive:
              value = effect.value;
              break arm2;
            case AliasingEffectKind.MutateConditionally:
              value = effect.value;
              break arm2;
            case AliasingEffectKind.MutateTransitiveConditionally:
              value = effect.value;
              break arm2;
            case AliasingEffectKind.Freeze:
              operandEffects.insert(effect.value.identifier, Effect.Freeze);
              continue;
            case AliasingEffectKind.ImmutableCapture:
            case AliasingEffectKind.Impure:
            case AliasingEffectKind.Render:
            case AliasingEffectKind.MutateFrozen:
            case AliasingEffectKind.MutateGlobal:
              continue;
          }
          const isMutatedOrReassigned = evaluationOrderCmp(env.identifiers.room[into.identifier].mutableRange.end, evalOrder) > 0;
          if (isMutatedOrReassigned) {
            operandEffects.insert(from.identifier, Effect.Capture);
            operandEffects.insert(into.identifier, Effect.Store);
          } else {
            operandEffects.insert(from.identifier, Effect.Read);
            operandEffects.insert(into.identifier, Effect.Store);
          }
          continue;
        }
        operandEffects.insert(value.identifier, Effect.ConditionallyMutate);
      }
      // Apply operand effects to top-level lvalue
      const effect = operandEffects.get(instr.lvalue.identifier);
      if (effect !== null) instr.lvalue.effect = effect;
      // Apply operand effects to value-level lvalues
      const ref2 = new Ref<InstructionValue>(instr.value);
      forEachInstructionValueLvalueMut(ref2, place => {
        const effect = operandEffects.get(place.identifier);
        if (effect !== null) {
          place.effect = effect;
          return;
        }
      });
      instr.value = ref2.value;
      const ref3 = new Ref<InstructionValue>(instr.value);
      forEachInstructionValueOperandMut(ref3, place => {
        "use noinline";
        const identifiers = env.identifiers.all();
        const ident = identifiers[place.identifier];
        if (evaluationOrderCmp(ident.mutableRange.end, evalOrder) > 0 && ident.mutableRange.start === 0)
          ident.mutableRange.start = evalOrder;
        place.effect = operandEffects.get(place.identifier) ?? Effect.Read;
      });
      instr.value = ref3.value;
      // FunctionExpression/ObjectMethod context variables are operands that
      // require env access (they live in env.functions[func_id].context).
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const loweredFunc = x.loweredFunc;
        for (const item of env.functions.room[loweredFunc.func].context.all()) {
          const identifiers = env.identifiers.all();
          // Apply operand effects to value operands and fix up mutable ranges
          // Fix up mutable range start
          const ident = identifiers[item.identifier];
          if (evaluationOrderCmp(ident.mutableRange.end, evalOrder) > 0 && ident.mutableRange.start === 0)
            ident.mutableRange.start = evalOrder;
          // Apply effect
          item.effect = operandEffects.get(item.identifier) ?? Effect.Read;
        }
      }
      // Handle StoreContext case: extend rvalue range if needed
      const instrX = instr.value;
      if (instrX.kind === InstructionValueKind.StoreContext) {
        const at = instrX.value.identifier;
        const range = env.identifiers.room[at].mutableRange;
        if (evaluationOrderCmp(range.end, evalOrder) <= 0) range.end = (evalOrder + 1) >>> 0;
      }
    }
    // Set terminal operand effects
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return) {
      terminal.value.effect = isFunctionExpression ? Effect.Read : Effect.Freeze;
    } else {
      const ref = new Ref<Terminal>(block.terminal);
      forEachTerminalOperandMut(ref, place => {
        place.effect = Effect.Read;
      });
      block.terminal = ref.value;
    }
  }
  // =========================================================================
  // Part 3: Finish populating the externally visible effects
  // =========================================================================
  const returnsId = func.returns.identifier;
  const returnsTypeId = env.identifiers.room[returnsId].type_;
  const returnsType = env.types.room[returnsTypeId];
  const returnValueKind = isPrimitiveType(returnsType)
    ? ValueKind.Primitive
    : isJsxType(returnsType)
      ? ValueKind.Frozen
      : ValueKind.Mutable;
  functionEffects.push({
    kind: AliasingEffectKind.Create,
    into: pinned(func.returns.clone()),
    value: returnValueKind,
    reason: ValueReason.KnownReturnSignature,
  });
  // Determine precise data-flow effects by simulating transitive mutations
  const tracked = pinned(new Records<Place>());
  for (const param of func.params.all()) {
    const place = pinned(paramPatternPlace(param).clone());
    tracked.push(place);
  }
  for (const item of func.context.all()) tracked.push(item.clone());
  tracked.push(func.returns.clone());
  const returnsIdentifierId = func.returns.identifier;
  const firstSimulatedIndex = index;
  for (const item of tracked.all()) {
    let mutationIndex: u32 = index;
    index = (index + 1) >>> 0;
    // Where the walks are symmetric, each reaches all that is connected with its start. So a
    // walk from what an earlier one has reached would reach the same.
    const node = state.node(item.identifier);
    const earlierIndex: u32 | null =
      node !== null && state.isSymmetric && firstSimulatedIndex > 0 && node.lastMutated >= firstSimulatedIndex ? node.lastMutated : null;
    if (earlierIndex === null) {
      let expected: Pinned<Vec<boolean>> | null;
      if (earlierIndex !== null) {
        const places = tracked.all();
        const vec = pinned(new Vec<boolean>());
        vec.reserve(places.length);
        for (const place2 of places) {
          const node = state.node(place2.identifier);
          vec.push(node !== null && node.lastMutated === earlierIndex);
        }
        expected = vec;
      } else {
        expected = null;
      }
      // simulated mutation
      // never record errors for simulated mutations
      state.mutate(mutationIndex, item.identifier, null, true, MutationKind.Conditional, item.loc, null, env, false);
    } else if (earlierIndex !== null) {
      mutationIndex = earlierIndex;
    }
    for (const item2 of tracked.all()) {
      if (item2.identifier === item.identifier || item2.identifier === returnsIdentifierId) continue;
      const fromNode = state.node(item2.identifier);
      if (fromNode === null)
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.from(coldInvariant("Expected a node to exist for all parameters and context variables", null, null)),
        );
      if (fromNode.lastMutated === mutationIndex) {
        if (item.identifier === returnsIdentifierId) {
          functionEffects.push({ kind: AliasingEffectKind.Alias, from: pinned(item2.clone()), into: pinned(item.clone()) });
        } else {
          functionEffects.push({ kind: AliasingEffectKind.Capture, from: pinned(item2.clone()), into: pinned(item.clone()) });
        }
      }
    }
  }
  return functionEffects.moved();
}

class PendingPhiOperand implements Value {
  constructor(
    readonly from: IdentifierId,
    readonly into: IdentifierId,
    readonly index: u32,
  ) {}
}

class PendingMutation implements Value {
  constructor(
    public index: u32,
    public id: EvaluationOrder,
    public transitive: boolean,
    public kind: MutationKind,
    public place: IdentifierId,
    public loc: SourceLocation | null,
    public reason: true | null,
  ) {}

  moved(): PendingMutation {
    return new PendingMutation(this.index, this.id, this.transitive, this.kind, this.place, this.loc, this.reason);
  }

  become(this: Pinned<PendingMutation>, other: PendingMutation): void {
    this.index = other.index;
    this.id = other.id;
    this.transitive = other.transitive;
    this.kind = other.kind;
    this.place = other.place;
    this.loc = other.loc;
    this.reason = other.reason;
  }
}

class PendingRender implements Value {
  constructor(
    readonly index: u32,
    readonly place: IdentifierId,
  ) {}
}

function collectParamEffects(state: Pinned<AliasingState>, place: Pinned<Place>, functionEffects: Pinned<Vec<AliasingEffect>>): void {
  const node = state.node(place.identifier);
  if (node === null) return;
  const local = node.local;
  if (local !== null) {
    if (local.kind === MutationKind.Conditional) {
      const base = pinned(place.clone());
      functionEffects.push({
        kind: AliasingEffectKind.MutateConditionally,
        value: new Place(base.identifier, base.effect, base.reactive, local.loc),
      });
    } else {
      const base = pinned(place.clone());
      functionEffects.push({
        kind: AliasingEffectKind.Mutate,
        value: new Place(base.identifier, base.effect, base.reactive, local.loc),
        reason: node.mutationReason,
      });
    }
  }
  const transitive = node.transitive;
  if (transitive !== null) {
    if (transitive.kind === MutationKind.Conditional) {
      const base = pinned(place.clone());
      functionEffects.push({
        kind: AliasingEffectKind.MutateTransitiveConditionally,
        value: new Place(base.identifier, base.effect, base.reactive, transitive.loc),
      });
      return;
    }
    const base = pinned(place.clone());
    functionEffects.push({
      kind: AliasingEffectKind.MutateTransitive,
      value: new Place(base.identifier, base.effect, base.reactive, transitive.loc),
    });
  }
}

// From src/react_compiler/inference/infer_mutation_aliasing_ranges.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.

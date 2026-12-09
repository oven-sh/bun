"use on demand";
"use among threads";
import { isSomeAnd, orderOf } from "../../../rust/core.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, sortPart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { int, subarray, swap } from "dough";
import { CodePathData, EventKind, NodeKind, Segment, SegmentData } from "../../ahead.ts";
import { StmtKindTag } from "../ast/stmt.ts";
import type { Node } from "../ast/walk.ts";
import type { Event } from "./index.ts";
import { Matters } from "./matters.ts";
import type { Reach } from "./reach.ts";
import { NODE_TAGS_EMPTY } from "../rule.ts";
import type { File } from "../runner.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { Heir } from "../../../rust/scraps.ts";

/** The context for one step of the analysis. */
export class Cx implements Value {
  constructor(
    readonly file: File,
    public store: Pinned<Store>,
    /** ESLint's `analyzer.currentNode`. */
    public node: Node,
    /** True if events are emitted with `node` even when it's a function expression. */
    public keepsFunctionExpression: boolean,
    readonly emit: (a: Event) => void,
  ) {}

  static new(file: File, store: Pinned<Store>, node: Node, emit: (a: Event) => void): Cx {
    return new Cx(file, store, node, /* keepsFunctionExpression */ false, emit);
  }

  /** The node to emit an event with. A function is always a `Func`, whatever owns it. */
  eventNode(this: Pinned<Cx>): Node {
    const node = this.node;
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      if (!this.keepsFunctionExpression) {
        const fn = e.asFn();
        return fn !== null ? { kind: NodeKind.Func, value: fn } : this.node;
      }
    }
    if (node.kind === NodeKind.Stmt) {
      const stmt = node.value;
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Fn) {
        const func = kind.value;
        return { kind: NodeKind.Func, value: func };
      }
      return this.node;
    }
    return this.node;
  }
}

let storesOfFiles: PerThread<Pinned<Heir<Pinned<Store>>> | null> = null;

/** A file's code paths and segments. */
export class Store implements Value {
  constructor(
    readonly paths: Inline<Pinned<Records<CodePathData>>>,
    readonly segments: Inline<Pinned<Records<SegmentData>>>,
    /** Counts `flattenUnused` calls. */
    public epoch: u32,
    /** The nodes that matter to the analysis itself, with no rule listening. */
    public matters: Matters | null,
    public reach: Pinned<Reach> | null,
  ) {}

  /** `statements` is the file's statement count, which is roughly how many segments it'll have. */
  clear(this: Pinned<Store>, statements: usize): void {
    "use inline";
    this.paths.length = 0;
    const segments = this.segments;
    segments.length = 0;
    segments.reserve(statements);
  }

  /** For the store of a file */
  takeRoomOfLast(this: Pinned<Store>): void {
    if (this.segments.capacity() !== 0) return;
    const last = (storesOfFiles ??= pinned(new Heir<Pinned<Store>>())).follow(this);
    if (last === null) return;
    this.paths.takeRoomOf(last.paths);
    this.segments.takeRoomOf(last.segments);
  }

  segmentCount(this: Pinned<Store>): usize {
    return this.segments.length;
  }

  /** Call it once the graphs of the segments from `first` on are finished. */
  finish(this: Pinned<Store>, first: usize): void {
    const all = this.segments.all();
    for (let i = first; i < all.length; i++) {
      const segment = all[i];
      sortPart(segment.loopedPrev.room, 0, segment.loopedPrev.length, (x, y) => orderOf(x, y));
    }
  }

  isCurrentReachable(this: Pinned<Store>, path: u32): boolean {
    const segments = this.segments;
    if (path >= this.paths.length) return false;
    const path2 = this.paths.room[path];
    return path2.currentSegments.all().some(x => segments.room[x].isReachable);
  }

  /** Keeps `currentSegments` up to date while the events are replayed to the rules. */
  follow(this: Pinned<Store>, event: Event): void {
    let segment: Segment;
    let starts: boolean;
    if (event.kind === EventKind.SegmentStart || event.kind === EventKind.UnreachableSegmentStart) {
      segment = event.first;
      starts = true;
    } else if (event.kind === EventKind.SegmentEnd || event.kind === EventKind.UnreachableSegmentEnd) {
      segment = event.first;
      starts = false;
    } else {
      return;
    }
    const path = this.segments.room[segment.id].path;
    const current = this.paths.room[path].currentSegments;
    if (starts) {
      current.push(segment.id);
      return;
    }
    let kept = 0;
    for (let i = 0; i < current.length; i++) if (current.room[i] !== segment.id) swap(current.room, kept++, i);
    current.length = kept;
  }

  newCodePath(this: Pinned<Store>): u32 {
    "use inline";
    const paths = this.paths;
    const id = paths.length;
    paths.pushAgain(
      () => new CodePathData(0, new Vec<u32>(), new Vec<u32>(), new Vec<u32>(), new Vec<u32>(), 0),
      it => {
        it.initialSegment = it.segmentCount = 0;
        it.finalSegments.length = it.returnedSegments.length = it.thrownSegments.length = it.currentSegments.length = 0;
      },
    );
    return id;
  }

  /** Reserves `count` segment numbers that nothing will ever refer to. */
  skipNumbers(this: Pinned<Store>, path: u32, count: u32): void {
    "use inline";
    this.paths.room[path].segmentCount = (this.paths.room[path].segmentCount + count) >>> 0;
  }

  newSegment(this: Pinned<Store>, segments: Pinned<Records<SegmentData>>, path: u32, allPrev: Pinned<Vec<u32>>, isReachable: boolean): u32 {
    this.paths.room[path].segmentCount = (this.paths.room[path].segmentCount + 1) >>> 0;
    const number = this.paths.room[path].segmentCount;
    const segment = segments.pushAgain(
      () => SegmentData.blank(),
      it => {
        it.next.length = it.prev.length = it.allNext.length = it.allPrev.length = it.loopedPrev.length = 0;
        it.mark = 0;
        it.isUsed = it.isReturned = it.isThrown = false;
      },
    );
    segment.path = path;
    segment.number = number;
    segment.isReachable = isReachable;
    segment.allPrev.add(allPrev.all());
    for (const item of allPrev.all()) if (segments.room[item].isReachable) segment.prev.push(item);
    return (segments.length - 1) >>> 0;
  }

  static default(): Store {
    "use inline";
    return new Store(
      /* paths */ new Records<CodePathData>(),
      /* segments */ new Records<SegmentData>(),
      /* epoch */ 0,
      /* matters */ null,
      /* reach */ null,
    );
  }

  mattersWithoutListeners(this: Pinned<Store>, file: File): Matters {
    "use inline";
    return (this.matters ??= Matters.new(file, NODE_TAGS_EMPTY));
  }

  newRoot(this: Pinned<Store>, path: u32): u32 {
    "use inline";
    const id = this.newSegment(this.segments, path, new Vec<u32>(64), true);
    this.paths.room[path].initialSegment = id;
    return id;
  }

  newNext(this: Pinned<Store>, path: u32, allPrev: Lasting<u32[]>): u32 {
    "use inline";
    const segments = this.segments;
    const isReachable = allPrev.some(x => segments.room[x].isReachable);
    const allPrev2 = pinned(this.flattenUnusedIn(segments.all(), allPrev));
    return this.newSegment(segments, path, allPrev2, isReachable);
  }

  newUnreachable(this: Pinned<Store>, path: u32, allPrev: Lasting<u32[]>): u32 {
    "use inline";
    const segments = this.segments;
    const allPrev2 = pinned(this.flattenUnusedIn(segments.all(), allPrev));
    const id = this.newSegment(segments, path, allPrev2, false);
    markUsed(segments.all(), id);
    return id;
  }

  newDisconnected(this: Pinned<Store>, path: u32, allPrev: Lasting<u32[]>): u32 {
    "use inline";
    const segments = this.segments;
    const isReachable = allPrev.some(x => segments.room[x].isReachable);
    return this.newSegment(segments, path, new Vec<u32>(64), isReachable);
  }

  markUsed(this: Pinned<Store>, id: u32): void {
    markUsed(this.segments.all(), id);
  }

  isReachable(this: Pinned<Store>, id: u32): boolean {
    return this.segments.room[id].isReachable;
  }

  /**
   * `list` with each segment that has never been current replaced by its predecessors, and with
   * duplicates removed.
   */
  flattenUnusedIn(this: Pinned<Store>, segments: Lasting<SegmentData[]>, list: Lasting<u32[]>): Vec<u32> {
    if (list.length === 1) {
      const id = list[0];
      const segment = segments[id];
      if (segment.isUsed) return vecCopied<u32>(list, 64);
      if (segment.allPrev.length <= 1) return vecCopied<u32>(segment.allPrev.all(), 64);
    }
    const epoch = (this.epoch + 1) >>> 0;
    this.epoch = epoch;
    const done = pinned(new Vec<u32>(64));
    for (const id of list) {
      if (segments[id].isUsed) {
        if (segments[id].mark !== epoch) {
          segments[id].mark = epoch;
          done.push(id);
        }
        continue;
      }
      const end = segments[id].allPrev.length;
      for (let at = 0; at < end; at++) {
        const prev = segments[id].allPrev.room[at];
        if (segments[prev].mark !== epoch) {
          segments[prev].mark = epoch;
          done.push(prev);
        }
      }
    }
    return done.moved();
  }

  flattenUnused(this: Pinned<Store>, list: Lasting<u32[]>): Vec<u32> {
    return this.flattenUnusedIn(this.segments.all(), list);
  }

  /** `state.returnedForkContext.add(list)` */
  addReturned(this: Pinned<Store>, path: u32, list: Lasting<u32[]>): void {
    const path2 = this.paths.room[path];
    const segments = this.segments;
    for (const id of list) {
      path2.returnedSegments.push(id);
      segments.room[id].isReturned = true;
      if (!segments.room[id].isThrown) path2.finalSegments.push(id);
    }
  }

  /** `state.thrownForkContext.add(list)` */
  addThrown(this: Pinned<Store>, path: u32, list: Lasting<u32[]>): void {
    const path2 = this.paths.room[path];
    const segments = this.segments;
    for (const id of list) {
      path2.thrownSegments.push(id);
      segments.room[id].isThrown = true;
      if (!segments.room[id].isReturned) path2.finalSegments.push(id);
    }
  }
}

function markUsed(segments: Lasting<SegmentData[]>, id: u32): void {
  const segment = segments[id];
  if (segment.isUsed) return;
  segment.isUsed = true;
  const isReachable = segment.isReachable;
  const end = segments[id].allPrev.length;
  for (let at = 0; at < end; at++) {
    const prev = segments[segments[id].allPrev.room[at]];
    prev.allNext.push(id);
    if (isReachable) prev.next.push(id);
  }
}

/**
 * `elements.splice(elements.indexOf(value), 1)`, which removes the last element if `value` isn't
 * found.
 */
function removeFromArray(elements: Pinned<Vec<u32>>, value: u32): void {
  const all = elements.all();
  const at = positionFrom(0, all.length, i => all[i] === value);
  if (at !== null) {
    elements.remove(at);
    return;
  }
  if (elements.length > 0) elements.pop();
}

function disconnectSegments(store: Pinned<Store>, prev: Lasting<u32[]>, next: Lasting<u32[]>): void {
  const segments = store.segments;
  const count = Math.min(prev.length, next.length);
  for (let i = 0; i < count; i++) {
    const prev2 = prev[i];
    const next2 = next[i];
    removeFromArray(segments.room[prev2].next, next2);
    removeFromArray(segments.room[prev2].allNext, next2);
    removeFromArray(segments.room[next2].prev, prev2);
    removeFromArray(segments.room[next2].allPrev, prev2);
  }
}

function makeLooped(cx: Pinned<Cx>, from: Lasting<u32[]>, to: Lasting<u32[]>): void {
  const store = cx.store;
  const fromFlattenUnused = pinned(store.flattenUnused(from));
  const toFlattenUnused = pinned(store.flattenUnused(to));
  const all = fromFlattenUnused.all();
  const toFlattenUnusedAll = toFlattenUnused.all();
  const count = Math.min(all.length, toFlattenUnusedAll.length);
  for (let i = 0; i < count; i++) {
    const allFrom = all[i];
    const to = toFlattenUnusedAll[i];
    const segments = store.segments;
    const fromIsReachable = segments.room[allFrom].isReachable;
    const toIsReachable = segments.room[to].isReachable;
    if (toIsReachable) segments.room[allFrom].next.push(to);
    if (fromIsReachable) segments.room[to].prev.push(allFrom);
    segments.room[allFrom].allNext.push(to);
    segments.room[to].allPrev.push(allFrom);
    if (segments.room[to].allPrev.length >= 2) segments.room[to].loopedPrev.push(allFrom);
    const areReachable = fromIsReachable && toIsReachable;
    if (areReachable) {
      const from2 = Segment.new(cx.file, allFrom);
      const to2 = Segment.new(cx.file, to);
      const node = cx.eventNode();
      cx.emit({ kind: EventKind.SegmentLoop, first: from2, second: to2, third: node });
    }
  }
}

const enum Make {
  Next,
  Unreachable,
  Disconnected,
}

/**
 * A list of forking routes. Each entry has `count` segments, one per parallel route, and `list`
 * stores the entries back to back.
 */
class ForkContext implements Value {
  constructor(
    public path: u32,
    public count: u32,
    readonly list: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): ForkContext {
    return new ForkContext(this.path, this.count, this.list.moved());
  }

  become(this: Pinned<ForkContext>, other: ForkContext): void {
    this.path = other.path;
    this.count = other.count;
    this.list.become(other.list);
  }

  swapWith(this: Pinned<ForkContext>, other: Pinned<ForkContext>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static newEmpty(parent: Pinned<ForkContext>): ForkContext {
    "use inline";
    return new ForkContext(parent.path, parent.count, new Vec<u32>(64));
  }

  head(this: Pinned<ForkContext>): Lasting<u32[]> {
    "use inline";
    const start = Math.max(this.list.length - this.count, 0);
    return subarray(this.list.room, start, this.list.length);
  }

  isEmpty(this: Pinned<ForkContext>): boolean {
    return this.list.length === 0;
  }

  isReachable(this: Pinned<ForkContext>, store: Pinned<Store>): boolean {
    return this.head().some(x => store.isReachable(x));
  }

  /**
   * `createSegments`: makes a new segment for each parallel route, following the segments of the
   * entries from `start` to `end`. A negative index counts from the end.
   */
  make(this: Pinned<ForkContext>, store: Pinned<Store>, start: int, end: int, make: Make): Vec<u32> {
    const count = this.count;
    const len = Math.trunc(this.list.length / count);
    const start2 = Math.max(start >= 0 ? start : len + start, 0);
    const end2 = Math.min(end >= 0 ? end : len + end, len - 1);
    if (count === 1) {
      const from = usizeOfInt(start2);
      const to = usizeOfInt(Math.max(end2 + 1, start2));
      const allPrev = from <= to && to <= this.list.length ? subarray(this.list.room, from, to) : null;
      const all: Lasting<u32[]> = allPrev !== null ? allPrev : [];
      let x: u32;
      switch (make) {
        case Make.Next:
          x = store.newNext(this.path, all);
          break;
        case Make.Unreachable:
          x = store.newUnreachable(this.path, all);
          break;
        default:
          x = store.newDisconnected(this.path, all);
          break;
      }
      return vecOf<u32>([x]);
    }
    const allPrev = pinned(new Vec<u32>(64));
    const all = pinned(new Vec<u32>(64));
    all.reserve(count);
    for (let i = 0; i < count; i++) {
      allPrev.length = 0;
      const end = end2 + 1;
      for (let i2 = start2; i2 < end; i2++) allPrev.push(this.list.room[usizeOfInt(i2) * count + i]);
      const allPrev2 = allPrev.all();
      let x: u32;
      switch (make) {
        case Make.Next:
          x = store.newNext(this.path, allPrev2);
          break;
        case Make.Unreachable:
          x = store.newUnreachable(this.path, allPrev2);
          break;
        default:
          x = store.newDisconnected(this.path, allPrev2);
          break;
      }
      all.push(x);
    }
    return all.moved();
  }

  makeNext(this: Pinned<ForkContext>, store: Pinned<Store>, start: int, end: int): Vec<u32> {
    return this.make(store, start, end, Make.Next);
  }

  makeUnreachable(this: Pinned<ForkContext>, store: Pinned<Store>, start: int, end: int): Vec<u32> {
    return this.make(store, start, end, Make.Unreachable);
  }

  makeDisconnected(this: Pinned<ForkContext>, store: Pinned<Store>, start: int, end: int): Vec<u32> {
    return this.make(store, start, end, Make.Disconnected);
  }

  /** `mergeExtraSegments`: merges the two halves of `segments` until only `count` remain. */
  mergeExtraSegments(this: Pinned<ForkContext>, store: Pinned<Store>, segments: Lasting<u32[]>): Vec<u32> {
    let current: Pinned<Vec<u32>> = vecCopied(segments, 64);
    while (current.length > this.count) {
      const half = Math.trunc(current.length / 2);
      const all = pinned(new Vec<u32>(64));
      all.reserve(half);
      for (let i = 0; i < half; i++) all.push(store.newNext(this.path, [current.room[i], current.room[i + half]]));
      current = all;
    }
    return current.moved();
  }

  add(this: Pinned<ForkContext>, store: Pinned<Store>, segments: Lasting<u32[]>): void {
    "use inline";
    if (segments.length === this.count) {
      this.list.add(segments);
      return;
    }
    const merged = pinned(this.mergeExtraSegments(store, segments));
    if (merged.length === this.count) this.list.add(merged.all());
  }

  replaceHead(this: Pinned<ForkContext>, store: Pinned<Store>, segments: Lasting<u32[]>): void {
    if (segments.length === 1 && this.list.length >= 1 && this.count === 1) {
      const segment = segments[0];
      this.list.room[this.list.length - 1] = segment;
      return;
    }
    const merged = pinned(this.mergeExtraSegments(store, segments));
    if (merged.length === this.count) {
      this.list.truncate(Math.max(this.list.length - this.count, 0));
      this.list.add(merged.all());
    }
  }

  addAll(this: Pinned<ForkContext>, other: Pinned<ForkContext>): void {
    "use inline";
    if (other.count === this.count) this.list.add(other.list.all());
  }

  /**
   * `addAll` for a context that's no longer needed. A chain of `&&` passes its routes from each
   * operator to the next, which doesn't have any yet, so moving the list makes that constant
   * time.
   */
  takeAll(this: Pinned<ForkContext>, other: Pinned<ForkContext>): void {
    if (this.list.length === 0 && other.count === this.count) {
      this.list.become(other.list);
      return;
    }
    this.addAll(other);
  }

  clear(this: Pinned<ForkContext>): void {
    this.list.length = 0;
  }
}

class BreakContext implements Value {
  constructor(
    public isBreakable: boolean,
    public label: SemaAtom | null,
    readonly broken: Inline<Pinned<ForkContext>>,
  ) {}

  moved(): BreakContext {
    return new BreakContext(this.isBreakable, this.label, this.broken.moved());
  }

  become(this: Pinned<BreakContext>, other: BreakContext): void {
    this.isBreakable = other.isBreakable;
    this.label = other.label;
    this.broken.become(other.broken);
  }
}

export const enum ChoiceKind {
  And,
  Or,
  Nullish,
  Test,
  Loop,
}

class ChoiceContext implements Value {
  constructor(
    public kind: ChoiceKind,
    public isForkingAsResult: boolean,
    readonly whenTrue: Inline<Pinned<ForkContext>>,
    readonly whenFalse: Inline<Pinned<ForkContext>>,
    readonly whenNullish: Inline<Pinned<ForkContext>>,
    public isProcessed: boolean,
  ) {}

  moved(): ChoiceContext {
    return new ChoiceContext(
      this.kind,
      this.isForkingAsResult,
      this.whenTrue.moved(),
      this.whenFalse.moved(),
      this.whenNullish.moved(),
      this.isProcessed,
    );
  }

  become(this: Pinned<ChoiceContext>, other: ChoiceContext): void {
    this.kind = other.kind;
    this.isForkingAsResult = other.isForkingAsResult;
    this.whenTrue.become(other.whenTrue);
    this.whenFalse.become(other.whenFalse);
    this.whenNullish.become(other.whenNullish);
    this.isProcessed = other.isProcessed;
  }
}

export const enum LoopKind {
  While,
  DoWhile,
  For,
  ForIn,
  ForOf,
}

/** All of ESLint's loop contexts in one. A list of segments is empty where ESLint has `null`. */
class LoopContext implements Value {
  constructor(
    readonly kind: LoopKind,
    readonly label: SemaAtom | null,
    /** The index of its `brokenForkContext` in `State.breaks`. */
    readonly breakContext: usize,
    /** The value of the test, if it's a literal. */
    public test: boolean | null,
    readonly continueDestSegments: Inline<Pinned<Vec<u32>>>,
    /** `do`-`while` */
    readonly entrySegments: Inline<Pinned<Vec<u32>>>,
    readonly continueForkContext: Inline<Pinned<ForkContext>>,
    /** `for` */
    readonly endOfInitSegments: Inline<Pinned<Vec<u32>>>,
    readonly testSegments: Inline<Pinned<Vec<u32>>>,
    readonly endOfTestSegments: Inline<Pinned<Vec<u32>>>,
    readonly updateSegments: Inline<Pinned<Vec<u32>>>,
    readonly endOfUpdateSegments: Inline<Pinned<Vec<u32>>>,
    /** `for`-`in`, `for`-`of` */
    readonly prevSegments: Inline<Pinned<Vec<u32>>>,
    readonly leftSegments: Inline<Pinned<Vec<u32>>>,
    readonly endOfLeftSegments: Inline<Pinned<Vec<u32>>>,
  ) {}
}

class SwitchContext implements Value {
  constructor(
    public hasCase: boolean,
    readonly defaultSegments: Inline<Pinned<Vec<u32>>>,
    readonly defaultBodySegments: Inline<Pinned<Vec<u32>>>,
    public foundEmptyDefault: boolean,
    public lastIsDefault: boolean,
    public forkCount: u32,
  ) {}

  moved(): SwitchContext {
    return new SwitchContext(
      this.hasCase,
      this.defaultSegments.moved(),
      this.defaultBodySegments.moved(),
      this.foundEmptyDefault,
      this.lastIsDefault,
      this.forkCount,
    );
  }

  become(this: Pinned<SwitchContext>, other: SwitchContext): void {
    this.hasCase = other.hasCase;
    this.defaultSegments.become(other.defaultSegments);
    this.defaultBodySegments.become(other.defaultBodySegments);
    this.foundEmptyDefault = other.foundEmptyDefault;
    this.lastIsDefault = other.lastIsDefault;
    this.forkCount = other.forkCount;
  }
}

const enum Position {
  Try,
  Catch,
  Finally,
}

class TryContext implements Value {
  constructor(
    public hasFinalizer: boolean,
    public position: Position,
    /** Stays empty without a finalizer. */
    readonly returned: Inline<Pinned<ForkContext>>,
    readonly thrown: Inline<Pinned<ForkContext>>,
    public lastOfTryIsReachable: boolean,
    public lastOfCatchIsReachable: boolean,
  ) {}

  moved(): TryContext {
    return new TryContext(
      this.hasFinalizer,
      this.position,
      this.returned.moved(),
      this.thrown.moved(),
      this.lastOfTryIsReachable,
      this.lastOfCatchIsReachable,
    );
  }

  become(this: Pinned<TryContext>, other: TryContext): void {
    this.hasFinalizer = other.hasFinalizer;
    this.position = other.position;
    this.returned.become(other.returned);
    this.thrown.become(other.thrown);
    this.lastOfTryIsReachable = other.lastOfTryIsReachable;
    this.lastOfCatchIsReachable = other.lastOfCatchIsReachable;
  }
}

/** ESLint's `CodePathState`. Each of its linked lists of contexts is a stack here. */
export class State implements Value {
  constructor(
    public path: u32,
    /** The segments whose start has been emitted to the rules but whose end hasn't. */
    readonly currentSegments: Inline<Pinned<Vec<u32>>>,
    readonly forks: Inline<Pinned<Records<ForkContext>>>,
    readonly choices: Inline<Pinned<Records<ChoiceContext>>>,
    readonly switches: Inline<Pinned<Records<SwitchContext>>>,
    readonly tries: Inline<Pinned<Records<TryContext>>>,
    readonly loops: Inline<Pinned<Vec<Pinned<LoopContext>>>>,
    readonly breaks: Inline<Pinned<Records<BreakContext>>>,
    /** The `choiceContextCount` of each chain context. */
    readonly chains: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): State {
    return new State(
      this.path,
      this.currentSegments.moved(),
      this.forks.moved(),
      this.choices.moved(),
      this.switches.moved(),
      this.tries.moved(),
      this.loops.moved(),
      this.breaks.moved(),
      this.chains.moved(),
    );
  }

  become(this: Pinned<State>, other: State): void {
    this.path = other.path;
    this.currentSegments.become(other.currentSegments);
    this.forks.become(other.forks);
    this.choices.become(other.choices);
    this.switches.become(other.switches);
    this.tries.become(other.tries);
    this.loops.become(other.loops);
    this.breaks.become(other.breaks);
    this.chains.become(other.chains);
  }

  static new(): State {
    "use inline";
    return new State(
      /* path */ 0,
      /* currentSegments */ new Vec<u32>(64),
      /* forks */ new Records<ForkContext>(),
      /* choices */ new Records<ChoiceContext>(),
      /* switches */ new Records<SwitchContext>(),
      /* tries */ new Records<TryContext>(),
      /* loops */ new Vec<Pinned<LoopContext>>(),
      /* breaks */ new Records<BreakContext>(),
      /* chains */ new Vec<u32>(),
    );
  }

  /** Resets it for the new code path `path`. The vectors keep their capacity. */
  reset(this: Pinned<State>, store: Pinned<Store>, path: u32): void {
    this.path = path;
    this.currentSegments.length = 0;
    this.forks.length = 0;
    this.choices.length = 0;
    this.switches.length = 0;
    this.tries.length = 0;
    this.loops.length = 0;
    this.breaks.length = 0;
    this.chains.length = 0;
    this.forks.push(new ForkContext(path, 1, vecOf([store.newRoot(path)])));
  }

  headSegments(this: Pinned<State>): Lasting<u32[]> {
    "use inline";
    return this.forks.length > 0 ? this.forks.room[this.forks.length - 1].head() : [];
  }

  isReachable(this: Pinned<State>, store: Pinned<Store>): boolean {
    "use inline";
    return this.forks.length > 0 && this.forks.room[this.forks.length - 1].isReachable(store);
  }

  /** An empty fork context with as many parallel routes as the current one. */
  newEmpty(this: Pinned<State>): ForkContext {
    if (this.forks.length > 0) {
      const fork = this.forks.room[this.forks.length - 1];
      return ForkContext.newEmpty(fork);
    }
    return new ForkContext(this.path, 1, new Vec<u32>(64));
  }

  pushForkContext(this: Pinned<State>): void {
    this.forks.push(this.newEmpty());
  }

  popForkContext(this: Pinned<State>, store: Pinned<Store>): void {
    if (this.forks.length < 2) return;
    const last2: Pinned<ForkContext> | null = this.forks.length > 0 ? this.forks.pop() : null;
    const last = this.forks.length - 1;
    if (last2 !== null && this.forks.length > 0) {
      const fork = this.forks.room[last];
      fork.replaceHead(store, last2.makeNext(store, 0, -1).all());
    }
  }

  forkPath(this: Pinned<State>, store: Pinned<Store>): void {
    if (this.forks.length >= 2) {
      const parent = this.forks.room[this.forks.length - 2];
      const fork = this.forks.room[this.forks.length - 1];
      fork.add(store, parent.makeNext(store, -1, -1).all());
    }
  }

  forkBypassPath(this: Pinned<State>, store: Pinned<Store>): void {
    if (this.forks.length >= 2) {
      const parent = this.forks.room[this.forks.length - 2];
      const fork = this.forks.room[this.forks.length - 1];
      fork.add(store, parent.head());
    }
  }

  pushChoiceContext(this: Pinned<State>, kind: ChoiceKind, isForkingAsResult: boolean): void {
    "use inline";
    this.choices.push(
      new ChoiceContext(
        kind,
        isForkingAsResult,
        /* whenTrue */ this.newEmpty(),
        /* whenFalse */ this.newEmpty(),
        /* whenNullish */ this.newEmpty(),
        /* isProcessed */ false,
      ),
    );
  }

  popChoiceContextOfLoop(this: Pinned<State>): Pinned<ChoiceContext> | null {
    return this.choices.length > 0 ? this.choices.pop() : null;
  }

  popChoiceContext(this: Pinned<State>, store: Pinned<Store>): void {
    const popped: Pinned<ChoiceContext> | null = this.choices.length > 0 ? this.choices.pop() : null;
    const last = this.forks.length - 1;
    if (!(popped !== null && this.forks.length > 0)) return;
    const fork = this.forks.room[last];
    switch (popped.kind) {
      case ChoiceKind.And:
      case ChoiceKind.Or:
      case ChoiceKind.Nullish:
        if (!popped.isProcessed) {
          popped.whenTrue.add(store, fork.head());
          popped.whenFalse.add(store, fork.head());
          popped.whenNullish.add(store, fork.head());
        }
        if (popped.isForkingAsResult) {
          const last = this.choices.length - 1;
          if (this.choices.length > 0) {
            const parent = this.choices.room[last];
            parent.whenTrue.takeAll(popped.whenTrue.moved());
            parent.whenFalse.takeAll(popped.whenFalse.moved());
            parent.whenNullish.takeAll(popped.whenNullish.moved());
            parent.isProcessed = true;
          }
          return;
        }
        break;
      case ChoiceKind.Test: {
        const side = !popped.isProcessed ? popped.whenTrue : popped.whenFalse;
        side.clear();
        side.add(store, fork.head());
        break;
      }
      default:
        return;
    }
    popped.whenTrue.addAll(popped.whenFalse);
    fork.replaceHead(store, popped.whenTrue.makeNext(store, 0, -1).all());
  }

  makeLogicalRight(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.choices.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.choices.length > 0 && this.forks.length > 0)) return;
    const choice = this.choices.room[last];
    const fork = this.forks.room[last2];
    if (choice.isProcessed) {
      const kind = choice.kind;
      let prev: Pinned<ForkContext>;
      switch (kind) {
        case ChoiceKind.And:
          prev = choice.whenTrue;
          break;
        case ChoiceKind.Or:
          prev = choice.whenFalse;
          break;
        case ChoiceKind.Nullish:
          prev = choice.whenNullish;
          break;
        default:
          return;
      }
      fork.replaceHead(store, prev.makeNext(store, 0, -1).all());
      prev.clear();
      choice.isProcessed = false;
      return;
    }
    switch (choice.kind) {
      case ChoiceKind.And:
        choice.whenFalse.add(store, fork.head());
        choice.whenNullish.add(store, fork.head());
        break;
      case ChoiceKind.Or:
        choice.whenTrue.add(store, fork.head());
        break;
      case ChoiceKind.Nullish:
        choice.whenTrue.add(store, fork.head());
        choice.whenFalse.add(store, fork.head());
        break;
      default:
        return;
    }
    fork.replaceHead(store, fork.makeNext(store, -1, -1).all());
  }

  makeIfConsequent(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.choices.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.choices.length > 0 && this.forks.length > 0)) return;
    const choice = this.choices.room[last];
    const fork = this.forks.room[last2];
    if (!choice.isProcessed) {
      choice.whenTrue.add(store, fork.head());
      choice.whenFalse.add(store, fork.head());
      choice.whenNullish.add(store, fork.head());
    }
    choice.isProcessed = false;
    fork.replaceHead(store, choice.whenTrue.makeNext(store, 0, -1).all());
  }

  makeIfAlternate(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.choices.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.choices.length > 0 && this.forks.length > 0)) return;
    const choice = this.choices.room[last];
    const fork = this.forks.room[last2];
    choice.whenTrue.clear();
    choice.whenTrue.add(store, fork.head());
    choice.isProcessed = true;
    fork.replaceHead(store, choice.whenFalse.makeNext(store, 0, -1).all());
  }

  pushChainContext(this: Pinned<State>): void {
    this.chains.push(0);
  }

  popChainContext(this: Pinned<State>, store: Pinned<Store>): void {
    "use inline";
    const x = this.chains.length > 0 ? this.chains.pop() : null;
    const end = x ?? 0;
    for (let i = 0; i < end; i++) this.popChoiceContext(store);
  }

  makeOptionalNode(this: Pinned<State>): void {
    const last = this.chains.length - 1;
    if (this.chains.length > 0) {
      this.chains.room[last] = (this.chains.room[last] + 1) >>> 0;
      this.pushChoiceContext(ChoiceKind.Nullish, false);
    }
  }

  makeOptionalRight(this: Pinned<State>, store: Pinned<Store>): void {
    "use inline";
    if (this.chains.length !== 0) this.makeLogicalRight(store);
  }

  pushSwitchContext(this: Pinned<State>, hasCase: boolean, label: SemaAtom | null): void {
    "use inline";
    this.switches.push(
      new SwitchContext(
        hasCase,
        /* defaultSegments */ new Vec<u32>(64),
        /* defaultBodySegments */ new Vec<u32>(64),
        /* foundEmptyDefault */ false,
        /* lastIsDefault */ false,
        /* forkCount */ 0,
      ),
    );
    this.pushBreakContext(true, label);
  }

  popSwitchContext(this: Pinned<State>, cx: Pinned<Cx>): void {
    const store = cx.store;
    const context: Pinned<SwitchContext> | null = this.switches.length > 0 ? this.switches.pop() : null;
    const popBreakContext = this.popBreakContext(store);
    if (!(context !== null && popBreakContext !== null)) return;
    const broken = popBreakContext.broken;
    const last = this.forks.length - 1;
    if (this.forks.length === 0) return;
    const fork = this.forks.room[last];
    if (context.forkCount === 0) {
      if (!broken.isEmpty()) {
        broken.add(store, fork.makeNext(store, -1, -1).all());
        fork.replaceHead(store, broken.makeNext(store, 0, -1).all());
      }
      return;
    }
    const lastSegments = pinned(vecCopied(fork.head(), 64));
    this.forkBypassPath(store);
    const lastCaseSegments = pinned(vecCopied(this.headSegments(), 64));
    broken.add(store, lastSegments.all());
    if (!context.lastIsDefault) {
      if (context.defaultBodySegments.length === 0) {
        broken.add(store, lastCaseSegments.all());
      } else {
        disconnectSegments(store, context.defaultSegments.all(), context.defaultBodySegments.all());
        makeLooped(cx, lastCaseSegments.all(), context.defaultBodySegments.all());
      }
    }
    const remaining = Math.max(Math.max(this.forks.length - context.forkCount, 0), 1);
    this.forks.truncate(remaining);
    const last2 = this.forks.length - 1;
    if (this.forks.length > 0) {
      const fork = this.forks.room[last2];
      fork.replaceHead(store, broken.makeNext(store, 0, -1).all());
    }
  }

  makeSwitchCaseBody(this: Pinned<State>, store: Pinned<Store>, isEmpty: boolean, isDefault: boolean): void {
    const last = this.switches.length - 1;
    if (!(this.switches.length > 0 && this.forks.length > 0)) return;
    const context = this.switches.room[last];
    const parent = this.forks.room[this.forks.length - 1];
    if (!context.hasCase) return;
    const fork = pinned(ForkContext.newEmpty(parent));
    fork.add(store, parent.makeNext(store, 0, -1).all());
    if (isDefault) {
      context.defaultSegments.become(vecCopied(parent.head(), 64));
      if (isEmpty) context.foundEmptyDefault = true;
      else context.defaultBodySegments.become(vecCopied(fork.head(), 64));
    } else if (!isEmpty && context.foundEmptyDefault) {
      context.foundEmptyDefault = false;
      context.defaultBodySegments.become(vecCopied(fork.head(), 64));
    }
    context.lastIsDefault = isDefault;
    context.forkCount = (context.forkCount + 1) >>> 0;
    this.forks.push(fork);
  }

  pushTryContext(this: Pinned<State>, hasFinalizer: boolean): void {
    "use inline";
    this.tries.push(
      new TryContext(
        hasFinalizer,
        Position.Try,
        /* returned */ this.newEmpty(),
        /* thrown */ this.newEmpty(),
        /* lastOfTryIsReachable */ false,
        /* lastOfCatchIsReachable */ false,
      ),
    );
  }

  /**
   * `getReturnContext`: the `try` statement whose `finally` block a `return` jumps to. `null` if
   * the `return` leaves the code path.
   */
  returnContext(this: Pinned<State>): usize | null {
    "use inline";
    const all = this.tries.all();
    return lastPositionFrom(0, all.length, i => {
      const it = all[i];
      return it.hasFinalizer && it.position !== Position.Finally;
    });
  }

  /** `getThrowContext`: the `try` statement that catches a `throw`. */
  throwContext(this: Pinned<State>): usize | null {
    "use inline";
    const all = this.tries.all();
    return lastPositionFrom(0, all.length, i => {
      const it = all[i];
      return it.position === Position.Try || (it.hasFinalizer && (it.position as Position) === Position.Catch);
    });
  }

  addReturned(this: Pinned<State>, store: Pinned<Store>, segments: Lasting<u32[]>): void {
    const at = this.returnContext();
    if (at !== null) {
      this.tries.room[at].returned.add(store, segments);
      return;
    }
    store.addReturned(this.path, segments);
  }

  addThrown(this: Pinned<State>, store: Pinned<Store>, segments: Lasting<u32[]>): void {
    const at = this.throwContext();
    if (at !== null) {
      this.tries.room[at].thrown.add(store, segments);
      return;
    }
    store.addThrown(this.path, segments);
  }

  popTryContext(this: Pinned<State>, store: Pinned<Store>): void {
    if (this.tries.length === 0) return;
    const context = pinned(this.tries.pop());
    if (context.position === Position.Catch) {
      this.popForkContext(store);
      return;
    }
    if ((context.returned.isEmpty() && context.thrown.isEmpty()) || this.forks.length < 2) return;
    if (this.forks.length === 0) return;
    const popped = pinned(this.forks.pop());
    const all = popped.head();
    const at = Math.trunc(popped.head().length / 2);
    const normal = subarray(all, 0, at);
    const leaving = subarray(all, at);
    if (!context.returned.isEmpty()) this.addReturned(store, leaving);
    if (!context.thrown.isEmpty()) this.addThrown(store, leaving);
    const last = this.forks.length - 1;
    if (this.forks.length > 0) {
      const fork = this.forks.room[last];
      fork.replaceHead(store, normal);
      if (!context.lastOfTryIsReachable && !context.lastOfCatchIsReachable) {
        // ESLint creates unreachable segments here and drops them.
        store.skipNumbers(this.path, fork.count);
      }
    }
  }

  makeCatchBlock(this: Pinned<State>, store: Pinned<Store>): void {
    const empty = pinned(this.newEmpty());
    const last = this.tries.length - 1;
    if (!(this.tries.length > 0 && this.forks.length > 0)) return;
    const context = this.tries.room[last];
    const fork = this.forks.room[this.forks.length - 1];
    context.thrown.swapWith(empty);
    context.position = Position.Catch;
    context.lastOfTryIsReachable = fork.isReachable(store);
    empty.add(store, fork.head());
    const thrownSegments = pinned(empty.makeNext(store, 0, -1));
    this.pushForkContext();
    this.forkBypassPath(store);
    const last2 = this.forks.length - 1;
    if (this.forks.length > 0) {
      const fork = this.forks.room[last2];
      fork.add(store, thrownSegments.all());
    }
  }

  makeFinallyBlock(this: Pinned<State>, store: Pinned<Store>): void {
    const headOfLeavingSegments = pinned(vecCopied(this.headSegments(), 64));
    const isAfterCatch = this.tries.length > 0 && this.tries.room[this.tries.length - 1].position === Position.Catch;
    if (isAfterCatch) this.popForkContext(store);
    const last = this.tries.length - 1;
    if (!(this.tries.length > 0 && this.forks.length > 0)) return;
    const context = this.tries.room[last];
    const fork = this.forks.room[this.forks.length - 1];
    if (isAfterCatch) context.lastOfCatchIsReachable = fork.isReachable(store);
    else context.lastOfTryIsReachable = fork.isReachable(store);
    context.position = Position.Finally;
    if (context.returned.isEmpty() && context.thrown.isEmpty()) return;
    const segments = pinned(fork.makeNext(store, -1, -1));
    const prevOfLeaving = pinned(new Vec<u32>(64));
    const end = fork.count;
    for (let route = 0; route < end; route++) {
      prevOfLeaving.length = 0;
      if (route < headOfLeavingSegments.length) prevOfLeaving.push(headOfLeavingSegments.room[route]);
      const size = context.returned.count;
      const count = Math.trunc(context.returned.list.length / size);
      const contextSize = context.thrown.count;
      const count2 = Math.trunc(context.thrown.list.length / contextSize);
      for (let i = 0; i < count; i++) {
        const from = i * size;
        const to = from + size;
        const entry = subarray(context.returned.list.room, from, to);
        if (route >= entry.length) continue;
        prevOfLeaving.push(entry[route]);
      }
      for (let i = 0; i < count2; i++) {
        const from = i * contextSize;
        const to = from + contextSize;
        const entry = subarray(context.thrown.list.room, from, to);
        if (route >= entry.length) continue;
        prevOfLeaving.push(entry[route]);
      }
      segments.push(store.newNext(this.path, prevOfLeaving.all()));
    }
    const forked = pinned(ForkContext.newEmpty(fork));
    forked.count = Math.imul(forked.count, 2) >>> 0;
    forked.add(store, segments.all());
    this.forks.push(forked);
  }

  makeYield(this: Pinned<State>, store: Pinned<Store>): void {
    if (!this.isReachable(store)) return;
    const leaving = pinned(vecCopied(this.headSegments(), 64));
    this.addReturned(store, leaving.all());
    this.addThrown(store, leaving.all());
    this.replaceHeadWith(store, Make.Next);
  }

  isInTry(this: Pinned<State>): boolean {
    return this.tries.length !== 0;
  }

  /** True if `makeFirstThrowablePathInTryOrCatchBlock` would do anything. */
  isBeforeFirstThrowable(this: Pinned<State>, store: Pinned<Store>): boolean {
    return (
      this.tries.length !== 0 &&
      isSomeAnd(this.throwContext(), throwContext => this.tries.room[throwContext].thrown.isEmpty()) &&
      this.isReachable(store)
    );
  }

  makeFirstThrowablePathInTryOrCatchBlock(this: Pinned<State>, store: Pinned<Store>): void {
    if (!this.isBeforeFirstThrowable(store)) return;
    const at = this.throwContext();
    const fork = this.forks.length > 0 ? this.forks.room[this.forks.length - 1] : null;
    if (!(at !== null && fork !== null)) return;
    this.tries.room[at].thrown.add(store, fork.head());
    this.replaceHeadWith(store, Make.Next);
  }

  /** `forkContext.replaceHead(forkContext.make..(-1, -1))` */
  replaceHeadWith(this: Pinned<State>, store: Pinned<Store>, make: Make): void {
    const last = this.forks.length - 1;
    if (this.forks.length > 0) {
      const fork = this.forks.room[last];
      const segments = pinned(fork.make(store, -1, -1, make));
      fork.replaceHead(store, segments.all());
    }
  }

  pushLoopContext(this: Pinned<State>, kind: LoopKind, label: SemaAtom | null): void {
    const continueForkContext = pinned(this.newEmpty());
    this.pushBreakContext(true, label);
    if (kind === LoopKind.While || kind === LoopKind.DoWhile || kind === LoopKind.For) this.pushChoiceContext(ChoiceKind.Loop, false);
    this.loops.push(
      new LoopContext(
        kind,
        label,
        /* breakContext */ this.breaks.length - 1,
        /* test */ null,
        /* continueDestSegments */ new Vec<u32>(64),
        /* entrySegments */ new Vec<u32>(64),
        continueForkContext.moved(),
        /* endOfInitSegments */ new Vec<u32>(64),
        /* testSegments */ new Vec<u32>(64),
        /* endOfTestSegments */ new Vec<u32>(64),
        /* updateSegments */ new Vec<u32>(64),
        /* endOfUpdateSegments */ new Vec<u32>(64),
        /* prevSegments */ new Vec<u32>(64),
        /* leftSegments */ new Vec<u32>(64),
        /* endOfLeftSegments */ new Vec<u32>(64),
      ),
    );
  }

  popLoopContext(this: Pinned<State>, cx: Pinned<Cx>): void {
    const store = cx.store;
    const context = this.loops.length > 0 ? this.loops.pop() : null;
    const popBreakContext = this.popBreakContext(store);
    if (!(context !== null && popBreakContext !== null)) return;
    const broken = popBreakContext.broken;
    const head = pinned(vecCopied(this.headSegments(), 64));
    switch (context.kind) {
      case LoopKind.While:
      case LoopKind.For:
        this.popChoiceContextOfLoop();
        makeLooped(cx, head.all(), context.continueDestSegments.all());
        break;
      case LoopKind.DoWhile: {
        const choice = this.popChoiceContextOfLoop();
        if (choice === null) return;
        if (!choice.isProcessed) {
          choice.whenTrue.add(store, head.all());
          choice.whenFalse.add(store, head.all());
        }
        if (context.test !== true) broken.addAll(choice.whenFalse);
        const size = choice.whenTrue.count;
        const count = Math.trunc(choice.whenTrue.list.length / size);
        for (let i = 0; i < count; i++) {
          const from = i * size;
          const to = from + size;
          const entry = subarray(choice.whenTrue.list.room, from, to);
          makeLooped(cx, entry, context.entrySegments.all());
        }
        break;
      }
      default:
        broken.add(store, head.all());
        makeLooped(cx, head.all(), context.leftSegments.all());
        break;
    }
    const last = this.forks.length - 1;
    if (this.forks.length === 0) return;
    const fork = this.forks.room[last];
    fork.replaceHead(store, (broken.isEmpty() ? pinned(fork.makeUnreachable(store, -1, -1)) : pinned(broken.makeNext(store, 0, -1))).all());
  }

  makeWhileTest(this: Pinned<State>, store: Pinned<Store>, test: boolean | null): void {
    const last = this.loops.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const fork = this.forks.room[last2];
    const testSegments = pinned(fork.makeNext(store, 0, -1));
    fork.replaceHead(store, testSegments.all());
    context.test = test;
    context.continueDestSegments.become(testSegments);
  }

  makeWhileBody(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.choices.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.choices.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[this.loops.length - 1];
    const choice = this.choices.room[last];
    const fork = this.forks.room[last2];
    if (!choice.isProcessed) {
      choice.whenTrue.add(store, fork.head());
      choice.whenFalse.add(store, fork.head());
    }
    if (context.test !== true) {
      const at = context.breakContext;
      if (at < this.breaks.length) this.breaks.room[at].broken.addAll(choice.whenFalse);
    }
    fork.replaceHead(store, choice.whenTrue.makeNext(store, 0, -1).all());
  }

  makeDoWhileBody(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.loops.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const fork = this.forks.room[last2];
    const bodySegments = pinned(fork.makeNext(store, -1, -1));
    fork.replaceHead(store, bodySegments.all());
    context.entrySegments.become(bodySegments);
  }

  makeDoWhileTest(this: Pinned<State>, store: Pinned<Store>, test: boolean | null): void {
    const last = this.loops.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const fork = this.forks.room[last2];
    context.test = test;
    if (!context.continueForkContext.isEmpty()) {
      context.continueForkContext.add(store, fork.head());
      fork.replaceHead(store, context.continueForkContext.makeNext(store, 0, -1).all());
    }
  }

  makeForTest(this: Pinned<State>, store: Pinned<Store>, test: boolean | null): void {
    const last = this.loops.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const fork = this.forks.room[last2];
    context.endOfInitSegments.become(vecCopied(fork.head(), 64));
    const testSegments: Pinned<Vec<u32>> = fork.makeNext(store, -1, -1);
    fork.replaceHead(store, testSegments.all());
    context.test = test;
    context.continueDestSegments.become(testSegments.clone());
    context.testSegments.become(testSegments);
  }

  /** `finalizeTestSegmentsOfFor` with the current contexts. */
  finalizeTestSegmentsOfFor(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.loops.length - 1;
    const last2 = this.choices.length - 1;
    if (!(this.loops.length > 0 && this.choices.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const choice = this.choices.room[last2];
    const fork = this.forks.room[this.forks.length - 1];
    if (!choice.isProcessed) {
      choice.whenTrue.add(store, fork.head());
      choice.whenFalse.add(store, fork.head());
      choice.whenNullish.add(store, fork.head());
    }
    if (context.test !== true) {
      const at = context.breakContext;
      if (at < this.breaks.length) this.breaks.room[at].broken.addAll(choice.whenFalse);
    }
    context.endOfTestSegments.become(choice.whenTrue.makeNext(store, 0, -1));
  }

  makeForUpdate(this: Pinned<State>, store: Pinned<Store>): void {
    if (this.loops.length > 0 && this.loops.room[this.loops.length - 1].testSegments.length !== 0) {
      this.finalizeTestSegmentsOfFor(store);
    } else {
      const last = this.loops.length - 1;
      if (this.loops.length > 0) {
        const context = this.loops.room[last];
        context.endOfInitSegments.become(vecCopied(this.forks.length > 0 ? this.forks.room[this.forks.length - 1].head() : [], 64));
      }
    }
    const last = this.loops.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const fork = this.forks.room[last2];
    const updateSegments: Pinned<Vec<u32>> = fork.makeDisconnected(store, -1, -1);
    fork.replaceHead(store, updateSegments.all());
    context.continueDestSegments.become(updateSegments.clone());
    context.updateSegments.become(updateSegments);
  }

  makeForBody(this: Pinned<State>, cx: Pinned<Cx>): void {
    const store = cx.store;
    const head = pinned(vecCopied(this.headSegments(), 64));
    const last = this.loops.length - 1;
    if (this.loops.length === 0) return;
    const context = this.loops.room[last];
    if (context.updateSegments.length !== 0) {
      context.endOfUpdateSegments.become(head);
      if (context.testSegments.length !== 0) makeLooped(cx, context.endOfUpdateSegments.all(), context.testSegments.all());
    } else if (context.testSegments.length !== 0) {
      this.finalizeTestSegmentsOfFor(store);
    } else {
      context.endOfInitSegments.become(head);
    }
    const last2 = this.loops.length - 1;
    const last3 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context2 = this.loops.room[last2];
    const fork = this.forks.room[last3];
    let bodySegments: Pinned<Vec<u32>> = context2.endOfTestSegments.clone();
    if (bodySegments.length === 0) {
      const prev = pinned(ForkContext.newEmpty(fork));
      prev.add(store, context2.endOfInitSegments.all());
      if (context2.endOfUpdateSegments.length !== 0) prev.add(store, context2.endOfUpdateSegments.all());
      bodySegments = prev.makeNext(store, 0, -1);
    }
    if (context2.continueDestSegments.length === 0) context2.continueDestSegments.become(bodySegments.clone());
    fork.replaceHead(store, bodySegments.all());
  }

  makeForInOfLeft(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.loops.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const fork = this.forks.room[last2];
    const leftSegments: Pinned<Vec<u32>> = fork.makeDisconnected(store, -1, -1);
    context.prevSegments.become(vecCopied(fork.head(), 64));
    fork.replaceHead(store, leftSegments.all());
    context.continueDestSegments.become(leftSegments.clone());
    context.leftSegments.become(leftSegments);
  }

  makeForInOfRight(this: Pinned<State>, store: Pinned<Store>): void {
    const last = this.loops.length - 1;
    const last2 = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[last];
    const fork = this.forks.room[last2];
    const temp = pinned(ForkContext.newEmpty(fork));
    temp.add(store, context.prevSegments.all());
    const rightSegments = pinned(temp.makeNext(store, -1, -1));
    context.endOfLeftSegments.become(vecCopied(fork.head(), 64));
    fork.replaceHead(store, rightSegments.all());
  }

  makeForInOfBody(this: Pinned<State>, cx: Pinned<Cx>): void {
    const store = cx.store;
    const last = this.forks.length - 1;
    if (!(this.loops.length > 0 && this.forks.length > 0)) return;
    const context = this.loops.room[this.loops.length - 1];
    const fork = this.forks.room[last];
    const temp = pinned(ForkContext.newEmpty(fork));
    temp.add(store, context.endOfLeftSegments.all());
    const bodySegments = pinned(temp.makeNext(store, -1, -1));
    makeLooped(cx, fork.head(), context.leftSegments.all());
    const at = context.breakContext;
    if (at < this.breaks.length) this.breaks.room[at].broken.add(store, fork.head());
    fork.replaceHead(store, bodySegments.all());
  }

  pushBreakContext(this: Pinned<State>, isBreakable: boolean, label: SemaAtom | null): void {
    "use inline";
    this.breaks.push(new BreakContext(isBreakable, label, this.newEmpty()));
  }

  popBreakContext(this: Pinned<State>, store: Pinned<Store>): Pinned<BreakContext> | null {
    const context: Pinned<BreakContext> | null = this.breaks.length > 0 ? this.breaks.pop() : null;
    if (context === null) return null;
    if (!context.isBreakable && !context.broken.isEmpty()) {
      const last = this.forks.length - 1;
      if (this.forks.length > 0) {
        const fork = this.forks.room[last];
        context.broken.add(store, fork.head());
        fork.replaceHead(store, context.broken.makeNext(store, 0, -1).all());
      }
    }
    return context;
  }

  /** `popBreakContext` for a labeled statement that's neither a loop nor a `switch`. */
  popBreakContextOfLabel(this: Pinned<State>, store: Pinned<Store>): void {
    this.popBreakContext(store);
  }

  makeBreak(this: Pinned<State>, store: Pinned<Store>, label: SemaAtom | null): void {
    if (!this.isReachable(store)) return;
    const all = this.breaks.all();
    let context: Pinned<BreakContext> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      if (label !== null ? it.label === label : it.isBreakable) {
        context = it;
        break;
      }
    }
    if (context !== null && this.forks.length > 0) {
      const fork = this.forks.room[this.forks.length - 1];
      context.broken.add(store, fork.head());
    }
    this.replaceHeadWith(store, Make.Unreachable);
  }

  makeContinue(this: Pinned<State>, cx: Pinned<Cx>, label: SemaAtom | null): void {
    const store = cx.store;
    if (!this.isReachable(store)) return;
    let context: Pinned<LoopContext> | null;
    if (label !== null) {
      const all = this.loops.all();
      let found: Pinned<LoopContext> | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i];
        if (item.label === label) {
          found = item;
          break;
        }
      }
      context = found;
    } else {
      const last = this.loops.length - 1;
      context = this.loops.length > 0 ? this.loops.room[last] : null;
    }
    if (context !== null && this.forks.length > 0) {
      const fork = this.forks.room[this.forks.length - 1];
      if (context.continueDestSegments.length === 0) {
        context.continueForkContext.add(store, fork.head());
      } else {
        makeLooped(cx, fork.head(), context.continueDestSegments.all());
        const kind = context.kind;
        if (kind === LoopKind.ForIn || kind === LoopKind.ForOf) {
          const at = context.breakContext;
          if (at < this.breaks.length) this.breaks.room[at].broken.add(store, fork.head());
        }
      }
    }
    this.replaceHeadWith(store, Make.Unreachable);
  }

  makeReturn(this: Pinned<State>, store: Pinned<Store>): void {
    if (this.isReachable(store)) {
      const head = pinned(vecCopied(this.headSegments(), 64));
      this.addReturned(store, head.all());
      this.replaceHeadWith(store, Make.Unreachable);
    }
  }

  makeThrow(this: Pinned<State>, store: Pinned<Store>): void {
    if (this.isReachable(store)) {
      const head = pinned(vecCopied(this.headSegments(), 64));
      this.addThrown(store, head.all());
      this.replaceHeadWith(store, Make.Unreachable);
    }
  }

  makeFinal(this: Pinned<State>, store: Pinned<Store>): void {
    "use inline";
    if (this.currentSegments.length > 0 && store.isReachable(this.currentSegments.room[0])) {
      store.addReturned(this.path, this.currentSegments.all());
    }
  }
}

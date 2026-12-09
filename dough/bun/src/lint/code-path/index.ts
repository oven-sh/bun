"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { subarray, u64, wrapU64 } from "dough";
import type { StmtTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { type Steps, hasCodePath, stepsOf } from "./analyzer.ts";
import { Reach, isEndReachable as codePathReachIsEndReachable } from "./reach.ts";
import { nodeTagsFrom3, nodeTagsFromStmtStmtTag, nodeTagsFrom_1293 } from "../rule.ts";
import type { File } from "../runner.ts";
import { isPropertyDefinition } from "../utils/ast-utils.ts";
import { MemberKind } from "../../sema/hir.ts";

export class CodePathData implements Value {
  constructor(
    public initialSegment: u32,
    readonly finalSegments: Inline<Pinned<Vec<u32>>>,
    readonly returnedSegments: Inline<Pinned<Vec<u32>>>,
    readonly thrownSegments: Inline<Pinned<Vec<u32>>>,
    readonly currentSegments: Inline<Pinned<Vec<u32>>>,
    /** The number of segments numbered so far, including ones nothing refers to. */
    public segmentCount: u32,
  ) {}

  moved(): CodePathData {
    return new CodePathData(
      this.initialSegment,
      this.finalSegments.moved(),
      this.returnedSegments.moved(),
      this.thrownSegments.moved(),
      this.currentSegments.moved(),
      this.segmentCount,
    );
  }

  become(this: Pinned<CodePathData>, other: CodePathData): void {
    this.initialSegment = other.initialSegment;
    this.finalSegments.become(other.finalSegments);
    this.returnedSegments.become(other.returnedSegments);
    this.thrownSegments.become(other.thrownSegments);
    this.currentSegments.become(other.currentSegments);
    this.segmentCount = other.segmentCount;
  }
}

export class SegmentData implements Value {
  constructor(
    readonly next: Inline<Pinned<Vec<u32>>>,
    readonly prev: Inline<Pinned<Vec<u32>>>,
    readonly allNext: Inline<Pinned<Vec<u32>>>,
    readonly allPrev: Inline<Pinned<Vec<u32>>>,
    /**
     * The entries of `allPrev` that come from the end of a loop. Sorted once the graph is
     * finished.
     */
    readonly loopedPrev: Inline<Pinned<Vec<u32>>>,
    public path: u32,
    /** Its 1-based number within its code path. */
    public number: u32,
    /** The epoch of the last `flattenUnused` call that visited it. */
    public mark: u32,
    public isReachable: boolean,
    /** True if it has been the current segment. Otherwise it's left out of the graph. */
    public isUsed: boolean,
    public isReturned: boolean,
    public isThrown: boolean,
  ) {}

  static blank(): SegmentData {
    return new SegmentData(
      new Vec<u32>(),
      new Vec<u32>(),
      new Vec<u32>(),
      new Vec<u32>(),
      new Vec<u32>(),
      /* path */ 0,
      /* number */ 0,
      /* mark */ 0,
      /* isReachable */ false,
      /* isUsed */ false,
      /* isReturned */ false,
      /* isThrown */ false,
    );
  }

  moved(): SegmentData {
    return new SegmentData(
      this.next.moved(),
      this.prev.moved(),
      this.allNext.moved(),
      this.allPrev.moved(),
      this.loopedPrev.moved(),
      this.path,
      this.number,
      this.mark,
      this.isReachable,
      this.isUsed,
      this.isReturned,
      this.isThrown,
    );
  }

  become(this: Pinned<SegmentData>, other: SegmentData): void {
    this.next.become(other.next);
    this.prev.become(other.prev);
    this.allNext.become(other.allNext);
    this.allPrev.become(other.allPrev);
    this.loopedPrev.become(other.loopedPrev);
    this.path = other.path;
    this.number = other.number;
    this.mark = other.mark;
    this.isReachable = other.isReachable;
    this.isUsed = other.isUsed;
    this.isReturned = other.isReturned;
    this.isThrown = other.isThrown;
  }
}

/**
 * True if a code path starts at `node`: the file, a function with a body, a static block (the
 * `Member`), or the initializer of a field that ESLint treats as a `PropertyDefinition`, which
 * excludes `accessor` fields.
 */
export function startsCodePath(node: Node): boolean {
  switch (node.kind) {
    case NodeKind.File:
      return true;
    case NodeKind.Func: {
      const func = node.value;
      return hasCodePath(func);
    }
    case NodeKind.Member: {
      const member = node.value;
      return member.kind() === MemberKind.StaticBlock;
    }
    case NodeKind.Expr: {
      const e = node.value;
      const parent = e.parent();
      if (parent.kind === NodeKind.Member) {
        const member = parent.value;
        if (isPropertyDefinition(member) && member.init()?.eq2(e) === true) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * `Func.codePathSteps` for a single code path: the file's (`Node.File`), a function's
 * (`Node.Func`), a static block's (`Node.Member`) or a field initializer's (`Node.Expr`). A
 * nested code path starts and ends immediately, and its contents are skipped.
 */
export function stepsOfCodePath(root: Node, enter: Wide, exit: Wide): Steps {
  return stepsOf(root, enter, exit, true);
}

/**
 * `Func.codePathSteps` for a single code path: the file's (`Node.File`), a function's
 * (`Node.Func`), a static block's (`Node.Member`) or a field initializer's (`Node.Expr`). A
 * nested code path starts and ends immediately, and its contents are skipped.
 */
export function stepsOfCodePath_StmtStmtTags28StmtStmtTags2(root: Node, enter: Lasting<StmtTag[]>, exit: [StmtTag, StmtTag]): Steps {
  return stepsOf(root, nodeTagsFrom_1293(enter, nodeTagsFromStmtStmtTag), nodeTagsFrom3(exit, nodeTagsFromStmtStmtTag), true);
}

/**
 * `Func.codePathSteps` for a single code path: the file's (`Node.File`), a function's
 * (`Node.Func`), a static block's (`Node.Member`) or a field initializer's (`Node.Expr`). A
 * nested code path starts and ends immediately, and its contents are skipped.
 */
export function stepsOfCodePath_StmtStmtTags2StmtStmtTag(root: Node, enter: [StmtTag, StmtTag], exit: StmtTag): Steps {
  "use inline";
  return stepsOf(root, nodeTagsFrom3(enter, nodeTagsFromStmtStmtTag), nodeTagsFromStmtStmtTag(exit), true);
}

/** `Func.isEndReachable` for the file's code path. */
export function isEndReachable(self: File): boolean {
  "use inline";
  const reach = self.lazy.codePaths.reach;
  if (reach !== null) return reach.isEndReachable;
  return codePathReachIsEndReachable({ kind: NodeKind.File, value: self }, null);
}

export function reach(self: File): Pinned<Reach> {
  "use inline";
  return (self.lazy.codePaths.reach ??= Reach.new(self));
}

/** True if `Stmt.isReachable` is false for some statement. */
export function hasUnreachableStatements(self: File): boolean {
  "use inline";
  return reach(self).hasUnreachable;
}

export class CodePath implements Value {
  constructor(
    readonly file: File,
    readonly id: u32,
  ) {}

  eq(other: CodePath): boolean {
    return this.id === other.id;
  }

  static new(file: File, id: u32): CodePath {
    return new CodePath(file, id);
  }

  read<T>(read: (a: Pinned<CodePathData>) => T): T {
    "use inline";
    return read(this.file.lazy.codePaths.paths.room[this.id]);
  }

  readVec(read: (a: Pinned<CodePathData>) => Pinned<Vec<Segment>>): Vec<Segment> {
    "use inline";
    return read(this.file.lazy.codePaths.paths.room[this.id]).moved();
  }

  segments(read: (a: Pinned<CodePathData>) => Lasting<u32[]>): Vec<Segment> {
    const file = this.file;
    return this.readVec(path => {
      const all = read(path);
      const vec = pinned(new Vec<Segment>(64));
      vec.reserve(all.length);
      for (const item of all) vec.push(new Segment(file, item));
      return vec;
    });
  }

  initialSegment(): Segment {
    "use inline";
    return new Segment(
      this.file,
      this.read(path => path.initialSegment),
    );
  }

  /** `returnedSegments` and `thrownSegments` together. */
  finalSegments(): Vec<Segment> {
    "use inline";
    return this.segments(path => path.finalSegments.all());
  }

  /** The segments that end with a `return`, or with the end of the function. */
  returnedSegments(): Vec<Segment> {
    "use inline";
    return this.segments(path => path.returnedSegments.all());
  }

  thrownSegments(): Vec<Segment> {
    "use inline";
    return this.segments(path => path.thrownSegments.all());
  }

  /**
   * The segments that the walk's current node belongs to, meaning those that have started but
   * not ended. Empty once the code path has ended.
   *
   * There's more than one only in a `finally` block.
   */
  currentSegments(): Vec<Segment> {
    "use inline";
    return this.segments(path => path.currentSegments.all());
  }

  /**
   * True if the walk's current node is reachable, meaning one of `CodePath.currentSegments`
   * is.
   */
  isCurrentReachable(): boolean {
    const segments = this.file.lazy.codePaths.segments;
    return this.read(path => {
      return path.currentSegments.all().some(x => segments.room[x].isReachable);
    });
  }

  /**
   * Calls `visit` with every reachable segment, starting at the initial segment. A segment is
   * visited after all its predecessors, except those that loop back to it.
   */
  traverseSegments(visit: (a: Segment, b: Pinned<Traversal>) => void): void {
    this.traverseSegmentsBetween(null, null, visit);
  }

  /**
   * ESLint's `traverseSegments({ first, last }, callback)`: starts at `first`, or the initial
   * segment if `null`, and doesn't go past `last`.
   */
  traverseSegmentsBetween(first: Segment | null, last: Segment | null, visit: (a: Segment, b: Pinned<Traversal>) => void): void {
    const file = this.file;
    const store = file.lazy.codePaths;
    const start = first !== null ? first.id : this.read<u32>(path => path.initialSegment);
    const last2 = last !== null ? last.id : null;
    const visited = pinned(Numbers.default());
    const skipped = pinned(Numbers.default());
    const stack = pinned(new Vec<[u32, u32]>(128));
    stack.push([start, 0]);
    while (stack.length > 0) {
      const id = stack.room[stack.length - 1][0];
      const index = stack.room[stack.length - 1][1];
      const segments = store.segments;
      const segment = segments.room[id];
      if (index === 0) {
        const holds =
          visited.has(segment) ||
          (id !== start &&
            !segment.prev
              .all()
              .every(
                x => visited.has(segments.room[x]) || !(searchBy(segment.loopedPrev.all(), x2 => orderOf(x2, x)) instanceof ThrownUsize),
              ));
        if (holds) {
          if (stack.length > 0) stack.pop();
          continue;
        }
        visited.add(segment);
        const isSkipped =
          !skipped.isEmpty() &&
          segment.prev.length !== 0 &&
          segment.prev
            .all()
            .every(
              x => skipped.has(segments.room[x]) || !(searchBy(segment.loopedPrev.all(), x2 => orderOf(x2, x)) instanceof ThrownUsize),
            );
        if (isSkipped) {
          skipped.add(segment);
        } else {
          const { path: number, number: number2 } = segment;
          const traversal = pinned(Traversal.default());
          visit(new Segment(file, id), traversal);
          if (traversal.isSkipped || last2 === id) skipped.addNumber([number, number2]);
          if (traversal.isBroken) break;
        }
      }
      const next = store.segments.room[id].next;
      const next2: [u32, boolean] | null = index < next.length ? [next.room[index], index + 1 === next.length] : null;
      const last = stack.length - 1;
      if (next2 !== null && next2[1] && stack.length > 0) {
        const next = next2[0];
        stack.room[last] = [next, 0];
      } else if (next2 !== null && !next2[1] && stack.length > 0) {
        const next = next2[0];
        stack.room[last] = [stack.room[last][0], (stack.room[last][1] + 1) >>> 0];
        stack.push([next, 0]);
      } else {
        if (stack.length > 0) stack.pop();
      }
    }
  }
}

/** The `controller` of ESLint's `traverseSegments`. */
export class Traversal implements Value {
  constructor(
    public isSkipped: boolean,
    readonly isBroken: boolean,
  ) {}

  static default(): Traversal {
    return new Traversal(false, false);
  }

  /**
   * ESLint's `controller.skip()`: skips everything that can only be reached through this
   * segment.
   */
  skip(this: Pinned<Traversal>): void {
    this.isSkipped = true;
  }
}

/** A set of segments from one code path, with one bit per segment number. */
class Numbers implements Value {
  constructor(
    public path: u32 | null,
    readonly bits: Inline<Pinned<Vec<u64>>>,
  ) {}

  static default(): Numbers {
    return new Numbers(null, new Vec<u64>(64));
  }

  isEmpty(this: Pinned<Numbers>): boolean {
    return this.path === null;
  }

  has(this: Pinned<Numbers>, segment: Pinned<SegmentData>): boolean {
    const at = Math.trunc(segment.number / 64);
    const word = at < this.bits.length ? this.bits.room[at] : 0n;
    return this.path === segment.path && (word & wrapU64(1n << u64(segment.number % 64))) !== 0n;
  }

  add(this: Pinned<Numbers>, segment: Pinned<SegmentData>): void {
    this.addNumber([segment.path, segment.number]);
  }

  addNumber(this: Pinned<Numbers>, given: [u32, u32]): void {
    const [path, number] = given;
    if (this.path === null) this.path = path;
    if (this.path !== path) return;
    const word = Math.trunc(number / 64);
    if (this.bits.length <= word) this.bits.resize(word + 1, 0n);
    this.bits.room[word] |= wrapU64(1n << u64(number % 64));
  }
}

export class Segment implements Value {
  constructor(
    readonly file: File,
    readonly id: u32,
  ) {}

  index(): u32 {
    return this.id;
  }

  eq(other: Segment): boolean {
    return this.id === other.id;
  }

  static new(file: File, id: u32): Segment {
    return new Segment(file, id);
  }

  read<T>(read: (a: Pinned<SegmentData>) => T): T {
    "use inline";
    return read(this.file.lazy.codePaths.segments.room[this.id]);
  }

  readVec(read: (a: Pinned<SegmentData>) => Pinned<Vec<Segment>>): Vec<Segment> {
    "use inline";
    return read(this.file.lazy.codePaths.segments.room[this.id]).moved();
  }

  others(read: (a: Pinned<SegmentData>) => Lasting<u32[]>): Vec<Segment> {
    const file = this.file;
    return this.readVec(segment => {
      const all = read(segment);
      const vec = pinned(new Vec<Segment>(64));
      vec.reserve(all.length);
      for (const item of all) vec.push(new Segment(file, item));
      return vec;
    });
  }

  isReachable(): boolean {
    "use inline";
    return this.read(segment => segment.isReachable);
  }

  codePath(): CodePath {
    "use inline";
    return new CodePath(
      this.file,
      this.read(segment => segment.path),
    );
  }

  /** The reachable segments that follow. */
  nextSegments(): Vec<Segment> {
    "use inline";
    return this.others(segment => segment.next.all());
  }

  /** The reachable segments that precede. */
  prevSegments(): Vec<Segment> {
    "use inline";
    return this.others(segment => segment.prev.all());
  }

  /** The preceding segments, including unreachable ones. */
  allPrevSegments(): Vec<Segment> {
    "use inline";
    return this.others(segment => segment.allPrev.all());
  }
}

/**
 * The set of current segments that many ESLint rules maintain, along with the stack of sets for
 * the enclosing code paths. The rule calls each method on the `Event` of the same name.
 *
 * `CodePath.currentSegments` gives the same set without the bookkeeping. This is for a rule
 * that doesn't track the current `CodePath`.
 */
export class CurrentSegments implements Value {
  constructor(
    /** The outermost code path's segments come first. */
    readonly segments: Inline<Pinned<Vec<Segment>>>,
    /** Where each code path's segments start in `segments`. */
    readonly starts: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): CurrentSegments {
    return new CurrentSegments(this.segments.moved(), this.starts.moved());
  }

  static default(): CurrentSegments {
    "use inline";
    return new CurrentSegments(new Vec<Segment>(64), new Vec<u32>(64));
  }

  codePathStart(this: Pinned<CurrentSegments>): void {
    this.starts.push(this.segments.length);
  }

  codePathEnd(this: Pinned<CurrentSegments>): void {
    "use inline";
    const x = this.starts.length > 0 ? this.starts.pop() : null;
    const start = x ?? 0;
    this.segments.truncate(start);
  }

  /** Also for `unreachable_segment_start`. */
  segmentStart(this: Pinned<CurrentSegments>, segment: Segment): void {
    this.segments.push(segment);
  }

  /** Also for `unreachable_segment_end`. */
  segmentEnd(this: Pinned<CurrentSegments>, segment: Segment): void {
    const start = this.starts.length > 0 ? this.starts.room[this.starts.length - 1] : 0;
    const all = this.segments.all();
    const at = positionFrom(start, all.length, i => all[i].eq(segment));
    if (at !== null) this.segments.remove(start + at);
  }

  /** The innermost code path's segments, in the order they started. */
  asSlice(this: Pinned<CurrentSegments>): Lasting<Segment[]> {
    "use inline";
    const start = this.starts.length > 0 ? this.starts.room[this.starts.length - 1] : 0;
    return start <= this.segments.length ? subarray(this.segments.room, start, this.segments.length) : [];
  }
}

/** A code path event, with the arguments ESLint passes to the matching listener. */
export const enum EventKind {
  CodePathStart,
  CodePathEnd,
  SegmentStart,
  SegmentEnd,
  UnreachableSegmentStart,
  UnreachableSegmentEnd,
  SegmentLoop,
}
export type Event =
  | { readonly kind: EventKind.CodePathStart; readonly first: CodePath; readonly second: Node }
  | { readonly kind: EventKind.CodePathEnd; readonly first: CodePath; readonly second: Node }
  | { readonly kind: EventKind.SegmentStart; readonly first: Segment; readonly second: Node }
  | { readonly kind: EventKind.SegmentEnd; readonly first: Segment; readonly second: Node }
  | { readonly kind: EventKind.UnreachableSegmentStart; readonly first: Segment; readonly second: Node }
  | { readonly kind: EventKind.UnreachableSegmentEnd; readonly first: Segment; readonly second: Node }
  | { readonly kind: EventKind.SegmentLoop; readonly first: Segment; readonly second: Segment; readonly third: Node };

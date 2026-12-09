"use on demand";
"use among threads";
import { orderOf } from "../../rust/core.ts";
import { Wide } from "../../rust/wide.ts";
import { int, u64 } from "dough";
import { Literal, nodePackedNode, nodeSpannedSpan } from "../ahead.ts";
import type { Packed } from "./ast/node.ts";
import type { Node } from "./ast/walk.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../model/rustc-hash.ts";

export function spannedSpan<T extends SpannedSpan>(self: T): Span {
  "use inline";
  if (self instanceof Literal) return self.spannedSpan();
  if ("span" in self) return self.span();
  return nodeSpannedSpan(self);
}

export type SpannedSpan = Literal | { span(): Span } | Node;

export function spannedPackedNode<T extends SpannedPackedNode>(self: T): Packed | null {
  "use inline";
  if ("packedNode" in self) return self.packedNode();
  if ("kind" in self) return nodePackedNode(self);
  return SpannedPackedNode_107(self);
}

export type SpannedPackedNode = { packedNode(): Packed | null } | Node | SpannedSpan;

/** A byte range in the source text. */
export class Span implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}

  withStart(value: u32): Span {
    "use inline";
    return new Span(value, this.end);
  }

  withEnd(value: u32): Span {
    "use inline";
    return new Span(this.start, value);
  }

  equals(span: Span): boolean {
    return this.start === span.start && this.end === span.end;
  }

  eq(other: Span): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  span(): Span {
    return this;
  }

  cmp(other: Span): int {
    "use inline";
    const cmp = orderOf(this.start, other.start);
    if (cmp === 0) return orderOf(this.end, other.end);
    return cmp;
  }

  static default(): Span {
    return new Span(0, 0);
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    state.writeU32(this.start);
    state.writeU32(this.end);
  }

  static new(start: u32, end: u32): Span {
    return new Span(start, end);
  }

  /** An empty span at `at`. */
  static empty(at: u32): Span {
    return new Span(at, at);
  }

  len(): u32 {
    return Math.max(this.end - this.start, 0);
  }

  isEmpty(): boolean {
    return this.end <= this.start;
  }

  /**
   * A sort key that puts nested spans in tree-walk order: by start, then the longer span first, then by `rank`, then
   * by `index` (the low 32 bits). Lists of these keys are plain `u128`s, so they all share one sort instantiation.
   */
  sortKey(rank: u16, index: usize): Wide {
    "use inline";
    const range = new Wide(u64(this.start), 0n).shl(32).or(new Wide(u64(0xffffffff - this.end), 0n));
    return range
      .shl(64)
      .or(new Wide(u64(rank), 0n).shl(32))
      .or(new Wide(u64(index), 0n));
  }

  /** From the start of `self` to the end of `other`. */
  to(other: Span): Span {
    return new Span(this.start, other.end);
  }

  /** The gap between the end of `self` and the start of `other`. */
  between(other: Span): Span {
    return new Span(this.end, other.start);
  }

  /** From the end of `previous` to `end`. */
  static after(previous: Span, end: u32): Span {
    return new Span(previous.end, end);
  }

  /** From `start` to the start of `next`. */
  static before(start: u32, next: Span): Span {
    return new Span(start, next.start);
  }

  contains(other: Span): boolean {
    "use inline";
    return this.start <= other.start && other.end <= this.end;
  }

  containsOffset(offset: u32): boolean {
    "use inline";
    return this.start <= offset && offset < this.end;
  }

  /** Drops the first `start` and the last `end` bytes. */
  shrink(start: u32, end: u32): Span {
    return new Span((this.start + start) >>> 0, Math.max(this.end - end, 0));
  }

  range(): [usize, usize] {
    return [this.start, Math.max(this.end, this.start)];
  }
}

/** Returns the node if this is one. */
function SpannedPackedNode_107<Self>(self: Self): Packed | null {
  return null;
}

export function span<T_ extends SpannedSpan>(self: T_): Span {
  return spannedSpan(self);
}

/** A line and column as ESLint counts them: 1-based lines, 0-based columns in UTF-16 code units. */
export class Position implements Value {
  constructor(
    readonly line: u32,
    readonly column: u32,
  ) {}
}

export class OfSpanSpan {
  static hashOne(self: Span): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Span, other: Span): boolean {
    "use inline";
    return self.eq(other);
  }
}

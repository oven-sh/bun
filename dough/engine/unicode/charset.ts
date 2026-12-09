"use dough";
import type { CodePoint, First } from "../index.ts";

export const BEYOND = 0x110000;

const enum Keep {
  OnlyFirst = 2,
  Both = 8,
  OnlyOne = 6,
  Any = 14,
}

/** A set of code points. */
export class CharSet {
  private inverse: CharSet | null = null;
  private narrow: CharSet | null = null;
  /** What regular expressions have made of it. */
  first: First | null = null;
  bitmap: Fixed<u32> | null = null;

  /** In order: the first member, the first code point after it that is none, the next member... */
  constructor(readonly bounds: u32[]) {}

  static range(first: CodePoint, last: CodePoint): CharSet {
    return new CharSet([first, last + 1]);
  }

  isEmpty(): boolean {
    return this.bounds.length === 0;
  }

  /** How many bounds are not above `c`. */
  private rank(c: u32): u32 {
    const bounds = this.bounds;
    let lo = 0;
    let hi: int = bounds.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bounds[mid] <= c) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  has(c: u32): boolean {
    return (this.rank(c) & 1) !== 0;
  }

  hasAnyIn(first: u32, last: u32): boolean {
    const at = this.rank(first);
    return (at & 1) !== 0 || (at < this.bounds.length && this.bounds[at] <= last);
  }

  size(): int {
    let n = 0;
    for (let i = 0; i < this.bounds.length; i += 2) n += this.bounds[i + 1] - this.bounds[i];
    return n;
  }

  equals(other: CharSet): boolean {
    return this === other || (this.bounds.length === other.bounds.length && this.bounds.every((b, i) => b === other.bounds[i]));
  }

  /** Only for a set that is being made. */
  add(first: u32, last: u32): void {
    const bounds = this.bounds;
    const n = bounds.length;
    if (n === 0 || first > bounds[n - 1]) {
      bounds.push(first, last + 1);
      return;
    }
    let from: int = this.rank(first);
    const to = this.rank(last + 1);
    if ((from & 1) === 0 && from > 0 && bounds[from - 1] === first) from--;
    if ((from & 1) !== 0) {
      if ((to & 1) === 0) bounds.splice(from, to - from, last + 1);
      else if (to > from) bounds.splice(from, to - from);
    } else if ((to & 1) === 0) {
      bounds.splice(from, to - from, first, last + 1);
    } else {
      bounds.splice(from, to - from, first);
    }
  }

  private combine(other: CharSet, keep: Keep): CharSet {
    const a = this.bounds;
    const b = other.bounds;
    const out: u32[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      const at = Math.min(i < a.length ? a[i] : BEYOND, j < b.length ? b[j] : BEYOND);
      if (i < a.length && a[i] === at) i++;
      if (j < b.length && b[j] === at) j++;
      if (((keep >> ((i & 1) + (j & 1) * 2)) & 1) !== (out.length & 1)) out.push(at);
    }
    return new CharSet(out);
  }

  below(limit: u32): CharSet {
    return limit === 256 ? (this.narrow ??= this.cut(limit)) : this.cut(limit);
  }

  private cut(limit: u32): CharSet {
    const at = this.rank(limit - 1);
    if (at === this.bounds.length || ((at & 1) !== 0 && this.bounds[at] === limit && at + 1 === this.bounds.length)) return this;
    const bounds = this.bounds.slice(0, at);
    if ((at & 1) !== 0) bounds.push(limit);
    return new CharSet(bounds);
  }

  hasAllIn(first: u32, last: u32): boolean {
    const at = this.rank(first);
    return (at & 1) !== 0 && this.bounds[at] > last;
  }

  union(other: CharSet): CharSet {
    return this.combine(other, Keep.Any);
  }

  intersection(other: CharSet): CharSet {
    return this.combine(other, Keep.Both);
  }

  without(other: CharSet): CharSet {
    return this.combine(other, Keep.OnlyFirst);
  }

  toggling(other: CharSet): CharSet {
    return this.combine(other, Keep.OnlyOne);
  }

  complement(): CharSet {
    return (this.inverse ??= ALL_CHARS.without(this));
  }
}

export const NO_CHARS = new CharSet([]);
export const ALL_CHARS = new CharSet([0, BEYOND]);

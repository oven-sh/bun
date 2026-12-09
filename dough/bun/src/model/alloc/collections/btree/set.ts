"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { Vec } from "../../../../../rust/vec.ts";
import { int } from "dough";
import { ThrownUsizeAndUsize } from "../../../../common/records.ts";
import { placeOf, placeOf_UsizeUsize, put, taken } from "./map.ts";

export class BTreeSet<T> implements Value {
  constructor(
    readonly all: Inline<Pinned<Vec<Pinned<Vec<T>>>>>,
    public len: usize,
  ) {}

  become(this: Pinned<BTreeSet<T>>, other: BTreeSet<T>): void {
    this.all.become(other.all);
    this.len = other.len;
  }

  moved(): BTreeSet<T> {
    return new BTreeSet<T>(this.all.moved(), this.len);
  }

  static default(): Pinned<BTreeSet<[u32, Pinned<Vec<Pinned<Buf>>>]>> {
    return BTreeSet.default2();
  }

  first(this: Pinned<BTreeSet<T>>): T | null {
    "use inline";
    if (this.all.length === 0) return null;
    const all = this.all.room[0];
    return all.length > 0 ? all.room[0] : null;
  }

  popFirst(this: Pinned<BTreeSet<usize>>): usize | null {
    if (this.len < 1) return null;
    this.len -= 1;
    return taken<usize>(this.all, [0, 0]);
  }

  iter(this: Pinned<BTreeSet<T>>): Iter<T> {
    "use inline";
    return new Iter<T>(new Range<T>(this.all.all(), [0, 0], [this.all.length, 0]));
  }

  insert(this: Pinned<BTreeSet<T>>, value: T, cmp: (self: T, other: T) => int): boolean {
    const result = placeOf<T>(this.all.all(), value, cmp);
    if (!(result instanceof ThrownUsizeAndUsize)) return false;
    const place = result.error;
    this.len++;
    put<T>(this.all, place, value);
    return true;
  }

  insert_2(this: Pinned<BTreeSet<usize>>, value: usize): boolean {
    const result = placeOf_UsizeUsize(this.all.all(), value);
    if (!(result instanceof ThrownUsizeAndUsize)) return false;
    const place = result.error;
    this.len++;
    put<usize>(this.all, place, value);
    return true;
  }

  remove(this: Pinned<BTreeSet<T>>, value: T, cmp: (self: T, other: T) => int): boolean {
    const place = placeOf<T>(this.all.all(), value, cmp);
    if (!!(place instanceof ThrownUsizeAndUsize)) return false;
    this.len--;
    taken(this.all, place);
    return true;
  }

  static default2<T>(): BTreeSet<T> {
    "use inline";
    return new BTreeSet<T>(new Vec<Pinned<Vec<T>>>(), 0);
  }
}

export class Iter<T> implements Value {
  constructor(readonly value: Inline<Pinned<Range<T>>>) {}
}

export class Range<T> implements Value {
  constructor(
    public all: Lasting<Pinned<Vec<T>>[]>,
    public from: [usize, usize],
    public to: [usize, usize],
  ) {}
}

export class IntoIter<T> implements Value {
  constructor(readonly reversed: Pinned<Vec<T>>) {}
}

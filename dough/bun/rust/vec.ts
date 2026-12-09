// `Vec<T>` as an object whose slices last, and what is done with slices. For what tools/from-rust/exact makes.
import { addressOfElement, bitOf, check, copyOver, enlarged, isSamePlace, lastingOf, makeRoom, nearby } from "dough";
import { subarray, swap, widened } from "dough";
import { unreachable } from "./core.ts";
import { allFrom, ThrownUsize } from "./lists.ts";

const MOST = 0x3fffffff, LEAPS = MOST + 1, LEAPS_FROM = 128, FEW = 20, MOST_TAKEN = 1 << 15;

/** A slice or bytes */
export interface SliceOf<T> extends Iterable<T> {
  readonly length: usize;
  [at: usize]: T;
  some(test: (x: T) => unknown): boolean;
  every(test: (x: T) => unknown): boolean;
}
/** A `Vec`, `Records` or a `Buf` */
export interface VecLike<T> {
  room: SliceOf<T>;
  length: usize;
  moved(): this;
  become(other: this): void;
  reserve(more: usize): void;
  push(x: T): void;
  pop(): T;
  truncate(length: usize): void;
  insert(at: usize, x: T): void;
  remove(at: usize): T;
  swapRemove(at: usize): T;
}
/** A `Vec` or `Records` */
export interface ListLike<T> extends VecLike<T> {
  room: Lasting<T[]>;
  all(): Lasting<T[]>;
  add(items: Lasting<T[]>): void;
  capacity(): usize;
}
export type ItemOf<T> = T extends Lasting<(infer X)[]> ? X : T extends Pinned<Vec<infer X>> ? X : never;

/** The heap has no pages for what is not filled of it, if it is long and without references. */
export const roomAhead = <T extends Copy>(count: usize): Lasting<T[]> => widened<T>(widened<T>([], 1), count);

export class Vec<T extends Copy> implements Value {
  room: Lasting<T[]>;
  length: u32 = 0;
  /** The room that is made as soon as there is something to fill it with */
  private wanted: u32 = 0;

  constructor(bytesNearby: u16 = 64) {
    "use inline";
    this.room = nearby<T>(bytesNearby);
  }

  moveTo(room: Lasting<T[]>): Lasting<T[]> {
    return (this.room = room);
  }

  all(): Lasting<T[]> {
    return subarray(this.room, 0, this.length);
  }

  capacity(): usize {
    return Math.max(this.room.length, this.wanted & MOST);
  }

  clone(): Vec<T> {
    return vecOf<T>(this.all().slice());
  }

  moved(): Vec<T> {
    const it = new Vec<T>();
    it.become(this);
    return it;
  }

  /** Of one that nothing uses any more */
  takeRoomOf(other: Pinned<Vec<T>>): void {
    if (this.length === 0 && other.room.length <= MOST_TAKEN) this.room = other.room;
  }

  /** Leaves it empty. */
  taken(): Vec<T> {
    const it = this.moved();
    this.become(new Vec<T>());
    return it;
  }

  become(other: Vec<T>): void {
    this.room = other.room;
    this.length = other.length;
    this.wanted = other.wanted;
  }

  private grow(more: usize): void {
    "use noinline";
    this.growTo(Math.max(this.length + more, this.room.length * 2));
  }

  private grown(): Lasting<T[]> {
    "use cold";
    return this.growTo(this.length * 2);
  }

  private growTo(least: usize): Lasting<T[]> {
    const asked = this.wanted > MOST && least < LEAPS_FROM ? 0 : this.wanted & MOST, wanted = Math.max(least, asked, this.length === 0 && asked > 0 ? 0 : 4);
    if (this.wanted > MOST && this.length === 0 && asked >= least * 2) return this.moveTo(roomAhead<T>(wanted));
    return this.moveTo(widened(this.all(), wanted));
  }

  reserve(more: usize): void {
    if (this.length + more <= this.room.length) return;
    if (this.length > 0) this.grow(more);
    else {
      this.wanted = Math.max(this.wanted > MOST ? 0 : this.wanted, Math.min(more, MOST));
      this.moveTo([]);
    }
  }

  /** If it has to grow, then so far at once. The heap has no pages for what is not filled of a long room that has been got by a leap. */
  growsTo(most: usize): void {
    this.wanted = LEAPS + Math.min(most, MOST);
  }

  /** All the room that has been asked for */
  realized(make: () => T): Lasting<T[]> {
    if (this.wanted > this.room.length && this.wanted <= MOST) this.moveTo(enlarged(this.all(), this.wanted, make()));
    return this.room;
  }

  /** By what there is room for */
  lengthen(most: usize, filler: T): void {
    this.length += Math.min(most, this.realized(() => filler).length - this.length);
  }

  putAt(at: usize, x: T): void {
    this.realized(() => x)[at] = x;
  }

  writeAt(at: usize, items: Lasting<T[]>): void {
    if (items.length > 0)
      copyOver(
        this.realized(() => items[0]),
        at,
        items,
      );
  }

  push(x: T): void {
    const [n, room] = [this.length, this.room];
    if (n < room.length) room[n] = x;
    else this.grown()[n] = x;
    this.length = n + 1;
  }

  pushAll<A extends T[]>(...all: A): void {
    for (const x of all) this.push(x);
  }

  pop(): T {
    return this.room[--this.length];
  }

  add(items: Lasting<T[]>): void {
    if (items.length === 0) return;
    if (this.length + items.length > this.room.length) this.grow(items.length);
    copyOver(this.room, this.length, items);
    this.length += items.length;
  }

  addFromWithin(from: usize, to: usize): void {
    this.reserve(to - from);
    this.add(subarray(this.room, from, to));
  }

  addMade(from: usize, to: usize, make: (x: T) => T): void {
    for (let i = from; i < to; i++) this.push(make(this.room[i]));
  }

  prependFrom(other: Vec<T>): void {
    this.splice(0, 0, other);
    other.length = 0;
  }

  truncate(length: usize): void {
    if (length < this.length) this.length = length;
  }

  resize(length: usize, x: T): void {
    if (length > this.room.length) this.grow(length - this.length);
    const from = this.length, some = typeof x === "number" || typeof x === "bigint" ? length : Math.min(length, from + 32);
    if (length > from) this.room.fill(x, from, some);
    for (let at = some; at < length; at += Math.min(at - from, 512)) this.room.copyWithin(at, from, from + Math.min(at - from, 512, length - at));
    this.length = length;
  }

  resizeWith(length: usize, make: () => T): void {
    this.truncate(length);
    this.reserve(length - this.length);
    while (this.length < length) this.push(make());
  }

  insert(at: usize, x: T): void {
    this.push(x);
    this.room.copyWithin(at + 1, at, this.length - 1);
    this.all()[at] = x;
  }

  remove(at: usize): T {
    const x = this.all()[at];
    this.room.copyWithin(at, at + 1, this.length--);
    this.room[this.length] = x;
    return x;
  }

  swapRemove(at: usize): T {
    swap(this.all(), at, this.length - 1);
    const x = this.pop();
    if (this.length === 0) this.moveTo([]);
    else if (this.room.length <= ((this.length & (this.length - 1)) === 0 ? 1024 : 32)) this.room.fill(this.room[0], this.length);
    return x;
  }

  /** What stays behind the end keeps nothing alive. */
  swapRemoveNumber(at: usize): T {
    const x = this.all()[at];
    this.room[at] = this.pop();
    return x;
  }

  retain(keeps: (x: T) => boolean): void {
    let n = 0;
    for (let i = 0; i < this.length; i++) if (keeps(this.room[i])) swap(this.room, n++, i);
    this.length = n;
  }

  /** `isSame` is asked about the place of an element, and that of the last one that stays. */
  dedupAt(isSame: (i: usize, k: usize) => boolean): void {
    let n = Math.min(this.length, 1);
    for (let i = 1; i < this.length; i++) if (!isSame(i, n - 1)) swap(this.room, n++, i);
    this.length = n;
  }

  dedup(isSame: (a: T, b: T) => boolean): void {
    this.dedupAt((i, k) => isSame(this.room[k], this.room[i]));
  }

  drain(from: usize, to: usize): Vec<T> {
    const gone = vecOf<T>(subarray(this.all(), from, to).slice());
    this.cut(from, to);
    copyOver(this.room, this.length, gone.room);
    return gone;
  }

  cut(from: usize, to: usize): void {
    check(from <= to && to <= this.length);
    this.room.copyWithin(from, to, this.length);
    this.length -= to - from;
  }

  /** It is there until something is added. */
  drainFrom(from: usize): Lasting<T[]> {
    check(from <= this.length);
    const gone = subarray(this.all(), from);
    this.length = from;
    return gone;
  }

  splitOff(at: usize): Vec<T> {
    return this.drain(at, this.length);
  }

  splice(from: usize, to: usize, others: Vec<T>): void {
    const rest = this.splitOff(to);
    this.length = from;
    this.add(others.all());
    this.add(rest.room);
  }
}

export function pinned<T>(x: Own<T>): Pinned<T> {
  return x;
}

export function mappedList<T extends Copy, U extends Copy>(all: Lasting<T[]>, as: (x: T) => U): Pinned<Vec<U>> {
  "use inline";
  const to = pinned(new Vec<U>());
  to.reserve(all.length);
  for (const x of all) to.push(as(x));
  return to;
}

export function vecOf<T extends Copy>(all: Lasting<T[]>): Vec<T> {
  const it = new Vec<T>();
  it.moveTo(all);
  it.length = all.length;
  return it;
}

export const exactCopy = <T extends Copy>(all: Lasting<T[]>): Lasting<T[]> => subarray(widened(all, all.length), 0, all.length);

/** What has been used of a room that nobody looks at again */
export function shrunk<T extends Copy>(room: Lasting<T[]>, length: usize): Lasting<T[]> {
  const used = subarray(room, 0, length);
  return length * 4 >= room.length * 3 ? used : exactCopy(used);
}

export function vecFilled<T extends Copy>(count: usize, x: T): Vec<T> {
  "use inline";
  const it = new Vec<T>();
  it.resize(count, x);
  return it;
}

export function vecCopied<T extends Copy>(all: Lasting<T[]>, bytesNearby: u16 = 64): Vec<T> {
  "use inline";
  const it = new Vec<T>(bytesNearby);
  it.add(all);
  return it;
}

export function roomy<T extends Copy>(capacity: usize, bytesNearby: u16 = 64): Vec<T> {
  "use inline";
  const it = new Vec<T>(bytesNearby);
  it.reserve(capacity);
  return it;
}

export function filled<T extends Copy>(count: usize, x: T): Lasting<T[]> {
  return lastingOf<T>(count, x);
}

/** It can be on the stack, as it is seen how many. */
export function filledFew<T extends Copy>(count: Int<1, 1024>, x: T): Lasting<T[]> {
  "use inline";
  return subarray(enlarged<T>([], count, x), 0, count);
}

export const only = <T extends Copy>(x: T): Lasting<T[]> => [x];

export function isSameStart<T extends Copy>(a: Lasting<T[]> | null, b: Lasting<T[]> | null): boolean {
  return a === null || b === null ? a === null && b === null : addressOfElement(a, 0) === addressOfElement(b, 0);
}

export function madeTimes<T extends Copy>(count: usize, make: () => T): Lasting<T[]> {
  const all: T[] = [];
  makeRoom(all, count);
  for (let i = 0; i < count; i++) all.push(make());
  return all;
}

export function isSameSlice<A extends Lasting<unknown[]>>(a: A | null, b: A | null): boolean {
  return a === null || b === null ? a === null && b === null : isSamePlace(a, b);
}

export function fillWith<T extends Copy>(all: Lasting<T[]>, from: usize, to: usize, make: () => T): void {
  for (let i = from; i < to; i++) all[i] = make();
}

export function reversePart<T extends Copy>(items: Lasting<T[]>, from: usize, to: usize): void {
  subarray(items, from, to).reverse();
}

/** To the left. */
export function rotate<T extends Copy>(items: Lasting<T[]>, from: usize, to: usize, by: usize): void {
  reversePart(items, from, from + by);
  reversePart(items, from + by, to);
  reversePart(items, from, to);
}

/** How many are in order at the start. If they have been the other way round, they are turned. */
function firstRun<T extends Copy>(all: Lasting<T[]>, order: (a: T, b: T) => int): usize {
  const falls = order(all[1], all[0]) < 0;
  let run = 2;
  while (run < all.length && order(all[run], all[run - 1]) < 0 === falls) run++;
  if (falls) reversePart(all, 0, run);
  return run;
}

function sortWith<T extends Copy>(all: Lasting<T[]>, room: Lasting<T[]>, order: (a: T, b: T) => int): void {
  if (all.length <= FEW) {
    for (let i = 1; i < all.length; i++) {
      const x = all[i];
      let at = i;
      for (; at > 0 && order(x, all[at - 1]) < 0; at--) all[at] = all[at - 1];
      all[at] = x;
    }
    return;
  }
  const run = firstRun(all, order);
  if (run === all.length) return;
  const half = Math.max(run, all.length >> 1);
  if (run < half) sortWith(subarray(all, 0, half), room, order);
  sortWith(subarray(all, half, all.length), room, order);
  const least = all[half];
  if (order(least, all[half - 1]) >= 0) return;
  let to = partitionPoint(all, 0, half, x => order(least, x) >= 0);
  const left = subarray(room, 0, half - to);
  copyOver(left, 0, subarray(all, to, half));
  let i = 0;
  for (let j = half; i < left.length && j < all.length; to++) {
    const x = left[i], y = all[j], isLess = order(y, x) < 0;
    all[to] = isLess ? y : x;
    j += bitOf(isLess);
    i += bitOf(!isLess);
  }
  copyOver(all, to, subarray(left, i, left.length));
}

/** It is stable, and of a few it asks what Rust asks. */
export function sortPart<T extends Copy>(items: Lasting<T[]>, from: usize, to: usize, order: (a: T, b: T) => int): void {
  const all = subarray(items, from, to);
  if (all.length <= FEW) return sortWith(all, [], order);
  if (firstRun(all, order) === all.length) return;
  const room = widened<T>([], all.length);
  sortWith(all, room, order);
}

export function partitionPoint<T extends Copy>(items: Lasting<T[]>, from: usize, to: usize, holds: (x: T) => boolean): usize {
  let low: usize = from;
  for (let high: usize = to; low < high;) {
    const middle = Math.trunc((low + high) / 2);
    if (holds(items[middle])) low = middle + 1;
    else high = middle;
  }
  return low - from;
}

export function searchBy<T extends Copy>(items: Lasting<T[]>, order: (x: T) => int): usize | ThrownUsize {
  const at = partitionPoint(items, 0, items.length, x => order(x) < 0);
  return at < items.length && order(items[at]) === 0 ? at : new ThrownUsize(at);
}

export function isSameList<T extends Copy>(a: Lasting<T[]>, b: Lasting<T[]>, isSame: (x: T, y: T) => boolean): boolean {
  return a.length === b.length && allFrom(0, a.length, i => isSame(a[i], b[i]));
}

export function orderOfAll<T extends Copy>(a: Lasting<T[]>, b: Lasting<T[]>, order: (a: T, b: T) => int): int {
  for (let i = 0; i < a.length && i < b.length; i++) {
    const found = order(a[i], b[i]);
    if (found !== 0) return found;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

export function chunkByList<T extends Copy>(items: Lasting<T[]>, together: (a: T, b: T) => boolean): Lasting<Lasting<T[]>[]> {
  const all: Lasting<T[]>[] = [];
  let from = 0;
  for (let i = 1; i <= items.length; i++) {
    if (i < items.length && together(items[i - 1], items[i])) continue;
    all.push(subarray(items, from, i));
    from = i;
  }
  return all;
}

export const splitInclusiveList = <T extends Copy>(items: Lasting<T[]>, ends: (x: T) => boolean): Lasting<Lasting<T[]>[]> => chunkByList(items, (a, _) => !ends(a));

export class Pulled<T extends Copy> {
  constructor(
    private items: Lasting<T[]>,
    private more: Generator<T> | null = null,
  ) {}

  has(): boolean {
    if (this.items.length > 0 || this.more === null) return this.items.length > 0;
    try {
      const next = this.more.next();
      if (next.done) this.more = null;
      else this.items = [next.value];
      return !next.done;
    } catch {
      unreachable();
    }
  }

  left(): usize {
    if (this.more === null) return this.items.length;
    const all = this.items.slice();
    try {
      for (const x of this.more) all.push(x);
    } catch {
      unreachable();
    }
    this.items = all;
    this.more = null;
    return this.items.length;
  }

  peek(): T {
    return this.items[0];
  }

  take(): T {
    const x = this.items[0];
    this.items = subarray(this.items, 1);
    return x;
  }

  takeLast(): T {
    const last = this.left() - 1;
    const x = this.items[last];
    this.items = subarray(this.items, 0, last);
    return x;
  }

  skip(count: usize): void {
    if (this.more === null) this.items = subarray(this.items, Math.min(count, this.items.length));
    else for (let i = 0; i < count && this.has(); i++) this.take();
  }

  become(other: Pulled<T>): void {
    this.items = other.items;
    this.more = other.more;
  }

  rest(): Lasting<T[]> {
    this.left();
    return this.items;
  }

  clone(): Pulled<T> {
    return new Pulled<T>(this.rest());
  }
}

/** What is left of a range */
export class RangeLeft implements Value {
  constructor(private from: usize, private readonly end: usize) {}

  has(): boolean {
    return this.from < this.end;
  }

  take(): usize {
    return this.from++;
  }

  skip(count: usize): void {
    this.from = Math.min(this.from + count, this.end);
  }
}

export function letGo<T>(it: T): void {}

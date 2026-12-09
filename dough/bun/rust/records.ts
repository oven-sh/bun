// `Vec<T>` of objects that are one after the other, and what is done with slices of them. For what tools/from-rust/exact makes.
import { check, nearby, offsetWithin, subarray, widenedWith } from "dough";
import type { Bytes } from "./bytes.ts";
import { unreachable } from "./core.ts";
import { ThrownUsize } from "./lists.ts";
import { pinned } from "./vec.ts";

export interface Movable<T> {
  moved(): T;
  become(this: Pinned<T>, other: T): void;
}

/** Room for a record, as JavaScript. What is compiled has zeros, and does not get here. */
class Blank {
  become(other: Movable<object>): void {
    Object.assign(Object.setPrototypeOf(this, Object.getPrototypeOf(other)), other.moved());
  }
}

export function blankRecords<T>(all: Lasting<T[]>, count: usize): Lasting<T[]> {
  "use inline";
  return widenedWith<T>(all, count, () => new Blank() as T);
}

class Around {
  readonly items: Gc<(Blank | number)[]>;

  constructor(count: usize, hasRecords: boolean) {
    this.items = Array.from({ length: count }, () => (hasRecords ? new Blank() : 0));
  }
}

/** Of a class that has nothing but `items` */
export function blankAround<T>(count: usize, hasRecords: boolean): Pinned<T> {
  return widenedWith<T>([], 1, () => new Around(count, hasRecords) as T)[0];
}

export class Records<T extends Movable<T>> implements Value {
  room: Lasting<T[]>;
  length: u32 = 0;
  /** How many `pushAgain` has made */
  private made: u32 = 0;

  /** As with `Vec` */
  constructor(bytesNearby: u16 = 128) {
    "use inline";
    this.room = nearby<T>(bytesNearby);
  }

  moveTo(room: Lasting<T[]>): Lasting<T[]> {
    this.made = 0;
    return (this.room = room);
  }

  all(): Lasting<T[]> {
    return subarray(this.room, 0, this.length);
  }

  capacity(): usize {
    return this.room.length;
  }

  moved(): Records<T> {
    const it = new Records<T>();
    it.become(this);
    return it;
  }

  /** Of one that nothing uses any more */
  takeRoomOf(other: Pinned<Records<T>>): void {
    if (this.length !== 0 || other.room.length > 1 << 15) return;
    this.become(other);
    this.length = 0;
  }

  /** Leaves it empty. */
  taken(): Records<T> {
    const it = this.moved();
    this.become(new Records<T>());
    return it;
  }

  become(other: Records<T>): void {
    this.room = other.room;
    this.length = other.length;
    this.made = other.made;
  }

  private grown(more: usize): Lasting<T[]> {
    "use cold";
    const wanted = Math.max(this.length + more, this.room.length * 2, 4);
    return this.moveTo(blankRecords<T>(this.all(), wanted));
  }

  reserve(more: usize): void {
    if (this.length + more > this.room.length) this.grown(more);
  }

  reserveExactly(more: usize): void {
    if (this.length + more > this.room.length) this.moveTo(blankRecords<T>(this.all(), this.length + more));
  }

  push(x: T): void {
    const [n, room] = [this.length, this.room];
    (n < room.length ? room[n] : this.grown(1)[n]).become(x);
    this.length = n + 1;
  }

  /** What has been there keeps the room of its lists. So nothing may have been moved out. */
  pushAgain(make: () => T, reset: (it: Pinned<T>) => void): Pinned<T> {
    "use inline";
    const n = this.length;
    if (n < this.made) {
      this.length = n + 1;
      reset(this.room[n]);
    } else {
      this.push(make());
      this.made = n + 1;
    }
    return this.room[n];
  }

  pop(): T {
    return this.room[--this.length].moved();
  }

  add(items: Lasting<T[]>): void {
    this.reserve(items.length);
    for (const x of items) this.push(x);
  }

  truncate(length: usize): void {
    if (length < this.length) this.length = length;
  }

  resizeWith(length: usize, make: () => Pinned<T>): void {
    this.truncate(length);
    this.reserve(length - this.length);
    while (this.length < length) this.push(make());
  }

  insert(at: usize, x: T): void {
    check(at <= this.length);
    this.reserve(1);
    for (let i = this.length++; i > at; i--) this.room[i].become(this.room[i - 1]);
    this.room[at].become(x);
  }

  private close(from: usize, to: usize): void {
    for (let i = to; i < this.length; i++) this.room[i - to + from].become(this.room[i]);
    this.length -= to - from;
  }

  remove(at: usize): T {
    const x = this.all()[at].moved();
    this.close(at, at + 1);
    return x;
  }

  swapRemove(at: usize): T {
    const x = this.all()[at].moved();
    if (at < --this.length) this.room[at].become(this.room[this.length]);
    return x;
  }

  retain(keeps: (x: Pinned<T>) => boolean): void {
    let n = 0;
    for (let i = 0; i < this.length; i++) if (keeps(this.room[i]) && n++ < i) this.room[n - 1].become(this.room[i]);
    this.length = n;
  }

  dedupAt(isSame: (i: usize, k: usize) => boolean): void {
    let n = Math.min(this.length, 1);
    for (let i = 1; i < this.length; i++) if (!isSame(i, n - 1) && n++ < i) this.room[n - 1].become(this.room[i]);
    this.length = n;
  }

  dedup(isSame: (a: Pinned<T>, b: Pinned<T>) => boolean): void {
    this.dedupAt((i, k) => isSame(this.room[k], this.room[i]));
  }

  drain(from: usize, to: usize): Records<T> {
    const gone = new Records<T>();
    gone.add(subarray(this.all(), from, to));
    this.close(from, to);
    return gone;
  }

  /** It is there until something is added. */
  drainFrom(from: usize): Lasting<T[]> {
    check(from <= this.length);
    const gone = subarray(this.all(), from);
    this.length = from;
    return gone;
  }

  splitOff(at: usize): Records<T> {
    return this.drain(at, this.length);
  }

  splice(from: usize, to: usize, others: Records<T>): void {
    const rest = this.splitOff(to);
    this.length = from;
    this.add(others.all());
    this.add(rest.all());
  }

  prependFrom(other: Records<T>): void {
    this.splice(0, 0, other);
    other.length = 0;
  }
}

export function recordsOver<T extends Movable<T>>(all: Lasting<T[]>): Records<T> {
  const it = new Records<T>();
  it.moveTo(all);
  it.length = all.length;
  return it;
}

export function roomyRecords<T extends Movable<T>>(capacity: usize, bytesNearby: u16 = 128): Records<T> {
  "use inline";
  const it = new Records<T>(bytesNearby);
  it.reserve(capacity);
  return it;
}

export function recordsMade<T extends Movable<T>>(count: usize, make: (i: usize) => Pinned<T>): Lasting<T[]> {
  if (count === 0) return [];
  const all = subarray(blankRecords<T>([], count), 0, count);
  for (let i = 0; i < count; i++) all[i].become(make(i));
  return all;
}

export function loadedRecords<T extends Movable<T>>(from: Bytes, size: usize, load: (from: Bytes, at: usize) => Pinned<T>): Lasting<T[]> {
  return recordsMade<T>(Math.trunc(from.length / size), i => load(from, i * size));
}

export function storedRecords<T extends Movable<T>>(
  all: Lasting<T[]>,
  size: usize,
  store: (x: Pinned<T>, to: Bytes, at: usize) => void,
  to: Bytes = new Uint8Array(all.length * size),
): Bytes {
  for (let i = 0; i < all.length; i++) store(all[i], to, i * size);
  return to;
}

export function recordsOf<T extends Movable<T>>(these: Pinned<T>[]): Lasting<T[]> {
  return recordsMade<T>(these.length, i => these[i]);
}

export function copyRecords<T extends Movable<T>>(to: Lasting<T[]>, at: usize, from: Lasting<T[]>, copy: (x: Pinned<T>) => Pinned<T>): void {
  const before = offsetWithin(to, from);
  if (before >= 0 && before < at) for (let i = from.length - 1; i >= 0; i--) to[at + i].become(copy(from[i]));
  else for (let i = 0; i < from.length; i++) to[at + i].become(copy(from[i]));
}

export function swapRecords<T extends Movable<T>>(all: Lasting<T[]>, a: usize, b: usize): void {
  if (a === b) return;
  const x = all[a].moved();
  all[a].become(all[b]);
  all[b].become(x);
}

export function reverseRecords<T extends Movable<T>>(all: Lasting<T[]>, from: usize, to: usize): void {
  while (from + 1 < to) swapRecords(all, from++, --to);
}

export function rotateRecords<T extends Movable<T>>(all: Lasting<T[]>, from: usize, to: usize, by: usize): void {
  check(by <= to - from);
  reverseRecords(all, from, from + by);
  reverseRecords(all, from + by, to);
  reverseRecords(all, from, to);
}

/** It is stable. */
export function sortRecords<T extends Movable<T>>(all: Lasting<T[]>, from: usize, to: usize, order: (a: Pinned<T>, b: Pinned<T>) => int): void {
  if (to - from < 2) return;
  const before = recordsMade<T>(to - from, i => all[from + i]);
  const places: Pinned<T>[] = [];
  for (const x of before) places.push(x);
  try {
    places.sort(order);
  } catch {
    unreachable();
  }
  for (let i = 0; i < places.length; i++) all[from + i].become(places[i]);
}

export function partitionOfRecords<T>(all: Lasting<T[]>, from: usize, to: usize, holds: (x: Pinned<T>) => boolean): usize {
  let low: usize = from;
  for (let high: usize = to; low < high;) {
    const middle = Math.trunc((low + high) / 2);
    if (holds(all[middle])) low = middle + 1;
    else high = middle;
  }
  return low - from;
}

export function searchRecords<T>(all: Lasting<T[]>, order: (x: Pinned<T>) => int): usize | ThrownUsize {
  const at = partitionOfRecords<T>(all, 0, all.length, x => order(x) < 0);
  return at < all.length && order(all[at]) === 0 ? at : new ThrownUsize(at);
}

export function areSameRecords<T>(a: Lasting<T[]>, b: Lasting<T[]>, isSame: (x: Pinned<T>, y: Pinned<T>) => boolean): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!isSame(a[i], b[i])) return false;
  return true;
}

export function chunkRecordsBy<T extends Movable<T>>(all: Lasting<T[]>, together: (a: Pinned<T>, b: Pinned<T>) => boolean): Lasting<Lasting<T[]>[]> {
  const chunks: Lasting<T[]>[] = [];
  let from = 0;
  for (let i = 1; i <= all.length; i++) {
    if (i < all.length && together(all[i - 1], all[i])) continue;
    chunks.push(subarray(all, from, i));
    from = i;
  }
  return chunks;
}

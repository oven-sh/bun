// What Rust does with vectors, slices, small arrays and iterators. For what tools/from-rust/exact makes.
import { swap } from "dough";
import { reserve, roomy } from "./core.ts";

export class Cursor<T> {
  private at: usize = 0;

  constructor(private readonly items: Gc<T[]>) {}

  next(): T | null {
    return this.at < this.items.length ? this.items[this.at++] : null;
  }
}

export const both = (a: boolean, b: boolean): boolean => a && b;
export const either = (a: boolean, b: boolean): boolean => a || b;

export const at2 = <T>(t: [T, T], i: int): T => (i === 0 ? t[0] : t[1]);
export const at3 = <T>(t: [T, T, T], i: int): T => (i === 0 ? t[0] : i === 1 ? t[1] : t[2]);
export const at4 = <T>(t: [T, T, T, T], i: int): T => (i < 2 ? (i === 0 ? t[0] : t[1]) : i === 2 ? t[2] : t[3]);
export const at5 = <T>(t: [T, T, T, T, T], i: int): T => (i < 2 ? (i === 0 ? t[0] : t[1]) : i === 2 ? t[2] : i === 3 ? t[3] : t[4]);
export const with1 = <T>(_: [T], __: int, x: T): [T] => [x];
export const with2 = <T>(t: [T, T], i: int, x: T): [T, T] => [i === 0 ? x : t[0], i === 1 ? x : t[1]];
export const with3 = <T>(t: [T, T, T], i: int, x: T): [T, T, T] => [i === 0 ? x : t[0], i === 1 ? x : t[1], i === 2 ? x : t[2]];

export function with4<T>(t: [T, T, T, T], i: int, x: T): [T, T, T, T] {
  return [i === 0 ? x : t[0], i === 1 ? x : t[1], i === 2 ? x : t[2], i === 3 ? x : t[3]];
}

export function with5<T>(t: [T, T, T, T, T], i: int, x: T): [T, T, T, T, T] {
  return [i === 0 ? x : t[0], i === 1 ? x : t[1], i === 2 ? x : t[2], i === 3 ? x : t[3], i === 4 ? x : t[4]];
}

export function anyFrom(from: int, to: int, holds: (i: usize) => boolean): boolean {
  return positionFrom(from, to, holds) !== null;
}

export function allFrom(from: int, to: int, holds: (i: usize) => boolean): boolean {
  return positionFrom(from, to, i => !holds(i)) === null;
}

/** It holds for the first ones only. */
export function partitionFrom(from: usize, to: usize, holds: (i: usize) => boolean): usize {
  let low: usize = from;
  for (let high: usize = to; low < high;) {
    const middle = Math.trunc((low + high) / 2);
    if (holds(middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Counted from `from`. */
export function positionFrom(from: int, to: int, holds: (i: usize) => boolean): usize | null {
  for (let i = from; i < to; i++) if (holds(i)) return i - from;
  return null;
}

export function lastPositionFrom(from: int, to: int, holds: (i: usize) => boolean): usize | null {
  for (let i = to - 1; i >= from; i--) if (holds(i)) return i - from;
  return null;
}

export function appendPart<T>(to: T[], items: T[], from: usize, end: usize): void {
  reserve(to, end - from);
  for (let i = from; i < end; i++) to.push(items[i]);
}

export function appendMade<T>(items: T[], from: usize, end: usize, make: (x: T) => T): void {
  for (let i = from; i < end; i++) items.push(make(items[i]));
}

export function copiedPart<T>(items: T[], from: usize, end: usize, copy: (x: T) => T): Gc<T[]> {
  const all: Gc<T[]> = roomy<T>(end - from);
  for (let i = from; i < end; i++) all.push(copy(items[i]));
  return all;
}

export function overwrite<T>(to: T[], items: T[]): void {
  to.length = 0;
  appendPart(to, items, 0, items.length);
}

export function copyInto<T>(to: T[], at: usize, items: T[]): void {
  const inside = Math.min(items.length, to.length - at);
  for (let i = 0; i < inside; i++) to[at + i] = items[i];
  appendPart(to, items, inside, items.length);
}

export function resize<T>(items: T[], length: usize, x: T): void {
  if (length < items.length) items.length = length;
  reserve(items, length - items.length);
  while (items.length < length) items.push(x);
}

export function resizeWith<T>(items: T[], length: usize, make: () => T): void {
  if (length < items.length) items.length = length;
  reserve(items, length - items.length);
  while (items.length < length) items.push(make());
}

export function reversePart<T>(items: T[], from: usize, to: usize): void {
  for (let i = from, k = to - 1; i < k; i++, k--) swap(items, i, k);
}

/** To the left. */
export function rotate<T>(items: T[], from: usize, to: usize, by: usize): void {
  reversePart(items, from, from + by);
  reversePart(items, from + by, to);
  reversePart(items, from, to);
}

export function insert<T>(items: T[], at: usize, x: Own<T>): void {
  items.push(x);
  for (let i = items.length - 1; i > at; i--) swap(items, i, i - 1);
}

export function remove<T>(items: T[], at: usize): T {
  for (let i = at + 1; i < items.length; i++) swap(items, i, i - 1);
  return items.pop()!;
}

export function swapRemove<T>(items: T[], at: usize): T {
  swap(items, at, items.length - 1);
  return items.pop()!;
}

export function retain<T>(items: T[], keeps: (x: T) => boolean): void {
  let n = 0;
  for (let i = 0; i < items.length; i++) if (keeps(items[i])) swap(items, n++, i);
  items.length = n;
}

export function dedup<T>(items: T[], isSame: (a: T, b: T) => boolean): void {
  let n = Math.min(items.length, 1);
  for (let i = 1; i < items.length; i++) if (!isSame(items[n - 1], items[i])) swap(items, n++, i);
  items.length = n;
}

export function drain<T>(items: T[], from: usize, to: usize): Gc<T[]> {
  return items.splice(from, to - from);
}

export function splice<T>(items: T[], from: usize, to: usize, others: T[]): void {
  const rest = items.slice(to);
  items.length = from;
  appendPart(items, others, 0, others.length);
  appendPart(items, rest, 0, rest.length);
}

/** It is stable. */
export function sortPart<T>(items: T[], from: usize, to: usize, order: (a: T, b: T) => int): void {
  if (from === 0 && to === items.length) items.sort(order);
  else copyInto(items, from, items.slice(from, to).sort(order));
}

export function partitionPoint<T>(items: T[], from: usize, to: usize, holds: (x: T) => boolean): usize {
  let low: usize = from;
  for (let high: usize = to; low < high;) {
    const middle = Math.trunc((low + high) / 2);
    if (holds(items[middle])) low = middle + 1;
    else high = middle;
  }
  return low - from;
}

export class ThrownUsize implements Value {
  constructor(readonly error: usize) {}
}

export function searchBy<T>(items: T[], order: (x: T) => int): usize | ThrownUsize {
  const at = partitionPoint(items, 0, items.length, x => order(x) < 0);
  return at < items.length && order(items[at]) === 0 ? at : new ThrownUsize(at);
}

export function isSameList<T>(a: T[], b: T[], isSame: (x: T, y: T) => boolean): boolean {
  return a.length === b.length && allFrom(0, a.length, i => isSame(a[i], b[i]));
}

export function orderOfLists<T extends u16 | u32>(a: T[], b: T[]): int {
  const at = positionFrom(0, Math.min(a.length, b.length), i => a[i] !== b[i]);
  if (at !== null) return a[at] < b[at] ? -1 : 1;
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

export function chunkByList<T>(items: T[], together: (a: T, b: T) => boolean): Gc<Gc<T[]>[]> {
  const all: Gc<Gc<T[]>[]> = [];
  let from = 0;
  for (let i = 1; i <= items.length; i++) {
    if (i < items.length && together(items[i - 1], items[i])) continue;
    all.push(items.slice(from, i));
    from = i;
  }
  return all;
}

export function flattened(items: [u32, u32, u32, u32][]): Gc<u32[]> {
  const all: Gc<u32[]> = [];
  for (const x of items) all.push(x[0], x[1], x[2], x[3]);
  return all;
}

type Step<T> = { readonly done: true; readonly value: undefined } | { readonly done: false; readonly value: T };
/** For `for...of` */
export class Stepping<T, I extends { next(of: C): T | null }, C> implements Value {
  constructor(
    readonly all: I,
    readonly of: C,
  ) {}

  [Symbol.iterator](): Stepping<T, I, C> {
    return this;
  }

  next(): Step<T> {
    "use inline";
    const value = this.all.next(this.of);
    return value === null ? { done: true, value: undefined } : { done: false, value };
  }
}

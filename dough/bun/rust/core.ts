// What code that comes from Rust needs of its core library.
import { bitOf, check, makeRoom, stackGuard, swap } from "dough";

export const USIZE_MAX = 140737488355327;

export class Err<E> implements Value {
  constructor(readonly error: E) {}
}

/** `&mut` of a variable that is assigned to. */
export class Ref<T> implements Value {
  constructor(public value: T) {}
}

export class Range implements Value {
  constructor(
    readonly start: usize,
    readonly end: usize,
  ) {}
}

export function unreachable(): never {
  check(false);
  throw new Error("unreachable");
}

/** What walks a tree guards its own recursion, so nobody has to count. */
export function remainingStack(): usize {
  stackGuard();
  return USIZE_MAX;
}

export function wrappingAdd(a: usize, b: usize): usize {
  return a + b > USIZE_MAX ? a + b - USIZE_MAX - 1 : a + b;
}

export function wrappingSub(a: usize, b: usize): usize {
  return a >= b ? a - b : a - b + USIZE_MAX + 1;
}

export function countWhile<A extends Uint8Array>(items: A, test: (x: u8) => boolean): usize {
  let i = 0;
  while (i < items.length && test(items[i])) i++;
  return i;
}

export function countWhileBack<A extends Uint8Array>(items: A, test: (x: u8) => boolean): usize {
  let i = items.length;
  while (i > 0 && test(items[i - 1])) i--;
  return items.length - i;
}

/** More room than that is made when it is needed. */
export function reserve<T>(items: T[], more: usize): void {
  makeRoom(items, Math.min(more, 1 << 22));
}

export function roomy<T>(capacity: usize): T[] {
  const items: T[] = [];
  reserve(items, capacity);
  return items;
}

export function filled<T>(length: usize, v: T): T[] {
  const items = roomy<T>(length);
  for (let i = 0; i < length; i++) items.push(v);
  return items;
}

export function append<T>(to: T[], items: Each<T>): void {
  to.push(...items);
}

export function truncate<T>(items: T[], length: usize): void {
  if (length < items.length) items.length = length;
}

export function listAt<K, V>(lists: Map<K, V[]>, key: K): View<V[]> {
  if (!lists.has(key)) lists.set(key, []);
  return lists.get(key)!;
}

export function rotateRight<T>(items: T[]): void {
  for (let i = items.length - 1; i > 0; i--) swap(items, i, i - 1);
}

/** Where `order` is 0, in a list along which it grows, or -1. */
export function search<T>(items: T[], order: (x: T) => int): int {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const o = order(items[middle]);
    if (o === 0) return middle;
    if (o < 0) low = middle + 1;
    else high = middle;
  }
  return -1;
}

export function filledLike<A extends Uint8Array>(items: Own<A>, v: u8): A {
  items.fill(v);
  return items;
}

/** Puts `next` in the place of an element. */
export function exchanged<T>(all: T[], at: usize, next: Own<T>): T {
  all.push(next);
  swap(all, at, all.length - 1);
  return all.pop()!;
}

/** What a panic of translated code throws. */
export class Panic {}

export function panicked(): never {
  throw new Panic();
}

/** It is in any case afterwards. */
export function wasIn<T>(set: Set<T>, x: T): boolean {
  const size = set.size;
  return set.add(x).size === size;
}

export function madeTimes<T>(count: usize, make: () => T): T[] {
  const all = roomy<T>(count);
  for (let i = 0; i < count; i++) all.push(make());
  return all;
}

export function saturatingMul(a: usize, b: usize): usize {
  return b !== 0 && a > USIZE_MAX / b ? USIZE_MAX : a * b;
}

/** `holds` is true up to somewhere, and false from there on. */
export function countWhileSorted(count: usize, holds: (i: usize) => boolean): usize {
  let low = 0;
  for (let high = count; low < high;) {
    const middle = Math.trunc((low + high) / 2);
    if (holds(middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function orderOf<T>(a: T, b: T): int {
  "use inline";
  return a < b ? -1 : bitOf(a > b);
}

type Class = abstract new (...args: never) => unknown;

/** What `run` gives, or what it throws if that is a `kind` */
export function caught<T, C extends Class>(run: () => T, kind: C, spare = (e: InstanceType<C>): void => {}): T | InstanceType<C> {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof kind)) throw e;
    spare(e as InstanceType<C>);
    return e as InstanceType<C>;
  }
}

export function orNull<T, C extends Class>(run: () => T | null, kind: C): T | null {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof kind)) throw e;
    return null;
  }
}

export function unfailing<T, C extends Class>(run: () => T, kind: C): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof kind)) throw e;
    unreachable();
  }
}

export function failureOf<C extends Class>(run: () => void, kind: C, spare = (e: InstanceType<C>): void => {}): true | InstanceType<C> {
  "use inline";
  return caught((): true => (run(), true), kind, spare);
}

export function failsWith<C extends Class>(run: () => void, kind: C): boolean {
  "use inline";
  return failureOf(run, kind) !== true;
}

export function holdsFor<T>(it: T, test: (it: T) => boolean): boolean {
  "use inline";
  return test(it);
}

export function isSomeAnd<T>(it: T | null, test: (it: T) => boolean): boolean {
  "use inline";
  return it !== null && test(it);
}

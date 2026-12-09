// What refers to a number, or to another value that has no address. For what tools/from-rust/exact makes.
import { addressOfBytes, ctz64, EMPTY, identityHash, int, isSamePlace, load64, makeRoom, Ordered, Relaxed, store64, subarray, u64 } from "dough";
import type { Bytes } from "./bytes.ts";
import { Ref, unreachable } from "./core.ts";
import { lockWide, unlockWide } from "./threads.ts";
import type { Vec } from "./vec.ts";

export const boxed = <T>(x: T): Gc<Ref<T>> => new Ref<T>(x);

export const identityOf = <T>(x: T): usize => identityHash(x);

export abstract class Ptr<T> {
  abstract get(): T;
  abstract set(x: T): void;
}

/** An element */
export type One<T> = Lasting<T[]>;
export type Aim<T> = One<T> | Ptr<T>;

export function oneOf<T extends Copy>(all: Lasting<T[]>, at: usize): One<T> {
  "use inline";
  return subarray(all, at, at + 1);
}

export function aimed<T extends Copy>(p: Aim<T>): T {
  "use inline";
  return p instanceof Ptr ? p.get() : p[0];
}

export function aim<T extends Copy>(p: Aim<T>, x: T): void {
  "use inline";
  if (p instanceof Ptr) p.set(x);
  else p[0] = x;
}

export function isSameAim<T extends Copy>(a: Aim<T> | null, b: Aim<T> | null): boolean {
  if (a === null || b === null) return a === null && b === null;
  return a instanceof Ptr || b instanceof Ptr ? a instanceof Ptr && b instanceof Ptr && a === b : isSamePlace(a, b);
}

export class ToRef<T> extends Ptr<T> {
  constructor(private readonly cell: Gc<Ref<T>>) {
    super();
  }

  get(): T {
    return this.cell.value;
  }

  set(x: T): void {
    this.cell.value = x;
  }
}

export class ToItem<T extends Copy> extends Ptr<T> {
  constructor(
    private readonly list: Pinned<Vec<T>>,
    private readonly at: usize,
  ) {
    super();
  }

  get(): T {
    return this.list.room[this.at];
  }

  set(x: T): void {
    this.list.room[this.at] = x;
  }
}

/** So that these functions have types of their own */
const enum Place {
  It,
}

export class ToPlace<T> extends Ptr<T> {
  constructor(
    private readonly read: (at: Place) => T,
    private readonly write: (x: T, at: Place) => void,
  ) {
    super();
  }

  get(): T {
    return this.read(Place.It);
  }

  set(x: T): void {
    this.write(x, Place.It);
  }
}

export function ownedAgain<T>(it: T, others: Lasting<i32[]>): T {
  Relaxed.add(others, 0, 1);
  return it;
}

export const isLastOwner = (others: Lasting<i32[]>): boolean => Ordered.sub(others, 0, 1) === 0;

export function unshared<T>(it: T, others: Lasting<i32[]>): T | null {
  if (!isLastOwner(others)) return null;
  others[0] = 0;
  return it;
}

export function isWithin(part: Bytes, all: Bytes): boolean {
  const at = addressOfBytes(part) - addressOfBytes(all);
  return at >= 0 && at + part.length <= all.length;
}

export function untilNul(bytes: Bytes): Bytes {
  const end = bytes.indexOf(0);
  return end < 0 ? bytes : bytes.subarray(0, end);
}

export function storedAll<T extends Copy>(
  all: Lasting<T[]>,
  size: usize,
  store: (x: T, to: Bytes, at: usize) => void,
  to: Bytes = new Uint8Array(all.length * size),
): Bytes {
  for (let i = 0; i < all.length; i++) store(all[i], to, i * size);
  return to;
}

export function loadedAll<T extends Copy>(from: Bytes, size: usize, load: (from: Bytes, at: usize) => T): Lasting<T[]> {
  const all: T[] = [];
  makeRoom(all, Math.trunc(from.length / size) >>> 0);
  for (let at = 0; at + size <= from.length; at += size) all.push(load(from, at));
  return all;
}

export function addBits(to: Bytes, at: usize, bits: Bytes): void {
  let i = 0;
  for (; i + 8 <= bits.length; i += 8) store64(to, at + i, load64(to, at + i) | load64(bits, i));
  for (; i < bits.length; i++) to[at + i] |= bits[i];
}

export function bitsIn(bits: u64): Lasting<u8[]> {
  const all: u8[] = [];
  for (; bits !== 0n; bits &= bits - 1n) all.push(ctz64(bits));
  return all;
}

const SOME = 4096;
const given: Lasting<u64[]> = [0n];
let serials: PerThread<usize> = 0;

function moreSerials(): usize {
  "use noinline";
  return int(Relaxed.add(given, 0, u64(SOME))) + 1;
}

function number(cell: Lasting<usize[]>): usize {
  serials = (serials + 1) % SOME <= 1 ? moreSerials() : serials + 1;
  return Ordered.compareExchange(cell, 0, 0, serials * 16) || serials * 16;
}

/** What an object has in place of an address. The low bits are used for tags. */
export const serialIn = (cell: Lasting<usize[]>): usize => cell[0] || number(cell);

const exposed: Gc<Map<usize, unknown>> = new Map<usize, unknown>();

/** What is to be found again by its number stays. */
export function expose(it: unknown, serial: usize): usize {
  lockWide();
  exposed.set(serial, it);
  unlockWide();
  return serial;
}

export function exposedAt(serial: usize): unknown {
  lockWide();
  const it = exposed.get(serial);
  unlockWide();
  return it;
}

export function madeUpFor<T extends Copy>(all: Map<usize, T>, address: usize, make: () => T): T {
  lockWide();
  let it = all.get(address);
  if (it === undefined) all.set(address, (it = make()));
  unlockWide();
  return it;
}

/** An error that nothing but the outermost caller looks at */
export class GivenUp {}

export function givenUp(): never {
  throw new GivenUp();
}

export function notEmpty<T>(x: T | Empty): T {
  if (x === EMPTY) unreachable();
  return x as T;
}

export function defined<T>(x: T | undefined): T {
  if (x === undefined) unreachable();
  return x;
}

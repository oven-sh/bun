"use dough";
import { cycles, EMPTY, isSameWord } from "dough";
import { Args, ArrayIter, Deed, Desc, elementAsProperty, forgetAllKeys, Has, indexOfKey, isAdopting, isPlain, JSArray, JSObject, JSSymbol, keyOfInt, LENGTH, Mould } from "./index.ts";
import { mouldOf, mustBeHarmless, newArray, NO_SLOTS, O, P, realm, staysAsDeclared, throwType, turn } from "./index.ts";
import { decline } from "./index.ts";
import type { JS, Key } from "./index.ts";

// The faces of arrays. One on which JavaScript keeps working is borrowed: it is like any other, until native code that can get at it goes on.

/** The types of arrays are spread over so many sorts. What is of the one after them cannot be borrowed. */
const SORTS = 15;
export const ALL_SORTS = (1 << (2 * SORTS)) - 1;
const LONG = 1 << 16, LONGEST = 1 << 24;

export const symKept = new JSSymbol("kept");
symKept.isPrivate = true;

export class Custody {
  /** The items, as both sides have last agreed on them */
  shadow: (JS | Empty)[] = [];
  /** The same once more, if it is as long */
  twin: (JS | Empty)[] = [];
  agreedAt: number = -1;
  /** Since native code has last got at such arrays, if that was then */
  uses: int = 0;
  countedAt: number = -1;
  limit: int = 0;
  /** What it would have cost by now not to borrow it, less what it has cost, in cycles, as of `since` */
  gain: number = 0;
  since: number = 0;

  constructor(
    readonly mould: Mould,
    readonly cell: JS,
  ) {}

  get isCurrent(): boolean {
    "use inline";
    return this.agreedAt >= times[SORTS + this.mould.sort];
  }

  forget(): void {
    this.agreedAt = -1;
    this.twin = [];
    if (this.shadow.length >= LONG) this.shadow = [];
  }

  takeTwin(): (JS | Empty)[] {
    const items = this.twin;
    this.twin = [];
    return items.length === this.shadow.length ? items : this.shadow.slice();
  }

  agreeOn(items: (JS | Empty)[]): void {
    this.shadow.length = 0;
    this.shadow.push(...items);
  }
}

/** For each bit of `sorts`, when it has last been set */
const times = new Float64Array(32);
times[2 * SORTS] = Infinity;
const bySort: JSArray[][] = [];
for (let i = 0; i < SORTS; i++) bySort.push([]);
const borrowed = new Map<JSObject, Custody>();
export const borrowing = {
  /** What the native code that has been entered last can get at, and above them what it can change */
  sorts: 0 as u32,
  /** Of which something is borrowed */
  pending: 0 as u32,
  time: 0 as number,
  isEnding: false,
  awaitedAt: -1 as number,
  timesInVain: 0,
};

export function keptWhileBorrowed(o: JSObject): Custody | undefined {
  return borrowed.size === 0 ? undefined : borrowed.get(o);
}

function keptBy(a: JSArray): Custody {
  "use inline";
  return a.slots[1] as Custody;
}

export function isNativeArray(v: JS): v is JSArray {
  "use inline";
  return v instanceof JSArray && v.isNative;
}

export function lengthOfNative(a: JSArray): u32 {
  "use noinline";
  const kept = keptBy(a);
  return kept.isCurrent ? kept.shadow.length : (kept.mould.read(kept.cell, LENGTH) as u32);
}

function found(kept: Custody, i: u32): JS | Empty {
  "use inline";
  if (kept.isCurrent) return i < kept.shadow.length ? kept.shadow[i] : EMPTY;
  return i === LENGTH ? EMPTY : kept.mould.read(kept.cell, i);
}

export function itemOfNative(a: JSArray, i: u32): JS | Empty {
  const kept = keptBy(a), there = found(kept, i);
  const item = there !== EMPTY || i >= lengthOfNative(a) ? there : kept.mould.handle(kept.cell, Deed.Give, i, undefined, undefined);
  borrowIfDue(a);
  return item;
}

/** Empty if it takes more */
export function loadedItem(a: JSArray, i: u32): JS | Empty {
  if (!a.isNative) return EMPTY;
  const kept = keptBy(a);
  return isDue(a, kept, 1) ? EMPTY : found(kept, i);
}

function putInNative(a: JSArray, how: Deed, at: u32, first: JS, second: JS): void {
  const kept = keptBy(a);
  kept.mould.handle(kept.cell, how, at, first, second);
  if (how !== Deed.Put || at >= kept.shadow.length || !kept.isCurrent) kept.forget();
  else kept.shadow[at] = first;
  if (at < kept.twin.length) kept.twin[at] = first;
  borrowIfDue(a);
}

/** False if it has no such item */
export function replacedInNative(a: JSArray, i: u32, value: JS): boolean {
  if (i >= lengthOfNative(a)) return false;
  putInNative(a, Deed.Put, i, value, undefined);
  return true;
}

export function mustSuitList(a: JSArray, key: Key, desc: Desc): void {
  if (mouldOf(a) === null) staysAsDeclared("this array");
  const isOdd = key === "length" ? (desc.has & ~desc.flags & P.Writable) !== 0 : indexOfKey(key) >= 0 && !isPlain(desc, !a.hasOwn(key));
  if (isOdd) staysAsDeclared("this array in that way");
}

/** False if JavaScript has the items by now */
export function definedInNative(a: JSArray, i: u32, desc: Desc): boolean {
  const length = lengthOfNative(a);
  if (i > length) return mustBorrow(a);
  if ((desc.has & Has.Value) !== 0 || i === length) putInNative(a, Deed.Put, i, desc.value, undefined);
  return true;
}

export function spliceNative(a: JSArray, start: int, removed: int, items: Args): void {
  if (removed === 0 && items.length === 1 && start === lengthOfNative(a)) return putInNative(a, Deed.Put, start as u32, items.at(0), undefined);
  const list = newArray([]);
  for (let i = 0; i < items.length; i++) list.elems.push(items.at(i));
  putInNative(a, Deed.Splice, start as u32, removed, list);
}

/** Likewise */
export function resizedNative(a: JSArray, length: u32): boolean {
  const now = lengthOfNative(a);
  if (length > now) return mustBorrow(a);
  if (length < now) putInNative(a, Deed.Take, length, undefined, undefined);
  return true;
}

// ── borrowing ──

function canBeBorrowed(a: JSArray): boolean {
  "use inline";
  return keptBy(a).mould.sort < SORTS && !borrowing.isEnding && (a.flags & O.IsProto) === 0;
}

const FEW = 8;

/** After so many uses for 64 items as the mould has patience */
function isDue(a: JSArray, kept: Custody, weight: int): boolean {
  "use inline";
  const since = times[kept.mould.sort];
  if (kept.countedAt !== since) (kept.countedAt = since), (kept.uses = 0), (kept.limit = FEW);
  return (kept.uses = (kept.uses + weight) & 0x3fffffff) > kept.limit && isOverdue(a, kept);
}

function isOverdue(a: JSArray, kept: Custody): boolean {
  "use noinline";
  const length = lengthOfNative(a);
  kept.limit = length < LONGEST && canBeBorrowed(a) ? FEW + (Math.imul(length, kept.mould.patience) >>> 6) : 0x3fffffff;
  return kept.uses > kept.limit;
}

function borrowIfDue(a: JSArray): void {
  if (a.isNative && isDue(a, keptBy(a), 1)) borrow(a);
}

export function borrowingPays(): boolean {
  return borrowing.timesInVain <= 8;
}

/** Compiled code has been left for want of the items. Whether it can stay as it is. */
export function isSoonBorrowed(met: JS): boolean {
  const v = met instanceof ArrayIter ? met.array : met;
  if (!isNativeArray(v) || !canBeBorrowed(v)) return false;
  if (borrowing.awaitedAt >= 0 && borrowing.awaitedAt !== borrowing.time) borrowing.timesInVain = Math.min(borrowing.timesInVain + 1, 100);
  borrowing.awaitedAt = borrowing.time;
  return isDue(v, keptBy(v), 16) || borrowingPays();
}

/** It is native. */
export function isUsualList(a: JSArray): boolean {
  return a.ownShape.count === 2 && a.ownShape.proto === realm.arrayShape.proto;
}

function borrow(a: JSArray): void {
  const kept = keptBy(a), begun = cycles(), isCurrent = kept.isCurrent;
  const all = isCurrent ? kept.takeTwin() : (kept.mould.handle(kept.cell, Deed.List, 0, undefined, undefined) as JSArray).emptied();
  if (!isCurrent) kept.agreeOn(all);
  borrowing.awaitedAt = -1;
  borrowing.timesInVain = 0;
  borrowing.pending |= 1 << kept.mould.sort;
  bySort[kept.mould.sort].push(a);
  borrowed.set(a, kept);
  kept.gain = kept.uses * (isCurrent ? 10 : 24);
  if (isUsualList(a)) a.recast(realm.arrayShape, NO_SLOTS);
  else a.remove(1), a.remove(0);
  a.takeFromNative(all);
  kept.since = cycles();
  kept.gain -= kept.since - begun;
}

function mustBorrow(a: JSArray): false {
  if (!canBeBorrowed(a)) staysAsDeclared("this array in that way");
  borrow(a);
  return false;
}

function borrowIfFree(a: JSArray): void {
  "use noinline";
  if (canBeBorrowed(a)) borrow(a);
}

/** All of it is going to be read. */
export function borrowForWalk(v: JS): void {
  "use inline";
  if (isNativeArray(v)) borrowIfFree(v);
}

// ── giving back ──

/** It has just become native, and the twin has what it had. */
export function noteAgreement(a: JSArray): void {
  const kept = keptBy(a), sort = kept.mould.sort;
  if (sort === SORTS || ((borrowing.sorts >>> (SORTS + sort)) & 1) !== 0 || kept.twin.length >= LONG) return kept.forget();
  if (kept.shadow.length !== kept.twin.length) kept.agreeOn(kept.twin);
  kept.agreedAt = borrowing.time;
}

function isSame(now: (JS | Empty)[], was: (JS | Empty)[]): boolean {
  if (now.length !== was.length) return false;
  for (let i = 0; i < now.length; i++) if (!isSameWord(now[i], was[i])) return false;
  return true;
}

/** A prototype has them as properties. */
function itemsAbove(a: JSArray): (JS | Empty)[] {
  const all: (JS | Empty)[] = [];
  for (let i = 0; i < a.sparseLength; i++) all.push(elementAsProperty(a, keyOfInt(i)));
  return all;
}

function giveBack(a: JSArray, kept: Custody): void {
  const begun = cycles(), isFull = !a.goesByShape() || a.shape.count >= a.sparseLength, isAbove = (a.flags & O.IsProto) !== 0;
  if (isFull) a.makeDense();
  if (a.sparse && !(isFull && isAbove)) decline("An array that a Dough module has cannot have holes");
  if (a.ownShape !== realm.arrayShape) for (const key of a.keysInShape()) if (indexOfKey(key) < 0) mustBeHarmless(a, key);
  if (isAbove || !isSame(a.elems, kept.shadow)) {
    const list = newArray(isAbove ? itemsAbove(a) : a.elems.slice());
    kept.mould.handle(kept.cell, Deed.Refill, 0, list, undefined);
    kept.shadow = list.emptied();
  }
  for (let i = 0; isAbove && i < a.sparseLength; i++) a.remove(a.shape.find(keyOfInt(i)));
  borrowed.delete(a);
  turn(a, kept.mould, kept.cell, kept);
  if (isAbove) a.renewShape(), forgetAllKeys(false, a), kept.forget();
  else noteAgreement(a);
  const pays = kept.gain + 3 * (begun - kept.since) > cycles() - begun;
  kept.mould.patience = pays ? kept.mould.patience >> 1 : Math.min(kept.mould.patience * 2 + 1, 32);
}

/** What does not fit stays here, and keeps native code from going on. */
export function endBorrowing(): void {
  "use noinline";
  if (borrowing.isEnding || isAdopting()) return;
  borrowing.isEnding = true;
  try {
    for (let due = borrowing.pending & borrowing.sorts; due !== 0; due &= due - 1) {
      const sort = (31 - Math.clz32(due & -due)) & 15, all = bySort[sort].slice();
      for (let i = all.length - 1; i >= 0; i--) giveBack(all[i], borrowed.get(all[i])!), bySort[sort].pop();
      borrowing.pending &= ~(1 << sort);
    }
  } finally {
    borrowing.isEnding = false;
  }
}

export function noteTime(): void {
  "use inline";
  borrowing.time++;
  for (let sorts = borrowing.sorts; sorts !== 0; sorts &= sorts - 1) times[(31 - Math.clz32(sorts & -sorts)) & 31] = borrowing.time;
}

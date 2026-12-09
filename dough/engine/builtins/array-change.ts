"use dough";
import { EMPTY, extend, heldAsInt32, isInt32, isProfiled, makeRoom, weak } from "dough";
import * as E from "../index.ts";
import { Args, elementAt, isSimpleArray, JSArray, JSObject, keyOfInt, lengthOf, method, relativeIndex } from "../index.ts";
import { holesAfter, setIndex, setLength, toObject } from "../index.ts";
import type { JS } from "../index.ts";
import { isOrdinaryArray, longer, partOf, skipCount, speciesOf } from "./array-copy.ts";
import { expectOrder, goesByKeys, hasKeysOf, putFewByKeys, sortByFewKeys, sortFewTexts, sortIntegers, sortValues } from "./sort.ts";
import { writable } from "./typed-array.ts";

function put(o: JSObject, i: int, v: JS | Empty): void {
  if (v === EMPTY) o.deleteOrThrow(keyOfInt(i));
  else setIndex(o, i, v);
}

/** So that nothing is overwritten before it has been moved. */
function move(o: JSObject, from: int, to: int, count: int, backwards: boolean): void {
  const step = backwards ? -1 : 1;
  for (let k = 0; k < count; k++) {
    const i = backwards ? count - 1 - k : k;
    const v = elementAt(o, from + i);
    put(o, to + i, v);
    if (v === EMPTY) k += holesAfter(o, to + i, step, holesAfter(o, from + i, step, count - 1 - k));
  }
}

function deleteRange(o: JSObject, from: int, count: int, step: Int<-1, 1>): void {
  for (let k = 0; k < count; k++) {
    o.deleteOrThrow(keyOfInt(from + k * step));
    k += holesAfter(o, from + k * step, step, count - 1 - k);
  }
}

function replaceElements(a: JSArray, start: int, removed: int, items: Args): void {
  const n = a.elems.length;
  const length = n - removed + items.length;
  E.checkRoom(length);
  extend(a.elems, length, EMPTY);
  if (removed !== items.length) a.elems.copyWithin(start + items.length, start + removed, n);
  a.elems.length = length;
  for (let i = 0; i < items.length; i++) a.elems[start + i] = items.at(i);
}

/** Puts `items` in the place of `removed` elements. Returns the new length. */
function replace(o: JSObject, n: int, start: int, removed: int, items: Args): int {
  const length = n - removed + items.length;
  if (E.isNativeArray(o) && o.length === n) {
    E.spliceNative(o, start, removed, items);
    return length;
  }
  if (isSimpleArray(o, n)) {
    replaceElements(o, start, removed, items);
    return length;
  }
  if (removed !== items.length) move(o, start + removed, start + items.length, n - removed - start, items.length > removed);
  deleteRange(o, n - 1, n - length, -1);
  for (let i = 0; i < items.length; i++) setIndex(o, start + i, items.at(i));
  setLength(o, length);
  return length;
}

function cutOut(a: JSArray, start: u32, count: u32): JSArray {
  "use noinline";
  return (start === 0 ? a.takeFront(count) : a.spliceNearFront(start, count, new Args(0, 0))) ?? E.newArray(a.elems.splice(start, count));
}

function putIn(a: JSArray, start: u32, count: u32, items: Args): JSArray {
  "use noinline";
  const front = a.spliceNearFront(start, count, items);
  if (front !== null) return front;
  const removed = E.newArray(a.elems.slice(start, start + count));
  replaceElements(a, start, count, items);
  return removed;
}

/** As many go as come. */
function exchange(a: JSArray, start: u32, items: Args): JSArray {
  "use inline";
  const removed = E.newArray([]);
  makeRoom(removed.elems, items.length);
  for (let i = 0; i < items.length; i++) {
    removed.elems.push(a.elems[start + i]);
    a.elems[start + i] = items.at(i);
  }
  return removed;
}

function splice(self: JS, args: Args): JS {
  const start = args.at(0);
  const count = args.at(1);
  if (self instanceof JSArray && !self.sparse && isOrdinaryArray(self) && isInt32(start) && isInt32(count) && start >= 0 && count >= 0) {
    const room = self.elems.length - start;
    if (args.length === 2 && room >= 0) return cutOut(self, start, Math.min(count, room));
    if (args.length === count + 2 && count <= room) return exchange(self, start, args.from(2));
    if (room >= 0) return putIn(self, start, Math.min(count, room), args.from(2));
  }
  E.noteUnusual();
  return slowSplice(self, args);
}

function slowSplice(self: JS, args: Args): JS {
  "use noinline";
  const o = toObject(self);
  const n = lengthOf(o);
  const start = relativeIndex(args.at(0), n, 0);
  const count = skipCount(args, n - start);
  longer(n - count, args.from(2).length, "Splice cannot produce an array of length larger than (2 ** 53) - 1");
  const species = speciesOf(o);
  if (species === null && o instanceof JSArray && o.length === n) {
    const front = start === 0 && args.length === 2 ? o.takeFront(count as u32) : o.spliceNearFront(start as u32, count as u32, args.from(2));
    if (front !== null) return front;
  }
  const removed = partOf(o, species, n, start, count);
  replace(o, n, start, count, args.from(2));
  return removed;
}

function push(self: JS, args: Args): JS {
  if (self instanceof JSArray && !self.sparse && E.haveNothingAbove()) {
    E.checkRoom(self.elems.length + args.length);
    for (let i = 0; i < args.length; i++) self.elems.push(args.at(i));
    return self.elems.length;
  }
  E.noteUnusual();
  return isProfiled() && args.length === 1 && self instanceof E.DoubleArray && self.pushOne(args.at(0)) ? self.sparseLength : slowPush(self, args);
}

function slowPush(self: JS, args: Args): JS {
  "use noinline";
  if (self instanceof E.DoubleArray && self.pushAll(args)) return self.length;
  if (self instanceof JSArray && self.sparse && self.pushOnQueue(args)) return self.length;
  const o = toObject(self);
  const n = lengthOf(o);
  const length = longer(n, args.length, "push cannot produce an array of length larger than (2 ** 53) - 1");
  if (E.isNativeArray(o) && !E.epochs.indexedProtos) return replace(o, n, n, 0, args);
  for (let i = 0; i < args.length; i++) setIndex(o, n + i, args.at(i));
  setLength(o, length);
  return length;
}

function pop(self: JS): JS {
  if (self instanceof JSArray && !self.sparse && E.haveNothingAbove()) return E.orUndefined(self.elems.pop());
  E.noteUnusual();
  return E.isAllDoubles(self) && self.sparseLength > 0 ? self.popOne() : slowPop(self);
}

function slowPop(self: JS): JS {
  "use noinline";
  const quick = self instanceof JSArray && self.sparse ? self.popOffQueue() : EMPTY;
  if (quick !== EMPTY) return quick;
  const o = toObject(self);
  const n = lengthOf(o);
  const last = n === 0 ? undefined : E.getIndex(o, n - 1);
  if (n > 0 && E.isNativeArray(o)) return E.resizedNative(o, (n - 1) as u32), last;
  if (n > 0) o.deleteOrThrow(keyOfInt(n - 1));
  setLength(o, Math.max(n - 1, 0));
  return last;
}

function shift(self: JS): JS {
  const quick = self instanceof JSArray ? self.shift() : EMPTY;
  if (quick !== EMPTY) return quick;
  E.noteUnusual();
  return slowShift(self);
}

function slowShift(self: JS): JS {
  "use noinline";
  const o = toObject(self);
  const n = lengthOf(o);
  if (n === 0) return void setLength(o, 0);
  const first = E.getIndex(o, 0);
  replace(o, n, 0, 1, new Args(0, 0));
  return first;
}

function putFirst(a: JSArray, v: JS): Int<0, 2147483647> {
  "use noinline";
  a.elems.unshift(v);
  return a.elems.length as Int<0, 2147483647>;
}

function unshift(self: JS, args: Args): JS {
  if (self instanceof JSArray && args.length === 1 && !self.sparse && E.haveNothingAbove() && self.elems.length < 128) return putFirst(self, args.at(0));
  E.noteUnusual();
  return slowUnshift(self, args);
}

function slowUnshift(self: JS, args: Args): JS {
  "use noinline";
  if (self instanceof JSArray && self.unshift(args)) return self.length;
  const o = toObject(self);
  const n = lengthOf(o);
  longer(n, args.length, "unshift cannot produce an array of length larger than (2 ** 53) - 1");
  return replace(o, n, 0, 0, args);
}

function reverse(self: JS): JS {
  if (self instanceof JSArray && self.isSimple()) return self.elems.reverse(), self;
  const o = toObject(self);
  const n = lengthOf(o);
  const all = E.simpleList(o, n);
  if (all !== null) return all.elems.reverse(), o;
  for (let lower = 0, upper = n - 1; lower < upper; lower++, upper--) {
    const low = elementAt(o, lower);
    const high = elementAt(o, upper);
    if (low !== EMPTY || high !== EMPTY) {
      put(o, lower, high);
      put(o, upper, low);
      continue;
    }
    const holes = holesAfter(o, lower, 1, holesAfter(o, upper, -1, upper - lower));
    lower += holes;
    upper -= holes;
  }
  return o;
}

/** The collector is told of each element that is stored, but only of each stretch that is moved. */
export function fillMany(elems: (JS | Empty)[], v: JS, start: int, end: int): void {
  let done = Math.min(end - start, 32);
  if (heldAsInt32(v)) for (let i = start; i < start + done; i++) elems[i] = v;
  else elems.fill(v, start, start + done);
  for (; start + done < end; done *= 2) elems.copyWithin(start + done, start, Math.min(start + done, end - done));
}

function fill(self: JS, args: Args): JS {
  const o = E.thisObject(self, "Array.prototype.fill");
  const n = lengthOf(o);
  const start = relativeIndex(args.at(1), n, 0);
  const end = relativeIndex(args.at(2), n, n);
  const v = args.at(0);
  if (E.isPacked(o) && o.fill(v, start, end)) return o;
  if (o instanceof JSArray && end - start >= n / 8) o.makeDense();
  const all = E.simpleList(o, n);
  if (all !== null) fillMany(all.elems, v, start, end);
  else for (let i = start; i < end; i++) setIndex(o, i, v);
  return o;
}

function copyWithin(self: JS, args: Args): JS {
  const o = E.thisObject(self, "Array.prototype.copyWithin");
  const n = lengthOf(o);
  const to = relativeIndex(args.at(0), n, 0);
  const from = relativeIndex(args.at(1), n, 0);
  const end = relativeIndex(args.at(2), n, n);
  const count = Math.min(end - from, n - to);
  if (isSimpleArray(o, n)) o.elems.copyWithin(to, from, end);
  else move(o, from, to, count, from < to && to - from < count);
  return o;
}

/** Below that, nothing looks for a run. */
export const FEW_TO_SORT = 8;

/** A copy of the elements. None if they have been sorted in another way. */
export function toSort(o: JSObject, order: JS): JSArray {
  "use inline";
  const few = o instanceof JSArray && o.elems.length < 64 && o.isSimple() ? fewToSort(o) : null;
  if (few !== null && few.elems.length < FEW_TO_SORT) return few;
  if (order instanceof E.Closure) order.code.ordersMany = true;
  if (few !== null) return few;
  E.noteUnusual();
  return manyToSort(o, order);
}

/** It has been used for such a copy. */
const spare = weak<JSArray>(1);

export function fewToSort(a: JSArray): JSArray | null {
  "use noinline";
  "use repeatable";
  "use rearranging";
  const copy = spare[0];
  if (copy == null) return a.elems.some(v => v === EMPTY || v === undefined) ? null : E.newArray(a.elems.slice());
  spare[0] = undefined;
  const n = a.elems.length;
  copy.elems.length = Math.min(copy.elems.length, n);
  extend(copy.elems, n, EMPTY);
  for (let i = 0; i < n; i++) {
    const v = a.elems[i];
    if (v === EMPTY || v === undefined) return null;
    copy.elems[i] = v;
  }
  return copy;
}

function manyToSort(o: JSObject, order: JS): JSArray {
  "use noinline";
  if (o instanceof E.TypedArray) {
    const all = E.newArray([]);
    E.checkRoom(writable(o).length);
    E.appendElements(all.elems, o, o.length);
    return all;
  }
  const a = o as JSArray;
  if (a.isSimple() && a.elems.every(v => v !== EMPTY && v !== undefined) && (a.length < 64 || !goesByKeys(order))) return E.newArray(a.elems.slice());
  sort(a, order);
  return E.newArray([]);
}

function moveElements(to: JSArray, from: JSArray): void {
  to.elems = from.emptied();
}

/** They are as long as each other. */
export function putFewSorted(o: JSArray, sorted: JSArray): void {
  "use inline";
  spare[0] = sorted;
  if (o.elems.length > FEW_TO_SORT) return exchangeElements(o, sorted);
  for (let i = 0; i < o.elems.length; i++) o.elems[i] = sorted.elems[i];
}

function exchangeElements(a: JSArray, b: JSArray): void {
  const old = a.emptied();
  a.elems = b.emptied();
  b.elems = old;
}

export function putSorted(o: JSObject, sorted: JSArray, n: int): JSObject {
  "use noinline";
  if (sorted.elems.length !== n) return o;
  if (n < 64 && isSimpleArray(o, n)) putFewSorted(o, sorted);
  else if (isSimpleArray(o, n)) moveElements(o, sorted);
  else for (let i = 0; i < n; i++) setIndex(o, i, sorted.elems[i] as JS);
  return o;
}

/** False if there is no relying on them. */
export function putByKeys(o: JSObject, a: JSArray): boolean {
  "use noinline";
  const n = a.elems.length;
  if (!hasKeysOf(a)) return false;
  if (n > 0 && n <= 16 && isSimpleArray(o, n)) {
    if (!putFewByKeys(o.elems, a.elems, n)) return false;
    spare[0] = a;
    return true;
  }
  if (!sortByFewKeys(a.elems)) return false;
  putSorted(o, a, n);
  return true;
}

function sort(o: JSObject, order: JS): JS {
  const n = lengthOf(o);
  if (n < 2 || (isSimpleArray(o, n) && (order === undefined ? sortFewTexts(o.elems) : sortIntegers(o, order)))) return o;
  const values: JS[] = [];
  E.eachElement(o, 0, n, v => E.checkRoom(values.push(v)));
  sortValues(values, order);
  const all = E.simpleList(o, n);
  if (all !== null) {
    for (let i = 0; i < n; i++) all.elems[i] = i < values.length ? values[i] : EMPTY;
    return o;
  }
  for (let i = 0; i < values.length; i++) setIndex(o, i, values[i]);
  deleteRange(o, values.length, n - values.length, 1);
  return o;
}

export function installArrayChanges(proto: JSObject): void {
  method(proto, "copyWithin", 2, copyWithin);
  method(proto, "fill", 1, fill);
  method(proto, "pop", 0, pop);
  method(proto, "push", 1, push);
  method(proto, "reverse", 0, reverse);
  method(proto, "shift", 0, shift);
  method(proto, "sort", 1, (self, args) => {
    const order = expectOrder("Array.prototype.sort", args.at(0));
    return sort(toObject(self), order);
  });
  method(proto, "splice", 2, splice);
  method(proto, "unshift", 1, unshift);
}

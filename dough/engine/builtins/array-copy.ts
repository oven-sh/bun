"use dough";
import { appendStretch, EMPTY, extend, isInt32, isProfiled, makeRoom, stackGuard } from "dough";
import * as E from "../index.ts";
import { Args, createIndex, eachElement, getIndex, isSimpleArray, JSArray, JSObject, lengthOf, method, realm } from "../index.ts";
import { relativeIndex, setLength, toObject } from "../index.ts";
import type { JS } from "../index.ts";
import { each } from "./array-search.ts";
import { expectOrder, sortValues } from "./sort.ts";

const TOO_LONG = "Length exceeded the maximum array length";

export function longer(length: int, by: int, complaint: string): int {
  if (by > 9007199254740991 - length) E.throwType(complaint);
  return length + by;
}

/** The constructor that `ArraySpeciesCreate` calls, or null for an ordinary array. */
export function speciesOf(o: JSObject): JSObject | null {
  if (E.isOfArrays(o.shape) && o instanceof JSArray && realm.arraySpecies.areIntact()) return null;
  if (!E.isArray(o)) return null;
  let c = o.getProp("constructor");
  if (E.isConstructor(c) && c !== realm.arrayConstructor && c === E.realmOf(c).arrayConstructor) return null;
  if (c instanceof JSObject) c = c.getProp(E.symSpecies) ?? undefined;
  if (c === undefined || c === realm.arrayConstructor) return null;
  if (!E.isConstructor(c)) E.throwType("Species construction did not get a valid constructor");
  return c;
}

function arrayOfHoles(length: u32): JSArray {
  "use noinline";
  "use repeatable";
  const a = E.newArray([]);
  extend(a.elems, length, EMPTY);
  return a;
}

export function createLikeArray(o: JSObject, length: int): JSObject {
  "use open";
  if (isOrdinaryArray(o) && length >= 0 && length <= o.elems.length) return length === 0 ? E.newArray([]) : isProfiled() || length < 2 * E.SHORTEST_KIN ? arrayOfHoles(length) : E.newListForCaller(length);
  E.noteUnusual();
  return slowCreateLike(o, length);
}

function slowCreateLike(o: JSObject, length: int): JSObject {
  "use noinline";
  return createBy(speciesOf(o), length);
}

function createBy(species: JSObject | null, length: int): JSObject {
  return species === null ? E.newListForCaller(length) : E.construct(species, [length]);
}

/** The second argument of `splice`. */
export function skipCount(args: Args, most: int): int {
  if (args.length < 2) return args.length === 0 ? 0 : most;
  return Math.min(Math.max(E.toInteger(args.at(1)), 0), most) as int;
}

function isSpreadable(v: JS): boolean {
  if (!(v instanceof JSObject)) return false;
  const stated = v.getProp(E.symIsConcatSpreadable);
  return stated !== undefined ? E.toBoolean(stated) : E.isArray(v);
}

/** It is no array, and says nothing about being spread. */
function staysWhole(v: JSObject): boolean {
  "use noinline";
  for (let o: JSObject | null = v; o !== null; o = o.shape.proto) {
    if ((o.flags & (E.O.Exotic | E.O.Guarded)) !== 0 || o.shape.find(E.symIsConcatSpreadable) >= 0) return false;
  }
  return !(v instanceof JSArray);
}

/** How many elements `v` adds. -1 if finding out could run code. */
function plainCount(v: JS): int {
  if (!(v instanceof JSObject)) return 1;
  if (v.shape === realm.arrayShape && E.isPacked(v) && v.doubles.length === v.length) return v.length;
  if (!(v instanceof JSArray)) return staysWhole(v) ? 1 : -1;
  const all = E.readable(v);
  return E.isOfArrays(all.shape) && all.isSimple() ? all.elems.length : -1;
}

function appendTo(elems: (JS | Empty)[], from: JSArray): void {
  if (E.isPacked(from)) for (const x of from.doubles) elems.push(x);
  else elems.push(...E.readable(from).elems);
}

function plainConcat(o: JSArray, args: Args): JSArray | null {
  let total = plainCount(o);
  for (let i = 0; i < args.length && total >= 0; i++) {
    const count = plainCount(args.at(i));
    total = count < 0 ? -1 : total + count;
  }
  if (total < 0) return null;
  E.checkRoom(total);
  const doubles = E.isPacked(o) ? o.joined(args, total) : null;
  if (doubles !== null) return doubles;
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, total);
  appendTo(elems, o);
  for (let i = 0; i < args.length; i++) {
    const item = args.at(i);
    if (item instanceof JSArray) appendTo(elems, item);
    else elems.push(item);
  }
  return E.newArray(elems);
}

/** Returns the new length. */
function concatOne(a: JSObject, n: int, item: JS): int {
  const spreads = isSpreadable(item);
  const count = spreads ? lengthOf(item as JSObject) : 1;
  const length = longer(n, count, TOO_LONG);
  if (spreads) eachElement(item as JSObject, 0, count, (v, i) => createIndex(a, n + i, v));
  else createIndex(a, n, item);
  return length;
}

function joined(a: JSArray, b: JSArray): JSArray {
  "use noinline";
  "use repeatable";
  E.checkRoom(a.elems.length + b.elems.length);
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, a.elems.length + b.elems.length);
  elems.push(...a.elems);
  elems.push(...b.elems);
  return E.newArray(elems);
}

function countOf(part: JS | Empty): int {
  "use inline";
  return part instanceof JSArray ? part.elems.length : part === EMPTY ? 0 : 1;
}

/** `b` and `c` are ordinary arrays, or are not spread. */
function joinedWith(a: JSArray, b: JS, c: JS | Empty): JSArray {
  "use noinline";
  "use repeatable";
  const total = a.elems.length + countOf(b) + countOf(c);
  E.checkRoom(total);
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, total);
  elems.push(...a.elems);
  if (b instanceof JSArray) elems.push(...b.elems);
  else elems.push(b);
  if (c instanceof JSArray) elems.push(...c.elems);
  else if (c !== EMPTY) elems.push(c);
  return E.newArray(elems);
}

function isPlainPart(v: JS): boolean {
  "use inline";
  return !(v instanceof JSObject) || isOrdinaryArray(v) || staysWhole(v);
}

/** Null if that could run code or throw */
export function joinedQuietly(a: JS, b: JS, c: JS | Empty): JSArray | null {
  if (!isOrdinaryArray(a) || !realm.arraySpreading.areIntact() || !isPlainPart(b) || (c !== EMPTY && !isPlainPart(c))) return null;
  if (a.elems.length + countOf(b) + countOf(c) > 0x100000) return null;
  return c === EMPTY && b instanceof JSArray ? joined(a, b) : joinedWith(a, b, c);
}

function concat(self: JS, args: Args): JS {
  const other = args.at(0);
  if (isOrdinaryArray(self) && realm.arraySpreading.areIntact()) {
    if (args.length === 1 && isOrdinaryArray(other)) return joined(self, other);
    if (args.length === 1 && isPlainPart(other)) return joinedWith(self, other, EMPTY);
    if (args.length === 2 && isPlainPart(other) && isPlainPart(args.at(1))) return joinedWith(self, other, args.at(1));
  }
  E.noteUnusual();
  return slowConcat(self, args);
}

function slowConcat(self: JS, args: Args): JS {
  "use noinline";
  const o = E.thisObject(self, "Array.prototype.concat");
  const species = speciesOf(o);
  const quick = species === null && o instanceof JSArray && realm.arraySpreading.areIntact() ? plainConcat(o, args) : null;
  if (quick !== null) return quick;
  const a = createBy(species, 0);
  let n = concatOne(a, 0, o);
  for (let i = 0; i < args.length; i++) n = concatOne(a, n, args.at(i));
  setLength(a, n);
  return a;
}

function isBoolean(f: JS): boolean {
  return f instanceof E.NativeFunction && f.isOfLanguage && f.name === "Boolean";
}

function truthyOf(a: JSArray): JSArray {
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, Math.min(a.elems.length, 16));
  for (const v of a.elems) if (v !== EMPTY && E.toBoolean(v)) elems.push(v);
  return E.newArray(elems);
}

/** What `slice` and `splice` return. */
export function partOf(o: JSObject, species: JSObject | null, n: int, start: int, count: int): JSObject {
  const doubles = species === null && o instanceof E.DoubleArray ? o.part(start, count) : null;
  if (doubles !== null) return doubles;
  if (species === null && (count * 16 >= n || !E.isNativeArray(o)) && isSimpleArray(o, n)) return E.newArray(o.elems.slice(start, start + count));
  if (species === null && o instanceof E.ArgumentsObject && o.isAsMade() && start + count + 3 <= o.asMade.count) {
    const part = E.newArray([]);
    makeRoom(part.elems, count >>> 0);
    for (let i = start; i < start + count; i++) part.elems.push(o.slots[i + 2]);
    return part;
  }
  const all = species === null && !E.epochs.aboveSeries ? E.seriesOf(o) : null;
  if (all !== null && start + count <= all.elems.length) return E.newArray(all.elems.slice(start, start + count));
  const a = createBy(species, count);
  eachElement(o, start, count, (v, i) => createIndex(a, i - start, v));
  setLength(a, count);
  return a;
}

/** Its elements can be read without running code, and what is made like it is an array. */
export function isOrdinaryArray(v: JS): v is JSArray {
  "use inline";
  return v instanceof JSArray && E.isOfArrays(v.ownShape) && !(v.sparse && v.hasDoubles) && v.isSimple() && realm.arraySpecies.areIntact();
}

function copyOf(a: JSArray, from: int, to: int): JSArray {
  "use noinline";
  "use repeatable";
  return E.arrayLike(a.elems, from, to);
}

function slice(self: JS, from: JS, to: JS): JS {
  "use noinline";
  const o = toObject(self);
  const n = lengthOf(o);
  const start = relativeIndex(from, n, 0);
  const count = Math.max(relativeIndex(to, n, n) - start, 0);
  const species = speciesOf(o);
  return partOf(E.isFrozenArray(o) ? o.thawed() : o, species, n, start, count);
}

/** `FlattenIntoArray` */
/** False if that could run code. */
function appendsPresent(a: JSObject, at: int, from: JSObject, n: int): a is JSArray {
  if (!(from instanceof JSArray) || from.length !== n || (from.sparse && !E.isAllDoubles(from)) || !isSimpleArray(a, at) || a === from) return false;
  E.checkRoom(at + n);
  makeRoom(a.elems, n);
  if (E.isPacked(from)) appendTo(a.elems, from);
  for (let i = 0; i < from.elems.length; i++) {
    const v = from.elems[i];
    if (v !== EMPTY) a.elems.push(v);
  }
  return true;
}

function flatten(a: JSObject, at: int, from: JSObject, n: int, depth: number, mapper: JS, receiver: JS): int {
  if (depth <= 0 && mapper === undefined && appendsPresent(a, at, from, n)) return a.elems.length;
  stackGuard();
  let end = at;
  eachElement(from, 0, n, (found, i) => {
    const v = mapper === undefined ? found : E.call3(mapper, receiver, found, i, from);
    if (depth > 0 && E.isArray(v)) {
      end = flatten(a, end, v as JSObject, lengthOf(v as JSObject), depth - 1, undefined, undefined);
    } else {
      const next = longer(end, 1, TOO_LONG);
      createIndex(a, end, v);
      end = next;
    }
  });
  return end;
}

function flatLength(a: JSArray): int {
  let all = 0;
  for (const v of a.elems) all += v instanceof JSArray ? v.length : 1;
  return all;
}

function expectLength(length: int): void {
  if (length > 4294967295) E.throwRange("Array length must be a positive integer of safe magnitude.");
  E.checkRoom(length);
}

function newWithRoom(length: int): JSArray {
  expectLength(length);
  const a = E.newArray([]);
  makeRoom(a.elems, Math.min(length, 65536));
  return a;
}

function appendRange(a: JSArray, o: JSObject, from: int, to: int): void {
  if (o instanceof JSArray && !o.sparse && !E.epochs.indexedProtos && from < to && to <= o.elems.length) {
    const first = a.elems.length;
    appendStretch(a.elems, o.elems, from, to - from);
    return E.closeHoles(a.elems, first, o.elems, from >>> 0, to);
  }
  for (let i = from; i < to; i++) {
    const v = getIndex(o, i);
    a.elems.push(v);
  }
}

function toSpliced(self: JS, args: Args): JS {
  const o = E.thisObject(self, "Array.prototype.toSpliced");
  const n = lengthOf(o);
  const start = relativeIndex(args.at(0), n, 0);
  const count = skipCount(args, n - start);
  const a = newWithRoom(longer(n - count, args.from(2).length, "Array length exceeds 2**53 - 1"));
  appendRange(a, o, 0, start);
  for (let i = 2; i < args.length; i++) a.elems.push(args.at(i));
  appendRange(a, o, start + count, n);
  return a;
}

function withElement(self: JS, args: Args): JS {
  const o = E.thisObject(self, "Array.prototype.with");
  const n = lengthOf(o);
  const given = E.toInteger(args.at(0));
  const at = given < 0 ? n + given : given;
  if (at < 0 || at >= n) E.throwRange("Array index out of range");
  const value = args.at(1);
  if (E.isAllDoubles(o) && o.length === n && typeof value === "number") {
    const copy = o.like(o.doubles.slice());
    copy.put(at as int, value);
    return copy;
  }
  if (isSimpleArray(o, n)) {
    const copy = E.withoutHoles(o);
    copy.elems[at as int] = value;
    return copy;
  }
  const a = newWithRoom(n);
  appendRange(a, o, 0, at as int);
  a.elems.push(value);
  appendRange(a, o, (at as int) + 1, n);
  return a;
}

export function installArrayCopies(proto: JSObject): void {
  realm.arrayConcat = method(proto, "concat", 1, concat);
  method(proto, "filter", 1, (self, args) => {
    if (isBoolean(args.at(0)) && isOrdinaryArray(self)) return truthyOf(self);
    const o = E.thisObject(self, "Array.prototype.filter");
    const n = lengthOf(o);
    const f = E.expectCallback("Array.prototype.filter", args.at(0));
    const a = createBy(speciesOf(o), 0);
    let to = 0;
    const keep = (result: JS, v: JS): boolean => {
      if (E.toBoolean(result)) createIndex(a, to++, v);
      return false;
    };
    if (isBoolean(f)) E.findElement(o, 0, n, 1, v => keep(v, v));
    else each(o, n, args, keep);
    return a;
  });
  method(proto, "flat", 0, (self, args) => {
    const o = E.thisObject(self, "Array.prototype.flat");
    const n = lengthOf(o);
    const depth = args.at(0) === undefined ? 1 : E.toInteger(args.at(0));
    const a = createBy(speciesOf(o), 0);
    if (depth > 0 && a instanceof JSArray && o instanceof JSArray && n <= 64) makeRoom(a.elems, Math.min(flatLength(o), 65536));
    flatten(a, 0, o, n, depth, undefined, undefined);
    return a;
  });
  method(proto, "flatMap", 1, (self, args) => {
    const o = E.thisObject(self, "Array.prototype.flatMap");
    const n = lengthOf(o);
    const mapper = E.expectCallback("Array.prototype.flatMap", args.at(0));
    const a = createBy(speciesOf(o), 0);
    flatten(a, 0, o, n, 1, mapper, args.at(1));
    return a;
  });
  method(proto, "map", 1, (self, args) => {
    const o = E.thisObject(self, "Array.prototype.map");
    const n = lengthOf(o);
    E.expectCallback("Array.prototype.map", args.at(0));
    const a = createBy(speciesOf(o), n);
    each(o, n, args, (result, v, i) => {
      createIndex(a, i, result);
      return false;
    });
    return a;
  });
  realm.arraySlice = method(proto, "slice", 2, (self, args) => {
    const from = args.at(0);
    const to = args.at(1);
    if (isOrdinaryArray(self) && (from === undefined || isInt32(from)) && (to === undefined || isInt32(to))) {
      const n = self.elems.length;
      return copyOf(self, relativeIndex(from, n, 0), relativeIndex(to, n, n));
    }
    E.noteUnusual();
    return slice(self, from, to);
  });
  method(proto, "toReversed", 0, self => {
    const o = E.thisObject(self, "Array.prototype.toReversed");
    const n = lengthOf(o);
    if (E.isAllDoubles(o)) return o.like(o.doubles.toReversed());
    if (isSimpleArray(o, n)) {
      const reversed = E.withoutHoles(o);
      reversed.elems.reverse();
      return reversed;
    }
    const a = newWithRoom(n);
    for (let i = n - 1; i >= 0; i--) {
      const v = getIndex(o, i);
      a.elems.push(v);
    }
    return a;
  });
  method(proto, "toSorted", 1, (self, args) => {
    const order = expectOrder("Array.prototype.toSorted", args.at(0));
    const o = E.thisObject(self, "Array.prototype.toSorted");
    const n = lengthOf(o);
    expectLength(n);
    const values: JS[] = [];
    for (let i = 0; i < n; i++) values.push(getIndex(o, i));
    sortValues(values, order);
    return E.arrayOf(values);
  });
  method(proto, "toSpliced", 2, toSpliced);
  method(proto, "with", 2, withElement);
}

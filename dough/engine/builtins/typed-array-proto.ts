"use dough";
import { EMPTY, isInt32, load, load64, simd128, sortStepByStep, store, store64, TextBuilder } from "dough";
import * as E from "../index.ts";
import { Args, ArrayIterator, call3, Gives, JSBigInt, JSObject, method, P, realm, relativeIndex, throwRange, throwType } from "../index.ts";
import { toBoolean, toInteger, TypedArray } from "../index.ts";
import type { JS } from "../index.ts";
import { expectOrder, signOf } from "./sort.ts";
import { fillElements, putNumbers, reverseElements, searchElements } from "./typed-array-raw.ts";
import { sortElements } from "./typed-array-sort.ts";
import { copyElements, copyOfPart, createLike, createSameType, NO_VIEW, notAView, sameContent, speciesOf, TYPED_NAMES } from "./typed-array.ts";
import { valid, validOr, viewOf, writable } from "./typed-array.ts";

function thisArray(self: JS): TypedArray {
  if (!(self instanceof TypedArray)) notAView(self);
  return self;
}

/** Calls the callback for each of the first `n` elements, until `use` returns true. */
function each(a: TypedArray, n: E.Size, args: Args, backwards: boolean, use: (result: JS, value: JS, i: u32) => boolean): boolean {
  const f = args.at(0);
  const receiver = args.at(1);
  for (let k = 0; k < n; k++) {
    const i = backwards ? n - 1 - k : k;
    const v = a.at(i);
    if (use(call3(f, receiver, v, i, a), v, i)) return true;
  }
  return false;
}

function until(name: string, self: JS, args: Args, stops: (result: JS) => boolean): boolean {
  const a = valid(self);
  E.expectCallback(name, args.at(0));
  return each(a, a.length, args, false, stops);
}

function find(name: string, self: JS, args: Args, backwards: boolean, givesIndex: boolean): JS {
  const a = valid(self);
  E.expectCallback(name, args.at(0));
  let found: JS = givesIndex ? -1 : undefined;
  each(a, a.length, args, backwards, (result, v, i) => {
    if (!toBoolean(result)) return false;
    found = givesIndex ? i : v;
    return true;
  });
  return found;
}

function reduce(self: JS, args: Args, backwards: boolean): JS {
  const a = valid(self);
  const n = a.length;
  const f = E.expectCallback(backwards ? "TypedArray.prototype.reduceRight" : "TypedArray.prototype.reduce", args.at(0));
  let sum: JS | Empty = args.length > 1 ? args.at(1) : EMPTY;
  for (let k = 0; k < n; k++) {
    const i = backwards ? n - 1 - k : k;
    sum = sum === EMPTY ? a.at(i) : E.call4(f, undefined, sum, a.at(i), i, a);
  }
  if (sum === EMPTY) throwType("TypedArray.prototype." + (backwards ? "reduceRight" : "reduce") + " of empty array with no initial value");
  return sum;
}

function canHold(a: TypedArray, v: JS): boolean {
  return a.holdsBigInts ? v instanceof JSBigInt : typeof v === "number";
}

function search(self: JS, args: Args, findsNaN: boolean): int {
  const a = valid(self);
  const n = a.length;
  if (n === 0) return -1;
  const from = relativeIndex(args.at(1), n, 0);
  const v = args.at(0);
  if (from === n) return -1;
  if (v === undefined) return findsNaN && a.length < n ? n - 1 : -1;
  const found = canHold(a, v) && (findsNaN || v === v) ? searchElements(a, v, from, n, false) : -1;
  return found < 0 ? -1 : from + found;
}

function lastIndexOf(self: JS, args: Args): int {
  const a = valid(self);
  const n = a.length;
  if (n === 0) return -1;
  const given = args.length > 1 ? toInteger(args.at(1)) : n - 1;
  const from = given < 0 ? n + given : Math.min(given, n - 1);
  const v = args.at(0);
  return from >= 0 && canHold(a, v) && v === v ? searchElements(a, v, 0, (from as int) + 1, true) : -1;
}

/** `local`: what `toLocaleString` has been given */
function join(a: TypedArray, n: E.Size, separator: string, local: Args | null): string {
  const most = E.MAX_STRING_LENGTH;
  if (a.length > most || (separator.length > 0 && n > most / separator.length + 1)) throwRange("Out of memory");
  const out = new TextBuilder();
  const single = separator.length === 1 ? separator.charCodeAt(0) : -1;
  for (let i = 0; i < n; i++) {
    if (i > 0 && single >= 0) out.addCode(single);
    else if (i > 0) out.add(separator);
    const v = a.at(i);
    if (local === null && isInt32(v)) out.addInt(v);
    else if (v !== undefined) out.add(local === null ? E.toStr(v) : E.localText(v, local));
  }
  return out.finish();
}

/** They may overlap. */
export function move(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  const count = from.length;
  if (count < 8 || count > 32) return to.set(from, at);
  if (count < 16) {
    const first = load64(from, 0), last = load64(from, count - 8);
    store64(to, at, first);
    return store64(to, at + count - 8, last);
  }
  const first = load(simd128(), from, 0), last = load(simd128(), from, count - 16);
  store(to, at, first);
  store(to, at + count - 16, last);
}

/** False if it has done nothing. */
export function isCopied(self: TypedArray, source: TypedArray, at: i32): boolean {
  "use inline";
  if (self.kind !== source.kind || at < 0) return false;
  const to = self.block.bytes, from = source.block.bytes, start = self.offset + at * self.size;
  const isThere = source.offset < source.quickEnd && source.quickEnd <= from.length && self.quickEnd <= to.length;
  if (!isThere || start + source.quickEnd - source.offset > self.quickEnd) return false;
  move(to, start, from.subarray(source.offset, source.quickEnd));
  return true;
}

function setPlainly(self: JS, source: JS, offset: JS): void {
  "use inline";
  const at = offset === undefined ? 0 : offset;
  if (self instanceof TypedArray && source instanceof TypedArray && isInt32(at) && isCopied(self, source, at)) return;
  E.noteUnusual();
  set(self, source, offset);
}

function set(self: JS, source: JS, offset: JS): void {
  "use noinline";
  const a = thisArray(self);
  if (a.block.isImmutable) throwType("The buffer is immutable");
  const at = toInteger(offset);
  if (at < 0) throwRange("Offset should not be negative");
  const room = a.validLength();
  if (source instanceof TypedArray) {
    if (source.validLength() + at > room) throwRange("Range consisting of offset and length are out of bounds");
    sameContent(a, source, "destination typed arrays");
    return copyElements(a, at as int, source);
  }
  const from = E.toObject(source);
  const n = E.lengthOf(from);
  if (n + at > room) throwRange("Range consisting of offset and length are out of bounds");
  const start = at as int;
  const done = from instanceof E.JSArray && a.length === room ? putNumbers(a, start, from) : 0;
  for (let i = done; i < n; i++) a.put(start + i, E.getIndex(from, i), true);
}

function slice(self: JS, args: Args): JS {
  const a = valid(self);
  const n = a.length;
  const start = relativeIndex(args.at(0), n, 0);
  const end = relativeIndex(args.at(1), n, n);
  const usual = realm.typedShapes[a.kind];
  if (a.shape === usual && realm.typedSpecies[a.kind].areIntact() && start < end && end <= a.length) return copyOfPart(a, usual, start, end);
  const made = createLike(a, Math.max(end - start, 0));
  if (end <= start) return made;
  const last = Math.min(end, a.validLength());
  if (made.kind !== a.kind) {
    for (let i = start; i < last; i++) made.put(i - start, a.at(i), true);
    return made;
  }
  const from = a.bytes().subarray(start * a.size, last * a.size);
  const to = made.bytes();
  if (made.block !== a.block) to.set(from);
  else for (let i = 0; i < from.length; i++) to[i] = from[i];
  return made;
}

function subarray(self: JS, args: Args): JS {
  const a = thisArray(self);
  const n = a.length;
  const start = relativeIndex(args.at(0), n, 0);
  const offset = a.offset + start * a.size;
  const length = a.tracksLength && args.at(1) === undefined ? undefined : Math.max(relativeIndex(args.at(1), n, n) - start, 0);
  const c = speciesOf(a);
  if (c === realm.typedConstructors[a.kind]) return a.block.isDetached ? valid(a) : viewOf(a.kind, realm.typedShapes[a.kind], a.buffer, offset, length);
  const made = validOr(NO_VIEW, E.construct(c, length === undefined ? [a.buffer, offset] : [a.buffer, offset, length]));
  sameContent(a, made, "created typed arrays");
  return made;
}

/** All bits of an element go with it. */
function sortPlaces(to: TypedArray, before: Uint8Array, values: JS[], order: JS): JS {
  const places = values.map<u32>((_, i) => i), size = to.size;
  sortStepByStep(places, (x, y) => signOf(E.call2(order, undefined, values[x], values[y])));
  const bytes = to.bytes();
  for (let i = 0; i < places.length && (i + 1) * size <= bytes.length; i++) {
    const at = places[i] * size;
    bytes.set(before.subarray(at, at + size), i * size);
  }
  return to;
}

function sortInto(to: TypedArray, from: TypedArray, order: JS): JS {
  if (order === undefined) {
    if (to !== from) copyElements(to, 0, from);
    sortElements(to);
    return to;
  }
  const n = from.length;
  if (n > E.MAX_LIST_LENGTH) throwRange("Out of memory");
  const values: JS[] = [];
  E.appendElements(values, from, n);
  if (values.includes(NaN)) return sortPlaces(to, from.bytes().slice(), values, order);
  sortStepByStep(values, (x, y) => signOf(E.call2(order, undefined, x, y)));
  for (let i = 0; i < n; i++) to.put(i, values[i], true);
  return to;
}

function copyWith(self: JS, index: JS, value: JS): JS {
  const a = valid(self);
  const n = a.length;
  const relative = toInteger(index);
  const at = relative < 0 ? n + relative : relative;
  const converted = a.convert(value);
  if (!(at >= 0 && at < a.length)) throwRange(isFinite(at) ? "index is out of range" : "index should be integer");
  const made = createSameType(a, n);
  made.bytes().set(a.bytes().subarray(0, n * a.size));
  for (let i = a.length; i < n; i++) made.put(i, undefined, true);
  made.put(at as u32, converted, true);
  return made;
}

function installSearches(proto: JSObject): void {
  method(proto, "every", 1, (self, args) => !until("TypedArray.prototype.every", self, args, result => !toBoolean(result)));
  method(proto, "find", 1, (self, args) => find("TypedArray.prototype.find", self, args, false, false));
  method(proto, "findIndex", 1, (self, args) => find("TypedArray.prototype.findIndex", self, args, false, true));
  method(proto, "findLast", 1, (self, args) => find("TypedArray.prototype.findLast", self, args, true, false));
  method(proto, "findLastIndex", 1, (self, args) => find("TypedArray.prototype.findLastIndex", self, args, true, true));
  method(proto, "forEach", 1, (self, args) => void until("TypedArray.prototype.forEach", self, args, () => false));
  method(proto, "includes", 1, (self, args) => search(self, args, true) >= 0);
  method(proto, "indexOf", 1, (self, args) => search(self, args, false));
  method(proto, "lastIndexOf", 1, (self, args) => lastIndexOf(self, args));
  method(proto, "reduce", 1, (self, args) => reduce(self, args, false));
  method(proto, "reduceRight", 1, (self, args) => reduce(self, args, true));
  method(proto, "some", 1, (self, args) => until("TypedArray.prototype.some", self, args, toBoolean));
}

function installChanges(proto: JSObject): void {
  method(proto, "copyWithin", 2, (self, args) => {
    const a = writable(self);
    const n = a.length;
    const to = relativeIndex(args.at(0), n, 0);
    const from = relativeIndex(args.at(1), n, 0);
    const end = relativeIndex(args.at(2), n, n);
    if (end <= from || to === n) return a;
    a.validLength();
    a.bytes().copyWithin(to * a.size, from * a.size, Math.min(end, from + n - to) * a.size);
    return a;
  });
  method(proto, "fill", 1, (self, args) => {
    const a = writable(self);
    const n = a.length;
    const value = a.convert(args.at(0));
    const from = relativeIndex(args.at(1), n, 0);
    const to = relativeIndex(args.at(2), n, n);
    a.validLength();
    fillElements(a, value, from, to);
    return a;
  });
  method(proto, "reverse", 0, self => {
    const a = writable(self);
    reverseElements(a);
    return a;
  });
  method(proto, "set", 1, (self, args) => void setPlainly(self, args.length > 0 ? args.at(0) : (thisArray(self), throwType("Expected at least one argument")), args.at(1)));
  method(proto, "sort", 1, (self, args) => {
    const order = expectOrder("TypedArray.prototype.sort", self instanceof TypedArray ? args.at(0) : undefined);
    const a = writable(self);
    return sortInto(a, a, order);
  });
}

function installCopies(proto: JSObject): void {
  method(proto, "filter", 1, (self, args) => {
    const a = valid(self);
    E.expectCallback("TypedArray.prototype.filter", args.at(0));
    const kept: JS[] = [];
    each(a, a.length, args, false, (result, v) => {
      if (toBoolean(result) && kept.push(v) > E.MAX_LIST_LENGTH) throwRange("Out of memory");
      return false;
    });
    const made = createLike(a, kept.length);
    for (let i = 0; i < kept.length; i++) made.put(i, kept[i], true);
    return made;
  });
  method(proto, "map", 1, (self, args) => {
    const a = valid(self);
    const n = a.length;
    E.expectCallback("TypedArray.prototype.map", args.at(0));
    const made = createLike(a, n);
    each(a, n, args, false, (result, v, i) => {
      made.put(i, result, true);
      return false;
    });
    return made;
  });
  method(proto, "slice", 2, (self, args) => slice(self, args));
  method(proto, "subarray", 2, (self, args) => subarray(self, args));
  method(proto, "toReversed", 0, self => {
    const a = valid(self);
    const made = createSameType(a, a.length);
    copyElements(made, 0, a);
    reverseElements(made);
    return made;
  });
  method(proto, "toSorted", 1, (self, args) => {
    const order = expectOrder("TypedArray.prototype.toSorted", self instanceof TypedArray ? args.at(0) : undefined);
    const a = valid(self);
    return sortInto(createSameType(a, a.length), a, order);
  });
  method(proto, "with", 2, (self, args) => copyWith(self, args.at(0), args.at(1)));
}

export function installTypedArrayPrototype(proto: JSObject): void {
  E.accessor(proto, "buffer", self => thisArray(self).buffer, null);
  E.accessor(proto, "byteLength", self => thisArray(self).byteLength, null);
  E.accessor(proto, "byteOffset", self => thisArray(self).byteOffset, null);
  E.accessor(proto, "length", self => thisArray(self).length, null);
  realm.typedLength = proto.getOwn("length").value as JS;
  const view = (self: JS): TypedArray => validOr("Receiver should be a typed array view", self);
  method(proto, "at", 1, (self, args) => {
    const a = view(self);
    const n = a.length;
    const relative = toInteger(args.at(0));
    const i = relative < 0 ? n + relative : relative;
    return i >= 0 && i < n ? a.at(i as u32) : undefined;
  });
  installSearches(proto);
  installChanges(proto);
  installCopies(proto);
  method(proto, "entries", 0, self => new ArrayIterator(view(self), Gives.Entries));
  method(proto, "keys", 0, self => new ArrayIterator(view(self), Gives.Keys));
  const values = method(proto, "values", 0, self => new ArrayIterator(view(self), Gives.Values));
  realm.typedValues = values;
  proto.append(E.symIterator, values, P.Hidden);
  method(proto, "join", 1, (self, args) => {
    const a = valid(self);
    const n = a.length;
    return join(a, n, args.at(0) === undefined ? "," : E.toStr(args.at(0)), null);
  });
  method(proto, "toLocaleString", 0, (self, args) => {
    const a = view(self);
    return join(a, a.length, ",", args);
  });
  proto.append("toString", realm.arrayProto.getProp("toString"), P.Hidden);
  E.accessor(proto, E.symToStringTag, self => (self instanceof TypedArray ? TYPED_NAMES[self.kind] : undefined), null);
  realm.typedTag = proto.getOwn(E.symToStringTag).value as JS;
}

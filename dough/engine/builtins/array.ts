"use dough";
import { EMPTY, isInt32, isProfiled, joinTexts, makeRoom, stackGuard, TextBuilder } from "dough";
import * as E from "../index.ts";
import { Args, ArrayIterator, createIndex, Gives, JSArray, JSObject, Loose, lengthOf, method, P, realm, setLength, toObject } from "../index.ts";
import type { JS } from "../index.ts";
import { installArrayChanges } from "./array-change.ts";
import { installArrayCopies } from "./array-copy.ts";
import { fromAsync } from "./array-from-async.ts";
import { installArraySearches } from "./array-search.ts";

/** What `from`, `fromAsync` and `of` fill. A negative length is none. */
export function newFrom(c: JS, length: int): JSObject {
  if (c === realm.arrayConstructor || !E.isConstructor(c)) return E.newListForCaller(Math.max(length, 0));
  return E.construct(c, length < 0 ? [] : [length]);
}

function from(self: JS, args: Args): JS {
  const items = args.at(0);
  const mapper = args.at(1);
  if (mapper !== undefined) E.callableOr("Array.from requires that the second argument, when provided, be a function", mapper);
  if (items == null) E.throwType("Array.from requires an array-like object - not null or undefined");
  const mapped = (v: JS, i: int): JS => (mapper === undefined ? v : E.call2(mapper, args.at(2), v, i));
  const isOrdinary = self === realm.arrayConstructor;
  const isPlain = isOrdinary && items instanceof JSArray && E.iteratesPlainly(items);
  if (isPlain && mapper === undefined) return E.withoutHoles(items as JSArray);
  if (isOrdinary && mapper === undefined && E.givesItsArguments(items)) {
    const all = E.newArray([]);
    E.appendArguments(all, items, 0);
    return all;
  }
  const isBuiltIn = isOrdinary && (items instanceof E.NativeIterator || items instanceof E.Collection) && items.iteratesPlainly();
  const isText = isOrdinary && typeof items === "string" && realm.stringIteration.areIntact();
  if ((isBuiltIn || isText) && mapper === undefined) return E.restOf(E.iterate(items));
  const iterator = isPlain || isBuiltIn ? realm.arrayValues : E.methodOr("Array.from requires that the property of the first argument, items[Symbol.iterator], when exists, be a function", items, E.symIterator);
  const goesByLength = iterator === undefined || (iterator === realm.arrayValues && realm.arrayIterationIsPristine());
  const all = isOrdinary && mapper === undefined && goesByLength ? E.listOfLike(items) : null;
  if (all !== null) return E.withoutHoles(all);
  if (iterator === undefined) {
    const o = toObject(items);
    const n = lengthOf(o);
    const a = newFrom(self, n);
    for (let i = 0; i < n; i++) createIndex(a, i, mapped(E.getIndex(o, i), i));
    setLength(a, n);
    return a;
  }
  if (isOrdinary && mapper === undefined) return E.restOf(E.iterFrom(items, iterator));
  const a = newFrom(self, -1);
  let n = 0;
  E.forEachOf(isPlain || isBuiltIn ? E.iterate(items) : E.iterFrom(items, iterator), v => {
    createIndex(a, n, mapped(v, n));
    n++;
  });
  setLength(a, n);
  return a;
}

const beingJoined: JSObject[] = [];

const TENS = new Uint32Array([0, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 4294967295]);

function lengthAsText(x: i32): int {
  const size = Math.abs(x) >>> 0;
  const least = ((32 - Math.clz32(size)) * 1233) >> 12;
  return least + (size >= TENS[least] ? 1 : 0) + (x >>> 31);
}

/** -1 if that is not easy to tell. */
function lengthOfTexts(elems: (JS | Empty)[]): int {
  let sum = 0;
  for (const v of elems) {
    if (typeof v === "string") sum += v.length;
    else if (isInt32(v)) sum += lengthAsText(v);
    else if (v != null && v !== EMPTY) return -1;
  }
  return sum;
}

/** Null if there is more than strings and integers. */
function joinPrimitives(elems: (JS | Empty)[], separator: string): string | null {
  const only = elems.length === 1 ? elems[0] : undefined;
  if (typeof only === "string") return only;
  const known = lengthOfTexts(elems);
  const length = known + separator.length * (elems.length - 1);
  if (known < 0 || length > E.MAX_STRING_LENGTH) return null;
  const out = new TextBuilder();
  out.expect(length);
  for (let i = 0; i < elems.length; i++) {
    const v = elems[i];
    if (i > 0 && separator.length === 1) out.addCode(separator.charCodeAt(0));
    else if (i > 0) out.add(separator);
    if (typeof v === "string") out.add(v);
    else if (isInt32(v)) out.addInt(v);
  }
  return out.finish();
}

function holesBehind(o: JSObject, i: int, most: int): int {
  if (!(o instanceof JSArray) || !o.isSimple()) return E.holesAfter(o, i, 1, most);
  const elems = o.elems;
  for (let k = i + 1; k < elems.length && k <= i + most; k++) if (elems[k] !== EMPTY) return k - i - 1;
  return most;
}

/** What need not be written out */
const LONG = 1 << 16;

function joinElements(o: JSObject, n: int, separator: string, local: Args | null): string {
  if (separator.length > 0 && separator.length < LONG && n > E.MAX_STRING_LENGTH / separator.length + 1) E.throwRange("Out of memory");
  const out = new TextBuilder();
  let head = "";
  for (let i = 0; i < n; i++) {
    const v = E.getIndex(o, i);
    if (i > 0 && separator.length === 1) out.addCode(separator.charCodeAt(0));
    else if (i > 0 && separator.length >= LONG) head += out.finish() + separator;
    else if (i > 0 && separator.length > 1) out.add(separator);
    if (v == null) {
      const holes = holesBehind(o, i, n - 1 - i);
      if (holes * separator.length >= LONG) head += out.finish() + separator.repeat(holes);
      else if (holes > 0) out.add(separator.repeat(holes));
      i += holes;
    } else if (local !== null) out.add(E.localText(v, local));
    else if (isInt32(v)) out.addInt(v);
    else out.add(E.toStr(v));
  }
  return head + out.finish();
}

/** As in other engines, an array that contains itself is empty there. */
function join(o: JSObject, n: int, separator: string, local: Args | null): string {
  if (n === 0 || beingJoined.includes(o) || (beingJoined.length > 1 && E.foresight.isOn)) return "";
  stackGuard();
  beingJoined.push(o);
  try {
    return joinElements(o, n, separator, local);
  } finally {
    beingJoined.pop();
  }
}

function joinSimple(a: JSArray, separator: string): string {
  "use noinline";
  if (beingJoined.length > 0 && separator !== "" && beingJoined.includes(a)) return "";
  return joinTexts(a.elems, separator) ?? joinPrimitives(a.elems, separator) ?? join(a, a.elems.length, separator, null);
}

function slowJoin(self: JS, separator: JS): string {
  "use noinline";
  const o = toObject(self);
  const n = lengthOf(o);
  const between = separator === undefined ? "," : E.toStr(separator);
  const all = o instanceof JSArray ? o : E.simpleList(o, n);
  if (all !== null && !all.sparse && n === all.elems.length && n > 0) {
    const text = all.elems.includes(EMPTY) ? null : (joinTexts(all.elems, between) ?? joinPrimitives(all.elems, between));
    if (text !== null) return text;
  }
  return E.isFrozenArray(o) ? joinSimple(o.thawed(), between) : join(o, n, between, null);
}

export function textOfArray(a: JSArray): string {
  return a.isFrozen || a.isSimple() ? joinSimple(E.readable(a), ",") : join(a, a.length, ",", null);
}

function installUnscopables(proto: JSObject): void {
  const list = new Loose(E.rootShape(null));
  const names =
    "at copyWithin entries fill find findIndex findLast findLastIndex flat flatMap includes keys toReversed toSorted toSpliced values";
  for (const name of names.split(" ")) list.append(E.keyOfString(name), true, P.All);
  proto.append(E.symUnscopables, list, P.Configurable);
}

function shapeOfDerived(newTarget: JSObject): E.Shape {
  "use inline";
  E.noteUnusual();
  return findShapeOfDerived(newTarget);
}

function findShapeOfDerived(newTarget: JSObject): E.Shape {
  "use noinline";
  const shape = E.shapeFor(newTarget, r => r.arrayShape).special();
  E.arraysInheritFrom(shape.proto);
  return shape;
}

export function installArray(): void {
  const proto = realm.arrayProto;
  const c = E.constructor("Array", 1, proto, (self, args, newTarget) => {
    const shape = newTarget === undefined || newTarget === realm.arrayConstructor ? realm.arrayShape : shapeOfDerived(newTarget);
    const first = args.at(0);
    if (isProfiled() && args.length === 1 && E.isLiteral(first) && isInt32(first) && first >= 0 && first <= 8) {
      const few = new JSArray(shape, []);
      makeRoom(few.elems, first);
      for (let i = 0; i < first; i++) few.elems.push(EMPTY);
      return few;
    }
    if (args.length === 1 && typeof first === "number") {
      if (first >>> 0 !== first) E.throwRange("Array length must be a positive integer of safe magnitude.");
      if (first > 0x10000000 && shape !== realm.arrayShape) E.throwRange("Out of memory");
      return !isProfiled() && first >= E.SHORTEST_KIN && shape === realm.arrayShape ? E.newKinOfCaller(first >>> 0) : E.holes(first >>> 0, shape);
    }
    const a = new JSArray(shape, []);
    for (let i = 0; i < args.length; i++) a.elems.push(args.at(i));
    return a;
  });
  E.global("Array", c);
  realm.arrayConstructor = c;
  method(c, "from", 1, from);
  method(c, "fromAsync", 1, fromAsync);
  method(c, "isArray", 1, (self, args) => E.isArray(args.at(0)));
  method(c, "of", 0, (self, args) => {
    if (self === realm.arrayConstructor) return E.newArrayFrom(args);
    const a = newFrom(self, args.length);
    for (let i = 0; i < args.length; i++) createIndex(a, i, args.at(i));
    setLength(a, args.length);
    return a;
  });
  E.species(c);
  realm.arraySpecies.add(proto, "constructor");
  realm.arraySpecies.add(c, E.symSpecies);
  realm.arraySpreading.addLack(proto, E.symIsConcatSpreadable);
  installArrayChanges(proto);
  installArrayCopies(proto);
  installArraySearches(proto);
  method(proto, "join", 1, (self, args) => {
    const separator = args.at(0);
    if (self instanceof JSArray && self.isSimple() && typeof separator === "string") return joinSimple(self, separator);
    if (self instanceof JSArray && self.isSimple() && separator === undefined) return joinSimple(self, ",");
    E.noteUnusual();
    return slowJoin(self, separator);
  });
  method(proto, "toLocaleString", 0, (self, args) => {
    const o = toObject(self);
    return join(o, lengthOf(o), ",", args);
  });
  const objectToString = realm.objectProto.getProp("toString");
  method(proto, "toString", 0, self => {
    const o = toObject(self);
    const f = o.getProp("join");
    return E.call0(E.isCallable(f) ? f : objectToString, o);
  });
  for (const key of ["join", "toString"]) realm.arrayText.add(proto, E.keyOfString(key));
  realm.arrayText.add(realm.objectProto, "valueOf");
  realm.arrayText.addOwnLack(proto, "valueOf");
  realm.arrayText.addLack(proto, E.symToPrimitive);
  const walker = (self: JS, gives: Gives): ArrayIterator => {
    if (self instanceof JSArray && self.hasBeenShifted) self.isSimple();
    return new ArrayIterator(toObject(self), gives);
  };
  method(proto, "entries", 0, self => walker(self, Gives.Entries));
  method(proto, "keys", 0, self => walker(self, Gives.Keys));
  realm.arrayValues = method(proto, "values", 0, self => walker(self, Gives.Values));
  proto.append(E.symIterator, realm.arrayValues, P.Hidden);
  installUnscopables(proto);
  E.installSteps(E.Steps.Array, realm.arrayIteratorProto, "Array Iterator");
  realm.arrayIteration.add(proto, E.symIterator);
  realm.arrayIteration.add(realm.arrayIteratorProto, "next");
  realm.arrayIteration.addLack(realm.arrayIteratorProto, "return");
}

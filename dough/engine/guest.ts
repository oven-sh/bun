"use dough";
import { arbitrary, astray, atom, brief, check, EMPTY, fieldAt, fixed, guessCode, hasRoomFor, isCodeKnown, isProfiled, planFor, spotOfGuest, texts3 } from "dough";
import { allRejected as errorOfAll } from "./builtins/promise-all.ts";
import { ProxyObject } from "./builtins/proxy.ts";
import * as E from "./index.ts";
import { Args, Arith, attempt, Cache, Fitted, JSArray, JSBigInt, JSObject, JSPromise, JSSymbol, O, P, realm, TypedArray } from "./index.ts";
import type { CellHandler, CellReader, JS, Native, FieldReader, FieldWriter } from "./index.ts";

// All that the native code of a Dough module can ask of the engine. The compiler makes lib/guest's module "host" of the signatures.
// "use offered": it does not throw and runs no code of the program. "use offered js": it may.

export type Resume = (value: JS, rejected: boolean) => void;

function passOn<T>(body: () => T, at: u32 = 0): T {
  "use inline";
  const sorts = E.borrowing.sorts;
  const result = attempt(body, thrown => {
    E.giveUpAdoption();
    if (sorts !== 0) takeBack(sorts);
    E.referToNative(thrown, at);
    throw thrown;
  });
  if (sorts !== 0) takeBack(sorts);
  return result;
}

/** Native code goes on. See borrowed.ts. */
export function takeBack(sorts: u32): void {
  "use offered js";
  E.borrowing.sorts = sorts;
  if ((E.borrowing.pending & sorts) !== 0) {
    attempt(E.endBorrowing, thrown => {
      throw thrown;
    });
  }
  E.noteTime();
}

// ── what the host has to reckon with ──

declare function anyOffer(): void;
let kept: JS | Empty = EMPTY;

function anything(a: JS, b: JS): JS {
  "use noinline";
  kept = arbitrary<boolean>() ? a : b;
  anyOffer();
  writesNothing(), writesFields(), writesBytes(), seesToTexts();
  fieldOf(a, arbitrary<Atom>()), isFull(a), isFullOfNumbers(a), expect(a), isAdaptable(a), isFace(a), helper(0, arbitrary<Atom>()), appendTo(emptyList(), a), takeLast(emptyList());
  stray(), putNamed(emptyList(), arbitrary<Atom>(), a), hasLength(emptyList()), plannedField(a, arbitrary<Atom>()), countFarOff(emptyList()), fieldFarOff(emptyList(), arbitrary<Atom>(), "");
  arbitrary<boolean>() && trapped(""), arbitrary<boolean>() && refused(a, "", ""), arbitrary<boolean>() && notReplaced(emptyList(), 0, "");
  return arbitrary<JS>();
}

class Models {
  readonly native: Native = (self, args, newTarget) => {
    "use model";
    return anything(self, newTarget);
  };
  readonly reader: FieldReader = (o, field) => {
    "use model";
    return arbitrary<JS | Empty>();
  };
  readonly writer: FieldWriter = (o, field, value) => {
    "use model";
    anything(o, value);
  };
  readonly cellReader: CellReader = (cell, at) => {
    "use model";
    return arbitrary<JS | Empty>();
  };
  readonly cellHandler: CellHandler = (cell, how, at, a, b) => {
    "use model";
    return anything(a, b);
  };
  readonly resume: Resume = (value, rejected) => {
    "use model";
    anything(value, value);
  };
}
export const models = new Models();

// What a function of a guest may do that runs no JavaScript. See aot-guests.ts.

function writesNothing(): void {
  "use open";
}

function writesFields(): void {
  "use open";
  kept = EMPTY;
}

function writesBytes(): void {
  "use open";
  arbitrary<E.Block>().bytes[0] = 0;
}

function seesToTexts(): void {
  "use open";
  atom(arbitrary<string>());
}

// ── for doors that are opened in compiled JavaScript ──

function fieldOf(v: JS, name: Atom): JS | Empty {
  "use open";
  const field = isProfiled() ? E.fieldByPlan(v, planFor(name, false, E.NO_CACHE)) : 0;
  return field !== 0 ? fieldAt(v, field) : E.dataNamed(v, name);
}

function plannedField(v: JS, name: Atom): JS | Empty {
  "use open";
  const field = isProfiled() ? E.fieldByPlan(v, planFor(name, false, E.NO_CACHE)) : 0;
  return field !== 0 ? fieldAt(v, field) : EMPTY;
}

function isFull(v: JS): boolean {
  "use open";
  return v instanceof JSArray && !v.sparse && v.shape === realm.arrayShape;
}

function isFullOfNumbers(v: JS): boolean {
  "use open";
  return E.isPacked(v) && v.doubles.length === v.sparseLength && v.shape === realm.arrayShape;
}

function lengthOf(list: JSObject): Int<-1, 2147483647> {
  "use open";
  if (isFull(list)) return (list as JSArray).elems.length;
  const count = E.countOf(list);
  return count >= 0 && count <= 2147483647 ? count : -1;
}

function hasLength(list: JSObject): boolean {
  "use open";
  return lengthOf(list) >= 0;
}

function stray(): void {
  "use open";
  astray();
}

function putNamed(o: JSObject, name: Atom, v: JS): boolean {
  "use open";
  if (isProfiled() && E.storedByPlan(o, planFor(name, true, E.NO_CACHE), v)) return true;
  astray();
  return putByName(o, name, v);
}

function putByName(o: JSObject, name: Atom, v: JS): boolean {
  "use noinline";
  return E.putData(o, name, o.shape.find(name), v);
}

function expect(f: JS): void {
  "use open";
  if (f instanceof E.Closure) guessCode(f, f.code);
}

function helper(place: Int<0, 1023>, title: Atom): JS {
  "use open";
  const h = E.helpers[place];
  if (h === null) return null;
  const f = h.f;
  guessCode(f, h, title);
  return isCodeKnown(f) || h.title === title ? f : null;
}

function isFace(v: JS): boolean {
  "use open";
  return E.cellOf(v, false) !== undefined;
}

function isAdaptable(v: JS): boolean {
  "use open";
  return v instanceof JSObject && (v.flags & O.Callable) === 0 && !isDeclared(v);
}

function emptyList(): JSArray {
  "use open";
  return E.newArray([]);
}

function appendTo(list: JSArray, v: JS): void {
  "use open";
  if (list.elems.length >= E.MOST_ELEMENTS) E.throwRange("Invalid array length");
  list.elems.push(v);
}

function takeLast(list: JSArray): JS | Empty {
  "use open";
  return list.elems.length > 0 ? list.elems.pop()! : EMPTY;
}

function trapped(message: string): JS {
  "use cold";
  throw trapError(message);
}

function refused(v: JS, what: string, wanted: string): JS {
  "use cold";
  throw typeError(what + " has to be " + wanted + ", not " + kindOf(v));
}

function unfit(what: string, why: string): JS {
  "use cold";
  throw typeError(what + why);
}

function itemFarOff(list: JSObject, i: int, where: string): JS {
  "use cold";
  if (i < 0 || i >= lengthOf(list)) return trapped(where);
  const v = itemIn(list, i);
  return v === EMPTY ? unfit("This", " has to be an array without holes or accessors") : v;
}

function countFarOff(list: JSObject): Int<0, 2147483647> {
  "use cold";
  const count = lengthOf(list);
  if (count < 0) throw typeError("JavaScript has made something else of an array that a function uses");
  return count;
}

function fieldFarOff(o: JSObject, name: Atom, what: string): JS {
  "use cold";
  const v = E.dataNamed(o, name);
  return v === EMPTY ? unfit(what, " has to be a property that has a value and is not inherited") : v;
}

function notReplaced(list: JSObject, i: int, where: string): JS {
  "use cold";
  itemFarOff(list, i, where);
  return unfit("This array", " cannot be changed");
}

function itemOrNothing(list: JS, i: JS, where: JS): JS {
  return list instanceof JSObject && typeof i === "number" && (i | 0) === i ? itemFarOff(list, i | 0, E.toStr(where)) : trapped(E.toStr(where));
}

/** See compiler/translation.ts. */
export function forScripts(): JS[] {
  return [
    E.getV(E.getV(realm.global, "Object"), "is"),
    E.newNative("isPlainList", 1, (self, args) => isFull(args.at(0)) || E.countOf(args.at(0)) >= 0),
    E.newNative("itemFarOff", 3, (self, args) => itemOrNothing(args.at(0), args.at(1), args.at(2))),
    E.newNative("notReplaced", 3, (self, args) => (itemOrNothing(args.at(0), args.at(1), args.at(2)), typeError("This array cannot be changed"))),
    E.newNative("refused", 3, (self, args) => refused(args.at(0), E.toStr(args.at(1)), E.toStr(args.at(2)))),
    E.newNative("trapped", 1, (self, args) => trapped(E.toStr(args.at(0)))),
    E.newNative("unfit", 2, (self, args) => unfit(E.toStr(args.at(0)), E.toStr(args.at(1)))),
  ];
}

// ── values ──

export function intern(s: string): Atom {
  "use offered";
  return atom(s);
}

export function fits(bytes: number): boolean {
  "use offered";
  return hasRoomFor(bytes);
}

export function typeOf(v: JS): Atom {
  "use offered";
  return E.typeOf(v);
}

export function isTruthy(v: JS): boolean {
  "use offered";
  return E.toBoolean(v);
}

export function areSame(a: JS, b: JS): boolean {
  "use offered";
  return E.strictEquals(a, b);
}

export function isFunction(v: JS): boolean {
  "use offered";
  "use open";
  return E.isCallable(v);
}

function compiled(f: JSObject): E.Code | null {
  if (!(f instanceof E.Closure)) return null;
  const pending = f.code.pending;
  if (pending !== null) passOn(() => E.compile(f.code, pending));
  return f.code;
}

export function looksAtThis(f: JSObject): boolean {
  "use offered js";
  return compiled(f)?.usesThis === true || f instanceof ProxyObject;
}

export function takesAtMost(f: JSObject, count: u8): boolean {
  "use offered js";
  const code = compiled(f);
  return code !== null && code.parameters <= count && !code.needsArguments;
}

export function isDeclared(o: JSObject): boolean {
  "use offered";
  for (let at: JSObject | null = o; at !== null; at = at.shape.proto) if ((at.flags & O.Guarded) !== 0) return true;
  return false;
}

export function textOf(v: JS): string {
  "use offered js";
  return passOn(() => E.toStr(v));
}

export function areAlike(a: JS, b: JS): boolean {
  "use offered js";
  return passOn(() => E.looseEquals(a, b));
}

export function primitiveOf(v: JS): JS {
  "use offered js";
  return passOn(() => E.toPrimitive(v, "default"));
}

export function numberOf(v: JS): number {
  "use offered js";
  return passOn(() => E.toNumber(v));
}

export function operate(op: Int<0, 11>, a: JS, b: JS): JS {
  "use offered js";
  return passOn(() => (op === Arith.Add ? E.slowAdd(a, b) : E.arithmetic(op as Arith, a, b)));
}

/** Negative, zero, positive or NaN */
export function compare(a: JS, b: JS): number {
  "use offered js";
  return passOn(() => E.compare(a, b));
}

export function negate(v: JS): JS {
  "use offered js";
  return passOn(() => E.negate(v));
}

export function complement(v: JS): JS {
  "use offered js";
  return passOn(() => E.complement(v));
}

export function wellKnown(name: Atom): JS {
  "use offered";
  if (name === "asyncDispose" || name === "toStringTag") return name === "toStringTag" ? E.symToStringTag : E.symAsyncDispose;
  return name === "iterator" ? E.symIterator : name === "asyncIterator" ? E.symAsyncIterator : name === "dispose" ? E.symDispose : E.symToPrimitive;
}

export function bigOfU64(x: u64): JS {
  "use offered";
  return E.bigFromU64(x);
}

export function bigOfI64(x: i64): JS {
  "use offered";
  return E.bigFromI64(BigInt.asUintN(64, x));
}

export function isWord(v: JS, isSigned: boolean): boolean {
  "use offered";
  if (!(v instanceof JSBigInt) || v.size > 1) return false;
  if (v.size === 0) return true;
  return !isSigned ? !v.isNegative : v.digits[0] >> 63n === 0n || (v.isNegative && v.digits[0] === 1n << 63n);
}

export function wordOf(v: JS): u64 {
  "use offered";
  if (!(v instanceof JSBigInt) || v.size === 0) return 0n;
  return v.isNegative ? BigInt.asUintN(64, -v.digits[0]) : v.digits[0];
}

// ── properties and calls ──

export function site(key: string): Cache {
  "use offered";
  return new Cache(E.keyOfString(key));
}

export function get(v: JS, c: Cache, at: u32): JS {
  "use offered js";
  if (v instanceof E.Loose && v.ownShape === c.own) return v.slots[c.slot];
  return passOn(() => E.slowGetProp(v, c), at);
}

export function set(v: JS, c: Cache, value: JS, at: u32): void {
  "use offered js";
  passOn(() => E.setProp(v, c, value, true), at);
}

/** As far as that can be told unnoticed */
export function mustHaveItems(v: JS, at: u32): void {
  "use offered js";
  if (v instanceof JSArray || v instanceof ProxyObject || typeof v === "string") return;
  passOn(() => void ((v instanceof JSObject ? v.has(E.symIterator) : v != null && E.getV(v, E.symIterator) != null) || E.getIterator(v)), at);
}

export function hasItems(v: JS): boolean {
  "use offered js";
  return v instanceof JSArray || passOn(() => E.getV(v, E.symIterator) != null);
}

export function define(o: JSObject, c: Cache, value: JS): void {
  "use offered js";
  passOn(() => E.initProp(o, c, value));
}

export function getAt(v: JS, key: JS, at: u32): JS {
  "use offered js";
  return passOn(() => E.getElem(v, key, 0, 0), at);
}

export function setAt(v: JS, key: JS, value: JS, at: u32): void {
  "use offered js";
  passOn(() => E.setElem(v, key, value, true, 0, 0), at);
}

export function keyFor(v: JS): JS {
  "use offered js";
  return passOn(() => E.keyToValue(E.toKey(v)));
}

export function defineAt(o: JSObject, key: JS, value: JS): void {
  "use offered js";
  passOn(() => E.initElem(o, key, value));
}

/** What a spread does */
export function copyInto(o: JSObject, from: JS, but: JS): void {
  "use offered js";
  passOn(() => E.copyDataProperties(o, from, but === undefined ? [] : E.listFrom(but).map<E.Key>(E.toKey)));
}

export function enumerate(v: JS): JS {
  "use offered js";
  return passOn<JS>(() => E.enumerate(v));
}

export function nextKey(it: JS): JS | Empty {
  "use offered js";
  return passOn(() => (it instanceof E.NameEnumerator ? it.step() : (it as E.Enumerator).step()));
}

export function has(key: JS, v: JS): boolean {
  "use offered js";
  return passOn(() => E.rightOfIn(v).has(E.toKey(key)));
}

export function global(c: Cache): JS {
  "use offered js";
  return c.holder.ownShape === c.own ? c.holder.slots[c.slot] : passOn(() => E.slowGetGlobal(c, false));
}

/** Empty if it has no value yet. */
export function imported(namespace: JS, c: Cache): JS | Empty {
  "use offered";
  const i = (c.value ??= (namespace as E.Namespace).exports.get(c.key));
  if (!(i instanceof E.Import)) return undefined;
  const v = i.vars[i.index];
  return v === E.TDZ ? EMPTY : v;
}

export function isInstance(v: JS, c: JS): boolean {
  "use offered js";
  return passOn(() => E.instanceOf(v, c));
}

function runWith<A extends JS[]>(f: E.Closure, self: JS, ...values: A): JS {
  "use inline";
  const base = E.reserve(values.length);
  let next = base;
  for (const v of values) E.stack[next++] = v;
  const result = E.run(f, self, new Args(base, values.length), undefined, null);
  E.setTop(base);
  return result;
}

export function call0(f: JS, self: JS): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self) : E.call0(E.callee(f), self)));
}

export function call1(f: JS, self: JS, a: JS): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a) : E.call1(E.callee(f), self, a)));
}

export function call2(f: JS, self: JS, a: JS, b: JS): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a, b) : E.call2(E.callee(f), self, a, b)));
}

export function call3(f: JS, self: JS, a: JS, b: JS, c: JS): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a, b, c) : E.call3(E.callee(f), self, a, b, c)));
}

export function call4(f: JS, self: JS, a: JS, b: JS, c: JS, d: JS): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a, b, c, d) : E.call4(E.callee(f), self, a, b, c, d)));
}

/** It may be no function. */
export function try0(f: JS, self: JS, at: u32): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self) : E.call0(E.callee(f), self)), at);
}

export function try1(f: JS, self: JS, a: JS, at: u32): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a) : E.call1(E.callee(f), self, a)), at);
}

export function try2(f: JS, self: JS, a: JS, b: JS, at: u32): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a, b) : E.call2(E.callee(f), self, a, b)), at);
}

export function try3(f: JS, self: JS, a: JS, b: JS, c: JS, at: u32): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a, b, c) : E.call3(E.callee(f), self, a, b, c)), at);
}

export function try4(f: JS, self: JS, a: JS, b: JS, c: JS, d: JS, at: u32): JS {
  "use offered js";
  return passOn(() => (f instanceof E.Closure && f.code.isPlain ? runWith(f, self, a, b, c, d) : E.call4(E.callee(f), self, a, b, c, d)), at);
}

export function invoke0(o: JS, key: Cache, title: Cache): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call1(helper, undefined, o) : call0(get(o, key, 0), o);
}

export function invoke1(o: JS, key: Cache, title: Cache, a: JS): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call2(helper, undefined, o, a) : call1(get(o, key, 0), o, a);
}

export function invoke2(o: JS, key: Cache, title: Cache, a: JS, b: JS): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call3(helper, undefined, o, a, b) : call2(get(o, key, 0), o, a, b);
}

export function invoke3(o: JS, key: Cache, title: Cache, a: JS, b: JS, c: JS): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call4(helper, undefined, o, a, b, c) : call3(get(o, key, 0), o, a, b, c);
}

export function scriptFor(title: Cache): JSObject | null {
  "use offered";
  return E.helperFor(title);
}

export function apply(f: JS, self: JS, list: JSObject, at: u32): JS {
  "use offered js";
  return passOn(() => E.apply(E.callee(f), self, list), at);
}

export function construct(f: JS, list: JSObject, newTarget: JS, at: u32): JSObject {
  "use offered js";
  return passOn(() => E.constructWith(E.expectConstructor(f), E.listFrom(list), E.expectConstructor(newTarget)), at);
}

// ── objects and lists ──

export function newObject(): JSObject {
  "use offered";
  return E.newObject();
}

/** To what `newObject` has made, before the program gets it. */
export function add(o: JSObject, c: Cache, value: JS): void {
  "use offered";
  const plain = o as E.PlainObject;
  const before = plain.ownShape;
  if (before !== c.other) {
    if (before.find(c.key) >= 0) return;
    plain.append(c.key, value, P.All);
    if (plain.ownShape.above !== before) return;
    c.addsTo(before, plain.ownShape, before.count);
    return;
  }
  if (before.count >= plain.slots.length) plain.growInto(c.after);
  plain.slots[before.count] = value;
  plain.ownShape = c.after;
}

function recordOf<A extends JS[]>(title: Cache, ...values: A): JSObject {
  "use inline";
  if (title.after === E.NO_SHAPE) title.known = (title.key as Atom).slice(7).split(",").reduce<E.Shape>((shape, name) => shape.with(atom(name), P.All), E.newObject().shape);
  const made = new E.PlainObject(title.after, values.length);
  let next = 0;
  for (const v of values) made.slots[next++] = v;
  made.flags = O.Extensible;
  return made;
}

export function record1(title: Cache, a: JS): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call1(helper, undefined, a) : recordOf(title, a);
}

export function record2(title: Cache, a: JS, b: JS): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call2(helper, undefined, a, b) : recordOf(title, a, b);
}

export function record3(title: Cache, a: JS, b: JS, c: JS): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call3(helper, undefined, a, b, c) : recordOf(title, a, b, c);
}

export function record4(title: Cache, a: JS, b: JS, c: JS, d: JS): JS {
  "use offered js";
  const helper = E.helperFor(title);
  return helper !== null ? call4(helper, undefined, a, b, c, d) : recordOf(title, a, b, c, d);
}

export function newList(): JSObject {
  "use offered";
  return E.newArray([]);
}

export function rest(args: Args, from: u32): JSObject {
  "use offered";
  return E.arrayOf(args.from(from).toArray());
}

/** To what `newList` has made, before the program gets it. */
export function append(list: JSObject, v: JS): void {
  "use offered";
  if (list instanceof JSArray && list.isSimple()) list.elems.push(v);
}

export function isList(v: JS): boolean {
  "use offered js";
  return passOn(() => E.isArray(v));
}

export function itemIn(list: JS, i: u32): JS | Empty {
  "use offered";
  return list instanceof JSArray ? E.itemOf(list, i) : EMPTY;
}

// ── what native code copies ──

export function countIn(v: JS): int {
  "use offered";
  return E.countOf(v);
}

/** After `countIn`: the first items. */
export function itemsOf(list: JS): View<(JS | Empty)[]> {
  "use offered";
  return (list as JSArray).elems;
}

/** All of them, or none. */
export function allItemsOf(list: JS): View<(JS | Empty)[]> {
  "use offered";
  return isFull(list) ? (list as JSArray).elems : NO_ITEMS;
}
const NO_ITEMS: (JS | Empty)[] = [];

export function numbersOf(list: JS): View<number[]> {
  "use offered";
  if (E.watching.takesNotes) E.noteLent(list);
  return isFullOfNumbers(list) ? (list as E.DoubleArray).doubles : NO_NUMBERS;
}
const NO_NUMBERS: number[] = [];

export function listOf(items: Own<(JS | Empty)[]>): JSObject {
  "use offered";
  return E.newArray(items);
}

export function refill(list: JS, items: Own<(JS | Empty)[]>): void {
  "use offered";
  if (list instanceof JSArray && !list.sparse) list.elems = items;
}

export function isOrdinary(v: JS): boolean {
  "use offered";
  E.spellOut(v);
  return E.isOrdinaryObject(v);
}

export function dataOf(o: JSObject, c: Cache): JS | Empty {
  "use offered";
  if (E.watching.takesNotes) E.noteVisit(o, c.key);
  return E.dataOf(o, c);
}

export function putData(o: JSObject, c: Cache, v: JS): boolean {
  "use offered";
  if (E.watching.takesNotes) E.noteVisit(o, c.key);
  return E.putData(o, c.key, o.shape === c.own ? c.slot : o.shape.find(c.key), v);
}

/** Like `countIn`. `c` is for nothing else. */
export function lengthIn(list: JSObject, c: Cache): Int<-1, 2147483647> {
  "use offered";
  c.own = realm.arrayShape;
  return lengthOf(list);
}

export function isPlainList(list: JSObject, c: Cache): boolean {
  "use offered";
  return lengthIn(list, c) >= 0;
}

export function itemAt(list: JSObject, i: int): JS | Empty {
  "use offered";
  "use open";
  if (!(list instanceof JSArray) || i < 0) return EMPTY;
  return i < list.elems.length ? list.elems[i] : E.isPacked(list) && i < list.doubles.length ? list.doubles[i] : EMPTY;
}

export function rareItem(list: JSObject, i: u32): JS | Empty {
  "use offered";
  return i < E.countOf(list) ? itemIn(list, i) : EMPTY;
}

export function replaceItem(list: JSObject, i: int, v: JS): boolean {
  "use offered";
  "use open";
  if (!(list instanceof JSArray) || i < 0) return false;
  if (i < list.elems.length && list.elems[i] !== EMPTY) return (list.elems[i] = v), true;
  if (E.isPacked(list) && typeof v === "number" && i < list.doubles.length) return (list.doubles[i] = v), true;
  astray();
  return replaceFarOff(list, i, v);
}

function replaceFarOff(list: JSArray, i: int, v: JS): boolean {
  "use cold";
  if (!list.isSimple() || i >= list.elems.length || list.elems[i] === EMPTY) return false;
  list.elems[i] = v;
  return true;
}

export function pushTo(list: JSObject, v: JS): boolean {
  "use offered";
  "use open";
  if (!(list instanceof JSArray) || !list.isSimple() || list.elems.length >= E.MOST_ELEMENTS) return false;
  list.elems.push(v);
  return true;
}

export function popFrom(list: JSObject): JS | Empty {
  "use offered";
  "use open";
  return list instanceof JSArray && list.isSimple() && list.elems.at(-1) !== EMPTY ? takeLast(list) : EMPTY;
}

export function shorten(list: JSObject, length: int): boolean {
  "use offered";
  if (!(list instanceof JSArray) || !list.isSimple() || length < 0 || length > list.elems.length) return false;
  list.elems.length = length;
  return true;
}

export function hasOwn(v: JS, c: Cache): boolean {
  "use offered";
  return v instanceof JSObject && v.shape.find(c.key) >= 0;
}

export function afterKey(o: JSObject, from: int, c: Cache, isOptional: boolean): int {
  "use offered";
  return E.afterKey(o, from, c.key, isOptional);
}

export function endsAt(o: JSObject, from: int): boolean {
  "use offered";
  return E.endsAt(o, from);
}

export function isTable(v: JS, hasValues: boolean): boolean {
  "use offered";
  return hasValues ? v instanceof E.JSMap && v.shape === realm.mapShape : v instanceof E.JSSet && v.shape === realm.setShape;
}

/** Keys and values by turns. */
export function entriesOf(table: JS): JSObject {
  "use offered";
  const all = E.newArray([]);
  E.spellOut(table);
  if (table instanceof E.Collection) for (const e of table.entries) if (e.key !== EMPTY) all.elems.push(e.key, e.value);
  for (let i = 0; E.isOrdinary(table) && i < table.shape.count; i++) {
    const key = table.shape.table.keys[i];
    if (key !== EMPTY && !(key instanceof JSSymbol)) all.elems.push(E.keyToValue(key as E.Key), table.slot(i));
  }
  return all;
}

export function newTable(hasValues: boolean): JSObject {
  "use offered";
  return hasValues ? new E.JSMap(realm.mapShape) : new E.JSSet(realm.setShape);
}

function keyNamed(v: JS): E.Key {
  return typeof v === "string" ? E.keyOfString(v) : E.keyOfInt(v as u32);
}

/** False if it is full. */
export function enter(table: JS, key: JS, value: JS): boolean {
  "use offered";
  try {
    if (table instanceof E.Collection) table.put(key, value);
    else if (table instanceof JSObject) E.putInRecord(table, keyNamed(key), value);
    return true;
  } catch {
    return false;
  }
}

export function clear(table: JS): void {
  "use offered";
  if (table instanceof E.Collection) table.clear();
}

export function cut(list: JS, length: u32): void {
  "use offered";
  if (list instanceof JSArray && length < list.elems.length) list.elems.length = length;
}

/** At most at the end. */
export function putItem(list: JS, i: u32, v: JS): void {
  "use offered";
  if (!(list instanceof JSArray) || list.sparse) return;
  if (i < list.elems.length) list.elems[i] = v;
  else list.elems.push(v);
}

export function putField(o: JS, c: Cache, v: JS): void {
  "use offered js";
  const old = E.dataOf(o as JSObject, c);
  if (old === EMPTY || !E.sameValue(old, v)) passOn(() => E.setProp(o, new Cache(c.key), v, true));
}

export function pin(o: JSObject): boolean {
  "use offered";
  return E.pin(o);
}

export function giveUp(o: JSObject): boolean {
  "use offered js";
  return E.giveUp(o);
}

export function note(o: JSObject, isFixed: boolean): void {
  "use offered";
  E.note(o, isFixed);
}

export function loans(): u32 {
  "use offered";
  return E.loans.length;
}

export function canBeLent(from: u32, isChanged: boolean, isWatched: boolean): boolean {
  "use offered";
  return E.canBeLent(from, isChanged, isWatched);
}

export function isAllAsLent(): boolean {
  "use offered";
  return E.isAllAsLent();
}

export function endLoans(from: u32): void {
  "use offered";
  E.endLoans(from);
}

// ── typed arrays ──

function isOfKind(v: JS, kind: u8): boolean {
  "use inline";
  return v instanceof TypedArray && v.kind === kind && !v.block.isShared && !v.block.isImmutable;
}

export function isTyped(v: JS, kind: u8): boolean {
  "use offered";
  "use open";
  return isOfKind(v, kind);
}

export function isOfType(v: JS, kind: u8): boolean {
  "use offered";
  return v instanceof TypedArray && v.kind === kind;
}

/** None if it is not `isTyped`. */
export function bytesOf(v: JS, kind: u8): View<Uint8Array> {
  "use offered";
  "use open";
  if (!isOfKind(v, kind)) return E.NO_BLOCK.bytes;
  const a = v as TypedArray;
  return a.whole !== E.NO_BLOCK ? a.block.bytes : partIn(a);
}

function partIn(a: TypedArray): View<Uint8Array> {
  "use noinline";
  return a.block.bytes.subarray(a.byteOffset, a.byteOffset + a.byteLength);
}

/** False if its bytes cannot be made to stay. */
export function borrow(v: JS): boolean {
  "use offered";
  if (!(v instanceof TypedArray)) return true;
  const block = v.block;
  if (block.isResizable || (block.lent === 0 && block.isPinned() && !block.isImmutable)) return false;
  block.lent++;
  return true;
}

export function giveBack(v: JS): void {
  "use offered";
  if (v instanceof TypedArray) v.block.lent--;
}

/** It gets the bytes. If they are `lent`, they have another owner, which never frees them. */
export function typedOf(bytes: Own<Uint8Array>, kind: Int<0, 11>, lent: boolean): JSObject {
  "use offered";
  check(bytes.length <= E.MAX_BYTE_LENGTH);
  const block = new E.Block(bytes, bytes.length, -1);
  if (lent) block.lent = 1;
  const made = E.newView(kind as E.Elem, realm.typedShapes[kind], block, realm, 0, block.byteLength);
  if (lent) E.share(made);
  return made;
}

/** For good. What has the bytes from now on, or undefined if they cannot be made to stay. */
export function keep(v: JS): JS {
  "use offered";
  return borrow(v) ? v : undefined;
}

/** Likewise. It has to be all of its buffer, and the only one of its kind that is. */
export function share(v: JS): JS {
  "use offered";
  return v instanceof TypedArray && v.byteLength === v.block.bytes.length && borrow(v) && E.share(v) ? v : undefined;
}

export function sharerOf(bytes: Uint8Array, kind: u8): JS {
  "use offered";
  return E.sharerOf(bytes, kind);
}

// ── functions and classes ──

const BY_KEY = "\x02", BOUND = "\x03", DEFAULT = "*default*";

/** What `name` says, for a name with the marks of the compiler */
function calledBy(name: string): string {
  if (name.startsWith(BOUND)) return "bound " + calledBy(name.slice(1));
  return name === DEFAULT ? "default" : name.startsWith(BY_KEY) ? name.slice(2) : name;
}

/** What the console says */
function shownAs(name: string): string {
  if (name.startsWith(BOUND + BOUND)) return calledBy(name.slice(1));
  if (name.startsWith(BOUND)) return shownAs(name.slice(1));
  return name === DEFAULT ? "starDefault" : name.startsWith(BY_KEY) ? "" : name;
}

function withName(f: E.NativeFunction, name: string): E.NativeFunction {
  if (calledBy(name) === name) return f;
  f.materialize();
  if (!name.endsWith(BY_KEY + "?")) return f.setSlot(f.shape.find("name"), calledBy(name)), f;
  f.remove(f.shape.find("name"));
  E.accessor(f, "name", () => E.decline("What this function is called is not known"), null);
  return f;
}

function nameOfMethod(key: E.Key): string {
  return (key instanceof JSSymbol ? BY_KEY + "=" : "") + E.functionName(key, "");
}

export function newFunction(name: string, arity: u8, body: Own<Native>): JSObject {
  "use offered";
  return E.enterDoor(E.newNative(name, arity, body));
}

/** `kind`: "f", or else "a" if it is async, "g" for a generator, "B" for both, and "m" and "A" for such methods */
function ofKind(kind: string, name: string, arity: u8, body: Own<Native>): JSObject {
  const f = withName(E.enterDoor(kind === "f" || kind === "g" || kind === "B" ? new E.OfOld(realm.functionShape, shownAs(name), arity, body) : E.newNative(shownAs(name), arity, body)), name);
  f.materialize();
  if (kind === "") return f;
  if (kind !== "f") f.setProto(realm.intrinsic((kind > "a" ? "" : "Async") + (kind === "a" ? "" : "Generator") + "Function.prototype"));
  if (kind === "a") return f;
  const proto = E.newProto(kind === "f" ? realm.objectProto : kind > "a" ? realm.generatorProto : realm.asyncGeneratorProto);
  if (kind === "f") proto.append("constructor", f, P.Hidden), (f.flags |= O.Constructor);
  f.append("prototype", proto, P.Writable);
  return f;
}

export function refuseNew(f: JSObject): void {
  "use offered js";
  E.decline("A function of a Dough module cannot be constructed", null, f instanceof E.OfOld ? f.name : "");
}

export function newFunctionOf(kind: string, name: string, arity: u8, body: Own<Native>): JSObject {
  "use offered js";
  return ofKind(kind, name, arity, body);
}

export function addMethodOf(kind: string, c: JSObject, isStatic: boolean, name: string, arity: u8, body: Own<Native>): void {
  "use offered js";
  const key = keyOf(name);
  put(holderIn(c, isStatic), key, ofKind(kind, nameOfMethod(key), arity, body), P.Hidden);
}

const symHeld = new JSSymbol("held");
symHeld.isPrivate = true;

/** What a guest has to remember of an object. No script sees it. */
export function hold(o: JSObject, what: JS): void {
  "use offered";
  const slot = o.shape.find(symHeld);
  if (slot < 0) o.append(symHeld, what, 0);
  else o.setSlot(slot, what);
}

export function heldBy(o: JSObject): JS {
  "use offered";
  const slot = o.shape.find(symHeld);
  return slot < 0 ? undefined : o.slot(slot);
}

export function faceOfField(o: JSObject, field: u32): JS {
  "use offered";
  return o instanceof Fitted && o.spill !== null ? o.spill.slots[field] : undefined;
}

export function setFaceOfField(o: JSObject, field: u32, face: JS): void {
  "use offered";
  E.besideDeclared(o as Fitted).slots[field] = face;
}

/** `base` is what it extends. If it `isDeclared`, it stays as it is. */
export function newClass(name: string, arity: u8, body: Own<Native>, base: JS, isDeclared: boolean): JSObject {
  "use offered js";
  const above = base === undefined ? realm.objectProto : passOn(() => E.expectConstructor(base).getProp("prototype"));
  const c = withName(E.newNative(shownAs(name), arity, body), name);
  const proto = E.newProto(E.expectObject(above, "The prototype of what is extended"));
  c.flags |= O.Constructor;
  c.materialize();
  c.append("prototype", proto, 0);
  proto.append("constructor", c, P.Hidden);
  if (base !== undefined) c.setProto(base as JSObject);
  if (isDeclared) c.flags |= O.Declared;
  if (isDeclared) proto.flags |= O.Declared;
  return c;
}

function holderIn(c: JSObject, isStatic: boolean): JSObject {
  return isStatic ? c : (c.slot(c.shape.find("prototype")) as JSObject);
}

function keyOf(name: string): E.Key {
  return name.startsWith("@@") ? (wellKnown(atom(name.slice(2))) as JSSymbol) : E.keyOfString(name);
}

function put(o: JSObject, key: E.Key, value: JS, flags: u8): void {
  const old = o.shape.find(key);
  if (old >= 0) o.remove(old);
  o.append(key, value, (o.flags & O.Declared) === 0 ? flags : (flags & ~P.Hidden) | P.Declared);
}

export function addMethod(c: JSObject, isStatic: boolean, name: string, arity: u8, body: Own<Native>): void {
  "use offered js";
  const key = keyOf(name);
  put(holderIn(c, isStatic), key, withName(E.enterDoor(E.newNative(shownAs(nameOfMethod(key)), arity, body)), nameOfMethod(key)), P.Hidden);
}

export function addAccessor(c: JSObject, isStatic: boolean, name: string, getter: JS, setter: JS): void {
  "use offered";
  put(holderIn(c, isStatic), keyOf(name), new E.Accessor(getter, setter), P.Accessor | P.Configurable);
}

export function addStaticField(c: JSObject, name: string, getter: JS, setter: JS): void {
  "use offered";
  const old = c.shape.find(keyOf(name));
  if (old >= 0) c.remove(old);
  c.append(keyOf(name), new E.Wide(getter, setter), P.Accessor | P.Enumerable | P.Declared);
}

/** `fields` has for each its name, and the function that gets it or undefined. */
export function declare(nth: Int<0, 4095>, c: JSObject, fields: JSObject, read: Own<FieldReader>, write: Own<FieldWriter>, isClosed: boolean): void {
  "use offered";
  const all = (fields as JSArray).elems;
  const keys: E.Key[] = [];
  const wide = fixed<E.Wide | null>(all.length >> 1, null);
  for (let i = 0; i < wide.length; i++) {
    keys.push(keyOf(all[i * 2] as string));
    if (all[i * 2 + 1] !== undefined) wide[i] = new E.Wide(all[i * 2 + 1] as JS, undefined);
  }
  E.declare(nth, holderIn(c, false), keys, new E.Declared(read, write, wide, isClosed));
}

// ── cells ──

/** `fields` has for each its name, and 1 if it is optional, 2 if it is read-only. */
export function newMould(of: Int<0, 4>, fields: JSObject, read: Own<CellReader>, handle: Own<CellHandler>, isClosed: boolean, sort: Int<0, 15>): JS {
  "use offered";
  const mould = new E.Mould(of as E.Kin, read, handle, isClosed, sort), all = (fields as JSArray).elems.slice();
  for (let i = 0; i < all.length; i += 3) mould.add(keyOf(all[i] as string), all[i + 1] as u8, all[i + 2] as u16);
  return mould;
}

export function noteSpot(mould: JS, at: u32, word: int): void {
  "use offered";
  if (word !== 0) (mould as E.Mould).parts[at].spot = spotOfGuest(word);
}

export function newFace(mould: JS, cell: JS): JSObject {
  "use offered";
  return E.newFace(mould as E.Mould, cell);
}

export function cellOf(v: JS, mayBeUnderWay: boolean): JS {
  "use offered";
  return E.cellOf(v, mayBeUnderWay);
}

export function beginAdoption(o: JSObject, mould: JS, isFirst: boolean): i32 {
  "use offered";
  return E.beginAdoption(o, mould as E.Mould, isFirst) | 0;
}

export function noteAdoption(o: JSObject, number: i32, cell: JS): void {
  "use offered";
  E.noteAdoption(o, number, cell);
}

export function endAdoption(): void {
  "use offered";
  E.endAdoption();
}

export function appears(o: JS, c: Cache): void {
  "use offered";
  E.appears(o as JSObject, c.key);
}

export function stiffens(o: JS): void {
  "use offered";
  E.stiffens(o as JSObject);
}

export function isBare(o: JSObject): boolean {
  "use offered";
  return o.shape.proto === null;
}

export function isFrozen(o: JSObject): boolean {
  "use offered";
  return (o.flags & O.Extensible) === 0;
}

/** False if there is no room for tidying up. */
export function takeOut(table: JS, key: JS): boolean {
  "use offered";
  try {
    if (table instanceof E.Collection) table.take(key);
    else if (table instanceof JSObject) E.disappears(table, keyNamed(key));
    return true;
  } catch {
    return false;
  }
}

// ── errors ──

export function typeError(message: string): JSObject {
  "use offered";
  E.giveUpAdoption();
  return realm.newError(realm.typeErrorProto, brief(() => E.learnt(message)));
}

export function rangeError(message: string): JSObject {
  "use offered";
  E.giveUpAdoption();
  return realm.newError(realm.rangeErrorProto, message);
}

/** It has passed over those who would have caught it. */
export function exhausted(message: string): JSObject {
  "use offered";
  E.lessons.take("", message);
  return rangeError(message);
}

export function trapError(message: string): JSObject {
  "use offered";
  E.giveUpAdoption();
  E.lessons.take(message, message);
  const e = realm.newError(realm.errorProto, message);
  e.append("name", "Trap", P.Hidden);
  e.append("code", "ERR_DOUGH_TRAP", P.All);
  return e;
}

/** Every guest would have to bring along what this takes. */
export function joined(first: string, second: string, third: string): string {
  "use offered";
  return texts3(first.slice(0, 1 << 20), second.slice(0, 1 << 20), third.slice(0, 1 << 20));
}

/** For a message. */
export function kindOf(v: JS): string {
  "use offered";
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (v instanceof TypedArray && v.block.isShared) return "shared memory";
  if (v instanceof TypedArray && v.block.isImmutable) return "memory that cannot be written";
  if (v instanceof JSObject && E.isGone(v)) return "what has been given away";
  return v === null ? "null" : v instanceof JSArray ? "an array" : E.typeOf(v);
}

// ── promises ──

class Resumption extends E.Reaction {
  constructor(
    private readonly resume: Resume,
    private readonly canBeRejected: boolean,
  ) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    const misfit = attempt<JS | Empty>(() => (takeBack(E.ALL_SORTS), EMPTY), thrown => thrown);
    if (misfit !== EMPTY && !this.canBeRejected) return E.host.report(misfit);
    attempt(
      () => this.resume(misfit !== EMPTY ? misfit : value, rejected || misfit !== EMPTY),
      thrown => E.host.report(thrown),
    );
  }
}

export function later(resume: Own<Resume>): void {
  "use offered";
  E.enqueue(E.inThisContext(new Resumption(resume, false)), undefined, false);
}

export function laterApart(resume: Own<Resume>): void {
  "use offered";
  E.enqueue(new Resumption(resume, false), undefined, false);
}

export function context(): JS {
  "use offered";
  return E.asyncContext.current;
}

export function enterContext(context: JS): void {
  "use offered";
  E.asyncContext.current = context;
}

export function newPromise(): JSObject {
  "use offered";
  return E.newPromise();
}

export function allRejected(reasons: JS): JS {
  "use offered";
  return errorOfAll(reasons);
}

export function isPlainPromise(v: JS): boolean {
  "use offered";
  return v instanceof JSPromise && v.isPristine();
}

/** `Promise.resolve` gives it back. */
export function isOfPromise(v: JS): boolean {
  "use offered js";
  if (!(v instanceof JSPromise) || v.isPristine()) return v instanceof JSPromise;
  return passOn(() => E.getV(v, "constructor") === realm.promiseConstructor && (E.getV(v, "then") === realm.promiseThen || E.decline("This promise has another 'then'")));
}

export function isPromise(v: JS): boolean {
  "use offered";
  return v instanceof JSPromise;
}

export function resolve(promise: JSObject, value: JS): void {
  "use offered js";
  passOn(() => (promise as JSPromise).resolve(value));
}

export function fulfill(promise: JSObject, value: JS): void {
  "use offered";
  (promise as JSPromise).fulfill(value);
}

export function reject(promise: JSObject, reason: JS): void {
  "use offered";
  (promise as JSPromise).reject(reason);
}

/** As `await` does. */
export function awaitFor(value: JS, resume: Own<Resume>): void {
  "use offered js";
  const then = new Resumption(resume, true);
  passOn(() => E.awaitFor(value, then));
}

export function asyncIteratorOf(v: JS): JS {
  "use offered js";
  return passOn(() => {
    const method = E.getV(v, E.symAsyncIterator);
    return method != null ? E.call0(method, v) : E.asyncFromSync(E.getIterator(v)).iterator;
  });
}

export function newGenerator(step: Own<Native>): JSObject {
  "use offered";
  if (!realm.intrinsics.has("of guests")) realm.intrinsics.set("of guests", E.newProto(realm.generatorProto));
  return new E.GeneratorOfGuest(E.rootShape(realm.intrinsic("of guests")), E.newNative("", 2, step));
}

export function newIterator(next: Own<Native>, close: Own<Native>): JSObject {
  "use offered";
  const o = E.newProto(realm.iteratorProto);
  o.append("next", E.newNative("next", 1, next), P.Hidden);
  o.append("return", E.newNative("return", 1, close), P.Hidden);
  return o;
}

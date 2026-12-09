"use dough";
import { bitsOf, int, isInside, makeRoom, orderOfTexts, wrapU64 } from "dough";
import { dropPlaits } from "./index.ts";
import { DescriptorSlots, noteProperty, observing, Shape } from "./index.ts";
import { hasUsualOrder, hasWoven, initNamed, inUsualOrder } from "./index.ts";
import { isNativeArray, itemOfNative, LENGTH } from "./index.ts";
import { asCache, DoubleArray, elementAsProperty, getInCrowd, GlobalObject, hasNoIndices, isFrozenArray, holderOf, isAllDoubles, NO_SHAPE, Seeming } from "./index.ts";
import { appended, check, EMPTY, fixed, guessCode, heldAsInt32, isClear, isCool, isGeneral, isGrowing, isInt32, isProfiled, isSpecialized, stackGuard, sum2, sum3, sum5, textPlus, texts3Again, unexpected } from "dough";
import { About, Accessor, Args, call0, call1, call2, conventions, constructWith, Desc, Has, isCallable, isConstructor, JSArray, JSObject, O, P, Prop } from "./index.ts";
import { attempt, BoundFunction, JSBigInt, JSFunction, JSSymbol, keyOfInt, keyOfString, keyText, Namespace, newObject } from "./index.ts";
import { ArgumentsObject, breakPromise, isGone, isOrdinary, PlainObject, PrimitiveObject, promises, realm, StringObject, summaryOf, symAsyncIterator, symHasInstance, symIterator, symMatch } from "./index.ts";
import { Cache, checkRoom, Closure, Discerning, epochs, isPlainChain, iterate, NativeIterator, orUndefined, slowGetProp, STACK_LIMIT } from "./index.ts";
import { asyncFromSync, bigFromString, getNamed, bigOp, compareBigToNumber, compareBigs, driven, hasNamed, symSpecies, symToPrimitive, symToStringTag } from "./index.ts";
import { addBigs, appendElements, MAX_LIST_LENGTH, textOfArray, TypedArray } from "./index.ts";
import { describe, isHostRunning, NOT_A_RESULT, callee, notAnObject, noteUnusual, notAnIterator, notAssigned, notAStep, notIterable, rightSideIsNot, throwAbout } from "./index.ts";
import { copiedElements, elementsOf, namesBeside, putInSeries, seriesOf, simpleList } from "./index.ts";
import type { JS, Key } from "./index.ts";

export const MAX_STRING_LENGTH = 2147483647;

export function throwType(message: string): never {
  "use cold";
  throw realm.newError(realm.typeErrorProto, message);
}

export function throwRange(message: string): never {
  "use cold";
  throw realm.newError(realm.rangeErrorProto, message);
}

export function throwReference(message: string): never {
  "use cold";
  throw realm.newError(realm.referenceErrorProto, message);
}

export function throwSyntax(message: string): never {
  "use cold";
  throw realm.newError(realm.syntaxErrorProto, message);
}

const DOCUMENT_ALL = 1 << 30;
/** The first is made before anything is woven. */
export const documentAll = { exists: false };

export function makeDocumentAll(o: JSObject): void {
  check(documentAll.exists || !hasWoven());
  dropPlaits("there is document.all");
  documentAll.exists = true;
  breakPromise(DOCUMENT_ALL);
  o.flags |= O.HTMLDDA;
}

export function isDocumentAll(o: JSObject): boolean {
  "use inline";
  if (isProfiled() && !isClear(promises.broken, DOCUMENT_ALL)) unexpected();
  return !isProfiled() && (o.flags & O.HTMLDDA) !== 0;
}

export function typeOf(v: JS): Atom {
  "use open";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return "string";
  if (v instanceof JSObject) return isDocumentAll(v) ? "undefined" : (v.flags & O.Callable) !== 0 ? "function" : "object";
  if (typeof v === "boolean") return "boolean";
  if (v === undefined) return "undefined";
  return v === null ? "object" : v instanceof JSSymbol ? "symbol" : "bigint";
}

// ── conversions ──

function slowToBoolean(v: JS): boolean {
  if (v instanceof JSObject) return !isDocumentAll(v);
  if (typeof v === "number") return v !== 0 && v === v;
  if (typeof v === "string") return v.length > 0;
  return v instanceof JSBigInt ? !v.isZero() : v != null && v !== false;
}

export function isTrueAfterAll(v: JS): boolean {
  "use noinline";
  return slowToBoolean(v);
}

export function toBoolean(v: JS): boolean {
  "use inline";
  if (isSpecialized() && (isCool() || (isGeneral() ? isDecided(typeof v === "boolean") : hasBeenBoolean(v))) && typeof v === "boolean") return v;
  if (isCool()) return v != null && slowToBoolean(v);
  if ((!isSpecialized() || isGeneral()) && v === true) return true;
  if ((!isSpecialized() || isGeneral()) && v === false) return false;
  if (!isSpecialized()) return slowToBoolean(v);
  if (isGeneral() && v == null) return false;
  if (hasBeenObject(v) && v instanceof JSObject) return !isDocumentAll(v);
  if (heldAsInt32(v)) return v !== 0;
  if (hasBeenText(v) && typeof v === "string") return v.length > 0;
  if (isGeneral()) return slowToBoolean(v);
  return typeof v === "number" ? v !== 0 && v === v : v != null && (v instanceof JSSymbol || slowToBoolean(v));
}

function passesForNull(v: JS): boolean {
  "use cold";
  return v instanceof JSObject && isDocumentAll(v);
}

/** A copy knows whether these are settled before it runs. */
export function isDecided(test: boolean): boolean {
  "use noinline";
  return test;
}

/** A copy says no if it has seen others only. */
function hasBeenBoolean(v: JS): boolean {
  "use noinline";
  return v === true || v === false;
}

function hasBeenObject(v: JS): boolean {
  "use noinline";
  return v instanceof JSObject;
}

function hasBeenText(v: JS): boolean {
  "use noinline";
  return typeof v === "string";
}

export function isLiteral(v: JS): boolean {
  "use noinline";
  return v === null;
}

export function isKnownNumber(v: JS): boolean {
  "use noinline";
  return typeof v === "number";
}

export function isKnownBoolean(v: JS): boolean {
  "use noinline";
  return typeof v === "boolean";
}

export function isKnownInt32(v: JS): boolean {
  "use noinline";
  return isInt32(v);
}

export function isKnownWhole(v: number): boolean {
  "use noinline";
  return Number.isInteger(v);
}

/** All results so far have been whole, and some have needed more than 32 bits. */
export function yieldsLarge(v: number): boolean {
  "use noinline";
  return v > 2147483647;
}

/** 0 unless it is written in the text, whole and positive */
export function divisorIn(v: number): Int<0, 4503599627370495> {
  "use noinline";
  return isInt32(v) && v > 0 ? v : 0;
}

export function wholeRemainder(v: number, by: number): number {
  "use noinline";
  return v % by;
}

export function isNullish(v: JS): boolean {
  "use inline";
  if (isGeneral()) return v == null || (!isClear(promises.broken, DOCUMENT_ALL) && passesForNull(v));
  if (isSpecialized()) return v instanceof JSObject ? isDocumentAll(v) : v == null;
  return v == null || (v instanceof JSObject && isDocumentAll(v));
}

const converters = [new Cache("toString"), new Cache("valueOf"), new Cache(symToPrimitive)];

export const converting = { aFunction: false };

export function ordinaryToPrimitive(o: JSObject, hint: "string" | "number"): JS {
  for (let i = 0; i < 2; i++) {
    const method = slowGetProp(o, converters[hint === "string" ? i : 1 - i]);
    if (!isCallable(method)) continue;
    converting.aFunction = isCallable(o);
    const result = call0(method, o);
    if (!(result instanceof JSObject)) return result;
  }
  throwType("No default value");
}

/** Objects of that shape have nothing to convert them but an inherited `toString`, or what all objects have. */
class Spelled implements Value {
  constructor(
    readonly shape: Shape,
    readonly by: Closure | null,
    readonly isPlain: boolean,
    readonly epoch: u32,
  ) {}
}

const spelled = fixed<Spelled>(64, new Spelled(NO_SHAPE, null, false, 0));

export function forgetSpelled(): void {
  spelled.fill(new Spelled(NO_SHAPE, null, false, 0));
}

function findSpelling(v: JSObject): Spelled {
  "use noinline";
  const holder = (v.flags & O.Exotic) !== 0 || v.shape.isDict || !isPlainChain(v) ? null : holderOf(v, "toString");
  const by = holder === null || holder === v ? undefined : holder.slot(holder.shape.find("toString"));
  const isAlone = by !== undefined && holderOf(v, symToPrimitive) === null && holderOf(v, "valueOf") === realm.objectProto && realm.objectValue.areIntact();
  const isAll = isAlone && by instanceof Closure;
  const isPlain = isAlone && holder === realm.objectProto && isOrdinary(v) && realm.objectText.areIntact() && !hasNamed(v, symToStringTag);
  if (isAll) holder!.watch(holder!.shape.find("toString"));
  return (spelled[v.shape.hash & 63] = new Spelled(v.shape, isAll ? (by as Closure) : null, isPlain, epochs.protos));
}

export function toPrimitive(v: JS, hint: "default" | "string" | "number"): JS {
  if (!(v instanceof JSObject)) return v;
  if (v instanceof JSArray && v.ownShape === realm.arrayShape && realm.arrayText.areIntact()) return textOfArray(v);
  const shape = v.shape;
  const known = spelled[shape.hash & 63];
  const { by, isPlain } = known.shape === shape && known.epoch === epochs.protos ? known : findSpelling(v);
  if (isPlain) return "[object Object]";
  if (by !== null) {
    const text = call0(by, v);
    if (!(text instanceof JSObject)) return text;
    const other = hint === "string" ? v.getProp("valueOf") : undefined;
    const value = isCallable(other) ? call0(other, v) : v;
    if (value instanceof JSObject) throwType("No default value");
    return value;
  }
  const exotic = slowGetProp(v, converters[2]);
  if (exotic != null && !isCallable(exotic)) throwType("Symbol.toPrimitive is not a function, undefined, or null");
  if (exotic == null) return ordinaryToPrimitive(v, hint === "string" ? "string" : "number");
  const result = call1(exotic, v, hint);
  if (result instanceof JSObject) throwType("Symbol.toPrimitive returned an object");
  return result;
}

export function numberOfText(text: string): number {
  "use noinline";
  return Number(text);
}

function slowToNumber(v: JS): number {
  "use noinline";
  if (typeof v === "string") return numberOfText(v);
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === undefined) return NaN;
  if (v === null) return 0;
  if (v instanceof JSObject) return toNumber(toPrimitive(v, "number"));
  throwType(v instanceof JSSymbol ? "Cannot convert a symbol to a number" : "Conversion from 'BigInt' to 'number' is not allowed.");
}

export function toNumber(v: JS): number {
  "use open";
  if (typeof v === "number") return v;
  return isProfiled() && typeof v === "string" ? Number(v) : slowToNumber(v);
}

/** A number or a `JSBigInt`. */
export function toNumeric(v: JS): JS {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v);
  if (v instanceof JSBigInt) return v;
  const p = toPrimitive(v, "number");
  return p instanceof JSBigInt ? p : toNumber(p);
}

export function toInt32(v: JS): i32 {
  "use open";
  return heldAsInt32(v) ? v : toNumber(v) | 0;
}

export function toUint32(v: JS): u32 {
  return toInt32(v) >>> 0;
}

/** `ToIntegerOrInfinity` */
export function toInteger(v: JS): number {
  "use open";
  if (heldAsInt32(v)) return v;
  const n = toNumber(v);
  return n === n ? Math.trunc(n) + 0 : 0;
}

export function toLength(v: JS): int {
  "use open";
  if (isInt32(v)) return Math.max(v, 0);
  noteUnusual();
  return Math.min(Math.max(toInteger(v), 0), 9007199254740991) as int;
}

export function toIndex(v: JS, name: string = "length"): int {
  "use inline";
  if (isInt32(v) && v >= 0) return v;
  noteUnusual();
  return slowToIndex(v, name);
}

function slowToIndex(v: JS, name: string): int {
  "use noinline";
  const n = toInteger(v);
  if (n < 0 || n > 9007199254740991) throwRange(name + (n < 0 ? " cannot be negative" : " larger than (2 ** 53) - 1"));
  return n as int;
}

/** An index that counts from the end if it is negative, clamped to `0..length`. */
export function relativeIndex(v: JS, length: int, otherwise: int): int {
  "use open";
  if (isInt32(v)) return v < 0 ? Math.max(length + v, 0) : Math.min(v, length);
  if (v === undefined) return otherwise;
  noteUnusual();
  const n = toInteger(v);
  return (n < 0 ? Math.max(length + n, 0) : Math.min(n, length)) as int;
}

const lastInts = new Int32Array(256);
const lastBits = new BigUint64Array(256);
/** Of both, one after the other */
const lastTexts = fixed<string>(512, "0");

let misses: u32 = 0;

/** Few are, where none is asked for again. */
function isWorthKeeping(): boolean {
  "use inline";
  misses = (misses + 1) >>> 0;
  return misses < 512 || (misses & 15) === 0;
}

function textOfWhole(v: i32): string {
  "use inline";
  if (isInside(v, 1024)) return String(v);
  const at = v & 255;
  if (lastInts[at] === v) return (misses = 0), lastTexts[at];
  if (!isWorthKeeping()) return String(v);
  lastInts[at] = v;
  return (lastTexts[at] = String(v));
}

export function lastTextOf(v: i32): string | null {
  "use inline";
  return lastInts[v & 255] === v && v !== 0 ? ((misses = 0), lastTexts[v & 255]) : null;
}

function textOfOther(v: number): string {
  "use inline";
  const bits = bitsOf(v), at = int(wrapU64(bits * 0x9e3779b97f4a7c15n) >> 56n);
  if (lastBits[at] === bits) return (misses = 0), lastTexts[256 + at];
  if (!isWorthKeeping()) return String(v);
  lastBits[at] = bits;
  return (lastTexts[256 + at] = String(v));
}

function slowToString(v: JS): string {
  "use noinline";
  if (heldAsInt32(v)) return textOfWhole(v);
  if (typeof v === "number") return textOfOther(v);
  if (typeof v === "boolean") return String(v);
  if (v == null) return v === null ? "null" : "undefined";
  if (v instanceof JSObject) return toStr(toPrimitive(v, "string"));
  if (v instanceof JSBigInt) return v.toString(10);
  throwType("Cannot convert a symbol to a string");
}

export function toStr(v: JS): string {
  "use inline";
  if (typeof v === "string") return v;
  if (isProfiled() && heldAsInt32(v)) return String(v);
  return isProfiled() && typeof v === "number" ? String(v) : slowToString(v);
}

const numbersNamed = new Float64Array(256), namesOfNumbers = fixed<Key>(256, 0);
asCache(() => {
  for (let i = 0; i < 256; i++) namesOfNumbers[i] = numbersNamed[i] = 0;
});

function nameOfNumber(x: number): Key {
  "use noinline";
  const bits = bitsOf(x), at = Math.imul(int((bits ^ (bits >> 32n)) & 0xffffffffn) | 0, -1640531535) >>> 24;
  if (numbersNamed[at] !== x) [numbersNamed[at], namesOfNumbers[at]] = [x, keyOfString(String(x))];
  return namesOfNumbers[at];
}

export function toKey(v: JS): Key {
  "use open";
  if (typeof v === "string") return keyOfString(v);
  if (isInt32(v) && v >= 0) return keyOfInt(v);
  if (typeof v === "number") return nameOfNumber(v);
  if (v instanceof JSSymbol) return v;
  const p = toPrimitive(v, "string");
  return p instanceof JSSymbol ? p : keyOfString(toStr(p));
}

export function protoOfPrimitive(v: JS): JSObject | null {
  if (typeof v === "string") return realm.stringProto;
  if (typeof v === "number") return realm.numberProto;
  if (typeof v === "boolean") return realm.booleanProto;
  return v instanceof JSSymbol ? realm.symbolProto : v instanceof JSBigInt ? realm.bigintProto : null;
}

export function toObject(v: JS): JSObject {
  "use inline";
  return v instanceof JSObject ? v : wrapped(v);
}

function wrapped(v: JS): JSObject {
  "use noinline";
  if (typeof v === "string") return new StringObject(realm.stringShape, v);
  const proto = protoOfPrimitive(v);
  if (proto === null) notAnObject(v);
  return new PrimitiveObject(realm.shapeOf(proto), v);
}

/** The receiver of the method of that name */
export function thisObject(self: JS, what: string): JSObject {
  "use inline";
  return self instanceof JSObject ? self : wrapped(requireCoercible(self, what));
}

export function requireCoercible(v: JS, what: string): JS {
  if (v == null) throwType(what + " requires that |this| not be null or undefined");
  return v;
}

export function expectObject(v: JS, what: string): JSObject {
  if (!(v instanceof JSObject)) throwType(what + " must be an object");
  return v;
}

/** Of a method of an iterator. */
export function expectResult(v: JS): JSObject {
  if (!(v instanceof JSObject)) throwAbout(About.NoResult, NOT_A_RESULT);
  return v;
}

export function objectOr(message: string, v: JS): JSObject {
  if (!(v instanceof JSObject)) throwType(message);
  return v;
}

export function callableOr(message: string, v: JS): JSObject {
  if (!isCallable(v)) throwType(message);
  return v;
}

/** `method` is the full name of what takes it. */
export function expectCallback(method: string, v: JS): JSObject {
  if (!isCallable(v)) throwType(method + " callback must be a function");
  return v;
}

export function needsNew(name: string): never {
  throwType("calling " + name + " constructor without new is invalid");
}

export function expectCallable(v: JS): JSObject {
  if (!isCallable(v)) throwType(describe(v) + " is not a function");
  return v;
}

/** A copy may know no more than a bound. */
function longest(s: string): int {
  "use noinline";
  return s.length;
}

/** A copy need not make the string for this. */
export function lengthOfText(s: string): Int<0, 2147483647> {
  "use noinline";
  return s.length;
}

export function concat(a: string, b: string): string {
  "use open";
  if ((isSpecialized() ? longest(a) + longest(b) : a.length + b.length) > MAX_STRING_LENGTH) {
    noteUnusual();
    refuseIfTooLong(a, b);
  }
  return isSpecialized() && isGrowing(a) ? appended(a, b) : textPlus(a, b);
}

function refuseIfTooLong(a: string, b: string): void {
  "use noinline";
  if (a.length + b.length > MAX_STRING_LENGTH) throwRange("Out of memory");
}

export function concatFew(a: string, b: string, c: string, d: string, e: string): string {
  "use open";
  const most = isSpecialized() ? longest(a) + longest(b) + longest(c) + longest(d) + longest(e) : a.length + b.length + c.length + d.length + e.length;
  if (most > MAX_STRING_LENGTH) {
    noteUnusual();
    return concat(concat(concat(concat(a, b), c), d), e);
  }
  if (!isSpecialized() && most > 64 && most <= 128) return d.length + e.length > 0 ? `${a}${b}${c}${d}${e}` : `${a}${b}${c}`;
  if (isSpecialized() || d.length + e.length > 0) return sum5(a, b, c, d, e);
  return c.length === 0 ? sum2(a, b) : most > 64 ? sum3(a, b, c) : texts3Again(a, b, c);
}

export function concatMany(a: string, b: string, c: string, d: string, e: string, f: string, g: string, h: string): string {
  const length = a.length + b.length + c.length + d.length + e.length + f.length + g.length + h.length;
  return length <= 128 ? `${a}${b}${c}${d}${e}${f}${g}${h}` : concatFew(concatFew(a, b, c, d, e), f, g, h, "");
}

export function toText(v: JS): string {
  "use inline";
  return isProfiled() && !(v instanceof JSObject) ? toStr(v) : textOfValue(v);
}

function textOfValue(v: JS): string {
  "use noinline";
  return toStr(toPrimitive(v, "default"));
}

/** `SymbolDescriptiveString` */
export function symbolText(s: JSSymbol): string {
  return concat(concat("Symbol(", s.description ?? ""), ")");
}

// ── properties of any value ──

export function getV(v: JS, key: Key): JS {
  if (v instanceof JSObject) return v.get(key, v);
  if (typeof v === "string") {
    if (typeof key === "number" && key < v.length) return v[key];
    if (key === "length") return v.length;
  }
  const proto = protoOfPrimitive(v);
  if (proto === null) notAnObject(v);
  return proto.get(key, v);
}

export function setV(v: JS, key: Key, value: JS, strict: boolean): void {
  let done: boolean;
  if (v instanceof JSObject) done = v.set(key, value, v);
  else if (v == null) notAnObject(v);
  else done = toObject(v).set(key, value, v);
  if (!done && strict) notAssigned(v, key);
}

export function getMethod(v: JS, key: Key): JSObject | undefined {
  const f = getV(v, key);
  return f == null ? undefined : isCallable(f) ? f : notAStep(f, false);
}

/** Of an element. `given`: to the method of the array. */
export function localText(v: JS, given: Args): string {
  const f = callableOr("toLocaleString is not callable", getV(v, "toLocaleString"));
  return toStr(conventions.goesByBun ? call2(f, v, given.at(0), given.at(1)) : call0(f, v));
}

/** `getMethod` in other words */
export function methodOr(complaint: string, v: JS, key: Key): JSObject | undefined {
  const f = getV(v, key);
  return f == null ? undefined : callableOr(complaint, f);
}

export function invoke0(v: JS, key: Key): JS {
  return call0(getV(v, key), v);
}

export function lengthOf(o: JSObject): int {
  "use open";
  return o instanceof JSArray ? o.length : isSpecialized() ? toLength(getInCrowd(o, "length")) : lengthOfOther(o);
}

function lengthOfOther(o: JSObject): int {
  "use noinline";
  if (o instanceof ArgumentsObject && o.usualLength() >= 0) return o.usualLength();
  if (o instanceof StringObject) return o.value.length;
  return o instanceof TypedArray && o.isPlain() ? o.length : toLength(getInCrowd(o, "length"));
}

export function getIndex(o: JSObject, i: int): JS {
  if (o instanceof JSArray && i < o.elems.length) {
    const v = o.elems[i];
    if (v !== EMPTY) return v;
  }
  const all = seriesOf(o), there = all === null ? EMPTY : all.element(i);
  if (there !== EMPTY) return there;
  if (o instanceof ArgumentsObject && o.hasInPlace(i)) return o.inPlace(i);
  if (isFrozenArray(o) && i < o.sparseLength) return o.thawed().elems[i] as JS;
  if (o instanceof DoubleArray && i < o.doubles.length) return o.doubles[i];
  if (hasNoIndices(o) && i < 4294967295) return undefined;
  const key = keyOfInt(i), own = isNativeArray(o) && i >= 0 && i < LENGTH ? itemOfNative(o, i) : elementAsProperty(o, key);
  return own !== EMPTY ? own : o.get(key, o);
}

export function setIndex(o: JSObject, i: int, value: JS): void {
  if (o instanceof JSArray && i < o.elems.length && o.elems[i] !== EMPTY) o.elems[i] = value;
  else if (!epochs.aboveSeries && i >= 0 && i <= 2147483647 && putInSeries(o, i, value)) return;
  else if (!(o instanceof ArgumentsObject && o.putInPlace(i, value))) o.setProp(keyOfInt(i), value);
}

/** `CreateListFromArrayLike` */
export function listFrom(v: JS): JS[] {
  const o = v instanceof JSObject ? v : throwAbout(About.Evaluating, "second argument to Function.prototype.apply must be an Array-like object");
  const n = lengthOf(o);
  if (n > STACK_LIMIT) throwRange("Maximum call stack size exceeded.");
  const list: JS[] = [], all = o instanceof JSArray ? null : simpleList(o, n);
  if (all !== null) return all.elems.map<JS>(orUndefined);
  if (o instanceof TypedArray) appendElements(list, o, n);
  else if (isAllDoubles(o)) list.push(...o.doubles);
  else for (let i = 0; i < n; i++) list.push(getIndex(o, i));
  return list;
}

export function isArray(v: JS): boolean {
  "use open";
  return v instanceof JSArray || (v instanceof JSObject && (v.flags & O.Exotic) !== 0 && standsForArray(v, "Array.isArray"));
}

export function standsForArray(o: JSObject, asker: string): boolean {
  "use noinline";
  for (let at: JSObject | null = o; at !== null; at = at.proxyTarget()) {
    if (at instanceof JSArray) return true;
    if (at.isRevoked()) throwType(asker + " cannot be called on a Proxy that has been revoked");
  }
  return false;
}

export function isRegExp(v: JS): boolean {
  if (!(v instanceof JSObject)) return false;
  const matcher = v.getProp(symMatch);
  return matcher !== undefined ? toBoolean(matcher) : v.className() === "RegExp";
}

export function speciesConstructor(
  o: JSObject,
  otherwise: JSObject,
  noObject = "|this|.constructor is not an Object or undefined",
  noConstructor = "|this|.constructor[Symbol.species] is not a constructor",
): JSObject {
  const c = o.getProp("constructor");
  if (c === undefined) return otherwise;
  const species = objectOr(noObject, c).getProp(symSpecies);
  if (species == null) return otherwise;
  if (!isConstructor(species)) throwType(noConstructor);
  return species;
}

export function construct(f: JSObject, values: JS[]): JSObject {
  return constructWith(f, values, f);
}

export function toDescriptor(v: JS): Desc {
  if (!(v instanceof JSObject)) throwType("Property description must be an object.");
  const o = v;
  const slots = summaryOf(o)?.asDescriptor() ?? null;
  if (slots !== null) return plainDescriptor(o, slots);
  let has: u8 = 0;
  let flags: u8 = 0;
  const isOfHost = o.shape.proto === realm.objectProto && (o.flags & O.Exotic) === 0 && isHostRunning();
  const says = (key: Atom): boolean => (isOfHost ? o.hasOwn(key) : o.has(key));
  const flag = (key: Atom, bit: u8): void => {
    if (!says(key)) return;
    has |= bit;
    if (toBoolean(o.getProp(key))) flags |= bit;
  };
  const field = (key: Atom, bit: u8): JS => {
    if (!says(key)) return undefined;
    has |= bit;
    const value = o.getProp(key);
    if (bit !== Has.Value && value !== undefined && !isCallable(value)) throwType((bit === Has.Get ? "Getter" : "Setter") + " must be a function.");
    return value;
  };
  flag("enumerable", P.Enumerable);
  flag("configurable", P.Configurable);
  const value = field("value", Has.Value);
  flag("writable", P.Writable);
  const getter = field("get", Has.Get);
  const setter = field("set", Has.Set);
  return consistent(new Desc(has, flags, value, getter, setter));
}

function consistent(d: Desc): Desc {
  if (d.isAccessor() && d.isData()) {
    throwType("Invalid property.  '" + ((d.has & Has.Value) !== 0 ? "value" : "writable") + "' present on property with getter or setter.");
  }
  return d;
}

function accessorIn(o: JSObject, slot: i32, what: string): JS {
  const f = slot < 0 ? undefined : o.slot(slot);
  if (f !== undefined && !isCallable(f)) throwType(what + " must be a function.");
  return f;
}

function plainDescriptor(o: JSObject, d: DescriptorSlots): Desc {
  const flag = (slot: i32, bit: u8): u8 => (slot >= 0 && toBoolean(o.slot(slot)) ? bit : 0);
  const flags = flag(d.enumerable, P.Enumerable) | flag(d.configurable, P.Configurable) | flag(d.writable, P.Writable);
  const getter = accessorIn(o, d.getter, "Getter");
  return consistent(new Desc(d.has, flags & 255, d.value < 0 ? undefined : o.slot(d.value), getter, accessorIn(o, d.setter, "Setter")));
}

export function descOf(p: Prop): Desc {
  const v = p.value as JS;
  if (!(v instanceof Accessor)) return new Desc(Has.Data, p.flags, v, undefined, undefined);
  return new Desc(Has.Get | Has.Set | Has.Enumerable | Has.Configurable, p.flags & P.All, undefined, v.getter, v.setter);
}

function complete(shape: Shape, first: JS, second: JS, flags: u8): JSObject {
  const o = new PlainObject(shape, 4);
  o.slots[0] = first;
  o.slots[1] = second;
  o.slots[2] = (flags & P.Enumerable) !== 0;
  o.slots[3] = (flags & P.Configurable) !== 0;
  for (let i = 0; observing.isClose && i < 4; i++) noteProperty(o, i);
  return o;
}

export function fromDescriptor(d: Desc): JSObject {
  if (d.has === Has.Data) return complete(realm.dataDescriptor, d.value, (d.flags & P.Writable) !== 0, d.flags);
  if (d.has === (Has.Get | Has.Set | Has.Enumerable | Has.Configurable)) return complete(realm.accessorDescriptor, d.getter, d.setter, d.flags);
  const o = newObject();
  if ((d.has & Has.Value) !== 0) o.append("value", d.value, P.All);
  if ((d.has & Has.Writable) !== 0) o.append("writable", (d.flags & P.Writable) !== 0, P.All);
  if ((d.has & Has.Get) !== 0) o.append("get", d.getter, P.All);
  if ((d.has & Has.Set) !== 0) o.append("set", d.setter, P.All);
  if ((d.has & Has.Enumerable) !== 0) o.append("enumerable", (d.flags & P.Enumerable) !== 0, P.All);
  if ((d.has & Has.Configurable) !== 0) o.append("configurable", (d.flags & P.Configurable) !== 0, P.All);
  return o;
}

export function isEnumerable(o: JSObject, key: Key): boolean {
  if ((o.flags & O.Declared) !== 0) return o.hasOwn(key) && (o.shape.flagsAt(o.shape.find(key)) & P.Enumerable) !== 0;
  const p = o instanceof GlobalObject || o instanceof Seeming ? o.peekOwn(key) : o.getOwn(key);
  return p.value !== EMPTY && (p.flags & P.Enumerable) !== 0;
}

export function enumerableKeys(o: JSObject): Key[] {
  const summary = summaryOf(o);
  if (summary !== null) return summary.copies.slice(0, summary.names.length);
  const all = seriesOf(o), beside = all === null ? null : namesBeside(o);
  if (all !== null) return all.indices(beside?.copies.slice(0, beside.names.length) ?? inUsualOrder(o, o.shape.names()));
  if ((isOrdinary(o) || (o.isListedByShape() && !o.shape.hasIndices)) && !isGone(o)) return inUsualOrder(o, o.shape.names());
  return o instanceof Namespace ? o.names() : o.ownKeys().filter(k => !(k instanceof JSSymbol) && isEnumerable(o, k));
}

export function hasOnlyNamedData(o: JSObject): boolean {
  const shape = o.shape;
  if (!isOrdinary(o) || shape.hasIndices || (o.flags & O.Guarded) !== 0 || isGone(o) || hasUsualOrder(o)) return false;
  for (let i = 0; i < shape.count; i++) {
    const key = shape.table.keys[i];
    if ((shape.flagsAt(i) & P.Accessor) !== 0 || (key instanceof JSSymbol && !key.isPrivate)) return false;
  }
  return true;
}

/** In the order in which they have been added, where only a print can tell */
export function keysToCopy(o: JSObject): Key[] {
  const shape = o.shape, keys: Key[] = [];
  const isUnusual = (o.flags & (O.Exotic | O.Virtual | O.Lazy | O.Guarded | O.Callable)) !== 0 || shape.hasIndices || shape.isDict;
  if (isUnusual || isGone(o) || hasUsualOrder(o) || o.className() === "RegExp" || o.className() === "Error") return o.ownKeys();
  for (let i = 0; i < shape.count; i++) {
    const key = shape.table.keys[i] as Key;
    if ((shape.flagsAt(i) & P.Accessor) !== 0 || key === "__proto__") return o.ownKeys();
    if (!(key instanceof JSSymbol && key.isPrivate)) keys.push(key);
  }
  return keys;
}

export function copyDataProperties(target: JSObject, source: JS, excluded: Key[]): void {
  if (source == null) return;
  const from = toObject(source);
  if (isOrdinary(target) && hasOnlyNamedData(from)) {
    const shape = from.shape;
    for (let i = 0; i < shape.count; i++) {
      const key = shape.table.keys[i];
      if (typeof key === "string" && (shape.flagsAt(i) & P.Enumerable) !== 0 && !excluded.includes(key)) initNamed(target, key, from.slot(i));
    }
    return;
  }
  const all = excluded.length > 0 ? null : elementsOf(from);
  const areDone = all !== null && all.elems.length > 0 && copiedElements(all, target);
  const keys = areDone ? from.keysInShape() : keysToCopy(from);
  for (const key of keys) {
    if (excluded.includes(key)) continue;
    const p = from.getOwn(key);
    if (p.value !== EMPTY && (p.flags & P.Enumerable) !== 0) target.create(key, from.getProp(key));
  }
}

// ── comparison ──

export function strictEquals(a: JS, b: JS): boolean {
  return a === b || (a instanceof JSBigInt && b instanceof JSBigInt && compareBigs(a, b) === 0);
}

export function areSame(a: JS, b: JS): boolean {
  "use noinline";
  "use repeatable";
  if (typeof a === "string") return typeof b === "string" && a === b;
  if (a instanceof JSBigInt) return b instanceof JSBigInt && compareBigs(a, b) === 0;
  return a === b;
}

export function sameValueZero(a: JS, b: JS): boolean {
  return strictEquals(a, b) || (a !== a && b !== b);
}

export function sameValue(a: JS, b: JS): boolean {
  return typeof a === "number" && typeof b === "number" ? Object.is(a, b) : strictEquals(a, b);
}

export function looseEquals(a: JS, b: JS): boolean {
  if (typeof a === "string" && typeof b === "string") return a === b;
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (a instanceof JSBigInt && b instanceof JSBigInt) return compareBigs(a, b) === 0;
  if (a == null || b == null) return isNullish(a) && isNullish(b);
  if (a instanceof JSObject) return b instanceof JSObject ? a === b : looseEquals(toPrimitive(a, "default"), b);
  if (b instanceof JSObject) return looseEquals(a, toPrimitive(b, "default"));
  if (a instanceof JSSymbol || b instanceof JSSymbol) return a === b;
  if (a instanceof JSBigInt || b instanceof JSBigInt) return order(a, b) === 0;
  return toNumber(a) === toNumber(b);
}

/** For primitives that are not both strings: negative, zero, positive, or NaN. */
function order(a: JS, b: JS): number {
  if (a instanceof JSBigInt) {
    const other = typeof b === "string" ? bigFromString(b) : toNumeric(b);
    if (other === null) return NaN;
    return other instanceof JSBigInt ? compareBigs(a, other) : compareBigToNumber(a, other as number);
  }
  if (b instanceof JSBigInt) return -order(b, a);
  const x = toNumber(a);
  const y = toNumber(b);
  return x < y ? -1 : x > y ? 1 : x === y ? 0 : NaN;
}

export function compare(a: JS, b: JS): number {
  "use noinline";
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : a === b ? 0 : NaN;
  if (typeof a === "string" && typeof b === "string") return Math.sign(orderOfTexts(a, b));
  if (a instanceof JSBigInt && b instanceof JSBigInt) return compareBigs(a, b);
  const x = toPrimitive(a, "number");
  const y = toPrimitive(b, "number");
  if (typeof x === "string" && typeof y === "string") return x < y ? -1 : x === y ? 0 : 1;
  return order(x, y);
}

export function ordinaryHasInstance(c: JS, v: JS): boolean {
  if (!isCallable(c)) return false;
  stackGuard();
  if (c instanceof BoundFunction) return instanceOf(v, c.target);
  if (!(v instanceof JSObject)) return false;
  return inherits(v, c.getProp("prototype"));
}

function inherits(v: JSObject, proto: JS): boolean {
  if (!(proto instanceof JSObject)) throwType("instanceof called on an object with an invalid prototype property.");
  for (let o = v.getProto(); o !== null; o = o.getProto()) if (o === proto) return true;
  return false;
}

function rememberOrdinary(c: JSFunction): void {
  const shape = c.shape;
  const slot = shape.find("prototype");
  if (slot < 0 || slot > 65535 || (shape.flagsAt(slot) & P.Accessor) !== 0 || shape.isDict || !isPlainChain(c)) return;
  for (let o: JSObject | null = c; o !== c.ownRealm().functionProto; o = o.shape.proto) if (o === null || o.shape.find(symHasInstance) >= 0) return;
  shape.instanceEpoch = epochs.protos;
  shape.prototypeSlot = slot;
}

const handlers = new Cache(symHasInstance);
asCache(() => {
  for (const c of [...converters, handlers]) c.empty();
});

export function instanceOf(v: JS, c: JS): boolean {
  if (c instanceof JSFunction && c.shape.instanceEpoch === epochs.protos && !(c instanceof BoundFunction)) return v instanceof JSObject && inherits(v, c.slots[c.shape.prototypeSlot]);
  if (!(c instanceof JSObject)) throwType("Right hand side of instanceof is not an object");
  const handler = slowGetProp(c, handlers);
  if (c instanceof Discerning && (handler == null || handler === c.ownRealm().hasInstance)) return c.hasInstance(v);
  if (c instanceof JSFunction && handler === c.ownRealm().hasInstance) return rememberOrdinary(c), ordinaryHasInstance(c, v);
  if (handler == null) return (c.flags & O.Callable) !== 0 ? ordinaryHasInstance(c, v) : rightSideIsNot("a function", c);
  return toBoolean(call1(isCallable(handler) ? handler : rightSideIsNot("a function, undefined, or null", c, "[Symbol.hasInstance]"), c, v));
}

// ── arithmetic ──

export const enum Arith {
  Add,
  Sub,
  Mul,
  Div,
  Mod,
  Pow,
  Shl,
  Shr,
  UShr,
  And,
  Or,
  Xor,
}

const OPERATIONS =
  "addition|subtraction|multiplication|division|remainder|exponentiation|left shift operation|signed right shift operation||" +
  "bitwise 'and' operation|bitwise 'or' operation|bitwise 'xor' operation";

function refuseMix(op: Arith): never {
  "use cold";
  throwType(op === Arith.UShr ? "BigInt does not support >>> operator" : "Invalid mix of BigInt and other type in " + OPERATIONS.split("|")[op] + ".");
}

export function besideNumber(op: Arith, v: JS): number {
  "use noinline";
  const x = toNumeric(v);
  return typeof x === "number" ? x : refuseMix(op);
}

export function bitsBesideNumber(op: Arith, v: JS): i32 {
  "use noinline";
  return (typeof v === "number" ? v : besideNumber(op, v)) | 0;
}

export function arithmetic(op: Arith, a: JS, b: JS): JS {
  "use noinline";
  if (typeof a === "number" && typeof b === "number") return ofNumbers(op, a, b);
  if (a instanceof JSBigInt && b instanceof JSBigInt) return bigOp(op, a, b);
  const x = toNumeric(a);
  const y = toNumeric(b);
  if (typeof x === "number" && typeof y === "number") return ofNumbers(op, x, y);
  return x instanceof JSBigInt && y instanceof JSBigInt ? bigOp(op, x, y) : refuseMix(op);
}

function ofNumbers(op: Arith, x: number, y: number): number {
  switch (op) {
    case Arith.Add:
      return x + y;
    case Arith.Sub:
      return x - y;
    case Arith.Mul:
      return x * y;
    case Arith.Div:
      return x / y;
    case Arith.Mod:
      return x % y;
    case Arith.Pow:
      return x ** y;
    case Arith.Shl:
      return x << y;
    case Arith.Shr:
      return x >> y;
    case Arith.UShr:
      return x >>> y;
    case Arith.And:
      return x & y;
    case Arith.Or:
      return x | y;
    case Arith.Xor:
      return x ^ y;
  }
}

export function slowAdd(a: JS, b: JS): JS {
  "use noinline";
  "use open";
  if (!isSpecialized() && typeof a === "number" && typeof b === "number") return a + b;
  if (typeof a === "string") {
    if (typeof b === "string") return concat(a, b);
    if (heldAsInt32(b)) return concat(a, toStr(b));
    if (isProfiled() && typeof b === "number") return concat(a, String(b));
  } else if (typeof b === "string") {
    if (heldAsInt32(a)) return concat(toStr(a), b);
    if (isProfiled() && typeof a === "number") return concat(String(a), b);
  }
  return a instanceof JSBigInt && b instanceof JSBigInt ? addBigs(a, b) : addOthers(a, b);
}

function addOthers(a: JS, b: JS): JS {
  "use noinline";
  const x = toPrimitive(a, "default");
  const y = toPrimitive(b, "default");
  if (typeof x !== "string" && typeof y !== "string") return arithmetic(Arith.Add, x, y);
  const left = toStr(x);
  return concat(left, toStr(y));
}

// ── iteration ──

/** Empty if it is done. */
export function valueOfResult(result: JSObject): JS | Empty {
  if (result.shape === realm.iterResultShape) return toBoolean(result.slot(1)) ? EMPTY : result.slot(0);
  return toBoolean(getInCrowd(result, "done")) ? EMPTY : getInCrowd(result, "value");
}

export class Pair implements Value {
  constructor(
    /** Empty if there is none. */
    readonly first: JS | Empty,
    readonly second: JS,
  ) {}
}

function unpackSlowly(v: JS, count: u16): Pair {
  "use noinline";
  const it = iterate(v);
  const first = it.step();
  const second = count > 1 && !it.done ? it.step() : EMPTY;
  if (!it.done) it.close();
  return new Pair(orUndefined(first), orUndefined(second));
}

/** What a pattern of one or two names takes from `v`. */
export function unpack(v: JS, count: u16): Pair {
  "use open";
  if (v instanceof JSArray && v.elems.length >= 2 && iteratesPlainly(v)) return new Pair(orUndefined(v.elems[0]), orUndefined(v.elems[1]));
  noteUnusual();
  return unpackSlowly(v, count);
}

/** An iterator record. */
export class Iter {
  done = false;
  constructor(
    readonly iterator: JSObject,
    readonly next: JS,
  ) {
    "use open";
  }

  /** `IteratorStepValue`: Empty at the end. */
  step(): JS | Empty {
    this.done = true;
    const value = valueOfResult(expectResult(call0(this.next, this.iterator)));
    this.done = value === EMPTY;
    return value;
  }

  stepPair(count: u16): Pair {
    const v = this.step();
    return v === EMPTY ? new Pair(EMPTY, undefined) : unpack(v, count);
  }

  /** Appends what is left to an array that scripts cannot reach. */
  drain(into: JSArray): void {
    for (let v = this.step(); v !== EMPTY; v = this.step()) into.push(v);
  }

  /** `IteratorStep`: false at the end. */
  skip(): boolean {
    this.done = true;
    const result = expectResult(call0(this.next, this.iterator));
    this.done = toBoolean(result.getProp("done"));
    return !this.done;
  }

  close(): void {
    const method = getNamed(this.iterator, "return");
    if (method != null) expectResult(call0(isCallable(method) ? method : notAStep(method, false), this.iterator));
  }

  /** With the objects that the protocol asks for. */
  exposed(): Iter {
    "use open";
    return this;
  }

  /** Because of an exception, which wins over what goes wrong here. */
  closeQuietly(): void {
    attempt(
      () => this.close(),
      () => {},
    );
  }
}

export class ScriptIter extends Iter {
  drain(into: JSArray): void {
    makeRoom(into.elems, 8);
    super.drain(into);
  }
}

/** Its `next` cannot be called. */
class StuckIter extends Iter {
  constructor(
    iterator: JSObject,
    next: JS,
    private readonly isTerse: boolean,
  ) {
    super(iterator, next);
  }

  step(): JS | Empty {
    this.done = true;
    notAStep(this.next, this.isTerse);
  }

  skip(): boolean {
    return this.step() !== EMPTY;
  }
}

export function iterDirect(o: JSObject, isTerse = false): Iter {
  const next = getNamed(o, "next");
  if (o instanceof NativeIterator && next === realm.nextMethods[o.steps]) return o.record();
  return next instanceof Closure ? new ScriptIter(o, next) : iterWith(o, next, isTerse);
}

export function iterFrom(v: JS, method: JS): Iter {
  return iterDirect(expectResult(call0(method, v)));
}

/** `isTerse`: Bun has no script for what asks. */
export function getIterator(v: JS, isTerse = true): Iter {
  const method = v instanceof JSObject ? getNamed(v, symIterator) : v == null ? undefined : getV(v, symIterator);
  if (!isCallable(method)) notIterable(v, method, isTerse);
  return iterGiven(call0(method, v), isTerse);
}

/** The same, for copies */
export function iterateAsWritten(v: JSObject): Iter {
  "use inline";
  const method = getNamed(v, symIterator);
  if (!(method instanceof Closure)) return noteUnusual(), iterBy(v, method);
  guessCode(method, method.code);
  const made = call0(method, v);
  if (made instanceof NativeIterator && made.iteratesPlainly()) return made.record();
  if (!isOrdinary(made)) return iterGiven(made, true);
  const next = getNamed(made, "next");
  return next instanceof Closure ? new ScriptIter(made, next) : iterWith(made, next, true);
}

function iterBy(v: JS, method: JS): Iter {
  "use noinline";
  if (!isCallable(method)) notIterable(v, method, true);
  return iterGiven(call0(method, v), true);
}

function iterWith(o: JSObject, next: JS, isTerse: boolean): Iter {
  return isCallable(next) ? new Iter(o, next) : new StuckIter(o, next, isTerse);
}

export function iterGiven(iterator: JS, isTerse: boolean): Iter {
  return iterator instanceof JSObject ? iterDirect(iterator, isTerse) : notAnIterator(iterator, isTerse);
}

export function getAsyncIterator(v: JS): Iter {
  const method = getV(v, symAsyncIterator);
  if (method != null) return driven(v, iterFrom(v, callee(method)));
  const other = getV(v, symIterator);
  if (!isCallable(other)) throwType("iterable should have an iterator symbol");
  return asyncFromSync(iterDirect(objectOr("iterator method should return an object", call0(other, v))), true);
}

/** Closes the iterator if `visit` throws. */
export function forEachOf(it: Iter, visit: (value: JS) => void): void {
  attempt(
    () => {
      for (let v = it.step(); v !== EMPTY; v = it.step()) visit(v);
    },
    thrown => {
      if (!it.done) it.closeQuietly();
      throw thrown;
    },
  );
}

/** It only adds names to what all arrays have. */
export function isOfArrays(shape: Shape): boolean {
  "use inline";
  return shape === realm.arrayShape || (shape.isKin && shape.proto === realm.arrayProto);
}

/** Iterating over `v` gives its elements and runs no code. */
export function iteratesPlainly(v: JSArray): boolean {
  "use open";
  return (isOfArrays(v.shape) || isHeir(v.shape, realm.arrayShape, 1)) && v.isSimple() && realm.arrayIterationIsPristine();
}

/** Objects of a subclass get their iterator from where those of the shape `usual` do. Each of these has a number. */
export function isHeir(shape: Shape, usual: Shape, which: Int<1, 3>): boolean {
  "use inline";
  noteUnusual();
  return shape.typedEpoch === (epochs.protos + which * 0x40000000) >>> 0 || findsIterator(shape, usual, which);
}

function findsIterator(shape: Shape, usual: Shape, which: Int<1, 3>): boolean {
  "use noinline";
  "use repeatable";
  if (shape.isDict || shape.find(symIterator) >= 0 || holderOf(shape.proto, symIterator) !== usual.proto) return false;
  shape.typedEpoch = (epochs.protos + which * 0x40000000) >>> 0;
  return true;
}

export function appendAll(into: JS[], v: JS): void {
  if (v instanceof JSArray && iteratesPlainly(v)) {
    for (const e of v.elems) into.push(e === EMPTY ? undefined : e);
    return;
  }
  if (v instanceof TypedArray && v.length < MAX_LIST_LENGTH && v.iteratesPlainly()) return appendElements(into, v, v.validLength());
  const it = iterate(v);
  for (let e = it.step(); e !== EMPTY; e = it.step()) checkRoom(into.push(e));
}

export function iterableToList(v: JS): JS[] {
  const list: JS[] = [];
  appendAll(list, v);
  return list;
}

"use dough";
// `Bun.deepEquals`, `toEqual`, `toStrictEqual`, `assert.deepStrictEqual`.
import { EMPTY, stackGuard } from "dough";
import { isSame as sameBytes } from "../simd/scan.ts";
import { DataViewObject } from "../../engine/builtins/data-view.ts";
import { DateObject } from "../../engine/builtins/date.ts";
import { objectToString } from "../../engine/builtins/object.ts";
import { ProxyObject } from "../../engine/builtins/proxy.ts";
import { JSWeakMap, JSWeakSet } from "../../engine/builtins/weak.ts";
import { areAlike, TemporalObject } from "../../engine/builtins/temporal/objects.ts";
import * as E from "../../engine/index.ts";
import { ErrorObject, JSArray, JSObject, Loose, JSSymbol, O, P, realm } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { isBufferConstructor } from "../../engine/host/builtins.ts";
import { bytesOf } from "../../engine/host/system.ts";
import { DOMExceptionObject } from "../../engine/web/dom-exception.ts";

export const enum Mode {
  Loose = 0,
  Strict = 1,
  Matchers = 2,
  /** As `node:assert` compares. */
  Node = 4,
  AnyPrototype = 8,
}

/** `expect.any(Number)` and the like. */
export abstract class AsymmetricMatcher extends Loose {
  abstract matches(other: JS): boolean;
}

/** A method of the objects that keep their state out of sight. It tells whether another one has the same.
 * It gets undefined for an object of another class, and may have no opinion. */
export const symComparesAs = new JSSymbol("comparesAs");
symComparesAs.isPrivate = true;

/** Undefined if they have no opinion. */
export const testers = { ask: null as ((a: JS, b: JS) => JS) | null, areOfVitest: (): boolean => false };

const enum Verdict {
  Differ,
  Equal,
  Open,
}

function verdict(isEqual: boolean): Verdict {
  return isEqual ? Verdict.Equal : Verdict.Differ;
}

/** Runs no code. */
export function dataOf(from: JSObject, key: Key): JS {
  for (let o: JSObject | null = from; o !== null && !(o instanceof ProxyObject); o = o.shape.proto) {
    const p = o.getOwn(key);
    if (p.value !== EMPTY) return (p.flags & P.Accessor) === 0 ? p.value : undefined;
  }
  return undefined;
}

function matchMethod(v: JS | Empty): JS {
  if (!(v instanceof JSObject) || v.shape.isSpecial) return undefined;
  for (let o: JSObject | null = v; o !== null && o !== realm.objectProto && !o.shape.isSpecial; o = o.shape.proto) {
    const slot = o.shape.find("asymmetricMatch");
    if (slot >= 0) return E.isCallable(o.slot(slot)) ? o.slot(slot) : undefined;
  }
  return undefined;
}

/** What a matcher on either side says. */
export function askMatchers(a: JS | Empty, b: JS | Empty): JS {
  if (b instanceof AsymmetricMatcher) return b.matches(E.orUndefined(a));
  if (a instanceof AsymmetricMatcher) return a.matches(E.orUndefined(b));
  if (a instanceof JSObject && b instanceof JSObject && a.shape === b.shape) return undefined;
  const ofA = matchMethod(a);
  const ofB = matchMethod(b);
  if ((ofA === undefined) === (ofB === undefined)) return undefined;
  return E.toBoolean(ofA !== undefined ? E.call1(ofA, a as JS, E.orUndefined(b)) : E.call1(ofB, b as JS, E.orUndefined(a)));
}

function isDomNode(o: JSObject): boolean {
  let target = o;
  while (target instanceof ProxyObject && target.handler !== null) target = target.target;
  let holder: JSObject | null = target;
  while (holder !== null && !(holder instanceof ProxyObject) && !holder.hasOwn("isEqualNode")) holder = holder.shape.proto;
  if (holder === null || holder instanceof ProxyObject || (o === target && (!E.isOrdinary(o) || o.shape.proto === realm.objectProto))) return false;
  return typeof o.getProp("nodeType") === "number" && typeof o.getProp("nodeName") === "string" && E.isCallable(o.getProp("isEqualNode"));
}

/** Undefined if their properties decide. */
export function askDomNodes(a: JSObject, b: JSObject, needsBoth: boolean, isStrict: boolean): JS {
  if (a.shape.proto === realm.objectProto && b.shape.proto === realm.objectProto) return undefined;
  const isNode = isDomNode(a);
  const isOtherNode = isDomNode(b);
  if (needsBoth ? !(isNode && isOtherNode) : !(isNode || isOtherNode)) return undefined;
  if (objectToString(a) !== objectToString(b)) return false;
  if (!isNode || !isOtherNode) return undefined;
  if (isStrict && a.getProp("constructor") !== b.getProp("constructor")) return false;
  return E.toBoolean(E.call1(a.getProp("isEqualNode"), a, b));
}

export function showsNothing(o: JSObject): boolean {
  if ((o !== realm.objectProto && o !== realm.arrayProto) || o.shape.hasIndices || (o instanceof JSArray && o.length > 0)) return false;
  for (let i = 0; i < o.shape.count; i++) if ((o.shape.flagsAt(i) & P.Enumerable) !== 0) return false;
  return true;
}

export function ownEnumerable(o: JSObject): Key[] {
  const summary = E.isOrdinary(o) ? E.summaryOf(o) : null;
  if (summary?.isPlain === true) return summary.names.map<Key>(name => name as Atom);
  if (showsNothing(o)) return [];
  return o.ownKeys().filter(key => E.isEnumerable(o, key));
}

function ownListed(o: JSObject, withFields: boolean): Key[] {
  const keys = ownEnumerable(o);
  for (let i = 0; withFields && i < o.shape.count; i++) {
    const key = o.shape.table.keys[i];
    if (key instanceof JSSymbol && key.isPrivateField) keys.push(key);
  }
  return keys;
}

/** What `for...in` visits, and symbols. */
export function enumerated(o: JSObject, withFields = false): Key[] {
  const keys = ownListed(o, withFields);
  let seen: Set<Key> | null = null;
  for (let p = o.getProto(), depth = 0; p !== null; p = p.getProto()) {
    if (++depth > 40000) E.throwRange("Maximum call stack size exceeded.");
    for (const key of ownListed(p, withFields)) {
      seen ??= new Set<Key>(keys);
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

export function namedKeys(o: JSObject): Key[] {
  return o.namedKeys().filter(key => E.indexOfKey(key) < 0 && E.isEnumerable(o, key));
}

function enumerableSymbols(o: JSObject): Key[] {
  const symbols: Key[] = [];
  for (let i = 0; i < o.shape.count; i++) {
    const key = o.shape.table.keys[i];
    if (key instanceof JSSymbol && !key.isPrivate && (o.shape.flagsAt(i) & P.Enumerable) !== 0) symbols.push(key);
  }
  return symbols;
}

function hasNamedProperties(o: JSObject): boolean {
  return o.shape.count > o.shape.deleted;
}

function elementWithoutAccessors(a: JSArray, i: int): JS | Empty {
  if (!a.sparse) return i < a.elems.length ? a.elems[i] : EMPTY;
  const p = a.getOwn(E.keyOfInt(i));
  return (p.flags & P.Accessor) === 0 ? p.value : EMPTY;
}

/** The slots hold the values of all its properties. */
function isOrdinary(o: JSObject): boolean {
  const summary = E.summaryOf(o);
  if (summary !== null && summary.isPlain) return o.shape.find("__proto__") < 0;
  if ((o.flags & (O.Exotic | O.Virtual | O.Lazy)) !== 0 || o.shape.hasIndices) return false;
  for (let i = 0; i < o.shape.count; i++) if ((o.shape.flagsAt(i) & P.Accessor) !== 0 && !isPrivate(o.shape.table.keys[i])) return false;
  return o.shape.find("__proto__") < 0;
}

function isPrivate(key: Key | Empty): boolean {
  return key instanceof JSSymbol && key.isPrivate;
}

/** A DOMException is compared like any object. */
export function isError(o: JSObject): boolean {
  return o instanceof ErrorObject && !(o instanceof DOMExceptionObject);
}

function isListed(shape: E.Shape, slot: int): boolean {
  const key = shape.table.keys[slot];
  return key !== EMPTY && (shape.flagsAt(slot) & P.Enumerable) !== 0 && !isPrivate(key);
}

const WELL_KNOWN =
  " Object Array Function RegExp Promise String Symbol BigInt Boolean Number Date Error Map Set WeakMap WeakSet ArrayBuffer Int8Array Int16Array " +
  "Int32Array Uint8Array Uint8ClampedArray Uint16Array Uint32Array Float16Array Float32Array Float64Array BigInt64Array BigUint64Array DataView ";

function haveSameOrigin(a: JSObject, b: JSObject): boolean {
  const c = a.getProp("constructor");
  const isInherited = (): boolean => c !== undefined && !a.hasOwn("constructor");
  const isWellKnown = (): boolean => (c instanceof E.NativeFunction ? WELL_KNOWN.includes(" " + c.name + " ") : isBufferConstructor(c));
  if (a instanceof ProxyObject ? isWellKnown() || isInherited() : isInherited() || isWellKnown()) return E.strictEquals(c, b.getProp("constructor"));
  return a.getProto() === b.getProto();
}

/** The prototype of the built-in class that it derives from. */
function kindOfError(e: ErrorObject): string {
  for (let p = e.shape.proto; p !== null && !(p instanceof ProxyObject); p = p.shape.proto) {
    const c = p.getOwn("constructor").value;
    if (c instanceof E.NativeFunction) return c.name;
  }
  return "Error";
}

function textOfError(e: ErrorObject, key: Atom): string {
  const v = e.internal(key) ?? dataOf(e, key);
  return v === undefined || v instanceof JSObject || v instanceof JSSymbol ? "" : E.toStr(v);
}

export function isOpaque(o: JSObject): boolean {
  return o instanceof JSWeakMap || o instanceof JSWeakSet || o instanceof E.JSPromise;
}

/** They have the same shape. */
function arePlain(a: JSObject, b: JSObject): boolean {
  return E.isOrdinary(a) && E.isOrdinary(b) && a.flags === b.flags && E.summaryOf(a)?.isPlain === true && a.shape.find("__proto__") < 0;
}

class Comparison {
  /** The pairs that are being compared. */
  private readonly open: JSObject[] = [];
  /** The pairs that are still to be compared. */
  private readonly pairs: JS[] = [];
  private readonly isStrict: boolean;
  private readonly hasMatchers: boolean;
  private readonly isNode: boolean;

  constructor(private readonly mode: u8) {
    this.isStrict = (mode & Mode.Strict) !== 0;
    this.hasMatchers = (mode & Mode.Matchers) !== 0;
    this.isNode = (mode & Mode.Node) !== 0;
  }

  equal(a: JS | Empty, b: JS | Empty, opens: boolean): boolean {
    stackGuard();
    if (this.hasMatchers) {
      const said = askMatchers(a, b) ?? testers.ask?.(E.orUndefined(a), E.orUndefined(b));
      if (said !== undefined) return said === true;
    }
    if (a === EMPTY || b === EMPTY) return a === b;
    if (E.sameValue(a, b)) return true;
    if (!(a instanceof JSObject) || !(b instanceof JSObject)) return false;
    const depth = this.open.length;
    for (let i = 0; i < depth; i += 2) {
      if (this.open[i] === a) return this.open[i + 1] === b;
      if (this.open[i + 1] === b) return false;
    }
    if (opens) this.open.push(a, b);
    const result = this.objects(a, b);
    this.open.length = depth;
    return result;
  }

  private objects(a: JSObject, b: JSObject): boolean {
    if (E.isGone(a) || E.isGone(b)) E.hasBeenGivenUp();
    if (a.shape === b.shape && a.shape.proto === realm.objectProto && !this.hasMatchers && arePlain(a, b)) return this.slots(a, b);
    if (this.isNode) {
      if ((this.mode & Mode.AnyPrototype) === 0 && !haveSameOrigin(a, b)) return false;
      if (objectToString(a) !== objectToString(b)) return false;
    }
    let special = this.special(a, b);
    if (special === Verdict.Open) special = this.special(b, a);
    if (special !== Verdict.Open) return special === Verdict.Equal;
    if (a instanceof JSArray && b instanceof JSArray) return this.arrays(a, b);
    if (E.isArray(a) !== E.isArray(b)) return false;
    if (this.hasMatchers) {
      const said = askDomNodes(a, b, false, this.isStrict);
      if (said !== undefined) return said === true;
    }
    if ((this.mode & ~Mode.Matchers) === Mode.Strict && E.classNameOf(a) !== E.classNameOf(b)) return false;
    if (isOrdinary(a) && ((a.shape === b.shape && a.flags === b.flags) || isOrdinary(b))) return this.slots(a, b);
    const byOwn = this.isNode || a instanceof DOMExceptionObject || b instanceof DOMExceptionObject;
    return byOwn ? this.listed(a, ownEnumerable(a), b, ownEnumerable(b)) : this.listed(a, enumerated(a), b, enumerated(b));
  }

  private arrays(a: JSArray, b: JSArray): boolean {
    const length = a.length;
    const otherLength = b.length;
    if (length !== otherLength && (this.isStrict || (this.hasMatchers && testers.areOfVitest()))) return false;
    for (let i = 0; i < length; i++) {
      let left = elementWithoutAccessors(a, i);
      let right = elementWithoutAccessors(b, i);
      if (left === EMPTY || right === EMPTY) {
        if (this.isStrict && left !== right) return false;
        if (this.isStrict || left === undefined || right === undefined) continue;
        if (this.hasMatchers && right instanceof AsymmetricMatcher) left = E.getIndex(a, i);
        else if (this.hasMatchers && left instanceof AsymmetricMatcher) right = E.getIndex(b, i);
      }
      if (!this.equal(left, right, true)) return false;
    }
    for (let i = length; i < otherLength; i++) if (E.orUndefined(elementWithoutAccessors(b, i)) !== undefined) return false;
    if (this.isNode) return this.named(a, b);
    return (a.shape.count === 0 && b.shape.count === 0) || this.listed(a, enumerableSymbols(a), b, enumerableSymbols(b));
  }

  /** The values are collected first, because comparing them can run code. */
  private slots(a: JSObject, b: JSObject): boolean {
    const from = this.pairs.length;
    let isEqual = this.collect(a, b);
    const to = this.pairs.length;
    for (let i = from; isEqual && i < to; i += 2) isEqual = this.equal(this.pairs[i], this.pairs[i + 1], true);
    this.pairs.length = from;
    return isEqual;
  }

  private collect(a: JSObject, b: JSObject): boolean {
    const shape = a.shape;
    const other = b.shape;
    const sameIsEqual = !this.hasMatchers || testers.ask === null;
    const areAllListed = other === shape && shape.summary?.isPlain === true;
    let paired = 0;
    for (let i = 0; i < shape.count; i++) {
      if (!areAllListed && !isListed(shape, i)) continue;
      const left = a.slot(i);
      const at = other === shape ? i : other.find(shape.table.keys[i] as Key);
      if (!areAllListed && (at < 0 || !isListed(other, at))) {
        if (this.isStrict || left !== undefined) return false;
        continue;
      }
      const right = b.slot(at);
      if (this.isStrict || right !== undefined) paired++;
      if (!sameIsEqual || !E.sameValue(left, right)) this.pairs.push(left, right);
    }
    for (let i = 0; other !== shape && i < other.count; i++) {
      if (isListed(other, i) && (this.isStrict || b.slot(i) !== undefined) && --paired < 0) return false;
    }
    return true;
  }

  private named(a: JSObject, b: JSObject): boolean {
    const keys = namedKeys(a);
    if (keys.length !== namedKeys(b).length) return false;
    for (const key of keys) {
      if (!E.isEnumerable(b, key)) return false;
      const right = E.seen(b, key);
      if (!E.isEnumerable(a, key) || !this.equal(E.seen(a, key), right, true)) return false;
    }
    return true;
  }

  private listed(a: JSObject, keys: Key[], b: JSObject, others: Key[]): boolean {
    if (this.isStrict && keys.length !== others.length) return false;
    let inOrder = 0;
    while (inOrder < keys.length && inOrder < others.length && keys[inOrder] === others[inOrder]) inOrder++;
    const rest = new Set<Key>(others.slice(inOrder));
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (i >= inOrder && !rest.delete(key)) {
        if (!this.unpaired(a, b, key, true)) return false;
      } else if (key !== "stack" || !(a instanceof ErrorObject)) {
        if (!this.equal(E.seen(a, key), E.seen(b, key), true)) return false;
      }
    }
    for (const key of rest) if (!this.unpaired(a, b, key, false)) return false;
    return true;
  }

  private unpaired(a: JSObject, b: JSObject, key: Key, isInFirst: boolean): boolean {
    if (this.isStrict) return false;
    if (key === "stack" && isError(a)) return true;
    const value = (isInFirst ? a : b).getProp(key);
    if (value === undefined) return true;
    if (!isError(a) || key === "__proto__") {
      const isMatcher = value instanceof AsymmetricMatcher || matchMethod(value) !== undefined;
      return this.hasMatchers && isInFirst && isMatcher && !b.hasOwn(key) && b.has(key) && this.equal(value, b.getProp(key), true);
    }
    const holder = isInFirst ? b : a;
    if (!holder.has(key)) return false;
    return isInFirst ? this.equal(value, holder.getProp(key), true) : this.equal(holder.getProp(key), value, true);
  }

  private special(a: JSObject, b: JSObject): Verdict {
    if (E.isOrdinary(a) || a instanceof JSArray) return this.isNode && isOpaque(b) ? Verdict.Differ : this.hidden(a, b);
    if (a instanceof E.Collection) return this.collections(a, b);
    if (a instanceof E.TypedArray) return this.typedArrays(a, b);
    if (a instanceof ErrorObject && isError(a)) return verdict(b instanceof ErrorObject && isError(b) && this.errors(a, b));
    if (a instanceof E.JSFunction || a === realm.global) return Verdict.Differ;
    if (a instanceof E.BufferObject) return this.buffers(a, b);
    if (a instanceof E.StringObject) return this.strings(a, b);
    if (a instanceof DateObject) {
      if (!(b instanceof DateObject)) return Verdict.Differ;
      return this.isNode ? this.unless(!Object.is(a.time, b.time)) : verdict(a.time === b.time);
    }
    if (a instanceof E.RegExpObject) {
      if (!(b instanceof E.RegExpObject) || a.pattern.source !== b.pattern.source || a.pattern.flagText !== b.pattern.flagText)
        return Verdict.Differ;
      return this.unless(this.isNode && !E.sameValue(a.getProp("lastIndex"), b.getProp("lastIndex")));
    }
    if (a instanceof E.PrimitiveObject)
      return b instanceof E.PrimitiveObject && E.sameValue(a.value, b.value) ? Verdict.Open : Verdict.Differ;
    if (a instanceof DataViewObject && this.isNode) {
      if (!(b instanceof DataViewObject)) return Verdict.Differ;
      if (a.block.isDetached || b.block.isDetached) {
        E.throwType("Cannot perform get DataView.prototype.byteLength on a detached or out-of-bounds ArrayBuffer");
      }
      return verdict(sameBytes(bytesOf(a, ""), bytesOf(b, "")) && this.named(a, b));
    }
    if (a instanceof TemporalObject || b instanceof TemporalObject) return verdict(areAlike(a, b));
    return this.isNode && (isOpaque(a) || isOpaque(b)) ? Verdict.Differ : this.hidden(a, b);
  }

  /** Node goes on to the properties. */
  private unless(differ: boolean): Verdict {
    return differ ? Verdict.Differ : this.isNode ? Verdict.Open : Verdict.Equal;
  }

  private hidden(a: JSObject, b: JSObject): Verdict {
    const proto = a.shape.proto;
    if (proto === realm.objectProto || proto === realm.arrayProto) return Verdict.Open;
    const method = dataOf(a, symComparesAs);
    if (method === undefined) return Verdict.Open;
    const said = E.call1(method, a, method === dataOf(b, symComparesAs) ? b : undefined);
    return said === true || (said === undefined && !this.isStrict) ? Verdict.Open : Verdict.Differ;
  }

  /** What `c` has for a key that equals `key`. */
  private lookUp(c: E.Collection, key: JS): JS | Empty {
    const cursor = new E.Cursor(c);
    for (let i = cursor.advance(); i >= 0; i = cursor.advance()) {
      const value = c.entries[i].value;
      if (this.equal(key, c.entries[i].key, false)) return value;
    }
    return EMPTY;
  }

  private collections(a: E.Collection, b: JSObject): Verdict {
    if (!(b instanceof E.Collection) || a instanceof E.JSMap !== b instanceof E.JSMap || a.size !== b.size) return Verdict.Differ;
    const cursor = new E.Cursor(a);
    for (let i = cursor.advance(); i >= 0; i = cursor.advance()) {
      const key = a.entries[i].key as JS;
      const value = a.entries[i].value;
      if (a instanceof E.JSSet) {
        if (!b.contains(key) && this.lookUp(b, key) === EMPTY) return Verdict.Differ;
        continue;
      }
      const direct = E.orUndefined(b.lookUp(key));
      const other = direct === undefined ? this.lookUp(b, key) : direct;
      if (other === EMPTY || !this.equal(value, other, false)) return Verdict.Differ;
    }
    return this.unless(false);
  }

  private buffers(a: E.BufferObject, b: JSObject): Verdict {
    if (!(b instanceof E.BufferObject) || a.block.byteLength !== b.block.byteLength || a.block.isShared !== b.block.isShared)
      return Verdict.Differ;
    if (!a.block.isDetached && !b.block.isDetached) return this.unless(!sameBytes(a.block.contents(), b.block.contents()));
    if (!this.hasMatchers) E.throwType("Cannot perform Construct on a detached ArrayBuffer");
    return Verdict.Differ;
  }

  private sameElements(a: E.TypedArray, b: E.TypedArray): boolean {
    const length = a.length;
    if (this.hasMatchers && testers.ask !== null) {
      for (let i = 0; i < length; i++) if (!this.equal(a.at(i), b.at(i), true)) return false;
      return true;
    }
    if (this.isStrict || a.kind < E.Elem.F16 || a.kind > E.Elem.F64) return sameBytes(a.bytes(), b.bytes());
    if (a.block === b.block && a.offset === b.offset) return true;
    for (let i = 0; i < length; i++) if (!E.strictEquals(a.at(i), b.at(i))) return false;
    return true;
  }

  private typedArrays(a: E.TypedArray, b: JSObject): Verdict {
    if (!(b instanceof E.TypedArray) || a.kind !== b.kind || a.length !== b.length || !this.sameElements(a, b)) return Verdict.Differ;
    if (this.isNode) return verdict(this.named(a, b));
    return this.isStrict && (hasNamedProperties(a) || hasNamedProperties(b)) ? Verdict.Open : Verdict.Equal;
  }

  private strings(a: E.StringObject, b: JSObject): Verdict {
    if (!(b instanceof E.StringObject)) return Verdict.Differ;
    if ((this.mode & (Mode.Node | Mode.AnyPrototype)) === 0 && E.classNameOf(a) !== E.classNameOf(b)) return Verdict.Differ;
    if (E.toStr(a) !== E.toStr(b)) return Verdict.Differ;
    return this.isStrict && (hasNamedProperties(a) || hasNamedProperties(b)) ? Verdict.Open : Verdict.Equal;
  }

  private errors(a: ErrorObject, b: ErrorObject): boolean {
    if (kindOfError(a) !== kindOfError(b)) return false;
    if (textOfError(a, "name") !== textOfError(b, "name") || textOfError(a, "message") !== textOfError(b, "message")) return false;
    const isLikeVitest = this.hasMatchers && testers.areOfVitest();
    if (this.isStrict && !isLikeVitest && a.has("cause") !== b.has("cause")) return false;
    const cause = a.getProp("cause"), otherCause = b.getProp("cause");
    if (!(isLikeVitest && otherCause === undefined) && !this.equal(cause, otherCause, true)) return false;
    if (isLikeVitest && kindOfError(a) === "AggregateError" && !this.equal(a.getProp("errors"), b.getProp("errors"), true)) return false;
    return this.listed(a, enumerated(a), b, enumerated(b));
  }
}

export function deepEquals(a: JS, b: JS, mode: u8): boolean {
  return new Comparison(mode).equal(a, b, true);
}

"use dough";
// `assert.partialDeepStrictEqual`, from jsc/modules/NodeUtilTypesModule.cpp
import { EMPTY, stackGuard } from "dough";
import { DataViewObject } from "../../engine/builtins/data-view.ts";
import { DateObject } from "../../engine/builtins/date.ts";
import { objectToString } from "../../engine/builtins/object.ts";
import { bytesOf } from "../../engine/host/system.ts";
import * as E from "../../engine/index.ts";
import { ErrorObject, JSObject } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { dataOf, deepEquals, isError, isOpaque, Mode, namedKeys, ownEnumerable, symComparesAs } from "./deep-equals.ts";

/** In order, with gaps */
function containsSequence(length: int, expectedLength: int, isEqual: (at: int, expectedAt: int) => boolean): boolean {
  let at = 0;
  for (let i = 0; i < expectedLength; i++, at++) {
    const lastCandidate = length - expectedLength + i;
    while (at <= lastCandidate && !isEqual(at, i)) at++;
    if (at > lastCandidate) return false;
  }
  return true;
}

function expectAttached(a: E.Block, b: E.Block): void {
  if (a.isDetached || b.isDetached) E.throwType("Cannot perform Construct on a detached ArrayBuffer");
}

function containsBytes(a: Uint8Array, b: Uint8Array): boolean {
  let at = 0;
  for (let i = 0; i < b.length; i++, at++) {
    while (at < a.length && a[at] !== b[i]) at++;
    if (at >= a.length) return false;
  }
  return true;
}

function unboxed(o: JSObject): JS | Empty {
  return o instanceof E.PrimitiveObject || o instanceof E.StringObject ? o.value : EMPTY;
}

/** Keys and values in turn */
function entriesOf(c: E.Collection): JS[] {
  const all: JS[] = [];
  const cursor = new E.Cursor(c);
  for (let i = cursor.advance(); i >= 0; i = cursor.advance()) all.push(E.orUndefined(c.entries[i].key), c.entries[i].value);
  return all;
}

class Partial {
  private readonly actualSeen: JSObject[] = [];
  private readonly expectedSeen: JSObject[] = [];

  compare(actual: JS, expected: JS): boolean {
    stackGuard();
    if (E.sameValue(actual, expected)) return true;
    if (!(actual instanceof JSObject) || !(expected instanceof JSObject) || isOpaque(actual) || isOpaque(expected)) return false;
    if (!this.haveSameState(actual, expected)) return false;
    const hadActual = this.actualSeen.includes(actual);
    const hadExpected = this.expectedSeen.includes(expected);
    if (hadActual || hadExpected) return hadActual && hadExpected;
    this.actualSeen.push(actual);
    this.expectedSeen.push(expected);
    const result = this.contents(actual, expected);
    this.actualSeen.pop();
    this.expectedSeen.pop();
    return result;
  }

  /** What can be told without comparing what they refer to */
  private haveSameState(a: JSObject, b: JSObject): boolean {
    if (a instanceof E.JSMap && b instanceof E.JSMap) return b.size <= a.size;
    if (a instanceof E.TypedArray || b instanceof E.TypedArray) {
      if (!(a instanceof E.TypedArray) || !(b instanceof E.TypedArray) || a.kind !== b.kind) return false;
      expectAttached(a.block, b.block);
      return containsSequence(a.length, b.length, (at, i) => E.sameValue(a.at(at), b.at(i)));
    }
    if (a instanceof DataViewObject || b instanceof DataViewObject) {
      if (!(a instanceof DataViewObject) || !(b instanceof DataViewObject)) return false;
      expectAttached(a.block, b.block);
      return containsBytes(bytesOf(a, ""), bytesOf(b, ""));
    }
    if (a instanceof E.BufferObject || b instanceof E.BufferObject) {
      if (!(a instanceof E.BufferObject) || !(b instanceof E.BufferObject) || objectToString(a) !== objectToString(b)) return false;
      expectAttached(a.block, b.block);
      return containsBytes(a.block.contents(), b.block.contents());
    }
    const method = dataOf(a, symComparesAs);
    if (method !== dataOf(b, symComparesAs)) return false;
    if (method !== undefined) return E.call1(method, a, b) === true;
    if (isError(a) || isError(b)) return isError(a) && isError(b);
    if (a instanceof E.JSSet && b instanceof E.JSSet) return b.size <= a.size;
    if (a instanceof DateObject || b instanceof DateObject) {
      return a instanceof DateObject && b instanceof DateObject && Object.is(a.time, b.time);
    }
    if (a instanceof E.RegExpObject || b instanceof E.RegExpObject) {
      if (!(a instanceof E.RegExpObject) || !(b instanceof E.RegExpObject)) return false;
      if (a.pattern.source !== b.pattern.source || a.pattern.flagText !== b.pattern.flagText) return false;
      return E.sameValue(a.getProp("lastIndex"), b.getProp("lastIndex"));
    }
    const inA = unboxed(a);
    const inB = unboxed(b);
    if (inA !== EMPTY || inB !== EMPTY) return inA !== EMPTY && inB !== EMPTY && E.sameValue(inA, inB);
    if (E.isArray(a) || E.isArray(b)) return E.isArray(a) && E.isArray(b);
    if (E.isCallable(a) || E.isCallable(b)) return deepEquals(a, b, Mode.Strict);
    return objectToString(a) === objectToString(b);
  }

  private contents(a: JSObject, b: JSObject): boolean {
    if (a instanceof E.TypedArray) return this.properties(a, b, namedKeys(b));
    if (E.isArray(a)) {
      const isEqual = (at: int, i: int): boolean => this.compare(E.getIndex(a, at), E.getIndex(b, i));
      return containsSequence(E.lengthOf(a), E.lengthOf(b), isEqual) && this.properties(a, b, namedKeys(b));
    }
    if (a instanceof E.JSMap && b instanceof E.JSMap && !this.maps(a, b)) return false;
    if (a instanceof E.JSSet && b instanceof E.JSSet && !this.sets(a, b)) return false;
    if (a instanceof ErrorObject && isError(a) && !this.errors(a, b)) return false;
    return this.properties(a, b, ownEnumerable(b));
  }

  private properties(a: JSObject, b: JSObject, keys: Key[]): boolean {
    return keys.every(key => E.isEnumerable(a, key) && this.compare(a.getProp(key), b.getProp(key)));
  }

  /** Marks the first entry that is free and fits. */
  private take(entries: JS[], isUsed: Uint8Array, fits: (key: JS, value: JS) => boolean): boolean {
    for (let i = 0; i < entries.length; i += 2) {
      if (isUsed[i] === 1 || !fits(entries[i], entries[i + 1])) continue;
      isUsed[i] = 1;
      return true;
    }
    return false;
  }

  private maps(a: E.Collection, b: E.Collection): boolean {
    const entries = entriesOf(a);
    const wanted = entriesOf(b);
    const isUsed = new Uint8Array(entries.length);
    const places = new E.JSMap(a.shape);
    for (let i = 0; i < entries.length; i += 2) places.put(entries[i], i);
    for (let i = 0; i < wanted.length; i += 2) {
      const key = wanted[i];
      const value = wanted[i + 1];
      const at = places.contains(key) ? E.toLength(E.orUndefined(places.lookUp(key))) : -1;
      if (at >= 0 && isUsed[at] === 0 && this.compare(entries[at + 1], value)) isUsed[at] = 1;
      else if (!(key instanceof JSObject) || !this.take(entries, isUsed, (k, v) => this.compare(k, key) && this.compare(v, value)))
        return false;
    }
    return true;
  }

  private sets(a: E.Collection, b: E.Collection): boolean {
    const entries = entriesOf(a);
    const wanted = entriesOf(b);
    const isUsed = new Uint8Array(entries.length);
    for (let i = 0; i < wanted.length; i += 2) if (!this.take(entries, isUsed, item => this.compare(item, wanted[i]))) return false;
    return true;
  }

  private errors(a: JSObject, b: JSObject): boolean {
    const keys: Atom[] = ["message", "name", "errors"];
    for (const key of keys) {
      const expected = b.getProp(key);
      if (expected === undefined || (key === "message" && expected === "")) continue;
      if (!this.compare(a.getProp(key), expected)) return false;
    }
    return !b.hasOwn("cause") || (a.hasOwn("cause") && this.compare(a.getProp("cause"), b.getProp("cause")));
  }
}

export function partialDeepStrictEqual(actual: JS, expected: JS): boolean {
  return new Partial().compare(actual, expected);
}

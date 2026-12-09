"use dough";
import { JSWeakMap } from "../../engine/builtins/weak.ts";
import * as E from "../../engine/index.ts";
import { JSArray, JSObject } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { typeError } from "../../engine/host/system.ts";
import { dataOf, enumerated } from "../equal/deep-equals.ts";
import { isString } from "./asymmetric.ts";
import { Asked, once } from "./deferred.ts";
import { newError } from "./file.ts";
import { show } from "./format.ts";
import { Call, define, EXPECTED } from "./matcher.ts";
import { equals, isAnyInt, isIterable, wrongType } from "./matchers-values.ts";
import { bold, green, red } from "./output.ts";

/** A method of the classes of the web that have a length by another name. */
export const symLength = new E.JSSymbol("length");
symLength.isPrivate = true;

/** Infinity if it has none. */
export function lengthOf(v: JS): number {
  if (typeof v === "string") return v.length;
  if (!(v instanceof JSObject)) return v instanceof E.JSSymbol || v instanceof E.JSBigInt ? Infinity : 0;
  if (v instanceof E.Closure && (v.flags & E.O.Lazy) !== 0) return v.code.arity;
  if (v instanceof E.Collection) return v.size;
  if (v instanceof JSWeakMap) return v.table.size;
  if (v instanceof E.BufferObject) return v.block.byteLength;
  const other = dataOf(v, symLength);
  if (other !== undefined) return E.toNumber(E.call0(other, v));
  return v.has("length") ? E.toNumber(v.getProp("length")) : Infinity;
}

function isList(v: JS): boolean {
  return v instanceof JSArray || v instanceof E.TypedArray || v instanceof E.BufferObject;
}

function notAList(): never {
  throw newError("Received value must be an array type, or both received and expected values must be strings.");
}

function itemsOf(v: JS): JS[] {
  return isList(v) ? E.listFrom(v) : isIterable(v) ? E.iterableToList(v) : notAList();
}

export function nonNegativeInteger(v: JS, most: number): number {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= most) return v;
  throw newError("Expected value must be a non-negative integer: " + show(v));
}

function listArgument(m: Call, expected: JS): JS[] {
  return expected instanceof JSArray ? E.listFrom(expected) : wrongType(m.name, "expected", "array");
}

function contained(m: Call, isMatch: boolean, verb: string, expected: JS, received: JS): JS {
  return m.passes(isMatch) ? m.expect : m.failExpectedTo(verb, expected, received);
}

function valuesOf(v: JS): JS[] {
  const o = E.toObject(v);
  return E.enumerableKeys(o).map<JS>(key => o.getProp(key));
}

function aboutValues(name: string, verb: string, ifNothing: boolean, holds: Own<(values: JS[], expected: JS[]) => boolean>): void {
  define(name, 1, EXPECTED, (m, args) => {
    m.count();
    const expected = listArgument(m, args.at(0));
    const received = m.received();
    return contained(m, received == null ? ifNothing : holds(valuesOf(received), expected), verb, args.at(0), received);
  });
}

function hasAll(values: JS[], expected: JS[]): boolean {
  return expected.every(item => values.some(value => equals(value, item)));
}

function defineKeysAndValues(): void {
  define("toContainKey", 1, EXPECTED, (m, args) => {
    const received = m.countThenStart();
    if (!(received instanceof JSObject)) throw typeError("Expected value must be an object\nReceived: " + show(received));
    return contained(m, received.hasOwn(E.toKey(args.at(0))), "contain", args.at(0), received);
  });
  define("toContainKeys", 1, EXPECTED, (m, args) => {
    const received = m.countThenStart();
    const hasAllKeys = listArgument(m, args.at(0)).every(key => received instanceof JSObject && received.hasOwn(E.toKey(key)));
    return contained(m, hasAllKeys, "contain", args.at(0), received);
  });
  define("toContainAnyKeys", 1, EXPECTED, (m, args) => {
    const received = m.countThenStart();
    const hasAny = listArgument(m, args.at(0)).some(key => received instanceof JSObject && received.hasOwn(E.toKey(key)));
    return contained(m, hasAny, "contain", args.at(0), received);
  });
  define("toContainAllKeys", 1, EXPECTED, (m, args) => {
    const received = m.countThenStart();
    const expected = listArgument(m, args.at(0));
    const keys = E.enumerableKeys(E.toObject(received)).map<JS>(E.keyToValue);
    return contained(m, keys.length === expected.length && hasAll(expected, keys), "contain all keys", args.at(0), E.arrayOf(keys));
  });
  define("toContainValue", 1, EXPECTED, (m, args) => {
    const received = m.countThenStart();
    return contained(m, received != null && hasAll(valuesOf(received), [args.at(0)]), "contain", args.at(0), received);
  });
  aboutValues("toContainValues", "contain", true, hasAll);
  aboutValues("toContainAnyValues", "contain any of the following values", false, (values, expected) => expected.some(item => hasAll(values, [item])));
  aboutValues("toContainAllValues", "contain all values", false, (values, expected) => {
    return values.length > 0 && values.length === expected.length && hasAll(values, expected);
  });
}

function containsEqual(received: JS, expected: JS): boolean {
  if (typeof received === "string" && expected instanceof E.StringObject) return false;
  if (isString(received) && isString(expected)) return [...E.toStr(expected)].length === 1 && E.toStr(received).includes(E.toStr(expected));
  const items = isList(received) ? received : once(Asked.Items, undefined, received, () => E.arrayOf(itemsOf(received)));
  return E.listFrom(items).some(item => equals(item, expected));
}

export function defineCollectionMatchers(): void {
  define("toHaveLength", 1, EXPECTED, (m, args) => {
    const received = m.start();
    const complaint = (): JS => newError("Received value does not have a length property: " + show(received));
    if (!(received instanceof JSObject) && typeof received !== "string") throw complaint();
    const expected = nonNegativeInteger(args.at(0), Infinity);
    const length = lengthOf(received);
    if (length === Infinity) throw complaint();
    if (length !== length) throw newError("Received value has non-number length property: NaN");
    if (m.passes(length === expected)) return undefined;
    m.fail("Expected length: " + m.not + green(String(expected)) + (m.isNot ? "" : "\nReceived length: " + red(String(length))) + "\n");
  });
  define("toBeArrayOfSize", 1, "", (m, args) => {
    const received = m.received();
    if (!isAnyInt(args.at(0))) throw newError("toBeArrayOfSize() requires the first argument to be a number");
    m.count();
    return m.passes(received instanceof JSArray && received.length === args.at(0)) ? undefined : m.failReceived(received);
  });
  define("toBeEmpty", 0, "", m => {
    const received = m.start();
    const length = lengthOf(received);
    const end = (): string => "\n\nReceived: " + red(show(received)) + "\n";
    if (length !== length) throw newError("Received value has non-number length property: NaN");
    if (length === Infinity && !(received instanceof JSObject)) {
      m.showsNot = false;
      m.fail("Expected value to be a string, object, or iterable" + end());
    }
    const count = length !== Infinity ? length : isIterable(received) ? itemsOf(received).length : enumerated(received as JSObject).length;
    if (m.passes(count === 0)) return undefined;
    m.fail("Expected value " + (m.isNot ? bold("not") + " to be a string, object, or iterable" : "to be empty") + end());
  });
  define("toBeOneOf", 1, EXPECTED, (m, args) => {
    const received = m.start();
    return m.passes(itemsOf(args.at(0)).some(item => equals(item, received))) ? undefined : m.failExpectedTo("be one of", args.at(0), received);
  });
  define("toContain", 1, EXPECTED, (m, args) => {
    const received = m.start();
    const expected = args.at(0);
    const isIn =
      typeof received === "string" && typeof expected === "string" ? received.includes(expected) : itemsOf(received).some(item => E.strictEquals(item, expected));
    return m.passes(isIn) ? undefined : m.failExpectedTo("contain", expected, received);
  });
  define("toContainEqual", 1, EXPECTED, (m, args) => {
    const received = m.start();
    if (m.passes(containsEqual(received, args.at(0)))) return m.expect;
    return m.isNot ? m.fail("Expected to not contain: " + green(show(args.at(0))) + "\n") : m.failExpectedTo("contain", args.at(0), received);
  });
  defineKeysAndValues();
}

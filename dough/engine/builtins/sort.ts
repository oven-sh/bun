"use dough";
import { bitsOf, EMPTY, flat, floatOf, int, isInt32, load64, makeRoom, ranksOf, store64 } from "dough";
import * as E from "../index.ts";
import { Closure, Code, JSArray, JSObject, O, Op } from "../index.ts";
import type { JS, Key } from "../index.ts";

export function expectOrder(method: string, v: JS): JS {
  if (v !== undefined && !E.isCallable(v)) E.throwType(method + " requires the comparator argument to be a function or undefined");
  return v;
}

function putInOrder<T>(values: T[], order: (i: u32, j: u32) => number): void {
  "use inline";
  const places = values.map<u32>((_, i) => i).sort(order), before = values.slice();
  for (let i = 0; i < places.length; i++) values[i] = before[places[i]];
}

function sortByName(values: JS[]): void {
  const names = values.map(v => flat(E.toStr(v)));
  putInOrder(values, (i, j) => (names[i] < names[j] ? -1 : names[i] > names[j] ? 1 : 0));
}

/** False unless they are few, and texts. */
export function sortFewTexts<T extends JS | Empty>(all: T[]): boolean {
  if (all.length > 16 || all.some(v => typeof v !== "string")) return false;
  for (let k = 1; k < all.length; k++) {
    const v = all[k];
    let at = k;
    for (; at > 0 && (v as string) < (all[at - 1] as string); at--) all[at] = all[at - 1];
    all[at] = v;
  }
  return true;
}

/** Of integers of 32 bits, in the order of their digits */
function keyOfDigits(v: number): number {
  let rest = Math.abs(v), count = 10;
  for (; rest < 1e9 && count > 1; count--) rest *= 10;
  return rest * 16 + count - (v < 0 ? 2 ** 40 : 0);
}

function sortByDigits(values: JS[]): void {
  const keys = values.map<number>(v => keyOfDigits(v as number));
  putInOrder(values, (i, j) => keys[i] - keys[j]);
}

/** What `(a, b) => a - b`, `(a, b) => b.key - a.key` and the like go by. */
class Difference implements Value {
  constructor(
    /** 0 if the function has another form. */
    readonly sign: Int<-1, 1>,
    readonly key: Key | null,
  ) {}
}

function differenceIn(code: Code): Difference {
  const none = new Difference(0, null);
  const ops = code.ops;
  const op = ops[0];
  const load = op === Op.Sub ? 0 : op === Op.LoadI ? 7 : 4;
  const sub = load * 2;
  if (ops.length !== sub + 14 || ops[sub] !== Op.Sub || ops[sub + 4] !== Op.Return || ops[sub + 5] !== ops[sub + 1]) return none;
  if (load === 0) return ops[2] + ops[3] === 1 ? new Difference(ops[2] === 0 ? 1 : -1, null) : none;
  const left = load - 4;
  const right = sub - 4;
  if (ops[load] !== op || ops[left] !== ops[right] || ops[left + 2] + ops[right + 2] !== 1) return none;
  if (ops[left + 1] !== ops[sub + 2] || ops[right + 1] !== ops[sub + 3]) return none;
  if (ops[left + 1] < 2 || ops[left + 1] === ops[right + 1]) return none;
  const sign = ops[left + 2] === 0 ? 1 : -1;
  if (op === Op.LoadI) {
    const isIndex = ops[3] === Op.GetElem && ops[2] === ops[9] && ops[2] < 32768 && ops[1] === ops[6] && ops[8] === ops[13];
    return isIndex && ops[1] > 1 && ops[8] > 1 && ops[8] !== ops[4] ? new Difference(sign, ops[2]) : none;
  }
  if (op !== Op.GetProp && op !== Op.GetLength) return none;
  const key = code.caches[ops[3]].key;
  return key === code.caches[ops[7]].key ? new Difference(sign, key) : none;
}

function differenceOf(f: JS): Difference {
  if (!(f instanceof Closure) || !f.code.isPlain || f.realm !== E.realm) return new Difference(0, null);
  const code = f.code;
  const pending = code.pending;
  if (pending !== null) E.compile(code, pending);
  return code.parameters === 2 && !code.needsArguments ? differenceIn(code) : new Difference(0, null);
}

export function goesByKeys(order: JS): boolean {
  return differenceOf(order).sign !== 0 || (order instanceof Closure && order.code.keySign !== 0);
}

/** If getting it runs no code. */
function quietly(v: JS, key: Key | null): JS | Empty {
  if (key === null) return v;
  if (typeof v === "string") return key === "length" ? v.length : EMPTY;
  return v instanceof JSObject && (v.flags & O.Exotic) === 0 ? v.getOwn(key).value : EMPTY;
}

/** False if the function has to be called. */
function sortByDifference(values: JS[], by: Difference): boolean {
  const measures: number[] = [];
  makeRoom(measures, values.length);
  for (const v of values) {
    const measure = quietly(v, by.key);
    if (typeof measure !== "number" || measure !== measure) return false;
    measures.push(measure * by.sign);
  }
  if (by.key !== null) {
    putInOrder(values, (i, j) => measures[i] - measures[j]);
  } else {
    measures.sort((a, b) => a - b);
    for (let i = 0; i < measures.length; i++) values[i] = measures[i] * by.sign;
  }
  return true;
}

/** False unless they are integers that go by their difference. */
export function sortIntegers(a: JSArray, order: JS): boolean {
  const by = isInt32(a.elems[0]) ? differenceOf(order) : new Difference(0, null);
  if (by.sign === 0 || by.key !== null) return false;
  const elems = a.elems;
  const all: i32[] = [];
  makeRoom(all, elems.length);
  for (const v of elems) {
    if (!isInt32(v)) return false;
    all.push(v);
  }
  if (by.sign > 0) all.sort((x, y) => x - y);
  else all.sort((x, y) => y - x);
  for (let i = 0; i < all.length; i++) elems[i] = all[i];
  return true;
}

// Where the order is the difference of two keys, a call shows both. The last one has the first item again, whose key has to be the same.

let minuend = NaN;
let subtrahend = NaN;

export function noteKeys(a: JS, b: JS): void {
  "use inline";
  minuend = typeof a === "number" ? a : NaN;
  subtrahend = typeof b === "number" ? b : NaN;
}

function putKeys(keys: Uint8Array, i: int, sign: Int<-1, 1>): void {
  "use inline";
  store64(keys, i * 8, bitsOf(sign > 0 ? minuend + 0 : 0 - subtrahend));
  store64(keys, i * 8 + 8, bitsOf(sign > 0 ? subtrahend + 0 : 0 - minuend));
}

function agree(keys: Uint8Array, n: int): boolean {
  "use inline";
  const last = (n | 1) * 8;
  return load64(keys, last) === load64(keys, 0) && load64(keys, last - 8) === load64(keys, n * 8 - 8);
}

function sortByKeys<T>(items: T[], keys: Uint8Array): boolean {
  "use noinline";
  const all = items.map<number>((_, i) => floatOf(load64(keys, i * 8)));
  if (!all.every(key => key - key === 0)) return false;
  putInOrder(items, (i, j) => all[i] - all[j]);
  return true;
}

const fewKeys = new Uint8Array(512);
let keysAreOf: JSArray | null = null;
E.asCache(() => void (keysAreOf = null));

export function expectKeys(items: JSArray): boolean {
  "use inline";
  keysAreOf = items;
  return items.elems.length < 64;
}

export function takeKeys(sign: Int<-1, 1>, i: i32): void {
  "use inline";
  putKeys(fewKeys, i & 62, sign);
}

/** The function may have sorted something else. */
export function hasKeysOf(items: JSArray): boolean {
  "use inline";
  return keysAreOf === items && agree(fewKeys, items.elems.length & 63);
}

export function putFewByKeys(to: (JS | Empty)[], items: (JS | Empty)[], n: Int<1, 16>): boolean {
  "use inline";
  let ranks = ranksOf(fewKeys, n);
  if (ranks === 0xffffffffffffffffn) return false;
  for (let i = 0; i < n; i++, ranks >>= 4n) to[int(ranks & 15n)] = items[i];
  return true;
}

/** 1 for `(a, b) => a - b`, -1 for the other way round, or else 0 */
export function signOfDifference(code: Code): Int<-1, 1> {
  if (!code.isPlain) return 0;
  if (code.pending !== null) E.compile(code, code.pending);
  const by = code.parameters === 2 && !code.needsArguments ? differenceIn(code) : new Difference(0, null);
  return by.key === null ? by.sign : 0;
}

export const MOST_RANKED = 12;
const ranked = new Float64Array(MOST_RANKED);

/** False, and nothing is done, unless they are all numbers. */
export function sortFewNumbers(a: JSArray, isUp: boolean): boolean {
  "use noinline";
  const [n, sign] = [a.elems.length, isUp ? 1 : -1];
  if (a.sparse || n > MOST_RANKED) return false;
  for (let i = 0; i < n; i++) {
    const v = a.elems[i];
    if (typeof v !== "number" || v !== v) return false;
    ranked[i] = v * sign;
  }
  for (let i = 0; i < n; i++) {
    const key = ranked[i];
    let rank = 0;
    for (let k = 0; k < i; k++) rank += ranked[k] <= key ? 1 : 0;
    for (let k = i + 1; k < n; k++) rank += ranked[k] < key ? 1 : 0;
    a.elems[rank] = key * sign;
  }
  return true;
}

export function sortByFewKeys(items: (JS | Empty)[]): boolean {
  return sortByKeys(items, fewKeys);
}

function sortByKeysOf(values: JS[], order: Closure): boolean {
  const n = values.length;
  const keys = new Uint8Array(n * 8 + 16);
  for (let i = 0; i <= n; i += 2) {
    E.call2(order, undefined, values[i < n ? i : i - 1], values[i + 1 < n ? i + 1 : 0]);
    putKeys(keys, i, order.code.keySign);
  }
  return agree(keys, n) && sortByKeys(values, keys);
}

/** As in JavaScriptCore, `(a, b) => a > b` works too. */
export function signOf(result: JS): number {
  return result === false ? -1 : E.toNumber(result);
}

function sortBy(values: JS[], order: JS): void {
  const by = differenceOf(order);
  if (by.sign !== 0 && by.key === null && sortByDifference(values, by)) return;
  if (values.length > 2 && order instanceof Closure && order.code.keySign !== 0 && sortByKeysOf(values, order)) return;
  if (by.sign === 0 || !sortByDifference(values, by)) values.sort((a, b) => signOf(E.call2(order, undefined, a, b)));
}

/** By `CompareArrayElements`. Scripts cannot reach `values`. */
export function sortValues(values: JS[], order: JS): void {
  const n = values.length;
  let defined = 0;
  for (let i = 0; i < n; i++) if (values[i] !== undefined) values[defined++] = values[i];
  values.length = defined;
  if (defined > 1 && order !== undefined) sortBy(values, order);
  else if (values.every(v => isInt32(v))) sortByDigits(values);
  else if (!sortFewTexts(values)) sortByName(values);
  while (values.length < n) values.push(undefined);
}

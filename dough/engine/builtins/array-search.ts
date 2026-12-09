"use dough";
import { isSpecialized, EMPTY, indexByHash, isInt32, isSameWord, simd128, simd256 } from "dough";
import type { Cpu } from "dough";
import * as E from "../index.ts";
import { Args, call3, findElement, getIndex, JSArray, JSObject, lengthOf, method, toBoolean, toObject } from "../index.ts";
import type { JS } from "../index.ts";
import { indexOfWordIn, noteSearch } from "./words.ts";

/** Calls the callback for the elements that there are, until `use` returns true. */
export function each(o: JSObject, n: int, args: Args, use: (result: JS, value: JS, i: int) => boolean): boolean {
  const f = args.at(0);
  const receiver = args.at(1);
  return findElement(o, 0, n, 1, (v, i) => use(call3(f, receiver, v, i, o), v, i)) >= 0;
}

function until(name: string, self: JS, args: Args, stops: (result: JS) => boolean): boolean {
  const o = E.thisObject(self, name);
  const n = lengthOf(o);
  E.expectCallback(name, args.at(0));
  return each(o, n, args, stops);
}

function find(name: string, self: JS, args: Args, backwards: boolean, givesIndex: boolean): JS {
  const o = E.thisObject(self, name);
  const n = lengthOf(o);
  const f = E.expectCallback(name, args.at(0));
  const receiver = args.at(1);
  for (let k = 0; k < n; k++) {
    const i = backwards ? n - 1 - k : k;
    const v = getIndex(o, i);
    if (toBoolean(call3(f, receiver, v, i, o))) return givesIndex ? i : v;
  }
  return givesIndex ? -1 : undefined;
}

function reduce(self: JS, args: Args, backwards: boolean): JS {
  const name = backwards ? "Array.prototype.reduceRight" : "Array.prototype.reduce";
  const o = E.thisObject(self, name);
  const n = lengthOf(o);
  const f = E.expectCallback(name, args.at(0));
  let sum: JS | Empty = args.length > 1 ? args.at(1) : EMPTY;
  findElement(o, backwards ? n - 1 : 0, n, backwards ? -1 : 1, (v, i) => {
    sum = sum === EMPTY ? v : E.call4(f, undefined, sum, v, i, o);
    return false;
  });
  if (sum === EMPTY) E.throwType((backwards ? "reduceRight" : "reduce") + " of empty array with no initial value");
  return sum;
}

function first(elems: (JS | Empty)[], from: u32, matches: (e: JS | Empty) => boolean): int {
  let i = from;
  for (; i + 3 < elems.length; i += 4) {
    if (matches(elems[i]) || matches(elems[i + 1]) || matches(elems[i + 2]) || matches(elems[i + 3])) break;
  }
  for (; i < elems.length; i++) if (matches(elems[i])) return i;
  return -1;
}

function findWord<W extends Width>(d: Cpu<W>, elems: (JS | Empty)[], v: JS, from: u32): int {
  "use noinline";
  let i = from;
  for (; i + 16 <= elems.length; i += 16) {
    let found = 0;
    for (let k = 0; k < 16; k++) found |= isSameWord(elems[i + k], v) ? 1 : 0;
    if (found !== 0) break;
  }
  for (; i < elems.length; i++) if (isSameWord(elems[i], v)) return i;
  return -1;
}

function indexOfWord(elems: (JS | Empty)[], v: JS, from: u32): int {
  const d = simd256();
  return d !== null ? findWord(d, elems, v, from) : findWord(simd128(), elems, v, from);
}

function findLastWord<W extends Width>(d: Cpu<W>, elems: (JS | Empty)[], v: JS, end: u32): int {
  "use noinline";
  let i = Math.min(end, elems.length);
  for (; i >= 16; i -= 16) {
    let found = 0;
    for (let k = 0; k < 16; k++) found |= isSameWord(elems[i - 16 + k], v) ? 1 : 0;
    if (found !== 0) break;
  }
  while (--i >= 0) if (isSameWord(elems[i], v)) return i;
  return -1;
}

function indexOfText(elems: (JS | Empty)[], v: string, from: u32): int {
  const n = v.length;
  if (n <= 32 && from + 8 <= elems.length) return from === 0 ? indexOfWordIn(elems, v) : indexByHash(elems, v, from);
  for (let i = from; i < elems.length; i++) {
    const e = elems[i];
    if (typeof e === "string" && e.length === n && (n === 0 || (e.charCodeAt(n - 1) === v.charCodeAt(n - 1) && e === v))) return i;
  }
  return -1;
}

export function indexInFew(elems: (JS | Empty)[], v: JS): Int<-1, 2147483647> {
  "use inline";
  if (elems.length >= 8 || v === 0 || v !== v || v instanceof E.JSBigInt) return indexIn(elems, v, 0);
  for (let i = 0; i < elems.length; i++) {
    const e = elems[i];
    if (isSameWord(e, v) || (typeof v === "string" && typeof e === "string" && e.length === v.length && e === v)) return i & 7;
  }
  return -1;
}

export function isAmong(elems: (JS | Empty)[], v: JS): boolean {
  "use inline";
  return v === undefined || v !== v ? hasOddOne(elems, v, 0) : indexInFew(elems, v) >= 0;
}

/** `v`: undefined or NaN */
function hasOddOne(elems: (JS | Empty)[], v: JS, from: u32): boolean {
  "use noinline";
  return (v === undefined ? first(elems, from, e => e === undefined || e === EMPTY) : first(elems, from, e => e !== e)) >= 0;
}

function indexIn(elems: (JS | Empty)[], v: JS, from: u32): Int<-1, 2147483647> {
  "use noinline";
  "use repeatable";
  return indexOfValue(elems, v, from) as Int<-1, 2147483647>;
}

function indexOfValue(elems: (JS | Empty)[], v: JS, from: u32): int {
  "use inline";
  if (typeof v === "string") return indexOfText(elems, v, from);
  if (v instanceof E.JSBigInt) return first(elems, from, e => e !== EMPTY && E.strictEquals(e, v));
  if (v === 0) return first(elems, from, e => isSameWord(e, 0) || isSameWord(e, -0));
  return v !== v ? -1 : indexOfWord(elems, v, from);
}

/** -2 if it takes a closer look */
export function placeAmongWords(list: JSArray, v: JS, asks: boolean): Int<-2, 2147483647> {
  "use noinline";
  const words = list.glossary;
  if (words !== null) return typeof v === "string" ? words.indexOf(v) : -1;
  if (list.sparse || E.epochs.indexedProtos) return -2;
  if (typeof v !== "string") return asks ? (isAmong(list.elems, v) ? 0 : -1) : indexIn(list.elems, v, 0);
  const at = indexOfText(list.elems, v, 0) as Int<-1, 2147483647>;
  noteSearch(list);
  return at;
}

function placeOfText(self: JS, v: JS): Int<-2, 2147483647> {
  "use inline";
  return self instanceof JSArray && typeof v === "string" && (!isSpecialized() || self.length >= 8) ? placeAmongWords(self, v, false) : -2;
}

function includes(self: JS, args: Args): boolean {
  const v = args.at(0), at = args.length === 1 ? placeOfText(self, v) : -2;
  if (at !== -2) return at >= 0;
  if (self instanceof JSArray && args.length === 1 && self.isSimple() && v !== undefined && v === v) return indexIn(self.elems, v, 0) >= 0;
  E.noteUnusual();
  return slowIncludes(self, args);
}

function slowIncludes(self: JS, args: Args): boolean {
  "use noinline";
  if (E.isFrozenArray(self)) return includes(self.thawed(), args);
  const o = E.thisObject(self, "Array.prototype.includes");
  const n = lengthOf(o);
  if (n === 0) return false;
  const from = E.relativeIndex(args.at(1), n, 0);
  const v = args.at(0);
  const literal = o instanceof E.JSArray && v === v ? o.literal() : null;
  if (literal !== null) return indexIn(literal.elems, v, from) >= 0;
  const all = E.simpleList(o, n);
  if (all !== null) return v === undefined || v !== v ? hasOddOne(all.elems, v, from) : indexIn(all.elems, v, from) >= 0;
  for (let i = from; i < n; i++) {
    if (E.sameValueZero(getIndex(o, i), v)) return true;
    if (v !== undefined) i += E.holesAfter(o, i, 1, n - 1 - i);
  }
  return false;
}

function indexOf(self: JS, args: Args): int {
  const v = args.at(0), at = args.length === 1 ? placeOfText(self, v) : -2;
  if (at !== -2) return at;
  if (self instanceof JSArray && args.length === 1 && self.isSimple()) return indexIn(self.elems, args.at(0), 0);
  E.noteUnusual();
  return slowIndexOf(self, args);
}

function slowIndexOf(self: JS, args: Args): int {
  "use noinline";
  if (E.isFrozenArray(self)) return indexOf(self.thawed(), args);
  const o = toObject(self);
  const n = lengthOf(o);
  if (n === 0) return -1;
  const from = E.relativeIndex(args.at(1), n, 0);
  const v = args.at(0);
  const literal = o instanceof E.JSArray ? o.literal() : null;
  if (literal !== null) return indexIn(literal.elems, v, from);
  const all = E.simpleList(o, n);
  return all !== null ? indexIn(all.elems, v, from) : findElement(o, from, n - from, 1, e => E.strictEquals(e, v));
}

function lastIndexOf(self: JS, args: Args): int {
  const o = toObject(self);
  const n = lengthOf(o);
  if (n === 0) return -1;
  const given = args.length > 1 ? E.toInteger(args.at(1)) : n - 1;
  const v = args.at(0);
  const from = (given < 0 ? Math.max(n + given, -1) : Math.min(given, n - 1)) as int;
  const all = typeof v === "string" || v instanceof E.JSBigInt || v === 0 || v !== v ? null : E.simpleList(o, n);
  if (all === null) return findElement(o, from, from + 1, -1, e => E.strictEquals(e, v));
  const d = simd256();
  return d !== null ? findLastWord(d, all.elems, v, from + 1) : findLastWord(simd128(), all.elems, v, from + 1);
}

function slowAt(self: JS, index: JS): JS {
  "use noinline";
  const o = E.thisObject(self, "Array.prototype.at");
  const n = lengthOf(o);
  const given = E.toInteger(index);
  const i = given < 0 ? n + given : given;
  return i >= 0 && i < n ? getIndex(o, i as int) : undefined;
}

export function installArraySearches(proto: JSObject): void {
  method(proto, "at", 1, (self, args) => {
    const given = args.at(0);
    if (self instanceof JSArray && isInt32(given)) {
      const i = given < 0 ? self.elems.length + given : given;
      const v = i >= 0 && i < self.elems.length ? self.elems[i] : EMPTY;
      if (v !== EMPTY) return v;
    }
    E.noteUnusual();
    return slowAt(self, given);
  });
  method(proto, "every", 1, (self, args) => !until("Array.prototype.every", self, args, result => !toBoolean(result)));
  method(proto, "find", 1, (self, args) => find("Array.prototype.find", self, args, false, false));
  method(proto, "findIndex", 1, (self, args) => find("Array.prototype.findIndex", self, args, false, true));
  method(proto, "findLast", 1, (self, args) => find("Array.prototype.findLast", self, args, true, false));
  method(proto, "findLastIndex", 1, (self, args) => find("Array.prototype.findLastIndex", self, args, true, true));
  method(proto, "forEach", 1, (self, args) => void until("Array.prototype.forEach", self, args, () => false));
  method(proto, "includes", 1, includes);
  method(proto, "indexOf", 1, indexOf);
  method(proto, "lastIndexOf", 1, lastIndexOf);
  method(proto, "reduce", 1, (self, args) => reduce(self, args, false));
  method(proto, "reduceRight", 1, (self, args) => reduce(self, args, true));
  method(proto, "some", 1, (self, args) => until("Array.prototype.some", self, args, toBoolean));
}

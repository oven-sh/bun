"use dough";
import { atom, ifShort, noteUnusual as note, texts3 } from "dough";

/** A value of JavaScript: undefined, null, a boolean, a number, a string, a `JSSymbol`, a `JSBigInt` or a `JSObject`. */
export type JS = unknown;
export type Index = Int<0, 2147483647>;
/** A string that spells an `Index` is never an `Atom` here. */
export type Key = Atom | JSSymbol | Index;

let nextHash: u32 = 1;

export class JSSymbol implements Alone {
  readonly hash: u32;
  /** The name of a private member. */
  isPrivate = false;
  isPrivateMethod = false;
  /** Such a method is static. */
  isOfClass = false;
  /** Of a class that does not stand for a native one */
  isPrivateField = false;
  /** The method, or the accessor, that all who have the name have under it */
  held: JS = undefined;
  /** See labels.ts. */
  label: u16 = 0;
  isRegistered = false;
  /** What copies tell it by. No other has the same, unless it is 0. */
  number: u32 = 0;
  /** What tells it from one run to the next. Of a private name: where it is declared, if it is the first from there. */
  tag = "";
  /** Of the tag, unless it is private */
  mark: u32 = 0;
  /** What a method is called that has it for a key */
  asName: string | null = null;
  constructor(readonly description: string | undefined) {
    nextHash = (nextHash + 1) >>> 0;
    const spread = Math.imul(nextHash, 0x85ebca6b);
    this.hash = (spread ^ (spread >>> 16)) >>> 1;
  }
}

export const symAsyncDispose = new JSSymbol("Symbol.asyncDispose");
export const symAsyncIterator = new JSSymbol("Symbol.asyncIterator");
export const symDispose = new JSSymbol("Symbol.dispose");
export const symHasInstance = new JSSymbol("Symbol.hasInstance");
export const symIsConcatSpreadable = new JSSymbol("Symbol.isConcatSpreadable");
export const symIterator = new JSSymbol("Symbol.iterator");
export const symMatch = new JSSymbol("Symbol.match");
export const symMatchAll = new JSSymbol("Symbol.matchAll");
export const symReplace = new JSSymbol("Symbol.replace");
export const symSearch = new JSSymbol("Symbol.search");
export const symSpecies = new JSSymbol("Symbol.species");
export const symSplit = new JSSymbol("Symbol.split");
export const symToPrimitive = new JSSymbol("Symbol.toPrimitive");
export const symToStringTag = new JSSymbol("Symbol.toStringTag");
export const symUnscopables = new JSSymbol("Symbol.unscopables");

class Uninitialized {}
/** What a variable holds before its declaration has run. */
export const TDZ = new Uninitialized();

/** The number that `s` spells, if it is below 2^32 - 1 and has no other spelling. Else -1. */
export function arrayIndexOf(s: string): int {
  const n = s.length;
  if (n === 0 || n > 10) return -1;
  const first = s.charCodeAt(0) - 48;
  if (first < 0 || first > 9 || (first === 0 && n > 1)) return -1;
  let value: int = first;
  for (let i = 1; i < n; i++) {
    const digit = s.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return -1;
    value = value * 10 + digit;
  }
  return value < 4294967295 ? value : -1;
}

export function keyOfString(s: string): Key {
  if (s.length > 0 && s.charCodeAt(0) <= 57) {
    const i = arrayIndexOf(s);
    if (i >= 0 && i <= 2147483647) return i;
  }
  return atom(s);
}

export function keyOfInt(i: int): Key {
  return i >= 0 && i <= 2147483647 ? i : atom(String(i));
}

export function keyToValue(k: Key): string | JSSymbol {
  return typeof k === "number" ? String(k) : k;
}

export function keyText(k: Key): string {
  if (typeof k === "number") return String(k);
  if (typeof k === "string") return k;
  return k.isPrivate ? k.description! : texts3("Symbol(", (k.description ?? "").slice(0, 200), ")");
}

/** For a text that the engine can do without, if a script has made it too long */
export function unlessTooLong(make: () => string): string {
  try {
    return ifShort(make);
  } catch {
    return "";
  }
}

export function keyInMessage(k: Key): string {
  return typeof k === "string" ? k.slice(0, 200) : keyText(k);
}

/** The array index that `k` is, or -1. */
export function indexOfKey(k: Key): int {
  return typeof k === "number" ? k : typeof k === "string" && k.length === 10 ? arrayIndexOf(k) : -1;
}

export function noteUnusual(): void {
  "use inline";
  note();
}

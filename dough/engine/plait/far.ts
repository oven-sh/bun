"use dough";
// What plaits leave to others.
import { floatOf32, widePartIfFew } from "dough";
import { atLength, atom, badgeOf, bitsOf, check, copyFixed, directionOf, EMPTY, extend, finalOf, fixed, flat, floatOf, hashIfKnown, heldAsInt32, identityHash, ifNarrow, ifNarrowOnce, ifWideOnce, int, isAtom, isInParts, isInside, isSameText, isSameWord, makeRoom, Narrow, partIfFew, placeOfWindow, rarely, sumOf, textOfPair, textOfUnit, texts3Again, weak } from "dough";
import { anyMatchArray, isFoundIn, remember, seek, seekFromLast } from "../builtins/regexp-exec.ts";
import { matchPlainly, replacePlainly } from "../builtins/regexp-symbols.ts";
import { noteCallOfCopy } from "./index.ts";
import { copyElements } from "../builtins/typed-array.ts";
import { isCopied, move } from "../builtins/typed-array-proto.ts";
import * as E from "../index.ts";
import { Args, Arith, Born, Cache, Closure, JSArray, JSObject, Op, realm, Scope, setTop, stack, TDZ, vm } from "../index.ts";
import type { JS } from "../index.ts";
import { hear, NOTED, Plait, reason } from "./leave.ts";
import { Why } from "./notes.ts";
import { Asked, Both, Handed, Held, One, Test, Two } from "./cases.ts";
import { suits, Takes } from "./cases.ts";
import { listening } from "./ears.ts";
import { Fitting, Nest } from "./natives.ts";

export const passing = { count: 0 as u32, target: undefined as JS, from: 0 as u32, given: 0 as u32, second: undefined as JS, way: 0 as u8 };

export function targetFor(callee: JS): JS {
  return (passing.count & Handed.ForTarget) !== 0 ? passing.target : (passing.count & Handed.ForCallee) !== 0 ? callee : undefined;
}

/** Where a gate leads that is shut. The arguments from the fifth on are where they belong. */
export function elsewhere(self: JS, f: JS, a: JS, b: JS, c: JS, d: JS, handed: u32, R: Window<JS>, depth: u16): JS {
  const [base, count, areLaid] = [placeOfWindow(stack, R), handed & Handed.Count, (handed & Handed.AreLaid) !== 0];
  if (handed === Handed.Resumes) return E.resumeElsewhere(c as E.Resumable, d, base, depth);
  R.set(0, a);
  R.set(1, b);
  R.set(2, c);
  R.set(3, d);
  vm.depth = depth;
  setTop(base + count);
  const [fn, args] = [f as Closure, areLaid ? new Args(passing.from, passing.given) : new Args(base, count)];
  const target = (handed & Handed.ForTarget) !== 0 ? (passing.target as JSObject) : (handed & Handed.ForCallee) !== 0 ? fn : undefined;
  if (listening.at !== null) hear(fn, self, a);
  const code = fn.code;
  const isForPlait = code.entry === E.throughGate && (!code.isClass || target !== undefined);
  let entry = target === undefined ? code.call : code.entry;
  if (isForPlait && code.needsArguments) {
    const takes = code.notes!.plait!.takes;
    entry = (areLaid ? takes === Takes.Laid : suits(takes, count)) ? E.turnedAway(fn) : E.withCare;
  } else if (isForPlait && (code.parameters <= 4 || count >= code.parameters)) entry = E.turnedAway(fn);
  const result = entry(fn, self, args, target, null);
  setTop(base);
  return result;
}

export function constantOf(it: Plait, i: int): JS {
  return it.constant(i);
}

/** See single.ts. */
export function widened(x: raw64): number {
  "use inline";
  return floatOf32(int(bitsOf(x) & 0xffffffffn) >>> 0);
}

export function valueOfWord(how: int, word: u64, more: i32): JS {
  const low = int(word & 0xffffffffn);
  if (how === Held.RealInFrame) return more !== 0 ? floatOf32(low >>> 0) : floatOf(word);
  if (how === Held.Long) return (int(word >> 32n) | 0) * 4294967296 + low;
  return how === Held.Int ? (low + more) | 0 : how === Held.Uint ? low : low !== 0;
}

export function hasLabel(o: E.Loose, slot: Int<0, 31>, label: u16): boolean {
  "use inline";
  const its = o.ownShape.labels[slot];
  if (its === label) return true;
  rarely();
  return its === 0 && E.isLabelled(o, slot, label);
}

export function isTrue(v: JS): boolean {
  "use inline";
  if (v === true) return true;
  if (v === false) return false;
  rarely();
  return isTrueOtherwise(v);
}

export function isSomething(v: JS): boolean {
  "use inline";
  if (v instanceof JSObject) return true;
  if (v == null) return false;
  rarely();
  return typeof v === "boolean" ? v : isTrueAsItIs(v);
}

function isTrueOtherwise(v: JS): boolean {
  "use inline";
  if (v == null) return false;
  return v instanceof JSObject || isTrueAsItIs(v);
}

/** Of a number, a text, a symbol */
function isTrueAsItIs(v: JS): boolean {
  "use inline";
  return heldAsInt32(v) ? v !== 0 : typeof v === "number" ? v !== 0 && v === v : typeof v === "string" ? v.length > 0 : !(v instanceof E.JSBigInt) || v.size !== 0;
}

export function counts(v: JS): boolean {
  "use inline";
  if (heldAsInt32(v)) return v !== 0;
  if (typeof v === "number") return v !== 0 && v === v;
  rarely();
  return typeof v === "boolean" ? v : isTrueOtherwise(v);
}

const fetched = new Int32Array(1);

/** A part of another text is copied once parts have been fetched often enough to pay for it. */
export function staysPart(s: string): boolean {
  "use inline";
  if (isInParts(s) || s.length < 256) return true;
  if (fetched[0] >= s.length >> 5) return false;
  fetched[0]++;
  return true;
}

export function flatIn(all: Fixed<JS>, i: u16, s: string): string {
  "use noinline";
  const it = flat(s);
  fetched[0] = 0;
  if (i < all.length && isSameWord(all[i], s)) all[i] = it;
  return it;
}

/** `text` is an atom. */
export function isText(v: string, text: string, length: u16): boolean {
  "use inline";
  return isSameWord(v, text) || (v.length === length && !isAtom(v) && (atLength(), isSameText(v, text)));
}

export function isInt(v: JS | Empty): boolean {
  "use inline";
  if (heldAsInt32(v)) return true;
  return false;
}

/** It has more digits than an integer of 32 bits. */
export function hasManyDigits(x: number): boolean {
  "use inline";
  return (bitsOf(x) & 0x1fffffn) !== 0n;
}

export function isNumber(v: JS | Empty): boolean {
  "use inline";
  return typeof v === "number";
}

export function sameText(a: string, b: string, isInPlace = false): boolean {
  "use inline";
  return isSameWord(a, b) || (a.length === b.length && !(isAtom(a) && isAtom(b)) && (isInPlace ? rarely() : atLength(), isSameText(a, b)));
}

export function strictly(a: JS, b: JS): boolean {
  "use inline";
  if (isSameWord(a, b)) return heldAsInt32(a) || typeof a !== "number" || (rarely(), a === a);
  if (heldAsInt32(a) && heldAsInt32(b)) return false;
  if (typeof a === "string") return typeof b === "string" && sameText(a, b);
  if (a instanceof JSObject || a == null || b == null) return false;
  rarely();
  return typeof a === "number" ? typeof b === "number" && a === b : a instanceof E.JSBigInt && E.areSame(a, b);
}

export const POWERS_OF_TEN = new Float64Array([1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22]);

export function groupOf(o: E.MatchArray, i: u32): JS {
  "use noinline";
  return o.groupOnceMore(i);
}

/** `to` is not beyond the end. */
export function cutIfFew(s: string, from: int, to: int, isWide: boolean): string | null {
  "use inline";
  if (from < 0) return null;
  if (from === to) return "";
  if (isWide) return ifWideOnce<string | null>(s, (units, at) => widePartIfFew(units, at + from, at + to), () => null);
  return ifNarrowOnce<string | null>(s, (units, at) => partIfFew(units, at + from, at + to), () => null);
}

export function matches(re: JS, s: string): boolean {
  "use noinline";
  const pattern = (re as E.RegExpObject).pattern;
  if (pattern.has(E.Flag.Global | E.Flag.Sticky)) return seekFromLast(re as E.RegExpObject, s) >= 0;
  const told = E.verdictOn(pattern.table, s);
  if (told === E.Verdict.Nothing) return pattern.noteAsked(), isFoundIn(pattern, s);
  if (told === E.Verdict.Yes) remember(pattern, s, E.THE_FIRST);
  return told === E.Verdict.Yes;
}

export function sought(re: JS, s: string): i32 {
  "use inline";
  return seekFromLast(re as E.RegExpObject, s);
}

export function soughtFrom(pattern: E.Pattern, s: string, from: u32): i32 {
  "use inline";
  return from > s.length ? -1 : seek(pattern, s, from);
}

export function matchFound(s: string, pattern: JS): JSArray {
  "use inline";
  return anyMatchArray(pattern as E.Pattern, s, false);
}

export function executed(re: JS, s: string): JS {
  "use inline";
  return sought(re, s) < 0 ? null : anyMatchArray((re as E.RegExpObject).pattern, s, false);
}

export function matched(re: JS, s: string): JS {
  "use inline";
  return matchPlainly(re as E.RegExpObject, s);
}

export function replaced(re: JS, s: string, by: string): string {
  "use inline";
  return replacePlainly(re as E.RegExpObject, s, by);
}

/** A number is held in one way only, unless it is none. */
export function sameValue(a: JS, b: JS): boolean {
  "use inline";
  if (isSameWord(a, b)) return true;
  if (heldAsInt32(a) || a == null || a instanceof E.Loose) return false;
  if (typeof a === "string") return typeof b === "string" && sameText(a, b);
  if (typeof a === "number") return a !== a && typeof b === "number" && b !== b;
  return a instanceof E.JSBigInt && (atLength(), E.areSame(a, b));
}

export function usualTag(v: JS): string {
  "use inline";
  if (v instanceof E.PlainObject) return "[object Object]";
  if (v instanceof JSArray) return "[object Array]";
  return typeof v === "string" ? "[object String]" : typeof v === "number" ? "[object Number]" : "";
}

export function isOfNoSort(v: JS): boolean {
  "use inline";
  return !(v instanceof E.JSObject) || v instanceof E.PlainObject || v instanceof JSArray;
}

/** Empty if a script has a say, or if it is refused. */
export function protoQuietly(v: JS, takesPrimitives: boolean): JS | Empty {
  if (v instanceof E.JSObject) return v.hidesProto() ? EMPTY : v.getProto();
  return (takesPrimitives ? E.protoOfPrimitive(v) : null) ?? EMPTY;
}

/** Where to look for its properties, if that is quickly said. */
export function startFor(v: JS): E.Loose {
  "use inline";
  if (v instanceof E.Loose) return v;
  rarely();
  return typeof v === "string" ? realm.stringProto : typeof v === "number" ? realm.numberProto : E.STRANGER;
}

export function seldom(v: JS): JS {
  "use inline";
  rarely();
  return v;
}

export function never(): boolean {
  "use inline";
  rarely();
  return false;
}

export function none(): i32 {
  "use inline";
  rarely();
  return -1;
}

export function pick(cases: E.Cases, v: JS, none: u16, factor: u16): i32 {
  "use inline";
  if (typeof v !== "string") return rarely(), none;
  const hash = hashIfKnown(v), at = cases.homeOf(hash, factor), text = cases.texts[at];
  const place = cases.places[at];
  if (hash > cases.sure) return isSameWord(text, v) ? place : none;
  rarely();
  if (isSameWord(text, v)) return place;
  const isNone = hash !== 0 && (E.isVacant(text) || (cases.sure !== 0xffffffff && ((hash ^ hashIfKnown(text)) & 0x7fffffff) !== 0));
  return isNone ? none : E.pickAmong(cases, v, none);
}

export function ofOne(which: u16, x: number): number {
  switch (which as One) {
    case One.Cbrt: return Math.cbrt(x);
    case One.Sinh: return Math.sinh(x);
    case One.Cosh: return Math.cosh(x);
    default: return Math.tanh(x);
  }
}

export const other = { it: 0 as number };

export function oneOfTwo(which: u16, x: number): number {
  const { sin, cos } = directionOf(x);
  other.it = which === One.Sin ? cos : sin;
  return which === One.Sin ? sin : cos;
}

export function ofTwo(which: u16, x: number, y: number): number {
  return which === Two.Mod ? x % y : which === Two.Pow ? x ** y : which === Two.Atan2 ? Math.atan2(x, y) : Math.hypot(x, y);
}

export function pushed(parent: Scope, info: E.ScopeInfo): Scope {
  return E.newScope(parent, info);
}

export function copyOf(scope: Scope): Scope {
  const copy = new Scope(scope.parent, scope.info, scope.vars.length);
  copyFixed(copy.vars, 0, scope.vars, 0, scope.vars.length);
  return copy;
}

export function copyOfSmall(scope: Scope): Scope {
  "use inline";
  const copy = new Scope(scope.parent, scope.info, 1);
  copy.vars[0] = scope.vars[0];
  return copy;
}

export function fittedFrom(it: Fitting, born: u16, R: Window<JS>): JSObject {
  const base = placeOfWindow(stack, R);
  setTop(base + it.count + 1);
  const begun = E.fittedWith(it.count === 0 ? 0 : it.final, it.count, R);
  const made = begun !== null && it.count <= E.MOST_FILLED ? begun : fittedOf(it, born, base, begun);
  setTop(base);
  return made;
}

export function fittedOf(it: Fitting, born: u16, base: u32, begun: JSObject | null): JSObject {
  "use noinline";
  const steps = it.steps, count = steps.length - 1;
  const made = begun ?? E.fittedIfPossible(steps[0], born, count);
  let i = made.shape.count;
  while (i < count && E.advancedTo(made, steps[i + 1], stack[base + i])) i++;
  if (i === count) return made;
  // To put it beside the fields can let plaits down.
  if (made instanceof E.Fitted) E.countLoss(finalOf(made), stack[base + i]);
  const loose = new E.PlainObject(steps[count], count + 2);
  for (i = 0; i < count; i++) loose.slots[i] = stack[base + i];
  loose.born = Born.Somewhere;
  return loose;
}

export function arrayFrom(base: u32, count: u16, born: u16, more: u16): JSArray {
  setTop(base + count);
  const made = born >= Born.First ? E.doublesFrom(new Args(base, count), born) : E.newArrayFrom(new Args(base, count), more);
  setTop(base);
  return made;
}

export function begunWithMany(first: JS, second: JS, third: JS, base: u32, more: u16): JSArray {
  setTop(base + more);
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, more + 11);
  elems.push(first, second, third);
  for (let i = 0; i < more; i++) elems.push(stack[base + i]);
  const made = E.newArray(elems);
  setTop(base);
  return made;
}

/** Where a few values are sorted */
export const room = weak<JSArray>(1);

export function restOfFull(all: JSArray, from: u16): JSArray | null {
  if (all.sparse) return null;
  const rest = E.arrayLike(all.elems, from);
  return rest.elems.includes(EMPTY) ? null : rest;
}

/** Room of a known size is quicker to get. */
export function holes(n: u32, shape: E.Shape): JSArray {
  "use inline";
  if (n > 8 || n === 0) return E.holes(n, shape);
  if (n > 4) return n > 6 ? (n === 8 ? E.holes(8, shape) : E.holes(7, shape)) : n === 6 ? E.holes(6, shape) : E.holes(5, shape);
  return n > 2 ? (n === 4 ? E.holes(4, shape) : E.holes(3, shape)) : n === 2 ? E.holes(2, shape) : E.holes(1, shape);
}

const placeBy = (i: i32, length: int): int => (i < 0 ? Math.max(length + i, 0) : Math.min(i, length));

export function filledList(o: JSArray, v: JS, from: i32, to: i32): boolean {
  "use noinline";
  if (o.sparse) return typeof v === "number" && E.isAllDoubles(o) && (o.doubles.fill(v, placeBy(from, o.doubles.length), placeBy(to, o.doubles.length)), true);
  const [start, end] = [placeBy(from, o.elems.length), placeBy(to, o.elems.length)];
  if (end - start > 64 || !heldAsInt32(v)) E.fillMany(o.elems, v, start, end);
  else for (let i = start; i < end; i++) o.elems[i] = v;
  return true;
}

export function filledTyped(o: E.TypedArray, v: JS, from: i32, to: i32): boolean {
  "use noinline";
  if (typeof v !== "number" || o.kind >= E.Elem.I64 || o.quick === 0 || o.block.isDetached) return false;
  const [start, end] = [placeBy(from, o.quick), placeBy(to, o.quick)];
  if (start < end) E.fillElements(o, v, start, end);
  return true;
}

export function copiedInto(o: E.TypedArray, from: JS, at: i32): boolean {
  "use noinline";
  if (from instanceof E.TypedArray && isCopied(o, from, at)) return true;
  if (!(from instanceof E.TypedArray) || (from.kind !== o.kind && (from.block === o.block || from.holdsBigInts !== o.holdsBigInts))) return false;
  const count = from.lengthNow();
  if (at < 0 || count < 0 || at + count > o.lengthNow()) return false;
  copyElements(o, at, from);
  return true;
}

export function movedWithin(o: E.TypedArray, to: i32, from: i32, end: i32): boolean {
  "use noinline";
  const n = o.lengthNow(), all = o.block.bytes;
  if (n < 0) return false;
  const [at, start] = [placeBy(to, n), placeBy(from, n)], stop = Math.min(placeBy(end, n), start + n - at);
  if (start < stop) move(all, o.offset + at * o.size, all.subarray(o.offset + start * o.size, o.offset + stop * o.size));
  return true;
}

export function arrayLike(literal: E.ArrayLiteral, born: u16, more: u16 = 0): JSArray {
  return (born >= Born.First ? E.doublesLike(literal, born) : null) ?? (more === 0 ? literal.make() : literal.withRoom(more));
}

export function stretched(o: JSArray, k: u32, value: JS): boolean {
  "use noinline";
  if (o instanceof E.Series) return o.put(k, value);
  if (o.sparse || k < o.elems.length || k > o.elems.length + 1024 || k >= 0x1000000) return false;
  extend(o.elems, k, EMPTY);
  o.elems.push(value);
  return true;
}

export function putLate(o: E.DoubleArray, k: u32, value: number): boolean {
  "use noinline";
  if (o.hasDoubles) return k === o.doubles.length && o.put(k, value);
  if (isInside(k, o.elems.length)) o.elems[k] = value;
  return isInside(k, o.elems.length);
}

export function getGlobal(c: Cache, mayBeMissing: boolean): JS {
  return c.holder.ownShape === c.own ? c.holder.slots[c.slot] : E.slowGetGlobal(c, mayBeMissing);
}

export function setGlobal(c: Cache, value: JS, strict: boolean): void {
  if (c.holder.ownShape === c.own) c.holder.slots[c.slot] = value;
  else E.slowSetGlobal(c, value, strict);
}

/** For traces. */
/** Below the arguments, where tail calls do not get. */
function noteCallee(f: JS, self: JS, base: u32, count: u16): Args {
  "use inline";
  E.frameBases[vm.depth & 0xffff] = base;
  [stack[base], stack[base + 1]] = [f, self];
  setTop(base + NOTED + count);
  return new Args(base + NOTED, count);
}

export function textOfPoint(it: i32): string {
  "use noinline";
  return textOfPair(0xd7c0 + (it >> 10), 0xdc00 + (it & 1023));
}

export function callAny(f: JS, self: JS, base: u32, count: u16): JS {
  const args = noteCallee(f, self, base, count);
  const result = f instanceof Closure ? f.code.call(f, self, args, undefined, null) : E.callee(f).call(self, args);
  setTop(base);
  return result;
}


export function bigOf(word: u64, isSigned: u16): JS {
  "use noinline";
  return isSigned !== 0 ? E.bigFromI64(word) : E.bigFromU64(word);
}

let crossings: i32 = 0;

export function callCopy(f: JS, self: JS, base: u32, count: u16): JS {
  const fn = f as Closure;
  setTop(base + count);
  E.noteFriction();
  if (((crossings = (crossings + 1) | 0) & 4095) === 0) noteCallOfCopy(fn.code);
  const result = fn.code.call(fn, self, new Args(base, count), undefined, null);
  setTop(base);
  return result;
}

export function callNative(f: E.NativeFunction, self: JS, base: u32, count: u16): JS {
  setTop(base + count);
  const result = f.body(self, new Args(base, count), undefined);
  setTop(base);
  return result;
}

const hatched = weak<JSArray>(256);
let nests: i32 = 0;

/** The room grows at once, and shrinks by and by. */
function lookInto(nest: Nest, made: JSArray): void {
  "use noinline";
  if (nest.place < 0) nest.place = nests = (nests + 1) & 255;
  const before = nest.looks === 0 ? null : hatched[nest.place & 255];
  if (before != null) {
    const length = before.elems.length, wanted = length === 0 ? nest.least : Math.min(Math.max((length + 1) & ~1, 4), 32);
    nest.idle = wanted === 0 ? (nest.idle + 1) & 7 : 0;
    if (wanted !== 0 || nest.idle === 0) nest.room = (wanted >= nest.room || nest.room <= 4 ? wanted : Math.max(nest.room - 2, 4)) >>> 0;
  }
  hatched[nest.place & 255] = made;
  if (nest.looks < 40) nest.looks++;
  if (nest.looks > 8) nest.due = nest.looks < 40 ? 15 : 127;
}

function roomy(nest: Nest): JSArray {
  "use inline";
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, nest.room);
  return new JSArray(nest.shape, elems);
}

/** With so many of those */
export function hatch(nest: Nest, count: int, first: JS, second: JS, third: JS): JSArray {
  "use noinline";
  const made = nest.room > E.MOST_LODGED ? roomy(nest) : E.withRoomFor(nest.room, nest.shape);
  nest.due = (nest.due - 1) | 0;
  if (nest.due < 0) lookInto(nest, made);
  if (count > 0) made.elems.push(first);
  if (count > 1) made.elems.push(second);
  if (count > 2) made.elems.push(third);
  return made;
}

const heads = fixed<string>(256, ""), tails = fixed<string>(256, ""), wholes = fixed<string>(256, "");

function placeOfTwo(a: u32, b: u32): Int<0, 255> {
  "use inline";
  return (Math.imul(a, 31) + b) & 255;
}

export function nameAtHand(a: string, b: string): string | null {
  "use inline";
  const at = placeOfTwo(hashIfKnown(a), hashIfKnown(b));
  return isSameWord(heads[at], a) && isSameWord(tails[at], b) && isAtom(wholes[at]) ? wholes[at] : null;
}

export function nameOfTwo(a: string, b: string): string {
  if ((!isAtom(a) && a.length > 4) || (!isAtom(b) && b.length > 4) || a.length + b.length > 48) return E.concat(a, b);
  const at = placeOfTwo(identityHash(a), identityHash(b));
  if (isSameWord(heads[at], a) && isSameWord(tails[at], b)) return (wholes[at] = atom(wholes[at]));
  heads[at] = a;
  tails[at] = b;
  return (wholes[at] = E.concat(a, b));
}

export function canResize(o: JSArray, length: u32): boolean {
  "use inline";
  return !o.sparse && length <= o.elems.length + 1024 && length < 0xffff00;
}

export function resize(o: JSArray, length: u32): void {
  "use inline";
  if (length > o.elems.length) extend(o.elems, length, EMPTY);
  else o.elems.length = length;
}

export function lastPlaceOf(s: string, unit: u16): i32 {
  "use inline";
  const inFew = (units: Narrow, begin: u32): i32 => {
    let i = s.length - 1;
    while (i >= 0 && units.unit(begin + i) !== unit) i--;
    return i | 0;
  };
  const inAny = (): i32 => s.lastIndexOf(textOfUnit(unit)) | 0;
  return s.length > 64 ? inAny() : ifNarrowOnce<i32>(s, inFew, inAny);
}

/** The index for which it stands, or -1 */
export function placeInText(s: string): i32 {
  "use inline";
  const inTwo = (units: Narrow, begin: u32): i32 => {
    const first = (units.unit(begin) - 48) >>> 0, last = (units.unit(begin + s.length - 1) - 48) >>> 0;
    return last > 9 ? -1 : s.length === 1 ? last | 0 : first > 9 || first === 0 ? -1 : (first * 10 + last) | 0;
  };
  return s.length === 1 || s.length === 2 ? ifNarrowOnce<i32>(s, inTwo, none) : placeInLonger(s);
}

function placeInLonger(s: string): i32 {
  "use noinline";
  const i = E.arrayIndexOf(s);
  return i <= 0x7fffffff ? i | 0 : -1;
}

export function concat3(a: string, b: string, c: string): string {
  "use inline";
  return a.length + b.length + c.length <= 64 ? texts3Again(a, b, c) : E.concatFew(a, b, c, "", "");
}

const textsOfInts = fixed<string | null>(1024, null);

export function textAtHand(i: i32): string | null {
  "use inline";
  return isInside(i, 1024) ? textsOfInts[i] : (rarely(), E.lastTextOf(i));
}

export function textOfInt(i: i32): string {
  "use inline";
  const made = E.toStr(i);
  if (isInside(i, 1024)) textsOfInts[i] = made;
  return made;
}

/** `what` has `count` units, and `width` or more. */
export function hasAt(s: string, at: i32, what: Narrow, count: u16, width: u8, isSame: (units: Narrow, i: u32) => boolean): boolean {
  "use inline";
  if ((at >>> 0) + count > s.length) return rarely(), false;
  const inNarrow = (units: Narrow, from: int): boolean => {
    check(count >= width && count <= what.length && from + (at >>> 0) + count <= units.length);
    return isSame(units, (from + at) >>> 0);
  };
  return ifNarrow<boolean>(s, inNarrow, () => (rarely(), wideHasAt(s, at, what)));
}

export function pastText(s: Narrow, at: i32, what: Narrow, count: u16, width: u8, isSame: (units: Narrow, i: u32) => boolean): i32 {
  "use inline";
  check(count >= width && count <= what.length);
  return (at >>> 0) + count <= s.length && isSame(s, at >>> 0) ? (at + count) | 0 : -1;
}

/** `table` says of each unit whether it counts. */
export function pastSome(s: Narrow, at: i32, table: Narrow, least: u16, most: u16): i32 {
  "use inline";
  check(table.length >= 256);
  const from = at >>> 0, end = Math.min(s.length, from + most);
  if (from >= end) return rarely(), least === 0 ? at : -1;
  let k = from;
  while (table.unit(s.unit(k)) !== 0) if (++k >= end) break;
  return k - from >= least ? k | 0 : -1;
}

export function pastRun(s: Narrow, from: u32, table: Narrow, least: u16): i32 {
  "use inline";
  check(table.length >= 256);
  if (from >= s.length) return rarely(), least === 0 ? from | 0 : -1;
  let k = from;
  while (table.unit(s.unit(k)) !== 0) if (++k >= s.length) break;
  return k - from >= least ? k | 0 : -1;
}

export function endOfRun(s: Narrow, from: u32, end: int, table: Narrow): i32 {
  "use inline";
  check(table.length >= 256);
  if (from >= end) return rarely(), from | 0;
  let k = from;
  while (table.unit(s.unit(k)) !== 0) if (++k >= end) break;
  return k | 0;
}

export function untilEither(s: Narrow, from: u32, end: int, one: u16, other: u16): u32 {
  "use inline";
  if (from >= end) return rarely(), from;
  let k = from;
  while (s.unit(k) !== one && s.unit(k) !== other) if (++k >= end) break;
  return k;
}

/** See `Stretch.table`. */
export function endOfEscaped(s: Narrow, from: u32, table: Narrow): i32 {
  "use inline";
  check(table.length >= 256);
  if (from >= s.length) return rarely(), from | 0;
  let k = from;
  do {
    const it = table.unit(s.unit(k));
    if ((it & 1) !== 0) k++;
    else if ((it & 2) !== 0 && k + 1 < s.length && (table.unit(s.unit(k + 1)) & 4) !== 0) k += 2;
    else break;
  } while (k < s.length);
  return k | 0;
}

/** From the end, and no further than `least` */
export function backOverRun(s: Narrow, least: u32, table: Narrow): i32 {
  "use inline";
  check(table.length >= 256);
  let k = s.length;
  if (k <= least) return rarely(), k | 0;
  while (table.unit(s.unit(k - 1)) !== 0) if (--k <= least) break;
  return k | 0;
}

/** In a short list, or -1. Less if it takes longer to tell. */
export function placeOfWord(all: (JS | Empty)[], v: JS): i32 {
  "use inline";
  if (all.length > 8 || (heldAsInt32(v) ? v === 0 : !(v instanceof JSObject))) return rarely(), -2;
  for (let i = 0; i < all.length; i++) if (isSameWord(all[i], v)) return i & 7;
  return -1;
}

export function placeOfAtom(all: (JS | Empty)[], v: JS): i32 {
  "use inline";
  if (all.length > 8 || typeof v !== "string" || !isAtom(v)) return rarely(), -2;
  for (let i = 0; i < all.length; i++) {
    const it = all[i];
    if (isSameWord(it, v)) return i & 7;
    if (typeof it === "string" && !isAtom(it)) return rarely(), -2;
  }
  return -1;
}

function wideHasAt(s: string, at: i32, what: Narrow): boolean {
  "use noinline";
  return s.startsWith(what.text(0, what.length), at);
}

/** `count` is at most four, and there are so many from `start` on. */
export function fewOf(all: (JS | Empty)[], start: u32, count: u32): JSArray {
  "use inline";
  const at = (i: u32): JS | Empty => (i < count ? all[start + i] : EMPTY);
  return new E.ArrayOf4(realm.arrayShape, Math.min(count, 4), at(0), at(1), at(2), at(3));
}

export function partOf(o: JSArray, from: i32, to: i32): JSArray {
  "use inline";
  const n = o.elems.length;
  const [start, end] = [from < 0 ? Math.max(n + from, 0) : from, to < 0 ? n + to : Math.min(to, n)];
  return E.arrayLike(o.elems, start, Math.max(end, 0));
}

export function listOfKeyed(over: E.Collection, gives: E.Gives, following: u16): JSArray {
  "use inline";
  const made = E.withRoomFor(over.size + following);
  makeRoom(made.elems, (over.size + following) >>> 0);
  for (let i = over.first; i < over.entries.length; i++) {
    const key = over.entries[i].key, value = over.entries[i].value;
    if (key !== EMPTY) made.elems.push(gives === E.Gives.Keys ? key : gives === E.Gives.Values ? value : E.newPair(key, value));
  }
  return made;
}

/** Whether it has got another badge just now */
export function awarded(v: JS): boolean {
  "use inline";
  if (!(v instanceof E.PlainObject)) return false;
  const old = badgeOf(v);
  v.takeBadge();
  return badgeOf(v) !== old;
}

export function noteWhyNot(v: JS, asked: Asked): void {
  "use inline";
  if (asked === Asked.InPassing) return;
  if (!(v instanceof E.PlainObject)) reason.exactly = Why.Kind;
  else if (asked === Asked.Within && v.slots !== v.inline) reason.exactly = Why.Grown;
}

/** It stands for three tests. */
export function lookForBadge(v: JS, wanted: u16): void {
  "use inline";
  if (!(v instanceof E.PlainObject)) reason.exactly = Why.Kind;
  else if (!awarded(v) || badgeOf(v) !== wanted) reason.exactly = v.ownShape.badge === wanted || v.ownShape.otherBadge === wanted ? Why.Grown : Why.Shape;
  else if ((v.ownShape.awards | E.PINNED) < 255) v.ownShape.awards++;
}

export function begunWith(all: JSArray, next: JS, following: u16): JSArray {
  "use inline";
  const count = all.elems.length + following + (next instanceof JSArray ? Math.min(next.elems.length, 65536) : 0);
  if (count <= E.MOST_LODGED) {
    const few = E.withRoomFor(count);
    for (let i = 0; i < all.elems.length; i++) few.elems.push(E.orUndefined(all.elems[i]));
    return few;
  }
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, count);
  elems.push(...all.elems);
  E.closeHoles(elems, 0, all.elems);
  return E.newArray(elems);
}

/** `{ ...from`, and `more` are to come */
export function cloneOf(from: JS, more: u16, born: u16): E.PlainObject {
  const summary = from instanceof JSObject ? E.summaryOf(from) : null;
  const alike = summary !== null ? summary.cloned(from as JSObject, more) : E.cloneWithSeries(from, more);
  const made = alike ?? new E.PlainObject(realm.objectShape, Math.min((more + 6) & ~1, 64));
  made.born = born;
  if (alike === null) E.copyDataProperties(made, from, []);
  made.takeBadge();
  return made;
}

export function newAny(f: JS, base: u32, count: u16, born: u16, isBlind: boolean): JS {
  const args = noteCallee(f, TDZ, base, count);
  if (isBlind) E.wantMaker(f as Closure, args);
  const made = f instanceof Closure ? E.madeStraight(f, args, born) : EMPTY;
  const result = made !== EMPTY ? made : E.instantiateAny(f, args, born);
  setTop(base);
  return result;
}

/** What `new` hands to it. Undefined if there is more to it. */
export function bornFor(f: Closure, born: u16): JS {
  "use inline";
  const shape = f.usualShape();
  return f.code.newGate === 0 || shape === E.NO_SHAPE || (shape.begun & E.MADE_UNSEEN) === 0 ? undefined : E.ordinary(shape, Math.max(f.code.room, shape.room), born);
}

export function callSuper(parent: JS, made: JS, target: JS, base: u32, count: u16): JS {
  const result = E.superCall(parent, made, target as JSObject, noteCallee(parent, TDZ, base, count));
  setTop(base);
  return result;
}

export function binary(which: u16, a: JS, b: JS): JS {
  if (which >= Both.Delete) return E.deleteProperty(a, b, which === Both.DeleteStrictly);
  return which === Arith.Add ? E.slowAdd(a, b) : E.arithmetic(which as Arith, a, b);
}

export function orderOfBigs(a: JS, b: JS): i32 {
  return a instanceof E.JSBigInt && b instanceof E.JSBigInt ? E.compareBigs(a, b) | 0 : 0;
}

export function ofBigs(which: u16, a: JS, b: JS): JS {
  if (!(a instanceof E.JSBigInt && b instanceof E.JSBigInt)) return undefined;
  return which === Arith.Add ? E.addBigs(a, b) : which === Arith.Mul ? E.multiplyBigs(a, b) : E.bigOp(which as Arith, a, b);
}

export function holds(which: u16, a: JS, b: JS): boolean {
  switch (which as Test) {
    case Test.Lt: return E.compare(a, b) < 0;
    case Test.Le: return E.compare(a, b) <= 0;
    case Test.Gt: return E.compare(a, b) > 0;
    case Test.Ge: return E.compare(a, b) >= 0;
    case Test.Eq: return E.looseEquals(a, b);
    case Test.InstanceOf: return E.isInstance(a, b);
    default: return E.isKeyIn(a, b, 0, 0);
  }
}

export function unary(op: u16, v: JS): JS {
  switch (op as Op) {
    case Op.Inc: return E.slowStep(v, 1);
    case Op.Dec: return E.slowStep(v, -1);
    case Op.Neg: return E.negate(v);
    case Op.BitNot: return E.complement(v);
    case Op.ToNumber: return E.toNumber(v);
    case Op.ToNumeric: return E.toNumeric(v);
    case Op.ToStr: return E.toStr(v);
    case Op.ToText: return E.toText(v);
    case Op.ToKey: return v instanceof JSObject ? E.keyToValue(E.toKey(v)) : v;
    case Op.ToObject: return E.toObject(v);
    case Op.This: return v == null ? realm.global : E.toObject(v);
    case Op.NewRegExp: return E.newRegExp(v as E.Pattern);
    case Op.Template: return E.templateObject(v as E.TemplateSite);
    case Op.ForIn: return E.enumerate(v);
    case Op.GetIter: return E.iterate(v);
    case Op.ThisOfResolved: return E.thisOfResolved(v);
    case Op.GetAsyncIter: return E.getAsyncIterator(v);
    case Op.ImportMeta: return E.importMeta((v as Closure).code.source);
    case Op.SuperBase: return (v as Closure).shape.proto;
    case Op.SuperHome: return (v as Closure).home!.shape.proto;
    default: return E.importedValue(v as E.Import);
  }
}

export function effect(op: u16, a: JS, b: JS, c: JS, n: u16): void {
  if (op === Op.IterClose) return E.isClosed(a) ? undefined : E.iterFor(a, b).close();
  if (op === Op.InitElem) E.initElem(a as JSObject, b, c);
  else if (op === Op.DefineMethod) E.defineMethod(a, b, c, n);
  else if (op === Op.ArraySpread) E.spread(a as JSArray, b, 0, n);
  else if (op === Op.ArrayHole) (a as JSArray).elems.push(EMPTY);
  else if (op === Op.SetResolved) E.setResolved(a, b as Atom, c, n !== 0);
  else if (op === Op.SetHome) (a as Closure).home = b as JSObject;
  else if (op === Op.SetName) (a as Closure).nameByKey(E.toKey(b), n === 0 ? "" : n === 1 ? "get " : "set ");
  else if (op === Op.SetProtoOf) void ((b instanceof JSObject || b === null) && (a as JSObject).setProto(b));
  else if (op === Op.SetFields) (a as Closure).fields = b as Closure;
  else if (op === Op.DefineProp) E.initProp(a, b as Cache, c, n);
  else if (op === Op.IterCloseQuietly && !E.isClosed(a)) E.iterFor(a, b).closeQuietly();
  else if (op === Op.DerivedResult) E.derivedResult(a, b as Closure);
}

/** After the instructions come the numbers of `Inner`. What else it takes is at `base`. */
export function another(op: u16, a: JS, b: JS, c: JS, base: u32): JS {
  if (op >= INNER) return E.givesBirth(op - INNER) ? E.innerArray(op - INNER, a, b, (c as int) & 0xffff, 0) : E.inner(op - INNER, a, b, c, 0, 0);
  switch (op as Op) {
    case Op.CallSpread: return E.apply(E.callee(a), b, c);
    case Op.NewSpread: return E.constructFrom(E.expectConstructor(a), c as JSObject, b as JSObject);
    case Op.DerivedResult: return a === undefined ? b : a;
    case Op.NewClass: return E.makeClass(a as Closure, c !== 0, b);
    case Op.PrivateIn: return E.hasPrivate(a, b as Cache, c);
    case Op.HasGlobal: return realm.lexicals.hasOwn((a as Cache).key) || realm.global.has((a as Cache).key);
    case Op.GetMethod: return E.getMethod(a, b as E.Key);
    case Op.DisposeMethod: return E.disposeMethod(a);
    case Op.PatternIter: return a instanceof JSArray && E.iteratesPlainly(a) ? a : E.iterate(a);
    case Op.IterStep: return orDone(E.slowStepAt(a, (b as int) & 0xffff));
    case Op.IterParts: return orDone(E.valueOfResult(E.expectResult(a)));
    case Op.IterRest: return E.restAt(a, (b as int) & 0xffff, 0);
    case Op.IterExpose: return (a as E.Iter).exposed();
    case Op.GetIter: return E.iterGiven(a, true);
    case Op.IterNext:
    case Op.IterNextPair: {
      const pair = op === Op.IterNext ? E.unpack(a, (b as int) & 0xffff) : (a as E.Iter).stepPair((b as int) & 0xffff);
      passing.second = pair.second;
      return orDone(pair.first);
    }
    case Op.Resolve: return E.resolve(a as Scope, b as Atom);
    case Op.GetResolved: return E.getResolved(a, b as Atom, ((c as int) & 1) !== 0, (c as int) > 1);
    case Op.GetSuper: return E.toObject(a).get(E.toKey(c), b);
    case Op.SetSuper:
      E.setSuper(a, b, stack[base], c, (stack[base + 2] as int) & 0xffff, stack[base + 1] as Cache);
      return undefined;
    case Op.InitKeyed:
      E.initKeyed(a, stack[base] as Cache, b, c);
      return undefined;
  }
  setTop(base + (c as int));
  E.copyProperties(a as JSObject, b, new Args(base, (c as int) >>> 0));
  setTop(base);
  return undefined;
}

export const INNER = 256;

/** In the upper byte of `how`: how many to leave out. `from`: below zero if the arguments are at `base`. */
export function argumentsLaid(callee: JS, scope: JS, count: u16, base: u32): E.Loose {
  setTop(base + count);
  const made = E.argumentsFor(callee, scope, new Args(base, count));
  setTop(base);
  return made as E.Loose;
}

export function ofGiven(how: u16, v: JS, from: i32, count: i32, base: u32): JS {
  const [op, args] = [how & 255, new Args(from < 0 ? base + 1 : from, count >>> 0)];
  setTop(from < 0 ? base + 1 + count : base + 1);
  let result: JS = undefined;
  if (op === Op.NoteArguments) E.noteArguments(vm.depth & 0xffff, args);
  else if (op === Op.CallForward) result = E.forward(v, stack[base], args.from(how >> 8));
  else if (op === Op.ArgumentsObject) result = E.argumentsOf(v as Closure, args);
  else if (op === Op.Arguments) result = E.newArguments(args);
  else if (op === Op.MappedArguments) result = E.newMappedArguments(args, v as Closure, stack[base] as Scope);
  else result = E.newArrayFrom(args.from(how >> 8));
  setTop(base);
  return result;
}

export function orDone(v: JS | Empty): JS {
  "use inline";
  return v === EMPTY ? TDZ : v;
}

export function joined(R: Window<JS>, count: u16): string {
  const part = (i: u16): string => (i < count ? (R.get(i) as string) : "");
  const base = placeOfWindow(stack, R);
  setTop(base + count);
  const made =
    sumOf(count, i => R.get(i & 7)) ??
    (count <= 5
      ? E.concatFew(part(0), part(1), part(2), part(3), part(4))
      : E.concatMany(part(0), part(1), part(2), part(3), part(4), part(5), part(6), part(7)));
  setTop(base);
  return made;
}

/** `TDZ` unless waiting for it would end well with the next job, which is this one. */
export function goesOn(v: JS, depth: u16): JS {
  "use inline";
  if (!E.isLastJob()) return TDZ;
  if (!(v instanceof JSObject)) return E.noteWentOn(depth), v;
  if (!(v instanceof E.JSPromise) || !v.isPristine() || v.state !== E.State.Fulfilled) return TDZ;
  E.noteWentOn(depth);
  v.handled = true;
  return v.value;
}

export function takenOver(it: E.GeneratorObject, base: u32): JS {
  setTop(base);
  return it.goOnWithout();
}

export function stepped(it: E.Iter, source: E.GeneratorObject, result: JS): JS {
  source.hasStopped();
  it.done = true;
  const v = source.passesOn() ? E.valueOfResult(result as JSObject) : source.isDone() ? EMPTY : result;
  it.done = v === EMPTY;
  return orDone(v);
}

export function delegates(f: JS): boolean {
  const isDirect = E.canRunAtOnce(f);
  if (isDirect) E.announce(undefined, f);
  return isDirect;
}

/** The way is 0 if it has done nothing, 1 at the end and 2 before. */
export function stepInner(it: JS, sent: JS): JS {
  const inner = it instanceof E.NativeIter ? it.source : null;
  if (inner instanceof E.GeneratorObject) {
    const v = inner.advance(sent);
    [passing.second, passing.way] = [inner.passesOn(), inner.isDone() ? 1 : 2];
    return v;
  }
  const v = inner !== null && inner.steps <= E.Steps.RegExpString ? inner.step() : TDZ;
  [passing.second, passing.way] = [false, v === TDZ ? 0 : v === EMPTY ? 1 : 2];
  return v === TDZ ? undefined : E.orUndefined(v);
}

/** `TDZ` at the end. */
export function step(it: JS): JS {
  return orDone(it instanceof E.NameEnumerator ? it.step() : it instanceof E.Enumerator ? it.step() : (it as E.Iter).step());
}

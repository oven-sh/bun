"use dough";
import { anywhere, aside, atLength, caseOf, takeStep, early, held, hold, sewn, unitsIn, usually, wear } from "dough";
import { atLeast as noShorter, bitOf, check, copyFixed, EMPTY, expose, exposeFor, fixed, guessCode, heldAsInt32, isGiven, isInlined, isInt32, lasts } from "dough";
import { bitsOf as rawBitsOf, bitsOf32, floatOf, int, u64, load16, load32, load64, numberOf, rawOf, rawOf32, store16, store32, store64, truncated, wrapU64 } from "dough";
import { isAsked, isAtStage, isBetween, isInside, isSameAsPart, isSameWord, isUsual, orderOfTexts, stackClear, stackSeen, staged } from "dough";
import { giveWay, isAstray, isClear, isCodeKnown, isCool, isGeneral, isNew, isMarked, isProfiled, isSpecialized, ignoresSign, isWrapper, restoreFrom, saveFor, mayBeNumber, oneOf, makeRoom, numberKnown, promiseCode, promiseKind, promiseNumber, rarely, stackGuard, unexpected, unusual, windowAt } from "dough";
import * as E from "./index.ts";
import { Args, Arith, arithmetic, Born, Closure, compare, Iter, JSArray, JSObject, Loose, Met, Op, Resumable, Scope, ScopeInfo } from "./index.ts";
import { frameBases, framePositions, frames, nativesCalled, realm, Settled, setTop, stack, Suspension, TDZ, toBoolean, vm } from "./index.ts";
import { asNumber } from "./index.ts";
import type { JS } from "./index.ts";


export function add(a: JS, b: JS): JS {
  "use inline";
  if (isSpecialized() && (E.isKnownBoolean(a) || E.isKnownBoolean(b))) {
    const x = asNumber(a), y = asNumber(b);
    if (heldAsInt32(x) && heldAsInt32(y)) return x + y;
    if (typeof x === "number" && typeof y === "number") return x + y;
  }
  if (mayBeNumber(a) && mayBeNumber(b)) {
    if (heldAsInt32(a) && heldAsInt32(b)) return a + b;
    if (!isCool() && typeof a === "number" && typeof b === "number") return a + b;
    rarely();
  }
  return E.slowAdd(a, b);
}

export function sub(a: JS, b: JS): JS {
  "use inline";
  if (heldAsInt32(a) && heldAsInt32(b)) return a - b;
  if (!isCool() && typeof a === "number" && typeof b === "number") return a - b;
  rarely();
  return arithmetic(Arith.Sub, a, b);
}

export function mul(a: JS, b: JS, into: u16): JS {
  "use inline";
  if (heldAsInt32(a) && heldAsInt32(b)) {
    const product = 0 + a * b;
    if (ignoresSign(into) || (a | b) >= 0 || product !== 0) return product;
    rarely();
  }
  if (!isCool() && typeof a === "number" && typeof b === "number") return a * b;
  rarely();
  return arithmetic(Arith.Mul, a, b);
}

function mulBy(a: JS, k: i16, into: u16): JS {
  "use inline";
  return isSpecialized() && k > 0 && heldAsInt32(a) ? 0 + a * k : mul(a, k, into);
}

export function div(a: JS, b: JS): JS {
  "use inline";
  if (typeof a === "number" && typeof b === "number") return a / b;
  rarely();
  return arithmetic(Arith.Div, a, b);
}

export function mod(a: JS, b: JS): JS {
  "use inline";
  if (heldAsInt32(a) && heldAsInt32(b)) {
    if (a >= 0 && b > 0) return isSpecialized() && E.isKnownWhole(a) && E.isKnownWhole(b) ? E.wholeRemainder(a, b) : 0 + (a % b);
    rarely();
  }
  if (isSpecialized() && !isCool() && typeof a === "number" && typeof b === "number" && !(E.isKnownInt32(a) && E.isKnownInt32(b))) {
    const by = E.divisorIn(b);
    if (E.isKnownWhole(a) && E.isKnownWhole(b)) {
      if (a >= 0 && b > 0) return E.wholeRemainder(a, b);
      if (E.yieldsLarge(a)) unexpected();
      rarely();
    } else if (by !== 0) {
      const cut = truncated(rawOf(rawBitsOf(a))), rest = wrapU64(cut) % u64(by);
      if (rawBitsOf(a) < 0x43e0000000000000n && Number(cut) === a) return by <= 0x80000000 ? int(rest & 0x7fffffffn) : by <= 0x100000000 ? int(rest & 0xffffffffn) : int(rest & 0xfffffffffffffn);
      if (E.yieldsLarge(a)) unexpected();
      rarely();
    }
  }
  if (!isCool() && typeof a === "number" && typeof b === "number") return a % b;
  rarely();
  return arithmetic(Arith.Mod, a, b);
}

function modInto(a: JS, b: JS, into: u16): JS {
  "use inline";
  if (isProfiled() && !isCool() && heldAsInt32(a) && heldAsInt32(b) && a < 0 && b > 0) {
    const rest = ((0 - a) >>> 0) % b;
    if (ignoresSign(into) || rest !== 0) return 0 - rest;
    rarely();
  }
  return mod(a, b);
}

function isThat(v: JS, n: i32): boolean {
  "use inline";
  return isSpecialized() && E.isKnownNumber(v) && typeof v === "number" ? +v === +n : v === n;
}

function power(a: JS, b: JS): JS {
  "use inline";
  if (isProfiled() && E.isLiteral(a) && a === 2 && heldAsInt32(b) && b >= 0 && b < 32) return (1 << b) >>> 0;
  if (!isCool() && typeof a === "number" && typeof b === "number") return a ** b;
  rarely();
  return arithmetic(Arith.Pow, a, b);
}

function counted(v: JS): JS {
  "use inline";
  return typeof v === "boolean" ? bitOf(v) : v === undefined ? 0 : v;
}

function rare(op: Arith, a: JS, b: JS): JS {
  "use inline";
  rarely();
  if (isProfiled() && op >= Arith.Shl) {
    const x = counted(a);
    const y = counted(b);
    if (heldAsInt32(x) && heldAsInt32(y)) {
      if (op < Arith.And) return op === Arith.Shl ? x << y : op === Arith.Shr ? x >> y : x >>> y;
      return op === Arith.And ? x & y : op === Arith.Or ? x | y : x ^ y;
    }
  }
  return arithmetic(op, a, b);
}

/** As far as a general copy knows. */
function isNumber(x: JS): boolean {
  "use inline";
  return isGeneral() && E.isKnownNumber(x);
}

function isWhole(x: JS): boolean {
  "use inline";
  return isGeneral() && E.isKnownInt32(x);
}

function inDoubles(how: E.Reckons, x: JS, y: JS): boolean {
  "use inline";
  if (!isGeneral() || isCool() || (isWhole(x) && isWhole(y)) || !mayBeNumber(x) || !mayBeNumber(y)) return false;
  return how === E.Reckons.InDoubles || (how === E.Reckons.LikeOperands && ((isNumber(x) && !isWhole(x)) || (isNumber(y) && !isWhole(y))));
}

function reckon(op: Arith, x: number, y: number): number {
  "use inline";
  return op === Arith.Add ? x + y : op === Arith.Sub ? x - y : op === Arith.Mul ? x * y : x / y;
}

/** The other operand is a number. */
function doubleOf(op: Arith, x: JS): number {
  "use inline";
  if (typeof x === "number") return x;
  rarely();
  return E.besideNumber(op, x);
}

/** Or else the interpreter goes on with the next instruction. */
function expectNumber(R: Window<JS>, r: u16, after: u32): void {
  "use inline";
  const result = R.get(r);
  if (isNumber(result)) return;
  if (typeof result !== "number") giveWay(after);
  R.set(r, (result as number) * 1);
}

function putDouble(R: Window<JS>, into: u16, op: Arith, x: JS, y: JS, after: u32): void {
  "use inline";
  if (op !== Arith.Add && (isNumber(x) || isNumber(y))) return R.set(into, reckon(op, doubleOf(op, x), doubleOf(op, y)));
  if (typeof x === "number" && typeof y === "number") return R.set(into, reckon(op, x, y));
  rarely();
  R.set(into, op === Arith.Add ? E.slowAdd(x, y) : arithmetic(op, x, y));
  expectNumber(R, into, after);
}

/** Of what is known to be an `i32`, and is to stay one. */
function counted32(x: JS, by: i32, pc: u32): i32 {
  "use inline";
  const sum = (x as i32) + by;
  if (sum < -2147483648 || sum > 2147483647) giveWay(pc);
  return sum | 0;
}

/** The other operand is a number. */
function bitsOf(op: Arith, x: JS): i32 {
  "use inline";
  if (heldAsInt32(x)) return x;
  if (isNumber(x)) return (x as number) | 0;
  rarely();
  return E.bitsBesideNumber(op, x);
}

function ordered(a: JS, b: JS): number {
  "use inline";
  rarely();
  if (isProfiled() && typeof a === "string" && typeof b === "string") return orderOfTexts(a, b);
  if (isProfiled() && (b === undefined ? typeof a === "number" : a === undefined && typeof b === "number")) return NaN;
  return compare(a, b);
}

function less(x: JS, y: JS): boolean {
  "use inline";
  const a = asNumber(x), b = asNumber(y);
  if (heldAsInt32(a) && heldAsInt32(b)) return a < b;
  return !isCool() && typeof a === "number" && typeof b === "number" ? a < b : ordered(a, b) < 0;
}

function atMost(x: JS, y: JS): boolean {
  "use inline";
  const a = asNumber(x), b = asNumber(y);
  if (heldAsInt32(a) && heldAsInt32(b)) return a <= b;
  return !isCool() && typeof a === "number" && typeof b === "number" ? a <= b : ordered(a, b) <= 0;
}

function greater(x: JS, y: JS): boolean {
  "use inline";
  const a = asNumber(x), b = asNumber(y);
  if (heldAsInt32(a) && heldAsInt32(b)) return a > b;
  return !isCool() && typeof a === "number" && typeof b === "number" ? a > b : ordered(a, b) > 0;
}

function atLeast(x: JS, y: JS): boolean {
  "use inline";
  const a = asNumber(x), b = asNumber(y);
  if (heldAsInt32(a) && heldAsInt32(b)) return a >= b;
  return !isCool() && typeof a === "number" && typeof b === "number" ? a >= b : ordered(a, b) >= 0;
}

function isUnit(v: JS): boolean {
  "use inline";
  return E.isLiteral(v) && (v == null || typeof v === "boolean");
}

function same(a: JS, b: JS): boolean {
  "use inline";
  if (numberKnown(b) !== 0) return numberKnown(a) !== 0 ? numberKnown(a) === numberKnown(b) : a instanceof E.JSSymbol && a.number === numberKnown(b);
  if (isSpecialized() && (isUnit(a) || isUnit(b))) return isSameWord(a, b);
  if (isCool()) return a instanceof JSObject ? a === b : E.strictEquals(a, b);
  if (isGeneral() && !isNumber(a) && !isNumber(b)) {
    if (E.isLiteral(a) || E.isLiteral(b)) return a === b;
    if (isSameWord(a, b)) return heldAsInt32(a) || typeof a !== "number" || a === a;
    if (heldAsInt32(a) && heldAsInt32(b)) return false;
    return (typeof a === "number" || typeof a === "string" || a instanceof E.JSBigInt) && E.areSame(a, b);
  }
  if (heldAsInt32(a) && heldAsInt32(b)) return a === b;
  if (isGeneral()) return typeof a === "number" && typeof b === "number" && a === b;
  if (a instanceof JSObject || a instanceof E.JSSymbol) return a === b;
  if (isSpecialized() && (a == null || typeof a === "boolean")) return a === b;
  if (isSpecialized() && typeof a === "string") return typeof b === "string" && (isBetween(a) ? isSameAsPart(a, b) : isBetween(b) ? isSameAsPart(b, a) : a === b);
  return typeof a === "number" && typeof b === "number" ? a === b : E.strictEquals(a, b);
}

function isOfType(v: JS, name: JS): boolean {
  "use inline";
  if (!isGeneral()) return E.typeOf(v) === name;
  if (name === "string") return typeof v === "string";
  if (name === "number") return typeof v === "number";
  if (name === "boolean") return typeof v === "boolean";
  if (name === "symbol") return v instanceof E.JSSymbol;
  if (name === "function") return v instanceof JSObject && (v.flags & (E.O.Callable | E.O.HTMLDDA)) === E.O.Callable;
  if (name === "object") return v instanceof JSObject ? (v.flags & (E.O.Callable | E.O.HTMLDDA)) === 0 : v === null;
  if (name === "undefined") return v === undefined || (v instanceof JSObject && (v.flags & E.O.HTMLDDA) !== 0);
  return E.typeOf(v) === name;
}

function loosely(a: JS, b: JS): boolean {
  "use inline";
  if (isCool()) return E.looseEquals(a, b);
  if (heldAsInt32(a) && heldAsInt32(b)) return a === b;
  if (isGeneral()) {
    if (E.isLiteral(b) && typeof b === "string" && typeof a === "string") return a === b;
    return a instanceof JSObject && b instanceof JSObject ? a === b : E.looseEquals(a, b);
  }
  if (isSpecialized() && a instanceof E.JSSymbol && b instanceof E.JSSymbol) return same(a, b);
  if (isSpecialized() && typeof a === "boolean" && typeof b === "boolean") return a === b;
  if (isSpecialized() && E.isKnownBoolean(a) && typeof b === "number") return bitOf(a as boolean) === b;
  if (isSpecialized() && E.isKnownBoolean(b) && typeof a === "number") return bitOf(b as boolean) === a;
  if (isSpecialized() && typeof a === "string" && typeof b === "string") return a === b;
  if (isSpecialized() && a instanceof JSObject && b instanceof JSObject) return a === b;
  if (isProfiled() && typeof a === "boolean" && typeof b === "boolean") return a === b;
  if (isProfiled() && a instanceof E.JSSymbol && b instanceof E.JSSymbol) return a === b;
  if (isProfiled() && a == null) return E.isNullish(b);
  if (isProfiled() && b == null) return E.isNullish(a);
  return typeof a === "number" && typeof b === "number" ? a === b : E.looseEquals(a, b);
}

function boxed(self: JS): JSObject {
  "use noinline";
  return self == null ? realm.global : E.toObject(self);
}

function boxedSeldom(self: JS): JSObject {
  "use inline";
  E.seldom();
  return boxed(self);
}

function signed(x: u16): i16 {
  return (x << 16) >> 16;
}

function position(low: u16, high: u16): u32 {
  return low + high * 65536;
}

function operands(R: Window<JS>, base: u32, first: u16, count: u16): Args {
  "use inline";
  if (isGeneral() && count === 0) return new Args(base, 0);
  expose(R, first, count);
  return new Args(isSpecialized() ? base + first : (base + first) >>> 0, count);
}

function smallArray(R: Window<JS>, first: u16, count: u16, room: u32): JSArray {
  "use inline";
  if (isProfiled() && room === 0) {
    const a = E.newArray([]);
    if (count > 0) makeRoom(a.elems, count);
    for (let i = 0; i < count; i++) a.elems.push(R.get((first + i) & 0xffff));
    return a;
  }
  const at = (i: int): JS | Empty => (i < count ? R.get((first + i) & 0xffff) : EMPTY);
  if (count + room > 4 && count + room <= 6) return new E.ArrayOf6(realm.arrayShape, count, at(0), at(1), at(2), at(3), at(4), at(5));
  if (count + room > 2 && count + room <= 4) return new E.ArrayOf4(realm.arrayShape, count, at(0), at(1), at(2), at(3));
  if (count + room > 0 && count + room <= 2) return new E.ArrayOf2(realm.arrayShape, count, at(0), at(1));
  const elems: (JS | Empty)[] = [];
  if (count + room > 0) makeRoom(elems, count + room);
  for (let i = 0; i < count; i++) elems.push(R.get((first + i) & 0xffff));
  return E.newArray(elems);
}

function omitsAsListed(code: E.Code, pc: u32, R: Window<JS>, K: Fixed<JS>, first: u16, count: u16): boolean {
  "use inline";
  if (code.listings[pc] === 0) return false;
  for (let i = 0; i < count; i++) if (R.get((first + i) & 0xffff) !== K[code.omitted[pc * 32 + i]]) return false;
  return true;
}

function exposeArguments(R: Window<JS>, code: E.Code, args: Args): void {
  "use inline";
  if (isGiven()) expose(R, (code.registers + 3) & 0xffff, args.length);
}

function isApply(f: JS): boolean {
  "use inline";
  return isProfiled() && f instanceof E.NativeFunction && f.isApply;
}

/** The elements of `list` are put in the registers from `first` on, if there are as many as usual. */
function isLaidOut(R: Window<JS>, list: JS, first: u16, code: E.Code, pc: u32): boolean {
  "use inline";
  if (!isProfiled() || code.lengths[pc] === 0) return false;
  if (list instanceof JSArray && E.isFull(list, code.lengths[pc] - 1)) {
    for (let i = 0; i < code.lengths[pc] - 1; i++) R.set((first + i) & 0xffff, E.orUndefined(list.elems[i]));
    return true;
  }
  unexpected();
  return false;
}

export function run(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  "use inline";
  return fn.code.entry(fn, self, args, newTarget, co);
}

/** `bound`: one more than the number of arguments that a bound function usually brings along. */
function invoke(f: JS, self: JS, args: Args, bound: u8 = 0, isNative: boolean = false, varies: boolean = false): JS {
  "use inline";
  if (isNative) {
    if (f instanceof E.NativeFunction && f.realm === realm) return f.body(self, args, undefined);
    rarely();
    return callAny(f, self, args);
  }
  if (isProfiled() && !isAstray() && bound >= E.BRIEF && f instanceof E.Brief && f.kinds === bound && f.realm === realm) return briefly(f, bound - E.BRIEF, args);
  if (f instanceof Closure) {
    guessCode(f, f.code);
    if (varies && !isCodeKnown(f)) E.spell(f.code);
    if (!(isCool() || isAstray()) || isCodeKnown(f)) return f.code.call(f, self, args, undefined, null);
  }
  E.seldom();
  aside();
  if (isGeneral() || isAstray()) return callAny(f, self, args);
  if (f instanceof E.NativeFunction && f.realm === realm) return f.body(self, args, undefined);
  atLength();
  if (isProfiled() && bound === E.UNCURRIED && f instanceof E.BoundFunction && f.isUncurried()) {
    const method = f.self;
    if (method instanceof E.NativeFunction && method.realm === realm) return method.body(args.at(0), args.from(1), undefined);
    if (method instanceof Closure) {
      guessCode(method, method.code);
      return method.code.call(method, args.at(0), args.from(1), undefined, null);
    }
  } else if (isProfiled() && f instanceof E.BoundFunction && f.bound.length === Math.max(bound - 1, 0)) {
    const target = f.target;
    if (bound === 1 && target instanceof E.NativeFunction && target.realm === realm) return target.body(f.self, args, undefined);
    if (target instanceof Closure) {
      guessCode(target, target.code);
      if (bound <= 1) return target.code.call(target, f.self, args, undefined, null);
      if (bound === 2 && args.length === 0) return E.call1(target, f.self, f.bound[0]);
      if (bound === 2 && args.length === 1) return E.call2(target, f.self, f.bound[0], args.at(0));
      if (bound === 2 && args.length === 2) return E.call3(target, f.self, f.bound[0], args.at(0), args.at(1));
      if (bound === 2 && args.length === 3) return E.call4(target, f.self, f.bound[0], args.at(0), args.at(1), args.at(2));
      if (bound === 3 && args.length === 0) return E.call2(target, f.self, f.bound[0], f.bound[1]);
      if (bound === 3 && args.length === 1) return E.call3(target, f.self, f.bound[0], f.bound[1], args.at(0));
    }
  }
  if (isProfiled() && f instanceof E.Resolve) return f.call(self, args);
  E.noteUnusual();
  if (isProfiled() && bound !== 0) rarely();
  return isSpecialized() ? callAny(f, self, args) : E.callee(f).call(self, args);
}

function wordFor(f: E.Brief, args: Args, i: u32, kinds: int): u64 {
  "use inline";
  if (i >= (kinds > 8 ? kinds - 8 : kinds)) return 0n;
  const v = args.at(i);
  if (kinds <= 8) return u64(E.toInt32(v) >>> 0);
  const kind = (f.takes >>> (4 * i)) & 15;
  if (typeof v !== "number" || kind > 1) return f.wordFor(i, v);
  return kind === 0 ? u64(E.toInt32(v) >>> 0) : rawBitsOf(v);
}

function briefly(f: E.Brief, kinds: int, args: Args): JS {
  "use inline";
  const given = kinds % 13, a = wordFor(f, args, 0, given), b = wordFor(f, args, 1, given), c = wordFor(f, args, 2, given), d = wordFor(f, args, 3, given);
  if (given > 4 && given <= 8) f.putAside(wordFor(f, args, 4, given), wordFor(f, args, 5, given), wordFor(f, args, 6, given), wordFor(f, args, 7, given));
  const word = f.callBriefly(a, b, c, d);
  return kinds < 13 ? undefined : kinds < 26 ? int(word & 0xffffffffn) | 0 : kinds < 39 ? floatOf(word) : f.resultOf(word);
}

function callsNative(code: E.Code, pc: u32): boolean {
  "use inline";
  return isGeneral() && !isCool() && code.callsNative[pc] !== 0;
}

function varies(code: E.Code, pc: u32): boolean {
  "use inline";
  return isProfiled() && code.varies[pc] !== 0;
}

function inPlace(place: u8, serial: u32, self: JS, args: Args): JS {
  "use inline";
  const native = E.usual[place & 63];
  promiseCode(native, -serial);
  return native.body(self, args, undefined);
}

function callAny(f: JS, self: JS, args: Args): JS {
  "use noinline";
  if (f instanceof Closure) return invoke(f, self, args);
  const [depth, native] = [vm.depth & 0xffff, E.withoutFrame(f, self)];
  nativesCalled[depth] = native instanceof E.NativeFunction ? native.place : 0;
  const result = invoke(f, self, args);
  nativesCalled[depth] = 0;
  return result;
}

export function ordinary(shape: E.Shape, room: u32, born: u16): JSObject {
  "use inline";
  if (born >= Born.Fits) return E.fittedIfPossible(shape, born, room);
  const made = new E.PlainObject(shape, room);
  made.born = born;
  made.takeBadge();
  shape.begun = (shape.begun + 1) >>> 0;
  return made;
}

function fitted(first: u32, final: u32, wanted: u32): JSObject {
  "use inline";
  if (!isClear(E.promises.broken, wanted)) unexpected();
  const made = staged(first, final) as E.Fitted;
  made.flags = E.O.Extensible;
  return made;
}

/** For what makes its object itself. */
function construct(f: JS, args: Args, newTarget: JSObject | null): JS {
  "use inline";
  if (f instanceof Closure && f.code.isDerived) {
    const result = run(f, undefined, args, newTarget ?? f, null);
    return result instanceof JSObject ? result : E.derivedResult(result, f);
  }
  if (f instanceof E.NativeFunction && f.realm === realm && (f.flags & E.O.Constructor) !== 0) return f.body(undefined, args, newTarget ?? f) as JSObject;
  E.noteUnusual();
  const c = E.expectConstructor(f);
  return newTarget !== null ? c.construct(args, newTarget) : E.bared(c.construct(args, c));
}

function instantiate(f: JS, args: Args, root: u32, room: u32, known: E.Shape | null, born: u16, first: u32, wanted: u32, renews: boolean): JS {
  "use inline";
  if (f instanceof Closure) guessCode(f, f.code);
  if (isGeneral() && !isCodeKnown(f)) return instantiateAny(f, args, born);
  if (isProfiled() && born === Born.Fits && first === 0 && f instanceof Closure && isCodeKnown(f) && f.code.firstStage !== 0 && f.usualShape().stage === f.code.firstStage) {
    const made = fitted(f.code.firstStage, f.code.lastStage, f.code.isWanted);
    return outcome(f, run(f, made, args, f, null), made);
  }
  if (!(f instanceof Closure) || !(f.code.isBase || (f.code.isDerived && (root !== 0 || f.hasPlainBase())))) {
    atLength();
    return (born >= Born.First && born <= Born.Doubles && f === realm.arrayConstructor ? E.constructDoubles(args, born) : null) ?? construct(f, args, null);
  }
  const shape = known ?? (root !== 0 && !renews ? f.usualShape() : f.instanceShape());
  const fits = first !== 0 && (known !== null || shape.stage === first);
  if (first !== 0 ? !fits : root !== 0 && !isMarked(shape, shape.layout, root, root)) unexpected();
  const made = fits ? fitted(first, born - Born.Fits, wanted) : ordinary(shape, root !== 0 ? room : Math.max(f.code.room, shape.room), born);
  if (isProfiled() && !isCodeKnown(f)) E.spell(f.code);
  const result = run(f, made, args, f, null);
  if (!isProfiled() && made.shape.count > f.code.room) f.code.room = Math.min(made.shape.count, 64);
  return outcome(f, result, made);
}

export function instantiateAny(f: JS, args: Args, born: u16): JS {
  "use noinline";
  return instantiate(f, args, 0, 0, null, born, 0, 0, false);
}

export function outcome(f: Closure, result: JS, made: JSObject): JSObject {
  "use inline";
  return result instanceof JSObject ? result : f.code.isDerived ? E.derivedResult(result, f) : made;
}

export function superCall(parent: JS, made: JS, newTarget: JSObject, args: Args): JSObject {
  if (made instanceof JSObject && parent instanceof Closure && parent.code.isConstructor) return outcome(parent, run(parent, made, args, newTarget, null), made);
  return made instanceof JSObject && parent === realm.objectConstructor ? made : (construct(parent, args, newTarget) as JSObject);
}

function restLength(code: E.Code, args: Args): u32 {
  "use inline";
  return Math.max(args.length - code.parameters, 0);
}

function inOtherRealm(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  "use cold";
  if (fn.realm.era.isGone) return void (co === null || (co.how = E.Suspension.None));
  if (fn.realm === E.outlasting.other) return E.withHost<JS>(false, () => inOtherRealm(fn, self, args, newTarget, co));
  const before = realm;
  E.setRealm(fn.realm);
  const result = run(fn, self, args, newTarget, co);
  E.setRealm(before);
  return result;
}

function elsewhere(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  "use cold";
  return fn.realm !== realm ? inOtherRealm(fn, self, args, newTarget, co) : E.interpreter.run(fn, self, args, newTarget, co);
}

export function newScope(parent: Scope, info: ScopeInfo): Scope {
  const s = new Scope(parent, info, info.initial.length);
  copyFixed(s.vars, 0, info.initial, 0, info.initial.length);
  return s;
}

function smallScope(parent: Scope, info: ScopeInfo, size: u32, holes: u32): Scope {
  "use inline";
  const s = new Scope(parent, info, size);
  for (let i = 0; i < size; i++) if (((holes >>> i) & 1) !== 0) s.vars[i] = TDZ;
  return s;
}

function callsTwin(f: JS, self: JS, args: Args, twin: E.Code): boolean {
  "use inline";
  if (!isProfiled() && !E.observing.isClose && !twin.isNative && !twin.makesDoubles && !E.trials.areOn && !E.goesFar(twin, self, args.at(0))) return false;
  return f instanceof E.NativeFunction && f.serial !== 0 && E.canStandIn(twin, f, self, args.at(0), args.at(1));
}

function noteChange(s: Scope, i: u16, value: JS): void {
  "use inline";
  const [writes, old] = [s.info.writes, s.vars[i]];
  if (writes !== null && writes[i] < E.Assigned.ByOwner && old !== undefined && old !== TDZ && !isSameWord(old, value)) E.noteChanging(s.info, i, true);
}

function up(from: Scope, hops: u16): Scope {
  "use inline";
  let s = from;
  for (let i = hops; i > 0; i--) s = s.parent!;
  return s;
}

function isSingle(code: E.Code, pc: u32): boolean {
  "use inline";
  if (!isSpecialized() || isGeneral() || code.singles[pc] === 0) return false;
  if (code.guards[pc] !== 0 && !isClear(E.promises.broken, code.guards[pc])) unexpected();
  return true;
}

function single(code: E.Code, pc: u32): Fixed<JS> {
  "use inline";
  return noShorter(E.knownScopes[code.singles[pc]]!, code.places[pc + 1]);
}

function scoped(code: E.Code, pc: u32, s: Scope, i: u16): JS {
  "use inline";
  const v = s.vars[i];
  if (isSpecialized() && !isGeneral() && code.lasting[pc] !== E.Lasting.No) lasts(v, s, i, code.lasting[pc] === E.Lasting.OwnFunction);
  return v;
}

function fromSingle(code: E.Code, pc: u32, i: u16): JS {
  "use inline";
  return isSettled(code, pc) ? settled(code, pc) : single(code, pc)[i];
}

function asWritten(code: E.Code, pc: u32, v: JS): JS {
  "use inline";
  if (!isProfiled() || isGeneral() || code.literals[pc] === Infinity) return v;
  if (isSameWord(v, code.literals[pc])) return code.literals[pc];
  unexpected();
  return v;
}

function isPromised(code: E.Code, pc: u32): boolean {
  "use inline";
  if (!isProfiled() || code.bits[pc] === 0) return false;
  if (isClear(E.spoiled[code.bits[pc] & (E.MOST_COPIES - 1)], code.bits[pc])) return true;
  unexpected();
  return false;
}

function knownRoot(code: E.Code, pc: u32, maker: JS): E.Shape | null {
  "use inline";
  if (!isPromised(code, pc)) return null;
  if (maker instanceof Closure && maker === E.knownClosures[code.makers[pc]]!) return E.knownShapes[code.places[pc]]!;
  unexpected();
  return null;
}

function isInstance(code: E.Code, pc: u32, v: JS, maker: JS): boolean {
  "use inline";
  const known = knownRoot(code, pc, maker);
  if (known === null) return E.isInstance(v, maker);
  if (code.lows[pc] !== 0 && isAtStage(v, code.usuals[pc], code.highs[pc])) return true;
  if (code.meetsOthers[pc] === 0) return E.inheritsFrom(v, known, maker as Closure);
  return v instanceof JSObject && E.inheritsFromKnown(v, code.places[pc], maker as Closure);
}

function isSettled(code: E.Code, pc: u32): boolean {
  "use inline";
  return isSpecialized() && !isGeneral() && code.settled[pc] !== Settled.No && (code.bits[pc] === 0 || isPromised(code, pc));
}

function gotten(code: E.Code, pc: u32, from: JS): JS {
  "use inline";
  const f = E.knownClosures[code.places[pc]]!;
  promiseCode(f, code.values[pc] | 0);
  promiseNumber(f, MAY_NOT_BE_READY);
  return f.code.call(f, from, new Args(vm.top, 0), undefined, null);
}

/** Said of a closure. The numbers of symbols are positive. */
const MAY_NOT_BE_READY = -1;

function settled(code: E.Code, pc: u32): JS {
  "use inline";
  const kind = code.settled[pc];
  const place = code.places[pc];
  if (kind === Settled.Literal) return code.values[pc];
  if (kind === Settled.Unit) return code.values[pc] === 2 ? null : code.values[pc] === 1;
  if (kind === Settled.Text) return E.knownTexts[place]!;
  if (kind === Settled.Symbol) {
    const symbol = E.knownSymbols[place]!;
    promiseNumber(symbol, code.values[pc] | 0);
    return symbol;
  }
  if (kind === Settled.Int) return E.knownInts[place];
  if (kind === Settled.Double) return E.knownDoubles[place];
  if (kind === Settled.Object) {
    const o = E.knownObjects[place]!;
    const what = code.values[pc] | 0;
    if (what !== 0) promiseKind(o, what & 31, what > 31 ? E.knownBlocks[what >> 5] : null);
    return o;
  }
  if (kind === Settled.RegExp) {
    const re = E.knownObjects[place]!;
    promiseKind(re, E.NUMBER_OF_REGEXP, null);
    return re;
  }
  if (kind === Settled.Brief) {
    const f = E.knownObjects[place]!;
    promiseKind(f, E.NUMBER_OF_BRIEF, null);
    return f;
  }
  if (kind === Settled.Native) {
    const native = E.knownNatives[place]!;
    promiseCode(native, -(code.values[pc] | 0));
    return native;
  }
  const f = E.knownClosures[place]!;
  promiseCode(f, code.values[pc] | 0);
  promiseNumber(f, MAY_NOT_BE_READY);
  return f;
}

function staysFound(code: E.Code, pc: u32): boolean {
  "use inline";
  return isProfiled() && !isGeneral() && (code.assigned[pc] & 3) > (isInlined() ? 0 : 1);
}

/** Its value is known, so it is still there. */
function isInMind(code: E.Code, pc: u32): boolean {
  "use inline";
  return isProfiled() && !isGeneral() && code.assigned[pc] > 7;
}

function holderOf(c: E.Cache, code: E.Code, pc: u32, isThere: boolean): E.Loose {
  "use inline";
  const holder = (code.assigned[pc] & 4) !== 0 ? realm.lexicals : realm.global;
  if (!isThere && holder.ownShape !== c.own) giveWay(pc);
  return holder;
}

function cacheAt(caches: Fixed<E.Cache>, gists: Fixed<E.Gist>, i: u16): E.Cache {
  "use inline";
  return isGeneral() ? gists[i].cache : sewn(caches, i);
}

function palOf(which: u8, first: E.Loose, second: E.Loose, third: E.Loose): E.Loose {
  "use inline";
  return (which & 3) === 1 ? first : (which & 3) === 2 ? second : third;
}

function findGlobal(c: E.Cache, mayBeMissing: boolean): JS {
  "use inline";
  E.seldom();
  return E.slowGetGlobal(c, mayBeMissing);
}

function lengthOf(v: JS, c: E.Cache, holds: u8): JS {
  "use inline";
  if (isGeneral() && !isCool() && c.look === E.Look.Both) return E.getLengthOfThis(v, c);
  if (v instanceof JSArray) {
    if (!isProfiled()) return v.shownLength;
    if ((holds & E.Holds.Doubles) !== 0 && v instanceof E.DoubleArray && v.sparse && v.doubles.length === v.sparseLength) return v.doubles.length;
    if (holds !== E.Holds.Doubles && !v.sparse) return v.elems.length;
    E.noteUnusual();
    return v.shownLength;
  }
  if (typeof v === "string") return isSpecialized() ? E.lengthOfText(v) : v.length;
  if (isNew()) unexpected();
  if (isCool() || isGeneral()) return E.slowGetLength(v, c);
  if (!(v instanceof E.TypedArray)) return E.getProp(v, c);
  const isPlain = v.shape.typedEpoch === E.epochs.protos;
  if (isProfiled()) {
    const n = v.wholeLength();
    if (isPlain && n > 0) return n;
    unusual();
  }
  return isPlain ? v.length : E.slowGetLength(v, c);
}

function stepped(v: JS, by: i32): JS {
  "use inline";
  rarely();
  return slowStep(v, by);
}

export function slowStep(v: JS, by: i32): JS {
  "use noinline";
  const n = E.toNumeric(v);
  return typeof n === "number" ? n + by : E.addBigs(n as E.JSBigInt, by > 0 ? E.BIG_ONE : E.MINUS_ONE);
}

function stepAt(it: JS, i: u16): JS | Empty {
  "use inline";
  if (it instanceof JSArray && i < it.elems.length) {
    const v = it.elems[i];
    if (v !== EMPTY) return v;
  }
  return E.slowStepAt(it, i);
}

export function isClosed(it: JS): boolean {
  "use inline";
  return it instanceof JSArray ? realm.arrayIterationIsPristine() : it == null || (it as Iter).done;
}

function nextOf(it: JS, depth: u16, pc: u32, met: u8): JS | Empty {
  "use inline";
  if (it instanceof E.ArrayIter) {
    const elems = it.array.elems;
    if (it.index < elems.length) {
      const v = elems[it.index];
      if ((isProfiled() && isUsual(v)) || v !== EMPTY) {
        it.index++;
        return v as JS;
      }
    }
    if (isProfiled() && it.index >= elems.length && !it.array.sparse) {
      it.done = true;
      return EMPTY;
    }
    if (isProfiled() || it.index < elems.length || it.array.sparse) E.noteUnusual();
    return it.step();
  }
  if (!isSpecialized()) framePositions[depth] = pc;
  return E.stepAsMet(it as Iter, met);
}

function mayResume(code: E.Code): boolean {
  "use inline";
  return !isSpecialized() || (code.isResumable && (!neverStops(code) || code.takesOver));
}

/** It only gets a `Resumable` from another form of the code. */
function neverStops(code: E.Code): boolean {
  "use inline";
  return isGeneral() && !code.canStop;
}

function isReentered(code: E.Code): boolean {
  "use inline";
  return isSpecialized() && code.isReentered;
}

function hasFrame(): boolean {
  "use inline";
  return !isInlined() && !isWrapper();
}

function suspend(co: Resumable, how: Suspension, R: Window<JS>, base: u32, pc: u32, scope: E.Scope, into: u16, code: E.Code, live: u32 = code.registers): void {
  "use inline";
  if (isProfiled()) {
    saveFor(R, noShorter(co.registers, code.registers), pc, into);
    return co.pause(how, pc, scope, into);
  }
  exposeFor(R, pc, into);
  co.suspend(how, base, pc, scope, into, live);
}

function noteWentOn(depth: u32, code: E.Code): void {
  "use inline";
  E.noteWentOn(depth);
  if (isSpecialized()) E.noteWentOnIn(isInlined() ? code.id : 0);
}

/** Waiting for `v` would end with the next job, which is this one. */
function goesOnAtOnce(R: Window<JS>, into: u16, v: JS, depth: u32, code: E.Code): boolean {
  "use inline";
  if (!E.isLastJob()) return false;
  if (!(v instanceof JSObject)) {
    noteWentOn(depth, code);
    R.set(into, v);
    R.set((into + 1) & 0xffff, E.Mode.Next);
    return true;
  }
  if (!(v instanceof E.JSPromise) || !v.isPristine() || v.state === E.State.Pending) return false;
  noteWentOn(depth, code);
  if (v.state === E.State.Fulfilled) v.handled = true;
  else v.noteHandled();
  R.set(into, v.value);
  R.set((into + 1) & 0xffff, v.state === E.State.Fulfilled ? E.Mode.Next : E.Mode.Throw);
  return true;
}

function isTrue(v: JS): boolean {
  "use inline";
  if (isSpecialized() || usually(true, false)) return toBoolean(v);
  if (v === true) return true;
  if (v === false) return false;
  aside();
  if (v instanceof JSObject) return !E.isDocumentAll(v);
  if (v == null) return false;
  aside();
  return heldAsInt32(v) ? v !== 0 : E.isTrueAfterAll(v);
}

/** What is no number goes the long way. */
function likelyDouble(x: JS): number {
  "use inline";
  if (heldAsInt32(x)) {
    aside();
    return x;
  }
  if (typeof x === "number") return x;
  atLength();
  return NaN;
}

/** `again` is `a`, of which less is known. */
function sameThing(a: JS, again: JS, b: JS): boolean {
  "use inline";
  if (a instanceof JSObject) return isSameWord(again, b);
  aside();
  if (a == null) return isSameWord(again, b);
  aside();
  return E.areSame(a, b);
}

function sameText(v: JS, text: JS, length: u16): boolean {
  "use inline";
  if (isSameWord(v, text)) return true;
  if (typeof v !== "string" || v.length !== length) return false;
  aside();
  return E.areSame(v, text);
}

function isFunction(v: JS): boolean {
  "use inline";
  return v instanceof JSObject && (v.flags & (E.O.Callable | E.O.HTMLDDA)) === E.O.Callable;
}

function isObjectOrNull(v: JS): boolean {
  "use inline";
  return v instanceof JSObject ? (v.flags & (E.O.Callable | E.O.HTMLDDA)) === 0 : v === null;
}

/** Where the parameters are. */
function dressed(code: E.Code, base: u32, by: E.Heat, self: JS): E.Entry | null {
  "use inline";
  const cloth = code.chill === 0 ? code.cloth : E.warm(code, by, self);
  if (cloth === null || code.extent === 0) return cloth;
  if (base + code.extent > E.STACK_LIMIT) return null;
  E.makeRoomFor(base + code.extent);
  return cloth;
}

function enter(code: E.Code, args: Args, co: Resumable | null): u32 {
  "use inline";
  if (isReentered(code)) return 0;
  if (isWrapper()) return args.base;
  const needsArguments = usually(code.needsArguments, false);
  const isInPlace = mayResume(code) && !isProfiled() && co !== null && (neverStops(code) || co.isInPlace);
  const base = isInPlace ? vm.top : needsArguments ? args.base + args.length : args.base;
  if (base + early(1, code.registers) > (isSpecialized() ? E.STACK_LIMIT : E.ready)) E.makeReady(base + code.registers + code.extent);
  if (isInPlace) return base;
  if (isGeneral() && !code.needsArguments) {
    if (args.length < code.parameters) E.complete(base + args.length, base + code.parameters);
    return base;
  }
  const given = Math.min(args.length, code.parameters);
  if (needsArguments && isSpecialized()) copyFixed(stack, base, stack, args.base, given);
  else if (needsArguments) E.takeParameters(code, base, args);
  if (!isSpecialized() && usually(false, true)) return base;
  const unset = isSpecialized() ? code.parameters : code.isResumable ? code.registers : code.locals;
  for (let i = given; i < unset; i++) stack[base + i] = undefined;
  return base;
}

export function interpret(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  "use threaded";
  "use woven";
  const code = fn.code;
  if (!isSpecialized()) {
    if (co !== null) atLength();
    if (isAsked()) E.lookUpFrom(fn, co);
  } else if (hasFrame() && !isReentered(code) && (isGeneral() ? co === null || !co.isInPlace : !code.isSampled)) stackGuard();
  if (neverStops(code) && !code.takesOver && (fn.realm !== realm || co !== null)) return elsewhere(fn, self, args, newTarget, co);
  if (!isGiven() && !(neverStops(code) && !code.takesOver) && fn.realm !== realm) return inOtherRealm(fn, self, args, newTarget, co);
  const pending = usually(code.pending, null);
  if (pending !== null) {
    E.nowAndThenLetGo();
    E.compile(code, pending);
    if (code.isNative || E.isTiered) return code.entry(fn, self, args, newTarget, co);
  }
  if (isWrapper() && code.needsArguments && args.length !== code.passed) return code.general(fn, self, args, newTarget, null);
  if (isWrapper() && (args.length < code.passed || args.base + code.registers > E.STACK_LIMIT)) return E.callCompleted(fn, self, args, newTarget);
  if (isProfiled() && !isGeneral() && !isGiven() && !isInlined()) code.arrivals = (code.arrivals + 1) >>> 0;
  let ops = code.ops;
  const K = isSpecialized() ? noShorter(code.constants, code.constantCount) : code.constants;
  const caches = isGeneral() ? E.NO_CACHES : isSpecialized() ? noShorter(code.caches, code.cacheCount) : code.caches;
  const gists = isGeneral() ? noShorter(code.gists.length < code.cacheCount ? code.makeGists() : code.gists, code.cacheCount) : E.NO_GISTS;
  const shapes = E.NO_SHAPES;
  const objects = E.NO_OBJECTS;
  const scopes = E.NO_SCOPES;
  const callerTop = vm.top;
  const depth = (hasFrame() && !isGiven() ? vm.depth + 1 : vm.depth) & 0xffff;
  const from = isGiven() ? 0 : enter(code, args, co);
  // A copy has nothing on the stack between two instructions.
  const base = isSpecialized() ? vm.top : from;
  const top = !isSpecialized() ? (base + early(1, code.registers)) >>> 0 : code.kept === 0 ? callerTop : (callerTop + code.kept) >>> 0;
  const R = windowAt(stack, base);
  const memory = windowAt(stack, from);
  let scope = fn.scope;
  let first = E.STRANGER, second = E.STRANGER, third = E.STRANGER;
  let pc: u32 = 0;
  let result: JS;
  if (!isSpecialized()) {
    frames[depth] = fn;
    if (E.burns(code)) {
      if (usually(co, null) === null) return E.refuel(fn, self, args, newTarget);
      E.refuelOnTheWay(fn, co!);
    }
    if (usually(false, true) && args.length < early(2, code.parameters)) {
      aside();
      for (let i = args.length; i < code.parameters; i++) R.set(i & 0xffff, undefined);
    }
    setTop(top);
    vm.depth = depth;
    framePositions[depth] = 0;
    frameBases[depth] = base;
  }
  if (isReentered(code)) {
    scope = co!.scope;
    pc = co!.pc - 1;
    if (code.kept !== 0) setTop(top);
  } else if (isSpecialized()) {
    for (let i = 0; i < code.locals; i++) R.set(i & 0xffff, i < code.parameters && (!isWrapper() || i < code.passed) ? memory.get(i & 0xffff) : undefined);
    if (isWrapper() && code.needsArguments) for (let i = 0; i < code.passed; i++) R.set((code.registers + 3 + i) & 0xffff, memory.get(i & 0xffff));
  }
  if (mayResume(code) && co !== null && (neverStops(code) || co.pc !== 0)) {
    scope = co.scope;
    pc = co.pc - 1;
    if (isProfiled()) {
      restoreFrom(R, noShorter(co.registers, code.registers), co.sent, co.mode);
    } else if (!neverStops(code) && !co.isInPlace) {
      copyFixed(stack, base, co.registers, 0, Math.min(co.registers.length, code.registers));
      stack[base + co.into] = co.sent;
      stack[base + co.into + 1] = co.mode;
    }
  }
  if (!isSpecialized() && usually(true, false)) wear(dressed(code, base, E.Heat.OfCall, self));
  body: for (;;) {
    try {
      for (;;) {
        if (!isSpecialized()) pc = anywhere(pc);
        if (!isSpecialized()) ops = unitsIn(ops);
        check(pc + 8 <= ops.length);
        const a = ops[pc + 1];
        switch (caseOf(ops[pc])) {
          case Op.Mov:
            R.set(a, R.get(ops[pc + 2]));
            pc += 3;
            continue;
          case Op.LoadK:
            R.set(a, sewn(K, ops[pc + 2]));
            pc += 3;
            continue;
          case Op.LoadKWide:
            R.set(a, sewn(K, position(ops[pc + 2], ops[pc + 3])));
            pc += 4;
            continue;
          case Op.LoadI:
            R.set(a, signed(ops[pc + 2]));
            pc += 3;
            continue;
          case Op.LoadUndefined:
            R.set(a, undefined);
            pc += 2;
            continue;
          case Op.LoadNull:
            R.set(a, null);
            pc += 2;
            continue;
          case Op.LoadTrue:
            R.set(a, true);
            pc += 2;
            continue;
          case Op.LoadFalse:
            R.set(a, false);
            pc += 2;
            continue;
          case Op.LoadTDZ:
            R.set(a, TDZ);
            pc += 2;
            continue;
          case Op.CheckTDZ:
            if (R.get(a) === TDZ) E.uninitialized(sewn(K, ops[pc + 2]));
            pc += 3;
            continue;
          case Op.This:
            R.set(a, self instanceof JSObject ? self : !isGeneral() && self == null ? realm.global : boxedSeldom(self));
            pc += 2;
            continue;
          case Op.StrictThis:
            R.set(a, self);
            pc += 2;
            continue;
          case Op.Callee:
            R.set(a, fn);
            pc += 2;
            continue;
          case Op.NewTarget:
            R.set(a, newTarget);
            pc += 2;
            continue;
          case Op.GetScoped0:
            if (isGeneral() && !isCool() && code.chains[pc] !== 0) {
              const i = oneOf(E.pickInChain(R.get(code.compared[pc]), code, pc, up(scope, code.nearest[pc]), code.nearest[pc], code.links[pc], code.chains[pc]), code.links[pc] + 2);
              if (i <= code.links[pc]) {
                pc = code.leads[pc * 256 + i];
                continue;
              }
            }
            R.set(a, isSingle(code, pc) ? fromSingle(code, pc, ops[pc + 2]) : asWritten(code, pc, scoped(code, pc, scope, ops[pc + 2])));
            pc += 3;
            continue;
          case Op.GetScoped1:
            if (isGeneral() && !isCool() && code.chains[pc] !== 0) {
              const i = oneOf(E.pickInChain(R.get(code.compared[pc]), code, pc, up(scope, code.nearest[pc]), code.nearest[pc], code.links[pc], code.chains[pc]), code.links[pc] + 2);
              if (i <= code.links[pc]) {
                pc = code.leads[pc * 256 + i];
                continue;
              }
            }
            R.set(a, isSingle(code, pc) ? fromSingle(code, pc, ops[pc + 2]) : asWritten(code, pc, scoped(code, pc, scope.parent!, ops[pc + 2])));
            pc += 3;
            continue;
          case Op.GetScoped:
            if (isGeneral() && !isCool() && code.chains[pc] !== 0) {
              const i = oneOf(E.pickInChain(R.get(code.compared[pc]), code, pc, up(scope, code.nearest[pc]), code.nearest[pc], code.links[pc], code.chains[pc]), code.links[pc] + 2);
              if (i <= code.links[pc]) {
                pc = code.leads[pc * 256 + i];
                continue;
              }
            }
            R.set(a, isSingle(code, pc) ? fromSingle(code, pc, ops[pc + 3]) : asWritten(code, pc, scoped(code, pc, up(scope, ops[pc + 2]), ops[pc + 3])));
            pc += 4;
            continue;
          case Op.SetScoped0:
            (isSingle(code, pc) ? single(code, pc) : scope.vars)[a] = R.get(ops[pc + 2]);
            pc += 3;
            continue;
          case Op.SetScoped:
            (isSingle(code, pc) ? single(code, pc) : up(scope, a).vars)[ops[pc + 2]] = R.get(ops[pc + 3]);
            pc += 4;
            continue;
          case Op.GetScopedWide:
            R.set(a, up(scope, ops[pc + 2]).vars[position(ops[pc + 3], ops[pc + 4])]);
            pc += 5;
            continue;
          case Op.SetScopedWide:
            up(scope, ops[pc + 2]).vars[position(ops[pc + 3], ops[pc + 4])] = R.get(a);
            pc += 5;
            continue;
          case Op.PushScope:
            if ((!isSpecialized() || code.tallies[pc] !== 0) && (sewn(K, a) as ScopeInfo).made < 2) E.tally(sewn(K, a) as ScopeInfo);
            if (E.hasHints() && code.sizes[pc] > 0) scope = smallScope(scope, sewn(K, a) as ScopeInfo, code.sizes[pc] - 1, code.holes[pc]);
            else scope = newScope(scope, sewn(K, a) as ScopeInfo);
            pc += 2;
            continue;
          case Op.PushWith: {
            const object = E.toObject(R.get(ops[pc + 2]));
            scope = newScope(scope, sewn(K, a) as ScopeInfo);
            scope.vars[0] = object;
            pc += 3;
            continue;
          }
          case Op.PopScope:
            scope = scope.parent!;
            pc += 1;
            continue;
          case Op.CopyScope: {
            const isSmall = E.hasHints() && code.sizes[pc] > 0;
            const copy = new Scope(scope.parent, scope.info, isSmall ? code.sizes[pc] - 1 : scope.vars.length);
            if (isSmall) for (let i = 0; i < code.sizes[pc] - 1; i++) copy.vars[i] = scope.vars[i];
            else copyFixed(copy.vars, 0, scope.vars, 0, scope.vars.length);
            scope = copy;
            pc += 1;
            continue;
          }
          case Op.SaveScope:
            R.set(a, scope);
            pc += 2;
            continue;
          case Op.RestoreScope:
            scope = R.get(a) as Scope;
            pc += 2;
            continue;
          case Op.GetGlobal: {
            const c = cacheAt(caches, gists, ops[pc + 2]);
            if (isNew() && c.holder.ownShape !== c.own) unexpected();
            if (isGeneral() && !isCool() && c.look === E.Look.Other) R.set(a, E.getSteadyGlobal(c, ops[pc + 3] !== 0));
            else if (!isPromised(code, pc) && (isInMind(code, pc) || staysFound(code, pc))) R.set(a, holderOf(c, code, pc, isInMind(code, pc)).slots[c.slot]);
            else R.set(a, isPromised(code, pc) ? settled(code, pc) : c.holder.ownShape === c.own ? c.holder.slots[c.slot] : findGlobal(c, ops[pc + 3] !== 0));
            pc += 4;
            continue;
          }
          case Op.SetGlobal: {
            const c = cacheAt(caches, gists, a);
            if (staysFound(code, pc)) holderOf(c, code, pc, false).slots[c.slot] = R.get(ops[pc + 2]);
            else if (c.holder.ownShape === c.own) c.holder.slots[c.slot] = R.get(ops[pc + 2]);
            else E.slowSetGlobal(c, R.get(ops[pc + 2]), ops[pc + 3] !== 0);
            pc += 4;
            continue;
          }
          case Op.HasGlobal: {
            const c = cacheAt(caches, gists, ops[pc + 2]);
            R.set(a, c.holder.ownShape === c.own || realm.lexicals.hasOwn(c.key) || realm.global.has(c.key));
            pc += 3;
            continue;
          }
          case Op.InitGlobalLexical:
            realm.lexicals.slots[realm.lexicals.shape.find(sewn(K, a) as Atom)] = R.get(ops[pc + 2]);
            pc += 3;
            continue;
          case Op.GetImport:
            R.set(a, isSettled(code, pc) ? settled(code, pc) : E.importedValue(code.imports[ops[pc + 2]]));
            pc += 3;
            continue;
          case Op.DerefImport:
            R.set(a, E.importedValue(R.get(a) as E.Import));
            pc += 2;
            continue;
          case Op.Resolve:
            R.set(a, E.resolve(scope, sewn(K, ops[pc + 2]) as Atom));
            pc += 3;
            continue;
          case Op.GetAdded: {
            const holder = isClear(E.promises.broken, E.ADDED) ? undefined : E.holderOfAdded(scope, sewn(K, ops[pc + 2]) as Atom, ops[pc + 3]);
            if (holder === undefined) {
              pc += 5;
              continue;
            }
            R.set(a, holder.getProp(sewn(K, ops[pc + 2]) as Atom));
            pc += ops[pc + 4];
            continue;
          }
          case Op.HolderOfAdded:
            R.set(a, isClear(E.promises.broken, E.ADDED) ? undefined : E.holderOfAdded(scope, sewn(K, ops[pc + 2]) as Atom, ops[pc + 3]));
            pc += 4;
            continue;
          case Op.GetResolved:
            R.set(a, E.getResolved(R.get(ops[pc + 2]), sewn(K, ops[pc + 3]) as Atom, ops[pc + 4] !== 0, code.isStrict));
            pc += 5;
            continue;
          case Op.SetResolved:
            E.setResolved(R.get(a), sewn(K, ops[pc + 2]) as Atom, R.get(ops[pc + 3]), ops[pc + 4] !== 0);
            pc += 5;
            continue;
          case Op.ThisOfResolved:
            R.set(a, E.thisOfResolved(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.DeleteName:
            R.set(a, E.deleteName(scope, sewn(K, ops[pc + 2]) as Atom));
            pc += 3;
            continue;
          case Op.SetVar:
            E.setDeclared(scope, sewn(K, a) as Atom, R.get(ops[pc + 2]), ops[pc + 3] !== 0, code);
            pc += 4;
            continue;
          case Op.Add:
            if (isGeneral() && inDoubles(code.reckons[pc], R.get(ops[pc + 2]), R.get(ops[pc + 3]))) putDouble(R, a, Arith.Add, R.get(ops[pc + 2]), R.get(ops[pc + 3]), pc + 4);
            else R.set(a, add(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.Sub:
            if (isGeneral() && inDoubles(code.reckons[pc], R.get(ops[pc + 2]), R.get(ops[pc + 3]))) putDouble(R, a, Arith.Sub, R.get(ops[pc + 2]), R.get(ops[pc + 3]), pc + 4);
            else R.set(a, sub(asNumber(R.get(ops[pc + 2])), asNumber(R.get(ops[pc + 3]))));
            pc += 4;
            continue;
          case Op.Mul:
            if (isGeneral() && inDoubles(code.reckons[pc], R.get(ops[pc + 2]), R.get(ops[pc + 3]))) putDouble(R, a, Arith.Mul, R.get(ops[pc + 2]), R.get(ops[pc + 3]), pc + 4);
            else R.set(a, mul(asNumber(R.get(ops[pc + 2])), asNumber(R.get(ops[pc + 3])), a));
            pc += 4;
            continue;
          case Op.Div:
            if (isGeneral() && inDoubles(code.reckons[pc], R.get(ops[pc + 2]), R.get(ops[pc + 3]))) putDouble(R, a, Arith.Div, R.get(ops[pc + 2]), R.get(ops[pc + 3]), pc + 4);
            else R.set(a, div(asNumber(R.get(ops[pc + 2])), asNumber(R.get(ops[pc + 3]))));
            pc += 4;
            continue;
          case Op.Mod:
            R.set(a, modInto(asNumber(R.get(ops[pc + 2])), asNumber(R.get(ops[pc + 3])), a));
            pc += 4;
            continue;
          case Op.Pow:
            R.set(a, power(asNumber(R.get(ops[pc + 2])), asNumber(R.get(ops[pc + 3]))));
            pc += 4;
            continue;
          case Op.Shl: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = asNumber(R.get(ops[pc + 3]));
            if (isNumber(x) || isNumber(y)) R.set(a, bitsOf(Arith.Shl, x) << bitsOf(Arith.Shl, y));
            else if (heldAsInt32(x) && heldAsInt32(y)) R.set(a, x << y);
            else R.set(a, !isGeneral() && typeof x === "number" && typeof y === "number" ? x << y : rare(Arith.Shl, x, y));
            pc += 4;
            continue;
          }
          case Op.Shr: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = asNumber(R.get(ops[pc + 3]));
            if (isNumber(x) || isNumber(y)) R.set(a, bitsOf(Arith.Shr, x) >> bitsOf(Arith.Shr, y));
            else if (heldAsInt32(x) && heldAsInt32(y)) R.set(a, x >> y);
            else R.set(a, !isGeneral() && typeof x === "number" && typeof y === "number" ? x >> y : rare(Arith.Shr, x, y));
            pc += 4;
            continue;
          }
          case Op.UShr: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = asNumber(R.get(ops[pc + 3]));
            if (isNumber(x) || isNumber(y)) R.set(a, bitsOf(Arith.UShr, x) >>> bitsOf(Arith.UShr, y));
            else if (heldAsInt32(x) && heldAsInt32(y)) R.set(a, x >>> y);
            else R.set(a, !isGeneral() && typeof x === "number" && typeof y === "number" ? x >>> y : rare(Arith.UShr, x, y));
            pc += 4;
            continue;
          }
          case Op.And: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = asNumber(R.get(ops[pc + 3]));
            if (isNumber(x) || isNumber(y)) R.set(a, bitsOf(Arith.And, x) & bitsOf(Arith.And, y));
            else if (heldAsInt32(x) && heldAsInt32(y)) R.set(a, x & y);
            else R.set(a, !isGeneral() && typeof x === "number" && typeof y === "number" ? x & y : rare(Arith.And, x, y));
            pc += 4;
            continue;
          }
          case Op.Or: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = asNumber(R.get(ops[pc + 3]));
            if (isNumber(x) || isNumber(y)) R.set(a, bitsOf(Arith.Or, x) | bitsOf(Arith.Or, y));
            else if (heldAsInt32(x) && heldAsInt32(y)) R.set(a, x | y);
            else R.set(a, !isGeneral() && typeof x === "number" && typeof y === "number" ? x | y : rare(Arith.Or, x, y));
            pc += 4;
            continue;
          }
          case Op.Xor: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = asNumber(R.get(ops[pc + 3]));
            if (isNumber(x) || isNumber(y)) R.set(a, bitsOf(Arith.Xor, x) ^ bitsOf(Arith.Xor, y));
            else if (heldAsInt32(x) && heldAsInt32(y)) R.set(a, x ^ y);
            else R.set(a, !isGeneral() && typeof x === "number" && typeof y === "number" ? x ^ y : rare(Arith.Xor, x, y));
            pc += 4;
            continue;
          }
          case Op.AddI:
            if (isWhole(R.get(ops[pc + 2])) && a === ops[pc + 2]) R.set(a, counted32(R.get(a), signed(ops[pc + 3]), pc));
            else if (isGeneral() && inDoubles(code.reckons[pc], R.get(ops[pc + 2]), 0)) putDouble(R, a, Arith.Add, R.get(ops[pc + 2]), signed(ops[pc + 3]), pc + 4);
            else R.set(a, add(R.get(ops[pc + 2]), signed(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.SubI:
            if (isWhole(R.get(ops[pc + 2])) && a === ops[pc + 2]) R.set(a, counted32(R.get(a), 0 - signed(ops[pc + 3]), pc));
            else if (isGeneral() && inDoubles(code.reckons[pc], R.get(ops[pc + 2]), 0)) putDouble(R, a, Arith.Sub, R.get(ops[pc + 2]), signed(ops[pc + 3]), pc + 4);
            else R.set(a, sub(R.get(ops[pc + 2]), signed(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.MulI:
            if (isGeneral() && inDoubles(code.reckons[pc], R.get(ops[pc + 2]), 0)) putDouble(R, a, Arith.Mul, R.get(ops[pc + 2]), signed(ops[pc + 3]), pc + 4);
            else R.set(a, mulBy(asNumber(R.get(ops[pc + 2])), signed(ops[pc + 3]), a));
            pc += 4;
            continue;
          case Op.ShlI: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = signed(ops[pc + 3]);
            if (isGeneral()) R.set(a, bitsOf(Arith.Shl, x) << y);
            else R.set(a, heldAsInt32(x) ? x << y : typeof x === "number" ? x << y : rare(Arith.Shl, x, y));
            pc += 4;
            continue;
          }
          case Op.ShrI: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = signed(ops[pc + 3]);
            if (isGeneral()) R.set(a, bitsOf(Arith.Shr, x) >> y);
            else R.set(a, heldAsInt32(x) ? x >> y : typeof x === "number" ? x >> y : rare(Arith.Shr, x, y));
            pc += 4;
            continue;
          }
          case Op.UShrI: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = signed(ops[pc + 3]);
            if (isGeneral()) R.set(a, bitsOf(Arith.UShr, x) >>> y);
            else R.set(a, heldAsInt32(x) ? x >>> y : typeof x === "number" ? x >>> y : rare(Arith.UShr, x, y));
            pc += 4;
            continue;
          }
          case Op.AndI: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = signed(ops[pc + 3]);
            if (isGeneral()) R.set(a, bitsOf(Arith.And, x) & y);
            else R.set(a, heldAsInt32(x) ? x & y : typeof x === "number" ? x & y : rare(Arith.And, x, y));
            pc += 4;
            continue;
          }
          case Op.OrI: {
            const x = asNumber(R.get(ops[pc + 2]));
            const y = signed(ops[pc + 3]);
            if (isGeneral()) R.set(a, bitsOf(Arith.Or, x) | y);
            else R.set(a, heldAsInt32(x) ? x | y : typeof x === "number" ? x | y : rare(Arith.Or, x, y));
            pc += 4;
            continue;
          }
          case Op.Inc: {
            const x = R.get(a);
            if (isWhole(x)) R.set(a, counted32(x, 1, pc));
            else R.set(a, heldAsInt32(x) ? x + 1 : typeof x === "number" ? x + 1 : stepped(x, 1));
            pc += 2;
            continue;
          }
          case Op.Dec: {
            const x = R.get(a);
            if (isWhole(x)) R.set(a, counted32(x, -1, pc));
            else R.set(a, heldAsInt32(x) ? x - 1 : typeof x === "number" ? x - 1 : stepped(x, -1));
            pc += 2;
            continue;
          }
          case Op.Neg: {
            const x = asNumber(R.get(ops[pc + 2]));
            R.set(a, heldAsInt32(x) && x !== 0 ? 0 - x : typeof x === "number" ? -x : E.negate(x));
            pc += 3;
            continue;
          }
          case Op.BitNot: {
            const x = asNumber(R.get(ops[pc + 2]));
            R.set(a, heldAsInt32(x) ? ~x : typeof x === "number" ? ~x : E.complement(x));
            pc += 3;
            continue;
          }
          case Op.Not:
            R.set(a, !isTrue(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.ToNumber: {
            const x = R.get(ops[pc + 2]);
            if (!isSpecialized() && typeof x === "number") R.set(a, R.get(ops[pc + 2]));
            else R.set(a, heldAsInt32(x) || typeof x === "number" ? x : typeof x === "boolean" ? bitOf(x) : E.toNumber(x));
            pc += 3;
            continue;
          }
          case Op.ToNumeric: {
            const x = R.get(ops[pc + 2]);
            if (!isSpecialized() && typeof x === "number") R.set(a, R.get(ops[pc + 2]));
            else R.set(a, heldAsInt32(x) || typeof x === "number" ? x : E.toNumeric(x));
            pc += 3;
            continue;
          }
          case Op.ToStr:
            R.set(a, E.toStr(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.ToText: {
            const x = R.get(ops[pc + 2]);
            R.set(a, typeof x === "string" ? x : E.toText(x));
            pc += 3;
            continue;
          }
          case Op.Join: {
            const n = ops[pc + 3];
            const part = (i: int): string => (i < n ? (R.get((ops[pc + 2] + i) & 0xffff) as string) : "");
            if (n > 5 && !isSpecialized()) {
              R.set(a, E.concatMany(part(0), part(1), part(2), part(3), part(4), part(5), part(6), part(7)));
            } else {
              const head = E.concatFew(part(0), part(1), part(2), part(3), part(4));
              R.set(a, n > 5 ? E.concatFew(head, part(5), part(6), part(7), "") : head);
            }
            pc += 4;
            continue;
          }
          case Op.ToObject:
            R.set(a, E.toObject(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.TypeOf:
            R.set(a, E.typeOf(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.ToKey: {
            const x = R.get(ops[pc + 2]);
            R.set(a, x instanceof JSObject ? E.keyToValue(E.toKey(x)) : x);
            pc += 3;
            continue;
          }
          case Op.Lt:
            R.set(a, less(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.Le:
            R.set(a, atMost(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.Gt:
            R.set(a, greater(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.Ge:
            R.set(a, atLeast(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.Eq:
            R.set(a, loosely(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.Ne:
            R.set(a, !loosely(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.StrictEq:
            R.set(a, same(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.StrictNe:
            R.set(a, !same(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.InstanceOf:
            R.set(a, isInstance(code, pc, R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 4;
            continue;
          case Op.In:
            framePositions[depth] = pc;
            R.set(a, E.isKeyIn(R.get(ops[pc + 2]), R.get(ops[pc + 3]), E.hasHints() ? code.met[pc] : 0, isProfiled() ? code.holds[pc] : 0));
            pc += 4;
            continue;
          case Op.PrivateIn:
            R.set(a, E.hasPrivate(R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3]), R.get(ops[pc + 4])));
            pc += 5;
            continue;
          case Op.StrictEqI:
            R.set(a, R.get(ops[pc + 2]) === signed(ops[pc + 3]));
            pc += 4;
            continue;
          case Op.StrictNeI:
            R.set(a, R.get(ops[pc + 2]) !== signed(ops[pc + 3]));
            pc += 4;
            continue;
          case Op.Jump:
            pc = position(a, ops[pc + 2]);
            continue;
          case Op.JTrue:
            if (isTrue(R.get(a))) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JFalse:
            if ((!isSpecialized() && R.get(a) === false) || !isTrue(R.get(a))) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JNullish:
            if (R.get(a) == null) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JNotNullish:
            if (R.get(a) != null) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JUndefined:
            if (R.get(a) === undefined) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JNotUndefined:
            if (R.get(a) !== undefined) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JEqNull:
            if (E.isNullish(R.get(a))) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JNeNull:
            if (!E.isNullish(R.get(a))) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 4;
            continue;
          case Op.JLt:
            if (less(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JLe:
            if (atMost(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JGt:
            if (greater(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JGe:
            if (atLeast(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNLt:
            if (!less(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNLe:
            if (!atMost(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNGt:
            if (!greater(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNGe:
            if (!atLeast(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JEq:
            if (loosely(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNe:
            if (!loosely(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JStrictEq:
            if (same(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JStrictNe:
            if (!same(R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JLtI:
            if (less(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JLeI:
            if (atMost(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JGtI:
            if (greater(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JGeI:
            if (atLeast(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNLtI:
            if (!less(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNLeI:
            if (!atMost(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNGtI:
            if (!greater(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNGeI:
            if (!atLeast(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JStrictEqI:
            if (isThat(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JStrictNeI:
            if (!isThat(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JStrictEqK:
            if (R.get(a) === sewn(K, ops[pc + 2])) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JStrictNeK:
            if (R.get(a) !== sewn(K, ops[pc + 2])) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JTypeOf:
            if (isOfType(R.get(a), sewn(K, ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNotTypeOf:
            if (!isOfType(R.get(a), sewn(K, ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JInstanceOf:
            if (isInstance(code, pc, R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JNotInstanceOf:
            if (!isInstance(code, pc, R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 5;
            continue;
          case Op.JAnd: {
            const x = R.get(a);
            const y = ops[pc + 2] | (ops[pc + 3] << 16);
            if ((isGeneral() ? bitsOf(Arith.And, x) & y : heldAsInt32(x) ? x & y : typeof x === "number" ? x & y : rare(Arith.And, x, y)) !== 0) {
              pc = position(ops[pc + 4], ops[pc + 5]);
              continue;
            }
            pc += 6;
            continue;
          }
          case Op.JNotAnd: {
            const x = R.get(a);
            const y = ops[pc + 2] | (ops[pc + 3] << 16);
            if ((isGeneral() ? bitsOf(Arith.And, x) & y : heldAsInt32(x) ? x & y : typeof x === "number" ? x & y : rare(Arith.And, x, y)) === 0) {
              pc = position(ops[pc + 4], ops[pc + 5]);
              continue;
            }
            pc += 6;
            continue;
          }
          case Op.Switch: {
            const x = R.get(a);
            const i = isInt32(x) ? x - ops[pc + 2] : x === 0 ? 0 - ops[pc + 2] : -1;
            const at = i >= 0 && i < ops[pc + 3] ? pc + 6 + oneOf(i, ops[pc + 3]) * 2 : pc + 4;
            pc = position(ops[at], ops[at + 1]);
            continue;
          }
          case Op.GetProp:
            if (isGeneral() && code.delegates[pc] !== 0) framePositions[depth] = pc;
            if (isGeneral() && !isCool() && code.paths[pc] !== 0) {
              R.set(a, E.getOnPath(R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3]), code.paths[pc]));
            } else if (isGeneral() && code.pals[pc] !== 0) {
              if (code.pals[pc] === 5) first = E.looseOr(R.get(ops[pc + 2]));
              else if (code.pals[pc] === 6) second = E.looseOr(R.get(ops[pc + 2]));
              else if (code.pals[pc] === 7) third = E.looseOr(R.get(ops[pc + 2]));
              R.set(a, E.getByGist(palOf(code.pals[pc], first, second, third), R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3])));
            } else if (!isPromised(code, pc)) {
              R.set(a, E.getProp(R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3])));
            } else {
              R.set(a, code.settled[pc] === Settled.Getter ? gotten(code, pc, R.get(ops[pc + 2])) : settled(code, pc));
            }
            pc += 4;
            continue;
          case Op.GetLength:
            if (isGeneral() && !isCool() && code.typed[pc] !== 0) R.set(a, E.lengthExpected(R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3]), (code.typed[pc] - 1) as E.Elem));
            else R.set(a, lengthOf(R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3]), isProfiled() ? code.holds[pc] : 0));
            pc += 4;
            continue;
          case Op.SetProp:
            if (isGeneral() && code.delegates[pc] !== 0) framePositions[depth] = pc;
            if (isGeneral() && code.pals[pc] !== 0) {
              if (code.pals[pc] === 5) first = E.looseOr(R.get(a));
              else if (code.pals[pc] === 6) second = E.looseOr(R.get(a));
              else if (code.pals[pc] === 7) third = E.looseOr(R.get(a));
              E.setByGist(palOf(code.pals[pc], first, second, third), R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4] !== 0);
            } else {
              E.setProp(R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4] !== 0);
            }
            pc += 5;
            continue;
          case Op.InitProp:
            if (isGeneral() && code.pals[pc] !== 0) {
              if (code.pals[pc] === 5) first = E.looseOr(R.get(a));
              else if (code.pals[pc] === 6) second = E.looseOr(R.get(a));
              else if (code.pals[pc] === 7) third = E.looseOr(R.get(a));
              E.initByGist(palOf(code.pals[pc], first, second, third), R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]));
            } else {
              E.initProp(R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]));
            }
            pc += 4;
            continue;
          case Op.DefineProp:
            E.initProp(R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4]);
            pc += 5;
            continue;
          case Op.GetElem:
            if (isGeneral() && !isCool() && code.typed[pc] !== 0) R.set(a, E.getExpected(R.get(ops[pc + 2]), R.get(ops[pc + 3]), (code.typed[pc] - 1) as E.Elem));
            else if (isProfiled() && code.listers[pc] !== 0) R.set(a, E.getListed(R.get(ops[pc + 2]), R.get(ops[pc + 3]), R.get(code.listers[pc] - 1)));
            else R.set(a, E.getElem(R.get(ops[pc + 2]), R.get(ops[pc + 3]), E.hasHints() ? code.met[pc] : 0, isProfiled() ? code.holds[pc] : 0));
            pc += 4;
            continue;
          case Op.SetElem:
            if (isGeneral() && !isCool() && code.typed[pc] !== 0) E.setExpected(R.get(a), R.get(ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4] !== 0, (code.typed[pc] - 1) as E.Elem);
            else E.setElem(R.get(a), R.get(ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4] !== 0, E.hasHints() ? code.met[pc] : Met.Other, isProfiled() ? code.holds[pc] : 0);
            pc += 5;
            continue;
          case Op.GetKeyed:
            if (isPromised(code, pc)) R.set(a, settled(code, pc));
            else R.set(a, E.getKeyed(R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3]), R.get(ops[pc + 4]), isProfiled() ? code.met[pc] : 0, isProfiled() ? code.holds[pc] : 0));
            pc += 5;
            continue;
          case Op.SetKeyed:
            E.setKeyed(R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]), R.get(ops[pc + 4]), ops[pc + 5] !== 0, isProfiled() ? code.met[pc] : Met.Other, isProfiled() ? code.holds[pc] : 0);
            pc += 6;
            continue;
          case Op.InitKeyed:
            E.initKeyed(R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]), R.get(ops[pc + 4]));
            pc += 5;
            continue;
          case Op.InitElem:
            E.initElem(R.get(a) as JSObject, R.get(ops[pc + 2]), R.get(ops[pc + 3]));
            pc += 4;
            continue;
          case Op.DefineMethod:
            E.defineMethod(R.get(a), R.get(ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4]);
            pc += 5;
            continue;
          case Op.Delete:
            framePositions[depth] = pc;
            R.set(a, E.deleteProperty(R.get(ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4] !== 0));
            pc += 5;
            continue;
          case Op.SuperHome:
            R.set(a, (R.get(ops[pc + 2]) as Closure).home!.shape.proto);
            pc += 3;
            continue;
          case Op.GetSuper:
            framePositions[depth] = pc;
            R.set(a, E.toObject(R.get(ops[pc + 2])).get(E.toKey(R.get(ops[pc + 4])), R.get(ops[pc + 3])));
            pc += 5;
            continue;
          case Op.SetSuper:
            framePositions[depth] = pc;
            E.setSuper(R.get(a), R.get(ops[pc + 2]), R.get(ops[pc + 3]), R.get(ops[pc + 4]), ops[pc + 5], cacheAt(caches, gists, ops[pc + 6]));
            pc += 7;
            continue;
          case Op.SuperBase:
            R.set(a, (R.get(ops[pc + 2]) as Closure).shape.proto);
            pc += 3;
            continue;
          case Op.GetSuperProp:
            R.set(a, isPromised(code, pc) ? settled(code, pc) : E.getSuperProp(R.get(ops[pc + 2]) as Closure, cacheAt(caches, gists, ops[pc + 3]), R.get(ops[pc + 4])));
            pc += 5;
            continue;
          case Op.GetPrivate:
            R.set(a, E.getPrivate(R.get(ops[pc + 2]), cacheAt(caches, gists, ops[pc + 3]), R.get(ops[pc + 4])));
            pc += 5;
            continue;
          case Op.SetPrivate:
            E.setPrivate(R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]), R.get(ops[pc + 4]));
            pc += 5;
            continue;
          case Op.AddPrivate:
            E.addPrivate(R.get(a), cacheAt(caches, gists, ops[pc + 2]), R.get(ops[pc + 3]), R.get(ops[pc + 4]), ops[pc + 5]);
            pc += 6;
            continue;
          case Op.NewPrivateName:
            R.set(a, E.newPrivateName(sewn(K, ops[pc + 2]) as string, ops[pc + 3], cacheAt(caches, gists, ops[pc + 4]).key as string));
            pc += 5;
            continue;
          case Op.NewObject: {
            const shape = realm.objectShape;
            const root = isProfiled() ? code.roots[pc] : 0;
            const stage = isProfiled() ? code.firsts[pc] : 0;
            if (stage === 0 && root !== 0 && !isMarked(shape, shape.layout, root, root)) unexpected();
            R.set(a, stage !== 0 ? fitted(stage, code.births[pc] - Born.Fits, code.wanted[pc]) : ordinary(shape, isProfiled() ? code.rooms[pc] : ops[pc + 2], isSpecialized() ? code.births[pc] : ops[pc + 3]));
            pc += 4;
            continue;
          }
          case Op.NewArray: {
            const born = isSpecialized() ? code.births[pc] : ops[pc + 4];
            if (E.hasHints() && born !== Born.Doubles && ops[pc + 3] <= 8) R.set(a, smallArray(R, ops[pc + 2], ops[pc + 3], code.rooms[pc]));
            else if (born >= Born.First) R.set(a, E.doublesFrom(operands(R, base, ops[pc + 2], ops[pc + 3]), born));
            else R.set(a, E.newArrayFrom(operands(R, base, ops[pc + 2], ops[pc + 3])));
            pc += 5;
            continue;
          }
          case Op.CopyArray: {
            const born = isSpecialized() ? code.births[pc] : ops[pc + 3];
            const literal = sewn(K, ops[pc + 2]) as E.ArrayLiteral;
            const doubles = born >= Born.First ? E.doublesLike(literal, born) : null;
            R.set(a, doubles ?? (isProfiled() && code.met[pc] !== 0 ? E.newArray(literal.elems.slice()) : literal.make()));
            pc += 4;
            continue;
          }
          case Op.ArrayPush:
            (R.get(a) as JSArray).elems.push(R.get(ops[pc + 2]));
            pc += 3;
            continue;
          case Op.ArrayHole:
            (R.get(a) as JSArray).elems.push(EMPTY);
            pc += 2;
            continue;
          case Op.ArraySpread:
            framePositions[depth] = pc;
            E.spread(R.get(a) as JSArray, R.get(ops[pc + 2]), isProfiled() ? code.lengths[pc] : 0, ops[pc + 3]);
            pc += 4;
            continue;
          case Op.CopyProps: {
            framePositions[depth] = pc;
            const at = isProfiled() && omitsAsListed(code, pc, R, K, ops[pc + 3], ops[pc + 4]) ? E.caseOf(code, pc, R.get(ops[pc + 2])) : -1;
            if (at >= 0) E.spreadAsListed(code, at, R.get(ops[pc + 2]), R.get(a));
            else if (!isProfiled() || ops[pc + 4] !== 0 || !E.hasNothing(R.get(ops[pc + 2]))) E.copyProperties(R.get(a) as JSObject, R.get(ops[pc + 2]), operands(R, base, ops[pc + 3], ops[pc + 4]));
            pc += 5;
            continue;
          }
          case Op.SetProtoOf: {
            const proto = R.get(ops[pc + 2]);
            if (proto instanceof JSObject || proto === null) (R.get(a) as JSObject).setProto(proto);
            pc += 3;
            continue;
          }
          case Op.NewClosure:
            R.set(a, E.newClosure(code.functions[position(ops[pc + 2], ops[pc + 3])], scope));
            pc += 4;
            continue;
          case Op.SetName:
            (R.get(a) as Closure).nameByKey(E.toKey(R.get(ops[pc + 2])), ops[pc + 3] === 0 ? "" : ops[pc + 3] === 1 ? "get " : "set ");
            pc += 4;
            continue;
          case Op.SetHome:
            (R.get(a) as Closure).home = R.get(ops[pc + 2]) as JSObject;
            pc += 3;
            continue;
          case Op.NewClass: {
            const made = R.get((a + 1) & 0xffff) as Closure;
            if (ops[pc + 3] !== 0xffff) made.name = E.functionName(E.toKey(R.get(ops[pc + 3])), "");
            R.set((a + 1) & 0xffff, E.makeClass(made, ops[pc + 4] !== 0, R.get(ops[pc + 2])));
            R.set(a, made);
            pc += 5;
            continue;
          }
          case Op.SetFields:
            (R.get(a) as Closure).fields = R.get(ops[pc + 2]) as Closure;
            pc += 3;
            continue;
          case Op.Decorate:
            framePositions[depth] = pc;
            R.set(a, E.decorate(ops[pc + 2], operands(R, base, ops[pc + 3], ops[pc + 4])));
            pc += 5;
            continue;
          case Op.NewRegExp:
            R.set(a, E.newRegExp(sewn(K, ops[pc + 2]) as E.Pattern));
            pc += 3;
            continue;
          case Op.Template:
            R.set(a, E.templateObject(sewn(K, ops[pc + 2]) as E.TemplateSite));
            pc += 3;
            continue;
          case Op.CallTwin: {
            framePositions[depth] = pc;
            const f = R.get(ops[pc + 2]);
            const twin = code.functions[position(ops[pc + 6], ops[pc + 7])];
            if (callsTwin(f, R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], ops[pc + 5]), twin)) {
              const copy = isProfiled() ? E.newClosure(twin, realm.globalScope) : E.closureOfTwin(twin);
              guessCode(copy, copy.code);
              R.set(a, run(copy, R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], ops[pc + 5]), undefined, null));
            } else {
              R.set(a, invoke(f, R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], ops[pc + 5])));
            }
            pc += 8;
            continue;
          }
          case Op.Inner:
            framePositions[depth] = pc;
            if (E.givesBirth(ops[pc + 2])) R.set(a, E.innerArray(ops[pc + 2], R.get(ops[pc + 3]), R.get(ops[pc + 4]), isSpecialized() ? code.births[pc] : ops[pc + 5], isProfiled() ? code.rooms[pc] : 0));
            else R.set(a, E.inner(ops[pc + 2], R.get(ops[pc + 3]), R.get(ops[pc + 4]), R.get(ops[pc + 5]), isProfiled() ? code.met[pc] : 0, isProfiled() ? code.holds[pc] : 0));
            pc += 6;
            continue;
          case Op.RestArray:
            if (R.get(a) === undefined) {
              exposeArguments(R, code, args);
              R.set(a, E.newArrayFrom(args.from(code.parameters)));
            }
            pc += 2;
            continue;
          case Op.RestLength: {
            const rest = R.get(ops[pc + 2]);
            R.set(a, rest === undefined ? restLength(code, args) : (rest as JSArray).length);
            pc += 3;
            continue;
          }
          case Op.RestAt: {
            const i = R.get(ops[pc + 3]);
            exposeArguments(R, code, args);
            if (R.get(ops[pc + 2]) === undefined && isInt32(i) && i >= 0 && i < restLength(code, args)) {
              R.set(a, stack[args.base + code.parameters + i]);
            } else {
              if (R.get(ops[pc + 2]) === undefined) R.set(ops[pc + 2], E.newArrayFrom(args.from(code.parameters)));
              R.set(a, E.getElem(R.get(ops[pc + 2]), i, 0, 0));
            }
            pc += 4;
            continue;
          }
          case Op.RestInto:
            exposeArguments(R, code, args);
            for (let i = 0; i < ops[pc + 2]; i++) R.set((a + i) & 0xffff, stack[args.base + code.parameters + i]);
            pc += 3;
            continue;
          case Op.JNotRest:
            if (restLength(code, args) === a && R.get(ops[pc + 2]) === undefined && realm.arrayIterationIsPristine()) pc += 5;
            else pc = position(ops[pc + 3], ops[pc + 4]);
            continue;
          case Op.JNotCount:
            if (args.length === a) pc += 4;
            else pc = position(ops[pc + 2], ops[pc + 3]);
            continue;
          case Op.ArgumentsObject:
            if (R.get(a) === undefined) {
              exposeArguments(R, code, args);
              R.set(a, E.argumentsOf(fn, args));
            }
            pc += 2;
            continue;
          case Op.ArgumentCount: {
            const made = R.get(ops[pc + 2]);
            R.set(a, made === undefined ? args.length : (made as JSObject).getProp("length"));
            pc += 3;
            continue;
          }
          case Op.ArgumentAt: {
            const i = R.get(ops[pc + 2]);
            const made = R.get(ops[pc + 3]);
            exposeArguments(R, code, args);
            if (made === undefined && isInt32(i) && i >= 0 && i < args.length) R.set(a, stack[args.base + i]);
            else R.set(a, made === undefined ? E.slowArgumentAt(args, fn, i) : E.slowGetElem(made, i));
            pc += 4;
            continue;
          }
          case Op.SliceArguments: {
            framePositions[depth] = pc;
            exposeArguments(R, code, args);
            const start = R.get(ops[pc + 4]);
            const isUsual = R.get(ops[pc + 2]) === realm.call && R.get(ops[pc + 3]) === realm.arraySlice;
            if (isUsual && R.get(ops[pc + 5]) === undefined && (start === null || (isInt32(start) && start >= 0))) {
              R.set(a, E.newArrayFrom(args.from(start ?? 0)));
            } else {
              E.noteUnusual();
              if (R.get(ops[pc + 5]) === undefined) R.set(ops[pc + 5], E.argumentsOf(fn, args));
              const [f, all] = [E.callee(R.get(ops[pc + 2])), R.get(ops[pc + 5])];
              R.set(a, start === null ? E.call1(f, R.get(ops[pc + 3]), all) : E.call2(f, R.get(ops[pc + 3]), all, start));
            }
            pc += 6;
            continue;
          }
          case Op.CallForward: {
            framePositions[depth] = pc;
            exposeArguments(R, code, args);
            if (isGiven() && R.get(ops[pc + 5]) === undefined && isApply(R.get(ops[pc + 2]))) {
              R.set(a, invoke(R.get(ops[pc + 3]), R.get(ops[pc + 4]), args));
            } else if (R.get(ops[pc + 5]) === undefined && R.get(ops[pc + 2]) === realm.apply) {
              R.set(a, E.forward(R.get(ops[pc + 3]), R.get(ops[pc + 4]), args));
            } else {
              E.noteUnusual();
              if (R.get(ops[pc + 5]) === undefined) R.set(ops[pc + 5], E.argumentsOf(fn, args));
              R.set(a, E.call2(E.callee(R.get(ops[pc + 2])), R.get(ops[pc + 3]), R.get(ops[pc + 4]), R.get(ops[pc + 5])));
            }
            pc += 6;
            continue;
          }
          case Op.ForwardRest:
            framePositions[depth] = pc;
            exposeArguments(R, code, args);
            if (isGiven() && isApply(R.get(ops[pc + 2]))) {
              R.set(a, invoke(R.get(ops[pc + 3]), R.get(ops[pc + 4]), args.from(code.parameters)));
            } else if (R.get(ops[pc + 2]) === realm.apply) {
              R.set(a, E.forward(R.get(ops[pc + 3]), R.get(ops[pc + 4]), args.from(code.parameters)));
            } else {
              E.noteUnusual();
              R.set(ops[pc + 5], E.newArrayFrom(args.from(code.parameters)));
              R.set(a, E.call2(E.callee(R.get(ops[pc + 2])), R.get(ops[pc + 3]), R.get(ops[pc + 4]), R.get(ops[pc + 5])));
            }
            pc += 6;
            continue;
          case Op.Arguments:
            exposeArguments(R, code, args);
            R.set(a, E.newArguments(args));
            pc += 2;
            continue;
          case Op.MappedArguments:
            exposeArguments(R, code, args);
            R.set(a, E.newMappedArguments(args, fn, scope));
            pc += 2;
            continue;
          case Op.NoteArguments:
            E.noteArguments(depth, args);
            pc += 1;
            continue;
          case Op.Rest:
            exposeArguments(R, code, args);
            R.set(a, E.newArrayFrom(args.from(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.Call:
            framePositions[depth] = pc;
            if (!isSpecialized() && usually(code.hasTreads, false)) E.tread(code, pc);
            R.set(a, invoke(R.get(ops[pc + 2]), undefined, operands(R, base, ops[pc + 3], ops[pc + 4]), isProfiled() ? code.lengths[pc] : 0, callsNative(code, pc), varies(code, pc)));
            pc += 5;
            continue;
          case Op.CallMethod:
            framePositions[depth] = pc;
            if (isProfiled() && code.listings[pc] !== 0) {
              const listing = code.listing[pc] as E.Listing;
              const source = R.get(E.listedIn(ops, pc, listing));
              const other = R.get(E.otherIn(ops, pc, listing));
              const at = E.isAsListed(code, pc, R.get(ops[pc + 2]), other) ? E.caseOf(code, pc, source) : -1;
              if (at >= 0) {
                R.set(a, E.resultOf(code, pc, at, source, other));
                pc += 6;
                continue;
              }
            }
            if (isGeneral() && !isCool() && code.likely[pc] !== 0 && E.isWorthATry(R.get(ops[pc + 2]), E.usual[code.likely[pc] & 63])) {
              R.set(a, inPlace(code.likely[pc], code.likelySerial[pc], R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], ops[pc + 5])));
            } else if (isGeneral() && !isCool() && code.possibly[pc] !== 0 && E.isWorthATry(R.get(ops[pc + 2]), E.usual[code.possibly[pc] & 63])) {
              R.set(a, inPlace(code.possibly[pc], code.possiblySerial[pc], R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], ops[pc + 5])));
            } else {
              R.set(a, invoke(R.get(ops[pc + 2]), R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], ops[pc + 5]), isProfiled() ? code.lengths[pc] : 0, callsNative(code, pc), varies(code, pc)));
            }
            if (callsNative(code, pc) && code.reckons[pc] === E.Reckons.InDoubles) expectNumber(R, a, pc + 6);
            pc += 6;
            continue;
          case Op.CallSpread:
            framePositions[depth] = pc;
            if (isLaidOut(R, R.get(ops[pc + 4]), ops[pc + 5], code, pc)) {
              R.set(a, invoke(R.get(ops[pc + 2]), R.get(ops[pc + 3]), operands(R, base, ops[pc + 5], (code.lengths[pc] - 1) & 15)));
            } else {
              R.set(a, E.apply(E.callee(R.get(ops[pc + 2])), R.get(ops[pc + 3]), R.get(ops[pc + 4])));
            }
            pc += 6;
            continue;
          case Op.CallApply:
            framePositions[depth] = pc;
            if (isApply(R.get(ops[pc + 2])) && isLaidOut(R, R.get((ops[pc + 4] + 1) & 0xffff), ops[pc + 5], code, pc)) {
              R.set(a, invoke(R.get(ops[pc + 3]), R.get(ops[pc + 4]), operands(R, base, ops[pc + 5], (code.lengths[pc] - 1) & 15)));
            } else {
              R.set(a, invoke(R.get(ops[pc + 2]), R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], 2)));
            }
            pc += 6;
            continue;
          case Op.CallEval:
            framePositions[depth] = pc;
            R.set(a, E.callEval(R.get(ops[pc + 2]), R.get(ops[pc + 3]), E.listOf(R.get(ops[pc + 4])), scope, ops[pc + 5], fn.code, pc));
            pc += 6;
            continue;
          case Op.New: {
            framePositions[depth] = pc;
            if (!isSpecialized() && usually(code.hasTreads, false)) E.tread(code, pc);
            const known = knownRoot(code, pc, R.get(ops[pc + 2]));
            R.set(a, instantiate(R.get(ops[pc + 2]), operands(R, base, ops[pc + 3], ops[pc + 4]), isProfiled() ? code.roots[pc] : 0, isProfiled() ? code.rooms[pc] : 0, known, isSpecialized() ? code.births[pc] : ops[pc + 5], isProfiled() ? code.firsts[pc] : 0, isProfiled() ? code.wanted[pc] : 0, isProfiled() && code.renews[pc] !== 0));
            pc += 6;
            continue;
          }
          case Op.NewSpread:
            framePositions[depth] = pc;
            R.set(a, E.bared(E.constructFrom(E.expectConstructor(R.get(ops[pc + 2])), R.get(ops[pc + 4]) as JSObject, R.get(ops[pc + 3]) as JSObject)));
            pc += 5;
            continue;
          case Op.SuperCall: {
            framePositions[depth] = pc;
            const parent = R.get(ops[pc + 2]);
            const made = R.get(ops[pc + 6]);
            const newTarget = R.get(ops[pc + 3]) as JSObject;
            if (parent instanceof Closure) guessCode(parent, parent.code);
            if (made instanceof JSObject && parent instanceof Closure && parent.code.isConstructor) {
              R.set(ops[pc + 6], undefined);
              R.set(a, outcome(parent, run(parent, made, operands(R, base, ops[pc + 4], ops[pc + 5]), newTarget, null), made));
            } else if (made instanceof JSObject && parent === realm.objectConstructor) {
              R.set(ops[pc + 6], undefined);
              R.set(a, made);
            } else {
              R.set(a, construct(parent, operands(R, base, ops[pc + 4], ops[pc + 5]), newTarget));
            }
            pc += 7;
            continue;
          }
          case Op.InitFields: {
            framePositions[depth] = pc;
            const fields = isSettled(code, pc) ? (settled(code, pc) as Closure) : (R.get(a) as Closure).fields;
            if (fields !== null) {
              guessCode(fields, fields.code);
              run(fields, R.get(ops[pc + 2]), operands(R, base, code.registers & 0xffff, 0), undefined, null);
            } else if (isProfiled() && (R.get(a) as Closure).code.hasFields) {
              unexpected();
            }
            pc += 3;
            continue;
          }
          case Op.BindThis:
            if (R.get(a) !== TDZ) E.throwReference("'super()' can't be called more than once in a constructor.");
            pc += 2;
            continue;
          case Op.DerivedResult:
            R.set(a, R.get(ops[pc + 2]) === undefined ? R.get(ops[pc + 3]) : R.get(ops[pc + 2]));
            pc += 4;
            continue;
          case Op.Return:
            if (!isSpecialized() && usually(false, true) && base < stackSeen()) atLength();
            result = R.get(a);
            break body;
          case Op.ReturnUndefined:
            if (!isSpecialized() && usually(false, true) && base < stackSeen()) atLength();
            result = undefined;
            break body;
          case Op.Throw:
            throw R.get(a);
          case Op.ThrowError:
            throw E.earlyError(a, sewn(K, ops[pc + 2]) as string);
          case Op.RequireCoercible:
            if (R.get(a) == null) E.notAnObject(R.get(a));
            pc += 2;
            continue;
          case Op.RequireObject:
            E.expectResult(R.get(a));
            pc += 2;
            continue;
          case Op.ForIn:
            framePositions[depth] = pc;
            R.set(a, E.enumerate(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.ForInNext: {
            const it = R.get(ops[pc + 2]);
            const v = it instanceof E.NameEnumerator ? it.step() : (it as E.Enumerator).step();
            if (v === EMPTY) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            R.set(a, v);
            pc += 5;
            continue;
          }
          case Op.IterNext: {
            const got = position(ops[pc + 5], ops[pc + 6]);
            if (R.get(ops[pc + 2]) instanceof E.ScriptIter && got !== pc + 7) {
              pc += 7;
              continue;
            }
            const v = nextOf(R.get(ops[pc + 2]), depth, pc, isProfiled() ? code.lengths[pc] : 0);
            if (v === EMPTY) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            R.set(a, v);
            pc = got;
            continue;
          }
          case Op.GetIter: {
            framePositions[depth] = pc;
            const over = R.get(ops[pc + 2]);
            R.set(a, isProfiled() && code.lengths[pc] !== 0 && E.isOrdinary(over) ? E.iterateAsWritten(over) : E.iterate(over));
            pc += 3;
            continue;
          }
          case Op.GetAsyncIter:
            framePositions[depth] = pc;
            R.set(a, E.getAsyncIterator(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.IterNextPair: {
            if (!isSpecialized()) framePositions[depth] = pc;
            const pair = E.stepPairAsMet(R.get(ops[pc + 2]) as Iter, ops[pc + 3], isProfiled() ? code.lengths[pc] : 0);
            if (pair.first === EMPTY) {
              pc = position(ops[pc + 4], ops[pc + 5]);
              continue;
            }
            R.set(a, pair.first);
            R.set((a + 1) & 0xffff, pair.second);
            pc += 6;
            continue;
          }
          case Op.PatternIter: {
            const v = R.get(ops[pc + 2]);
            R.set(a, v instanceof JSArray && E.iteratesPlainly(v) ? v : E.iterate(v));
            R.set((a + 1) & 0xffff, 0);
            pc += 3;
            continue;
          }
          case Op.LiteralIter:
            if (realm.arrayIterationIsPristine()) R.set(a, undefined);
            else R.set(a, E.iterate(E.newArrayFrom(operands(R, base, ops[pc + 2], ops[pc + 3]))));
            R.set((a + 1) & 0xffff, 0);
            pc += 4;
            continue;
          case Op.LiteralArray:
            if (R.get(a) === undefined && !realm.arrayIterationIsPristine()) {
              R.set(a, E.newArrayFrom(operands(R, base, ops[pc + 2], ops[pc + 3])));
            }
            pc += 4;
            continue;
          case Op.IterStep: {
            const it = R.get(ops[pc + 2]);
            R.set((ops[pc + 2] + 1) & 0xffff, ops[pc + 3] + 1);
            if (it !== undefined) {
              if (!isSpecialized()) framePositions[depth] = pc;
              R.set(ops[pc + 2], null);
              const v = stepAt(it, ops[pc + 3]);
              if (v !== EMPTY) R.set(ops[pc + 2], it);
              R.set(a, v === EMPTY ? undefined : v);
            }
            pc += 4;
            continue;
          }
          case Op.IterRest: {
            framePositions[depth] = pc;
            const it = R.get(ops[pc + 2]);
            R.set(ops[pc + 2], null);
            R.set(a, E.restAt(it, ops[pc + 3], isProfiled() ? code.lengths[pc] : 0));
            pc += 4;
            continue;
          }
          case Op.IterClose:
            if (!isSpecialized()) framePositions[depth] = pc;
            if (!isClosed(R.get(a))) E.iterFor(R.get(a), R.get((a + 1) & 0xffff)).close();
            pc += 2;
            continue;
          case Op.IterCloseQuietly:
            if (!isClosed(R.get(a))) E.iterFor(R.get(a), R.get((a + 1) & 0xffff)).closeQuietly();
            pc += 2;
            continue;
          case Op.IterExpose:
            R.set(a, (R.get(a) as Iter).exposed());
            pc += 2;
            continue;
          case Op.IterParts: {
            const it = R.get(ops[pc + 2]) as Iter;
            R.set(a, it.iterator);
            R.set((a + 1) & 0xffff, it.next);
            pc += 3;
            continue;
          }
          case Op.IterDone:
            R.set(a, (R.get(ops[pc + 2]) as Iter).done);
            pc += 3;
            continue;
          case Op.IterSetDone:
            (R.get(a) as Iter).done = ops[pc + 2] !== 0;
            pc += 3;
            continue;
          case Op.Yield:
            result = R.get(ops[pc + 2]);
            suspend(co!, Suspension.Yield, R, base, pc + 3, scope, a, code, a);
            break body;
          case Op.Await:
            result = R.get(ops[pc + 2]);
            if (co!.isJob && goesOnAtOnce(R, a, result, depth, code)) {
              pc += 3;
              continue;
            }
            E.noteUnusual();
            suspend(co!, Suspension.Await, R, base, pc + 3, scope, a, code, a);
            break body;
          case Op.InitialYield: {
            if (code.neverYields && E.isDelegated(fn)) {
              pc += 1;
              continue;
            }
            if (code.neverYields) E.noteUnusual();
            const made = code.isProgram ? co! : E.newResumable(fn, self, code.registers);
            suspend(made, Suspension.InitialYield, R, base, pc + 1, scope, code.registers & 0xffff, code);
            result = code.isProgram ? undefined : E.newGenerator(fn, made, code.kind);
            break body;
          }
          case Op.Async:
            R.set(a, new E.JSPromise(realm.promiseShape));
            R.set((a + 1) & 0xffff, E.isAwaited(fn) ? null : undefined);
            pc += 2;
            continue;
          case Op.Wait: {
            framePositions[depth] = pc;
            const awaited = E.toAwaited(R.get(ops[pc + 2]), depth);
            const own = R.get((ops[pc + 3] + 1) & 0xffff);
            if (own !== undefined && goesOnAtOnce(R, a, awaited, depth, code)) {
              pc += 4;
              continue;
            }
            E.noteUnusual();
            const waiting = own instanceof Resumable ? own : E.newResumable(fn, self, code.registers);
            R.set((ops[pc + 3] + 1) & 0xffff, waiting);
            result = R.get(ops[pc + 3]);
            suspend(waiting, Suspension.Await, R, base, pc + 4, scope, a, code, a);
            if (isSpecialized()) waiting.noteOwn(ops[pc + 3], result);
            E.waitFor(awaited, waiting, depth);
            break body;
          }
          case Op.Fulfil:
            if (!isSpecialized()) framePositions[depth] = pc;
            result = R.get(a);
            (result as E.JSPromise).resolve(R.get(ops[pc + 2]));
            break body;
          case Op.Fail:
            result = R.get(a);
            (result as E.JSPromise).rejectAsTold(R.get(ops[pc + 2]));
            break body;
          case Op.Awaits:
            if ((a === ops[pc + 2] ? co!.isJob : R.get((ops[pc + 2] + 1) & 0xffff) !== undefined) && E.mayGoOnAbove(depth)) E.announce(R.get(a), undefined);
            pc += 3;
            continue;
          case Op.Delegates: {
            const isDirect = E.canRunAtOnce(R.get(ops[pc + 2]));
            if (isDirect) E.announce(undefined, R.get(ops[pc + 2]));
            R.set(a, isDirect);
            pc += 3;
            continue;
          }
          case Op.StepInner: {
            framePositions[depth] = pc;
            const it = R.get(ops[pc + 2]);
            if (it instanceof E.NativeIter) {
              const inner = it.source;
              if (inner instanceof E.GeneratorObject) {
                R.set(a, inner.advance(R.get(ops[pc + 3])));
                R.set((a + 1) & 0xffff, inner.passesOn());
                pc = inner.isDone() ? position(ops[pc + 4], ops[pc + 5]) : position(ops[pc + 6], ops[pc + 7]);
                continue;
              }
              if (inner.steps <= E.Steps.RegExpString) {
                const v = inner.step();
                pc = v === EMPTY ? position(ops[pc + 4], ops[pc + 5]) : position(ops[pc + 6], ops[pc + 7]);
                R.set(a, E.orUndefined(v));
                R.set((a + 1) & 0xffff, false);
                continue;
              }
            }
            pc += 8;
            continue;
          }
          case Op.YieldResult:
            result = R.get(ops[pc + 2]);
            suspend(co!, Suspension.YieldResult, R, base, pc + 3, scope, a, code);
            break body;
          case Op.GetMethod:
            R.set(a, E.getMethod(R.get(ops[pc + 2]), sewn(K, ops[pc + 3]) as Atom));
            pc += 4;
            continue;
          case Op.DisposeMethod:
            R.set(a, E.disposeMethod(R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.NewDisposer:
            R.set(a, new E.Disposer());
            pc += 2;
            continue;
          case Op.AddDisposable:
            (R.get(a) as E.Disposer).add(R.get(ops[pc + 2]), ops[pc + 3] !== 0);
            pc += 4;
            continue;
          case Op.NextDisposable: {
            const next = (R.get(ops[pc + 2]) as E.Disposer).take();
            if (next === undefined) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            R.set(a, next.method);
            R.set((a + 1) & 0xffff, next.value);
            R.set((a + 2) & 0xffff, next.awaits);
            pc += 5;
            continue;
          }
          case Op.Suppress:
            R.set(a, E.suppressed(R.get(a), R.get(ops[pc + 2])));
            pc += 3;
            continue;
          case Op.ImportCall:
            R.set(a, E.importDynamically(code.source, R.get(ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4]));
            pc += 5;
            continue;
          case Op.ImportMeta:
            R.set(a, E.importMeta(code.source));
            pc += 2;
            continue;
          case Op.Changes:
            if (!isSpecialized()) noteChange(up(scope, a), ops[pc + 2], R.get(ops[pc + 3]));
            if (isSpecialized() ? code.bits[pc] !== 0 : E.watchesVariables() && E.mayBeWatched(up(scope, a), ops[pc + 2])) {
              if (!isSameWord(up(scope, a).vars[ops[pc + 2]], R.get(ops[pc + 3]))) E.changesIn(up(scope, a), ops[pc + 2]);
            } else if (isProfiled() && code.tallies[pc] !== 0 && !isClear(E.promises.broken, 0)) unexpected();
            pc += 4;
            continue;
          case Op.Tail: {
            if (isInlined() || (depth <= E.DEEP && (isSpecialized() || base <= E.STACK_LIMIT >> 1))) {
              pc += 5;
              continue;
            }
            atLength();
            E.noteUnusual();
            const f = R.get(a);
            const count = ops[pc + 4];
            if (!E.isCallable(f) || (count === E.Instead.OfEval && f === realm.eval)) {
              pc += 5;
              continue;
            }
            framePositions[depth] = pc + 5;
            const receiver = ops[pc + 2] === E.Instead.NoThis ? undefined : R.get(ops[pc + 2]);
            if (count === E.Instead.OfRest || count === E.Instead.OfArguments) exposeArguments(R, code, args);
            if (count === E.Instead.OfArguments) result = E.callLast(f, receiver, [R.get(ops[pc + 3]), R.get(ops[pc + 10]) ?? E.argumentsOf(fn, args)], depth);
            else if (count < E.Instead.OfRest) result = E.callLast(f, receiver, operands(R, base, ops[pc + 3], count).toArray(), depth);
            else if (count === E.Instead.OfRest) result = E.callLast(f, receiver, [R.get(ops[pc + 3]), E.newArrayFrom(args.from(code.parameters))], depth);
            else result = E.callLast(f, receiver, E.listOf(R.get(ops[pc + 3])), depth);
            break body;
          }
          case Op.Pick: {
            if (isSpecialized() ? !E.picks(R.get(a), code.picks[pc]) : code.observed !== null) {
              pc += 4;
              continue;
            }
            const at = pc + 4 + oneOf(E.pick(cacheAt(caches, gists, ops[pc + 2]), R.get(a), ops[pc + 3]), ops[pc + 3] + 1) * 5;
            if (at === pc + 4 + ops[pc + 3] * 5) {
              pc = at;
              continue;
            }
            R.set(a, (isSpecialized() ? K : code.constants)[ops[at + 2]]);
            pc = position(ops[at + 3], ops[at + 4]);
            continue;
          }
          case Op.Loop:
            if (!isSpecialized() && usually(false, true) && code.wait !== 0) {
              code.wait--;
              pc += 1;
              continue;
            }
            atLength();
            if (!isSpecialized()) framePositions[depth] = pc;
            if (!isSpecialized()) E.lookUp();
            const isDue = !isSpecialized() && code.cloth !== null && code.wait === 0;
            if (isDue) E.noteRounds(code);
            else if (!isSpecialized() && code.cloth !== null) E.noteBareRound(code);
            if (!isSpecialized() && code.reentry === null && code.wait === 0) code.wait = 255;
            const isWorn = !isSpecialized() && ((code.reentry !== null && E.wantsBack(code, pc)) || (code.chill !== 0 && ops !== code.ops));
            if (!isSpecialized() && (isWorn || E.wantsPlait(fn, self, pc, base, scope, isDue))) {
              setTop(base);
              vm.depth = (depth - 1) & 0xffff;
              const loop = pc;
              // What comes out has been past the handlers.
              pc = E.IN_COPY;
              result = E.handOver(fn, self, args, newTarget, co, scope, loop, true);
              break body;
            }
            if (isGeneral() && code.reentered[pc] !== 0 && code.reentry !== null) {
              if (code.wait > 1) code.wait--;
              else if (E.wantsOut(code, pc)) giveWay(pc);
            }
            if (isProfiled() && !isGeneral() && !isInlined() && code.looksUp[pc] !== 0 && isAsked()) giveWay(pc);
            pc += 1;
            if (!isSpecialized()) wear(dressed(code, base, E.Heat.OfRound, self));
            continue;
          case Op.Here:
            framePositions[depth] = pc;
            pc += 1;
            continue;
          case Op.Debugger:
            framePositions[depth] = pc;
            E.reached(fn, scope, depth, a, position(ops[pc + 2], ops[pc + 3]));
            pc += 4;
            continue;
          case Op.Bail:
            vm.depth = hasFrame() ? (depth - 1) & 0xffff : depth;
            if (isGiven() && code.handsAside) result = E.handOverFrom(E.handed, fn, self, newTarget, co, scope, pc);
            else if (isWrapper() && !code.needsArguments) result = E.handOverAtOnce(fn, self, args, newTarget, co);
            else if (isGiven()) result = E.handOverWith(fn, self, code.needsArguments ? args.length : 0, newTarget, co, scope, pc);
            else result = E.handOver(fn, self, args, newTarget, co, scope, pc, isGeneral());
            break body;
          case Op.Profile: {
            wear<E.Entry>(null);
            if (E.imaging.isOn) {
              pc = E.attend(fn, pc, base, depth, scope);
              continue;
            }
            const then = E.foresight.isWanted ? E.intervene(fn, pc, R, depth, self, args, newTarget, scope) : E.Then.Observe;
            if (then === E.Then.Observe) E.observe(fn, pc, R, depth, self, args);
            if (then !== E.Then.Stop) continue;
            result = E.foresight.result;
            break body;
          }
          case Op.GetFrom:
            R.set(a, (sewn(K, ops[pc + 2]) as Scope).vars[ops[pc + 3]]);
            pc += 4;
            continue;
          case Op.SetFrom:
            (sewn(K, a) as Scope).vars[ops[pc + 2]] = R.get(ops[pc + 3]);
            pc += 4;
            continue;
          case Op.ChangesIn: {
            const s = sewn(K, a) as Scope;
            noteChange(s, ops[pc + 2], R.get(ops[pc + 3]));
            if (E.mayBeWatched(s, ops[pc + 2]) && !isSameWord(s.vars[ops[pc + 2]], R.get(ops[pc + 3]))) E.changesIn(s, ops[pc + 2]);
            pc += 4;
            continue;
          }
          case Op.ThisOf: {
            const x = R.get(ops[pc + 2]);
            R.set(a, x instanceof JSObject ? x : x == null ? realm.global : boxedSeldom(x));
            pc += 3;
            continue;
          }
          case Op.Out: {
            atLength();
            const n = ops[pc + 5];
            framePositions[depth] = ops[pc + 7];
            E.noteWayOut(code, ops[pc + 7]);
            R.set(a, E.goOnAt(sewn(K, ops[pc + 2]) as Closure, n >= 0x8000 ? undefined : R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], n & 0x7fff), ops[pc + 6]));
            pc += 8;
            continue;
          }
          case Op.Back: {
            if (E.hasBeenSeen(code, pc)) {
              takeStep();
              continue;
            }
            setTop(base);
            vm.depth = (depth - 1) & 0xffff;
            const from = pc;
            pc = E.IN_COPY;
            result = E.handOver(fn, self, args, newTarget, co, scope, from, true);
            break body;
          }
          case Op.Missed:
            if (E.learn(code, pc, R)) wear<E.Entry>(null);
            takeStep();
            continue;
          case Op.Never:
            check(usually(true, false));
            pc += 1;
            continue;
          case Op.IsCallee:
            if (!isSameWord(R.get(ops[pc + 2]), sewn(objects, ops[pc + 6]))) {
              atLength();
              continue;
            }
            pc += 1;
            continue;
          case Op.IsKey:
            if (!isSameWord(R.get(a), sewn(caches, ops[pc + 2]).key)) {
              atLength();
              continue;
            }
            pc += 1;
            continue;
          case Op.Tread:
            E.trodden[ops[pc + 2]] = 1;
            pc += 1;
            continue;
          case Op.IsCalleeCounted: {
            const guest = (sewn(objects, ops[pc + 6]) as Closure).code;
            if (!isSameWord(R.get(ops[pc + 2]), sewn(objects, ops[pc + 6])) || realm.global !== sewn(objects, ops[pc + 7]) || guest.due <= 0) {
              atLength();
              continue;
            }
            guest.due--;
            pc += 1;
            continue;
          }
          case Op.IsCalleeHere:
            if (!isSameWord(R.get(ops[pc + 2]), sewn(objects, ops[pc + 6])) || realm.global !== sewn(objects, ops[pc + 7])) {
              atLength();
              continue;
            }
            pc += 1;
            continue;
          case Op.GetKept:
            R.set(a, sewn(scopes, ops[pc + 2]).vars[ops[pc + 3]]);
            pc += 1;
            continue;
          case Op.SetKept:
            sewn(scopes, a).vars[ops[pc + 2]] = R.get(ops[pc + 3]);
            pc += 1;
            continue;
          case Op.GetOwn: {
            const o = R.get(ops[pc + 2]);
            if (!(o instanceof Loose) || o.ownShape !== sewn(shapes, ops[pc + 4])) {
              atLength();
              continue;
            }
            R.set(a, o.slots[ops[pc + 5]]);
            pc += 1;
            continue;
          }
          case Op.GetKnown: {
            const o = R.get(ops[pc + 2]);
            const c = sewn(caches, ops[pc + 3]);
            if (!(o instanceof Loose) || o.ownShape !== c.known) {
              atLength();
              continue;
            }
            R.set(a, c.value);
            pc += 1;
            continue;
          }
          case Op.GetInherited: {
            const o = R.get(ops[pc + 2]);
            const c = sewn(caches, ops[pc + 3]);
            if (!(o instanceof Loose) || o.ownShape !== c.other || c.isAccessor) {
              atLength();
              continue;
            }
            R.set(a, c.holder.slots[c.otherSlot]);
            pc += 1;
            continue;
          }
          case Op.GetByGetter: {
            const o = R.get(ops[pc + 2]);
            const c = sewn(caches, ops[pc + 3]);
            if (!(o instanceof Loose) || o.ownShape !== c.other || !c.isAccessor) {
              atLength();
              continue;
            }
            framePositions[depth] = pc;
            R.set(a, E.byGetter(c, o));
            pc += 1;
            continue;
          }
          case Op.GetOfText: {
            const c = sewn(caches, ops[pc + 3]);
            if (typeof R.get(ops[pc + 2]) !== "string" || realm.stringProto.shape !== c.known) {
              atLength();
              continue;
            }
            R.set(a, c.value);
            pc += 1;
            continue;
          }
          case Op.GetFar: {
            R.set(a, E.getCached(R.get(ops[pc + 2]), sewn(caches, ops[pc + 3])));
            pc += 1;
            continue;
          }
          case Op.GetSteady: {
            const c = sewn(caches, ops[pc + 3]);
            if (!isSameWord(R.get(ops[pc + 2]), c.holder)) {
              atLength();
              continue;
            }
            R.set(a, c.value);
            pc += 1;
            continue;
          }
          case Op.GetLabelled: {
            const o = R.get(ops[pc + 2]);
            if (!(o instanceof Loose) || o.ownShape.labels[ops[pc + 5] & 31] !== ops[pc + 4]) {
              atLength();
              continue;
            }
            R.set(a, o.slots[ops[pc + 5]]);
            pc += 1;
            continue;
          }
          case Op.GetLabelling: {
            R.set(a, E.getLabelling(R.get(ops[pc + 2]), sewn(caches, ops[pc + 3])));
            pc += 1;
            continue;
          }
          case Op.SetOwn: {
            const o = R.get(a);
            if (!(o instanceof Loose) || o.ownShape !== sewn(shapes, ops[pc + 5])) {
              atLength();
              continue;
            }
            o.slots[ops[pc + 6]] = R.get(ops[pc + 3]);
            pc += 1;
            continue;
          }
          case Op.SetAdding: {
            const o = R.get(a);
            const c = sewn(caches, ops[pc + 2]);
            if (!(o instanceof Loose) || o.ownShape !== c.other || c.otherSlot >= o.slots.length) {
              atLength();
              continue;
            }
            o.slots[c.otherSlot] = R.get(ops[pc + 3]);
            o.ownShape = c.after;
            pc += 1;
            continue;
          }
          case Op.SetFar: {
            E.setCached(R.get(a), sewn(caches, ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4] !== 0);
            pc += 1;
            continue;
          }
          case Op.SetLabelled: {
            const o = R.get(a);
            if (!(o instanceof Loose) || o.ownShape.labels[ops[pc + 6] & 31] !== ops[pc + 5]) {
              atLength();
              continue;
            }
            o.slots[ops[pc + 6]] = R.get(ops[pc + 3]);
            pc += 1;
            continue;
          }
          case Op.SetLabelling: {
            E.setLabelling(R.get(a), sewn(caches, ops[pc + 2]), R.get(ops[pc + 3]), ops[pc + 4] !== 0);
            pc += 1;
            continue;
          }
          case Op.InitOwn: {
            const o = R.get(a);
            if (!(o instanceof Loose) || o.ownShape !== sewn(shapes, ops[pc + 4]) || ops[pc + 6] >= o.slots.length) {
              atLength();
              continue;
            }
            o.slots[ops[pc + 6]] = R.get(ops[pc + 3]);
            o.ownShape = sewn(shapes, ops[pc + 5]);
            pc += 1;
            continue;
          }
          case Op.Hold: {
            const o = R.get(a);
            if (o instanceof Loose) {
              hold(objects, o);
            } else {
              aside();
              hold(objects, E.APART);
            }
            pc += 1;
            continue;
          }
          case Op.GetOwnHeld: {
            const o = held(objects);
            if (o.ownShape !== sewn(shapes, ops[pc + 4])) {
              atLength();
              continue;
            }
            R.set(a, o.slots[ops[pc + 5]]);
            pc += 1;
            continue;
          }
          case Op.GetKnownHeld: {
            const o = held(objects);
            const c = sewn(caches, ops[pc + 3]);
            if (o.ownShape !== c.known) {
              atLength();
              continue;
            }
            R.set(a, c.value);
            pc += 1;
            continue;
          }
          case Op.GetInheritedHeld: {
            const o = held(objects);
            const c = sewn(caches, ops[pc + 3]);
            if (o.ownShape !== c.other || c.isAccessor) {
              atLength();
              continue;
            }
            R.set(a, c.holder.slots[c.otherSlot]);
            pc += 1;
            continue;
          }
          case Op.GetLabelledHeld: {
            const o = held(objects);
            if (o.ownShape.labels[ops[pc + 5] & 31] !== ops[pc + 4]) {
              atLength();
              continue;
            }
            R.set(a, o.slots[ops[pc + 5]]);
            pc += 1;
            continue;
          }
          case Op.SetOwnHeld: {
            const o = held(objects);
            if (o.ownShape !== sewn(shapes, ops[pc + 5])) {
              atLength();
              continue;
            }
            o.slots[ops[pc + 6]] = R.get(ops[pc + 3]);
            pc += 1;
            continue;
          }
          case Op.SetAddingHeld: {
            const o = held(objects);
            const c = sewn(caches, ops[pc + 2]);
            if (o.ownShape !== c.other || c.otherSlot >= o.slots.length) {
              atLength();
              continue;
            }
            o.slots[c.otherSlot] = R.get(ops[pc + 3]);
            o.ownShape = c.after;
            pc += 1;
            continue;
          }
          case Op.SetLabelledHeld: {
            const o = held(objects);
            if (o.ownShape.labels[ops[pc + 6] & 31] !== ops[pc + 5]) {
              atLength();
              continue;
            }
            o.slots[ops[pc + 6]] = R.get(ops[pc + 3]);
            pc += 1;
            continue;
          }
          case Op.InitOwnHeld: {
            const o = held(objects);
            if (o.ownShape !== sewn(shapes, ops[pc + 4]) || ops[pc + 6] >= o.slots.length) {
              atLength();
              continue;
            }
            o.slots[ops[pc + 6]] = R.get(ops[pc + 3]);
            o.ownShape = sewn(shapes, ops[pc + 5]);
            pc += 1;
            continue;
          }
          case Op.LengthOfText: {
            const o = R.get(ops[pc + 2]);
            if (typeof o !== "string") {
              atLength();
              continue;
            }
            R.set(a, o.length);
            pc += 1;
            continue;
          }
          case Op.LengthOfTyped: {
            const o = R.get(ops[pc + 2]);
            if (!(o instanceof E.TypedArray) || o.shape.typedEpoch !== E.epochs.protos) {
              atLength();
              continue;
            }
            R.set(a, o.length);
            pc += 1;
            continue;
          }
          case Op.GetDouble: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.DoubleArray) || !heldAsInt32(k) || !isInside(k, o.doubles.length)) {
              atLength();
              continue;
            }
            R.set(a, o.doubles[k]);
            pc += 1;
            continue;
          }
          case Op.SetDouble: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.DoubleArray) || !heldAsInt32(k) || !isInside(k, o.doubles.length) || typeof v !== "number") {
              atLength();
              continue;
            }
            o.doubles[k] = v;
            pc += 1;
            continue;
          }
          case Op.GetNamed: {
            framePositions[depth] = pc;
            R.set(a, E.getFarElem(R.get(ops[pc + 2]), R.get(ops[pc + 3])));
            pc += 1;
            continue;
          }
          case Op.AddDoubles: {
            const p = likelyDouble(R.get(ops[pc + 2]));
            const q = likelyDouble(R.get(ops[pc + 3]));
            R.set(a, p + q);
            pc += 1;
            continue;
          }
          case Op.SubDoubles: {
            const p = likelyDouble(R.get(ops[pc + 2]));
            const q = likelyDouble(R.get(ops[pc + 3]));
            R.set(a, p - q);
            pc += 1;
            continue;
          }
          case Op.MulDoubles: {
            const p = likelyDouble(R.get(ops[pc + 2]));
            const q = likelyDouble(R.get(ops[pc + 3]));
            R.set(a, p * q);
            pc += 1;
            continue;
          }
          case Op.JLtDoubles: {
            const p = likelyDouble(R.get(a));
            const q = likelyDouble(R.get(ops[pc + 2]));
            if (p < q) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JLeDoubles: {
            const p = likelyDouble(R.get(a));
            const q = likelyDouble(R.get(ops[pc + 2]));
            if (p <= q) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNLtDoubles: {
            const p = likelyDouble(R.get(a));
            const q = likelyDouble(R.get(ops[pc + 2]));
            if (!(p < q)) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNLeDoubles: {
            const p = likelyDouble(R.get(a));
            const q = likelyDouble(R.get(ops[pc + 2]));
            if (!(p <= q)) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JSame: {
            if (sameThing(R.get(a), R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JOther: {
            if (!sameThing(R.get(a), R.get(a), R.get(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JWord: {
            if (isSameWord(R.get(a), sewn(K, ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotWord: {
            if (!isSameWord(R.get(a), sewn(K, ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JInt: {
            if (isSameWord(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotInt: {
            if (!isSameWord(R.get(a), signed(ops[pc + 2]))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JZero: {
            if (R.get(a) === 0) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotZero: {
            if (!(R.get(a) === 0)) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JText: {
            if (sameText(R.get(a), sewn(K, ops[pc + 2]), ops[pc + 5])) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotText: {
            if (!sameText(R.get(a), sewn(K, ops[pc + 2]), ops[pc + 5])) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JString: {
            if (typeof R.get(a) === "string") {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotString: {
            if (!(typeof R.get(a) === "string")) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNumber: {
            if (typeof R.get(a) === "number") {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotNumber: {
            if (!(typeof R.get(a) === "number")) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JFunction: {
            if (isFunction(R.get(a))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotFunction: {
            if (!isFunction(R.get(a))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JObject: {
            if (isObjectOrNull(R.get(a))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotObject: {
            if (!isObjectOrNull(R.get(a))) {
              pc = position(ops[pc + 3], ops[pc + 4]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JSomething: {
            const x = R.get(a);
            if (x instanceof JSObject) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            if (x != null) {
              atLength();
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNothing: {
            const x = R.get(a);
            if (x == null) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            if (!(x instanceof JSObject)) {
              atLength();
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNotNought: {
            const x = R.get(a);
            if (!heldAsInt32(x)) {
              atLength();
              continue;
            }
            if (x !== 0) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.JNought: {
            const x = R.get(a);
            if (!heldAsInt32(x)) {
              atLength();
              continue;
            }
            if (!(x !== 0)) {
              pc = position(ops[pc + 2], ops[pc + 3]);
              continue;
            }
            pc += 1;
            continue;
          }
          case Op.CallNative: {
            const f = R.get(ops[pc + 2]);
            if (!(f instanceof E.NativeFunction) || f.realm !== realm) {
              atLength();
              continue;
            }
            framePositions[depth] = pc;
            R.set(a, f.body(undefined, operands(R, base, ops[pc + 3], ops[pc + 4]), undefined));
            pc += 1;
            continue;
          }
          case Op.CallNativeMethod: {
            const f = R.get(ops[pc + 2]);
            if (!(f instanceof E.NativeFunction) || f.realm !== realm) {
              atLength();
              continue;
            }
            framePositions[depth] = pc;
            R.set(a, f.body(R.get(ops[pc + 3]), operands(R, base, ops[pc + 4], ops[pc + 5]), undefined));
            pc += 1;
            continue;
          }
          case Op.CharCodeAt: {
            const s = R.get(ops[pc + 3]);
            const i = R.get(ops[pc + 4]);
            if (!isSameWord(R.get(ops[pc + 2]), sewn(objects, ops[pc + 6])) || typeof s !== "string" || !heldAsInt32(i) || !isInside(i, s.length)) {
              atLength();
              continue;
            }
            R.set(a, s.charCodeAt(i));
            pc += 1;
            continue;
          }
          case Op.Push: {
            const o = R.get(ops[pc + 3]);
            if (!isSameWord(R.get(ops[pc + 2]), sewn(objects, ops[pc + 6])) || !(o instanceof JSArray) || o.sparse || !E.haveNothingAbove() || o.elems.length >= 0x1000000) {
              atLength();
              continue;
            }
            R.set(a, o.elems.push(R.get(ops[pc + 4])));
            pc += 1;
            continue;
          }
          case Op.GetByte: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Uint8Elements) || !heldAsInt32(k) || !isInside(k, o.quick)) {
              atLength();
              continue;
            }
            R.set(a, o.at(k));
            pc += 1;
            continue;
          }
          case Op.SetByte: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            if (!(o instanceof E.Uint8Elements) || !heldAsInt32(k) || !isInside(k, o.quick)) {
              atLength();
              continue;
            }
            o.put(k, R.get(ops[pc + 3]), ops[pc + 4] !== 0);
            pc += 1;
            continue;
          }
          case Op.GetInt8: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Int8Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0);
            if (at + 1 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, (bytes[at] << 24) >> 24);
            pc += 1;
            continue;
          }
          case Op.GetUint8: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Uint8Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0);
            if (at + 1 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, bytes[at]);
            pc += 1;
            continue;
          }
          case Op.GetClamped: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.ClampedElements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0);
            if (at + 1 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, bytes[at]);
            pc += 1;
            continue;
          }
          case Op.GetInt16: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Int16Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 2;
            if (at + 2 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, (load16(bytes, at) << 16) >> 16);
            pc += 1;
            continue;
          }
          case Op.GetUint16: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Uint16Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 2;
            if (at + 2 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, load16(bytes, at));
            pc += 1;
            continue;
          }
          case Op.GetInt32: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Int32Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 4;
            if (at + 4 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, load32(bytes, at) | 0);
            pc += 1;
            continue;
          }
          case Op.GetUint32: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Uint32Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 4;
            if (at + 4 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, load32(bytes, at));
            pc += 1;
            continue;
          }
          case Op.GetFloat32: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Float32Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 4;
            if (at + 4 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, numberOf(+rawOf32(load32(bytes, at))));
            pc += 1;
            continue;
          }
          case Op.GetFloat64: {
            const o = R.get(ops[pc + 2]);
            const k = R.get(ops[pc + 3]);
            if (!(o instanceof E.Float64Elements) || !heldAsInt32(k)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 8;
            if (at + 8 > bytes.length) {
              atLength();
              continue;
            }
            R.set(a, numberOf(rawOf(load64(bytes, at))));
            pc += 1;
            continue;
          }
          case Op.SetInt8: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Int8Elements) || !heldAsInt32(k) || !heldAsInt32(v)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0);
            if (at + 1 > bytes.length) {
              atLength();
              continue;
            }
            bytes[at] = v & 255;
            pc += 1;
            continue;
          }
          case Op.SetUint8: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Uint8Elements) || !heldAsInt32(k) || !heldAsInt32(v)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0);
            if (at + 1 > bytes.length) {
              atLength();
              continue;
            }
            bytes[at] = v & 255;
            pc += 1;
            continue;
          }
          case Op.SetClamped: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.ClampedElements) || !heldAsInt32(k) || !heldAsInt32(v)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0);
            if (at + 1 > bytes.length) {
              atLength();
              continue;
            }
            bytes[at] = Math.min(Math.max(v, 0), 255);
            pc += 1;
            continue;
          }
          case Op.SetInt16: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Int16Elements) || !heldAsInt32(k) || !heldAsInt32(v)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 2;
            if (at + 2 > bytes.length) {
              atLength();
              continue;
            }
            store16(bytes, at, v & 0xffff);
            pc += 1;
            continue;
          }
          case Op.SetUint16: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Uint16Elements) || !heldAsInt32(k) || !heldAsInt32(v)) {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 2;
            if (at + 2 > bytes.length) {
              atLength();
              continue;
            }
            store16(bytes, at, v & 0xffff);
            pc += 1;
            continue;
          }
          case Op.SetInt32: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Int32Elements) || !heldAsInt32(k) || typeof v !== "number") {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 4;
            if (at + 4 > bytes.length) {
              atLength();
              continue;
            }
            store32(bytes, at, v >>> 0);
            pc += 1;
            continue;
          }
          case Op.SetUint32: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Uint32Elements) || !heldAsInt32(k) || typeof v !== "number") {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 4;
            if (at + 4 > bytes.length) {
              atLength();
              continue;
            }
            store32(bytes, at, v >>> 0);
            pc += 1;
            continue;
          }
          case Op.SetFloat32: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Float32Elements) || !heldAsInt32(k) || typeof v !== "number") {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 4;
            if (at + 4 > bytes.length) {
              atLength();
              continue;
            }
            store32(bytes, at, bitsOf32(Math.fround(v)));
            pc += 1;
            continue;
          }
          case Op.SetFloat64: {
            const o = R.get(a);
            const k = R.get(ops[pc + 2]);
            const v = R.get(ops[pc + 3]);
            if (!(o instanceof E.Float64Elements) || !heldAsInt32(k) || typeof v !== "number") {
              atLength();
              continue;
            }
            const bytes = o.whole.bytes;
            const at = (k >>> 0) * 8;
            if (at + 8 > bytes.length) {
              atLength();
              continue;
            }
            store64(bytes, at, rawBitsOf(v));
            pc += 1;
            continue;
          }
          default:
            pc += 1;
            continue;
        }
      }
    } catch (e) {
      const handler = E.handlerFor(code, isSpecialized() || code.extent === 0 ? pc : E.outermost(code, pc));
      const thrown = E.caughtAt(e, fn, depth, isSpecialized() ? E.IN_COPY : pc, handler >= 0 && code.handlers[handler + 3] >= E.IGNORED);
      if (!isSpecialized()) nativesCalled[depth] = 0;
      if (handler < 0 || (!isSpecialized() && E.ending.isOn)) throw thrown;
      E.flight.hasLanded = true;
      setTop(isSpecialized() ? top : (base + Math.max(code.registers, code.extent)) >>> 0);
      R.set(code.handlers[handler + 3] & 0xffff, thrown);
      pc = code.handlers[handler + 2];
    }
  }
  if (isGiven() || isWrapper()) return result;
  if (!isSpecialized()) setTop(callerTop);
  // What is left could come to lie in a register that is hardly ever written, and stay alive.
  if (!isSpecialized() && base < stackSeen() && result !== E.HANDED_OVER) stackClear(stack, base, base + code.parameters, callerTop);
  vm.depth = (depth - 1) & 0xffff;
  return result;
}

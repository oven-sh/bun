"use dough";
import { bitsOf, bitsOf32, brief, floatOf, floatOf32, int, isAimedAt, isInt32, isSpecialized, u64, windowOf } from "dough";
import * as E from "../index.ts";
import { Args, JSObject, P, realm, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { entered, interpret, Body, definitionOf, DefType, ExceptionObject, Func, GcObject, H, heapOf, Instance, isNullable, isRef, machine, slotsOf, T, viaRegisters } from "./index.ts";
import { Foreigner, foreignWords, Passed } from "../plait/natives.ts";
import { aim, begin, canSuspend, DEPTH, funcType, letSuspend, Machine, Opaque, outward, ref, SuspendingFunc, tooDeep, topOf } from "./index.ts";
import type { ValType } from "./index.ts";

export function isI31(v: JS): boolean {
  "use inline";
  return isInt32(v) && (v + 0x40000000) >>> 0 < 0x80000000;
}

/** Whether a reference of the same hierarchy is of that type. */
export function fits(v: JS, type: ValType): boolean {
  "use noinline";
  if (v === null) return isNullable(type);
  const heap = heapOf(type);
  if (heap >= H.Defined) return (v instanceof GcObject || v instanceof Func) && v.type.isSubtypeOf(definitionOf(heap));
  if (heap === H.Struct || heap === H.Array) return v instanceof GcObject && v.type.kind === heap;
  if (heap === H.I31 || heap === H.Eq) return isI31(v) || (heap === H.Eq && v instanceof GcObject);
  return heap === topOf(heap);
}

export function wordToJS(type: ValType, bits: u64): JS {
  "use noinline";
  if (type === T.I32) return int(bits & 0xffffffffn) | 0;
  if (type === T.F64) return floatOf(bits);
  return type === T.I64 ? E.bigFromI64(bits) : floatOf32(int(bits & 0xffffffffn));
}

function wrapped(v: Func | GcObject): JS {
  "use noinline";
  return v instanceof Func ? (v.wrapper ??= new ExportedFunction(v)) : v.wrapper();
}

export function refToJS(v: JS): JS {
  "use inline";
  return v instanceof Func || v instanceof GcObject ? wrapped(v) : v;
}

export function wordFromJS(type: ValType, v: JS): u64 {
  "use noinline";
  if (type === T.I32) return u64(E.toInt32(v) >>> 0);
  if (type === T.F64) return bitsOf(E.toNumber(v));
  return type === T.I64 ? E.toBigInt(v).low64() : u64(bitsOf32(Math.fround(E.toNumber(v))));
}

export function unwrapped(v: JS): JS {
  return v instanceof Opaque ? v.inner : v;
}

export function refFromJS(type: ValType, v: JS): JS {
  const isFunc = topOf(heapOf(type)) === H.Func;
  if (isFunc && v !== null && !(v instanceof ExportedFunction)) throwType("Argument value did not match the reference type");
  const inner = isFunc && v instanceof ExportedFunction ? v.func : unwrapped(v);
  if (v === null && type === ref(H.Extern, false)) throwType("Non-null Externref cannot be null");
  if (!fits(inner, type)) throwType("Argument value did not match the reference type");
  return inner;
}

export function registerToJS(type: ValType, at: u32): JS {
  return isRef(type) ? refToJS(machine().refs[at]) : wordToJS(type, machine().words[at]);
}

/** Converting can run any code, so `top` has to be above. */
export function registerFromJS(type: ValType, at: u32, v: JS): void {
  if (isRef(type)) machine().refs[at] = refFromJS(type, v);
  else machine().words[at] = wordFromJS(type, v);
}

export class WasmFunc extends Func {
  constructor(
    instance: Instance,
    readonly body: Body,
  ) {
    super(body.type, instance, body.index);
  }

  invoke(at: u32): void {
    const m = machine();
    if (this.call === viaRegisters || canSuspend) interpret(m, this, at, false);
    else entered(this.instance!, at, this.body.index);
  }
}

const HIDDEN = "an exported wasm function cannot contain an invalid parameter or return value";

export class HostFunc extends Func {
  constructor(
    type: DefType,
    readonly callee: JSObject,
    index: u32,
  ) {
    super(type, null, index);
  }

  invoke(at: u32): void {
    this.accept(this.callWith(at), at);
  }

  callBriefly(a: u64, b: u64, c: u64, d: u64): u64 {
    const { params, results } = this.type, count = params.length;
    const result = callWithFew(this.callee, count, count > 0 ? wordToJS(params[0], a) : 0, count > 1 ? wordToJS(params[1], b) : 0, count > 2 ? wordToJS(params[2], c) : 0, count > 3 ? wordToJS(params[3], d) : 0);
    return results.length === 0 ? 0n : wordFromJS(results[0], result);
  }

  callWith(at: u32): JS {
    const params = this.type.params, count = params.length;
    if (this.type.isHidden) throwType(HIDDEN);
    const given = (i: u32): JS => (i < count ? registerToJS(params[i], at + i) : 0);
    if (count <= 4) return callWithFew(this.callee, count, given(0), given(1), given(2), given(3));
    const first = reserve(count);
    for (let i = 0; i < count; i++) E.stack[first + i] = given(i);
    return E.callReserved(this.callee, first, count);
  }

  accept(result: JS, at: u32): void {
    const type = this.type;
    if (type.results.length === 1 && isRef(type.results[0])) return void (machine().refs[at] = returnedBy(this, result));
    if (type.results.length === 1) return registerFromJS(type.results[0], at, result);
    if (type.results.length === 0) return;
    const all = E.iterableToList(result);
    if (all.length !== type.results.length) throwType("Incorrect number of values returned to Wasm from JS");
    for (let i = 0; i < all.length; i++) registerFromJS(type.results[i], at + i, all[i]);
  }
}

/** Of a type that `isPlain` */
export function toHostPlainly(f: Func, a: u64, b: u64, c: u64, d: u64): u64 {
  return plainlyInPlace(f, a, b, c, d);
}

export function plainlyInPlace(f: Func, a: u64, b: u64, c: u64, d: u64): u64 {
  "use inline";
  const callee = f.plain, type = f.type, count = type.params.length;
  const given = (i: int, x: u64): JS => (i < count ? int(x & 0xffffffffn) | 0 : undefined);
  const [w, x, y, z] = [given(0, a), given(1, b), given(2, c), given(3, d)];
  const result = !(callee instanceof E.Closure && callee.code.isPlain) ? callWithFew(callee, count, w, x, y, z)
    : !isSpecialized() && E.isOpen(callee) ? E.straightIn(callee, undefined, count, w, x, y, z) : laidOut(callee, count, w, x, y, z);
  return type.results.length === 0 ? 0n : u64((isInt32(result) ? result : E.toInt32(result)) >>> 0);
}

function laidOut(f: E.Closure, count: u32, a: JS, b: JS, c: JS, d: JS): JS {
  "use inline";
  const base = E.reserve(4);
  E.stack[base] = a;
  E.stack[base + 1] = b;
  E.stack[base + 2] = c;
  E.stack[base + 3] = d;
  return runLaidOut(f, base, count);
}

/** Its code `isPlain`. */
export function runLaidOut(f: E.Closure, base: u32, count: u32): JS {
  "use noinline";
  E.setTop(base + count);
  const result = E.run(f, undefined, new E.Args(base, count), undefined, null);
  E.setTop(base);
  return result;
}

function callWithFew(f: JS, count: int, a: JS, b: JS, c: JS, d: JS): JS {
  "use noinline";
  if (count < 2) return count === 0 ? E.call0(f, undefined) : E.call1(f, undefined, a);
  return count === 2 ? E.call2(f, undefined, a, b) : count === 3 ? E.call3(f, undefined, a, b, c) : E.call4(f, undefined, a, b, c, d);
}

export function reserve(count: u32): u32 {
  "use noinline";
  return E.reserve(count);
}

/** It returns one reference. */
export function returnedBy(f: Func, result: JS): JS {
  "use noinline";
  const type = f.type.results[0];
  if (result === null && !isNullable(type)) throwType("Host function incorrectly returned null for a nonnullable reference type");
  return refFromJS(type, result);
}

function toHost(f: Func, a: u64, b: u64, c: u64, d: u64): u64 {
  return (f as HostFunc).callBriefly(a, b, c, d);
}

export function hostFunc(type: DefType, callee: JSObject, index: u32): HostFunc {
  const f = new HostFunc(type, callee, index);
  if (type.isBrief) f.call = type.isPlain ? toHostPlainly : toHost;
  f.plain = callee;
  f.isPlainHost = type.isPlain;
  return f;
}

export function resultsToJS(type: DefType, at: u32): JS {
  if (type.results.length === 1) return registerToJS(type.results[0], at);
  return type.results.length === 0 ? undefined : E.newArray(type.results.map((t, i) => registerToJS(t, at + i)));
}

export const NO_FUNC: Func = new HostFunc(funcType([], []), realm.lexicals, 0);

function kindsOf(type: DefType): u8 {
  const { params, results } = type, result = results.at(0), areIntegers = params.every(t => t === T.I32);
  if (type.isHidden || results.length > 1 || params.length > (areIntegers ? 8 : 4)) return 0;
  return (E.BRIEF + params.length + (areIntegers ? 0 : 8) + (result === undefined ? 0 : result === T.I32 ? 13 : result === T.F64 ? 26 : 39)) & 255;
}

let crossings: u32 = 0;
let crossedAt: number = -Infinity;

/** Copies of JavaScript have a shorter way in. They are asked for if this one takes much of the time. */
function timeCrossings(): void {
  "use cold";
  const now = performance.now();
  if (now - crossedAt < 25) E.stopPuttingOff();
  crossedAt = now;
}

const passing = (t: ValType): Passed => (t === T.I32 ? Passed.Int : t === T.I64 ? Passed.Otherwise : Passed.Real);

/** It only has to do with a few numbers. */
class InPlaits extends Foreigner {
  private readonly machine = machine();
  /** A bit for each argument */
  private readonly integers: u8;
  private readonly singles: u8;
  /** A copy takes the words as they are. */
  private readonly isEasy: boolean;

  constructor(private readonly of: ExportedFunction) {
    const { params, results } = of.func.type;
    super(params.map<u8>((_, i) => i & 7), params.map<Passed>(passing), results.length === 0 ? Passed.Nothing : passing(results[0]));
    const those = (type: ValType): u8 => params.reduce<int>((all, t, i) => all | (t === type ? 1 << i : 0), 0) & 255;
    [this.integers, this.singles] = [those(T.I32), those(T.F32)];
    this.isEasy = params.length <= 4 && this.singles === 0 && results.at(0) !== T.F32;
  }

  put(i: u16, v: JS): boolean {
    if (v instanceof E.JSBigInt) foreignWords[i] = v.low64();
    return v instanceof E.JSBigInt;
  }

  private word(i: int): u64 {
    const it = foreignWords[i & 7];
    return ((this.integers >> i) & 1) !== 0 ? it & 0xffffffffn : ((this.singles >> i) & 1) !== 0 ? u64(bitsOf32(Math.fround(floatOf(it)))) : it;
  }

  enter(): void {
    countCrossing();
    return this.isEasy && this.of.func.call !== viaRegisters ? this.enterCopy() : this.enterOtherwise();
  }

  private enterCopy(): void {
    "use noinline";
    foreignWords[0] = this.of.callBriefly(foreignWords[0], foreignWords[1], foreignWords[2], foreignWords[3]);
  }

  private enterOtherwise(): void {
    "use noinline";
    const of = this.of, f = of.func, m = this.machine, type = f.type;
    if (f.call !== viaRegisters || canSuspend) {
      if (type.params.length > 4) of.putAside(this.word(4), this.word(5), this.word(6), this.word(7));
      foreignWords[0] = of.callBriefly(this.word(0), this.word(1), this.word(2), this.word(3));
    } else {
      if (m.top > DEPTH) tooDeep();
      const R = windowOf(m.words, m.top);
      for (let i = type.params.length - 1; i >= 0; i--) R.set(i & 7, this.word(i));
      runAtTop(m, f);
      foreignWords[0] = R.get(0);
    }
    if (this.gives === Passed.Real && type.results[0] === T.F32) foreignWords[0] = bitsOf(floatOf32(int(foreignWords[0] & 0xffffffffn)));
  }

  result(): JS {
    return E.bigFromI64(foreignWords[0]);
  }
}

function countCrossing(): void {
  "use inline";
  crossings = (crossings + 1) & 0x1ffff;
  if (crossings === 0) timeCrossings();
}

/** There are its arguments. */
function runAtTop(m: Machine, f: Func): void {
  "use inline";
  const at = m.top;
  m.waysOut = (m.waysOut + 1) >>> 0;
  m.leave(at + f.type.link + 1);
  try {
    begin(m, f, at);
  } catch (e) {
    m.leave(at);
    throw outward(e);
  }
  m.leave(at);
}

export class ExportedFunction extends E.Brief {
  private readonly machine = machine();
  /** It only has to do with `i32`. */
  private readonly isPlain: boolean;
  private inPlaits: InPlaits | null = null;

  constructor(readonly func: Func) {
    super(realm.functionShape, realm);
    if (func.instance !== null) this.kinds = kindsOf(func.type);
    const { params, results } = func.type;
    this.isPlain = func instanceof WasmFunc && results.length < 2 && [...params, ...results].every(t => t === T.I32);
    this.machine.hasRefs ||= func.type.hasRefs;
    func.type.params.slice(0, 4).forEach((t, i) => void (this.takes |= (t === T.I32 ? 0 : t === T.F64 ? 1 : 2) << (4 * i)));
  }

  addOwnProperties(): void {
    this.append("length", this.func.type.params.length, P.Configurable);
    this.append("name", String(this.func.index), P.Configurable);
  }

  frame(): E.Closure | null {
    return this.func instanceof HostFunc ? null : E.nativeFrame(brief(() => ".wasm-function[" + this.func.index + "]"), E.WASM);
  }

  call(self: JS, args: Args): JS {
    const f = this.func;
    countCrossing();
    if (this.kinds !== 0 && f.call !== viaRegisters) return this.enterCopy(args);
    if (this.isPlain && f.call === viaRegisters && this.realm === realm) return this.enterPlainly(args);
    return f instanceof HostFunc && !(f instanceof SuspendingFunc) && !f.type.isHidden ? E.callWithCopy(f.callee, undefined, args) : this.enter(args, false);
  }

  forPlaits(): Foreigner | null {
    return this.kinds === 0 || this.func.type.hasRefs ? null : (this.inPlaits ??= new InPlaits(this));
  }

  private enterPlainly(args: Args): JS {
    const f = this.func, m = this.machine, at = m.top, type = f.type, count = type.params.length;
    if (at > DEPTH || canSuspend || args.length < count) return this.enter(args, false);
    const R = windowOf(m.words, at);
    for (let i = 0; i < count; i++) {
      const v = args.at(i);
      if (!isInt32(v)) return this.enter(args, false);
      R.set(i & 0xffff, u64(v >>> 0));
    }
    runAtTop(m, f);
    return type.results.length === 0 ? undefined : int(R.get(0) & 0xffffffffn) | 0;
  }

  private enterCopy(args: Args): JS {
    const kinds = this.kinds - E.BRIEF, given = kinds % 13;
    if (given > 4 || this.realm !== realm) return this.enterCopyWithCare(args);
    const whole = (i: u32): u64 => (i < given ? u64(E.toInt32(args.at(i)) >>> 0) : u64(0));
    const a = whole(0), b = whole(1), c = whole(2), d = whole(3), word = this.callBriefly(a, b, c, d);
    return kinds < 13 ? undefined : kinds < 26 ? int(word & 0xffffffffn) | 0 : this.resultOf(word);
  }

  private enterCopyWithCare(args: Args): JS {
    "use noinline";
    const count = this.func.type.params.length, word = (i: u32): u64 => (i < count ? this.wordFor(i, args.at(i)) : u64(0));
    const a = word(0), b = word(1), c = word(2), d = word(3);
    if (count > 4) this.putAside(word(4), word(5), word(6), word(7));
    const before = realm;
    E.setRealm(this.realm);
    const result = this.callBriefly(a, b, c, d);
    E.setRealm(before);
    return this.resultOf(result);
  }

  /** A reference goes to its register at once. */
  wordFor(i: u32, v: JS): u64 {
    const type = this.func.type, t = type.params[i];
    if (!type.hasRefs) return wordFromJS(t, v);
    const m = machine(), at = m.enter(type);
    try {
      registerFromJS(t, at + i, v);
      return m.words[at + i];
    } finally {
      m.leave(at);
    }
  }

  putAside(a: u64, b: u64, c: u64, d: u64): void {
    "use open";
    const m = this.machine;
    if (m.top > DEPTH) tooDeep();
    const R = windowOf(m.words, m.top);
    R.set(4, a);
    R.set(5, b);
    R.set(6, c);
    R.set(7, d);
  }

  resultOf(word: u64): JS {
    const result = this.func.type.results.at(0);
    return result === undefined ? undefined : isRef(result) ? registerToJS(result, machine().top) : wordToJS(result, word);
  }

  callBriefly(a: u64, b: u64, c: u64, d: u64): u64 {
    "use open";
    return isAimedAt(this.func.instance!.view, false) && !canSuspend ? this.callCopy(a, b, c, d) : this.callWithCare(a, b, c, d);
  }

  private callCopy(a: u64, b: u64, c: u64, d: u64): u64 {
    "use open";
    "use inline";
    const f = this.func;
    try {
      return f.call(f, a, b, c, d);
    } catch (e) {
      throw outward(e);
    }
  }

  private callWithCare(a: u64, b: u64, c: u64, d: u64): u64 {
    "use cold";
    const could = canSuspend;
    try {
      letSuspend(false);
      aim(this.func.instance!);
      return this.callCopy(a, b, c, d);
    } finally {
      letSuspend(could);
    }
  }

  enter(args: Args, maySuspend: boolean): JS {
    const type = this.func.type;
    if (type.isHidden) throwType(HIDDEN);
    const before = realm;
    const m = machine();
    const at = m.enter(type);
    const could = canSuspend;
    try {
      for (let i = 0; i < type.params.length; i++) registerFromJS(type.params[i], at + i, args.at(i));
      E.setRealm(this.realm);
      letSuspend(maySuspend);
      this.func.invoke(at);
      E.setRealm(before);
      return resultsToJS(type, at);
    } catch (e) {
      throw outward(e);
    } finally {
      letSuspend(could);
      m.leave(at);
    }
  }
}

/** From the registers at `at`. */
export function fillException(e: ExceptionObject, types: ValType[], at: u32): void {
  let i = 0;
  for (const t of types) {
    if (isRef(t)) e.refs[i] = machine().refs[at + i];
    else for (let k = 0; k < slotsOf(t); k++) e.words[i + k] = machine().words[at + i + k];
    i += slotsOf(t);
  }
}

export function spillException(e: ExceptionObject, types: ValType[], at: u32): void {
  "use noinline";
  let i = 0;
  for (const t of types) {
    if (isRef(t)) machine().refs[at + i] = e.refs[i];
    else for (let k = 0; k < slotsOf(t); k++) machine().words[at + i + k] = e.words[i + k];
    i += slotsOf(t);
  }
}

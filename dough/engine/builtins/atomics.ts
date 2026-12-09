"use dough";
import { isCrowded, atomicAdd, atomicExchange, atomicLoad, compareExchange, int, isInside, isInt32, notify, u64, waitFor, Waiting, weak, wrapU64 } from "dough";
import * as E from "../index.ts";
import { Args, bitsOfElem, Block, Elem, JSObject, JSPromise, method, P, throwRange, throwType, TypedArray } from "../index.ts";
import type { JS } from "../index.ts";
import { NOT_TYPED, validOr, writable } from "./typed-array.ts";

function integers(a: TypedArray): TypedArray {
  if (a.kind === Elem.Clamped || (a.kind >= Elem.F16 && a.kind <= Elem.F64)) throwType("Typed array argument must be an Int8Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, BigInt64Array, or BigUint64Array.");
  return a;
}

function waitable(v: JS): TypedArray {
  const a = validOr(NOT_TYPED, v);
  if (a.kind !== Elem.I32 && a.kind !== Elem.I64) throwType("Typed array argument must be an Int32Array or BigInt64Array.");
  return a;
}

/** `ValidateAtomicAccess` */
function indexIn(a: TypedArray, v: JS): u32 {
  const n = a.length;
  const i = E.toIndex(v, "accessIndex");
  if (i >= n) throwRange("Access index out of bounds for atomic access.");
  return i;
}

/** `RevalidateAtomicAccess` */
function stillHas(a: TypedArray, i: u32): void {
  if (i >= a.validLength()) throwRange("Access index out of bounds for atomic access.");
}

function operand(a: TypedArray, v: JS): JS {
  return a.holdsBigInts ? E.toBigInt(v) : isInt32(v) ? v : E.toInteger(v);
}

function log2Of(a: TypedArray): Int<0, 3> {
  return a.size === 1 ? 0 : a.size === 2 ? 1 : a.size === 4 ? 2 : 3;
}

function elemOfBits(kind: Elem, bits: u64): JS {
  if (kind >= Elem.I64) return kind === Elem.I64 ? E.bigFromI64(bits) : E.bigFromU64(bits);
  const low = int(bits & 0xffffffffn);
  return kind === Elem.I8 ? (low << 24) >> 24 : kind === Elem.I16 ? (low << 16) >> 16 : kind === Elem.I32 ? low | 0 : low;
}

type Change = (bytes: Uint8Array, at: int, log2: Int<0, 3>, x: u64) => u64;

/** The first argument is an `Int32Array`, the second the place of an element, and `x` an integer. */
function plainly(args: Args, x: JS, use: (bytes: Uint8Array, at: int, x: i32) => JS, otherwise: (args: Args) => JS): JS {
  "use inline";
  const a = args.at(0), i = args.at(1);
  if (a instanceof TypedArray && a.kind === Elem.I32 && isInt32(i) && isInt32(x) && isInside(i, a.quick) && a.quickEnd <= a.block.bytes.length) {
    return use(a.block.bytes, a.offset + i * 4, x);
  }
  E.noteUnusual();
  return otherwise(args);
}

export function signed(bits: u64): i32 {
  "use inline";
  return int(bits & 0xffffffffn) | 0;
}

function modify(args: Args, change: Change): JS {
  const a = integers(writable(validOr(NOT_TYPED, args.at(0))));
  const i = indexIn(a, args.at(1));
  const x = operand(a, args.at(2));
  stillHas(a, i);
  return elemOfBits(a.kind, change(a.block.bytes, a.offset + i * a.size, log2Of(a), bitsOfElem(a.kind, x)));
}

function add(args: Args): JS {
  "use noinline";
  return modify(args, atomicAdd);
}

function subtract(args: Args): JS {
  "use noinline";
  return modify(args, (bytes, at, log2, x) => atomicAdd(bytes, at, log2, wrapU64(0n - x)));
}

function exchange(args: Args): JS {
  "use noinline";
  return modify(args, atomicExchange);
}

function load(args: Args): JS {
  "use noinline";
  const a = integers(validOr(NOT_TYPED, args.at(0)));
  const i = indexIn(a, args.at(1));
  stillHas(a, i);
  return elemOfBits(a.kind, atomicLoad(a.block.bytes, a.offset + i * a.size, log2Of(a)));
}

function store(args: Args): JS {
  "use noinline";
  const a = integers(writable(validOr(NOT_TYPED, args.at(0))));
  const i = indexIn(a, args.at(1));
  const x = operand(a, args.at(2));
  stillHas(a, i);
  atomicExchange(a.block.bytes, a.offset + i * a.size, log2Of(a), bitsOfElem(a.kind, x));
  return x;
}

function stored(bytes: Uint8Array, at: int, x: i32): i32 {
  "use inline";
  atomicExchange(bytes, at, 2, u64(x >>> 0));
  return x;
}

const enum Bitwise {
  And,
  Or,
  Xor,
}

function combine(how: Bitwise, bytes: Uint8Array, at: int, log2: Int<0, 3>, x: u64): u64 {
  "use inline";
  for (;;) {
    const old = atomicLoad(bytes, at, log2);
    if (compareExchange(bytes, at, log2, old, how === Bitwise.And ? old & x : how === Bitwise.Or ? old | x : old ^ x) === old) return old;
  }
}

function combineAny(how: Bitwise, args: Args): JS {
  "use noinline";
  return modify(args, (bytes, at, log2, x) => combine(how, bytes, at, log2, x));
}

function combined(how: Bitwise, args: Args): JS {
  return plainly(args, args.at(2), (bytes, at, x) => signed(combine(how, bytes, at, 2, u64(x >>> 0))), args => combineAny(how, args));
}

function swapAny(args: Args): JS {
  "use noinline";
  const a = integers(writable(validOr(NOT_TYPED, args.at(0))));
  const i = indexIn(a, args.at(1));
  const expected = operand(a, args.at(2));
  const replacement = operand(a, args.at(3));
  stillHas(a, i);
  const at = a.offset + i * a.size;
  return elemOfBits(a.kind, compareExchange(a.block.bytes, at, log2Of(a), bitsOfElem(a.kind, expected), bitsOfElem(a.kind, replacement)));
}

function swap(args: Args): JS {
  const replacement = args.at(3);
  if (!isInt32(replacement)) return swapAny(args);
  return plainly(args, args.at(2), (bytes, at, x) => signed(compareExchange(bytes, at, 2, u64(x >>> 0), u64(replacement >>> 0))), swapAny);
}

class Waiter {
  /** The realm keeps the promise. If both are gone, nobody waits any more. */
  private readonly promise: Weak<JSPromise> = weak<JSPromise>(1);
  private readonly realm: Weak<E.Realm> = weak<E.Realm>(1);
  readonly context: JS = E.asyncContext.current;

  constructor(
    public place: Waiting | null,
    /** Its address must not go to another. */
    readonly block: Block,
    readonly due: number,
    promise: JSPromise,
  ) {
    this.promise[0] = promise;
    this.realm[0] = E.realm;
    E.realm.awaited.add(promise);
  }

  giveUp(): void {
    const promise = this.promise[0];
    if (promise != null) this.realm[0]?.awaited.delete(promise);
    this.promise[0] = null;
  }

  /** The promise is for whoever asks to resolve. */
  isSettled(now: number, into: Outcome[]): boolean {
    const promise = this.promise[0];
    if (promise != null && now < this.due && !this.place!.isWoken) return false;
    const place = this.place;
    this.place = null;
    const result = place?.end() === true ? "ok" : "timed-out";
    if (promise == null) return true;
    this.realm[0]?.awaited.delete(promise);
    into.push(new Outcome(promise, result));
    return true;
  }
}

class Outcome {
  constructor(
    private readonly promise: JSPromise,
    private readonly result: string,
  ) {}

  tell(): void {
    this.promise.fulfill(this.result);
  }
}

const waiters: Waiter[] = [];

export function hasWaiters(): boolean {
  return waiters.length > 0;
}

function takeSettled(): Outcome[] {
  const now = performance.now(), outcomes: Outcome[] = [];
  for (const w of waiters.splice(0)) if (!w.isSettled(now, outcomes)) waiters.push(w);
  return outcomes;
}

/** Whether there were any. */
export function settleWaiters(): boolean {
  const hadSome = waiters.length > 0;
  for (const outcome of takeSettled()) outcome.tell();
  return hadSome;
}

function settleInATask(): void {
  for (const outcome of takeSettled()) E.host.inATask(() => outcome.tell());
}

export function forgetWaiters(isOver: (context: JS) => boolean): void {
  for (const w of waiters) if (isOver(w.context)) w.giveUp();
}

function outcome(isAsync: boolean, value: JS): JSObject {
  const o = E.objectWith("async", isAsync);
  o.append("value", value, P.All);
  return o;
}

/** `DoWait` */
function wait(args: Args, isAsync: boolean): JS {
  const a = waitable(args.at(0));
  if (!a.block.isShared) throwType("Typed array for wait/waitAsync/notify must wrap a SharedArrayBuffer.");
  const i = indexIn(a, args.at(1));
  const expected = a.convert(args.at(2));
  const given = E.toNumber(args.at(3));
  const timeout = given !== given ? Infinity : Math.max(given, 0);
  const bytes = a.block.share();
  const at = a.offset + i * a.size;
  const log2 = a.size === 4 ? 2 : 3;
  const bits = bitsOfElem(a.kind, expected);
  if (!isAsync) return waitFor(bytes, at, log2, bits, timeout);
  if (timeout === 0) return outcome(false, waitFor(bytes, at, log2, bits, 0));
  if (isCrowded()) E.throwRange("Out of memory");
  E.host.awaitsNotice(timeout);
  const place = Waiting.begin(bytes, at, log2, bits);
  if (place === null) return outcome(false, "not-equal");
  const promise = E.newPromise();
  waiters.push(new Waiter(place, a.block, performance.now() + timeout, promise));
  return outcome(true, promise);
}

export function installAtomics(): void {
  const atomics = E.namespace("Atomics");
  method(atomics, "add", 3, (self, args) => plainly(args, args.at(2), (bytes, at, x) => signed(atomicAdd(bytes, at, 2, u64(x >>> 0))), add));
  method(atomics, "and", 3, (self, args) => combined(Bitwise.And, args));
  method(atomics, "compareExchange", 4, (self, args) => swap(args));
  method(atomics, "exchange", 3, (self, args) => plainly(args, args.at(2), (bytes, at, x) => signed(atomicExchange(bytes, at, 2, u64(x >>> 0))), exchange));
  method(atomics, "isLockFree", 1, (self, args) => {
    const n = E.toInteger(args.at(0));
    return n === 1 || n === 2 || n === 4 || n === 8;
  });
  method(atomics, "load", 2, (self, args) => plainly(args, 0, (bytes, at) => signed(atomicLoad(bytes, at, 2)), load));
  method(atomics, "notify", 3, (self, args) => {
    const a = waitable(args.at(0));
    const at = a.offset + indexIn(a, args.at(1)) * a.size;
    const most = args.at(2) === undefined ? Infinity : E.toInteger(args.at(2));
    if (waiters.length > 0) settleWaiters();
    const woken = notify(a.block.bytes, at, most);
    if (woken > 0) settleInATask();
    return woken;
  });
  method(atomics, "or", 3, (self, args) => combined(Bitwise.Or, args));
  method(atomics, "store", 3, (self, args) => plainly(args, args.at(2), stored, store));
  method(atomics, "sub", 3, (self, args) => plainly(args, args.at(2), (bytes, at, x) => signed(atomicAdd(bytes, at, 2, u64(-x >>> 0))), subtract));
  method(atomics, "wait", 4, (self, args) => wait(args, false));
  method(atomics, "xor", 3, (self, args) => combined(Bitwise.Xor, args));
  method(atomics, "pause", 0, (self, args) => {
    const n = args.at(0);
    if (n !== undefined && !(typeof n === "number" && Number.isInteger(n))) throwType("Atomics.pause argument needs to be either undefined or integer number");
    return undefined;
  });
  method(atomics, "waitAsync", 4, (self, args) => wait(args, true));
  E.tag(atomics, "Atomics");
}

import { ptr, toArrayBuffer } from "bun:ffi";
import { heapSize, releaseWeakRefs } from "bun:jsc";
import * as c from "dough:host";
import * as types from "node:util/types";
import { Ask, BATCH, HAS_CHANGED, HAS_FAILED, Is, IS_WATCHING, SCRATCH, SLOTS, Trait, UNUSED } from "./asks.ts";

// The side of Bun. It is trusted like the nucleus: it writes words on the stack of the host, and numbers in fields.

const { Array, ArrayBuffer, BigInt, Buffer, Error, Function, Iterator, Map, Number, Object, Promise, RangeError, ReferenceError, Set, Symbol, TypeError, WeakRef } = globalThis;
const { queueMicrotask, reportError } = globalThis;
const HEAP = (process.arch === "arm64" ? 3 : 2) * 2 ** 45, IN_HEAP = HEAP / 2 ** 32, INT = 0xfffe0000, DOUBLE = 0x20000;
const { apply, construct, defineProperty, getOwnPropertyDescriptor, getPrototypeOf, ownKeys, setPrototypeOf } = Reflect;
const TYPED = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array];
const kinds = new Map(TYPED.map((c, i) => [c.name, i]));
const ofTyped = (name: PropertyKey) => getOwnPropertyDescriptor(getPrototypeOf(Int8Array.prototype)!, name)!.get!;
const [nameOf, bufferOf, byteLengthOf] = [Symbol.toStringTag, "buffer", "byteLength"].map(ofTyped);
const { __lookupGetter__: getterOf, __lookupSetter__: setterOf } = Object.prototype as any;
const { latin1Slice, latin1Write, ucs2Slice, ucs2Write } = Buffer.prototype as any;

const host: any = { ...c }, cx: number = host.bun_start(respond);
export let U8: Uint8Array, U16: Uint16Array, U32: Uint32Array, I8: Int8Array, I16: Int16Array, I32: Int32Array, F64: Float64Array;

function see(): number {
  const heap = toArrayBuffer((HEAP + UNUSED) as any, 0, host.bun_seen());
  U8 = new Uint8Array(heap), U16 = new Uint16Array(heap), U32 = new Uint32Array(heap), I8 = new Int8Array(heap), I16 = new Int16Array(heap), I32 = new Int32Array(heap), F64 = new Float64Array(heap);
  return 0;
}
see();

/** In bytes, from what can be seen on. */
const cellIn = (slot: number) => U32[first + slot * 2] - UNUSED;
export const scratch = Buffer.from(toArrayBuffer(host.bun_placeOfScratch(cx), 0, SCRATCH));
const reals = new Float64Array(scratch.buffer, 0, BATCH);
/** In units of four bytes: where the stack says how much is in use, and where it begins. */
const used = (host.bun_stack(cx) - HEAP - UNUSED) / 4, first = used + 2;
const [THING, placeOfId, placeOfIs, NARROW] = layout();
export { HAS_FAILED };

// ── objects, by number ──

const numbers = new WeakMap<object, number>(), symbols = new Map<symbol, number>();
/** The first is only kept alive. */
const theirs: unknown[] = [respond], unused: number[] = [];
let room = 4096;
const ours: (object | undefined)[] = [undefined];
let left = 65536;

/** What JavaScript no longer refers to is found by letting go of it for the time of a collection. */
function sweepOurs(): void {
  const weakly = ours.map(o => o && new WeakRef(o));
  ours.fill(undefined);
  releaseWeakRefs();
  Bun.gc(true);
  let alive = 0;
  for (let id = 1; id < ours.length; id++) {
    if ((ours[id] = weakly[id]?.deref()) !== undefined) alive++;
    else if (weakly[id] !== undefined) host.bun_release(cx, id);
  }
  left = Math.max(65536, alive, heapSize() / 256);
}

function show(o: object, id: number): void {
  ours[id] = o;
  if (--left <= 0) sweepOurs();
}

function sweep(): void {
  host.bun_collect(cx);
  for (let id = 1; id < theirs.length; id++) {
    const v = theirs[id];
    if (v === undefined || !host.bun_isForgotten(cx, id)) continue;
    if (typeof v === "symbol") symbols.delete(v);
    else numbers.delete(v as object);
    if (typeof v === "function") host.bun_note(id, undefined);
    theirs[id] = undefined;
    unused.push(id);
  }
  if (unused.length * 2 < room) room *= 2;
}

function enlist(v: object | symbol): number {
  if (unused.length === 0 && theirs.length >= room) sweep();
  const id = unused.pop() ?? theirs.length;
  theirs[id] = v;
  if (typeof v === "symbol") symbols.set(v, id);
  else numbers.set(v, id);
  if (typeof v === "function") host.bun_note(id, v);
  return id;
}

export class Same {
  constructor(o: object) {
    return o;
  }
}

/** What stands for an instance knows where it is, in units of eight bytes. */
class Face extends Same {
  #at: number;
  constructor(o: object, at: number) {
    super(o);
    this.#at = at;
  }
  /** 0 unless it is of a class in that range. */
  static of(o: any, from: number, more: number): number {
    if (typeof o !== "object" || o === null || !(#at in o)) return 0;
    const at = o.#at;
    return (U16[at * 4 + 3] - from) >>> 0 <= more ? at : 0;
  }
}

class Declared {
  constructor(
    readonly proto: object,
    readonly equip: (o: object, at: number) => void,
  ) {}
}
const declared: Declared[] = [];

/** By last stage: what makes the function that leaves a mark on an object for each class that it is of, and gives it its properties. */
export const equippers: ((names: PropertyKey[], accessors: PropertyDescriptor[]) => Declared["equip"])[] = [];

function adopt(o: object, at: number, id: number): object {
  new Face(o, at);
  declared[U16[at * 4 + 3]].equip(o, at);
  show(Object.preventExtensions(o), id);
  return o;
}

// ── words ──

export function top(): number {
  return U32[used];
}

export function setTop(n: number): void {
  U32[used] = n;
}

function putCell(slot: number, at: number): void {
  I32[first + slot * 2] = (at << 3) + UNUSED;
  U32[first + slot * 2 + 1] = IN_HEAP;
}

/** Native code may call back before it has read this. */
let handed: Buffer | undefined;

function putLongText(slot: number, s: string, isWide: boolean): void {
  const before = handed;
  handed = Buffer.from(s, isWide ? "ucs2" : "latin1");
  host.bun_takeLongText(cx, slot, ptr(handed), s.length, isWide);
  handed = before;
}

function putText(slot: number, s: string): void {
  const n = s.length;
  if (n <= 24) {
    let all = 0;
    for (let i = 0; i < n; i++) all |= scratch[i] = s.charCodeAt(i);
    if (all < 256) return host.bun_takeText(cx, slot, n, false);
  }
  const isWide = Buffer.byteLength(s) !== n;
  if (n >= 2 ** 29) throw new RangeError("Out of memory");
  if (n * 2 >= SCRATCH - 8) return putLongText(slot, s, isWide);
  if (isWide) ucs2Write.call(scratch, s, 0);
  else latin1Write.call(scratch, s, 0);
  host.bun_takeText(cx, slot, n, isWide);
}

function putBigInt(slot: number, v: bigint): void {
  const fits = Number(BigInt.asUintN(64, v) === v) + 2 * Number(BigInt.asIntN(64, v) === v);
  if (fits === 0) {
    const box = Object(v);
    large.add(box);
    putObject(slot, box);
  }
  host.bun_takeBigInt(cx, slot, Number(v & 0xffffffffn), Number((v >> 32n) & 0xffffffffn), fits);
}

const pinned = new WeakSet<object>();

function putObject(slot: number, v: object): void {
  const at = Face.of(v, 0, 65535);
  if (at !== 0) return putCell(slot, at);
  const id = numbers.get(v) ?? enlist(v);
  if (id < 0) host.bun_takeOurs(cx, slot, -id);
  else host.bun_takeThing(cx, slot, id, typeof v === "function" ? Trait.Function : pinned.has(v) ? Trait.Pinned : 0);
}

/** The slot is in use. */
export function put(slot: number, v: unknown): void {
  const k = first + slot * 2;
  if (typeof v === "number") {
    if ((v | 0) === v && (v !== 0 || 1 / v > 0)) return (I32[k] = v), void (U32[k + 1] = INT);
    F64[k >>> 1] = v === v ? v : NaN;
    U32[k + 1] += DOUBLE;
  } else if (typeof v === "string") {
    putText(slot, v);
  } else if ((typeof v === "object" && v !== null) || typeof v === "function") {
    putObject(slot, v);
  } else if (typeof v === "bigint") {
    putBigInt(slot, v);
  } else if (typeof v === "symbol") {
    host.bun_takeThing(cx, slot, symbols.get(v) ?? enlist(v), Trait.Symbol);
  } else {
    U32[k] = v === undefined ? 10 : v === null ? 2 : v ? 7 : 6;
    U32[k + 1] = 0;
  }
}

const word = new Uint32Array(2), double = new Float64Array(word.buffer);

export function take(slot: number): any {
  const k = first + slot * 2, high = U32[k + 1];
  if (high === INT) return I32[k];
  if (high >= DOUBLE) return (word[0] = U32[k]), (word[1] = high - DOUBLE), double[0];
  if (high !== 0) return takeCell(slot);
  const low = U32[k];
  return low === 10 ? undefined : low === 2 ? null : low === 7;
}

function itemsOf(slot: number, count: number): any[] {
  const all = new Array(count), base = top();
  setTop(base + Math.min(count, BATCH));
  for (let i = 0; i < count; i++) {
    if (i % BATCH === 0) host.bun_giveItems(cx, slot, i, base);
    all[i] = take(base + (i % BATCH));
  }
  setTop(base);
  return all;
}

function giveAll(slot: number, count: number, item: (i: number) => unknown): void {
  const base = top();
  setTop(base + Math.min(count, BATCH));
  for (let from = 0; from < count; from += BATCH) {
    const n = Math.min(count - from, BATCH);
    for (let i = 0; i < n; i++) put(base + i, item(from + i));
    host.bun_takeItems(cx, slot, base, n);
  }
  setTop(base);
}

const keys: string[] = [];
/** By origin: what makes a faster function of the one that goes the general way. By last stage and name: accessors. */
export const quick = new Map<number, (slow: Function) => Function>(), quickFields = new Map<string, (slow: PropertyDescriptor) => PropertyDescriptor>();

/** What makes a function that has that name in its text, which is what `console.log` goes by. */
export const named = new Map<string, (via: typeof enter, id: number) => Function>();

function enter(id: number, self: unknown, newTarget: unknown, args: ArrayLike<unknown>): unknown {
  const base = top();
  if (host.bun_is_low() || base + args.length > 200000) throw new RangeError("Maximum call stack size exceeded.");
  if (borrowed.length > 0 && !isAllAsLent()) throw new TypeError("JavaScript has changed what a function has been lent");
  setTop(base + 2 + args.length);
  put(base, self), put(base + 1, newTarget);
  for (let i = 0; i < args.length; i++) put(base + 2 + i, args[i]);
  const hasThrown = host.bun_enterDoor(cx, id, base, args.length);
  if (unfinished !== null) finish();
  return leave(base, hasThrown);
}

export function leave(base: number, hasThrown: boolean): any {
  setTop(base + 1);
  const result = take(base);
  setTop(base);
  if (hasThrown) throw result;
  return result;
}

function makeFunction(slot: number, id: number): Function {
  const [name, arity, origin] = itemsOf(slot, 3), isClass = making === id;
  const slow = named.get((isClass ? "class " : "function ") + name)?.(enter, id) ?? { ""() { return enter(id, this, undefined, arguments); } }[""];
  const f = quick.get(origin)?.(slow) ?? slow;
  defineProperty(f, "length", { value: arity }), defineProperty(f, "name", { value: name });
  numbers.set(f, -id);
  show(f, id);
  return f;
}
let making = 0;

const SHORT = 1024, shortTexts: string[] = new Array(SHORT).fill(""), shortUnits = new Int32Array(SHORT * 3);

/** Of no more than eight units, which begin at that word. */
function shortText(slot: number, word: number, length: number): string {
  const low = length >= 4 ? I32[word] : I32[word] & ~(-1 << (length * 8)), high = length === 8 ? I32[word + 1] : length > 4 ? I32[word + 1] & ~(-1 << (length * 8 - 32)) : 0;
  const i = Math.imul(low ^ Math.imul(high + length, 0x2c1b3c6d), 0x297a2d39) >>> 22;
  if (shortUnits[i * 3] === low && shortUnits[i * 3 + 1] === high && shortUnits[i * 3 + 2] === length) return shortTexts[i];
  (shortUnits[i * 3] = low), (shortUnits[i * 3 + 1] = high), (shortUnits[i * 3 + 2] = length);
  return (shortTexts[i] = described(slot) as string);
}

function takeCell(slot: number): unknown {
  if (U32[first + slot * 2 + 1] !== IN_HEAP) return described(slot);
  const word = cellIn(slot) >>> 2, cid = U32[word];
  if (cid === THING && U8[word * 4 + placeOfIs] === Is.Theirs) return theirs[U32[word + (placeOfId >>> 2)]];
  return cid === NARROW && U32[word + 2] <= 8 ? shortText(slot, word + 3, U32[word + 2]) : described(slot);
}

function described(slot: number): unknown {
  const about = host.bun_describe(cx, slot), n = Math.floor(about / 16);
  switch ((about % 16) as Is) {
    case Is.Narrow:
    case Is.Wide: {
      const isWide = about % 16 === Is.Wide;
      if (n * 2 < SCRATCH - 8) return isWide ? ucs2Slice.call(scratch, 0, n * 2) : latin1Slice.call(scratch, 0, n);
      const all = Buffer.allocUnsafeSlow(isWide ? n * 2 : n);
      host.bun_giveLongText(cx, slot, ptr(all));
      return all.toString(isWide ? "ucs2" : "latin1");
    }
    case Is.Theirs: {
      const v = theirs[n];
      return large.has(v as object) ? (v as object).valueOf() : v;
    }
    case Is.NewFunction:
      return ours[n] ?? makeFunction(slot, n);
    case Is.NewInstance: {
      const at = cellIn(slot) >>> 3;
      return ours[n] ?? adopt(Object.create(declared[U16[at * 4 + 3]].proto), at, n);
    }
    case Is.NewList: {
      const all = itemsOf(slot, n);
      return host.bun_becomes(cx, slot, enlist(all)), all;
    }
    case Is.NewRecord: {
      const all = itemsOf(slot, n), o = named.get(keys[all[0]] as string)!(all);
      return host.bun_becomes(cx, slot, enlist(o)), o;
    }
    case Is.NewObject: {
      const all = itemsOf(slot, n), o: any = {};
      for (let i = 0; i < n; i += 2) define(o, keys[all[i]], all[i + 1]);
      return host.bun_becomes(cx, slot, enlist(o)), o;
    }
    case Is.Unsigned:
      return scratch.readBigUInt64LE(0);
    case Is.Signed:
      return scratch.readBigInt64LE(0);
    default:
      throw new TypeError("This value is not for JavaScript");
  }
}
const large = new WeakSet<object>();

export function fail(base: number): never {
  const how = scratch[HAS_FAILED];
  scratch[HAS_FAILED] = 0;
  if (how === 2) throw (setTop(base), new RangeError("Maximum call stack size exceeded."));
  const at = top();
  setTop(at + 1);
  const thrown = take(at);
  throw (setTop(base), thrown);
}

/** What a function returns that has been called past its door. */
export function faceAt(at: number, fresh?: object): unknown {
  const thing = U32[at * 2 + 2], known = thing === 0 ? undefined : ours[U32[(thing - UNUSED + placeOfId) >>> 2]];
  if (known !== undefined) return known;
  const base = top();
  setTop(base + 1);
  putCell(base, at);
  const id = host.bun_describe(cx, base) >>> 4;
  setTop(base);
  return adopt(fresh ?? Object.create(declared[U16[at * 4 + 3]].proto), at, id);
}

function define(o: object, key: PropertyKey, value: unknown): void {
  if (key in Object.prototype) Object.defineProperty(o, key, { value, writable: true, enumerable: true, configurable: true });
  else (o as any)[key] = value;
}

// ── originals ──

const refuse = () => {
  throw new TypeError("This has been given to a Dough module, which owns it now. Give it a copy");
};
const gone = new Proxy({}, new Proxy({}, { get: () => refuse })), given = new WeakSet<object>();
const isData = (d: PropertyDescriptor | undefined) => d !== undefined && "value" in d;
const isWritable = (o: object) => isUsual(o) || Object.isExtensible(o) && ownKeys(o).every(k => getOwnPropertyDescriptor(o, k)!.writable === true);
const isOdd = (o: object) => typeof o === "function" || types.isProxy(o) || Array.isArray(o) || ArrayBuffer.isView(o) || types.isNativeError(o) || types.isModuleNamespaceObject(o) || types.isArgumentsObject(o) || given.has(o);

const holder: { it: unknown } = construct(Object, []);
holder.it = 1234567;
if (!host.bun_hold(holder)) throw new Error("Objects look different");

function structureOf(v: unknown): number {
  holder.it = v;
  return host.bun_structure();
}

/** Those of arrays that have nothing but elements, which are values. If Bun is different from what this takes it for, there are none. */
const usual = new Set<number>([[], [1], [1.5], ["a"], [{}], [1, "a"]].flatMap(a => [a, Array.from<unknown>(a)]).map(structureOf));
for (const odd of [Object.defineProperty([1], 0, { get: Array }), Object.assign([1], { a: 1 }), Object.freeze([1]), new (class extends Array {})(), new Proxy([], {}), {}]) {
  if (usual.has(structureOf(odd))) usual.clear();
}

const nearby = new Int32Array(256).fill(-1);

export function isUsual(a: unknown): boolean {
  const it = structureOf(a) | 0, at = (it >>> 4) & 255;
  return nearby[at] === it || (usual.has(it >>> 0) && (nearby[at] = it) === it);
}

/** Where the host says how many numbers a room has, and where they are. */
const rooms = [0, 1, 2, 3].map(nth => {
  setTop(1), host.bun_takeRoom(cx, 0, nth), setTop(0);
  const head = [...Array(8).keys()].map(i => (cellIn(0) >>> 2) + i).find(at => U32[at + 1] === IN_HEAP && U32[at + 2] === BATCH && U32[at + 3] >= BATCH)!;
  U32[head + 2] = 0;
  return { count: head + 2, numbers: new Float64Array(toArrayBuffer((HEAP + U32[head]) as any, 0, BATCH * 8)) };
});

/** False unless it is a short array of numbers. */
export function fill(nth: number, a: any): boolean {
  if (!isUsual(a)) return false;
  const { count, numbers } = rooms[nth], n = a.length;
  if (n > BATCH) return false;
  for (let i = 0; i < n; i++) {
    const x = a[i];
    if (typeof x !== "number") return false;
    numbers[i] = x;
  }
  U32[count] = n;
  return true;
}

/** Of an ordinary object that has nothing but values. */
function twinOf(v: any): object {
  const proto = getPrototypeOf(v), maker = proto === null || types.isProxy(proto) ? undefined : getOwnPropertyDescriptor(proto, "constructor")?.value;
  const isMade = maker !== Object && typeof maker === "function" && !types.isProxy(maker) && getOwnPropertyDescriptor(maker, "prototype")?.value === proto;
  const twin = isMade ? construct(function () {}, [], maker) : { ...v };
  for (const k of ownKeys(v)) defineProperty(twin, k, { ...getOwnPropertyDescriptor(v, k), value: 0 });
  return twin;
}

/** The structures of ordinary objects that have values by these names. What another object has too, which stays as it is, does not change. */
export class Likes {
  #one = -1;
  #other = -1;
  #kept: object[] = [];
  constructor(private readonly names: string[]) {}
  has(v: any): boolean {
    const it = structureOf(v);
    return it === this.#one || it === this.#other || (this.#kept.length < 16 && this.#learn(v, it));
  }
  #learn(v: any, it: number): boolean {
    if (typeof v !== "object" || v === null || isOdd(v) || !ownKeys(v).every(k => isData(getOwnPropertyDescriptor(v, k))) || !this.names.every(k => Object.hasOwn(v, k))) return false;
    const twin = twinOf(v), odd = twinOf(v);
    this.#kept.push(twin);
    Reflect.defineProperty(odd, this.names[0], { get: Array });
    if (structureOf(twin) !== it || structureOf(odd) === it) return false;
    this.#other = this.#one;
    this.#one = it;
    return true;
  }
}

export function isPlainList(a: any): boolean {
  if (isUsual(a)) return true;
  if (types.isProxy(a) || !Array.isArray(a) || getPrototypeOf(a) !== Array.prototype) return false;
  if (frozen.has(a)) return true;
  const names = ownKeys(a), isPlain = !names.slice(names.indexOf("length") + 1).some(k => k in Array.prototype);
  if (isPlain && !Object.isExtensible(a)) frozen.add(a);
  return isPlain;
}
const frozen = new WeakSet<object>();

function peek(slot: number, a: any): number {
  if (isUsual(a)) {
    let done = 0, whole = 0;
    for (let n = BATCH; n === BATCH; done += n) {
      for (n = 0; n < BATCH && done + n < a.length && typeof a[done + n] === "number"; n++) reals[n] = a[done + n];
      host.bun_takeNumbers(cx, slot, n);
    }
    while (done + whole < a.length && (a[done + whole] !== undefined || done + whole in a)) whole++;
    giveAll(slot, whole, i => a[done + i]);
    return a.length;
  }
  if (!isPlainList(a)) return -1;
  const n = a.length;
  let whole = 0;
  while (whole < n && isData(getOwnPropertyDescriptor(a, whole as any))) whole++;
  giveAll(slot, whole, i => a[i]);
  return n;
}

function giveUp(o: any): boolean {
  if (!isWritable(o)) return false;
  const more = Array.isArray(o) ? o.length + 1 : 0;
  if (Array.isArray(o)) (o.length = 0), defineProperty(o, 0, { get: refuse, set: refuse, enumerable: true }), (o.length = more);
  else if (types.isMap(o)) o.clear(), o.set(refuse, refuse);
  else if (types.isSet(o)) o.clear(), o.add(refuse);
  else for (const k of ownKeys(o)) defineProperty(o, k, { get: refuse, set: refuse });
  setPrototypeOf(o, gone);
  given.add(Object.freeze(o));
  return true;
}

/** What is compared before native code goes on: where the loan begins, what has been lent, and what it was. */
const watched: [number, any, unknown[]][] = [], borrowed: [ArrayBufferView, number, number][] = [];
const snapshot = (o: any): unknown[] => (Array.isArray(o) ? o.slice() : ownKeys(o).flatMap(k => [k, getOwnPropertyDescriptor(o, k)!.value]));
const addressOf = (a: ArrayBufferView): number => (byteLengthOf.call(a) === 0 ? 0 : (ptr(a as any) as number));

function isAllAsLent(): boolean {
  for (const [a, address, length] of borrowed) if (byteLengthOf.call(a) !== length || addressOf(a) !== address) return false;
  for (const [, o, was] of watched) {
    const is = given.has(o) ? [] : Array.isArray(o) ? o : snapshot(o);
    if (given.has(o) || is.length !== was.length) return false;
    for (let i = 0; i < was.length; i++) if (!Object.is(is[i], was[i])) return false;
  }
  return true;
}

function canBeLent(these: any[], from: number, isChanged: boolean, isWatched: boolean): boolean {
  const changed = new Set<object>();
  for (let i = 0; i < these.length; i += 2) {
    if (given.has(these[i])) return false;
    if (isWatched && !Object.isFrozen(these[i])) watched.push([from, these[i], snapshot(these[i])]);
    if (!isChanged || these[i + 1]) continue;
    if (changed.has(these[i]) || !isWritable(these[i])) return false;
    changed.add(these[i]);
  }
  return these.every((o, i) => i % 2 !== 0 || !these[i + 1] || !changed.has(o));
}

// ── typed arrays ──

const native = new WeakMap<ArrayBufferLike, object>(), sharers = new Map<number, WeakRef<object>>();
let madeSince = 0, survivors = 0;
const hold = () => {
  throw new TypeError("Cannot detach a buffer that a Dough module uses");
};
const staying = { transfer: { value: hold }, transferToFixedLength: { value: hold } };

function kindOfTyped(v: unknown): number {
  const kind = kinds.get(nameOf.call(v)) ?? 63;
  return kind !== 63 && types.isSharedArrayBuffer(bufferOf.call(v)) ? kind + 64 : kind;
}

/** It remembers what a typed array is. */
export class Typed extends Same {
  #kind: number;
  constructor(o: object, kind: number) {
    super(o);
    this.#kind = kind;
  }
  private static learn(v: any): number {
    const kind = kindOfTyped(v);
    if (kind !== 63) new Typed(v, kind);
    return kind;
  }
  /** How many elements it has, or -1 if it is of another kind. `length` could say anything, but an element cannot. */
  static count(v: any, kind: number): number {
    if ((typeof v === "object" && v !== null && #kind in v ? v.#kind : Typed.learn(v)) !== kind) return -1;
    const n = v.length;
    return typeof n === "number" && (n | 0) === n && n > 0 && v[n - 1] !== undefined && v[n] === undefined ? n : -1;
  }
}

function stay(buffer: ArrayBufferLike): void {
  require("node:worker_threads").markAsUntransferable(Object.defineProperties(buffer, staying));
}

function typedOf(number: number, kind: number, address: number, length: number, isShared: boolean): object {
  if ((madeSince += 1 + length / 4096) > 8192 + survivors) {
    releaseWeakRefs(), Bun.gc(true);
    for (const [n, weakly] of sharers) if (weakly.deref() === undefined && host.bun_freed(n, 0) !== 0) sharers.delete(n), host.bun_forgetBytes(cx, n);
    madeSince = 0, survivors = Math.max(sharers.size, heapSize() / 1024);
  }
  const buffer = length === 0 ? new ArrayBuffer(0) : toArrayBuffer(address as any, 0, length, number as any, host.bun_when_freed());
  if (length === 0) host.bun_freed(number, 1);
  const made = new TYPED[kind](buffer);
  native.set(buffer, made);
  if (isShared) stay(buffer);
  sharers.set(number, new WeakRef(made));
  return made;
}

// ── functions ──

const text = (f: Function): string => Function.prototype.toString.call(f);
const isArrow = (s: string): boolean => /^(async\s*)?(\([^()]*\)|[\w$]+)\s*=>/.test(s);
const asked = new WeakMap<Function, [boolean, number]>();

/** By the text, and with doubts resolved against it: whether it looks at `this`, and how many arguments it can see. */
function about(f: Function): [boolean, number] {
  let known = asked.get(f);
  if (known !== undefined) return known;
  const s = types.isProxy(f) ? "this(...)" : text(f), head = s.slice(0, s.indexOf(")") + 1), isNative = /\{\s*\[native code\]\s*\}$/.test(s);
  const isPlain = !isNative && (isArrow(s) || !/\b(arguments|eval)\b/.test(s)) && (/^(async\s*)?[\w$]+\s*=>/.test(s) || !/=|\.\.\.|\/[/*]|\(.*\(/s.test(head));
  asked.set(f, (known = [!isArrow(s) && !isNative && /\b(this|eval|super)\b/.test(s), isPlain ? f.length : Infinity]));
  return known;
}

const settlers = new WeakMap<object, PromiseWithResolvers<unknown>>();

function goOn(id: number, value: unknown, rejected: boolean): void {
  const base = top();
  setTop(base + 1);
  put(base, value);
  leave(base, host.bun_goOn(cx, id, base, rejected));
}

async function waitFor(value: unknown, id: number): Promise<void> {
  let result: unknown, rejected = false;
  try {
    result = await value;
  } catch (e) {
    (result = e), (rejected = true);
  }
  try {
    goOn(id, result, rejected);
  } catch (e) {
    reportError(e);
  }
}

const keyOf = (name: string): PropertyKey => (name.startsWith("@@") ? (Symbol as any)[name.slice(2)] : name);
const closed = new WeakSet<object>();
let unfinished: Function | null = null;

function finish(): void {
  Object.preventExtensions(Object.preventExtensions(unfinished!).prototype);
  unfinished = null;
  scratch[IS_WATCHING] = Number(watched.length + borrowed.length > 0);
}

function add(c: any, isStatic: boolean, name: string, d: PropertyDescriptor): void {
  defineProperty(isStatic ? c : c.prototype, keyOf(name), { ...d, configurable: !closed.has(c), ...("value" in d && { writable: !closed.has(c) }) });
}

function accessor(final: number, field: number, name: string, wide: Function | undefined): PropertyDescriptor {
  const begin = (o: unknown): number => {
    const base = top(), at = Face.of(o, final, 0);
    if (at === 0) throw new TypeError(name + " is not a field of this");
    setTop(base + 2);
    putCell(base, at);
    return base;
  };
  const get = wide ?? function (this: unknown) { const base = begin(this); host.bun_readField(cx, base, final, field); return leave(base, false); };
  const set = function (this: unknown, v: unknown) { const base = begin(this); put(base + 1, v); leave(base, host.bun_writeField(cx, base, final, field)); };
  const slow = { get: get as () => unknown, set, enumerable: true };
  return (wide === undefined ? quickFields.get(final + " " + name)?.(slow) : undefined) ?? slow;
}

function declare(final: number, c: any, fields: any[]): void {
  const names = fields.filter((_, i) => i % 2 === 0), wide = fields.filter((_, i) => i % 2 !== 0);
  declared[final] = new Declared(c.prototype, equippers[final](names.map(keyOf), names.map((name, i) => accessor(final, i, name, wide[i]))));
  looks.set(c.prototype, (o: any) => names.map((name, i) => [name, wide[i] === undefined ? o[name] : wide[i].call(o, true)]));
}

/** What `console.log` gets: an ordinary object that looks the same. */
const looks = new WeakMap<object, (o: object) => [string, unknown][]>(), INSPECT = Symbol.for("nodejs.util.inspect.custom");

function inherits(o: object | null): boolean {
  while (o !== null && o !== Object.prototype && !looks.has(o) && !types.isProxy(o)) o = getPrototypeOf(o);
  return o !== null && looks.has(o);
}

function lookAlike(proto: object): object {
  if (proto === Object.prototype) return proto;
  const { [INSPECT]: _, ...members } = Object.getOwnPropertyDescriptors(proto) as any;
  return Object.create(lookAlike(getPrototypeOf(proto)!), members);
}

function inspect(this: object): object {
  const proto = getPrototypeOf(this)!, look = looks.get(proto), made = Object.create(lookAlike(look === undefined ? this : proto));
  for (const [name, value] of look?.(this) ?? []) defineProperty(made, name, { value, writable: true, enumerable: true, configurable: true });
  return made;
}

const ERRORS = [TypeError, RangeError, Error];
const OPERATIONS: ((a: any, b: any) => unknown)[] = [
  (a, b) => a + b, (a, b) => a - b, (a, b) => a * b, (a, b) => a / b, (a, b) => a % b, (a, b) => a ** b,
  (a, b) => a << b, (a, b) => a >> b, (a, b) => a >>> b, (a, b) => a & b, (a, b) => a | b, (a, b) => a ^ b,
];

function call(f: any, self: unknown, base: number): unknown {
  if (typeof f !== "function") throw new TypeError(kindOf(f) + " is not a function");
  const count = I32[first + base * 2 + 4];
  if (count < 2) return count === 0 ? invoke.call(f, self) : invoke.call(f, self, take(base + 3));
  if (count === 2) return invoke.call(f, self, take(base + 3), take(base + 4));
  return count === 3 ? invoke.call(f, self, take(base + 3), take(base + 4), take(base + 5)) : invoke.call(f, self, take(base + 3), take(base + 4), take(base + 5), take(base + 6));
}
const invoke = Function.prototype.call;
/** By number of arguments and name: what calls that method, and by key. */
export const methods = new Map<string, (o: any, base: number) => unknown>();
const invokers: ((o: any, base: number) => unknown)[] = [];

function kindOf(v: unknown): string {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "object" && v !== null && given.has(v)) return "what has been given away";
  if (kindOfTyped(v) > 63) return "shared memory";
  return v === null ? "null" : !types.isProxy(v) && Array.isArray(v) ? "an array" : typeof v;
}

type Answer = (a: any, b?: any, c?: any, d?: any, e?: any) => unknown;
/** These get the operands. */
const answers: Answer[] = [];
/** These get where the operands begin. */
const careful: ((base: number) => unknown)[] = [];

careful[Ask.Call] = base => call(take(base), take(base + 1), base);
careful[Ask.Invoke] = base => {
  const key = I32[first + base * 2 + 2], count = I32[first + base * 2 + 4];
  return (invokers[key * 5 + count] ??= methods.get(count + keys[key])!)(take(base), base + 3);
};
careful[Ask.Peek] = base => peek(base, take(base));
careful[Ask.Replace] = base => {
  const list = take(base), all = itemsOf(base, take(base + 1));
  list.length = all.length;
  for (let i = 0; i < all.length; i++) list[i] = all[i];
};
careful[Ask.Entries] = base => {
  const all = [...apply((types.isMap(take(base + 1)) ? Map : Set).prototype.entries, take(base + 1), [])].flat();
  giveAll(base, all.length, i => all[i]);
};
careful[Ask.BytesOf] = base => {
  const a = take(base);
  if (kindOfTyped(a) !== take(base + 1)) return 0;
  put(base + 1, byteLengthOf.call(a));
  return addressOf(a);
};
careful[Ask.NewClass] = base => {
  making = host.bun_describe(cx, base) >>> 4;
  const made = take(base), above = take(base + 1), isClosed = take(base + 2), proto = made.prototype;
  defineProperty(proto, "constructor", { writable: !isClosed, configurable: !isClosed });
  if (above !== undefined) setPrototypeOf(made, above), setPrototypeOf(proto, above.prototype);
  if (isClosed) closed.add((unfinished = made));
  if (isClosed && above === undefined) defineProperty(proto, INSPECT, { value: inspect });
};

answers[Ask.Get] = (a, key) => a[keys[key]];
answers[Ask.Set] = (a, key, v) => void (a[keys[key]] = v);
answers[Ask.Key] = a => keys.push(a) - 1;
answers[Ask.Define] = (a, key, value) => void Object.defineProperty(a, keys[key], { value, writable: true, enumerable: true, configurable: true });
answers[Ask.GetAt] = (a, key) => a[key];
answers[Ask.SetAt] = (a, key, v) => void (a[key] = v);
answers[Ask.Has] = (a, b) => a in b;
answers[Ask.Global] = key => {
  if (keys[key] in globalThis) return (globalThis as any)[keys[key]];
  throw new ReferenceError(keys[key] + " is not defined");
};
answers[Ask.Imported] = (a, key) => {
  try {
    return a[keys[key]];
  } catch {
    return a;
  }
};
answers[Ask.IsInstance] = (a, b) => a instanceof b;
answers[Ask.Apply] = apply;
answers[Ask.Construct] = construct;
answers[Ask.IsList] = Array.isArray;
answers[Ask.TextOf] = a => `${a}`;
answers[Ask.NumberOf] = a => +a;
answers[Ask.Operate] = (a, b, how) => OPERATIONS[how](a, b);
answers[Ask.Compare] = (a, b) => {
  const [x, y] = [a, b].map(v => (Object(v) === v ? primitive(v) : v));
  return x < y ? -1 : x > y ? 1 : x <= y ? 0 : NaN;
};
answers[Ask.Negate] = a => -a;
answers[Ask.Complement] = a => ~a;
answers[Ask.WellKnown] = a => (Symbol as any)[a];
answers[Ask.AreSame] = (a, b) => a === b;
answers[Ask.LooksAtThis] = a => about(a)[0];
answers[Ask.TakesAtMost] = (a, count) => about(a)[1] <= count;
answers[Ask.IsOrdinary] = a => !isOdd(a);
answers[Ask.DataOf] = (a, key, otherwise) => {
  if (isOdd(a)) return otherwise;
  if (Object.hasOwn(a, keys[key])) return getterOf.call(a, keys[key]) === undefined && setterOf.call(a, keys[key]) === undefined ? a[keys[key]] : otherwise;
  for (let o = getPrototypeOf(a); o !== null; o = getPrototypeOf(o)) if (types.isProxy(o) || Object.hasOwn(o, keys[key])) return otherwise;
};
answers[Ask.PutData] = (a, key, v) => answers[Ask.DataOf](a, key, holder) !== holder && Reflect.set(a, keys[key], v);
answers[Ask.LengthIn] = a => (isPlainList(a) && a.length < 2 ** 31 ? a.length : -1);
const hasItem = (a: any, i: number) => isPlainList(a) && i >= 0 && i < a.length && ((isUsual(a) && a[i] !== undefined) || isData(getOwnPropertyDescriptor(a, i)));
answers[Ask.ItemAt] = (a, i, otherwise) => (hasItem(a, i) ? a[i] : otherwise);
answers[Ask.ReplaceItem] = (a, i, v) => hasItem(a, i) && Reflect.set(a, i, v);
answers[Ask.PushTo] = (a, v) => isPlainList(a) && isWritable(a) && Reflect.defineProperty(a, a.length, { value: v, writable: true, enumerable: true, configurable: true });
answers[Ask.PopFrom] = (a, otherwise) => {
  const last = hasItem(a, isPlainList(a) ? a.length - 1 : 0) ? a[a.length - 1] : otherwise;
  return last !== otherwise && Reflect.set(a, "length", a.length - 1) ? last : otherwise;
};
answers[Ask.Shorten] = (a, length) => isPlainList(a) && length >= 0 && length <= a.length && Reflect.set(a, "length", length);
answers[Ask.HasOwn] = (a, key) => !types.isProxy(a) && Object.hasOwn(a, keys[key]);
answers[Ask.AfterKey] = (a, from, key, isOptional) => {
  if (ownKeys(a)[from] !== keys[key]) return isOptional ? from : -1;
  return getOwnPropertyDescriptor(a, keys[key])!.enumerable && !(isOptional && a[keys[key]] === undefined) ? from + 1 : -1;
};
answers[Ask.EndsAt] = (a, count) => ownKeys(a).length === count && getPrototypeOf(a) === Object.prototype;
answers[Ask.IsTable] = (a, isMap) => (isMap ? types.isMap(a) : types.isSet(a)) && getPrototypeOf(a) === (isMap ? Map : Set).prototype && ownKeys(a).length === 0;
answers[Ask.NewTable] = isMap => (isMap ? new Map() : new Set());
answers[Ask.Enter] = (a, key, v) => (types.isMap(a) ? a.set(key, v) : a.add(key), true);
answers[Ask.Clear] = a => a.clear();
answers[Ask.PutField] = (a, key, v) => void (Object.is(a[keys[key]], v) || (a[keys[key]] = v));
answers[Ask.Pin] = a => (pinned.add(Object.freeze(a)), true);
answers[Ask.GiveUp] = giveUp;
answers[Ask.CanBeLent] = canBeLent;
answers[Ask.EndLoans] = from => {
  while (watched.length > 0 && watched.at(-1)![0] >= from) watched.pop();
};
answers[Ask.Inherits] = inherits;
answers[Ask.KindOfTyped] = kindOfTyped;
answers[Ask.Borrow] = a => kindOfTyped(a) === 63 || (!bufferOf.call(a).resizable && borrowed.push([a, addressOf(a), byteLengthOf.call(a)]) > 0);
answers[Ask.GiveBack] = a => void (kindOfTyped(a) !== 63 && borrowed.pop());
answers[Ask.CanStay] = a => {
  const buffer = bufferOf.call(a);
  if (buffer.resizable || buffer.byteLength !== byteLengthOf.call(a)) return 2;
  if (native.has(buffer)) return native.get(buffer) === a && Object.isExtensible(buffer) ? (stay(buffer), 0) : 2;
  return borrowed.some(([other]) => bufferOf.call(other) === buffer) ? 2 : 1;
};
answers[Ask.Detach] = a => {
  try {
    return ArrayBuffer.prototype.transfer.call(bufferOf.call(a), 0), byteLengthOf.call(a) === 0 && setPrototypeOf(a, gone);
  } catch {
    return false;
  }
};
answers[Ask.TypedOf] = typedOf;
answers[Ask.SharerOf] = number => sharers.get(number)!.deref();
answers[Ask.AddMethod] = (c, isStatic, name, value) => add(c, isStatic, name, { value });
answers[Ask.AddAccessor] = (c, isStatic, name, get, set) => add(c, isStatic, name, { get, set });
answers[Ask.AddStaticField] = (c, name, get, set) => add(c, true, name, { get, set, enumerable: true });
answers[Ask.Declare] = declare;
answers[Ask.Error] = (message, kind) => {
  if (kind < 2) return new ERRORS[kind](message);
  return Object.defineProperty(Object.assign(new Error(message), { code: "ERR_DOUGH_TRAP" }), "name", { value: "Trap", writable: true, configurable: true });
};
answers[Ask.KindOf] = kindOf;
export const isAdaptable = (v: unknown) => typeof v === "object" && v !== null && !pinned.has(v) && !inherits(v);
export const trapped = (message: string) => answers[Ask.Error](message, 2), refused = (v: unknown, what: string, wanted: string) => new TypeError(`${what} has to be ${wanted}, not ${kindOf(v)}`);
export const unfit = (what: string, why: string) => new TypeError(what + why);
export const notReplaced = (a: any, i: number, where: string) => (i >= 0 && i < a.length ? unfit("This array", " cannot be changed") : trapped(where));

export function itemFarOff(a: any, i: number, where: string): undefined {
  if (!hasItem(a, i)) throw i >= 0 && i < a.length ? unfit("This", " has to be an array without holes or accessors") : trapped(where);
}

/** What is put here has been alive until then. */
export const kept: { it: unknown } = { it: undefined };
answers[Ask.Later] = id => queueMicrotask(() => goOn(id, undefined, false));
answers[Ask.NewPromise] = () => {
  const made = Promise.withResolvers();
  return settlers.set(made.promise, made), made.promise;
};
answers[Ask.IsPromise] = types.isPromise;
answers[Ask.Resolve] = (a, v) => settlers.get(a)!.resolve(v);
answers[Ask.Reject] = (a, v) => settlers.get(a)!.reject(v);
answers[Ask.AwaitFor] = (a, id) => void waitFor(a, id);
answers[Ask.NewIterator] = (next, end) => Object.create(Iterator.prototype, { next: { value: next, writable: true, configurable: true }, return: { value: end, writable: true, configurable: true } });

function answer(what: Ask, base: number, count: number): unknown {
  if (unfinished !== null && (what < Ask.AddMethod || what > Ask.Declare)) finish();
  const way = careful[what];
  if (way !== undefined) return way(base);
  if (count < 2) return answers[what](count === 0 ? undefined : take(base));
  if (count < 4) return answers[what](take(base), take(base + 1), count === 2 ? undefined : take(base + 2));
  return answers[what](take(base), take(base + 1), take(base + 2), take(base + 3), count === 4 ? undefined : take(base + 4));
}

function primitive(v: any): unknown {
  return apply(Date.prototype[Symbol.toPrimitive], typeof v[Symbol.toPrimitive] === "function" ? { valueOf: () => v[Symbol.toPrimitive]("number") } : v, ["number"]);
}

function respond(what: number, result: unknown): number {
  if (what === 255) return see();
  const base = (what >>> 8) & (SLOTS - 1), before = top();
  let hasThrown = Number((what & 255) === Ask.Thrown);
  try {
    if ((what & 255) > Ask.Thrown) result = answer(what & 255, base, what >>> 26);
  } catch (e) {
    (result = e), (hasThrown = 1);
  }
  setTop(before);
  put(base, result);
  scratch[IS_WATCHING] = Number(watched.length + borrowed.length > 0 || unfinished !== null);
  if (scratch[IS_WATCHING] + scratch[HAS_CHANGED] !== 0) scratch[HAS_CHANGED] = isAllAsLent() ? 0 : 1;
  return hasThrown;
}

/** How the host has laid out what is read from here. */
function layout(): number[] {
  const id = 1001, found = (is: (at: number) => boolean) => [...Array(64).keys()].find(at => is(cellIn(0) + at))!;
  setTop(1);
  host.bun_takeThing(cx, 0, id, 0);
  const all = [U32[cellIn(0) >>> 2], found(at => at % 4 === 0 && U32[at >>> 2] === id), found(at => U8[at] === Is.Theirs)];
  putText(0, "abc");
  if (U32[(cellIn(0) >>> 2) + 2] !== 3 || U8[cellIn(0) + 12] !== 97) throw new Error("Strings look different");
  all.push(U32[cellIn(0) >>> 2]);
  setTop(0);
  return all;
}

/** The function by which the stubs come in. */
export function admit(link: Function): Function {
  const base = top();
  setTop(base + 1);
  if (!host.bun_admit(cx, base, link(host.bun_links(), cx, ptr(scratch, HAS_FAILED)))) throw new Error("This Dough module has been compiled for another host");
  return leave(base, false);
}

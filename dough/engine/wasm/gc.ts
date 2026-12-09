"use dough";
import { copyFixed, fixed, hasRoomFor, u64 } from "dough";
import * as E from "../index.ts";
import { Desc, JSObject, Loose, O, throwType } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { bytesOf, DefType, extended, fits, Func, H, Instance, isRef, Kept, loadSized, low, Machine, Near, signed, signExtended } from "./index.ts";
import { fillSized, nothing, outsideOfArray, storeSized, T, trap } from "./index.ts";
import type { ValType } from "./index.ts";

const OPAQUE = E.rootShape(null).special();
const MOST_BYTES = 1 << 30;
const NULL = "access to a null reference";

/** What few have */
export class Extra {
  wrapper: Opaque | null = null;
  readonly words: Tail<Fixed<u64>>;

  constructor(count: u32) {
    this.words = fixed<u64>(count, 0n);
  }
}

export const NO_EXTRA = new Extra(0);

export function extraWith(count: u32): Extra {
  "use noinline";
  return new Extra(count);
}

export abstract class GcObject {
  /** The length of an array, or the first number of a struct */
  n0: u32 = 0;
  extra: Extra = NO_EXTRA;
  constructor(public type: DefType) {}

  wrapper(): Opaque {
    if (this.extra === NO_EXTRA) this.extra = new Extra(0);
    return (this.extra.wrapper ??= new Opaque(this));
  }
}

/** What JavaScript has of one */
export class Opaque extends Loose {
  constructor(readonly inner: GcObject) {
    super(OPAQUE);
    this.flags = O.Exotic;
  }

  explainRefusal(what: string): never {
    throwType("Cannot " + what + " WebAssembly GC object");
  }

  passesWritesOn(): boolean {
    return true;
  }

  setProto(proto: JSObject | null): boolean {
    return false;
  }

  preventExtensions(): boolean {
    this.explainRefusal("run preventExtensions operation on");
  }

  define(key: Key, desc: Desc): boolean {
    return false;
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    this.explainRefusal("set property for");
  }

  delete(key: Key): boolean {
    this.explainRefusal("delete property for");
  }
}

/** Or an array of what is tight. See `Near` and `Kept`. */
export class Struct extends GcObject {
  n1: u32 = 0;
  n2: u32 = 0;
  n3: u32 = 0;
  n4: u32 = 0;
  w0: u64 = 0n;
  w1: u64 = 0n;
  loose: JS = null;
  readonly refs: Tail<Fixed<Struct>>;

  constructor(type: DefType, count: u32, value: Struct | null) {
    super(type);
    if (type.wordCount > 0) this.extra = extraWith(type.wordCount);
    this.refs = fixed<Struct>(count, value ?? this);
  }

  narrow(place: u32): u32 {
    "use inline";
    return place === 0 ? this.n0 : place === 1 ? this.n1 : place === 2 ? this.n2 : place === 3 ? this.n3 : this.n4;
  }

  setNarrow(place: u32, x: u32): void {
    "use inline";
    if (place === 0) this.n0 = x;
    else if (place === 1) this.n1 = x;
    else if (place === 2) this.n2 = x;
    else if (place === 3) this.n3 = x;
    else this.n4 = x;
  }

  word(place: u32): u64 {
    if (place < Near.Wide) return u64(this.narrow(place));
    return place >= Near.End ? this.extra.words[place - Near.End] : place === Near.Wide ? this.w0 : this.w1;
  }

  setWord(place: u32, x: u64): void {
    if (place < Near.Wide) this.setNarrow(place, low(x));
    else if (place >= Near.End) this.extra.words[place - Near.End] = x;
    else if (place === Near.Wide) this.w0 = x;
    else this.w1 = x;
  }
}

export class RefArray extends GcObject {
  readonly refs: Tail<Fixed<JS>>;

  constructor(type: DefType, length: u32, value: JS) {
    super(type);
    this.n0 = length;
    this.refs = fixed<JS>(length, value);
  }
}

export class NumberArray extends GcObject {
  readonly bytes: Uint8Array;

  constructor(
    type: DefType,
    length: u32,
    readonly size: Int<1, 16>,
  ) {
    super(type);
    this.n0 = length;
    this.bytes = new Uint8Array(length * size);
  }

  put(i: int, words: Fixed<u64>, at: u32): void {
    storeSized(this.bytes, i * this.size, Math.min(this.size, 8), words[at]);
    if (this.size === 16) storeSized(this.bytes, i * 16 + 8, 8, words[at + 1]);
  }
}

/** Null, where it is tight */
export const NOTHING = new Struct(new DefType(H.Struct), 0, null);

export function tightened(v: JS): Struct {
  "use inline";
  return v instanceof Struct ? v : NOTHING;
}

export function loosened(s: Struct): JS {
  "use inline";
  if (s === NOTHING) return null;
  return s;
}

function box(v: JS): Struct {
  const made = new Struct(NOTHING.type, 0, NOTHING);
  made.loose = v;
  return made;
}

export function boxed(v: JS): Struct {
  "use noinline";
  return v === null ? NOTHING : v instanceof Func ? (v.box ??= box(v)) : box(v);
}

function narrowed(x: u64, type: ValType): u64 {
  return type === T.I8 ? x & 0xffn : type === T.I16 ? x & 0xffffn : x;
}

function setField(m: Machine, s: Struct, field: u32, type: DefType, at: u32): void {
  const t = type.fields[field].type, kept = type.kept[field];
  if (kept === Kept.Loose) s.loose = m.refs[at];
  else if (isRef(t)) s.refs[type.places[field]] = kept === Kept.Tight ? tightened(m.refs[at]) : boxed(m.refs[at]);
  else if (t === T.V128) copyFixed(s.extra.words, type.places[field] - Near.End, m.words, at, 2);
  else s.setWord(type.places[field], narrowed(m.words[at], t));
}

function struct(m: Machine, type: DefType, op: u32, field: u32, at: u32): void {
  if (op < 2) {
    m.uses(at + 2 * type.fields.length);
    const made = new Struct(type, type.refCount, NOTHING);
    for (let i = 0, from = at; op === 0 && i < type.fields.length; from += type.fields[i++].type === T.V128 ? 2 : 1) setField(m, made, i, type, from);
    return void (m.refs[at] = made);
  }
  const s = (m.refs[at] as Struct | null) ?? trap(NULL);
  const t = type.fields[field].type, kept = type.kept[field];
  if (op === 5) setField(m, s, field, type, (m.uses(at + 2), at + 1));
  else if (kept === Kept.Loose) m.refs[at] = s.loose;
  else if (isRef(t)) m.refs[at] = kept === Kept.Tight ? loosened(s.refs[type.places[field]]) : s.refs[type.places[field]].loose;
  else if (t === T.V128) copyFixed(m.words, at, s.extra.words, type.places[field] - Near.End, 2);
  else m.words[at] = op === 3 ? signExtended(s.word(type.places[field]), bytesOf(t)) : s.word(type.places[field]);
}

function lengthOf(a: GcObject): u32 {
  return a.n0;
}

function fill(m: Machine, a: GcObject, from: u32, count: u32, at: u32): void {
  if (!(a instanceof NumberArray)) fillWithReference(a, from, m.refs[at], count);
  else if (a.size <= 8) fillWithNumber(a, from, m.words[at], count);
  else for (let i: int = from; i < from + count; i++) a.put(i, m.words, at);
}

export function fillWithNumber(array: JS, from: u32, value: u64, count: u32): void {
  "use noinline";
  const a = (array as NumberArray | null) ?? nothing();
  if (from + count > lengthOf(a)) outsideOfArray("fill");
  fillSized(a.bytes, from * a.size, Math.min(a.size, 8), value, count * a.size);
}

export function fillWithReference(array: JS, from: u32, value: JS, count: u32): void {
  "use noinline";
  const a = (array as GcObject | null) ?? nothing();
  if (from + count > lengthOf(a)) outsideOfArray("fill");
  if (a instanceof RefArray) for (let i: int = from; i < from + count; i++) a.refs[i] = value;
  else if (a instanceof Struct) for (let i: int = from, tight = tightened(value); i < from + count; i++) a.refs[i] = tight;
}

function allocate(type: DefType, length: u32, what: string): GcObject {
  const t = type.fields[0].type;
  if (length > 4096 && (length * bytesOf(t) > MOST_BYTES || !hasRoomFor(length * bytesOf(t)))) trap(what);
  if (type.kept[0] !== Kept.Tight) return isRef(t) ? new RefArray(type, length, null) : new NumberArray(type, length, bytesOf(t));
  const made = new Struct(type, length, NOTHING);
  made.n0 = length;
  return made;
}

export function blankArray(type: DefType, length: u32): GcObject {
  "use noinline";
  return allocate(type, length, "Failed to allocate new array");
}

function segmentHas(instance: Instance, type: DefType, segment: u32, start: int, count: int): boolean {
  const t = type.fields[0].type;
  return isRef(t) ? start + count <= instance.elements[segment].length : start + count * bytesOf(t) <= instance.dataLengths[segment];
}

function initialize(instance: Instance, a: GcObject, to: int, segment: u32, start: int, count: int): void {
  if (a instanceof RefArray) return copyFixed(a.refs, to, instance.elements[segment], start, count);
  for (let i = 0; a instanceof Struct && i < count; i++) a.refs[to + i] = tightened(instance.elements[segment][start + i]);
  if (a instanceof Struct) return;
  const numbers = a as NumberArray;
  const first = instance.module.data[segment].start + start;
  numbers.bytes.set(instance.module.bytes.subarray(first, first + count * numbers.size), to * numbers.size);
}

function newArray(m: Machine, instance: Instance, op: u32, type: DefType, b: u32, at: u32): GcObject {
  const step = type.fields[0].type === T.V128 ? 2 : 1;
  m.uses(at + (op === 8 ? b * step : 3));
  if (op > 8) {
    const complaint = "Out of bounds or failed to allocate in array." + (op === 9 ? "new_data" : "new_elem");
    const [start, count] = [low(m.words[at]), low(m.words[at + 1])];
    if (!segmentHas(instance, type, b, start, count)) trap(complaint);
    const made = allocate(type, count, complaint);
    initialize(instance, made, 0, b, start, count);
    return made;
  }
  const made = blankArray(type, op === 8 ? b : low(m.words[op === 6 ? at + step : at]));
  if (op === 6) fill(m, made, 0, lengthOf(made), at);
  for (let i = 0; op === 8 && i < b; i++) fill(m, made, i, 1, (at + i * step) >>> 0);
  return made;
}

export function copyElements(target: JS, at: u32, source: JS, start: u32, count: u32): void {
  "use noinline";
  const to = (target as GcObject | null) ?? nothing(), from = (source as GcObject | null) ?? nothing();
  if (at + count > lengthOf(to) || start + count > lengthOf(from)) outsideOfArray("copy");
  if (to instanceof RefArray && from instanceof RefArray) return copyFixed(to.refs, at, from.refs, start, count);
  if (to instanceof Struct && from instanceof Struct) return copyFixed(to.refs, at, from.refs, start, count);
  for (let i = 0; to instanceof RefArray && i < count; i++) to.refs[at + i] = loosened((from as Struct).refs[start + i]);
  for (let i = 0; to instanceof Struct && i < count; i++) to.refs[at + i] = tightened((from as RefArray).refs[start + i]);
  if (!(to instanceof NumberArray)) return;
  const [a, b] = [to as NumberArray, from as NumberArray];
  if (a === b) a.bytes.copyWithin(at * a.size, start * a.size, (start + count) * a.size);
  else a.bytes.set(b.bytes.subarray(start * a.size, (start + count) * a.size), at * a.size);
}

const NAMES = ["get", "get", "get", "set", "len", "fill", "copy", "init_data", "init_elem"];

function array(m: Machine, instance: Instance, op: u32, b: u32, at: u32): void {
  const a = (m.refs[at] as GcObject | null) ?? trap(op <= 17 ? NULL : "array." + NAMES[op - 11] + " to a null reference");
  if (op === 15) return void (m.words[at] = u64(lengthOf(a)));
  const i = low(m.words[at + 1]);
  if (op === 17) return copyElements(a, i, m.refs[at + 2], low(m.words[at + 3]), low(m.words[at + 4]));
  const count = op < 15 ? 1 : low(m.words[op === 16 && b === 16 ? at + 4 : at + 3]);
  const start = low(m.words[at + 2]);
  const lacks = op > 17 && !segmentHas(instance, a.type, b, start, count);
  if (i + count > lengthOf(a) || lacks) trap("Out of bounds array." + NAMES[op - 11]);
  if (op === 14 || op === 16) return fill(m, a, i, count, at + 2);
  if (op > 17) return initialize(instance, a, i, b, start, count);
  if (a instanceof RefArray) return void (m.refs[at] = a.refs[i]);
  if (a instanceof Struct) return void (m.refs[at] = loosened(a.refs[i]));
  const bytes = (a as NumberArray).bytes;
  if (b === 16) m.words[at + 1] = loadSized(bytes, i * 16 + 8, 8);
  const x = loadSized(bytes, i * b, Math.min(b, 8));
  m.words[at] = op === 12 ? signExtended(x, b) : x;
}

const MOST_BLANKS = 64, WORDS_OF_BLANKS = 512;

/** The last one stays. `free`: the first register that is not in use */
export function makeBlanks(m: Machine, instance: Instance, index: u32, free: u32): void {
  "use cold";
  m.uses(free);
  const type = instance.types[index], more = instance.batches[index];
  let first = instance.blanks[index];
  if (first === NOTHING) first = new Struct(type, type.refCount, NOTHING);
  for (let i = 0; i <= more; i++) {
    const made = new Struct(type, type.refCount, NOTHING);
    made.loose = first;
    first = made;
  }
  instance.blanks[index] = first;
  if (more < MOST_BLANKS / 2 && more * (type.refCount + type.wordCount) < WORDS_OF_BLANKS) instance.batches[index] = 2 * more + 1;
}

export function collected(m: Machine, instance: Instance, op: u32, a: u32, b: u32, at: u32): void {
  if (op <= 5) return struct(m, instance.module.types[a], op, b, at);
  if (op <= 10) return void (m.refs[at] = newArray(m, instance, op, instance.module.types[a], b, at));
  if (op <= 19) return array(m, instance, op, b, at);
  if (op <= 21) m.words[at] = fits(m.refs[at], a) ? 1n : 0n;
  else if (op <= 23 && !fits(m.refs[at], a)) trap(m.refs[at] === null ? NULL : "ref.cast failed to cast reference to target heap type");
  else if (op === 28) m.refs[at] = (signed(m.words[at]) << 1) >> 1;
  if (op < 29) return;
  const small = (m.refs[at] as i32 | null) ?? trap("i31.get_<sx> to a null reference");
  m.words[at] = extended(op === 29 ? small : small & 0x7fffffff);
}

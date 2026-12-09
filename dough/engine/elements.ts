"use dough";
import { extend } from "dough";
import { bitOf, bitsOf, bitsOf32, floatOf, floatOf32, heldAsInt32, int, isInt32, isSpecialized, makeRoom, u64 } from "dough";
import { forLater, isClear, isInside, isProfiled, load16, load32, load64, meetsParts, numberOf, rarely, rawOf, rawOf32, staysPut, store16, store32, store64, wrapU64 } from "dough";
import { bigFromI64, bigFromU64, Block, BufferObject, byteCount, Elem, JSBigInt, newBlock, Realm, realm, Shape } from "./index.ts";
import { Cache, epochs, getAnyElem, getAnyLength, isKnownBoolean, MOST_QUICK, MOVED, noteUnusual, promises, setAnyElem, sizeOfElem, TypedArray } from "./index.ts";
import type { JS, Size, SizeOrAll } from "./index.ts";

/** What a copy knows to be a boolean counts as 0 or 1. */
export function asNumber(v: JS): JS {
  "use inline";
  return isSpecialized() && isKnownBoolean(v) ? bitOf(v as boolean) : v;
}

export function numberOfHalf(bits: u16): number {
  "use inline";
  const exponent = (bits >> 10) & 31;
  const fraction = bits & 1023;
  if (exponent === 31) return fraction !== 0 ? NaN : bits < 0x8000 ? Infinity : -Infinity;
  const size = exponent === 0 ? fraction / 16777216 : floatOf32(((exponent + 112) << 23) | (fraction << 13));
  return bits < 0x8000 ? size : -size;
}

export function halfOf(x: number): u16 {
  "use inline";
  if (x !== x) return 0x7e00;
  const sign = int(bitsOf(x) >> 63n) << 15;
  const size = Math.abs(x);
  if (size >= 65520) return sign | 0x7c00;
  // Adding a large enough power of two leaves the rounding to the processor.
  if (size < 0.00006103515625) return sign | int(bitsOf(size + 268435456) & 2047n);
  const bits = bitsOf(size);
  return sign | int(((bits + 0x1ffffffffffn + ((bits >> 42n) & 1n)) >> 42n) - 0xfc000n);
}

export function roundedToHalf(x: number): number {
  "use inline";
  const size = Math.abs(x), bits = bitsOf(x);
  if (!(size >= 0.00006103515625 && size < 65520)) return numberOfHalf(halfOf(x));
  return floatOf(wrapU64(bits + 0x1ffffffffffn + ((bits >> 42n) & 1n)) & 0xfffffc0000000000n);
}

export function clamped(x: number): u8 {
  "use inline";
  const above = x > 0 ? x : 0;
  return int(bitsOf((above < 255 ? above : 255) + 4503599627370496) & 255n);
}

export function loadElem(kind: Elem, bytes: Uint8Array, at: int): JS {
  switch (kind) {
    case Elem.I8:
      return (bytes[at] << 24) >> 24;
    case Elem.U8:
    case Elem.Clamped:
      return bytes[at];
    case Elem.I16:
      return (load16(bytes, at) << 16) >> 16;
    case Elem.U16:
      return load16(bytes, at);
    case Elem.I32:
      return load32(bytes, at) | 0;
    case Elem.U32:
      return load32(bytes, at);
    case Elem.F16:
      return numberOfHalf(load16(bytes, at));
    case Elem.F32:
      return floatOf32(load32(bytes, at));
    case Elem.F64:
      return floatOf(load64(bytes, at));
    case Elem.I64:
      return bigFromI64(load64(bytes, at));
    case Elem.U64:
      return bigFromU64(load64(bytes, at));
  }
}

/** `value` is a number or a `JSBigInt`, whichever the kind holds. */
export function storeElem(kind: Elem, bytes: Uint8Array, at: int, value: JS): void {
  if (typeof value !== "number") return store64(bytes, at, (value as JSBigInt).low64());
  switch (kind) {
    case Elem.Clamped:
      bytes[at] = clamped(value);
      return;
    case Elem.I16:
    case Elem.U16:
      return store16(bytes, at, value & 0xffff);
    case Elem.I32:
    case Elem.U32:
      return store32(bytes, at, value >>> 0);
    case Elem.F16:
      return store16(bytes, at, halfOf(value));
    case Elem.F32:
      return store32(bytes, at, bitsOf32(Math.fround(value)));
    case Elem.F64:
      return store64(bytes, at, bitsOf(value));
    default:
      bytes[at] = value;
  }
}

/** What `storeElem` would store. */
export function bitsOfElem(kind: Elem, value: JS): u64 {
  if (typeof value !== "number") return (value as JSBigInt).low64();
  if (kind === Elem.Clamped) return u64(clamped(value));
  if (kind <= Elem.U32) return u64(kind <= Elem.U8 ? value & 255 : kind <= Elem.U16 ? value & 0xffff : value >>> 0);
  return kind === Elem.F64 ? bitsOf(value) : u64(kind === Elem.F32 ? bitsOf32(Math.fround(value)) : halfOf(value));
}

function rareAt(a: TypedArray, i: int): JS {
  "use inline";
  noteUnusual();
  return isSpecialized() && a.quick > 0 && (i < 0 || i >= a.quick) ? undefined : a.slowAt(i);
}

function rarePut(a: TypedArray, i: int, value: JS, strict: boolean): void {
  "use inline";
  noteUnusual();
  a.slowPut(i, value, strict);
}

function lasting(block: Block): Block {
  "use inline";
  if (isProfiled() && isClear(promises.broken, MOVED)) staysPut(block);
  return block;
}

function countIn(bytes: Uint8Array, size: Int<1, 8>): Int<0, 0x7fff0000> {
  "use inline";
  return Math.trunc(Math.min(bytes.length, MOST_QUICK) / size);
}

/** A copy looks at its own part of the block, so that one test is enough. */
function reach<T>(a: TypedArray, i: int, size: Int<1, 8>, use: (bytes: Uint8Array, at: int) => T, otherwise: () => T): T {
  "use inline";
  if (isSpecialized()) {
    const isPart = meetsParts(a);
    const all = lasting(isPart ? a.block : a.whole).bytes;
    if (isPart && (a.offset > a.quickEnd || a.quickEnd > all.length)) return otherwise();
    const bytes = isPart ? all.subarray(a.offset, a.quickEnd) : all;
    return isInside(i, forLater(countIn(bytes, size))) ? use(bytes, i * size) : otherwise();
  }
  const bytes = a.block.bytes;
  if (!isInside(i, a.quick)) return otherwise();
  const at = a.offset + i * size;
  return at + size <= bytes.length ? use(bytes, at) : otherwise();
}

function read(a: TypedArray, i: int, size: Int<1, 8>, load: (bytes: Uint8Array, at: int) => JS): JS {
  "use inline";
  return reach<JS>(a, i, size, load, () => rareAt(a, i));
}

function write(a: TypedArray, i: int, size: Int<1, 8>, value: JS, strict: boolean, store: (bytes: Uint8Array, at: int) => void): void {
  "use inline";
  reach<void>(a, i, size, store, () => rarePut(a, i, value, strict));
}

function putWhole(a: TypedArray, i: int, size: Int<1, 8>, given: JS, strict: boolean, store: (bytes: Uint8Array, at: int, bits: i32) => void): void {
  "use inline";
  const value = asNumber(given);
  if (heldAsInt32(value)) write(a, i, size, value, strict, (bytes, at) => store(bytes, at, value));
  else if (typeof value === "number" && (size === 4 || isSpecialized())) write(a, i, size, value, strict, (bytes, at) => store(bytes, at, value | 0));
  else rarePut(a, i, value, strict);
}

function put8(a: TypedArray, i: int, value: JS, strict: boolean): void {
  "use inline";
  putWhole(a, i, 1, value, strict, (bytes, at, bits) => void (bytes[at] = bits));
}

function put16(a: TypedArray, i: int, value: JS, strict: boolean): void {
  "use inline";
  putWhole(a, i, 2, value, strict, (bytes, at, bits) => store16(bytes, at, bits & 0xffff));
}

function put32(a: TypedArray, i: int, value: JS, strict: boolean): void {
  "use inline";
  putWhole(a, i, 4, value, strict, (bytes, at, bits) => store32(bytes, at, bits >>> 0));
}

export class Int8Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 1, (bytes, at) => (bytes[at] << 24) >> 24);
  }

  put(i: int, value: JS, strict: boolean): void {
    "use inline";
    put8(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 1);
  }
}

export class Uint8Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 1, (bytes, at) => bytes[at]);
  }

  put(i: int, value: JS, strict: boolean): void {
    "use inline";
    put8(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 1);
  }
}

export class ClampedElements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 1, (bytes, at) => bytes[at]);
  }

  put(i: int, given: JS, strict: boolean): void {
    "use inline";
    const value = asNumber(given);
    if (heldAsInt32(value)) write(this, i, 1, value, strict, (bytes, at) => void (bytes[at] = Math.min(Math.max(value, 0), 255)));
    else if (isSpecialized() && typeof value === "number") write(this, i, 1, value, strict, (bytes, at) => void (bytes[at] = clamped(value)));
    else rarePut(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 1);
  }
}

export class Int16Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 2, (bytes, at) => (load16(bytes, at) << 16) >> 16);
  }

  put(i: int, value: JS, strict: boolean): void {
    "use inline";
    put16(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 2);
  }
}

export class Uint16Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 2, (bytes, at) => load16(bytes, at));
  }

  put(i: int, value: JS, strict: boolean): void {
    "use inline";
    put16(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 2);
  }
}

export class Int32Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 4, (bytes, at) => load32(bytes, at) | 0);
  }

  put(i: int, value: JS, strict: boolean): void {
    "use inline";
    put32(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 4);
  }
}

export class Uint32Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 4, (bytes, at) => load32(bytes, at));
  }

  put(i: int, value: JS, strict: boolean): void {
    "use inline";
    put32(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 4);
  }
}

export class Float32Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 4, (bytes, at) => numberOf(+rawOf32(load32(bytes, at))));
  }

  put(i: int, given: JS, strict: boolean): void {
    "use inline";
    const value = asNumber(given);
    if (typeof value === "number") write(this, i, 4, value, strict, (bytes, at) => store32(bytes, at, bitsOf32(Math.fround(value))));
    else rarePut(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 4);
  }
}

export class Float64Elements extends TypedArray {
  at(i: int): JS {
    "use inline";
    return read(this, i, 8, (bytes, at) => numberOf(rawOf(load64(bytes, at))));
  }

  put(i: int, given: JS, strict: boolean): void {
    "use inline";
    const value = asNumber(given);
    if (typeof value === "number") write(this, i, 8, value, strict, (bytes, at) => store64(bytes, at, bitsOf(value)));
    else rarePut(this, i, value, strict);
  }

  wholeLength(): Size {
    "use inline";
    return countIn(lasting(this.whole).bytes, 8);
  }
}

function isOfKind(o: JS, kind: Elem): o is TypedArray {
  "use inline";
  if (kind === Elem.I8) return o instanceof Int8Elements;
  if (kind === Elem.U8) return o instanceof Uint8Elements;
  if (kind === Elem.Clamped) return o instanceof ClampedElements;
  if (kind === Elem.I16) return o instanceof Int16Elements;
  if (kind === Elem.U16) return o instanceof Uint16Elements;
  if (kind === Elem.I32) return o instanceof Int32Elements;
  if (kind === Elem.U32) return o instanceof Uint32Elements;
  return kind === Elem.F32 ? o instanceof Float32Elements : o instanceof Float64Elements;
}

/** For general copies. */
export function getExpected(o: JS, k: JS, kind: Elem): JS {
  "use inline";
  if (isOfKind(o, kind) && isInt32(k)) {
    const bytes = o.whole.bytes;
    if (isInside(k, countIn(bytes, sizeOfElem(kind)))) {
      if (kind === Elem.I8) return (bytes[k] << 24) >> 24;
      if (kind <= Elem.Clamped) return bytes[k];
      if (kind === Elem.I16) return (load16(bytes, k * 2) << 16) >> 16;
      if (kind === Elem.U16) return load16(bytes, k * 2);
      if (kind === Elem.I32) return load32(bytes, k * 4) | 0;
      if (kind === Elem.U32) return load32(bytes, k * 4);
      return numberOf(kind === Elem.F32 ? +rawOf32(load32(bytes, k * 4)) : rawOf(load64(bytes, k * 8)));
    }
  }
  rarely();
  return getAnyElem(o, k);
}

function putBits(o: TypedArray, k: i32, bits: i32, kind: Elem): boolean {
  "use inline";
  const bytes = o.whole.bytes;
  if (!isInside(k, countIn(bytes, sizeOfElem(kind)))) return false;
  if (kind <= Elem.Clamped) bytes[k] = bits;
  else if (kind <= Elem.U16) store16(bytes, k * 2, bits & 0xffff);
  else store32(bytes, k * 4, bits >>> 0);
  return true;
}

function putDouble(o: TypedArray, k: i32, x: number): boolean {
  "use inline";
  const bytes = o.whole.bytes;
  if (!isInside(k, countIn(bytes, 8))) return false;
  store64(bytes, k * 8, bitsOf(x));
  return true;
}

export function setExpected(o: JS, k: JS, value: JS, strict: boolean, kind: Elem): void {
  "use inline";
  if (isOfKind(o, kind) && isInt32(k)) {
    if (kind >= Elem.F32) {
      if (typeof value === "number" && (kind === Elem.F64 ? putDouble(o, k, value) : putBits(o, k, bitsOf32(Math.fround(value)) | 0, kind))) return;
    } else if (heldAsInt32(value)) {
      if (putBits(o, k, kind === Elem.Clamped ? Math.min(Math.max(value, 0), 255) : value, kind)) return;
    }
  }
  rarely();
  setAnyElem(o, k, value, strict);
}

export function lengthExpected(o: JS, c: Cache, kind: Elem): JS {
  "use inline";
  if (isOfKind(o, kind) && o.ownShape.typedEpoch === epochs.protos) {
    const count = countIn(o.whole.bytes, sizeOfElem(kind));
    if (count > 0) return count;
  }
  rarely();
  return getAnyLength(o, c);
}

/** `a.at(i)` without a call. */
export function getElement(a: TypedArray, i: u32): JS {
  "use inline";
  if (a instanceof Uint8Elements) return a.at(i);
  if (a instanceof Int32Elements) return a.at(i);
  if (a instanceof Float64Elements) return a.at(i);
  if (a instanceof Uint32Elements) return a.at(i);
  if (a instanceof Uint16Elements) return a.at(i);
  if (a instanceof Float32Elements) return a.at(i);
  if (a instanceof Int16Elements) return a.at(i);
  if (a instanceof Int8Elements) return a.at(i);
  if (a instanceof ClampedElements) return a.at(i);
  return a.slowAt(i);
}

export function setElement(a: TypedArray, i: u32, value: JS, strict: boolean): void {
  "use inline";
  if (a instanceof Uint8Elements) return a.put(i, value, strict);
  if (a instanceof Int32Elements) return a.put(i, value, strict);
  if (a instanceof Float64Elements) return a.put(i, value, strict);
  if (a instanceof Uint32Elements) return a.put(i, value, strict);
  if (a instanceof Uint16Elements) return a.put(i, value, strict);
  if (a instanceof Float32Elements) return a.put(i, value, strict);
  if (a instanceof Int16Elements) return a.put(i, value, strict);
  if (a instanceof Int8Elements) return a.put(i, value, strict);
  if (a instanceof ClampedElements) return a.put(i, value, strict);
  a.slowPut(i, value, strict);
}

/** The first `n` elements, or undefined where there are none. */
function appendBy<T extends JS | Empty>(into: T[], bytes: Uint8Array, size: Int<1, 8>, read: (at: int) => JS): void {
  "use inline";
  const before = into.length;
  extend(into, before + Math.trunc(bytes.length / size), 0 as T);
  for (let at = 0, i = before; at + size <= bytes.length && i < into.length; at += size, i++) into[i] = read(at) as T;
}

export function appendElements<T extends JS | Empty>(into: T[], a: TypedArray, n: u32): void {
  "use hot";
  makeRoom(into, n);
  const bytes = a.bytes().subarray(0, n * a.size), before = into.length;
  if (a.kind === Elem.U8 || a.kind === Elem.Clamped) appendBy<T>(into, bytes, 1, at => bytes[at]);
  else if (a.kind === Elem.U16) appendBy<T>(into, bytes, 2, at => load16(bytes, at));
  else if (a.kind === Elem.I32) appendBy<T>(into, bytes, 4, at => load32(bytes, at) | 0);
  else if (a.kind === Elem.U32) appendBy<T>(into, bytes, 4, at => load32(bytes, at));
  else if (a.kind === Elem.F32) appendBy<T>(into, bytes, 4, at => floatOf32(load32(bytes, at)));
  else if (a.kind === Elem.F64) appendBy<T>(into, bytes, 8, at => floatOf(load64(bytes, at)));
  for (let i = into.length - before; i < n; i++) into.push(getElement(a, i) as T);
}

export function newView(kind: Elem, shape: Shape, block: Block, holder: BufferObject | Realm, offset: Size, bytes: SizeOrAll): TypedArray {
  "use open";
  switch (kind) {
    case Elem.I8:
      return new Int8Elements(shape, block, holder, offset, bytes, kind);
    case Elem.U8:
      return new Uint8Elements(shape, block, holder, offset, bytes, kind);
    case Elem.Clamped:
      return new ClampedElements(shape, block, holder, offset, bytes, kind);
    case Elem.I16:
      return new Int16Elements(shape, block, holder, offset, bytes, kind);
    case Elem.U16:
      return new Uint16Elements(shape, block, holder, offset, bytes, kind);
    case Elem.I32:
      return new Int32Elements(shape, block, holder, offset, bytes, kind);
    case Elem.U32:
      return new Uint32Elements(shape, block, holder, offset, bytes, kind);
    case Elem.F32:
      return new Float32Elements(shape, block, holder, offset, bytes, kind);
    case Elem.F64:
      return new Float64Elements(shape, block, holder, offset, bytes, kind);
    default:
      return new TypedArray(shape, block, holder, offset, bytes, kind);
  }
}

/** With a buffer of its own. */
export function newTypedArray(kind: Elem, shape: Shape, length: int): TypedArray {
  "use open";
  const bytes = length >= 0 && length <= 8192 ? length * sizeOfElem(kind) : byteCount(Number(length) * sizeOfElem(kind));
  return newView(kind, shape, newBlock(bytes), realm, 0, bytes);
}

export function newBytes(block: Block): TypedArray {
  return newView(Elem.U8, realm.typedShapes[Elem.U8], block, realm, 0, block.byteLength);
}

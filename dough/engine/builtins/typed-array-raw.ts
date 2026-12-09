"use dough";
// What can be done to the elements of a typed array by their bits. None of it runs code.
import { bitsOf, bitsOf32, EMPTY, floatOf, floatOf32, int, isInt32, load16, load32, load64, store16, store32, store64, wrapU64 } from "dough";
import { and, as16, as32, as64, as8, clz64, ctz64, eq, load, or, splat64, store, topBits, u64, widest } from "dough";
import type { Cpu } from "dough";
import { bitsOfElem, clamped, Elem, epochs, halfOf, isPacked, JSArray, JSBigInt, numberOfHalf, sameValueZero, sizeOfElem, TypedArray } from "../index.ts";
import type { JS } from "../index.ts";

export function isFloat(kind: Elem): boolean {
  return kind >= Elem.F16 && kind <= Elem.F64;
}

export function isSigned(kind: Elem): boolean {
  return kind === Elem.I8 || kind === Elem.I16 || kind === Elem.I32 || kind === Elem.I64 || isFloat(kind);
}

function fillMost(bytes: Uint8Array, pattern: u64): int {
  return widest<int>(d => {
    const all = as8(splat64(d, pattern));
    let at = 0;
    for (; at + d.bytes <= bytes.length; at += d.bytes) store(bytes, at, all);
    return at;
  });
}

/** `value` is what `convert` made. */
export function fillElements(a: TypedArray, value: JS, from: int, to: int): void {
  let pattern = wrapU64(bitsOfElem(a.kind, value) * copiesFor(a.size));
  const part = a.bytes().subarray(from * a.size, to * a.size);
  let at = part.length < 128 ? 0 : fillMost(part, pattern);
  for (; at + 8 <= part.length; at += 8) store64(part, at, pattern);
  for (; at < part.length; at++, pattern >>= 8n) part[at] = int(pattern & 255n);
}

function reverseBy(bytes: Uint8Array, size: Int<1, 8>, exchange: (i: int, j: int) => void): void {
  "use inline";
  for (let i = 0, j = bytes.length - size; i < j; i += size, j -= size) exchange(i, j);
}

export function reverseElements(a: TypedArray): void {
  const bytes = a.bytes();
  if (a.size === 1) {
    reverseBy(bytes, 1, (i, j) => {
      const x = bytes[i];
      bytes[i] = bytes[j];
      bytes[j] = x;
    });
  } else if (a.size === 2) {
    reverseBy(bytes, 2, (i, j) => {
      const x = load16(bytes, i);
      store16(bytes, i, load16(bytes, j));
      store16(bytes, j, x);
    });
  } else if (a.size === 4) {
    reverseBy(bytes, 4, (i, j) => {
      const x = load32(bytes, i);
      store32(bytes, i, load32(bytes, j));
      store32(bytes, j, x);
    });
  } else {
    reverseBy(bytes, 8, (i, j) => {
      const x = load64(bytes, i);
      store64(bytes, i, load64(bytes, j));
      store64(bytes, j, x);
    });
  }
}

// ── searching ──

function scan(bytes: Uint8Array, size: Int<1, 8>, backwards: boolean, matches: (at: int) => boolean): int {
  "use inline";
  if (backwards) {
    for (let at = bytes.length - size; at >= 0; at -= size) if (matches(at)) return Math.trunc(at / size);
    return -1;
  }
  for (let at = 0; at + size <= bytes.length; at += size) if (matches(at)) return Math.trunc(at / size);
  return -1;
}

function copiesFor(size: int): u64 {
  return size === 1 ? 0x0101010101010101n : size === 2 ? 0x0001000100010001n : size === 4 ? 0x0000000100000001n : 1n;
}

function lengthBefore<W extends Width>(d: Cpu<W>, length: int, backwards: boolean, same: (at: int) => U8<W>): int {
  "use inline";
  const [one, four] = [d.bytes, 4 * d.bytes];
  let at = 0;
  for (; at + four <= length; at += four) {
    const from = backwards ? length - four - at : at;
    if (topBits(or(or(same(from), same(from + one)), or(same(from + 2 * one), same(from + 3 * one)))) !== 0n) break;
  }
  for (; at + one <= length; at += one) {
    const found = topBits(same(backwards ? length - one - at : at));
    if (found !== 0n) return at + (backwards ? one - 64 + clz64(found) : ctz64(found));
  }
  return at;
}

/** How many bytes it starts or ends with in which no element has these bits where the mask is set. */
function lengthWithout(bytes: Uint8Array, size: int, backwards: boolean, bits: u64, mask: u64): int {
  return widest<int>(d => {
    const wanted = as8(splat64(d, wrapU64(bits * copiesFor(size))));
    const kept = as8(splat64(d, wrapU64(mask * copiesFor(size))));
    if (size === 1) return lengthBefore(d, bytes.length, backwards, at => eq(load(d, bytes, at), wanted));
    if (size === 2) return lengthBefore(d, bytes.length, backwards, at => as8(eq(as16(load(d, bytes, at)), as16(wanted))));
    if (size === 4) return lengthBefore(d, bytes.length, backwards, at => as8(eq(as32(and(load(d, bytes, at), kept)), as32(wanted))));
    return lengthBefore(d, bytes.length, backwards, at => as8(eq(as64(and(load(d, bytes, at), kept)), as64(wanted))));
  });
}

function scanFor(bytes: Uint8Array, size: Int<1, 8>, backwards: boolean, bits: u64, mask: u64, matches: (rest: Uint8Array, at: int) => boolean): int {
  "use inline";
  if (bytes.length <= 12 * size) return scan(bytes, size, backwards, at => matches(bytes, at));
  const skipped = lengthWithout(bytes, size, backwards, bits, mask);
  const rest = backwards ? bytes.subarray(0, bytes.length - skipped) : bytes.subarray(skipped);
  const found = scan(rest, size, backwards, at => matches(rest, at));
  return found < 0 || backwards ? found : found + Math.trunc(skipped / size);
}

function searchFloats(kind: Elem, bytes: Uint8Array, x: number, backwards: boolean): int {
  if (kind === Elem.F16) return scan(bytes, 2, backwards, at => sameValueZero(numberOfHalf(load16(bytes, at)), x));
  if (x !== x && kind === Elem.F32) return scan(bytes, 4, backwards, at => (load32(bytes, at) & 0x7fffffff) > 0x7f800000);
  if (x !== x) return scan(bytes, 8, backwards, at => isNaN(floatOf(load64(bytes, at))));
  const mask = x === 0 ? 0x7fffffffffffffffn : 0xffffffffffffffffn;
  const bits = bitsOf(x) & mask;
  if (kind === Elem.F64) return scanFor(bytes, 8, backwards, bits, mask, (rest, at) => (load64(rest, at) & mask) === bits);
  const single = Math.fround(x);
  if (single !== x) return -1;
  return scanFor(bytes, 4, backwards, u64(bitsOf32(single)) & (mask >> 32n), mask >> 32n, (rest, at) => floatOf32(load32(rest, at)) === single);
}

/** How far after `from` the first or last element before `end` lies that is the same as `value`, or NaN like it. Else -1. */
export function searchElements(a: TypedArray, value: JS, from: int, end: int, backwards: boolean): int {
  const bytes = a.bytes().subarray(from * a.size, end * a.size);
  if (isFloat(a.kind)) return searchFloats(a.kind, bytes, value as number, backwards);
  if (value instanceof JSBigInt) {
    const all = value.low64();
    const fits = value.size <= 1 && (a.kind === Elem.U64 ? !value.isNegative : value.isNegative === (all >> 63n !== 0n));
    return fits ? scanFor(bytes, 8, backwards, all, 0xffffffffffffffffn, (rest, at) => load64(rest, at) === all) : -1;
  }
  const x = value as number;
  const unused = 32 - a.size * 8;
  if (x !== (isSigned(a.kind) ? (x << unused) >> unused : (x << unused) >>> unused)) return -1;
  const byte = x & 255;
  const half = x & 0xffff;
  const word = x >>> 0;
  if (a.size === 1) return scanFor(bytes, 1, backwards, u64(byte), 0xffn, (rest, at) => rest[at] === byte);
  if (a.size === 2) return scanFor(bytes, 2, backwards, u64(half), 0xffffn, (rest, at) => load16(rest, at) === half);
  return scanFor(bytes, 4, backwards, u64(word), 0xffffffffn, (rest, at) => load32(rest, at) === word);
}

// ── from one type to another ──

const chunk = new Float64Array(512);

function readBy<T>(from: Uint8Array, size: Int<1, 8>, most: int, read: (at: int) => T, use: (i: int, x: T) => void): void {
  "use inline";
  for (let i = 0, at = 0; i < most && at + size <= from.length; i++, at += size) use(i, read(at));
}

/** Of a kind that has integers of 32 bits at most. */
function readWords(kind: Elem, from: Uint8Array, most: int, use: (i: int, x: int) => void): void {
  "use inline";
  switch (kind) {
    case Elem.I8:
      return readBy<int>(from, 1, most, at => (from[at] << 24) >> 24, use);
    case Elem.I16:
      return readBy<int>(from, 2, most, at => (load16(from, at) << 16) >> 16, use);
    case Elem.U16:
      return readBy<int>(from, 2, most, at => load16(from, at), use);
    case Elem.I32:
      return readBy<int>(from, 4, most, at => load32(from, at) | 0, use);
    case Elem.U32:
      return readBy<int>(from, 4, most, at => load32(from, at), use);
    default:
      return readBy<int>(from, 1, most, at => from[at], use);
  }
}

function readNumbers(kind: Elem, from: Uint8Array, most: int, use: (i: int, x: number) => void): void {
  "use inline";
  if (kind === Elem.F16) readBy<number>(from, 2, most, at => numberOfHalf(load16(from, at)), use);
  else if (kind === Elem.F32) readBy<number>(from, 4, most, at => floatOf32(load32(from, at)), use);
  else if (kind === Elem.F64) readBy<number>(from, 8, most, at => floatOf(load64(from, at)), use);
  else readWords(kind, from, most, use);
}

function cutWords(kind: Elem, from: Uint8Array, size: int, to: Uint8Array): void {
  if (size === 4) readWords(kind, from, to.length >> 2, (i, x) => store32(to, i * 4, x >>> 0));
  else if (size === 2) readWords(kind, from, to.length >> 1, (i, x) => store16(to, i * 2, x & 0xffff));
  else readWords(kind, from, to.length, (i, x) => void (to[i] = x));
}

function writeBy(to: Uint8Array, size: Int<1, 8>, write: (at: int, x: number) => void): void {
  "use inline";
  for (let i = 0, at = 0; i < chunk.length && at + size <= to.length; i++, at += size) write(at, chunk[i]);
}

function writeChunk(kind: Elem, to: Uint8Array): void {
  switch (kind) {
    case Elem.Clamped:
      return writeBy(to, 1, (at, x) => void (to[at] = clamped(x)));
    case Elem.I16:
    case Elem.U16:
      return writeBy(to, 2, (at, x) => store16(to, at, x & 0xffff));
    case Elem.I32:
    case Elem.U32:
      return writeBy(to, 4, (at, x) => store32(to, at, x >>> 0));
    case Elem.F16:
      return writeBy(to, 2, (at, x) => store16(to, at, halfOf(x)));
    case Elem.F32:
      return writeBy(to, 4, (at, x) => store32(to, at, bitsOf32(Math.fround(x))));
    case Elem.F64:
      return writeBy(to, 8, (at, x) => store64(to, at, bitsOf(x)));
    default:
      return writeBy(to, 1, (at, x) => void (to[at] = x));
  }
}

/** `from` holds numbers of that kind. They fit in `to`, and do not overlap with it. */
export function convertElements(to: TypedArray, at: int, kind: Elem, from: Uint8Array): void {
  const size = sizeOfElem(kind);
  const target = to.bytes().subarray(at * to.size, (at + Math.trunc(from.length / size)) * to.size);
  if (target.length < 0x7fffffff && kind <= Elem.U32 && to.kind <= Elem.U32 && to.kind !== Elem.Clamped) return cutWords(kind, from, to.size, target);
  if (target.length < 0x7fffffff && to.kind === Elem.F64) return readNumbers(kind, from, target.length >> 3, (i, x) => store64(target, i * 8, bitsOf(x)));
  for (let i = 0; i * size < from.length; i += chunk.length) {
    readNumbers(kind, from.subarray(i * size), chunk.length, (k, x) => void (chunk[k] = x));
    writeChunk(to.kind, target.subarray(i * to.size));
  }
}

const isNothing = (v: JS | Empty): boolean => v === undefined || (v === EMPTY && !epochs.indexedProtos);

function putWords(to: Uint8Array, values: (JS | Empty)[]): int {
  let done = 0;
  for (; done < values.length; done++) {
    const v = values[done];
    if (isInt32(v)) store32(to, done * 4, v >>> 0);
    else if (typeof v === "number") store32(to, done * 4, v >>> 0);
    else if (isNothing(v)) store32(to, done * 4, 0);
    else break;
  }
  return done;
}

function putSmall(to: Uint8Array, values: (JS | Empty)[], areBytes: boolean): int {
  "use inline";
  let done = 0;
  for (; done < values.length; done++) {
    const v = values[done];
    if (!isInt32(v)) break;
    if (areBytes) to[done] = v & 255;
    else store16(to, done * 2, v & 0xffff);
  }
  return done;
}

function putReals(to: Uint8Array, values: (JS | Empty)[], areSingles: boolean): int {
  "use inline";
  let done = 0;
  for (; done < values.length; done++) {
    const it = values[done], v = typeof it !== "number" && isNothing(it) ? NaN : it;
    if (typeof v !== "number") break;
    if (areSingles) store32(to, done * 4, bitsOf32(Math.fround(v)));
    else store64(to, done * 8, bitsOf(v));
  }
  return done;
}

function putDoubles(to: TypedArray, target: Uint8Array, values: number[]): int {
  if (to.kind === Elem.F64) for (let i = 0; i < values.length; i++) store64(target, i * 8, bitsOf(values[i]));
  for (let done = 0; to.kind !== Elem.F64 && done < values.length; done += chunk.length) {
    const n = Math.min(values.length - done, chunk.length);
    for (let i = 0; i < n; i++) chunk[i] = values[done + i];
    writeChunk(to.kind, target.subarray(done * to.size, (done + n) * to.size));
  }
  return values.length;
}

/** Those that `from` starts with. There is room for all. Returns how many they are. */
export function putNumbers(to: TypedArray, at: int, from: JSArray): int {
  if (to.holdsBigInts) return 0;
  const target = to.bytes(), values = from.elems;
  if (isPacked(from)) return putDoubles(to, target.subarray(at * to.size), from.doubles);
  if (to.kind === Elem.I32 || to.kind === Elem.U32) return putWords(target.subarray(at * 4), values);
  if (to.kind === Elem.F64) return putReals(target.subarray(at * 8), values, false);
  if (to.kind === Elem.F32) return putReals(target.subarray(at * 4), values, true);
  let done = 0;
  if (to.kind === Elem.U8 || to.kind === Elem.I8) done = putSmall(target.subarray(at), values, true);
  if (to.kind === Elem.U16 || to.kind === Elem.I16) done = putSmall(target.subarray(at * 2), values, false);
  for (let n = chunk.length; n === chunk.length && done < values.length; done += n) {
    for (n = 0; n < chunk.length && done + n < values.length; n++) {
      const v = values[done + n];
      if (typeof v === "number") chunk[n] = v;
      else if (isNothing(v)) chunk[n] = NaN;
      else break;
    }
    writeChunk(to.kind, target.subarray((at + done) * to.size, (at + done + n) * to.size));
  }
  return done;
}

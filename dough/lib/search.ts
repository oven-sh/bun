import { indexOfByte, indexOfUnit, lastPairIn, pairIn, stopIn } from "../bun/simd/scan.ts";
import { $bytesOf, $bytesOfUnits, $ctz64, $fixedSame } from "./primitives.ts";
import { as16, as8, Cpu, equalBits, isZero, load, loadPart, sameBits, simd128, simd512, splat16, splat8, widenLow8, xor } from "./simd.ts";

export function $hasByte(bytes: Uint8Array, b: u8): boolean {
  const wanted = splat8(simd128(), b);
  for (let i = 0; i + 16 < bytes.length; i += 16) if (equalBits(load(simd128(), bytes, i), wanted) !== 0n) return true;
  if (bytes.length >= 16) return equalBits(load(simd128(), bytes, bytes.length - 16), wanted) !== 0n;
  for (const x of bytes) if (x === b) return true;
  return false;
}

function byteIn(bytes: Uint8Array, from: int, to: int, unit: u8): int {
  "use noinline";
  return indexOfByte(bytes.subarray(0, to), unit, from);
}

export function $findByte(s: Str8, from: int, to: int, unit: u8): int {
  "use inline";
  const bytes = $bytesOf(s.chars), d = simd128();
  check(to <= bytes.length);
  if (from < 0 || from >= to) return -1;
  if (from + 16 <= to) {
    const near = equalBits(load(d, bytes, from), splat8(d, unit));
    return near !== 0n ? from + $ctz64(near) : byteIn(bytes, from + 16, to, unit);
  }
  const at = from + $ctz64(equalBits(loadPart(d, bytes, from, to - from), splat8(d, unit)));
  return at < to ? at : -1;
}

function findBytes(s: Str8, from: int, to: int, what: Str8, start: int, count: int): int {
  const first = what.chars[start];
  if (count === 1) return $findByte(s, from, to, first);
  let apart = count - 1;
  while (apart > 1 && what.chars[start + apart] === first) apart--;
  const fits = (at: int): boolean => count === 2 || $fixedSame(s.chars, at, what.chars, start, count);
  return pairIn($bytesOf(s.chars), 1, from, to - count + 1, first, what.chars[start + apart], apart, fits);
}

export function $findUnit(s: Str16, from: int, to: int, unit: u16): int {
  return indexOfUnit($bytesOfUnits(s.chars).subarray(0, to * 2), 2, unit, from * 2) >> 1;
}

/** `at`: of the sixteen bytes */
function sameFrom(at: int, x: U8<128>, y: U8<128>): int {
  "use inline";
  return (at + $ctz64(equalBits(x, y) ^ 0x1ffffn)) >> 1;
}

function sameInWide(a: Uint8Array, b: Uint8Array): int {
  "use inline";
  const d = simd128();
  check(a.length <= b.length);
  if (a.length < 16) return Math.min(sameFrom(0, loadPart(d, a, 0, a.length), loadPart(d, b, 0, a.length)), a.length >> 1);
  let i = 0;
  while (i + 16 < a.length && equalBits(load(d, a, i), load(d, b, i)) === 0xffffn) i += 16;
  i = Math.min(i, a.length - 16);
  return sameFrom(i, load(d, a, i), load(d, b, i));
}

function sameInBoth(bytes: Uint8Array, units: Uint8Array): int {
  "use inline";
  const d = simd128(), count = bytes.length;
  check(count * 2 <= units.length);
  if (count < 8) return Math.min(sameFrom(0, as8(widenLow8(loadPart(d, bytes, 0, count))), loadPart(d, units, 0, count * 2)), count);
  let i = 0;
  while (i + 8 < count && equalBits($widened(load64(bytes, i)), load(d, units, i * 2)) === 0xffffn) i += 8;
  i = Math.min(i, count - 8);
  return sameFrom(i * 2, $widened(load64(bytes, i)), load(d, units, i * 2));
}

/** How many of `count` units are the same before the first difference. One of the two is wide. */
export function $sameSoFar(x: Str8 | Str16, i: int, y: Str8 | Str16, j: int, count: int): int {
  if (x instanceof Str8) return $sameSoFar(y as Str16, j, x, i, count);
  check(i >= 0 && j >= 0 && count >= 0 && i + count <= x.length && j + count <= y.length);
  const units = $bytesOfUnits(x.chars).subarray(i * 2, (i + count) * 2);
  if (y instanceof Str8) return sameInBoth($bytesOf(y.chars).subarray(j, j + count), units);
  return sameInWide(units, $bytesOfUnits(y.chars).subarray(j * 2, (j + count) * 2));
}

function findUnits(s: Str16, from: int, to: int, what: Str8 | Str16, start: int, count: int): int {
  if (count === 1) return $findUnit(s, from, to, $unitAt(what, start));
  const fits = (at: int): boolean => count === 2 || $matches(s, at >> 1, what, start, count);
  return pairIn($bytesOfUnits(s.chars), 2, from * 2, (to - count + 1) * 2, $unitAt(what, start), $unitAt(what, start + count - 1), (count - 1) * 2, fits) >> 1;
}

function findInFew<W>(d: Cpu<W>, all: Uint8Array, what: Uint8Array, unit: Int<1, 2>, from: int, has: (x: U8<W>, at: int) => u64): int {
  "use inline";
  const count = what.length;
  if (from * unit + count > all.length) return -1;
  check(from >= 0 && count >= unit && all.length <= d.bytes);
  const x = loadPart(d, all, 0, all.length), wanted = loadPart(d, what, 0, count);
  const places = has(x, 0) & (has(x, count - unit) >> u64(((count >> (unit - 1)) - 1) & 63));
  for (let bits = places & wrapU64(0xffffffffffffffffn << u64(from & 63)); bits !== 0n; bits &= bits - 1n) {
    const at = $ctz64(bits) * unit;
    if (at + count > all.length) return -1;
    if (isZero(xor(loadPart(d, all, at, count), wanted))) return $ctz64(bits);
  }
  return -1;
}

/** Up to a vector. */
export function $findInFewBytes<W>(d: Cpu<W>, s: Str8, what: Str8, from: int): int {
  const bytes = $bytesOf(what.chars);
  return findInFew(d, $bytesOf(s.chars), bytes, 1, from, (x, at) => equalBits(x, splat8(d, bytes[at])));
}

/** More than one vector and up to two. What is looked for fits one. */
export function $findInSomeBytes(d: Cpu<256>, s: Str8, what: Str8, from: int): int {
  const all = $bytesOf(s.chars), bytes = $bytesOf(what.chars), count = bytes.length;
  check(from >= 0 && count >= 1 && count <= 32 && all.length > 32 && all.length <= 64);
  const x = load(d, all, 0), y = load(d, all, all.length - 32), wanted = loadPart(d, bytes, 0, count);
  const has = (unit: u8): u64 => equalBits(x, splat8(d, unit)) | wrapU64(equalBits(y, splat8(d, unit)) << u64((all.length - 32) & 63));
  const places = has(bytes[0]) & (has(bytes[count - 1]) >> u64((count - 1) & 63));
  for (let bits = from < 64 ? places & wrapU64(0xffffffffffffffffn << u64(from & 63)) : 0n; bits !== 0n; bits &= bits - 1n) {
    if (isZero(xor(loadPart(d, all, $ctz64(bits), count), wanted))) return $ctz64(bits);
  }
  return -1;
}

export function $findInFewUnits(d: Cpu<512>, s: Str16, what: Str16, from: int): int {
  const bytes = $bytesOfUnits(what.chars);
  return findInFew(d, $bytesOfUnits(s.chars), bytes, 2, from, (x, at) => sameBits(d, as16(x), splat16(d, load16(bytes, at))));
}

/** A vector at a time. What is looked for fits one. `has` gives a bit for each unit. */
function findInTurn(d: Cpu<512>, all: Uint8Array, what: Uint8Array, unit: Int<1, 2>, has: (x: u8x64, at: int) => u64): int {
  "use inline";
  const count = what.length;
  check(count >= unit && count <= 64);
  const wanted = loadPart(d, what, 0, count), firsts = all.subarray(0, all.length - count + unit), lasts = all.subarray(count - unit);
  for (let i = 0; i + count <= all.length; i += 64) {
    const x = loadPart(d, firsts, i, Math.min(firsts.length - i, 64)), y = loadPart(d, lasts, i, Math.min(lasts.length - i, 64));
    for (let bits = has(x, 0) & has(y, count - unit); bits !== 0n; bits &= bits - 1n) {
      const at = i + $ctz64(bits) * unit;
      if (at + count > all.length) return -1;
      if (isZero(xor(loadPart(d, all, at, count), wanted))) return at;
    }
  }
  return -1;
}

function bytesInTurn(d: Cpu<512>, all: Uint8Array, what: Uint8Array): int {
  return findInTurn(d, all, what, 1, (x, at) => equalBits(x, splat8(d, what[at])));
}

function unitsInTurn(d: Cpu<512>, all: Uint8Array, what: Uint8Array): int {
  return findInTurn(d, all, what, 2, (x, at) => sameBits(d, as16(x), splat16(d, load16(what, at)))) >> 1;
}

/** The first place in `from..to` that has the `count` units of `what` from `start` on, of which there is at least one. */
export function $find(s: Str8 | Str16, from: int, to: int, what: Str8 | Str16, start: int, count: int): int {
  const d = count > 1 && count <= 32 && to - from <= 512 ? simd512() : null;
  if (d !== null && s instanceof Str8 && what instanceof Str8) {
    const at = bytesInTurn(d, $bytesOf(s.chars).subarray(from, to), $bytesOf(what.chars).subarray(start, start + count));
    return at < 0 ? -1 : from + at;
  }
  if (d !== null && s instanceof Str16 && what instanceof Str16) {
    const at = unitsInTurn(d, $bytesOfUnits(s.chars).subarray(from * 2, to * 2), $bytesOfUnits(what.chars).subarray(start * 2, (start + count) * 2));
    return at < 0 ? -1 : from + at;
  }
  if (s instanceof Str16) return findUnits(s, from, to, what, start, count);
  if (what instanceof Str8) return findBytes(s, from, to, what, start, count);
  return $hasWide(what, start, count) ? -1 : findBytes(s, from, to, $copyOf(what, start, count) as Str8, 0, count);
}

/** The last such place that is in `from..last`. There is room for `what` at `last`. */
export function $findLast(s: Str8 | Str16, from: int, last: int, what: Str8 | Str16, start: int, count: int): int {
  const first = $unitAt(what, start);
  const end = $unitAt(what, start + count - 1);
  if (s instanceof Str8) return (first | end) > 255 ? -1 : lastPairIn($bytesOf(s.chars), 1, from, last + 1, first, end, count - 1, at => count === 1 || $matches(s, at, what, start, count));
  return lastPairIn($bytesOfUnits(s.chars), 2, from * 2, last * 2 + 2, first, end, (count - 1) * 2, at => count === 1 || $matches(s, at >> 1, what, start, count)) >> 1;
}

export function findStop<S>(s: S, from: u32, to: u32, a: u8, b: u8, least: u8): u32 {
  "use inline";
  if (s instanceof Str8) return stopIn($bytesOf(s.chars), 1, from, to, a, b, least);
  return stopIn($bytesOfUnits(s.chars), 2, from * 2, to * 2, a, b, least) >>> 1;
}

export function findStopByte(bytes: Uint8Array, from: int, a: u8, b: u8, least: u8): int {
  "use inline";
  return stopIn(bytes, 1, from, bytes.length, a, b, least);
}

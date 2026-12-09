"use dough";
// Where something is in bytes. `unit` is how many of them make a code unit. All places count in bytes.
import { and, as16, as8, check, clz64, ctz64, eq, equalBits, isZero, load, load16, load32, load64, min8, or, simd128, splat16, splat8, store, topBits, u64, wideFor, xor } from "dough";
import { lessBits, toAligned, withAvx3 } from "dough";
import type { Cpu } from "dough";

function splat<W extends Width>(d: Cpu<W>, unit: u8, c: u16): U8<W> {
  "use inline";
  return unit === 1 ? splat8(d, c & 255) : as8(splat16(d, c));
}

function same<W extends Width>(unit: u8, a: U8<W>, b: U8<W>): U8<W> {
  "use inline";
  return unit === 1 ? eq(a, b) : as8(eq(as16(a), as16(b)));
}

function unitAt(bytes: Uint8Array, unit: u8, at: int): u16 {
  "use inline";
  return unit === 1 ? bytes[at] : load16(bytes, at);
}

/** The first place from `from` on for which `found` has a bit, or where less than a vector is left before `to`. */
export function skip<W extends Width>(d: Cpu<W>, from: int, to: int, found: (at: int) => U8<W>): int {
  "use inline";
  const n = d.bytes;
  let i = from;
  while (i + 4 * n <= to && topBits(or(or(found(i), found(i + n)), or(found(i + 2 * n), found(i + 3 * n)))) === 0n) i += 4 * n;
  for (; i + n <= to; i += n) {
    const bits = topBits(found(i));
    if (bits !== 0n) return i + ctz64(bits);
  }
  return i;
}

function stops<W extends Width>(d: Cpu<W>, v: U8<W>, unit: u8, a: u8, b: u8, least: u8): U8<W> {
  "use inline";
  const low = same(unit, min8(v, splat(d, unit, (least - 1) & 255)), v);
  return or(or(same(unit, v, splat(d, unit, a)), same(unit, v, splat(d, unit, b))), low);
}

/** For each quote, backslash or control character. */
export function specialBits<W extends Width>(d: Cpu<W>, v: U8<W>): u64 {
  "use inline";
  const late = withAvx3(d);
  const quotesAsSpaces = xor(v, splat8(d, 2));
  if (late !== null) return lessBits(late, quotesAsSpaces, splat8(d, 33)) | equalBits(v, splat8(d, 92));
  return topBits(or(eq(min8(quotesAsSpaces, splat8(d, 32)), quotesAsSpaces), eq(v, splat8(d, 92))));
}

function farStop(bytes: Uint8Array, unit: u8, from: int, to: int, a: u8, b: u8, least: u8): int {
  "use noinline";
  check(from >= 0 && to <= bytes.length);
  return wideFor(to - from, d => (unit === 1 ? skip(d, from, to, i => stops(d, load(d, bytes, i), 1, a, b, least)) : skip(d, from, to, i => stops(d, load(d, bytes, i), 2, a, b, least))));
}

/** The first unit in `from..to` that is `a`, `b`, or less than `least`, which is at least 1. Else `to`. */
export function stopIn(bytes: Uint8Array, unit: u8, from: int, to: int, a: u8, b: u8, least: u8): int {
  "use inline";
  check(from >= 0 && to <= bytes.length);
  const d = simd128();
  let i = from;
  for (; i + 16 <= to; i += 16) {
    const bits = topBits(stops(d, load(d, bytes, i), unit, a, b, least));
    if (bits !== 0n) return i + ctz64(bits);
    if (i === from + 48) i = Math.max(farStop(bytes, unit, i + 16, to, a, b, least) - 16, i);
  }
  for (; i + unit <= to; i += unit) {
    const c = unitAt(bytes, unit, i);
    if (c === a || c === b || c < least) return i;
  }
  return to;
}

function copyVectors<W extends Width>(d: Cpu<W>, bytes: Uint8Array, from: int, to: int, out: Uint8Array, at: int, most: int): int {
  "use inline";
  check(from >= 0 && at >= 0 && to <= bytes.length);
  let i = from;
  for (let o = at; i + d.bytes <= to && o + d.bytes <= out.length && i - from < most; i += d.bytes, o += d.bytes) {
    const v = load(d, bytes, i);
    store(out, o, v);
    const bits = topBits(stops(d, v, 1, 34, 92, 32));
    if (bits !== 0n) return i - from + ctz64(bits);
  }
  return i - from;
}

function copyFar(bytes: Uint8Array, from: int, to: int, out: Uint8Array, at: int): int {
  "use noinline";
  const far = wideFor(to - from, d => copyVectors(d, bytes, from, to, out, at, to));
  return far + copyVectors(simd128(), bytes, from + far, to, out, at + far, 64);
}

/** Copies what JSON does not escape, until less than 16 bytes are left on one side, and scribbles beyond. It returns how much that was. */
export function copyPlain(bytes: Uint8Array, from: int, to: int, out: Uint8Array, at: int): int {
  "use inline";
  const near = copyVectors(simd128(), bytes, from, to, out, at, 64);
  return near < 64 ? near : 64 + copyFar(bytes, from + 64, to, out, at + 64);
}

function has<W extends Width>(d: Cpu<W>, bytes: Uint8Array, unit: u8, c: u16, at: int): U8<W> {
  "use inline";
  return same(unit, load(d, bytes, at), splat(d, unit, c));
}

/** What is at a place in `b` is only looked at if `a` has `first` in one of four vectors. */
function skipToPair<W extends Width>(d: Cpu<W>, a: Uint8Array, b: Uint8Array, unit: u8, first: u16, last: u16): int {
  "use inline";
  const n = d.bytes;
  const firsts = (at: int) => has(d, a, unit, first, at);
  const pairs = (at: int) => and(has(d, a, unit, first, at), has(d, b, unit, last, at));
  let i = a.length >= 16 * n && topBits(firsts(0)) === 0n ? toAligned(d, a) & -unit & 63 : 0;
  for (; i + 4 * n <= a.length && i + 4 * n <= b.length; i += 4 * n) {
    if (topBits(or(or(firsts(i), firsts(i + n)), or(firsts(i + 2 * n), firsts(i + 3 * n)))) === 0n) continue;
    if (topBits(or(or(pairs(i), pairs(i + n)), or(pairs(i + 2 * n), pairs(i + 3 * n)))) !== 0n) break;
  }
  for (; i + n <= a.length && i + n <= b.length; i += n) if (topBits(pairs(i)) !== 0n) return i + ctz64(topBits(pairs(i)));
  return a.length >= n && b.length === a.length ? Math.min(a.length - n + ctz64(topBits(pairs(a.length - n))), a.length) : i;
}

function farPair(a: Uint8Array, b: Uint8Array, unit: u8, first: u16, last: u16): int {
  "use noinline";
  return wideFor(a.length, d => (unit === 1 ? skipToPair(d, a, b, 1, first, last) : skipToPair(d, a, b, 2, first, last)));
}

function skipTo<W extends Width>(d: Cpu<W>, bytes: Uint8Array, unit: u8, c: u16): int {
  "use inline";
  check(bytes.length >= 64);
  const n = d.bytes;
  const is = (at: int) => has(d, bytes, unit, c, at);
  let i = bytes.length >= 16 * n && topBits(is(0)) === 0n ? toAligned(d, bytes) & -unit & 63 : 0;
  while (i + 4 * n <= bytes.length && topBits(or(or(is(i), is(i + n)), or(is(i + 2 * n), is(i + 3 * n)))) === 0n) i += 4 * n;
  for (; i + n <= bytes.length; i += n) if (topBits(is(i)) !== 0n) return i + ctz64(topBits(is(i)));
  const last = topBits(is(bytes.length - n));
  return last === 0n ? -1 : bytes.length - n + ctz64(last);
}

function farUnit(bytes: Uint8Array, unit: u8, c: u16): int {
  "use noinline";
  return wideFor(bytes.length, d => (unit === 1 ? skipTo(d, bytes, 1, c) : skipTo(d, bytes, 2, c)));
}

/** In bytes, of which `from` and the length are whole units */
export function indexOfUnit(bytes: Uint8Array, unit: u8, c: u16, from: int): int {
  "use inline";
  check(from >= 0);
  const d = simd128();
  let i = from;
  if (bytes.length < 16) {
    for (; i + unit <= bytes.length; i += unit) if (unitAt(bytes, unit, i) === c) return i;
    return -1;
  }
  for (let round = 0; i + 16 <= bytes.length; i += 16) {
    const bits = topBits(has(d, bytes, unit, c, i));
    if (bits !== 0n) return i + ctz64(bits);
    if (++round !== 2 || i + 80 > bytes.length) continue;
    const far = farUnit(bytes.subarray(i + 16), unit, c);
    return far < 0 ? -1 : i + 16 + far;
  }
  if (i >= bytes.length) return -1;
  const bits = topBits(has(d, bytes, unit, c, bytes.length - 16)) >> u64((i - bytes.length) & 15);
  return bits === 0n ? -1 : i + ctz64(bits);
}

export function indexOfByte(bytes: Uint8Array, c: u8, from: int): int {
  return indexOfUnit(bytes, 1, c, from);
}

function pairBits(a: Uint8Array, b: Uint8Array, unit: u8, first: u16, last: u16, at: int): u64 {
  "use inline";
  const d = simd128();
  return topBits(and(has(d, a, unit, first, at), has(d, b, unit, last, at))) & (unit === 1 ? 0xffffn : 0x5555n);
}

/** The first place in `from..to` that has `first`, has `last` that far on, and `fits`. Else -1. */
export function pairIn(bytes: Uint8Array, unit: u8, from: int, to: int, first: u16, last: u16, apart: int, fits: (at: int) => boolean): int {
  "use inline";
  check(from >= 0 && apart >= 0 && to + apart <= bytes.length);
  if (to < 16 || from >= to) {
    for (let i = from; i + unit <= to; i += unit) if (unitAt(bytes, unit, i) === first && unitAt(bytes, unit, i + apart) === last && fits(i)) return i;
    return -1;
  }
  if (to - from < 16) {
    let bits = pairBits(bytes, bytes.subarray(apart), unit, first, last, to - 16) >> u64((from - to) & 15);
    for (; bits !== 0n; bits &= bits - 1n) if (fits(from + ctz64(bits))) return from + ctz64(bits);
    return -1;
  }
  const a = bytes.subarray(from, to);
  const b = bytes.subarray(from + apart, to + apart);
  for (let i = 0; i < a.length; i += 16) {
    i = Math.min(i, a.length - 16);
    let bits = pairBits(a, b, unit, first, last, i);
    if (bits === 0n && i + 80 <= a.length) i += farPair(a.subarray(i + 16), b.subarray(i + 16), unit, first, last);
    for (; bits !== 0n; bits &= bits - 1n) if (fits(from + i + ctz64(bits))) return from + i + ctz64(bits);
  }
  return -1;
}

function skipBackToPair<W extends Width>(d: Cpu<W>, a: Uint8Array, b: Uint8Array, unit: u8, first: u16, last: u16): int {
  "use inline";
  const n = d.bytes;
  const firsts = (at: int) => has(d, a, unit, first, at);
  const pairs = (at: int) => and(has(d, a, unit, first, at), has(d, b, unit, last, at));
  let i = Math.min(a.length, b.length);
  if (i >= 16 * n && topBits(firsts(i - n)) === 0n) i -= (i - toAligned(d, a)) & (n - unit);
  for (; i >= 4 * n; i -= 4 * n) {
    if (topBits(or(or(firsts(i - n), firsts(i - 2 * n)), or(firsts(i - 3 * n), firsts(i - 4 * n)))) === 0n) continue;
    if (topBits(or(or(pairs(i - n), pairs(i - 2 * n)), or(pairs(i - 3 * n), pairs(i - 4 * n)))) !== 0n) break;
  }
  for (; i >= n; i -= n) if (topBits(pairs(i - n)) !== 0n) return i - n + 64 - clz64(topBits(pairs(i - n)));
  return a.length >= n && b.length >= n ? 64 - clz64(topBits(pairs(0))) : i;
}

function farPairBack(a: Uint8Array, b: Uint8Array, unit: u8, first: u16, last: u16): int {
  "use noinline";
  return wideFor(a.length, d => (unit === 1 ? skipBackToPair(d, a, b, 1, first, last) : skipBackToPair(d, a, b, 2, first, last)));
}

/** The last such place. */
export function lastPairIn(bytes: Uint8Array, unit: u8, from: int, to: int, first: u16, last: u16, apart: int, fits: (at: int) => boolean): int {
  "use inline";
  check(from >= 0 && apart >= 0 && to + apart <= bytes.length);
  if (to - from < 16) {
    for (let i = to - unit; i >= from; i -= unit) if (unitAt(bytes, unit, i) === first && fits(i)) return i;
    return -1;
  }
  const a = bytes.subarray(from, to);
  const b = bytes.subarray(from + apart, to + apart);
  for (let i = a.length - 16; i > -16; i -= 16) {
    i = Math.max(i, 0);
    let bits = pairBits(a, b, unit, first, last, i);
    if (bits === 0n && i >= 64) i = farPairBack(a.subarray(0, i), b.subarray(0, i), unit, first, last);
    for (; bits !== 0n; bits ^= 1n << u64((63 - clz64(bits)) & 63)) if (fits(from + i + 63 - clz64(bits))) return from + i + 63 - clz64(bits);
  }
  return -1;
}

/** Both are as long, and that is at least a vector. */
function sameFrom<W extends Width>(d: Cpu<W>, a: Uint8Array, b: Uint8Array, from: int): int {
  "use inline";
  const n = d.bytes;
  const all = d.bytes === 64 ? 0xffffffffffffffffn : d.bytes === 32 ? 0xffffffffn : 0xffffn;
  for (let i = from; i + n < a.length && i + n < b.length; i += n) {
    const bits = equalBits(load(d, a, i), load(d, b, i)) ^ all;
    if (bits !== 0n) return i + ctz64(bits);
  }
  const bits = equalBits(load(d, a, a.length - n), load(d, b, b.length - n)) ^ all;
  return bits === 0n ? a.length : a.length - n + ctz64(bits);
}

function farSame(a: Uint8Array, b: Uint8Array): int {
  "use noinline";
  check(a.length >= 64 && b.length >= 64);
  return wideFor(a.length, d => {
    const n = d.bytes;
    const differs = (at: int) => xor(load(d, a, at), load(d, b, at));
    let i = a.length >= 16 * n && isZero(differs(0)) ? toAligned(d, a) : 0;
    while (i + 4 * n <= a.length && i + 4 * n <= b.length && isZero(or(or(differs(i), differs(i + n)), or(differs(i + 2 * n), differs(i + 3 * n))))) i += 4 * n;
    if (i + 4 * n <= a.length || a.length < 4 * n || b.length < 4 * n) return sameFrom(d, a, b, i);
    const atEnd = (back: int) => xor(load(d, a, a.length - back), load(d, b, b.length - back));
    return isZero(or(or(atEnd(4 * n), atEnd(3 * n)), or(atEnd(2 * n), atEnd(n)))) ? a.length : sameFrom(d, a, b, i);
  });
}

/** How many bytes are the same at the beginning of both. */
export function sameLength(one: Uint8Array, other: Uint8Array): int {
  const a = one.subarray(0, other.length);
  const b = other.subarray(0, one.length);
  if (a.length >= 128) return farSame(a, b);
  if (a.length >= 16 && b.length >= 16) return sameFrom(simd128(), a, b, 0);
  if (a.length >= 8 && b.length >= 8) {
    const first = load64(a, 0) ^ load64(b, 0), last = load64(a, a.length - 8) ^ load64(b, b.length - 8);
    return first !== 0n ? ctz64(first) >> 3 : a.length - 8 + (ctz64(last) >> 3);
  }
  let i = a.length >= 4 && b.length >= 4 && load32(a, 0) === load32(b, 0) ? 4 : 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

export function isSame(a: Uint8Array, b: Uint8Array): boolean {
  const n = a.length, d = simd128();
  if (n !== b.length || n < 16 || n > 32) return n === b.length && sameLength(a, b) === n;
  return isZero(or(xor(load(d, a, 0), load(d, b, 0)), xor(load(d, a, n - 16), load(d, b, n - 16))));
}

function sameAtEnd(one: Uint8Array, other: Uint8Array): int {
  const a = one.subarray(Math.max(one.length - other.length, 0));
  const b = other.subarray(Math.max(other.length - one.length, 0));
  let i = Math.min(a.length, b.length);
  for (; i >= 16; i -= 16) {
    const bits = equalBits(load(simd128(), a, i - 16), load(simd128(), b, i - 16)) ^ 0xffffn;
    if (bits !== 0n) return a.length - i + clz64(bits) - 48;
  }
  while (i > 0 && a[i - 1] === b[i - 1]) i--;
  return a.length - i;
}

/** In linear time, whatever the bytes are. It reads `count` units from `start` on, in the direction of `step`. How many it took, or -1. */
function readUntil(bytes: Uint8Array, what: Uint8Array, unit: u8, start: int, count: int, step: int): int {
  "use noinline";
  const n = Math.trunc(what.length / unit);
  const first = step > 0 ? 0 : (n - 1) * unit;
  const wanted = (k: int): u16 => unitAt(what, unit, first + k * step);
  const borders = new Int32Array(n);
  borders[0] = -1;
  for (let i = 0, k = -1; i + 1 < n; ) {
    while (k >= 0 && wanted(i) !== wanted(k)) k = borders[k];
    borders[++i] = wanted(i) === wanted(++k) ? borders[k] : k;
  }
  for (let i = 0, k = 0; ; ) {
    const at = start + i * step;
    const ahead = step > 0 ? sameLength(bytes.subarray(at), what.subarray(k * unit)) : -1;
    const same = Math.trunc((ahead >= 0 ? ahead : sameAtEnd(bytes.subarray(0, at + unit), what.subarray(0, (n - k) * unit))) / unit);
    i += same;
    if ((k += same) === n) return i;
    if (i >= count) return -1;
    const c = unitAt(bytes, unit, start + i++ * step);
    while (k >= 0 && c !== wanted(k)) k = borders[k];
    k++;
  }
}

const PATIENCE = 4096;
const EACH = 16;

/** `from` and the lengths are multiples of `unit`. What is looked for first is the first unit, then one that has often been missing. */
export function indexOf(bytes: Uint8Array, what: Uint8Array, from: int, unit: u8 = 1): int {
  const n = what.length;
  if (from + n > bytes.length || n === 0) return n === 0 && from <= bytes.length ? from : -1;
  if (n === 1) return indexOfByte(bytes, what[0], from);
  const end = unitAt(what, unit, n - unit);
  let start = from;
  for (let round = 0, rare = 0; round < 2; round++) {
    let wasted = 0;
    let same = 0;
    const at = pairIn(bytes.subarray(rare), unit, start, bytes.length - n + unit, unitAt(what, unit, rare), end, n - unit - rare, i => {
      same = sameLength(bytes.subarray(i), what);
      return same === n || (wasted += same + EACH) > PATIENCE + 8 * (i - start);
    });
    if (at < 0 || same === n) return at;
    start = at;
    rare = same - (same % unit);
  }
  const read = readUntil(bytes, what, unit, start, Math.trunc((bytes.length - start) / unit), unit);
  return read < 0 ? -1 : start + read * unit - n;
}

export function lastIndexOf(bytes: Uint8Array, what: Uint8Array, from: int, unit: u8 = 1): int {
  const n = what.length;
  let last = Math.min(from, bytes.length - n);
  if (last < 0 || n === 0) return Math.max(last, -1);
  const end = unitAt(what, unit, n - unit);
  for (let round = 0, rare = 0; round < 2; round++) {
    let wasted = 0;
    let same = 0;
    const at = lastPairIn(bytes.subarray(rare), unit, 0, last + unit, unitAt(what, unit, rare), end, n - unit - rare, i => {
      same = sameLength(bytes.subarray(i), what);
      return same === n || (wasted += same + EACH) > PATIENCE + 8 * (last - i);
    });
    if (at < 0 || same === n) return at;
    last = at;
    rare = same - (same % unit);
  }
  const read = readUntil(bytes, what, unit, last + n - unit, Math.trunc((last + n) / unit), -unit);
  return read < 0 ? -1 : last + n - read * unit;
}

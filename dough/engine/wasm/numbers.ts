"use dough";
import { bitsOf, bitsOf32, clz64, ctz64, floatOf, floatOf32, i64, int, popcount64, rawEquals, rawOf, rawOf32, rawSqrt, truncated, u64, wrapI64, wrapU64 } from "dough";
import { as8, check, isZero, load, or, simd128, store, u64x2 } from "dough";
import { load16, load32, load64, store16, store32, store64 } from "dough";
import { Prefix } from "./ops.ts";
import { outOfBounds, trap } from "./trap.ts";

export function low(x: u64): u32 {
  "use inline";
  return int(x & 0xffffffffn);
}

export function signed(x: u64): i32 {
  "use inline";
  return int(x & 0xffffffffn) | 0;
}

export function extended(x: i32): u64 {
  "use inline";
  return wrapU64(i64(x));
}

export function asRaw(x: raw64): raw64 {
  "use inline";
  return x;
}

function byZero(): never {
  trap("Division by zero");
}

function overflow(): never {
  trap("Integer overflow");
}

export function divS32(a: i32, b: i32): i32 {
  "use inline";
  if (b === 0) byZero();
  if (b === -1 && a === -2147483648) overflow();
  return (a / b) | 0;
}

export function divU32(a: u32, b: u32): u32 {
  "use inline";
  if (b === 0) byZero();
  return Math.trunc(a / b);
}

export function remS32(a: i32, b: i32): i32 {
  "use inline";
  if (b === 0) byZero();
  return 0 + (a % b);
}

export function remU32(a: u32, b: u32): u32 {
  "use inline";
  if (b === 0) byZero();
  return a % b;
}

export function divS64(a: u64, b: u64): u64 {
  "use inline";
  if (b === 0n) byZero();
  if (b !== 0xffffffffffffffffn) return wrapU64(wrapI64(a) / wrapI64(b));
  if (a === 0x8000000000000000n) overflow();
  return wrapU64(0n - a);
}

export function divU64(a: u64, b: u64): u64 {
  "use inline";
  if (b === 0n) byZero();
  return a / b;
}

export function remS64(a: u64, b: u64): u64 {
  "use inline";
  if (b === 0n) byZero();
  return b === 0xffffffffffffffffn ? 0n : wrapU64(wrapI64(a) % wrapI64(b));
}

export function remU64(a: u64, b: u64): u64 {
  "use inline";
  if (b === 0n) byZero();
  return a % b;
}

export function shiftRightSigned(a: u64, by: u64): u64 {
  "use inline";
  return wrapU64(wrapI64(a) >> (by & 63n));
}

function outOfRange(): never {
  trap("Out of bounds Trunc operation");
}

const LEAST = -0x8000000000000000n;

export function truncS32(x: raw64): i32 {
  "use inline";
  const whole = truncated(x);
  if (whole < -0x80000000n || whole > 0x7fffffffn) outOfRange();
  return signed(wrapU64(whole));
}

export function truncU32(x: raw64): u32 {
  "use inline";
  const whole = wrapU64(truncated(x));
  if (whole > 0xffffffffn) outOfRange();
  return low(whole);
}

export function truncS64(x: raw64): u64 {
  "use inline";
  const whole = truncated(x);
  if (whole === LEAST && !rawEquals(x, -9223372036854775808)) outOfRange();
  return wrapU64(whole);
}

export function truncU64(x: raw64): u64 {
  if (!(x > -1 && x < 18446744073709551616)) outOfRange();
  return saturateU64(x);
}

/** `most` if it is too large, one more if it is too small. */
function beyond(x: raw64, most: u64): u64 {
  "use cold";
  return x > 0 ? most : x < 0 ? wrapU64(most + 1n) : 0n;
}

export function saturateS32(x: raw64): i32 {
  "use inline";
  const whole = truncated(x);
  return signed(whole < -0x80000000n || whole > 0x7fffffffn ? beyond(x, 0x7fffffffn) : wrapU64(whole));
}

export function saturateU32(x: raw64): u32 {
  "use inline";
  const whole = wrapU64(truncated(x));
  return low(whole > 0xffffffffn ? beyond(x, 0xffffffffn) : whole);
}

export function saturateS64(x: raw64): u64 {
  "use inline";
  const whole = truncated(x);
  return whole === LEAST ? beyond(x, 0x7fffffffffffffffn) : wrapU64(whole);
}

export function saturateU64(x: raw64): u64 {
  if (x < 9223372036854775808) return x > 0 ? wrapU64(truncated(x)) : 0n;
  return x < 18446744073709551616 ? wrapU64(truncated(x - 9223372036854775808)) ^ 0x8000000000000000n : beyond(x, 0xffffffffffffffffn);
}

/** What a double cannot hold is folded into its last bit, so that it is as if it were rounded once. */
export function f32OfU64(x: u64): f32 {
  return x < 0x20000000000000n ? Math.fround(Number(x)) : Math.fround(Number((x >> 11n) | ((x & 0x7ffn) === 0n ? 0n : 1n)) * 2048);
}

export function f32OfS64(x: u64): f32 {
  return x < 0x8000000000000000n ? f32OfU64(x) : Math.fround(-f32OfU64(wrapU64(0n - x)));
}

/** To even. */
export function nearest(x: number): number {
  const size = Math.abs(x);
  if (!(size < 4503599627370496)) return x;
  return floatOf(bitsOf(size + 4503599627370496 - 4503599627370496) | (bitsOf(x) & 0x8000000000000000n));
}

/** ceil, floor, trunc, nearest */
export function rounded(how: int, x: number): number {
  return how === 0 ? Math.ceil(x) : how === 1 ? Math.floor(x) : how === 2 ? Math.trunc(x) : nearest(x);
}

function single(x: f32): u64 {
  return u64(bitsOf32(x));
}

export function unary(op: u32, x: u64): u64 {
  const isFromSingle = op === 0xa8 || op === 0xa9 || op === 0xae || op === 0xaf || (op >= Prefix.Misc && (op & 2) === 0);
  const float = isFromSingle ? floatOf32(low(x)) : floatOf(x);
  switch (op) {
    case 0x69:
      return u64(popcount64(x & 0xffffffffn));
    case 0x79:
      return u64(clz64(x));
    case 0x7a:
      return u64(ctz64(x));
    case 0x7b:
      return u64(popcount64(x));
    case 0x8d:
    case 0x8e:
    case 0x8f:
    case 0x90:
      return single(Math.fround(rounded(op - 0x8d, floatOf32(low(x)))));
    case 0x91:
      return u64(bitsOf32(Math.fround(rawSqrt(+rawOf32(low(x))))));
    case 0x9b:
    case 0x9c:
    case 0x9d:
    case 0x9e:
      return bitsOf(rounded(op - 0x9b, float));
    case 0xa8:
      return extended(truncS32(float));
    case 0xa9:
    case 0xab:
      return u64(truncU32(float));
    case 0xae:
    case 0xb0:
      return truncS64(float);
    case 0xaf:
    case 0xb1:
      return truncU64(float);
    case 0xb3:
      return single(Math.fround(low(x)));
    case 0xb4:
      return single(f32OfS64(x));
    case 0xb5:
      return single(f32OfU64(x));
    case 0xba:
      return bitsOf(Number(x));
    case Prefix.Misc:
    case Prefix.Misc + 2:
      return extended(saturateS32(float));
    case Prefix.Misc + 1:
    case Prefix.Misc + 3:
      return u64(saturateU32(float));
    case Prefix.Misc + 4:
    case Prefix.Misc + 6:
      return saturateS64(float);
    default:
      return saturateU64(float);
  }
}

export function binary(op: u32, a: u64, b: u64): u64 {
  if (op === 0x96) return single(Math.fround(Math.min(floatOf32(low(a)), floatOf32(low(b)))));
  if (op === 0x97) return single(Math.fround(Math.max(floatOf32(low(a)), floatOf32(low(b)))));
  if (op === 0x98) return (a & 0x7fffffffn) | (b & 0x80000000n);
  if (op === 0xa4) return bitsOf(Math.min(floatOf(a), floatOf(b)));
  if (op === 0xa5) return bitsOf(Math.max(floatOf(a), floatOf(b)));
  return (a & 0x7fffffffffffffffn) | (b & 0x8000000000000000n);
}

export function quiet32(x: raw32): raw32 {
  const bits = bitsOf32(x);
  return rawOf32((bits & 0x7fffffff) > 0x7f800000 ? (bits | 0x400000) >>> 0 : bits);
}

export function quiet64(x: raw64): raw64 {
  const bits = bitsOf(x);
  return rawOf((bits & 0x7fffffffffffffffn) > 0x7ff0000000000000n ? bits | 0x8000000000000n : bits);
}

export function loadSized(bytes: Uint8Array, at: int, size: int): u64 {
  return size === 1 ? u64(bytes[at]) : size === 2 ? u64(load16(bytes, at)) : size === 4 ? u64(load32(bytes, at)) : load64(bytes, at);
}

export function storeSized(bytes: Uint8Array, at: int, size: int, x: u64): void {
  if (size === 1) bytes[at] = low(x);
  else if (size === 2) store16(bytes, at, low(x) & 0xffff);
  else if (size === 4) store32(bytes, at, low(x));
  else store64(bytes, at, x);
}

export function signExtended(x: u64, size: int): u64 {
  return size === 8 ? x : extended((signed(x) << (32 - size * 8)) >> (32 - size * 8));
}

export function copyBytes(bytes: Uint8Array, to: u32, from: u32, count: u32): void {
  "use inline";
  if (to + count > bytes.length || from + count > bytes.length) outOfBounds();
  bytes.set(bytes.subarray(from, from + count), to);
}

export function fillBytes(bytes: Uint8Array, at: u32, value: u8, count: u32): void {
  "use inline";
  if (at + count > bytes.length) outOfBounds();
  if (count >= 16 && count <= 512) {
    const word = wrapU64(u64(value) * 0x101010101010101n), all = as8(u64x2(word, word));
    for (let done = 0; done + 16 < count; done += 16) store(bytes, at + done, all);
    store(bytes, at + count - 16, all);
  } else if (value === 0 && count >= 1 << 22) clearBytes(bytes.subarray(at, at + count));
  else bytes.fill(value, at, at + count);
}

/** From 1 to 128. All is read first, and the last byte is written first. */
export function copyFew(bytes: Uint8Array, to: u32, from: u32, count: u32): void {
  "use inline";
  if (count > 64) {
    const d = simd128(), end = from + count, behind = to + count;
    const v0 = load(d, bytes, from), v1 = load(d, bytes, from + 16), v2 = load(d, bytes, from + 32), v3 = load(d, bytes, from + 48);
    const v4 = load(d, bytes, end - 64), v5 = load(d, bytes, end - 48), v6 = load(d, bytes, end - 32), v7 = load(d, bytes, end - 16);
    store(bytes, behind - 16, v7), store(bytes, behind - 32, v6), store(bytes, behind - 48, v5), store(bytes, behind - 64, v4);
    store(bytes, to + 48, v3), store(bytes, to + 32, v2), store(bytes, to + 16, v1), store(bytes, to, v0);
  } else if (count >= 32) {
    const first = load(simd128(), bytes, from), second = load(simd128(), bytes, from + 16);
    const third = load(simd128(), bytes, from + count - 32), last = load(simd128(), bytes, from + count - 16);
    store(bytes, to + count - 16, last);
    store(bytes, to + count - 32, third);
    store(bytes, to + 16, second);
    store(bytes, to, first);
  } else if (count >= 16) {
    const first = load(simd128(), bytes, from), last = load(simd128(), bytes, from + count - 16);
    store(bytes, to + count - 16, last);
    store(bytes, to, first);
  } else if (count >= 8) {
    const first = load64(bytes, from), last = load64(bytes, from + count - 8);
    store64(bytes, to + count - 8, last);
    store64(bytes, to, first);
  } else if (count >= 4) {
    const first = load32(bytes, from), last = load32(bytes, from + count - 4);
    store32(bytes, to + count - 4, last);
    store32(bytes, to, first);
  } else {
    const first = bytes[from], middle = bytes[from + (count >> 1)], last = bytes[from + count - 1];
    bytes[to + count - 1] = last;
    bytes[to + (count >> 1)] = middle;
    bytes[to] = first;
  }
}

/** From 4 to 64 */
export function fillFew(bytes: Uint8Array, to: u32, x: u64, count: u32): void {
  "use inline";
  if (count >= 16) {
    const all = as8(u64x2(x, x));
    store(bytes, to + count - 16, all);
    if (count >= 32) store(bytes, to + count - 32, all), store(bytes, to + 16, all);
    store(bytes, to, all);
  } else if (count >= 8) {
    store64(bytes, to + count - 8, x);
    store64(bytes, to, x);
  } else {
    store32(bytes, to + count - 4, low(x));
    store32(bytes, to, low(x));
  }
}

/** As a loop that goes up (1) or down (2) does it, if that comes to the same */
export function tryCopy(bytes: Uint8Array, to: u32, from: u32, count: u32, direction: int): i32 {
  "use noinline";
  if (to + count > bytes.length || from + count > bytes.length) return 0;
  if ((direction !== 2 && (to - from) >>> 0 < count) || (direction !== 1 && (from - to) >>> 0 < count)) return 0;
  if (count >= 1 && count <= 128) copyFew(bytes, to, from, count);
  else bytes.set(bytes.subarray(from, from + count), to);
  return 1;
}

export function tryFill(bytes: Uint8Array, at: u32, value: u64, count: u32, size: int): i32 {
  "use noinline";
  if (at + count > bytes.length) return 0;
  if (size === 1 && count >= 4 && count <= 64) return fillFew(bytes, at, wrapU64((value & 255n) * 0x101010101010101n), count), 1;
  if (count < 8) return 0;
  storeSized(bytes, at, size, value);
  let done = 1;
  while (done < size && bytes[at + done] === bytes[at]) done++;
  if (done === size) return fillBytes(bytes, at, bytes[at], count), 1;
  for (done = size; done < count; done *= 2) bytes.set(bytes.subarray(at, at + Math.min(done, count - done)), at + done);
  return 1;
}

/** What makes 8 bytes of so many */
const REPEATING = [0n, 0x101010101010101n, 0x1000100010001n, 0n, 0x100000001n, 0n, 0n, 0n, 1n];

/** `count` is in bytes, and a multiple of `size`. */
export function fillSized(bytes: Uint8Array, at: int, size: Int<1, 8>, value: u64, count: int): void {
  if (count < 16) {
    for (let done = 0; done < count; done += size) storeSized(bytes, at + done, size, value);
    return;
  }
  const word = wrapU64((value & (0xffffffffffffffffn >> u64(64 - 8 * size))) * REPEATING[size]), all = as8(u64x2(word, word));
  check(at >= 0 && at + count <= bytes.length);
  for (let done = 0; done + 16 < count; done += 16) store(bytes, at + done, all);
  store(bytes, at + count - 16, all);
}

/** Memory that has never been written takes up no room, and it stays so. */
function clearBytes(bytes: Uint8Array): void {
  "use noinline";
  const d = simd128();
  let at = 0;
  for (; at + 4096 <= bytes.length; at += 4096) {
    let seen = load(d, bytes, at);
    for (let i = at + 16; i < at + 4096 && isZero(seen); i += 48) seen = or(load(d, bytes, i), or(load(d, bytes, i + 16), load(d, bytes, i + 32)));
    if (!isZero(seen)) bytes.fill(0, at, at + 4096);
  }
  bytes.fill(0, at);
}

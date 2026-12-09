// What few call. For what tools/from-rust/exact makes.
import { asciiLower, bitsOf, clz64, i64, int, mulHigh, subarray, u64, wrapI64, wrapU64 } from "dough";
import { bytesOf, codePointWithReplacement, isAsciiAlphanumeric, isAsciiGraphic } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { Buf } from "./buf.ts";
import { USIZE_MAX } from "./core.ts";
import { checkedMulI64, swapBytesU64, toDigit, u64OfFloat } from "./integers.ts";
import { Wide } from "./wide.ts";

export const remEuclidIsize = (a: int, b: int): int => (a % b < 0 ? (a % b) + Math.abs(b) : 0 + (a % b));
export const divEuclidIsize = (a: int, b: int): int => 0 + Math.trunc((a - remEuclidIsize(a, b)) / b);
export const remEuclidI32 = (a: i32, b: i32): i32 => remEuclidIsize(a, b) | 0;
export const divEuclidI32 = (a: i32, b: i32): i32 => divEuclidIsize(a, b) | 0;
export const checkedSubI32 = (a: i32, b: i32): i32 | null => (a - b === ((a - b) | 0) ? (a - b) | 0 : null);
export const checkedRemI32 = (a: i32, b: i32): i32 | null => (b === 0 || (a === -0x80000000 && b === -1) ? null : (a % b) | 0);
export const checkedRemU32 = (a: u32, b: u32): u32 | null => (b === 0 ? null : a % b);
export const checkedRemU64 = (a: u64, b: u64): u64 | null => (b === 0n ? null : a % b);
export const checkedIlog2U16 = (x: u16): u32 | null => (x === 0 ? null : 31 - Math.clz32(x));
export const wrappingAbsI8 = (x: i8): i8 => (Math.abs(x) << 24) >> 24;
export const wrappingAbsI32 = (x: i32): i32 => Math.abs(x) | 0;
export const wrappingAbsI64 = (x: i64): i64 => (x < 0n ? wrapI64(0n - x) : x);
export const absI64 = wrappingAbsI64;
export const signumI32 = (x: i32): i32 => (x < 0 ? -1 : x > 0 ? 1 : 0);
export const isNegativeI32 = (x: i32): boolean => x < 0;
export const numberIsSubnormal = (x: number): boolean => x !== 0 && Math.abs(x) < 2.2250738585072014e-308;
export const powI64 = (x: i64, by: u32): i64 => wrapI64(powU64(wrapU64(x), by));
export const saturatingPowU32 = (x: u32, by: u32): u32 => checkedPowU32(x, by) ?? 0xffffffff;
export const isolateLowestOneU64 = (x: u64): u64 => x & wrapU64(0n - x);
export const wrappingShlI32 = (x: i32, by: u32): i32 => x << by;
export const wrappingShrI32 = (x: i32, by: u32): i32 => x >> by;
export const wrappingShrU32 = (x: u32, by: u32): u32 => x >>> by;
export const saturatingMulUsize = (a: usize, b: usize): usize => (b !== 0 && a > Math.trunc(USIZE_MAX / b) ? USIZE_MAX : a * b);
export const checkedAddU8 = (a: u8, b: u8): u8 | null => (a + b > 255 ? null : a + b);
export const checkedAbsI64 = (x: i64): i64 | null => (x < 0n ? checkedMulI64(x, -1n) : x);
export const checkedShlU64 = (x: u64, by: u32): u64 | null => (by < 64 ? wrapU64(x << u64(by)) : null);
export const checkedShlU32 = (x: u32, by: u32): u32 | null => (by < 32 ? (x << by) >>> 0 : null);
export const checkedShrU32 = (x: u32, by: u32): u32 | null => (by < 32 ? x >>> by : null);
export const checkedIlog2U64 = (x: u64): u32 | null => (x === 0n ? null : 63 - clz64(x));
export const castUnsignedI32 = (x: i32): u32 => x >>> 0;
export const midpointUsize = (a: usize, b: usize): usize => Math.trunc((a + b) / 2);
export const saturatingAddU8 = (a: u8, b: u8): u8 => Math.min(a + b, 255);
export const saturatingAddSignedUsize = (a: usize, b: int): usize => Math.max(Math.min(a + b, USIZE_MAX), 0);
export const isAsciiPunctuation = (c: u32): boolean => isAsciiGraphic(c) && !isAsciiAlphanumeric(c);
export const lenUtf16Char = (c: u32): usize => (c < 0x10000 ? 1 : 2);
export const isControlChar = (c: u32): boolean => c < 0x20 || (c >= 0x7f && c < 0xa0);
export const lenUtf8Char = (c: u32): usize => (c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4);
export const swapped8 = (x: u8): u8 => x;
export const swapped16 = (x: u16): u16 => ((x << 8) | (x >>> 8)) & 0xffff;
export const swapped32 = (x: u32): u32 => ((swapped16(x & 0xffff) << 16) | swapped16(x >>> 16)) >>> 0;
export const swapped64 = swapBytesU64;

export function powU64(x: u64, by: u32): u64 {
  let made: u64 = 1n;
  for (let i = 0; i < by; i++) made = wrapU64(made * x);
  return made;
}

export function checkedPowU32(x: u32, by: u32): u32 | null {
  let made: u64 = 1n;
  for (let i = 0; i < by && (x > 1 || i === 0); i++) if ((made *= u64(x)) > 0xffffffffn) return null;
  return int(made) >>> 0;
}

export function checkedIlogU32(x: u32, base: u32): u32 | null {
  if (x === 0 || base < 2) return null;
  let found = 0;
  for (let left = x; left >= base; left = Math.trunc(left / base)) found++;
  return found >>> 0;
}

export function ilog10U64(x: u64): u32 {
  let found = 0;
  for (let left = x; left >= 10n; left /= 10n) found++;
  return found >>> 0;
}

export function carryingMulU64(a: u64, b: u64, carry: u64): [u64, u64] {
  const low = wrapU64(wrapU64(a * b) + carry);
  return [low, mulHigh(a, b) + (low < carry ? 1n : 0n)];
}

export function numberTotalCmp(a: number, b: number): int {
  const ordered = (bits: i64): i64 => (bits < 0n ? bits ^ 0x7fffffffffffffffn : bits);
  const [x, y] = [ordered(wrapI64(bitsOf(a))), ordered(wrapI64(bitsOf(b)))];
  return x < y ? -1 : x > y ? 1 : 0;
}

export function parseI64(text: string, radix: u32): i64 | null {
  const isNegative = text.startsWith("-");
  const digits = bytesOf(isNegative || text.startsWith("+") ? text.slice(1) : text);
  let below: i64 = 0n;
  for (const c of digits) {
    const digit = toDigit(c, radix);
    const shifted = checkedMulI64(below, i64(radix));
    if (digit === null || shifted === null) return null;
    below = wrapI64(shifted - i64(digit));
    if (below > shifted) return null;
  }
  return digits.length === 0 ? null : isNegative ? below : checkedAbsI64(below);
}

export function parseIsize(text: string, radix: u32): int | null {
  const n = parseI64(text, radix);
  return n === null || n > 0x7fffffffffffn || n < -0x7fffffffffffn ? null : int(n);
}

export const swapped128 = (x: Wide): Wide => new Wide(swapBytesU64(x.high), swapBytesU64(x.low));

export function u128OfFloat(x: number): Wide {
  if (x >= 2 ** 128) return new Wide(0n, 0n).not();
  const high = Math.floor(x / 2 ** 64);
  return new Wide(u64OfFloat(x - Math.max(high, 0) * 2 ** 64), u64OfFloat(high));
}

export function parseI128(text: string, radix: u32): Wide | null {
  const isNegative = text.startsWith("-");
  const digits = bytesOf(isNegative || text.startsWith("+") ? text.slice(1) : text);
  let below: Wide | null = new Wide(0n, 0n);
  for (const c of digits) {
    const digit = toDigit(c, radix);
    if (digit === null) return null;
    below = below.checkedMul(new Wide(u64(radix), 0n))?.checkedSub(new Wide(u64(digit), 0n)) ?? null;
    if (below === null) return null;
  }
  return digits.length === 0 ? null : isNegative ? below : below.checkedNeg();
}

export function parseI32(text: string, radix: u32): i32 | null {
  const x = parseI64(text, radix);
  return x === null || x < -0x80000000n || x > 0x7fffffffn ? null : int(x) | 0;
}

export function floatIn(text: string): number | null {
  const sign = text.startsWith("-") || text.startsWith("+") ? 1 : 0;
  const word = asciiLower(text.slice(sign)) ?? "";
  if (word === "nan") return NaN;
  if (word === "inf" || word === "infinity") return text.startsWith("-") ? -Infinity : Infinity;
  const x = Number(text);
  const isDecimal = text !== "" && text === text.trim() && !word.startsWith("0x") && !word.startsWith("0o") && !word.startsWith("0b");
  return isDecimal && x === x ? x : null;
}

export function parseF32(text: string): f32 | null {
  const x = floatIn(text);
  return x === null ? null : Math.fround(x);
}

export function mappedBytes(bytes: Bytes, map: (c: u8) => u8): Buf {
  const made = Buf.of(bytes);
  for (let i = 0; i < made.room.length; i++) made.room[i] = map(made.room[i]);
  return made;
}

export function encodeUtf16Char(c: u32, into: Lasting<u16[]>): Lasting<u16[]> {
  if (c < 0x10000) {
    into[0] = c;
    return subarray(into, 0, 1);
  }
  into[0] = 0xd800 + (((c - 0x10000) >>> 10) & 0x3ff);
  into[1] = 0xdc00 + (c & 0x3ff);
  return subarray(into, 0, 2);
}

export function charIndices(text: string): Lasting<[usize, u32][]> {
  const bytes = bytesOf(text);
  const all: [usize, u32][] = [];
  for (let i = 0; i < bytes.length;) {
    const [c, count] = codePointWithReplacement(bytes.subarray(i));
    all.push([i, c]);
    i += count;
  }
  return all;
}

export function charSpans(bytes: Bytes): Lasting<[usize, usize, u32][]> {
  const all: [usize, usize, u32][] = [];
  for (let i = 0; i < bytes.length;) {
    const [c, count] = codePointWithReplacement(bytes.subarray(i));
    all.push([i, i + count, c]);
    i += count;
  }
  return all;
}

export function piecesOf(bytes: Bytes, from: usize, to: usize, size: usize): Lasting<Bytes[]> {
  const all: Bytes[] = [];
  for (let i = from; i < to; i++) all.push(bytes.subarray(i * size, (i + 1) * size));
  return all;
}

export function flattened(all: Lasting<Bytes[]>): Bytes {
  const out = new Buf();
  for (const part of all) out.add(part);
  return out.bytes();
}

export function reverseBytes(bytes: Bytes): void {
  for (let i = 0, k = bytes.length - 1; i < k; i++, k--) swapBytes(bytes, i, k);
}

export function swapBytes(bytes: Bytes, i: usize, k: usize): void {
  const x = bytes[i];
  bytes[i] = bytes[k];
  bytes[k] = x;
}

export function dedupBytesAt(items: Buf, isSame: (i: usize, k: usize) => boolean): void {
  let n = Math.min(items.length, 1);
  for (let i = 1; i < items.length; i++) if (!isSame(i, n - 1)) items.room[n++] = items.room[i];
  items.length = n;
}
export const checkedDivU64 = (a: u64, b: u64): u64 | null => (b === 0n ? null : a / b);
export const checkedDivUsize = (a: usize, b: usize): usize | null => (b === 0 ? null : Math.trunc(a / b));
export const wrappingMulUsize = (a: usize, b: usize): usize => int(wrapU64(u64(a) * u64(b)) & u64(USIZE_MAX));
export const unboundedShrU32 = (x: u32, by: u32): u32 => (by < 32 ? x >>> by : 0);
export const wrappingAbsI16 = (x: i16): i16 => (Math.abs(x) << 16) >> 16;

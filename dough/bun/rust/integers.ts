// The methods of Rust's numbers. For what tools/from-rust/exact makes.
import {
  addCarry,
  bitOf,
  bitsOf,
  clz64,
  ctz64,
  i64,
  int,
  mulHigh,
  numberOf,
  popcount64,
  rawEquals,
  rawOf,
  rawSqrt,
  truncated,
  u64,
  wrapI64,
  wrapU64,
} from "dough";
import { bytesOf, hexDigitValue, isAsciiLetter, isScalar } from "./bytes.ts";
import { USIZE_MAX } from "./core.ts";
import { Wide } from "./wide.ts";

const I64_MIN: i64 = -0x8000000000000000n;
const I64_MAX: i64 = 0x7fffffffffffffffn;
const U64_MAX: u64 = 0xffffffffffffffffn;

/** What is larger than any length is as good as the largest. */
/** What does not fit stays larger than any length, and keeps the low bits, which a hash is told by. */
export const usizeOf = (x: u64): usize => (x > 0x7fffffffffffn ? int((x & 0x3fffffffffffn) | 0x400000000000n) : int(x));
export const usizeOfInt = (x: int): usize => (x < 0 ? USIZE_MAX : x);
export const maxI64 = (a: i64, b: i64): i64 => (a > b ? a : b);
export const minI64 = (a: i64, b: i64): i64 => (a < b ? a : b);
export const maxU64 = (a: u64, b: u64): u64 => (a > b ? a : b);
export const minU64 = (a: u64, b: u64): u64 => (a < b ? a : b);
export const log32 = (x: u32): u32 => 31 - Math.clz32(x);
export const log64 = (x: u64): u32 => 63 - clz64(x);
export const popcount32 = (x: u32): u32 => popcount64(u64(x));
export const leadingOnesU8 = (x: u8): u32 => Math.clz32(~(x << 24));
export const divCeil = (a: usize, b: usize): usize => 0 + Math.trunc((a + b - 1) / b);
export const divCeilU64 = (a: u64, b: u64): u64 => a / b + u64(bitOf(a % b !== 0n));
export const nextMultipleOf = (a: usize, b: usize): usize => divCeil(a, b) * b;
export const nextMultipleOfU64 = (a: u64, b: u64): u64 => divCeilU64(a, b) * b;
export const nextPowerOfTwoU64 = (x: u64): u64 => (x <= 1n ? 1n : wrapU64(1n << u64(64 - clz64(x - 1n))));
export const nextPowerOfTwo = (x: usize): usize => int(nextPowerOfTwoU64(u64(x)));
export const isPowerOfTwoU64 = (x: u64): boolean => popcount64(x) === 1;
export const isPowerOfTwo = (x: usize): boolean => popcount64(u64(x)) === 1;
export const absDiff = (a: int, b: int): int => Math.abs(a - b);
export const unsignedAbsI64 = (x: i64): u64 => (x < 0n ? wrapU64(0n - wrapU64(x)) : wrapU64(x));
export const rotateLeftU32 = (x: u32, by: u32): u32 => ((x << by) | (x >>> (32 - by))) >>> 0;
export const rotateLeftU64 = (x: u64, by: u32): u64 => wrapU64(x << u64(by & 63)) | (x >> u64((0 - by) & 63));
export const rotateRightU32 = (x: u32, by: u32): u32 => ((x >>> by) | (x << (32 - by))) >>> 0;
export const rotateRightU64 = (x: u64, by: u32): u64 => wrapU64(x << u64((0 - by) & 63)) | (x >> u64(by & 63));
export const trailingOnesI64 = (a: i64): u32 => ctz64(wrapU64(~a));
export const wrappingShrU64 = (x: u64, by: u32): u64 => x >> u64(by & 63);
export const wrappingShrI64 = (x: i64, by: u32): i64 => x >> i64(by & 63);
export const wrappingShlI64 = (x: i64, by: u32): i64 => wrapI64(x << i64(by & 63));
export const unboundedShrU64 = (x: u64, by: u32): u64 => (by < 64 ? x >> u64(by) : 0n);
export const unboundedShrI64 = (x: i64, by: u32): i64 => x >> i64(Math.min(by, 63));
export const unboundedShlI64 = (x: i64, by: u32): i64 => (by < 64 ? wrapI64(x << i64(by)) : 0n);
export const wrappingDivI64 = (a: i64, b: i64): i64 => (b === -1n ? wrapI64(0n - a) : a / b);
export const wrappingRemI64 = (a: i64, b: i64): i64 => (b === -1n ? 0n : a % b);
export const checkedDivI64 = (a: i64, b: i64): i64 | null => (b === 0n || (a === I64_MIN && b === -1n) ? null : a / b);
export const checkedRemI64 = (a: i64, b: i64): i64 | null => (b === 0n || (a === I64_MIN && b === -1n) ? null : a % b);
export const checkedDivU8 = (a: u8, b: u8): u8 | null => (b === 0 ? null : Math.trunc(a / b));
export const checkedAddU32 = (a: u32, b: u32): u32 | null => (a + b > 0xffffffff ? null : a + b);
export const checkedAddUsize = (a: usize, b: usize): usize | null => (a + b > USIZE_MAX ? null : a + b);
export const checkedAddU64 = (a: u64, b: u64): u64 | null => (a > U64_MAX - b ? null : a + b);
export const checkedNextMultipleOfU64 = (a: u64, b: u64): u64 | null => (b === 0n ? null : a % b === 0n ? a : checkedAddU64(a, b - (a % b)));
export const checkedNextMultipleOfUsize = (a: usize, b: usize): usize | null =>
  b === 0 ? null : a % b === 0 ? a : checkedAddUsize(a, b - (a % b));
export const checkedMulU64 = (a: u64, b: u64): u64 | null => (mulHigh(a, b) !== 0n ? null : wrapU64(a * b));
export const checkedMulUsize = (a: usize, b: usize): usize | null => (b !== 0 && a > Math.trunc(USIZE_MAX / b) ? null : a * b);
export const saturatingAddU32 = (a: u32, b: u32): u32 => Math.min(a + b, 0xffffffff);
export const saturatingAddSignedU32 = (a: u32, b: i32): u32 => Math.max(Math.min(a + b, 0xffffffff), 0);
export const saturatingAddU64 = (a: u64, b: u64): u64 => checkedAddU64(a, b) ?? U64_MAX;
export const saturatingSubU64 = (a: u64, b: u64): u64 => (a > b ? a - b : 0n);
export const saturatingMulU64 = (a: u64, b: u64): u64 => checkedMulU64(a, b) ?? U64_MAX;
export const saturatingMulU32 = (a: u32, b: u32): u32 => int(minU64(u64(a) * u64(b), 0xffffffffn));
export const saturatingAddI32 = (a: i32, b: i32): i32 => Math.max(Math.min(a + b, 0x7fffffff), -0x80000000);
export const saturatingSubI8 = (a: i8, b: i8): i8 => Math.max(Math.min(a - b, 127), -128);
export const swapBytesU16 = (x: u16): u16 => ((x & 255) << 8) | (x >> 8);
export const swapBytesU32 = (x: u32): u32 => ((swapBytesU16(x & 0xffff) << 16) | swapBytesU16(x >>> 16)) >>> 0;
export const saturatingSubI32 = (a: i32, b: i32): i32 => Math.max(Math.min(a - b, 0x7fffffff), -0x80000000);
export const saturatingMulI32 = (a: i32, b: i32): i32 => int(maxI64(minI64(i64(a) * i64(b), 0x7fffffffn), -0x80000000n));
export const borrowingSubU32 = (a: u32, b: u32, borrow: boolean): [u32, boolean] => [(a - b - bitOf(borrow)) >>> 0, a < b + bitOf(borrow)];

function narrowed(x: Wide): i64 | null {
  return Wide.signed(wrapI64(x.low)).equals(x) ? wrapI64(x.low) : null;
}

const saturated = (x: Wide): i64 => narrowed(x) ?? (x.high >> 63n === 0n ? I64_MAX : I64_MIN);
export const checkedAddI64 = (a: i64, b: i64): i64 | null => narrowed(Wide.signed(a).add(Wide.signed(b)));
export const checkedSubI64 = (a: i64, b: i64): i64 | null => narrowed(Wide.signed(a).sub(Wide.signed(b)));
export const checkedMulU32 = (a: u32, b: u32): u32 | null => (u64(a) * u64(b) > 0xffffffffn ? null : Math.imul(a, b) >>> 0);
export const remEuclidI64 = (a: i64, b: i64): i64 => (a % b >= 0n ? a % b : b > 0n ? (a % b) + b : (a % b) - b);
export const divEuclidI64 = (a: i64, b: i64): i64 => (a % b >= 0n ? a / b : b > 0n ? a / b - 1n : a / b + 1n);
export const castSignedU64 = (a: u64): i64 => wrapI64(a);
export const castUnsignedI64 = (a: i64): u64 => wrapU64(a);
export function reverseBitsU16(a: u16): u16 {
  let reversed = 0;
  for (let i = 0; i < 16; i++) reversed |= ((a >> i) & 1) << (15 - i);
  return reversed & 0xffff;
}
export const castSignedU32 = (a: u32): i32 => a | 0;
export const castSignedU8 = (a: u8): i8 => (a << 24) >> 24;
export const checkedAddU16 = (a: u16, b: u16): u16 | null => (a + b > 0xffff ? null : a + b);
export const checkedAddI32 = (a: i32, b: i32): i32 | null => (a + b > 0x7fffffff || a + b < -0x80000000 ? null : a + b);
export const swapBytesU8 = (x: u8): u8 => x;
export const load8 = (bytes: Uint8Array, at: usize): u8 => bytes[at];
export const checkedMulU16 = (a: u16, b: u16): u16 | null => (a * b > 0xffff ? null : a * b);
export const checkedMulI32 = (a: i32, b: i32): i32 | null => (i64(a) * i64(b) !== i64(Math.imul(a, b)) ? null : Math.imul(a, b));
export const overflowingAddU64 = (a: u64, b: u64): [u64, boolean] => [wrapU64(a + b), wrapU64(a + b) < a];
export const trailingOnesU64 = (a: u64): u32 => ctz64(wrapU64(~a));
export const absIsize = (a: int): int => Math.abs(a);
export const absI32 = (a: i32): i32 => Math.abs(a) | 0;
export const lowestOneU64 = (a: u64): u32 | null => (a === 0n ? null : ctz64(a));
export const countZerosU64 = (a: u64): u32 => 64 - popcount64(a);
export const checkedNextPowerOfTwoUsize = (a: usize): usize | null => (a > USIZE_MAX / 2 ? null : nextPowerOfTwo(a));

export function carryingAddU64(a: u64, b: u64, carry: boolean): [u64, boolean] {
  "use inline";
  const [sum, out] = addCarry(a, b, carry ? 1n : 0n);
  return [sum, out !== 0n];
}

export function wrappingPowU64(base: u64, exponent: u32): u64 {
  let result: u64 = 1n;
  for (; exponent > 0; exponent >>>= 1) {
    if (exponent & 1) result = wrapU64(result * base);
    base = wrapU64(base * base);
  }
  return result;
}

export function isqrtUsize(a: usize): usize {
  const root: usize = Math.floor(Math.sqrt(a));
  return root * root > a ? root - 1 : 0 + root;
}

export const checkedMulI64 = (a: i64, b: i64): i64 | null => narrowed(Wide.signed(a).mul(Wide.signed(b)));
export const saturatingMulI64 = (a: i64, b: i64): i64 => saturated(Wide.signed(a).mul(Wide.signed(b)));
export const saturatingAddI64 = (a: i64, b: i64): i64 => saturated(Wide.signed(a).add(Wide.signed(b)));
export const saturatingSubI64 = (a: i64, b: i64): i64 => saturated(Wide.signed(a).sub(Wide.signed(b)));

export function swapBytesU64(x: u64): u64 {
  const pairs = ((x >> 8n) & 0x00ff00ff00ff00ffn) | wrapU64((x & 0x00ff00ff00ff00ffn) << 8n);
  const quads = ((pairs >> 16n) & 0x0000ffff0000ffffn) | wrapU64((pairs & 0x0000ffff0000ffffn) << 16n);
  return (quads >> 32n) | wrapU64(quads << 32n);
}

export function pow(base: u32, exponent: u32): u32 {
  let result: u32 = 1;
  for (let i = 0; i < exponent; i++) result *= base;
  return result;
}

export function toDigit(c: u32, radix: u32): u32 | null {
  const digit = hexDigitValue(c) ?? (isAsciiLetter(c) ? (c | 0x20) - 87 : radix);
  return digit < radix ? digit : null;
}

export const isDigit = (c: u32, radix: u32): boolean => toDigit(c, radix) !== null;
export const fromU32 = (c: u32): u32 | null => (isScalar(c) ? c : null);

export function parseU128(text: string, radix: u32): Wide | null {
  const digits = bytesOf(text.startsWith("+") ? text.slice(1) : text);
  let value = new Wide(0n, 0n);
  for (const c of digits) {
    const digit = toDigit(c, radix);
    if (digit === null) return null;
    const [low, high] = value.carryingMul(new Wide(u64(radix), 0n), new Wide(u64(digit), 0n));
    if (!high.isZero()) return null;
    value = low;
  }
  return digits.length === 0 ? null : value;
}

function parseUpTo(text: string, radix: u32, most: u64): int | null {
  const value = parseU128(text, radix);
  return value === null || value.high !== 0n || value.low > most ? null : int(value.low);
}

export const parseU16 = (text: string, radix: u32): u16 | null => parseUpTo(text, radix, 0xffffn);
export const parseU32 = (text: string, radix: u32): u32 | null => parseUpTo(text, radix, 0xffffffffn);
export function parseU64(text: string, radix: u32): u64 | null {
  const value = parseU128(text, radix);
  return value === null || value.high !== 0n ? null : value.low;
}

export const parseUsize = (text: string, radix: u32): usize | null => parseUpTo(text, radix, 0x7fffffffffffn);

export function parseF64(text: string): raw64 | null {
  const x = Number(text);
  return text === "" || Number.isNaN(x) ? null : x;
}

const SIGN = 0x8000000000000000n;
const isNaN = (x: raw64): boolean => !rawEquals(x, x);
const withSignOf = (x: raw64, y: number): raw64 => rawOf((bitsOf(y) & 0x7fffffffffffffffn) | (bitsOf(x) & SIGN));
export const floatIsSignNegative = (x: raw64): boolean => bitsOf(x) >= SIGN;
export const floatAbs = (x: raw64): raw64 => rawOf(bitsOf(x) & 0x7fffffffffffffffn);
export const floatSqrt = (x: raw64): raw64 => rawSqrt(x);
export const floatFloor = (x: raw64): raw64 => (isNaN(x) ? x : Math.floor(numberOf(x)));
export const floatCeil = (x: raw64): raw64 => (isNaN(x) ? x : Math.ceil(numberOf(x)));
export const floatTrunc = (x: raw64): raw64 => (isNaN(x) ? x : Math.trunc(numberOf(x)));
export const floatRound = (x: raw64): raw64 => (isNaN(x) ? x : withSignOf(x, Math.round(Math.abs(numberOf(x)))));
export const floatMax = (a: raw64, b: raw64): raw64 => (isNaN(a) || a < b ? b : a);
export const floatMin = (a: raw64, b: raw64): raw64 => (isNaN(a) || b < a ? b : a);
export const orderOfFloats = (a: raw64, b: raw64): int | null => (a < b ? -1 : a > b ? 1 : rawEquals(a, b) ? 0 : null);

export function floatRoundTiesEven(x: raw64): raw64 {
  const size = Math.abs(numberOf(x));
  return size < 4503599627370496 ? withSignOf(x, size + 4503599627370496 - 4503599627370496) : x;
}

export const i64OfFloat = (x: raw64): i64 => (isNaN(x) ? 0n : x >= 9223372036854775808 ? I64_MAX : truncated(x));
export const i32OfFloat = (x: raw64): i32 => int(maxI64(minI64(i64OfFloat(x), 0x7fffffffn), -0x80000000n));

export function u64OfFloat(x: raw64): u64 {
  if (x >= 18446744073709551616) return U64_MAX;
  return x >= 9223372036854775808 ? wrapU64(truncated(x - 9223372036854775808)) | SIGN : wrapU64(maxI64(i64OfFloat(x), 0n));
}

/** Of what lies in the range of `i64` or `u64`. */
export const i128OfFloat = (x: raw64): Wide =>
  x >= 0 ? (x >= 18446744073709551616 ? new Wide(0n, 1n) : new Wide(u64OfFloat(x), 0n)) : Wide.signed(i64OfFloat(x));

/** The bits that a double has no room for count as one, so that it is only rounded once. */
export const f32OfU64 = (x: u64): raw32 =>
  Math.fround(Number(x >> 53n === 0n ? x : (x & wrapU64(~0x7ffn)) | ((x & 0x7ffn) === 0n ? 0n : 0x800n)));
export const f32OfI64 = (x: i64): raw32 => (x < 0n ? Math.fround(-f32OfU64(unsignedAbsI64(x))) : f32OfU64(wrapU64(x)));
export const bitWidthU32 = (a: u32): u32 => 32 - Math.clz32(a);
export const bitWidthUsize = (a: usize): u32 => 64 - clz64(u64(a));
export const saturatingAddU16 = (a: u16, b: u16): u16 => Math.min(a + b, 0xffff);
export const trailingOnesU32 = (a: u32): u32 => ctz64(wrapU64(~u64(a)));
export const unboundedShlU64 = (x: u64, by: u32): u64 => (by < 64 ? wrapU64(x << u64(by)) : 0n);
export const wrappingShlU32 = (x: u32, by: u32): u32 => (x << by) >>> 0;
export const reverseBitsU32 = (a: u32): u32 => ((reverseBitsU16(a & 0xffff) << 16) | reverseBitsU16(a >>> 16)) >>> 0;
export const checkedIlog2Usize = (a: usize): u32 | null => (a === 0 ? null : 63 - clz64(u64(a)));

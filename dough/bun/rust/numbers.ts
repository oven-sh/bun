import { ch, int, latin1, mulHigh, u64, wrapI64, wrapU64 } from "dough";
import { bytesOf, hexDigitValue, isAsciiDigit } from "./bytes.ts";

/** The number that `bytes` begin with. */
export function parseDouble(bytes: Uint8Array): number | null {
  const sign = bytes.length > 0 && (bytes[0] === ch("-") || bytes[0] === ch("+")) ? 1 : 0;
  const digit = sign < bytes.length && bytes[sign] === ch(".") ? sign + 1 : sign;
  return digit < bytes.length && isAsciiDigit(bytes[digit]) ? parseFloat(latin1(bytes)) : null;
}

/** The value and the number of the digits, of which there are eight at most. */
export function parseHexPrefix(input: Uint8Array, most: usize): [u32, usize] {
  let value: u32 = 0;
  let n = 0;
  for (; n < most && n < input.length; n++) {
    const digit = hexDigitValue(input[n]);
    if (digit === null) break;
    value = ((value << 4) | digit) >>> 0;
  }
  return [value, n];
}

/** There can be underscores between the digits. With the radix 0 a prefix says which it is. */
export function parseUnsigned(text: Uint8Array, given: u8): u64 | null {
  const prefix = given === 0 && text.length >= 2 && text[0] === ch("0") ? text[1] | 0x20 : 0;
  const named = prefix === ch("x") ? 16 : prefix === ch("o") ? 8 : prefix === ch("b") ? 2 : 0;
  const digits = text.subarray(named > 0 ? 2 : 0);
  const radix = given || named || 10;
  if (digits.length === 0 || digits[0] === ch("_") || digits[digits.length - 1] === ch("_")) return null;
  let value: u64 = 0n;
  for (const c of digits) {
    if (c === ch("_")) continue;
    const digit = hexDigitValue(c);
    if (digit === null || digit >= radix || mulHigh(value, u64(radix)) !== 0n) return null;
    const shifted = wrapU64(value * u64(radix));
    value = wrapU64(shifted + u64(digit));
    if (value < shifted) return null;
  }
  return value;
}

export function saturatedU32(x: number): u32 {
  return x >= 0xffffffff ? 0xffffffff : x > 0 ? x >>> 0 : 0;
}

export function parseI64(text: string): i64 | null {
  const isNegative = text.startsWith("-");
  const magnitude = parseUnsigned(bytesOf(isNegative || text.startsWith("+") ? text.slice(1) : text), 10);
  if (magnitude === null || text.includes("_") || magnitude > (isNegative ? 0x8000000000000000n : 0x7fffffffffffffffn)) return null;
  return isNegative ? wrapI64(wrapU64(0n - magnitude)) : wrapI64(magnitude);
}

export function checkedAbsI64(x: i64): i64 | null {
  return x === -0x8000000000000000n ? null : x < 0n ? -x : x;
}

export function checkedShlU64(x: u64, by: u32): u64 | null {
  return by < 64 ? wrapU64(x << u64(by)) : null;
}

export class U128 implements Value {
  constructor(
    readonly high: u64,
    readonly low: u64,
  ) {}

  and(b: U128): U128 {
    return new U128(this.high & b.high, this.low & b.low);
  }

  or(b: U128): U128 {
    return new U128(this.high | b.high, this.low | b.low);
  }

  not(): U128 {
    return new U128(wrapU64(~this.high), wrapU64(~this.low));
  }

  eq(b: U128): boolean {
    return this.high === b.high && this.low === b.low;
  }

  shl(by: u32): U128 {
    if (by >= 64) return new U128(wrapU64(this.low << u64(by & 63)), 0n);
    return new U128(wrapU64((this.high << u64(by)) | ((this.low >> 1n) >> u64(63 - by))), wrapU64(this.low << u64(by)));
  }

  shr(by: u32): U128 {
    if (by >= 64) return new U128(0n, this.high >> u64(by & 63));
    return new U128(this.high >> u64(by), wrapU64((this.low >> u64(by)) | ((this.high << 1n) << u64(63 - by))));
  }
}

export const saturatingAdd32 = (a: u32, b: u32): u32 => Math.min(a + b, 0xffffffff);
export const saturatingMul32 = (a: u32, b: u32): u32 => (b !== 0 && a > Math.trunc(0xffffffff / b) ? 0xffffffff : Math.imul(a, b) >>> 0);

/** What is larger than any length is as good as the largest. */
export function parseUsize(digits: Uint8Array): usize | null {
  const n = parseUnsigned(digits, 10);
  return n === null ? null : n > 0x7fffffffffffn ? 0x7fffffffffff : int(n);
}

export const ctz32 = (x: u32): u32 => (x === 0 ? 32 : 31 - Math.clz32(x & (0 - x)));

export class RadixInteger implements Value {
  private leading: u64 = 0n;
  private droppedBits = 0;
  private isInexact = false;

  pushDigit(bitsPerDigit: u32, digit: u32): void {
    if (this.leading >> u64(64 - bitsPerDigit) === 0n) this.leading = wrapU64(this.leading << u64(bitsPerDigit)) | u64(digit);
    else {
      this.droppedBits += bitsPerDigit;
      this.isInexact ||= digit !== 0;
    }
  }

  toNumber(): number {
    return Number(this.isInexact ? this.leading | 1n : this.leading) * 2 ** this.droppedBits;
  }
}

/** Of what has nothing but digits, a point and an exponent */
export function parseF64(text: string): number | null {
  const n = Number(text);
  return text === "" || Number.isNaN(n) ? null : n;
}

export const saturatedI32 = (n: int): i32 => Math.max(Math.min(n, 0x7fffffff), -0x80000000);

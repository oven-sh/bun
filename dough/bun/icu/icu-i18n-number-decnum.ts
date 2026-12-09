// Made by tools/from-rust/bun.sh.
import { bitOf, ch, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { NOTHING, cut, isAsciiDigit, isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, zeros } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { maxI64, minI64, usizeOf } from "../rust/integers.ts";
import { absI64, reverseBytes } from "../rust/rare.ts";
import { DEFAULT_DIGITS, INLINE_DIGITS, MAX_MAGNITUDE } from "./constants.ts";
import { U_DECIMAL_NUMBER_SYNTAX_ERROR, U_ILLEGAL_ARGUMENT_ERROR, U_INTERNAL_PROGRAM_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DecNum, DecimalLiteral, DigitBytesKind } from "./records-3.ts";
import type { DigitBytes } from "./records-3.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { digitsToDouble } from "./icu-i18n-double-conversion.ts";
import { fnsCopyAt_U8 } from "./icu-common-slice-ext.ts";
import { deferOom_VecU8 } from "./icu-common-memory.ts";

export function digitBytesDefault(): DigitBytes {
  "use inline";
  return { kind: DigitBytesKind.Heap, value: pinned(new Buf()) };
}

/** Returns at least `count` zeros. */
export function digitBytesZeros(count: usize): DigitBytes {
  "use inline";
  if (count <= INLINE_DIGITS) {
    return { kind: DigitBytesKind.Inline, value: zeros(40) };
  }
  const all = pinned(new Buf());
  all.resize(count, 0);
  return { kind: DigitBytesKind.Heap, value: all };
}

export function digitBytesCopyOf(digits: Bytes): DigitBytes {
  if (digits.length > INLINE_DIGITS) {
    const x = pinned(Buf.of(digits));
    return { kind: DigitBytesKind.Heap, value: x };
  }
  const array: Bytes = zeros(40);
  fnsCopyAt_U8(array, 0, digits);
  return { kind: DigitBytesKind.Inline, value: kept(array) };
}

export function withoutTrailingZeros(digits: Bytes): Bytes {
  const x = digits.length;
  let count = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    const item = digits[i];
    if (item !== ch("0")) break;
    count++;
  }
  const to = x - count;
  let x2: Bytes;
  if (to <= digits.length) {
    const value: Bytes = cut(digits, 0, to);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  return x2;
}

export function numberDecnumSplitSign(text: Bytes): [boolean, Bytes] {
  if (text.length >= 1 && text[0] === ch("-")) {
    const rest: Bytes = cut(text, 1);
    return [true, rest];
  }
  if (text.length >= 1 && text[0] === ch("+")) {
    const rest: Bytes = cut(text, 1);
    return [false, rest];
  }
  return [false, text];
}

export function decimalLiteralParse(text: Bytes): DecimalLiteral | null {
  let count = 0;
  for (const item of text) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  const x: [Bytes, Bytes] = count <= text.length ? [cut(text, 0, count), cut(text, count)] : [NOTHING, NOTHING];
  const integer: Bytes = x[0];
  const rest: Bytes = x[1];
  let fraction: Bytes;
  let rest2: Bytes;
  if (rest.length >= 1 && rest[0] === ch(".")) {
    const rest3: Bytes = cut(rest, 1);
    let count2 = 0;
    for (const item of rest3) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    const pair: [Bytes, Bytes] = count2 <= rest3.length ? [cut(rest3, 0, count2), cut(rest3, count2)] : [NOTHING, NOTHING];
    fraction = pair[0];
    rest2 = pair[1];
  } else {
    fraction = ALL_LOCALES_TABLE;
    rest2 = rest;
  }
  if (integer.length === 0 && fraction.length === 0) return null;
  let exponent: i64;
  if (rest2.length === 0) {
    exponent = 0n;
  } else if (rest2.length >= 1 && (rest2[0] === ch("e") || rest2[0] === ch("E"))) {
    const rest3: Bytes = cut(rest2, 1);
    const x2: [boolean, Bytes] = numberDecnumSplitSign(rest3);
    const isNegative = x2[0];
    const rest4: Bytes = x2[1];
    let count2 = 0;
    for (const item of rest4) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    const x3: [Bytes, Bytes] = count2 <= rest4.length ? [cut(rest4, 0, count2), cut(rest4, count2)] : [NOTHING, NOTHING];
    if (!(x3[0].length >= 1 && x3[1].length === 0)) return null;
    const digits: Bytes = x3[0];
    let sum: i64 = 0n;
    for (const item of digits) {
      sum = minI64(wrapI64(wrapI64(sum * 10n) + i64((item - ch("0")) & 255)), 0xffffffffn);
    }
    if (isNegative) {
      exponent = -sum;
    } else {
      exponent = sum;
    }
  } else {
    return null;
  }
  return new DecimalLiteral(integer, fraction, exponent);
}

/** Returns the double nearest to `text`, or `None` unless all of `text` is a number. The empty text is 0. */
export function stringToDouble(text: Bytes): number | null {
  if (text.length === 0) return 0;
  const x: [boolean, Bytes] = numberDecnumSplitSign(text);
  const isNegative = x[0];
  const text2: Bytes = x[1];
  const x2: DecimalLiteral | null = decimalLiteralParse(text2);
  if (x2 === null) return null;
  const all = x2.integer;
  const all2 = x2.fraction;
  let count = 0;
  outer: {
    for (const item of all) {
      if (item !== ch("0")) break outer;
      count++;
    }
    for (const item of all2) {
      if (item !== ch("0")) break outer;
      count++;
    }
  }
  const point: i64 = wrapI64(i64(x2.integer.length) - i64(count) + x2.exponent);
  let result: Pinned<Buf> | ThrownUErrorCode;
  try {
    const all3 = pinned(new Buf());
    {
      for (let i = all2.length - 1; i >= 0; i--) {
        all3.push((all2[i] - ch("0")) & 255);
      }
      for (let i = all.length - 1; i >= 0; i--) {
        all3.push((all[i] - ch("0")) & 255);
      }
    }
    result = all3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const x3: Pinned<Buf> | null = deferOom_VecU8(result);
  if (x3 === null) return null;
  x3.truncate(x3.length - count);
  const magnitude: number = digitsToDouble(x3.bytes(), point);
  return isNegative ? -magnitude : magnitude;
}

/** Parses "-12.5e3" or "-infinity" and drops trailing zeros. */
export function decNumParse(text: Bytes): DecNum {
  if (text.length >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const precision = Math.max(text.length, DEFAULT_DIGITS) | 0;
  const x: [boolean, Bytes] = numberDecnumSplitSign(text);
  const isNegative = x[0];
  const text2: Bytes = x[1];
  if (isText(text2, "infinity")) return new DecNum(true, isNegative, 0, digitBytesDefault(), 0);
  const x2: DecimalLiteral | null = decimalLiteralParse(text2);
  if (x2 === null) throw new ThrownUErrorCode(U_DECIMAL_NUMBER_SYNTAX_ERROR);
  const integer: Bytes = x2.integer;
  const fraction: Bytes = x2.fraction;
  const exponent: i64 = x2.exponent;
  const x3 = wrapI64(exponent - i64(fraction.length));
  if (!(x3 >= -0x80000000n && x3 <= 0x7fffffffn)) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const exponent2 = int(x3);
  let count = 0;
  for (const item of integer) {
    if (item !== ch("0")) break;
    count++;
  }
  let x4: Bytes;
  if (count <= integer.length) {
    const value: Bytes = cut(integer, count);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  let fraction2: Bytes;
  if (x4.length === 0) {
    let count2 = 0;
    for (const item of fraction) {
      if (item !== ch("0")) break;
      count2++;
    }
    let x5: Bytes;
    if (count2 <= fraction.length) {
      const value: Bytes = cut(fraction, count2);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    fraction2 = x5;
  } else {
    fraction2 = fraction;
  }
  const length = (x4.length + fraction2.length) | 0;
  const isTooLow =
    exponent2 < ((0 - MAX_MAGNITUDE - (Math.max(length, 1) - 1)) | 0) &&
    (length !== 0 || exponent2 < ((0 - MAX_MAGNITUDE - ((precision - 1) | 0)) | 0));
  if (isTooLow || exponent2 > MAX_MAGNITUDE - (Math.max(length, 1) - 1)) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const fraction3: Bytes = withoutTrailingZeros(fraction2);
  const integer2: Bytes = fraction3.length === 0 ? withoutTrailingZeros(x4) : x4;
  const count2 = integer2.length + fraction3.length;
  const exponent3 = (exponent2 + ((length - (count2 | 0)) | 0)) | 0;
  const number = pinned(new DecNum(false, isNegative, exponent3, digitBytesZeros(count2), count2));
  const x6 = number.bytes;
  let x5: Bytes;
  if (x6.kind === DigitBytesKind.Inline) {
    const digits = x6.value;
    x5 = digits;
  } else {
    const digits = x6.value;
    x5 = digits.bytes();
  }
  const at = fraction3.length;
  const x7: [Bytes, Bytes] = at <= x5.length ? [cut(x5, 0, at), cut(x5, at)] : [NOTHING, NOTHING];
  const low: Bytes = x7[0];
  const high: Bytes = x7[1];
  const count3 = Math.min(low.length, fraction3.length);
  for (let i = 0; i < count3; i++) {
    const c = fraction3[fraction3.length - 1 - i];
    low[i] = (c - ch("0")) & 255;
  }
  const count4 = Math.min(high.length, integer2.length);
  for (let i = 0; i < count4; i++) {
    const c = integer2[integer2.length - 1 - i];
    high[i] = (c - ch("0")) & 255;
  }
  return number.moved();
}

/** Returns `digits` (least significant first) * 10^`exponent`. */
export function decNumFromDigits(digits: Bytes, exponent: i32, isNegative: boolean): DecNum {
  const count = digits.length;
  if (!(count >= 1 && count <= 0x3b9ac9ff) || !(absI64(i64(exponent) + i64(count) - 1n) <= i64(MAX_MAGNITUDE)))
    throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const bytes: DigitBytes = digitBytesCopyOf(digits);
  return new DecNum(false, isNegative, exponent, bytes, count);
}

/** Returns the exact product of two finite numbers other than zero. Fails if it exceeds the precision or the range. */
export function decNumMultiply(decNum: Pinned<DecNum>, rhs: Pinned<DecNum>): DecNum {
  const maxDigits = decNum.count + rhs.count;
  if (maxDigits - 1 > Math.max(decNum.count, DEFAULT_DIGITS)) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  let bytes: DigitBytes = digitBytesZeros(maxDigits);
  const x2 = rhs.bytes;
  let x: Bytes;
  if (x2.kind === DigitBytesKind.Inline) {
    const digits = x2.value;
    x = digits;
  } else {
    const digits = x2.value;
    x = digits.bytes();
  }
  let x3: Bytes;
  if (rhs.count <= x.length) {
    const value: Bytes = cut(x, 0, rhs.count);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  for (let shift = 0; shift < x3.length; shift++) {
    const factor = x3[shift];
    let carry: u32 = 0;
    const x5 = bytes;
    let x4: Bytes;
    if (x5.kind === DigitBytesKind.Inline) {
      const digits = x5.value;
      x4 = digits;
    } else {
      const digits = x5.value;
      x4 = digits.bytes();
    }
    const x7 = decNum.bytes;
    let x6: Bytes;
    if (x7.kind === DigitBytesKind.Inline) {
      const digits = x7.value;
      x6 = digits;
    } else {
      const digits = x7.value;
      x6 = digits.bytes();
    }
    let x8: Bytes;
    if (decNum.count <= x6.length) {
      const value: Bytes = cut(x6, 0, decNum.count);
      x8 = value;
    } else {
      x8 = NOTHING;
    }
    const all: Lasting<u8[]> = [0];
    const count = x8.length;
    const count2 = count + 1;
    const count3 = Math.min(x4.length - shift, count2);
    for (let i = 0; i < count3; i++) {
      const digit = i < count ? x8[i] : all[i - count];
      carry = (carry + (x4[shift + i] + digit * factor)) >>> 0;
      x4[shift + i] = carry % 10;
      carry = 0 + Math.trunc(carry / 10);
    }
  }
  const x5 = bytes as DigitBytes;
  let x4: Bytes;
  if (x5.kind === DigitBytesKind.Inline) {
    const digits = x5.value;
    x4 = digits;
  } else {
    const digits = x5.value;
    x4 = digits.bytes();
  }
  const at = maxDigits - 1;
  let x6: u8;
  if (at < x4.length) {
    const value = x4[at];
    x6 = value;
  } else {
    x6 = 0;
  }
  const count = maxDigits - bitOf(x6 === 0);
  const exponent: i64 = i64(decNum.exponent) + i64(rhs.exponent);
  if (count > Math.max(decNum.count, DEFAULT_DIGITS) || !(absI64(exponent + i64(count) - 1n) <= i64(MAX_MAGNITUDE)))
    throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  return new DecNum(false, decNum.isNegative !== rhs.isNegative, int(exponent & 0xffffffffn) | 0, bytes, count);
}

/** Returns the quotient of two finite numbers, rounded half to even. `rhs` has at most 17 digits. */
export function decNumDivide(decNum: Pinned<DecNum>, rhs: Pinned<DecNum>): DecNum {
  const x2 = rhs.bytes;
  let x: Bytes;
  if (x2.kind === DigitBytesKind.Inline) {
    const digits = x2.value;
    x = digits;
  } else {
    const digits = x2.value;
    x = digits.bytes();
  }
  let x3: Bytes;
  if (rhs.count <= x.length) {
    const value: Bytes = cut(x, 0, rhs.count);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  let sum: u64 = 0n;
  for (let i = x3.length - 1; i >= 0; i--) {
    sum = wrapU64(wrapU64(sum * 10n) + u64(x3[i]));
  }
  if (sum === 0n) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  const narrow: u32 | null = sum <= 0xffffn ? int(sum) : null;
  const precision = Math.max(decNum.count, DEFAULT_DIGITS);
  const bytes: DigitBytes = digitBytesZeros(precision + 1);
  let bytes2: DigitBytes = bytes as DigitBytes;
  let count: usize = 0 as usize;
  let exponent: i64 = i64(decNum.exponent) - i64(rhs.exponent) + i64(decNum.count);
  const x5 = decNum.bytes;
  let x4: Bytes;
  if (x5.kind === DigitBytesKind.Inline) {
    const digits = x5.value;
    x4 = digits;
  } else {
    const digits = x5.value;
    x4 = digits.bytes();
  }
  let x6: Bytes;
  if (decNum.count <= x4.length) {
    const value: Bytes = cut(x4, 0, decNum.count);
    x6 = value;
  } else {
    x6 = NOTHING;
  }
  let dividend: Bytes = x6;
  let remainder: u64 = 0n as u64;
  while (count <= precision) {
    const left: Bytes = dividend;
    if (left.length > 0) dividend = cut(left, 0, left.length - 1);
    const next: u8 | null = left.length > 0 ? left[left.length - 1] : null;
    if (next === null && remainder === 0n) break;
    remainder = wrapU64(wrapU64(remainder * 10n) + (next !== null ? u64(next) : 0n));
    if (remainder >= sum || count !== 0) {
      const digit: u64 = narrow !== null ? u64(0 + Math.trunc(int(remainder & 0xffffffffn) / narrow)) : remainder / sum;
      remainder = wrapU64(remainder - wrapU64(digit * sum));
      const x8 = bytes2;
      let x7: Bytes;
      if (x8.kind === DigitBytesKind.Inline) {
        const digits = x8.value;
        x7 = digits;
      } else {
        const digits = x8.value;
        x7 = digits.bytes();
      }
      const value = int(digit & 255n);
      const at = count;
      if (at < x7.length) x7[at] = value;
      count++;
    }
    exponent = wrapI64(exponent - 1n);
  }
  const magnitude: i64 = wrapI64(wrapI64(exponent + i64(count)) - 1n);
  const resultExponent: i64 = maxI64(exponent, wrapI64(maxI64(magnitude, -i64(MAX_MAGNITUDE)) - i64(precision) + 1n));
  const x7 = wrapI64(wrapI64(magnitude - resultExponent) + 1n);
  const kept2: usize | null = x7 >= 0n ? usizeOf(wrapU64(x7)) : null;
  const x9 = bytes2 as DigitBytes;
  let x8: Bytes;
  if (x9.kind === DigitBytesKind.Inline) {
    const digits = x9.value;
    x8 = digits;
  } else {
    const digits = x9.value;
    x8 = digits.bytes();
  }
  const to = kept2 ?? 0;
  let x10: Bytes;
  if (to <= x8.length) {
    const value: Bytes = cut(x8, 0, to);
    x10 = value;
  } else {
    x10 = NOTHING;
  }
  const x12 = bytes2 as DigitBytes;
  let x11: Bytes;
  if (x12.kind === DigitBytesKind.Inline) {
    const digits = x12.value;
    x11 = digits;
  } else {
    const digits = x12.value;
    x11 = digits.bytes();
  }
  const from = kept2 ?? 0;
  let x13: Bytes;
  if (from <= count && count <= x11.length) {
    const value: Bytes = cut(x11, from, count);
    x13 = value;
  } else {
    x13 = NOTHING;
  }
  const isZero = (digits: Bytes): boolean => remainder === 0n && digits.every(x14 => x14 === 0);
  if (magnitude < -i64(MAX_MAGNITUDE) && isZero(x13)) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  let holds: boolean;
  if (x13.length > 0) {
    const rest = cut(x13, 1);
    const first = x13[0];
    const rest2 = rest;
    const x15 = first < 5 ? -1 : bitOf(first > 5);
    holds = !(x15 < 0) && (x15 === 0 ? !isZero(rest2) || (x10.length > 0 && x10[x10.length - 1] % 2 === 1) : true);
  } else {
    holds = false;
  }
  count = x10.length;
  const x15 = bytes2 as DigitBytes;
  let x14: Bytes;
  if (x15.kind === DigitBytesKind.Inline) {
    const digits = x15.value;
    x14 = digits;
  } else {
    const digits = x15.value;
    x14 = digits.bytes();
  }
  let x16: Bytes;
  if (count <= x14.length) {
    const value: Bytes = cut(x14, 0, count);
    x16 = value;
  } else {
    x16 = NOTHING;
  }
  reverseBytes(x16);
  if (holds && kept2 !== null) {
    let count2 = 0;
    for (const item of x16) {
      if (item !== 9) break;
      count2++;
    }
    const count3 = Math.min(x16.length, count2);
    for (let i = 0; i < count3; i++) {
      x16[i] = 0 as u8;
    }
    if (count2 < x16.length) {
      x16[count2] = (x16[count2] + 1) & 255;
    } else {
      const x18 = bytes2 as DigitBytes;
      let x17: Bytes;
      if (x18.kind === DigitBytesKind.Inline) {
        const digits = x18.value;
        x17 = digits;
      } else {
        const digits = x18.value;
        x17 = digits.bytes();
      }
      const at = count;
      if (at < x17.length) x17[at] = 1;
      count++;
    }
  }
  const isNegative = decNum.isNegative !== rhs.isNegative;
  if (wrapI64(wrapI64(resultExponent + i64(count)) - 1n) > i64(MAX_MAGNITUDE))
    return new DecNum(true, isNegative, 0, digitBytesDefault(), 0);
  return new DecNum(false, isNegative, int(resultExponent & 0xffffffffn) | 0, bytes2, count);
}

"use on demand";
"use among threads";
import { Buf, charInBytes, orderOfBytes, textOf, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiUpper, lower, storeWtf8 } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { fromU32, isDigit, toDigit } from "../../../../rust/integers.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { floatIn, numberTotalCmp } from "../../../../rust/rare.ts";
import { isWhitespaceChar, toLowercaseChar } from "../../../../rust/texts.ts";
import { Pulled, type SliceOf, Vec, orderOfAll, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, floatOf, int, latin1, letters, subarray, u64, wrapU64 } from "dough";
import { FormatDouble } from "../../../bun-core/fmt.ts";
import { isJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8ToUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { columnFlagsNe, u16Cmp, u8Cmp, u8NePartialEq } from "../../../common/answers.ts";
import { toLowerCase } from "../../../lint/utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";

function u8Code(self: u8): u32 {
  return self;
}

function u16Code(self: u16): u32 {
  return self;
}

/**
 * Lowercases each character on its own, which is how the `natord` crate ignores case. Not `text.toLowerCase()`, which
 * maps a sigma at the end of a word to a different letter.
 */
export function lowercase(text: Bytes): Buf {
  const out = pinned(new Buf(text.length));
  for (let next: usize = 0; next < text.length;) {
    const found = charInBytes(text, next);
    next = next + found[1];
    for (const lower of toLowercaseChar(found[0])) {
      const room = zeros(4);
      const length = storeWtf8(room, lower);
      out.addText(latin1(room.subarray(0, length)));
    }
  }
  return out.moved();
}

function utf16(text: Bytes, isLowercased: boolean): Vec<u16> {
  if (isLowercased) return wtf8ToUtf16(cowDeref_U8s(toLowerCase(text)));
  return wtf8ToUtf16(text);
}

function compareIsDigit<T>(unit: T, code: (self: T) => u32): boolean {
  "use inline";
  switch (code(unit)) {
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
      return true;
    default:
      return false;
  }
}

function digitsAt(text: Lasting<u16[]>, at: usize): usize {
  const all: Lasting<u16[]> = at <= text.length ? subarray(text, at) : [];
  let count = 0;
  for (const item of all) {
    if (!compareIsDigit<u16>(item, u16Code)) break;
    count++;
  }
  return count;
}

function digitsAt_U8(text: Bytes, at: usize): usize {
  const all = at <= text.length ? cut(text, at) : NOTHING;
  let count = 0;
  for (const item of all) {
    if (!compareIsDigit<u8>(item, u8Code)) break;
    count++;
  }
  return count;
}

function asciiOf<T, U extends SliceOf<T>>(text: U, code: (self: T) => u32): string {
  const all = pinned(new Vec<u32>());
  all.reserve(text.length);
  for (const item of text) {
    const fromU322 = fromU32(code(item));
    all.push(fromU322 !== null && isAsciiCode(fromU322) ? fromU322 : ch("?"));
  }
  return textOf(all.all());
}

function compareStartsWith<T extends number, U extends SliceOf<T>>(text: U, prefix: Bytes, code: (self: T) => u32): boolean {
  "use inline";
  if (text.length < prefix.length) return false;
  const count = Math.min(text.length, prefix.length);
  return allFrom(0, count, i => code(text[i]) === prefix[i]);
}

/** How many units at the start of `text` form a `StrUnsignedDecimalLiteral` other than `Infinity`. */
function decimalLiteralLen(text: Lasting<u16[]>): usize {
  const whole = digitsAt(text, 0);
  let len: usize = whole;
  let fraction: usize = 0;
  const at = len;
  if (at < text.length && u16Code(text[at]) === 46) {
    fraction = digitsAt(text, len + 1);
    if (whole > 0 || fraction > 0) len += 1 + fraction;
  }
  if (whole === 0 && fraction === 0) return 0;
  if (len < text.length) {
    const unit = text[len];
    const unitCode = u16Code(unit);
    if (unitCode === 69 || unitCode === 101) {
      const at = len + 1;
      const sign = bitOf(at < text.length && holdsFor(text[at], unit => holdsFor(u16Code(unit), code2 => code2 === 43 || code2 === 45)));
      const exponent = digitsAt(text, len + 1 + sign);
      if (exponent > 0) len += 1 + sign + exponent;
    }
  }
  return len;
}

/** How many units at the start of `text` form a `StrUnsignedDecimalLiteral` other than `Infinity`. */
function decimalLiteralLen_U8(text: Bytes): usize {
  const whole = digitsAt_U8(text, 0);
  let len: usize = whole;
  let fraction: usize = 0;
  const at = len;
  if (at < text.length && u8Code(text[at]) === 46) {
    fraction = digitsAt_U8(text, len + 1);
    if (whole > 0 || fraction > 0) len += 1 + fraction;
  }
  if (whole === 0 && fraction === 0) return 0;
  if (len < text.length) {
    const unit = text[len];
    const unitCode = u8Code(unit);
    if (unitCode === 69 || unitCode === 101) {
      const at = len + 1;
      const sign = bitOf(at < text.length && holdsFor(text[at], unit => holdsFor(u8Code(unit), code2 => code2 === 43 || code2 === 45)));
      const exponent = digitsAt_U8(text, len + 1 + sign);
      if (exponent > 0) len += 1 + sign + exponent;
    }
  }
  return len;
}

/** `parseFloat(text)`. `null` is `NaN`. */
function parseFloat(text: Lasting<u16[]>): number | null {
  let count = 0;
  for (const item of text) {
    if (!isJsWhitespace(u16Code(item))) break;
    count++;
  }
  const text2 = subarray(text, count);
  const sign = bitOf(text2.length > 0 && holdsFor(text2[0], unit => holdsFor(u16Code(unit), code2 => code2 === 43 || code2 === 45)));
  const isNegative = sign === 1 && u16Code(text2[0]) === 45;
  const unsigned = subarray(text2, sign);
  const starts = compareStartsWith(unsigned, letters("Infinity"), u16Code);
  let value: number;
  if (starts) {
    value = floatOf(0x7ff0000000000000n);
  } else {
    const len = decimalLiteralLen(unsigned);
    if (len === 0) return null;
    if (len <= 15 && digitsAt(unsigned, 0) === len) {
      // Nearly always just a few digits.
      let sum: u64 = 0n;
      for (let i = 0; i < len; i++) sum = wrapU64(wrapU64(sum * 10n) + u64((u16Code(unsigned[i]) - 48) >>> 0));
      value = Number(sum);
    } else {
      const float = floatIn(asciiOf(subarray(unsigned, 0, len), u16Code));
      if (float === null) return null;
      value = float;
    }
  }
  return isNegative ? -value : value;
}

/** `parseFloat(text)`. `null` is `NaN`. */
function parseFloat_U8(text: Bytes): number | null {
  let count = 0;
  for (const item of text) {
    if (!isJsWhitespace(u8Code(item))) break;
    count++;
  }
  const text2 = cut(text, count);
  const sign = bitOf(text2.length > 0 && holdsFor(text2[0], unit => holdsFor(u8Code(unit), code2 => code2 === 43 || code2 === 45)));
  const isNegative = sign === 1 && u8Code(text2[0]) === 45;
  const unsigned = cut(text2, sign);
  const starts = compareStartsWith(unsigned, letters("Infinity"), u8Code);
  let value: number;
  if (starts) {
    value = floatOf(0x7ff0000000000000n);
  } else {
    const len = decimalLiteralLen_U8(unsigned);
    if (len === 0) return null;
    if (len <= 15 && digitsAt_U8(unsigned, 0) === len) {
      // Nearly always just a few digits.
      let sum: u64 = 0n;
      for (let i = 0; i < len; i++) sum = wrapU64(wrapU64(sum * 10n) + u64((u8Code(unsigned[i]) - 48) >>> 0));
      value = Number(sum);
    } else {
      const float = floatIn(asciiOf(cut(unsigned, 0, len), u8Code));
      if (float === null) return null;
      value = float;
    }
  }
  return isNegative ? -value : value;
}

/** `isNaN(text)` */
function isNanAsNumber(text: Lasting<u16[]>): boolean {
  // Fast path: nearly all text starts with one of these.
  if (text.length > 0) {
    const unit = text[0];
    const unitCode = u16Code(unit);
    if (
      (unitCode >= 33 && unitCode <= 42) ||
      unitCode === 44 ||
      unitCode === 46 ||
      unitCode === 47 ||
      (unitCode >= 58 && unitCode <= 72) ||
      (unitCode >= 74 && unitCode <= 126)
    )
      return true;
  }
  let count = 0;
  for (const item of text) {
    if (!isJsWhitespace(u16Code(item))) break;
    count++;
  }
  const x = text.length;
  let count2 = 0;
  for (let i = text.length - 1; i >= count; i--) {
    if (!isJsWhitespace(u16Code(text[i]))) break;
    count2++;
  }
  const end = x - count2;
  const text2 = subarray(text, count, end);
  if (text2.length === 0) return false;
  if (text2.length > 2 && u16Code(text2[0]) === 48) {
    const code2 = (u16Code(text2[1]) | 32) >>> 0;
    let radix: u32;
    switch (code2) {
      case 120:
        radix = 16;
        break;
      case 111:
        radix = 8;
        break;
      case 98:
        radix = 2;
        break;
      default:
        radix = 0;
    }
    if (radix !== 0) {
      return !allFrom(2, text2.length, i => {
        const unit = text2[i];
        const fromU322 = fromU32(u16Code(unit));
        return fromU322 !== null && isDigit(fromU322, radix);
      });
    }
  }
  const code2 = u16Code(text2[0]);
  const sign = bitOf(code2 === 43 || code2 === 45);
  const unsigned = subarray(text2, sign);
  return !(
    (unsigned.length === 8 && compareStartsWith(unsigned, letters("Infinity"), u16Code)) ||
    (unsigned.length !== 0 && decimalLiteralLen(unsigned) === unsigned.length)
  );
}

/** `isNaN(text)` */
function isNanAsNumber_U8(text: Bytes): boolean {
  // Fast path: nearly all text starts with one of these.
  if (text.length > 0) {
    const unit = text[0];
    const unitCode = u8Code(unit);
    if (
      (unitCode >= 33 && unitCode <= 42) ||
      unitCode === 44 ||
      unitCode === 46 ||
      unitCode === 47 ||
      (unitCode >= 58 && unitCode <= 72) ||
      (unitCode >= 74 && unitCode <= 126)
    )
      return true;
  }
  let count = 0;
  for (const item of text) {
    if (!isJsWhitespace(u8Code(item))) break;
    count++;
  }
  const x = text.length;
  let count2 = 0;
  for (let i = text.length - 1; i >= count; i--) {
    if (!isJsWhitespace(u8Code(text[i]))) break;
    count2++;
  }
  const end = x - count2;
  const text2 = cut(text, count, end);
  if (text2.length === 0) return false;
  if (text2.length > 2 && u8Code(text2[0]) === 48) {
    const code2 = (u8Code(text2[1]) | 32) >>> 0;
    let radix: u32;
    switch (code2) {
      case 120:
        radix = 16;
        break;
      case 111:
        radix = 8;
        break;
      case 98:
        radix = 2;
        break;
      default:
        radix = 0;
    }
    if (radix !== 0) {
      return !allFrom(2, text2.length, i => {
        const unit = text2[i];
        const fromU322 = fromU32(u8Code(unit));
        return fromU322 !== null && isDigit(fromU322, radix);
      });
    }
  }
  const code2 = u8Code(text2[0]);
  const sign = bitOf(code2 === 43 || code2 === 45);
  const unsigned = cut(text2, sign);
  return !(
    (unsigned.length === 8 && compareStartsWith(unsigned, letters("Infinity"), u8Code)) ||
    (unsigned.length !== 0 && decimalLiteralLen_U8(unsigned) === unsigned.length)
  );
}

/** True if all of `text` matches `[+-]?(0|[1-9]\d*)(\.\d*)?([eE][+-]?\d+)?`. */
function compareIsNumber(text: Lasting<u16[]>): boolean {
  let at: usize = bitOf(text.length > 0 && holdsFor(text[0], unit => holdsFor(u16Code(unit), code2 => code2 === 43 || code2 === 45)));
  const at2 = at;
  const x = at2 < text.length ? u16Code(text[at2]) : null;
  if (x !== null && x === 48) {
    at++;
  } else if (x !== null && x >= 49 && x <= 57) {
    const more = digitsAt(text, at);
    at += more;
  } else {
    return false;
  }
  if (at < text.length && u16Code(text[at]) === 46) {
    const more = 1 + digitsAt(text, at + 1);
    at += more;
  }
  if (at < text.length) {
    const unit = text[at];
    const unitCode = u16Code(unit);
    if (unitCode === 69 || unitCode === 101) {
      const at2 = at + 1;
      const sign = bitOf(at2 < text.length && holdsFor(text[at2], unit => holdsFor(u16Code(unit), code2 => code2 === 43 || code2 === 45)));
      const exponent = digitsAt(text, at + 1 + sign);
      if (exponent === 0) return false;
      at += 1 + sign + exponent;
    }
  }
  return at === text.length;
}

/** True if all of `text` matches `[+-]?(0|[1-9]\d*)(\.\d*)?([eE][+-]?\d+)?`. */
function isNumber_U8(text: Bytes): boolean {
  let at: usize = bitOf(text.length > 0 && holdsFor(text[0], unit => holdsFor(u8Code(unit), code2 => code2 === 43 || code2 === 45)));
  const at2 = at;
  const x = at2 < text.length ? u8Code(text[at2]) : null;
  if (x !== null && x === 48) {
    at++;
  } else if (x !== null && x >= 49 && x <= 57) {
    const more = digitsAt_U8(text, at);
    at += more;
  } else {
    return false;
  }
  if (at < text.length && u8Code(text[at]) === 46) {
    const more = 1 + digitsAt_U8(text, at + 1);
    at += more;
  }
  if (at < text.length) {
    const unit = text[at];
    const unitCode = u8Code(unit);
    if (unitCode === 69 || unitCode === 101) {
      const at2 = at + 1;
      const sign = bitOf(at2 < text.length && holdsFor(text[at2], unit => holdsFor(u8Code(unit), code2 => code2 === 43 || code2 === 45)));
      const exponent = digitsAt_U8(text, at + 1 + sign);
      if (exponent === 0) return false;
      at += 1 + sign + exponent;
    }
  }
  return at === text.length;
}

/** `text`'s value if all of it matches `0x[0-9a-f]+`, case-insensitively. */
function hexadecimal(text: Lasting<u16[]>): number | null {
  if (!(2 <= text.length && 2 !== text.length)) return null;
  const digits = subarray(text, 2);
  if (u16Code(text[0]) !== 48 || (u16Code(text[1]) | 32) >>> 0 !== 120) return null;
  let sum: number | null = 0;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (value: number, unit: u16): number | null => {
      const fromU322 = fromU32(u16Code(unit));
      if (fromU322 === null) return null;
      const digit = toDigit(fromU322, 16);
      if (digit === null) return null;
      return value * 16 + digit;
    };
    sum = f(sum, digit);
  }
  return sum;
}

/** `text`'s value if all of it matches `0x[0-9a-f]+`, case-insensitively. */
function hexadecimal_U8(text: Bytes): number | null {
  if (!(2 <= text.length && 2 !== text.length)) return null;
  const digits = cut(text, 2);
  if (u8Code(text[0]) !== 48 || (u8Code(text[1]) | 32) >>> 0 !== 120) return null;
  let sum: number | null = 0;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (value: number, unit: u8): number | null => {
      const fromU322 = fromU32(u8Code(unit));
      if (fromU322 === null) return null;
      const digit = toDigit(fromU322, 16);
      if (digit === null) return null;
      return value * 16 + digit;
    };
    sum = f(sum, digit);
  }
  return sum;
}

/** `text`'s chunks: runs of digits and the text between them. A number is one chunk. */
class Chunks<T extends number, U extends SliceOf<T>> implements Value {
  constructor(
    public text: U,
    public at: usize,
    readonly isWhole: boolean,
  ) {}

  static new(text: Lasting<u16[]>): Chunks<u16, Lasting<u16[]>> {
    "use inline";
    return new Chunks<u16, Lasting<u16[]>>(text, 0, text.length === 0 || compareIsNumber(text) || hexadecimal(text) !== null);
  }

  static newU8(text: Bytes): Chunks<u8, Bytes> {
    "use inline";
    return new Chunks<u8, Bytes>(text, 0, text.length === 0 || isNumber_U8(text) || hexadecimal_U8(text) !== null);
  }

  next(this: Pinned<Chunks<u16, Lasting<u16[]>>>): Lasting<u16[]> | null {
    if (this.at > this.text.length) return null;
    const rest = subarray(this.text, this.at);
    if (rest.length === 0) return null;
    const first = rest[0];
    let len: usize;
    if (this.isWhole) {
      len = rest.length;
    } else {
      let count = 0;
      for (const item of rest) {
        if (compareIsDigit<u16>(item, u16Code) !== compareIsDigit<u16>(first, u16Code)) break;
        count++;
      }
      len = count;
    }
    this.at += len;
    return subarray(rest, 0, len);
  }

  next_2(this: Pinned<Chunks<u8, Bytes>>): Bytes | null {
    if (this.at > this.text.length) return null;
    const rest = cut(this.text, this.at);
    if (rest.length === 0) return null;
    const first = rest[0];
    let len: usize;
    if (this.isWhole) {
      len = rest.length;
    } else {
      let count = 0;
      for (const item of rest) {
        if (compareIsDigit<u8>(item, u8Code) !== compareIsDigit<u8>(first, u8Code)) break;
        count++;
      }
      len = count;
    }
    this.at += len;
    return cut(rest, 0, len);
  }
}

const enum ValueKind {
  Number,
  Text,
}
type CompareValueU16<T, U> =
  { readonly kind: ValueKind.Number; readonly value: number } | { readonly kind: ValueKind.Text; readonly value: U };

/** `!(chunk || '').match(/^0/) && parseFloat(chunk) || chunk || 0` */
function valueOf(chunk: Lasting<u16[]> | null): CompareValueU16<u16, Lasting<u16[]>> {
  if (!(chunk !== null && chunk.length !== 0)) return { kind: ValueKind.Number, value: 0 };
  const number2 = parseFloat(chunk);
  if (number2 !== null && u16Code(chunk[0]) !== 48 && number2 !== 0) return { kind: ValueKind.Number, value: number2 };
  return { kind: ValueKind.Text, value: chunk };
}

/** `!(chunk || '').match(/^0/) && parseFloat(chunk) || chunk || 0` */
function valueOf_U8(chunk: Bytes | null): CompareValueU16<u8, Bytes> {
  if (!(chunk !== null && chunk.length !== 0)) return { kind: ValueKind.Number, value: 0 };
  const number2 = parseFloat_U8(chunk);
  if (number2 !== null && u8Code(chunk[0]) !== 48 && number2 !== 0) return { kind: ValueKind.Number, value: number2 };
  return { kind: ValueKind.Text, value: chunk };
}

function compareNumberWithText<T, U extends SliceOf<T>>(number: number, text: U, code: (self: T) => u32): int {
  const buffer = zeros(124);
  const number2 = FormatDouble.dtoa(buffer, number);
  const all = pinned(new Vec<u32>());
  all.reserve(number2.length);
  for (const item of number2) all.push(item);
  const vec = pinned(new Vec<u32>());
  vec.reserve(text.length);
  for (const item of text) vec.push(code(item));
  return orderOfAll<u32>(all.all(), vec.all(), (x, y) => orderOf(x, y));
}

function naturalSortUnits(x: Lasting<u16[]>, y: Lasting<u16[]>): int {
  let count = 0;
  for (const item of x) {
    if (u16Code(item) !== 32) break;
    count++;
  }
  const textX = x.length;
  let count2 = 0;
  for (let i = x.length - 1; i >= count; i--) {
    if (u16Code(x[i]) !== 32) break;
    count2++;
  }
  const end = textX - count2;
  let count3 = 0;
  for (const item of y) {
    if (u16Code(item) !== 32) break;
    count3++;
  }
  const x2 = y.length;
  let count4 = 0;
  for (let i = y.length - 1; i >= count3; i--) {
    if (u16Code(y[i]) !== 32) break;
    count4++;
  }
  const end2 = x2 - count4;
  const x3 = subarray(x, count, end);
  const y2 = subarray(y, count3, end2);
  // Dates, which the package checks with `Date.parse`, aren't recognized. The package compares `x` and `y` as numbers
  // if `y` is hexadecimal, whatever `x` is. So it reports both that `12a` is less than `0x10B` and that `0x10B` is
  // less than `12a`, and they swap places on every sort. Here both must be hexadecimal.
  const xValue = hexadecimal(x3);
  const yValue = hexadecimal(y2);
  if (xValue !== null && yValue !== null) {
    const order = numberTotalCmp(+xValue, +yValue);
    if (order !== 0) return order;
  }
  return compareChunks_U16(Chunks.new(x3), Chunks.new(y2));
}

function naturalSortUnits_U8(bytes: Bytes, bytes2: Bytes): int {
  let count = 0;
  for (const byte of bytes) {
    if (u8Code(byte) !== 32) break;
    count++;
  }
  const x = bytes.length;
  let count2 = 0;
  for (let i = bytes.length - 1; i >= count; i--) {
    if (u8Code(bytes[i]) !== 32) break;
    count2++;
  }
  const end = x - count2;
  let count3 = 0;
  for (const item of bytes2) {
    if (u8Code(item) !== 32) break;
    count3++;
  }
  const x2 = bytes2.length;
  let count4 = 0;
  for (let i = bytes2.length - 1; i >= count3; i--) {
    if (u8Code(bytes2[i]) !== 32) break;
    count4++;
  }
  const end2 = x2 - count4;
  const text = cut(bytes, count, end);
  const y = cut(bytes2, count3, end2);
  // Dates, which the package checks with `Date.parse`, aren't recognized. The package compares `x` and `y` as numbers
  // if `y` is hexadecimal, whatever `x` is. So it reports both that `12a` is less than `0x10B` and that `0x10B` is
  // less than `12a`, and they swap places on every sort. Here both must be hexadecimal.
  const xValue = hexadecimal_U8(text);
  const yValue = hexadecimal_U8(y);
  if (xValue !== null && yValue !== null) {
    const order = numberTotalCmp(+xValue, +yValue);
    if (order !== 0) return order;
  }
  return compareChunks(Chunks.newU8(text), Chunks.newU8(y));
}

function compareChunks_U16(xChunks: Pinned<Chunks<u16, Lasting<u16[]>>>, yChunks: Pinned<Chunks<u16, Lasting<u16[]>>>): int {
  for (;;) {
    const xChunk = xChunks.next();
    const yChunk = yChunks.next();
    if (xChunk === null && yChunk === null) return 0;
    const values = valueOf(xChunk);
    const yChunkValueOf = valueOf(yChunk);
    let order: int;
    if (values.kind === ValueKind.Number && yChunkValueOf.kind === ValueKind.Number) {
      order = numberTotalCmp(+values.value, +yChunkValueOf.value);
    } else if (values.kind === ValueKind.Text && yChunkValueOf.kind === ValueKind.Text) {
      const text = values.value;
      const y = yChunkValueOf.value;
      const isNan = isNanAsNumber(text);
      const nanAsNumber = isNanAsNumber(y);
      if (isNan && !nanAsNumber) order = 1;
      else if (!isNan && nanAsNumber) order = -1;
      else order = orderOfAll(text, y, (x, y) => orderOf(x, y));
    } else if (values.kind === ValueKind.Number && yChunkValueOf.kind === ValueKind.Text && isNanAsNumber(yChunkValueOf.value)) {
      order = -1;
    } else if (values.kind === ValueKind.Text && yChunkValueOf.kind === ValueKind.Number && isNanAsNumber(values.value)) {
      order = 1;
    } else if (values.kind === ValueKind.Number && yChunkValueOf.kind === ValueKind.Text) {
      const x = values.value;
      const y = yChunkValueOf.value;
      order = compareNumberWithText(x, y, u16Code);
    } else {
      if (!(values.kind === ValueKind.Text && yChunkValueOf.kind === ValueKind.Number)) unreachable();
      const x = values.value;
      const y = yChunkValueOf.value;
      order = 0 - compareNumberWithText(y, x, u16Code);
    }
    if (order !== 0) return order;
  }
}

function compareChunks(xChunks: Pinned<Chunks<u8, Bytes>>, yChunks: Pinned<Chunks<u8, Bytes>>): int {
  for (;;) {
    const xChunk = xChunks.next_2();
    const yChunk = yChunks.next_2();
    if (xChunk === null && yChunk === null) return 0;
    const xChunkValueOf = valueOf_U8(xChunk);
    const yChunkValueOf = valueOf_U8(yChunk);
    let order: int;
    if (xChunkValueOf.kind === ValueKind.Number && yChunkValueOf.kind === ValueKind.Number) {
      order = numberTotalCmp(+xChunkValueOf.value, +yChunkValueOf.value);
    } else if (xChunkValueOf.kind === ValueKind.Text && yChunkValueOf.kind === ValueKind.Text) {
      const text = xChunkValueOf.value;
      const bytes = yChunkValueOf.value;
      const isNan = isNanAsNumber_U8(text);
      const nanAsNumber = isNanAsNumber_U8(bytes);
      if (isNan && !nanAsNumber) order = 1;
      else if (!isNan && nanAsNumber) order = -1;
      else order = orderOfBytes(text, bytes);
    } else if (xChunkValueOf.kind === ValueKind.Number && yChunkValueOf.kind === ValueKind.Text && isNanAsNumber_U8(yChunkValueOf.value)) {
      order = -1;
    } else if (xChunkValueOf.kind === ValueKind.Text && yChunkValueOf.kind === ValueKind.Number && isNanAsNumber_U8(xChunkValueOf.value)) {
      order = 1;
    } else if (xChunkValueOf.kind === ValueKind.Number && yChunkValueOf.kind === ValueKind.Text) {
      order = compareNumberWithText(xChunkValueOf.value, yChunkValueOf.value, u8Code);
    } else {
      if (!(xChunkValueOf.kind === ValueKind.Text && yChunkValueOf.kind === ValueKind.Number)) unreachable();
      const bytes = xChunkValueOf.value;
      order = 0 - compareNumberWithText(yChunkValueOf.value, bytes, u8Code);
    }
    if (order !== 0) return order;
  }
}

/**
 * `naturalSort(x, y)` from the `javascript-natural-sort` package, 0.7.1. `isInsensitive` is
 * `naturalSort.insensitive`.
 */
export function naturalSort(bytes: Bytes, bytes2: Bytes, isInsensitive: boolean): int {
  if (!isAscii(bytes) || !isAscii(bytes2)) return naturalSortUnits(utf16(bytes, isInsensitive).all(), utf16(bytes2, isInsensitive).all());
  if (isInsensitive) {
    let found: boolean = false;
    outer: {
      for (const byte of bytes) {
        if (isAsciiUpper(byte)) {
          found = true;
          break outer;
        }
      }
      for (const item of bytes2) {
        if (isAsciiUpper(item)) {
          found = true;
          break outer;
        }
      }
    }
    if (found) {
      const all = pinned(new Buf());
      all.reserve(bytes.length);
      for (const byte of bytes) all.push(lower(byte));
      const buf = pinned(new Buf());
      buf.reserve(bytes2.length);
      for (const item of bytes2) buf.push(lower(item));
      return naturalSortAscii(all.bytes(), buf.bytes());
    }
  }
  return naturalSortAscii(bytes, bytes2);
}

function naturalSortAscii(bytes: Bytes, bytes2: Bytes): int {
  // If neither is a number or needs trimming, only the chunks from where the two differ matter.
  const holds = bytes.length > 0 && holdsFor(bytes[0], first => !isAsciiDigit(first) && !(first === 43 || first === 45 || first === 32));
  const holds2 =
    !(holds && !(bytes.length > 0 && bytes[bytes.length - 1] === ch(" "))) ||
    holdsFor(
      bytes2.length > 0 && holdsFor(bytes2[0], first => !isAsciiDigit(first) && !(first === 43 || first === 45 || first === 32)),
      it => !(it && !(bytes2.length > 0 && bytes2[bytes2.length - 1] === ch(" "))),
    );
  if (holds2) return naturalSortUnits_U8(bytes, bytes2);
  const count = Math.min(bytes.length, bytes2.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const c = bytes[i];
    const y = bytes2[i];
    if (c !== y) break;
    count2++;
  }
  // They nearly always differ in the middle of non-numeric text.
  if (count2 < bytes.length && count2 < bytes2.length) {
    const xByte = bytes[count2];
    const yByte = bytes2[count2];
    if (!isAsciiDigit(xByte) && !isAsciiDigit(yByte)) {
      let count = 0;
      for (let i = count2 - 1; i >= 0; i--) {
        if (isAsciiDigit(bytes[i])) break;
        count++;
      }
      const textStart = count2 - count;
      let holds: boolean;
      if (textStart < count2) {
        const byte = bytes[textStart];
        holds =
          (byte >= 33 && byte <= 42) ||
          byte === 44 ||
          byte === 46 ||
          byte === 47 ||
          (byte >= 58 && byte <= 72) ||
          (byte >= 74 && byte <= 126);
      } else {
        holds =
          ((xByte >= 33 && xByte <= 42) ||
            xByte === 44 ||
            xByte === 46 ||
            xByte === 47 ||
            (xByte >= 58 && xByte <= 72) ||
            (xByte >= 74 && xByte <= 126)) &&
          ((yByte >= 33 && yByte <= 42) ||
            yByte === 44 ||
            yByte === 46 ||
            yByte === 47 ||
            (yByte >= 58 && yByte <= 72) ||
            (yByte >= 74 && yByte <= 126));
      }
      if (holds) return orderOf(xByte, yByte);
    }
  }
  let start: usize = count2;
  if (count2 >= 1) {
    const before = count2 - 1;
    let count = 0;
    for (let i = count2 - 1; i >= 0; i--) {
      if (isAsciiDigit(bytes[i]) !== isAsciiDigit(bytes[before])) break;
      count++;
    }
    start -= count;
  }
  const text = cut(bytes, start);
  const text2 = cut(bytes2, start);
  return compareChunks(new Chunks<u8, Bytes>(text, 0, false), new Chunks<u8, Bytes>(text2, 0, false));
}

function naturalSortCaseSensitiveUnits(a: Lasting<u16[]>, b: Lasting<u16[]>): int {
  let aIndex: usize = 0;
  let bIndex: usize = 0;
  while (aIndex < Math.max(a.length, b.length)) {
    const aDigits = digitsAt(a, aIndex);
    const bDigits = digitsAt(b, bIndex);
    if (!(aDigits === 0 && bDigits === 0)) {
      if (bDigits === 0) return -1;
      if (aDigits === 0) return 1;
      const to = aIndex + aDigits;
      const text = subarray(a, aIndex, to);
      const aNumber = floatIn(asciiOf(text, u16Code)) ?? floatOf(0x7ff0000000000000n);
      const to2 = bIndex + bDigits;
      const text2 = subarray(b, bIndex, to2);
      const order = numberTotalCmp(+aNumber, +(floatIn(asciiOf(text2, u16Code)) ?? floatOf(0x7ff0000000000000n)));
      if (order !== 0) return order;
      aIndex += aDigits;
      bIndex += bDigits;
    }
    if (aIndex < a.length && bIndex >= b.length) return 1;
    if (aIndex >= a.length && bIndex < b.length) return -1;
    if (aIndex < a.length && bIndex < b.length) {
      const a2 = a[aIndex];
      const b2 = b[bIndex];
      if (columnFlagsNe(a2, b2)) return u16Cmp(a2, b2);
    }
    aIndex++;
    bIndex++;
  }
  return 0;
}

function naturalSortCaseSensitiveUnits_U8(a: Bytes, b: Bytes): int {
  let aIndex: usize = 0;
  let bIndex: usize = 0;
  while (aIndex < Math.max(a.length, b.length)) {
    const aDigits = digitsAt_U8(a, aIndex);
    const bDigits = digitsAt_U8(b, bIndex);
    if (!(aDigits === 0 && bDigits === 0)) {
      if (bDigits === 0) return -1;
      if (aDigits === 0) return 1;
      const text = cut(a, aIndex, aIndex + aDigits);
      const aNumber = floatIn(asciiOf(text, u8Code)) ?? floatOf(0x7ff0000000000000n);
      const text2 = cut(b, bIndex, bIndex + bDigits);
      const order = numberTotalCmp(+aNumber, +(floatIn(asciiOf(text2, u8Code)) ?? floatOf(0x7ff0000000000000n)));
      if (order !== 0) return order;
      aIndex += aDigits;
      bIndex += bDigits;
    }
    if (aIndex < a.length && bIndex >= b.length) return 1;
    if (aIndex >= a.length && bIndex < b.length) return -1;
    if (aIndex < a.length && bIndex < b.length) {
      const a2 = a[aIndex];
      const b2 = b[bIndex];
      if (u8NePartialEq(a2, b2)) return u8Cmp(a2, b2);
    }
    aIndex++;
    bIndex++;
  }
  return 0;
}

/** The plugin's `naturalSortCaseSensitive`. */
export function naturalSortCaseSensitive(a: Bytes, b: Bytes): int {
  "use inline";
  if (isAscii(a) && isAscii(b)) return naturalSortCaseSensitiveUnits_U8(a, b);
  return naturalSortCaseSensitiveUnits(utf16(a, false).all(), utf16(b, false).all());
}

function natordChars(left: Pulled<u32>, right: Pulled<u32>): int {
  const all = pinned(new Vec<u32>());
  while (!!left.has()) all.push(left.take());
  let allLeft = all.all();
  const vec = pinned(new Vec<u32>());
  while (!!right.has()) vec.push(right.take());
  let vecRight = vec.all();
  const left2 = allLeft;
  if (left2.length > 0) allLeft = subarray(left2, 1);
  const x = left2.length > 0 ? left2[0] : null;
  const left3 = vecRight;
  if (left3.length > 0) vecRight = subarray(left3, 1);
  let l: u32 | null = x;
  let r: u32 | null = left3.length > 0 ? left3[0] : null;
  for (;;) {
    for (;;) {
      if (!(l !== null && isWhitespaceChar(l))) break;
      const left = allLeft;
      if (left.length > 0) allLeft = subarray(left, 1);
      l = left.length > 0 ? left[0] : null;
    }
    for (;;) {
      const x = r;
      if (!(x !== null && isWhitespaceChar(x))) break;
      const left = vecRight;
      if (left.length > 0) vecRight = subarray(left, 1);
      r = left.length > 0 ? left[0] : null;
    }
    const lChar = l;
    const rChar = r;
    if (lChar === null && rChar === null) return 0;
    if (lChar !== null && rChar === null) return 1;
    if (lChar === null && rChar !== null) return -1;
    if (!(lChar !== null && rChar !== null)) unreachable();
    const c = l;
    const c2 = r;
    const lDigit: u32 | null = c !== null ? toDigit(c, 10) : null;
    const rDigit: u32 | null = c2 !== null ? toDigit(c2, 10) : null;
    if (!(lDigit !== null && rDigit !== null)) {
      if (lChar !== rChar) return orderOf(lChar, rChar);
      const left = allLeft;
      if (left.length > 0) allLeft = subarray(left, 1);
      const x: u32 | null = left.length > 0 ? left[0] : null;
      const left2 = vecRight;
      if (left2.length > 0) vecRight = subarray(left2, 1);
      const next = left2.length > 0 ? left2[0] : null;
      l = x;
      r = next;
      continue;
    }
    // With a leading zero, digits are compared from the left: `015` < `12`. Otherwise the longer number is
    // greater: `15` < `123`.
    const isLeftAligned = lDigit === 0 || rDigit === 0;
    let order = orderOf(lDigit, rDigit);
    for (;;) {
      if (isLeftAligned && order !== 0) return order;
      const left = allLeft;
      if (left.length > 0) allLeft = subarray(left, 1);
      const x: u32 | null = left.length > 0 ? left[0] : null;
      const left2 = vecRight;
      if (left2.length > 0) vecRight = subarray(left2, 1);
      const next = left2.length > 0 ? left2[0] : null;
      l = x;
      r = next;
      const lDigit: u32 | null = l !== null ? toDigit(l, 10) : null;
      const rDigit = r !== null ? toDigit(r, 10) : null;
      if (lDigit !== null && rDigit !== null) {
        order = order !== 0 ? order : orderOf(lDigit, rDigit);
      } else {
        if (lDigit !== null && rDigit === null) return 1;
        if (lDigit === null && rDigit !== null) return -1;
        break;
      }
    }
    if (order !== 0) return order;
  }
}

function natordChars_MapIterU8FnMapIterU8Fn(left: Lasting<u32[]>, right: Lasting<u32[]>): int {
  let left2 = left;
  let right2 = right;
  const left3 = left2;
  if (left3.length > 0) left2 = subarray(left3, 1);
  const x = left3.length > 0 ? left3[0] : null;
  const left4 = right2;
  if (left4.length > 0) right2 = subarray(left4, 1);
  let l: u32 | null = x;
  let r: u32 | null = left4.length > 0 ? left4[0] : null;
  for (;;) {
    for (;;) {
      if (!(l !== null && isWhitespaceChar(l))) break;
      const left = left2;
      if (left.length > 0) left2 = subarray(left, 1);
      l = left.length > 0 ? left[0] : null;
    }
    for (;;) {
      const x = r;
      if (!(x !== null && isWhitespaceChar(x))) break;
      const left = right2;
      if (left.length > 0) right2 = subarray(left, 1);
      r = left.length > 0 ? left[0] : null;
    }
    const lChar = l;
    const rChar = r;
    if (lChar === null && rChar === null) return 0;
    if (lChar !== null && rChar === null) return 1;
    if (lChar === null && rChar !== null) return -1;
    if (!(lChar !== null && rChar !== null)) unreachable();
    const c = l;
    const c2 = r;
    const lDigit: u32 | null = c !== null ? toDigit(c, 10) : null;
    const rDigit: u32 | null = c2 !== null ? toDigit(c2, 10) : null;
    if (!(lDigit !== null && rDigit !== null)) {
      if (lChar !== rChar) return orderOf(lChar, rChar);
      const left = left2;
      if (left.length > 0) left2 = subarray(left, 1);
      const x: u32 | null = left.length > 0 ? left[0] : null;
      const left3 = right2;
      if (left3.length > 0) right2 = subarray(left3, 1);
      const next = left3.length > 0 ? left3[0] : null;
      l = x;
      r = next;
      continue;
    }
    // With a leading zero, digits are compared from the left: `015` < `12`. Otherwise the longer number is
    // greater: `15` < `123`.
    const isLeftAligned = lDigit === 0 || rDigit === 0;
    let order = orderOf(lDigit, rDigit);
    for (;;) {
      if (isLeftAligned && order !== 0) return order;
      const left = left2;
      if (left.length > 0) left2 = subarray(left, 1);
      const x: u32 | null = left.length > 0 ? left[0] : null;
      const left3 = right2;
      if (left3.length > 0) right2 = subarray(left3, 1);
      const next = left3.length > 0 ? left3[0] : null;
      l = x;
      r = next;
      const lDigit: u32 | null = l !== null ? toDigit(l, 10) : null;
      const rDigit = r !== null ? toDigit(r, 10) : null;
      if (lDigit !== null && rDigit !== null) {
        order = order !== 0 ? order : orderOf(lDigit, rDigit);
      } else {
        if (lDigit !== null && rDigit === null) return 1;
        if (lDigit === null && rDigit !== null) return -1;
        break;
      }
    }
    if (order !== 0) return order;
  }
}

/** `natord::compare` from the `natord` crate, 1.0.9. `ignoresCase` compares the two in lowercase. */
export function natord(left: Bytes, right: Bytes, ignoresCase: boolean): int {
  if (isAscii(left) && isAscii(right)) {
    const all = pinned(new Vec<u32>());
    all.reserve(left.length);
    for (const item of left) all.push(ignoresCase ? lower(item) : item);
    const vec = pinned(new Vec<u32>());
    vec.reserve(right.length);
    for (const item of right) vec.push(ignoresCase ? lower(item) : item);
    return natordChars_MapIterU8FnMapIterU8Fn(all.all(), vec.all());
  }
  if (ignoresCase) {
    const buffer = pinned(lowercase(left));
    const text = buffer.bytes();
    const buffer2 = pinned(lowercase(right));
    const text2 = buffer2.bytes();
    return natordChars(
      new Pulled<u32>(
        [],
        (function* (): Generator<u32> {
          for (let next: usize = 0; next < text.length;) {
            const found = charInBytes(text, next);
            next = next + found[1];
            yield found[0];
          }
        })(),
      ),
      new Pulled<u32>(
        [],
        (function* (): Generator<u32> {
          for (let next: usize = 0; next < text2.length;) {
            const found = charInBytes(text2, next);
            next = next + found[1];
            yield found[0];
          }
        })(),
      ),
    );
  }
  return natordChars(
    new Pulled<u32>(
      [],
      (function* (): Generator<u32> {
        for (let next: usize = 0; next < left.length;) {
          const found = charInBytes(left, next);
          next = next + found[1];
          yield found[0];
        }
      })(),
    ),
    new Pulled<u32>(
      [],
      (function* (): Generator<u32> {
        for (let next: usize = 0; next < right.length;) {
          const found = charInBytes(right, next);
          next = next + found[1];
          yield found[0];
        }
      })(),
    ),
  );
}

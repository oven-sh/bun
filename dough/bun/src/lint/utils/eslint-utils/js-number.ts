"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, startsWithText } from "../../../../rust/bytes.ts";
import {
  numberAbs,
  numberIsFinite,
  numberMax,
  numberNextUp,
  numberRemEuclid,
  u32OfFloat,
  u8OfFloat,
  usizeOfFloat,
} from "../../../../rust/formatting.ts";
import { isDigit, isPowerOfTwo, toDigit } from "../../../../rust/integers.ts";
import { ctz32 } from "../../../../rust/numbers.ts";
import { floatIn, reverseBytes } from "../../../../rust/rare.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, floatOf, latin1, u64 } from "dough";
import { jsDecimalLiteralLen, parseDigitsOfBits } from "../../../bun-core/fmt.ts";
import { trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { numberToString } from "../text.ts";

const DIGITS: Bytes = bytesOf("0123456789abcdefghijklmnopqrstuvwxyz");
const TO_RADIX_STRING_DIGITS_AT_HAND: Inline<Bytes, 36> = DIGITS.slice();

/** `n | 0`: `ToInt32`. */
export function toInt32(n: number): i32 {
  return toUint32(n) | 0;
}

/** `n >>> 0`: `ToUint32`. */
export function toUint32(n: number): u32 {
  "use inline";
  if (!numberIsFinite(+n)) return 0;
  return u32OfFloat(numberRemEuclid(+Math.trunc(+n), +4294967296));
}

/** The value of ASCII text that `jsDecimalLiteralLen` accepts. */
function decimalValue(text: Bytes): number {
  "use inline";
  const x = isUtf8(text) ? floatIn(latin1(text)) : null;
  return x ?? floatOf(0x7ff8000000000000n);
}

/**
 * The value of `digits` in `radix`. `null` if it isn't a number, or if it has more digits than this can round
 * correctly.
 */
function integerValue(digits: Bytes, radix: u32): number | null {
  if (radix === 10) return decimalValue(digits);
  if (isPowerOfTwo(radix)) return parseDigitsOfBits(digits, ctz32(radix));
  let value: Wide = new Wide(0n, 0n);
  for (const digit of digits) {
    const digit2 = toDigit(digit, radix);
    if (digit2 === null) return null;
    const checkedUnsignedMul = value.checkedUnsignedMul(new Wide(u64(radix), 0n));
    if (checkedUnsignedMul === null) return null;
    const checkedUnsignedAdd = checkedUnsignedMul.checkedUnsignedAdd(new Wide(u64(digit2), 0n));
    if (checkedUnsignedAdd === null) return null;
    value = checkedUnsignedAdd;
  }
  return value.number();
}

function splitSign(text: Bytes): [number, Bytes] {
  if (text.length >= 1 && text[0] === ch("-")) {
    const rest = cut(text, 1);
    return [-1, rest];
  }
  if (text.length >= 1 && text[0] === ch("+")) {
    const rest = cut(text, 1);
    return [1, rest];
  }
  return [1, text];
}

/** `parseFloat(text)` */
export function parseFloat(text: Bytes): number {
  const [sign, unsigned] = splitSign(trimJsWhitespaceStart(text));
  if (startsWithText(unsigned, "Infinity")) return sign * floatOf(0x7ff0000000000000n);
  const len = jsDecimalLiteralLen(unsigned);
  if (len === 0) return floatOf(0x7ff8000000000000n);
  return sign * decimalValue(cut(unsigned, 0, len));
}

/** `parseInt(text, radix)`, where `radix` has already gone through `ToInt32`. `null` if this can't compute the result. */
export function parseInt(text: Bytes, radix: i32): number | null {
  const parts = splitSign(trimJsWhitespaceStart(text));
  const sign = parts[0];
  let digits = parts[1];
  let radix2: i32 = radix;
  if (radix2 !== 0 && !(radix2 >= 2 && radix2 <= 36)) return floatOf(0x7ff8000000000000n);
  if ((radix2 === 0 || radix2 === 16) && digits.length >= 2 && digits[0] === ch("0") && (digits[1] === ch("x") || digits[1] === ch("X"))) {
    const rest = cut(digits, 2);
    digits = rest;
    radix2 = 16;
  }
  const radix3 = radix2 === 0 ? 10 : radix2 >>> 0;
  let count = 0;
  for (const digit of digits) {
    if (!isDigit(digit, radix3)) break;
    count++;
  }
  if (count === 0) return floatOf(0x7ff8000000000000n);
  const integerValue2 = integerValue(cut(digits, 0, count), radix3);
  if (integerValue2 === null) return null;
  return sign * integerValue2;
}

/**
 * `n.toString(radix)` for `radix` in `2..=36`, otherwise in base 10. The specification doesn't fix the digits for a
 * radix other than 10. This is the algorithm of V8, which ESLint runs on. JavaScriptCore prints different digits for
 * one number in four.
 */
export function toRadixString(n: number, radix: u32): Buf {
  if (radix === 10 || !(radix >= 2 && radix <= 36) || !numberIsFinite(+n)) return numberToString(n);
  const value = numberAbs(+n);
  let integer = Math.floor(+value);
  let fraction: number = value - integer;
  // Half the distance to the next number. Digits beyond it carry no information.
  let delta = numberMax(+(0.5 * (numberNextUp(+value) - value)), +5e-324);
  const fractionDigits = pinned(new Buf());
  if (fraction >= delta) {
    for (;;) {
      fraction *= radix;
      delta *= radix;
      const digit = u8OfFloat(fraction);
      fractionDigits.push(digit);
      fraction -= digit;
      if ((fraction > 0.5 || (fraction === 0.5 && (digit & 1) === 1)) && fraction + delta > 1) {
        // Round up and propagate the carry.
        for (;;) {
          const digit = fractionDigits.length > 0 ? fractionDigits.pop() : null;
          if (digit === null) {
            integer += 1;
            break;
          }
          if (digit !== null && digit + 1 < radix) {
            fractionDigits.push((digit + 1) & 255);
            break;
          }
        }
        break;
      }
      if (fraction < delta) break;
    }
  }
  // Least significant digit first.
  const digits = pinned(new Buf());
  while (integer / radix >= 9007199254740992) {
    integer /= radix;
    digits.push(ch("0"));
  }
  for (;;) {
    const remainder: number = integer % radix;
    digits.push(TO_RADIX_STRING_DIGITS_AT_HAND[usizeOfFloat(remainder) % 36]);
    integer = (integer - remainder) / radix;
    if (integer <= 0) break;
  }
  if (n < 0) digits.push(ch("-"));
  reverseBytes(digits.bytes());
  if (fractionDigits.length !== 0) {
    digits.push(ch("."));
    for (const item of fractionDigits.bytes()) digits.push(TO_RADIX_STRING_DIGITS_AT_HAND[item % 36]);
  }
  return digits.moved();
}

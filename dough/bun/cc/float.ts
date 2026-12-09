// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, bitsOf32, ch, i64, int, latin1, rawOf, rawOf32, u64, wrapU64 } from "dough";
import { isAsciiDigit, isAsciiHexDigit } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Wide, bytesOf128, minU128 } from "../rust/wide.ts";
import { splice } from "../rust/lists.ts";
import { floatIsSignNegative, isDigit, parseF64, pow, saturatingAddI32, saturatingSubI32, toDigit } from "../rust/integers.ts";
import { parseF32 } from "./own/host.ts";
import { DIV_BITS } from "./constants.ts";
import { EXACT_BITS } from "./constants-2.ts";
import { MOST_DIGITS } from "./constants-3.ts";
import { ExactFloat } from "./records-2.ts";
import { Format } from "./records-3.ts";
import { Literal, LongDouble } from "./records-4.ts";
import { FORMAT_BRAIN, FORMAT_DOUBLE, FORMAT_HALF, FORMAT_SINGLE } from "./tables.ts";
import { FORMAT_EXTENDED } from "./tables-2.ts";

export function formatOne(format: Format): Wide {
  return new Wide(1n, 0n).shl(format.precision - 1);
}

/** To nearest, ties to even. Returns the biased exponent and the mantissa with its leading one. */
export function exactFloatRound(exactFloat: ExactFloat, format: Format): [u32, Wide] {
  if (exactFloat.mantissa.isZero()) return [0, new Wide(0n, 0n)];
  const zeros2 = exactFloat.mantissa.leadingZeros();
  const mantissa = exactFloat.mantissa.shl(zeros2);
  const biased = exactFloat.exponent - zeros2 + 127 + format.bias;
  let biased2: i32 = biased;
  const cut = 128 - format.precision + (Math.min(Math.max(1 - biased2, 0), 128) >>> 0);
  biased2 = Math.max(biased2, 1);
  if (cut > 128) return [0, new Wide(0n, 0n)];
  const x: Wide | null = mantissa.checkedShr(cut);
  let kept2: Wide = x !== null ? x : new Wide(0n, 0n);
  const rest = mantissa.shl(128 - cut);
  const half = new Wide(0n, 0x8000000000000000n);
  kept2 = kept2.add(new Wide(u64(bitOf(half.isBelow(rest) || (rest.equals(half) && !kept2.and(new Wide(1n, 0n)).isZero()))), 0n));
  if (!kept2.shr(format.precision).isZero()) {
    kept2 = kept2.shr(1);
    biased2++;
  }
  if (biased2 > 0 + 2 * format.bias) return [2 * (format.bias >>> 0) + 1, formatOne(format)];
  const isNormal = !kept2.shr(format.precision - 1).isZero();
  return [isNormal ? biased2 >>> 0 : 0, kept2];
}

/** Without the sign. */
export function exactFloatIeee(exactFloat: ExactFloat, format: Format): u64 {
  const x: [u32, Wide] = exactFloatRound(exactFloat, format);
  const biased = x[0];
  const mantissa = x[1];
  return wrapU64(u64(biased) << u64(format.precision - 1)) | mantissa.and(formatOne(format).sub(new Wide(1n, 0n))).low;
}

export function floatFromHalf(bits: u16): raw32 {
  const sign = ((bits & 0x8000) << 16) >>> 0;
  const rest = bits & 0x7fff;
  return rawOf32(
    (sign |
      (rest < 0x400
        ? bitsOf32(Math.fround(+Math.fround(rest) / +Math.fround(0x1000000)))
        : rest >= 0x400 && rest < 31744
          ? ((rest << 13) >>> 0) + 0x38000000
          : rest === 31744
            ? 0x7f800000
            : ((rest << 13) | 0x7fc00000) >>> 0)) >>>
      0,
  );
}

export function halfFromDouble(value: raw64, isBrain: boolean): u32 {
  return longDoubleToHalf(longDoubleFromF64(FORMAT_EXTENDED, value), isBrain);
}

export function longDoubleFromBytes(format: Format, bytes: Bytes): LongDouble {
  const bits = Wide.load(bytes, 0);
  let mantissa: Wide;
  let top: u16;
  if (format.equals(FORMAT_EXTENDED)) {
    mantissa = new Wide(bits.low, 0n);
    top = int(bits.high & 0xffffn);
  } else {
    const top2 = int(bits.shr(112).low);
    const one = ((top2 << 1) & 0xffff) !== 0 ? formatOne(format) : new Wide(0n, 0n);
    mantissa = bits.and(formatOne(format).sub(new Wide(1n, 0n))).or(one);
    top = top2;
  }
  return new LongDouble(format, mantissa, top);
}

export function longDoubleToBytes(longDouble: LongDouble): Bytes {
  const top = new Wide(u64(longDouble.top), 0n);
  return bytesOf128(
    longDouble.format.equals(FORMAT_EXTENDED)
      ? top.shl(64).or(longDouble.mantissa)
      : top.shl(112).or(longDouble.mantissa.and(formatOne(longDouble.format).sub(new Wide(1n, 0n)))),
  );
}

export function newLongDouble(format: Format, isNegative: boolean, value: ExactFloat): LongDouble {
  const x: [u32, Wide] = exactFloatRound(value, format);
  const biased = x[0];
  const mantissa = x[1];
  return new LongDouble(format, mantissa, (biased & 0xffff) | (bitOf(isNegative) << 15));
}

export function longDoubleInfinity(format: Format, isNegative: boolean): LongDouble {
  return new LongDouble(format, formatOne(format), 0x7fff | (bitOf(isNegative) << 15));
}

export function longDoubleDefaultNan(format: Format): LongDouble {
  return longDoubleQuiet(longDoubleInfinity(format, format.equals(FORMAT_EXTENDED)));
}

export function longDoubleSmallestNormal(format: Format): LongDouble {
  return new LongDouble(format, formatOne(format), 1);
}

export function longDoubleFromInteger(format: Format, isNegative: boolean, magnitude: u64): LongDouble {
  const value = new ExactFloat(new Wide(magnitude, 0n), 0);
  return newLongDouble(format, isNegative, value);
}

export function longDoubleFromF64(format: Format, value: raw64): LongDouble {
  const bits: u64 = bitsOf(value);
  const biased = int(bits >> 52n) & 0x7ff;
  const fraction: u64 = bits & 0xfffffffffffffn;
  if (biased === 0x7ff) {
    let result: LongDouble = longDoubleInfinity(format, floatIsSignNegative(value));
    result = result.withMantissa(result.mantissa.or(new Wide(fraction, 0n).shl(format.precision - 53)));
    if (fraction !== 0n) return longDoubleQuiet(result);
    return result;
  }
  const magnitude = new ExactFloat(
    new Wide(fraction | wrapU64(u64(bitOf(biased !== 0)) << 52n), 0n),
    Math.max(biased, 1) - FORMAT_DOUBLE.bias - 52,
  );
  return newLongDouble(format, floatIsSignNegative(value), magnitude);
}

export function longDoubleIsNegative(longDouble: LongDouble): boolean {
  return longDouble.top >> 15 !== 0;
}

export function longDoubleIsFinite(longDouble: LongDouble): boolean {
  return (longDouble.top & 0x7fff) !== 0x7fff;
}

export function longDoubleIsNan(longDouble: LongDouble): boolean {
  return !longDoubleIsFinite(longDouble) && !longDouble.mantissa.and(formatOne(longDouble.format).sub(new Wide(1n, 0n))).isZero();
}

export function longDoubleQuiet(longDouble: LongDouble): LongDouble {
  return new LongDouble(longDouble.format, longDouble.mantissa.or(formatOne(longDouble.format).shr(1)), longDouble.top);
}

export function longDoubleExact(longDouble: LongDouble): ExactFloat {
  const biased = longDouble.top & 0x7fff;
  const format = longDouble.format;
  return new ExactFloat(longDouble.mantissa, Math.max(biased, 1) - format.bias - ((format.precision | 0) - 1));
}

export function longDoubleNarrow(longDouble: LongDouble, format: Format): u64 {
  if (longDoubleIsFinite(longDouble)) return exactFloatIeee(longDoubleExact(longDouble), format);
  const fraction = format.precision - 1;
  const cut = longDouble.format.precision - format.precision;
  return (
    wrapU64((2n * wrapU64(i64(format.bias)) + 1n) << u64(fraction)) |
    longDouble.mantissa.shr(cut).and(formatOne(format).sub(new Wide(1n, 0n))).low |
    wrapU64(u64(bitOf(longDoubleIsNan(longDouble))) << u64(fraction - 1))
  );
}

export function longDoubleToF64(longDouble: LongDouble): raw64 {
  return rawOf(longDoubleNarrow(longDouble, FORMAT_DOUBLE) | wrapU64(u64(bitOf(longDoubleIsNegative(longDouble))) << 63n));
}

export function longDoubleToF32(longDouble: LongDouble): raw32 {
  return rawOf32((int(longDoubleNarrow(longDouble, FORMAT_SINGLE) & 0xffffffffn) | (bitOf(longDoubleIsNegative(longDouble)) << 31)) >>> 0);
}

export function longDoubleToHalf(longDouble: LongDouble, isBrain: boolean): u16 {
  const format = isBrain ? FORMAT_BRAIN : FORMAT_HALF;
  return int(longDoubleNarrow(longDouble, format) & 0xffffn) | (longDouble.top & 0x8000);
}

/** Towards zero, and no further from it than so many bits go. */
export function longDoubleToInteger(longDouble: LongDouble, bits: u32): Wide {
  const x = longDoubleExact(longDouble);
  const mantissa = x.mantissa;
  const exponent = x.exponent;
  const magnitude =
    exponent < 0
      ? mantissa.unboundedShr(Math.abs(exponent))
      : mantissa.saturatingUnsignedMul(new Wide(1n, 0n).shl(Math.min(exponent, 127)));
  const magnitude2 = minU128(magnitude, new Wide(0xffffffffffffffffn, 0xffffffffffffffffn).shr(128 - bits));
  if (longDoubleIsNegative(longDouble)) return magnitude2.neg();
  return magnitude2;
}

export function longDoubleCompare(longDouble: LongDouble, other: LongDouble): int | null {
  const ordered = (x: LongDouble): Wide => {
    const magnitude = new Wide(u64(x.top & 0x7fff), 0n).shl(112).or(x.mantissa.and(new Wide(0xffffffffffffffffn, 0xffffffffffffn)));
    if (longDoubleIsNegative(x)) return magnitude.neg();
    return magnitude;
  };
  let x: int | null;
  if (!longDoubleIsNan(longDouble) && !longDoubleIsNan(other)) {
    const x2 = ordered(longDouble);
    const x3 = ordered(other);
    x = x2.isLess(x3) ? -1 : bitOf(x3.isLess(x2));
  } else {
    x = null;
  }
  return x;
}

export function longDoubleFormat(longDouble: LongDouble): Format {
  return longDouble.format;
}

export function longDoubleNanOf(longDouble: LongDouble, other: LongDouble): LongDouble | null {
  const x = longDoubleIsNan(longDouble);
  const x2 = longDoubleIsNan(other);
  if (!x && !x2) return null;
  if (
    x &&
    x2 &&
    longDouble.format.equals(FORMAT_EXTENDED) &&
    ((other.mantissa.isBelow(longDouble.mantissa) ? -1 : bitOf(longDouble.mantissa.isBelow(other.mantissa))) ||
      (longDouble.top < other.top ? -1 : bitOf(longDouble.top > other.top))) > 0
  )
    return longDoubleQuiet(other);
  if (x) return longDoubleQuiet(longDouble);
  return longDoubleQuiet(other);
}

export function longDoubleNeg(longDouble: LongDouble): LongDouble {
  return new LongDouble(longDouble.format, longDouble.mantissa, longDouble.top ^ 0x8000);
}

export function longDoubleAbs(longDouble: LongDouble): LongDouble {
  return new LongDouble(longDouble.format, longDouble.mantissa, longDouble.top & 0x7fff);
}

export function longDoubleSub(longDouble: LongDouble, other: LongDouble): LongDouble {
  const x: LongDouble | null = longDoubleNanOf(longDouble, other);
  return x !== null ? x : longDoubleAdd(longDouble, longDoubleNeg(other));
}

export function longDoubleAdd(longDouble: LongDouble, other: LongDouble): LongDouble {
  const nan: LongDouble | null = longDoubleNanOf(longDouble, other);
  if (nan !== null) return nan;
  const x = longDoubleIsFinite(longDouble);
  const x2 = longDoubleIsFinite(other);
  if (!x && !x2 && longDouble.top !== other.top) return longDoubleDefaultNan(longDouble.format);
  if (!x) return longDouble;
  if (!x2) return other;
  const magnitude = (x3: LongDouble): [u16, Wide] => [x3.top & 0x7fff, x3.mantissa];
  let large: LongDouble;
  let small: LongDouble;
  const pair: [u16, Wide] = magnitude(longDouble);
  const pair2: [u16, Wide] = magnitude(other);
  const x3 = pair[0];
  const x4 = pair2[0];
  const x5 = pair[1];
  const x6 = pair2[1];
  if (((x3 < x4 ? -1 : bitOf(x3 > x4)) || (x5.isBelow(x6) ? -1 : bitOf(x6.isBelow(x5)))) >= 0) {
    large = longDouble;
    small = other;
  } else {
    large = other;
    small = longDouble;
  }
  const a = longDoubleExact(large);
  const b = longDoubleExact(small);
  const room = 127 - longDouble.format.precision;
  const shift = Math.min(a.exponent - b.exponent, 127) >>> 0;
  const x7 = a.mantissa.shl(room);
  const y = b.mantissa.shl(room);
  const y2 = y.shr(shift).or(new Wide(u64(bitOf(!y.shr(shift).shl(shift).equals(y))), 0n));
  const adds = longDoubleIsNegative(large) === longDoubleIsNegative(small);
  const sum = new ExactFloat(adds ? x7.add(y2) : x7.sub(y2), a.exponent - (room | 0));
  const isNegative = longDoubleIsNegative(large) && (adds || !sum.mantissa.isZero());
  return newLongDouble(longDouble.format, isNegative, sum);
}

export function longDoubleMul(longDouble: LongDouble, other: LongDouble): LongDouble {
  const isNegative = longDoubleIsNegative(longDouble) !== longDoubleIsNegative(other);
  const format = longDouble.format;
  const nan: LongDouble | null = longDoubleNanOf(longDouble, other);
  if (nan !== null) return nan;
  if (!longDoubleIsFinite(longDouble) || !longDoubleIsFinite(other)) {
    if (longDouble.mantissa.isZero() || other.mantissa.isZero()) return longDoubleDefaultNan(format);
    return longDoubleInfinity(format, isNegative);
  }
  const a = longDoubleExact(longDouble);
  const b = longDoubleExact(other);
  const x: [Wide, Wide] = a.mantissa.carryingMul(b.mantissa, new Wide(0n, 0n));
  const low = x[0];
  const high = x[1];
  const cut = 128 - high.leadingZeros();
  const kept2 = low.unboundedShr(cut);
  const rest = low.unboundedShl(128 - cut);
  const product = new ExactFloat(
    high
      .unboundedShl(128 - cut)
      .or(kept2)
      .or(new Wide(u64(bitOf(!rest.isZero())), 0n)),
    a.exponent + b.exponent + cut,
  );
  return newLongDouble(format, isNegative, product);
}

export function longDoubleDiv(longDouble: LongDouble, other: LongDouble): LongDouble {
  const isNegative = longDoubleIsNegative(longDouble) !== longDoubleIsNegative(other);
  const format = longDouble.format;
  const nan: LongDouble | null = longDoubleNanOf(longDouble, other);
  if (nan !== null) return nan;
  const x = longDoubleIsFinite(longDouble);
  const x2 = longDoubleIsFinite(other);
  if (!x && !x2) return longDoubleDefaultNan(format);
  if (!x && x2) return longDoubleInfinity(format, isNegative);
  if (x && !x2) return longDoubleFromInteger(format, isNegative, 0n);
  if (!(x && x2 && !other.mantissa.isZero())) {
    if (x && x2 && longDouble.mantissa.isZero()) return longDoubleDefaultNan(format);
    return longDoubleInfinity(format, isNegative);
  }
  const normal = (x3: ExactFloat): [Wide, i32] => {
    const by = x3.mantissa.or(new Wide(1n, 0n)).leadingZeros() - 2;
    return [x3.mantissa.shl(by), x3.exponent - by];
  };
  const x3: [Wide, i32] = normal(longDoubleExact(longDouble));
  const x4: [Wide, i32] = normal(longDoubleExact(other));
  let rest: Wide = x3[0];
  const above = x3[1];
  const divisor = x4[0];
  const below = x4[1];
  let mantissa: Wide = new Wide(0n, 0n);
  for (let i = 0; i < DIV_BITS; i++) {
    const goes = !rest.isBelow(divisor);
    mantissa = mantissa.shl(1).or(new Wide(u64(bitOf(goes)), 0n));
    rest = rest.sub(goes ? divisor : new Wide(0n, 0n)).shl(1);
  }
  const quotient = new ExactFloat(mantissa.shl(1).or(new Wide(u64(bitOf(!rest.isZero())), 0n)), above - below - DIV_BITS);
  return newLongDouble(format, isNegative, quotient);
}

export function naturalTimesPlus(natural: u32[], factor: u32, carry: u32): void {
  for (let i = 0; i < natural.length; i++) {
    const wide: u64 = u64(natural[i]) * u64(factor) + u64(carry);
    natural[i] = int(wide & 0xffffffffn);
    carry = int(wide >> 32n);
  }
  if (carry !== 0) {
    natural.push(carry);
    return;
  }
}

export function naturalBits(natural: u32[]): i32 {
  return natural.length > 0 ? natural.length * 32 - Math.clz32(natural[natural.length - 1]) : 0;
}

export function naturalShiftLeft(natural: u32[], by: u32): void {
  naturalTimesPlus(natural, (1 << (by % 32)) >>> 0, 0);
  const count = 0 + Math.trunc(by / 32);
  const all: Gc<u32[]> = [];
  for (let i = 0; i < count; i++) {
    all.push(0);
  }
  splice(natural, 0, 0, all);
}

export function naturalWord(natural: u32[], at: usize): u64 {
  return u64(at < natural.length ? natural[at] : 0);
}

export function naturalIsLess(natural: u32[], other: u32[]): boolean {
  let end: usize = Math.max(natural.length, other.length);
  while (end > 0 && naturalWord(natural, end - 1) === naturalWord(other, end - 1)) {
    end--;
  }
  return end > 0 && naturalWord(natural, end - 1) < naturalWord(other, end - 1);
}

export function naturalSubtract(natural: u32[], other: u32[], times: u64): void {
  let owed: u64 = 0n;
  const end = natural.length;
  for (let i = 0; i < end; i++) {
    owed += naturalWord(other, i) * times;
    const part = int(owed & 0xffffffffn);
    const has = natural[i];
    natural[i] = (has - part) >>> 0;
    owed = (owed >> 32n) + u64(bitOf(has < part));
  }
  while ((natural.length > 0 && natural[natural.length - 1] === 0 ? (() => natural.pop()!)() : null) !== null) {}
}

/** It leaves the remainder. The top bit of `other` is set, and the result has no more than 30 bits. */
export function naturalDivide(natural: u32[], other: u32[]): u64 {
  const top = other.length - 1;
  let times: u64 = (wrapU64(naturalWord(natural, top + 1) << 32n) | naturalWord(natural, top)) / (naturalWord(other, top) + 1n);
  naturalSubtract(natural, other, times);
  while (!naturalIsLess(natural, other)) {
    naturalSubtract(natural, other, 1n);
    times++;
  }
  return times;
}

/** The longest start of `s` that is a number. */
export function floatLiteralAt(s: Bytes): Literal {
  let isHexadecimal: boolean;
  done: {
    if (s.length >= 3 && s[0] === ch("0") && (s[1] === ch("x") || s[1] === ch("X"))) {
      const c = s[2];
      if (isAsciiHexDigit(c)) {
        isHexadecimal = true;
        break done;
      }
    }
    done2: {
      if (s.length >= 4 && s[0] === ch("0") && (s[1] === ch("x") || s[1] === ch("X")) && s[2] === ch(".")) {
        const c = s[3];
        if (isAsciiHexDigit(c)) {
          isHexadecimal = true;
          break done2;
        }
      }
      isHexadecimal = false;
    }
  }
  let radix: u32;
  let start: usize;
  let mark: u8;
  if (isHexadecimal) {
    radix = 16;
    start = 2;
    mark = ch("p");
  } else {
    radix = 10;
    start = 0;
    mark = ch("e");
  }
  const behindDigits = (p: usize, radix2: u32): usize => {
    let count = 0;
    for (let i = p; i < s.length; i++) {
      const item = s[i];
      if (!isDigit(item, radix2)) break;
      count++;
    }
    return p + count;
  };
  let end: usize = behindDigits(start, radix);
  if (s[end] === ch(".")) end = behindDigits(end + 1, radix);
  const digits: Bytes = s.subarray(start, end);
  const x2 = s[end + 1];
  const first = end + 1 + bitOf(x2 === 43 || x2 === 45);
  let exponent: i32 = 0;
  if ((s[end] | 32) === mark && isAsciiDigit(s[first])) {
    const isNegative = s[end + 1] === ch("-");
    end = behindDigits(first, 10);
    const to = end;
    for (let i = first; i < to; i++) {
      const c = s[i];
      exponent = Math.min(0 + exponent * 10 + (c - ch("0")), 0x1000000);
    }
    exponent = isNegative ? 0 - exponent : exponent;
  }
  return new Literal(s.subarray(0, end), radix, digits, exponent);
}

export function literalLen(literal: Literal): usize {
  return literal.text.length;
}

export function literalIsWrittenAsFloat(literal: Literal): boolean {
  if (literal.radix === 16) return literal.text.length > literal.digits.length + 2;
  return !literal.text.every(x => isAsciiDigit(x));
}

export function literalExact(literal: Literal): ExactFloat {
  const above: Gc<u32[]> = [];
  const below: Gc<u32[]> = [1];
  let places: i32 = 0;
  let kept2: usize = 0;
  let isFraction: boolean = false;
  let isCut: boolean = false;
  for (const c of literal.digits) {
    const digit: u32 | null = toDigit(c, literal.radix);
    if (digit === null) {
      isFraction = true;
      continue;
    }
    if (kept2 < MOST_DIGITS) {
      naturalTimesPlus(above, literal.radix, digit);
      kept2 += bitOf(above.length !== 0);
      places = saturatingSubI32(places, bitOf(isFraction));
    } else {
      isCut ||= digit !== 0;
      places = saturatingAddI32(places, bitOf(!isFraction));
    }
  }
  let exponent: i32;
  if (literal.radix === 16) {
    exponent = literal.exponent + (0 + Math.min(Math.max(places, -0x1000000), 0x1000000) * 4);
  } else {
    const power = Math.min(Math.max(saturatingAddI32(literal.exponent, places), -5100 - (kept2 | 0)), 5100);
    const scaled: Gc<u32[]> = power < 0 ? below : above;
    exponent = power;
    const power2 = Math.abs(power);
    const end = 0 + Math.trunc(power2 / 13);
    for (let item = 0; item < end; item++) {
      naturalTimesPlus(scaled, 0x48c27395, 0);
    }
    naturalTimesPlus(scaled, pow(5, power2 % 13), 0);
  }
  if (above.length === 0) return new ExactFloat(new Wide(0n, 0n), 0);
  const distance = naturalBits(above) - naturalBits(below);
  const shorter: Gc<u32[]> = distance < 0 ? above : below;
  naturalShiftLeft(shorter, Math.abs(distance));
  const spare = ((0 - naturalBits(below)) | 0) & 31;
  naturalShiftLeft(above, spare);
  naturalShiftLeft(below, spare);
  let mantissa: Wide = new Wide(0n, 0n);
  const all: u32[] = [0, 30, 30, 30, EXACT_BITS - 91];
  for (const bits of all) {
    naturalTimesPlus(above, (1 << bits) >>> 0, 0);
    mantissa = mantissa.shl(bits).or(new Wide(naturalDivide(above, below), 0n));
  }
  return new ExactFloat(mantissa.shl(1).or(new Wide(u64(bitOf(isCut || above.length !== 0)), 0n)), exponent + distance - EXACT_BITS);
}

export function literalDecimal(literal: Literal): raw32 | null {
  return parseF32(latin1(literal.text));
}

export function literalDecimalRaw64(literal: Literal): raw64 | null {
  return parseF64(latin1(literal.text));
}

export function literalToHalf(literal: Literal, isBrain: boolean): u64 {
  return exactFloatIeee(literalExact(literal), isBrain ? FORMAT_BRAIN : FORMAT_HALF);
}

export function literalToF32(literal: Literal): raw32 {
  const x: raw32 | null = literalDecimal(literal);
  return x !== null ? x : rawOf32(int(exactFloatIeee(literalExact(literal), FORMAT_SINGLE) & 0xffffffffn));
}

export function literalToF64(literal: Literal): raw64 {
  const x: raw64 | null = literalDecimalRaw64(literal);
  return x !== null ? x : rawOf(exactFloatIeee(literalExact(literal), FORMAT_DOUBLE));
}

export function literalToLongDouble(literal: Literal, format: Format): LongDouble {
  return newLongDouble(format, false, literalExact(literal));
}

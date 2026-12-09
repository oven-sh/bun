"use on demand";
"use among threads";
import { Buf, repeated, zeros } from "../../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isAsciiDigit, upper } from "../../../../rust/bytes.ts";
import { numberFract, numberIsFinite } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { log32, saturatingAddI64, saturatingMulI64, toDigit, u64OfFloat } from "../../../../rust/integers.ts";
import { ctz32 } from "../../../../rust/numbers.ts";
import { floatIn, parseI64 } from "../../../../rust/rare.ts";
import { Vec, isSameList, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, i64, latin1, letters, u64 } from "dough";
import { NodeKind } from "../../../ahead.ts";
import { FormatDouble } from "../../../bun-core/fmt.ts";
import { indexOfAny, indexOfCharUsize, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import type { Cx } from "../../context.ts";
import type { Literal } from "../../literal.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { numberToString } from "../../utils/text.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow literal numbers that lose precision. */
export class NoLossOfPrecision implements Value {
  constructor(readonly ignoreDecimals: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-loss-of-precision", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().numberLiterals();
  }

  static new(options: Lasting<Json[]>): NoLossOfPrecision {
    return new NoLossOfPrecision(ignoresDecimals(options));
  }

  onNumberLiteral(literal: Literal, cx: Pinned<Cx<NoLossOfPrecision>>): void {
    noLossOfPrecisionCheck(literal, this.ignoreDecimals, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_LOSS_OF_PRECISION: Message = Message.new("noLossOfPrecision", "This number literal will lose precision at runtime.");

/** True if the integer with these `digits`, of `bitsPerDigit` bits each, isn't exactly representable as a double. */
function notBaseTenLosesPrecision(digits: Bytes, bitsPerDigit: u32): boolean {
  // The positions of the first and last set bits, counted from the first bit.
  let first: u32 | null = null;
  let last: u32 = 0;
  let at: u32 = 0;
  for (const digit of digits) {
    const digit2 = toDigit(digit, 16);
    if (digit2 === null) continue;
    if (digit2 !== 0) {
      if (first === null) first = (((((at + bitsPerDigit) >>> 0) - 1) >>> 0) - log32(digit2)) >>> 0;
      last = (((((at + bitsPerDigit) >>> 0) - 1) >>> 0) - ctz32(digit2)) >>> 0;
    }
    at = (at + bitsPerDigit) >>> 0;
  }
  return first !== null && ((last - first) >>> 0 >= 53 || (at - first) >>> 0 > 0x400 >>> 0);
}

/**
 * oxlint formats `value as u64`, which saturates to `u64::MAX` from 2^64 up, in the literal's base. It reports a
 * literal that doesn't end with those digits: `0x10000000000000000` is reported, `0xFFFFFFFFFFFFFFFFFFFF` isn't.
 */
function notBaseTenLosesPrecisionInOxlint(digits: Bytes, bitsPerDigit: u32): boolean {
  // Integers from here up round to 2^64 or more as a double.
  let sum: Wide = new Wide(0n, 0n);
  for (const digit of digits) {
    const digit2 = toDigit(digit, 16);
    if (digit2 === null) continue;
    sum = sum.saturatingUnsignedMul(new Wide(1n, 0n).shl(bitsPerDigit)).saturatingUnsignedAdd(new Wide(u64(digit2), 0n));
  }
  if (sum.isBelow(ROUNDS_TO_TWO_POW_64)) {
    const integer = sum.low;
    return u64OfFloat(Number(integer)) !== integer;
  }
  const max =
    bitsPerDigit === 4 ? letters("FFFFFFFFFFFFFFFF") : bitsPerDigit === 3 ? letters("1777777777777777777777") : repeated(ch("1"), 64);
  const most = max.length;
  const all = pinned(new Vec<u8>());
  let count = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    if (count >= most) break;
    const digit = digits[i];
    if (digit === ch("_")) continue;
    count++;
    all.push(upper(digit));
  }
  const vec = pinned(new Vec<u8>());
  vec.reserve(max.length);
  for (let i = max.length - 1; i >= 0; i--) vec.push(max[i]);
  return !isSameList(all.all(), vec.all(), (x, y) => x === y);
}

const ROUNDS_TO_TWO_POW_64: Wide = new Wide(0xfffffffffffffc00n, 0n);

/**
 * `value.toPrecision(precision)` for a finite `value > 0` and a precision from 1 to 100. Returns the digits and the
 * exponent of the first digit.
 */
function toPrecision(value: number, precision: usize): [Pinned<Buf>, i64] {
  const buffer = zeros(124);
  const text = FormatDouble.toExponential(buffer, value, ((precision >>> 0) - 1) >>> 0);
  const [digits, exponent] = splitOnceChar(text, ch("e")) ?? [text, letters("0")];
  const exponent2 = isUtf8(exponent) ? parseI64(latin1(exponent), 10) : null;
  const all = pinned(new Buf());
  for (const digit of digits) {
    if (!isAsciiDigit(digit)) continue;
    all.push(digit);
  }
  return [all, exponent2 ?? i64(0)];
}

function baseTenLosesPrecision(raw: Bytes): boolean {
  const e = indexOfAny(raw, letters("eE"));
  let mantissa: Bytes;
  let exponent: Bytes;
  if (e !== null) {
    mantissa = cut(raw, 0, e);
    exponent = cut(raw, e + 1);
  } else {
    mantissa = raw;
    exponent = OF_TEXT_TABLE;
  }
  const point = indexOfCharUsize(mantissa, ch("."));
  let count = 0;
  for (const item of mantissa) {
    if (!isAsciiDigit(item)) continue;
    count++;
  }
  let count2 = 0;
  for (const item of mantissa) {
    if (!isAsciiDigit(item)) continue;
    if (item !== ch("0")) break;
    count2++;
  }
  if (count2 === count) return false;
  let integerDigits: usize;
  if (point !== null) {
    let count = 0;
    for (let i = 0; i < point; i++) {
      if (!isAsciiDigit(mantissa[i])) continue;
      count++;
    }
    integerDigits = count;
  } else {
    integerDigits = count;
  }
  // The trailing zeros of `1.00` count towards the precision. Those of `100` and `100.` don't.
  const x = integerDigits === count;
  let trailingZeros: usize;
  if (x) {
    let count = 0;
    for (let i = mantissa.length - 1; i >= 0; i--) {
      const item = mantissa[i];
      if (!isAsciiDigit(item)) continue;
      if (item !== ch("0")) break;
      count++;
    }
    trailingZeros = count;
  } else {
    trailingZeros = 0;
  }
  const precision = count - count2 - trailingZeros;
  const isNegative = exponent.length > 0 && exponent[0] === ch("-");
  let sum: i64 = 0n;
  for (const item of exponent) {
    if (!isAsciiDigit(item)) continue;
    sum = saturatingAddI64(saturatingMulI64(sum, 10n), i64((item - ch("0")) & 255));
  }
  const magnitude = saturatingAddI64(i64(integerDigits) - 1n - i64(count2), isNegative ? -sum : sum);
  // Every number with up to 15 digits that isn't near a double's limits round-trips through the nearest double.
  if (precision <= 15 && magnitude >= -307n && magnitude <= 307n) return false;
  if (precision > 100) return true;
  const text = pinned(new Buf());
  for (const item of raw) {
    if (item === ch("_")) continue;
    text.push(item);
  }
  const bytes = text.bytes();
  const value = isUtf8(bytes) ? floatIn(latin1(bytes)) : null;
  if (value === null) return false;
  if (value === 0 || !numberIsFinite(+value)) return true;
  const [stored, storedMagnitude] = toPrecision(value, precision);
  if (magnitude !== storedMagnitude) return true;
  const vec = pinned(new Vec<u8>());
  let count3 = 0;
  let count4 = 0;
  for (const item of mantissa) {
    if (count3 >= precision) break;
    if (!isAsciiDigit(item)) continue;
    if (!(count4++ >= count2)) continue;
    count3++;
    vec.push(item);
  }
  const vec2 = pinned(new Vec<u8>());
  vec2.reserve(stored.length);
  for (const item of stored.bytes()) vec2.push(item);
  return !isSameList(vec.all(), vec2.all(), (x, y) => x === y);
}

/** True if the number literal `raw` isn't the number it evaluates to at run time. */
function losesPrecision(raw: Bytes, isOxlint: boolean): boolean {
  const hasRadix =
    raw.length >= 2 &&
    raw[0] === ch("0") &&
    (raw[1] === ch("x") || raw[1] === ch("X") || raw[1] === ch("o") || raw[1] === ch("O") || raw[1] === ch("b") || raw[1] === ch("B"));
  // Fast path: at most 15 decimal digits, or 13 digits of 4 bits, and no exponent.
  if (raw.length <= 15 && (hasRadix || indexOfAny(raw, letters("eE")) === null)) return false;
  const notBaseTen = isOxlint ? notBaseTenLosesPrecisionInOxlint : notBaseTenLosesPrecision;
  if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("x") || raw[1] === ch("X"))) {
    const digits = cut(raw, 2);
    return notBaseTen(digits, 4);
  }
  if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("o") || raw[1] === ch("O"))) {
    const digits = cut(raw, 2);
    return notBaseTen(digits, 3);
  }
  if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("b") || raw[1] === ch("B"))) {
    const digits = cut(raw, 2);
    return notBaseTen(digits, 1);
  }
  if (raw.length >= 1 && raw[0] === ch("0")) {
    const digits = cut(raw, 1);
    if (digits.length !== 0) {
      let found: boolean = true;
      for (const digit of digits) {
        let holds: boolean;
        switch (digit) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found) return notBaseTen(digits, 3);
    }
  }
  return baseTenLosesPrecision(raw);
}

/**
 * True if the number has a fractional part at run time. Then the digits that don't fit only round it, as the author
 * expects of `3.14159265358979323846`. An integer such as a 64-bit ID becomes a different integer.
 */
function isDecimal(raw: Bytes): boolean {
  const text = pinned(new Buf());
  for (const item of raw) {
    if (item === ch("_")) continue;
    text.push(item);
  }
  const bytes = text.bytes();
  const value = isUtf8(bytes) ? floatIn(latin1(bytes)) : null;
  return value !== null && numberIsFinite(+value) && numberFract(+value) !== 0;
}

/** `ignoreDecimals`, which only `bun lint` has. */
export function ignoresDecimals(options: Lasting<Json[]>): boolean {
  return objectBoolOr(optionsObject(options, 0), "ignoreDecimals", false);
}

export function noLossOfPrecisionCheck<R>(literal: Literal, ignoreDecimals: boolean, cx: Pinned<Cx<R>>): void {
  const raw = literal.text();
  // An exponent needs at least three characters.
  if (raw.length > 2 && !endsWithText(raw, "n") && losesPrecision(raw, cx.base.file.language.isOxlint)) report(literal, ignoreDecimals, cx);
}

function report<R>(literal: Literal, ignoreDecimals: boolean, cx: Pinned<Cx<R>>): void {
  "use cold";
  if (ignoreDecimals && isDecimal(literal.text())) return;
  const gone = pinned(
    cx.report(literal, NO_LOSS_OF_PRECISION).hintWith(() => {
      const owner = literal.owner;
      if (owner.kind !== NodeKind.Expr) return null;
      const number = owner.value;
      const number2 = number.asNumber();
      if (number2 === null) return null;
      return `At runtime it's ${asUtf8(pinned(numberToString(number2)).bytes())}.`;
    }),
  );
  gone.drop();
}

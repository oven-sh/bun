// Made by tools/from-rust/bun.sh.
import { bitOf, bitsOf, floatOf, i64, int, rawEquals, u64, wrapI64, wrapU64 } from "dough";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import {
  absI32,
  i32OfFloat,
  i64OfFloat,
  saturatingSubI32,
  u64OfFloat,
  unboundedShrU64,
  unsignedAbsI64,
  usizeOfInt,
} from "../rust/integers.ts";
import { numberAbs, numberIsInfinite, numberIsSignNegative } from "../rust/formatting.ts";
import { checkedSubI32, numberIsSubnormal } from "../rust/rare.ts";
import { INFINITY_FLAG } from "./constants.ts";
import { NAN_FLAG, NEGATIVE_FLAG } from "./constants-2.ts";
import { BcdKind } from "./records.ts";
import type { Bcd } from "./records.ts";
import { DecNum, DecimalQuantity, DigitBytesKind } from "./records-3.ts";
import type { DigitBytes } from "./records-3.ts";
import { RoundingMode, Signum } from "./records-9.ts";
import { POWERS_OF_TEN_AT_HAND } from "./tables-2.ts";
import { digitsToDouble, shortestDigits } from "./icu-i18n-double-conversion.ts";
import { decNumDivide, decNumFromDigits, decNumMultiply, digitBytesCopyOf } from "./icu-i18n-number-decnum.ts";
import { decimalQuantityCompact, decimalQuantityReadLongToBcd } from "./icu-i18n-number-decimalquantity-2.ts";

/** `to_midpoint` compares the absolute value with the midpoint of the candidates, the lower of which `is_even`. */
export function roundingModeRoundsTowardZero(roundingMode: RoundingMode, isEven: boolean, isNegative: boolean, toMidpoint: int): boolean {
  {
    const x2 = roundingMode as RoundingMode;
    if (
      !(x2 === RoundingMode.Up || x2 === RoundingMode.Down || x2 === RoundingMode.Ceiling || x2 === RoundingMode.Floor) &&
      toMidpoint !== 0
    )
      return toMidpoint < 0;
    switch (roundingMode) {
      case RoundingMode.Up:
      case RoundingMode.HalfUp: {
        return false;
      }
      case RoundingMode.Down:
      case RoundingMode.HalfDown: {
        return true;
      }
      case RoundingMode.Ceiling:
      case RoundingMode.HalfCeiling: {
        return isNegative;
      }
      case RoundingMode.Floor:
      case RoundingMode.HalfFloor: {
        return !isNegative;
      }
      default: {
        return isEven;
      }
    }
  }
}

export function bcdDefault(): Bcd {
  "use inline";
  return { kind: BcdKind.Long, value: 0n };
}

export function decimalQuantityDefault(): DecimalQuantity {
  "use inline";
  return new DecimalQuantity(0, 0, 0, false, 0, 0, 0, 0, 0, bcdDefault());
}

export function decimalQuantityTryClone(decimalQuantity: Pinned<DecimalQuantity>): DecimalQuantity {
  const x = decimalQuantity.bcd;
  let bcd: Bcd;
  if (x.kind === BcdKind.Long) {
    const bcdLong2 = x.value;
    bcd = { kind: BcdKind.Long, value: bcdLong2 };
  } else {
    const bytes = x.value;
    let x2: Bytes;
    if (bytes.kind === DigitBytesKind.Inline) {
      const digits = bytes.value;
      x2 = digits;
    } else {
      const digits = bytes.value;
      x2 = digits.bytes();
    }
    const to = Math.max(decimalQuantity.precision, 0);
    let x3: Bytes;
    if (to <= x2.length) {
      const value: Bytes = cut(x2, 0, to);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    bcd = { kind: BcdKind.Bytes, value: digitBytesCopyOf(x3) };
  }
  return new DecimalQuantity(
    decimalQuantity.scale,
    decimalQuantity.precision,
    decimalQuantity.flags,
    decimalQuantity.isApproximate,
    decimalQuantity.origDouble,
    decimalQuantity.origDelta,
    decimalQuantity.lReqPos,
    decimalQuantity.rReqPos,
    decimalQuantity.exponent,
    bcd,
  );
}

/** Removes the digits at 10^`max_int` and above. */
export function decimalQuantityApplyMaxInteger(decimalQuantity: Pinned<DecimalQuantity>, maxInt: i32): void {
  if (decimalQuantity.precision === 0) return;
  if (maxInt <= decimalQuantity.scale) {
    decimalQuantitySetBcdToZero(decimalQuantity);
    return;
  }
  if (maxInt <= ((((decimalQuantity.scale + decimalQuantity.precision) | 0) - 1) | 0)) {
    decimalQuantity.precision = (maxInt - decimalQuantity.scale) | 0;
    const x = decimalQuantity.bcd;
    if (x.kind === BcdKind.Long) {
      let bcdLong2: u64 = x.value;
      bcdLong2 = bcdLong2 & wrapU64(wrapU64(1n << u64(Math.imul(decimalQuantity.precision, 4) | 0)) - 1n);
      decimalQuantity.bcd = { kind: BcdKind.Long, value: bcdLong2 } as Bcd;
    }
    decimalQuantityCompact(decimalQuantity);
    return;
  }
}

/** Rounds to a multiple of `increment` * 10^`magnitude`. `increment` has at most 17 digits, and 0 fails. */
export function decimalQuantityRoundToIncrement(
  decimalQuantity: Pinned<DecimalQuantity>,
  increment: u64,
  magnitude: i32,
  roundingMode: RoundingMode,
): void {
  if (decimalQuantity.precision === 0) return;
  const incrementDq = pinned(decimalQuantityFromInteger(increment));
  decimalQuantityAdjustMagnitude(incrementDq, magnitude);
  const room: Bytes = zeros(16);
  const incrementDn = pinned(
    decNumFromDigits(decimalQuantityDigits(incrementDq, room), incrementDq.scale, (incrementDq.flags & NEGATIVE_FLAG) !== 0),
  );
  const room2: Bytes = zeros(16);
  decimalQuantitySetToDecNum(
    decimalQuantity,
    pinned(
      decNumDivide(
        pinned(
          decNumFromDigits(
            decimalQuantityDigits(decimalQuantity, room2),
            decimalQuantity.scale,
            (decimalQuantity.flags & NEGATIVE_FLAG) !== 0,
          ),
        ),
        incrementDn,
      ),
    ),
  );
  decimalQuantityRoundToMultiple(decimalQuantity, 1, 0, roundingMode);
  decimalQuantityMultiplyBy(decimalQuantity, incrementDn);
}

export function decimalQuantityMultiplyBy(decimalQuantity: Pinned<DecimalQuantity>, multiplicand: Pinned<DecNum>): void {
  "use inline";
  if (decimalQuantity.precision === 0) return;
  const room: Bytes = zeros(16);
  decimalQuantitySetToDecNum(
    decimalQuantity,
    pinned(
      decNumMultiply(
        pinned(
          decNumFromDigits(
            decimalQuantityDigits(decimalQuantity, room),
            decimalQuantity.scale,
            (decimalQuantity.flags & NEGATIVE_FLAG) !== 0,
          ),
        ),
        multiplicand,
      ),
    ),
  );
}

/** Multiplies by 10^`delta`. */
export function decimalQuantityAdjustMagnitude(decimalQuantity: Pinned<DecimalQuantity>, delta: i32): void {
  "use inline";
  if (decimalQuantity.precision !== 0) {
    decimalQuantity.scale = (decimalQuantity.scale + delta) | 0;
    decimalQuantity.origDelta = (decimalQuantity.origDelta + delta) | 0;
    return;
  }
}

export function decimalQuantityGetUpperDisplayMagnitude(decimalQuantity: Pinned<DecimalQuantity>): i32 {
  "use inline";
  return (Math.max(decimalQuantity.lReqPos, (decimalQuantity.scale + decimalQuantity.precision) | 0) - 1) | 0;
}

/** Treats NaN as zero. */
export function decimalQuantitySignum(decimalQuantity: Pinned<DecimalQuantity>): Signum {
  const x = decimalQuantity.precision === 0 && !((decimalQuantity.flags & INFINITY_FLAG) !== 0);
  const x2 = (decimalQuantity.flags & NEGATIVE_FLAG) !== 0;
  if (x && x2) return Signum.NegZero;
  if (x && !x2) return Signum.PosZero;
  if (!x && x2) return Signum.Neg;
  return Signum.Pos;
}

export function decimalQuantityFromInteger(n: u64): DecimalQuantity {
  const quantity = pinned(decimalQuantityDefault());
  if (n !== 0n) decimalQuantityReadLongToBcd(quantity, n, 0);
  return quantity.moved();
}

export function decimalQuantityFromLong(n: i64): DecimalQuantity {
  const base = pinned(decimalQuantityFromInteger(unsignedAbsI64(n)));
  return new DecimalQuantity(
    base.scale,
    base.precision,
    n < 0n ? NEGATIVE_FLAG : 0,
    base.isApproximate,
    base.origDouble,
    base.origDelta,
    base.lReqPos,
    base.rReqPos,
    base.exponent,
    base.bcd,
  );
}

export function decimalQuantitySetToDouble(decimalQuantity: Pinned<DecimalQuantity>, n: number): void {
  decimalQuantitySetBcdToZero(decimalQuantity);
  decimalQuantity.flags = numberIsSignNegative(+n) ? NEGATIVE_FLAG : 0;
  if (!rawEquals(n, n)) {
    decimalQuantity.flags |= NAN_FLAG;
    return;
  }
  if (numberIsInfinite(+n)) {
    decimalQuantity.flags |= INFINITY_FLAG;
    return;
  }
  if (n !== 0) {
    decimalQuantitySetToDoubleFast(decimalQuantity, numberAbs(+n));
    return;
  }
}

export function decimalQuantitySetToDoubleFast(decimalQuantity: Pinned<DecimalQuantity>, n: number): void {
  const exponent = int(bitsOf(n) >> 52n) - 0x3ff;
  const integer: i64 = i64OfFloat(n);
  if (exponent <= 52 && Number(integer) === n) {
    decimalQuantityReadLongToBcd(decimalQuantity, unsignedAbsI64(integer), 0);
    return;
  }
  decimalQuantity.isApproximate = true as boolean;
  decimalQuantity.origDouble = n;
  if (numberIsSubnormal(+n)) {
    decimalQuantityConvertToAccurateDouble(decimalQuantity);
    return;
  }
  const fracLength = i32OfFloat(((52 - exponent) as number) / floatOf(0x400a934f0979a371n));
  const x2 = 0 + Math.trunc(absI32(fracLength) / 22);
  const at = usizeOfInt(0 + (absI32(fracLength) % 22));
  let x: number;
  if (at < 22) {
    const value = POWERS_OF_TEN_AT_HAND[at];
    x = value;
  } else {
    x = 0;
  }
  if (fracLength >= 0) {
    for (let item = 0; item < x2; item++) {
      n *= 1e22;
    }
    n *= x;
  } else {
    for (let item = 0; item < x2; item++) {
      n /= 1e22;
    }
    n /= x;
  }
  decimalQuantityReadLongToBcd(decimalQuantity, u64OfFloat(n + 0.5), 0 - fracLength);
}

export function decimalQuantityConvertToAccurateDouble(decimalQuantity: Pinned<DecimalQuantity>): void {
  const x: [u64, i32] = shortestDigits(decimalQuantity.origDouble);
  const delta = decimalQuantity.origDelta;
  const digits: u64 = x[0];
  const exponent = x[1];
  decimalQuantitySetBcdToZero(decimalQuantity);
  decimalQuantityReadLongToBcd(decimalQuantity, digits, (exponent + delta) | 0);
}

export function decimalQuantitySetToDecNum(decimalQuantity: Pinned<DecimalQuantity>, decnum: Pinned<DecNum>): void {
  decimalQuantitySetBcdToZero(decimalQuantity);
  decimalQuantity.flags = decnum.isNegative ? NEGATIVE_FLAG : 0;
  if (decnum.isInfinite) decimalQuantity.flags |= INFINITY_FLAG;
  const x2 = decnum.bytes;
  let x: Bytes;
  if (x2.kind === DigitBytesKind.Inline) {
    const digits = x2.value;
    x = digits;
  } else {
    const digits = x2.value;
    x = digits.bytes();
  }
  let x3: Bytes;
  if (decnum.count <= x.length) {
    const value: Bytes = cut(x, 0, decnum.count);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  let x4: Bcd;
  if (x3.length <= 16) {
    let sum: u64 = 0n;
    for (let i = x3.length - 1; i >= 0; i--) {
      sum = wrapU64(sum << 4n) | u64(x3[i]);
    }
    x4 = { kind: BcdKind.Long, value: sum };
  } else {
    x4 = { kind: BcdKind.Bytes, value: digitBytesCopyOf(x3) };
  }
  decimalQuantity.bcd = x4 as Bcd;
  decimalQuantity.scale = decnum.exponent;
  decimalQuantity.precision = Math.min(x3.length, 0x7fffffff);
  decimalQuantityCompact(decimalQuantity);
}

/** Returns the last 18 digits of the integer part of the absolute value, with the exponent applied. */
export function decimalQuantityTruncatedInteger(decimalQuantity: Pinned<DecimalQuantity>): i64 {
  const shift = (decimalQuantity.scale + decimalQuantity.exponent) | 0;
  const upperMagnitude = Math.min(
    (((((decimalQuantity.scale + decimalQuantity.precision) | 0) - 1) | 0) + decimalQuantity.exponent) | 0,
    17,
  );
  const end = upperMagnitude + 1;
  let sum: i64 = 0n;
  for (let item = end - 1; item >= 0; item--) {
    sum = wrapI64(wrapI64(sum * 10n) + i64(decimalQuantityGetDigitPos(decimalQuantity, (item - shift) | 0)));
  }
  return sum;
}

/** Returns the fraction digits as an integer, with the exponent applied. */
export function decimalQuantityToFractionLong(decimalQuantity: Pinned<DecimalQuantity>, includeTrailingZeros: boolean): u64 {
  const lowerMagnitude = includeTrailingZeros ? Math.min(decimalQuantity.rReqPos, decimalQuantity.scale) : decimalQuantity.scale;
  const topMagnitude = (((decimalQuantity.scale + decimalQuantity.precision) | 0) - 1) | 0;
  let magnitude: i32 = (-1 - decimalQuantity.exponent) | 0;
  let result: u64 = 0n;
  while (magnitude >= lowerMagnitude && result <= 0xde0b6b3a7640000n) {
    let holds: boolean = result === 0n;
    if (holds) {
      const x = (magnitude - decimalQuantity.scale) | 0;
      holds = !(x >= 0 && x < decimalQuantity.precision);
    }
    if (holds) {
      if (topMagnitude >= magnitude) break;
      magnitude = topMagnitude;
      continue;
    }
    result = wrapU64(wrapU64(result * 10n) + u64(decimalQuantityGetDigitPos(decimalQuantity, (magnitude - decimalQuantity.scale) | 0)));
    const next: i32 | null = checkedSubI32(magnitude, 1);
    if (next === null) break;
    magnitude = next as i32;
  }
  while (!includeTrailingZeros && result !== 0n && result % 10n === 0n) {
    result /= 10n;
  }
  return result;
}

/** Returns the absolute value of a finite number, with the exponent applied. */
export function decimalQuantityAbsoluteValue(decimalQuantity: Pinned<DecimalQuantity>): number {
  "use inline";
  const point: i64 = i64((((((decimalQuantity.scale + decimalQuantity.precision) | 0) - 1) | 0) + decimalQuantity.exponent) | 0) + 1n;
  const room: Bytes = zeros(16);
  return digitsToDouble(decimalQuantityDigits(decimalQuantity, room), point);
}

export function decimalQuantityToDouble(decimalQuantity: Pinned<DecimalQuantity>): number {
  if ((decimalQuantity.flags & NAN_FLAG) !== 0) return floatOf(0x7ff8000000000000n);
  const magnitude: number =
    (decimalQuantity.flags & INFINITY_FLAG) !== 0 ? floatOf(0x7ff0000000000000n) : decimalQuantityAbsoluteValue(decimalQuantity);
  if ((decimalQuantity.flags & NEGATIVE_FLAG) !== 0) return -magnitude;
  return magnitude;
}

/** `step` is 1 or 5. ICU4C: number_decimalquantity.cpp, DecimalQuantity::roundToMagnitude */
export function decimalQuantityRoundToMultiple(
  decimalQuantity: Pinned<DecimalQuantity>,
  step: u8,
  magnitude: i32,
  roundingMode: RoundingMode,
): void {
  if (decimalQuantity.isApproximate) {
    if (decimalQuantityNeedsAccurateDouble(decimalQuantity, step, saturatingSubI32(magnitude, decimalQuantity.scale), roundingMode))
      decimalQuantityConvertToAccurateDouble(decimalQuantity);
    decimalQuantity.isApproximate = false as boolean;
    decimalQuantity.origDelta = 0;
  }
  const position = saturatingSubI32(magnitude, decimalQuantity.scale);
  const trailingDigit = decimalQuantityGetDigitPos(decimalQuantity, position);
  const remainder = trailingDigit % step;
  if ((position <= 0 && remainder === 0) || decimalQuantity.precision === 0) return;
  const x = 0 + Math.trunc(step / 2);
  const x2 = decimalQuantityGetDigitPos(decimalQuantity, (position - 1) | 0);
  const x3 = position !== 1;
  const toMidpoint = (remainder < x ? -1 : bitOf(remainder > x)) || (x2 < 5 ? -1 : bitOf(x2 > 5)) || bitOf(x3) - bitOf(false);
  const isEven = trailingDigit % 2 === 0;
  const roundDown = roundingModeRoundsTowardZero(roundingMode, isEven, (decimalQuantity.flags & NEGATIVE_FLAG) !== 0, toMidpoint);
  if (position >= decimalQuantity.precision) {
    decimalQuantitySetBcdToZero(decimalQuantity);
    decimalQuantity.scale = magnitude;
  } else {
    decimalQuantityShiftRight(decimalQuantity, position);
  }
  let lastDigit: u8 = (((trailingDigit - remainder) & 255) + (roundDown ? 0 : step)) & 255;
  if (lastDigit === 10) {
    const end = decimalQuantity.precision;
    let count = 0;
    for (let item = 1; item < end; item++) {
      if (decimalQuantityGetDigitPos(decimalQuantity, item) !== 9) break;
      count++;
    }
    decimalQuantityShiftRight(decimalQuantity, (1 + (count | 0)) | 0);
    lastDigit = (decimalQuantityGetDigitPos(decimalQuantity, 0) + 1) & 255;
  }
  const x4 = decimalQuantity.bcd;
  if (x4.kind === BcdKind.Long) {
    let bcdLong2: u64 = x4.value;
    bcdLong2 = (bcdLong2 & 0xfffffffffffffff0n) | u64(lastDigit);
    decimalQuantity.bcd = { kind: BcdKind.Long, value: bcdLong2 } as Bcd;
  } else {
    let bytes: DigitBytes = x4.value;
    const x6 = bytes;
    let x5: Bytes;
    if (x6.kind === DigitBytesKind.Inline) {
      const digits = x6.value;
      x5 = digits;
    } else {
      const digits = x6.value;
      x5 = digits.bytes();
    }
    const value = lastDigit;
    if (0 < x5.length) x5[0] = value;
  }
  decimalQuantity.precision = Math.max(decimalQuantity.precision, 1);
  decimalQuantityCompact(decimalQuantity);
}

/** Returns whether the reliable digits are too few to round at `position`, or too close to the rounding boundary. */
export function decimalQuantityNeedsAccurateDouble(
  decimalQuantity: Pinned<DecimalQuantity>,
  step: u8,
  position: i32,
  roundingMode: RoundingMode,
): boolean {
  const lowestReliable = (decimalQuantity.precision - 14) | 0;
  const leading = saturatingSubI32(position, 1);
  if (leading < lowestReliable) return true;
  const from = Math.max(lowestReliable, 0);
  const to = Math.min(leading, decimalQuantity.precision);
  const restIs = (digit: u8): boolean => {
    const pair: [i32, i32] = [from, to];
    const from2 = pair[0];
    const end = pair[1];
    let found: boolean = true;
    for (let item = from2; item < end; item++) {
      if (decimalQuantityGetDigitPos(decimalQuantity, item) !== digit) {
        found = false;
        break;
      }
    }
    return found;
  };
  const digits = decimalQuantityGetDigitPos(decimalQuantity, position) % step;
  const digits2 = decimalQuantityGetDigitPos(decimalQuantity, leading);
  if (!(
    roundingMode === RoundingMode.Up ||
    roundingMode === RoundingMode.Down ||
    roundingMode === RoundingMode.Ceiling ||
    roundingMode === RoundingMode.Floor
  ))
    return (
      (digits === 0 + Math.trunc(step / 2) && digits2 === 4 && restIs(9)) ||
      (digits === 0 + Math.trunc(step / 2) && digits2 === 5 && restIs(0))
    );
  return (digits === ((step - 1) & 255) && digits2 === 9 && restIs(9)) || (digits === 0 && digits2 === 0 && restIs(0));
}

/** Returns the digit at `position`, counted from the least significant digit, or 0 if out of range. */
export function decimalQuantityGetDigitPos(decimalQuantity: Pinned<DecimalQuantity>, position: i32): u8 {
  const x = decimalQuantity.bcd;
  if (x.kind === BcdKind.Bytes) {
    const bytes = x.value;
    if (position >= 0 && position < decimalQuantity.precision) {
      let x2: Bytes;
      if (bytes.kind === DigitBytesKind.Inline) {
        const digits = bytes.value;
        x2 = digits;
      } else {
        const digits = bytes.value;
        x2 = digits.bytes();
      }
      const at = usizeOfInt(position);
      let x3: u8;
      if (at < x2.length) {
        const value = x2[at];
        x3 = value;
      } else {
        x3 = 0;
      }
      return x3;
    }
  }
  if (x.kind === BcdKind.Long) {
    const bcdLong2 = x.value;
    if (position >= 0 && position < 16) return int((bcdLong2 >> u64(Math.imul(position, 4) | 0)) & 255n) & 15;
  }
  return 0;
}

/** Returns the digits, least significant first. Those of a `Bcd::Long` are unpacked into `buffer`. */
export function decimalQuantityDigits(decimalQuantity: Pinned<DecimalQuantity>, buffer: Bytes): Bytes {
  const count = Math.max(decimalQuantity.precision, 0);
  const x = decimalQuantity.bcd;
  if (x.kind === BcdKind.Long) {
    let bcdLong2: u64 = x.value;
    let x2: Bytes;
    if (count <= 16) {
      const value: Bytes = cut(buffer, 0, count);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    for (let i = 0; i < x2.length; i++) {
      x2[i] = int(bcdLong2 & 255n) & 15;
      bcdLong2 = bcdLong2 >> 4n;
    }
    return x2;
  }
  const bytes = x.value;
  let x2: Bytes;
  if (bytes.kind === DigitBytesKind.Inline) {
    const digits = bytes.value;
    x2 = digits;
  } else {
    const digits = bytes.value;
    x2 = digits.bytes();
  }
  let x3: Bytes;
  if (count <= x2.length) {
    const value: Bytes = cut(x2, 0, count);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  return x3;
}

/** Removes the `count` least significant digits. `count` must not be negative. Call `compact` afterwards. */
export function decimalQuantityShiftRight(decimalQuantity: Pinned<DecimalQuantity>, count: i32): void {
  const x = decimalQuantity.bcd;
  if (x.kind === BcdKind.Bytes) {
    let bytes: DigitBytes = x.value;
    const x3 = bytes;
    let x2: Bytes;
    if (x3.kind === DigitBytesKind.Inline) {
      const digits = x3.value;
      x2 = digits;
    } else {
      const digits = x3.value;
      x2 = digits.bytes();
    }
    const to = Math.max(decimalQuantity.precision, 0);
    let x4: Bytes;
    if (to <= x2.length) {
      const value: Bytes = cut(x2, 0, to);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    x4.copyWithin(0, Math.min(usizeOfInt(count), x4.length), x4.length);
  } else {
    let bcdLong2: u64 = x.value;
    bcdLong2 = unboundedShrU64(bcdLong2, Math.imul(count >>> 0, 4) >>> 0);
    decimalQuantity.bcd = { kind: BcdKind.Long, value: bcdLong2 } as Bcd;
  }
  decimalQuantity.scale = (decimalQuantity.scale + count) | 0;
  decimalQuantity.precision = (decimalQuantity.precision - count) | 0;
}

/** Keeps the flags and the required positions. */
export function decimalQuantitySetBcdToZero(decimalQuantity: Pinned<DecimalQuantity>): void {
  "use inline";
  const base = pinned(decimalQuantityDefault());
  decimalQuantity.become(
    new DecimalQuantity(
      base.scale,
      base.precision,
      decimalQuantity.flags,
      base.isApproximate,
      base.origDouble,
      base.origDelta,
      decimalQuantity.lReqPos,
      decimalQuantity.rReqPos,
      base.exponent,
      base.bcd,
    ),
  );
}

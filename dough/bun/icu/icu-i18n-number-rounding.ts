// Made by tools/from-rust/bun.sh.
import { i64, u64, wrapU64 } from "dough";
import { halvesOf, wholeOf } from "../rust/wide.ts";
import { pinned } from "../rust/vec.ts";
import { MAX_INT_FRAC_SIG } from "./constants.ts";
import { NEGATIVE_FLAG } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_INTERNAL_PROGRAM_ERROR } from "./constants-3.ts";
import { DynMultiplierProducer } from "./abstract.ts";
import { DecimalQuantity, Digits } from "./records-3.ts";
import { PluralForm, PluralOperand, PluralRules } from "./records-8.ts";
import { RoundingImpl, RoundingKind } from "./records-9.ts";
import type { Rounding } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import {
  decimalQuantityAdjustMagnitude,
  decimalQuantityConvertToAccurateDouble,
  decimalQuantityDefault,
  decimalQuantityRoundToIncrement,
  decimalQuantityRoundToMultiple,
  decimalQuantitySetToDouble,
  decimalQuantityTruncatedInteger,
  decimalQuantityTryClone,
} from "./icu-i18n-number-decimalquantity.ts";
import { decimalQuantityGetPluralOperand } from "./icu-i18n-number-decimalquantity-2.ts";
import { findMetaData, ucurrGetRoundingIncrement } from "./icu-common-ucurr.ts";
import { pluralRulesSelectRule } from "./icu-i18n-plurrule-2.ts";

/** Values beyond 16 bits wrap. A `max` of -1 stands for more digits than a `f64` or an `i64` has. */
export function newDigits(min: i32, max: i32): Digits {
  "use inline";
  return new Digits((min << 16) >> 16, (max << 16) >> 16 === -1 ? 0x7fff : (max << 16) >> 16);
}

/** `min_fraction` is not negative. */
export function roundingIncrement(increment: number, minFraction: i32): Rounding {
  if (!(increment > 0 && minFraction <= MAX_INT_FRAC_SIG)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const quantity = pinned(decimalQuantityDefault());
  decimalQuantitySetToDouble(quantity, increment);
  if (quantity.isApproximate) decimalQuantityConvertToAccurateDouble(quantity);
  const old = quantity.scale;
  quantity.scale = 0;
  const magnitude = (old << 16) >> 16;
  const integer: i64 = decimalQuantityTruncatedInteger(quantity);
  return {
    kind: RoundingKind.Increment,
    mantissa: halvesOf(wrapU64((quantity.flags & NEGATIVE_FLAG) !== 0 ? -integer : integer)),
    magnitude,
    minFraction: (minFraction << 16) >> 16,
  };
}

export function roundingForCurrency(currency: [u16, u16, u16]): Rounding {
  const increment: number = ucurrGetRoundingIncrement([currency[0], currency[1], currency[2]]);
  const x: [i32, i32] = findMetaData([currency[0], currency[1], currency[2]]);
  const digits = x[0];
  if (!(digits >= 0 && digits <= MAX_INT_FRAC_SIG)) {
    return { kind: RoundingKind.OutOfBounds };
  }
  if (increment === 0) {
    return { kind: RoundingKind.Fraction, value: newDigits(digits, digits) };
  }
  return roundingIncrement(increment, digits);
}

/** Returns the power of ten of the last of `count` significant digits. */
export function magnitudeOfSignificant(value: Pinned<DecimalQuantity>, count: i16): i32 {
  "use inline";
  const magnitude = value.precision === 0 ? 0 : (((value.scale + value.precision) | 0) - 1) | 0;
  return (((magnitude - count) | 0) + 1) | 0;
}

/** Scales `input`, which must not be zeroish, as `producer` chooses and rounds it. Returns the multiplier. */
export function roundingImplChooseMultiplierAndApply(
  roundingImpl: Pinned<RoundingImpl>,
  input: Pinned<DecimalQuantity>,
  producer: DynMultiplierProducer,
): i32 {
  const magnitude = (((input.scale + input.precision) | 0) - 1) | 0;
  const multiplier = producer.getMultiplier(magnitude);
  decimalQuantityAdjustMagnitude(input, multiplier);
  roundingImplApply(roundingImpl, input);
  if (input.precision === 0 || ((((input.scale + input.precision) | 0) - 1) | 0) === ((magnitude + multiplier) | 0)) return multiplier;
  const nextMultiplier = producer.getMultiplier((magnitude + 1) | 0);
  if (nextMultiplier === multiplier) return multiplier;
  decimalQuantityAdjustMagnitude(input, (nextMultiplier - multiplier) | 0);
  const x = roundingImplApply(roundingImpl, input);
  return nextMultiplier;
}

/** Returns the plural form of a rounded copy of `quantity`. */
export function roundingImplGetPluralSafe(
  roundingImpl: Pinned<RoundingImpl>,
  rules: Pinned<PluralRules>,
  quantity: Pinned<DecimalQuantity>,
): PluralForm {
  "use inline";
  const rounded = pinned(decimalQuantityTryClone(quantity));
  roundingImplApply(roundingImpl, rounded);
  return pluralRulesSelectRule(rules, rounded).form;
}

export function roundingImplApply(roundingImpl: Pinned<RoundingImpl>, value: Pinned<DecimalQuantity>): void {
  const rounding = roundingImpl.rounding;
  if (rounding === null) return;
  const x = rounding as Rounding;
  let displayMagnitude: i32;
  switch (x.kind) {
    case RoundingKind.Unlimited: {
      if (value.isApproximate) decimalQuantityConvertToAccurateDouble(value);
      displayMagnitude = 0;
      break;
    }
    case RoundingKind.Fraction: {
      const digits = x.value;
      decimalQuantityRoundToMultiple(value, 1, 0 - digits.max, roundingImpl.mode);
      displayMagnitude = 0 - digits.min;
      break;
    }
    case RoundingKind.Significant: {
      const digits = x.value;
      decimalQuantityRoundToMultiple(value, 1, magnitudeOfSignificant(value, digits.max), roundingImpl.mode);
      if (value.precision === 0 && digits.min > 0) value.lReqPos = Math.max(value.lReqPos, 1);
      displayMagnitude = magnitudeOfSignificant(value, digits.min);
      break;
    }
    case RoundingKind.FractionSignificant: {
      const fraction = x.fraction;
      const significant = x.significant;
      const relaxed = x.relaxed;
      const byFraction = 0 - fraction.max;
      const bySignificant = magnitudeOfSignificant(value, significant.max);
      const oldMagnitude = (((value.scale + value.precision) | 0) - 1) | 0;
      const magnitude = relaxed ? Math.min(byFraction, bySignificant) : Math.max(byFraction, bySignificant);
      decimalQuantityRoundToMultiple(value, 1, magnitude, roundingImpl.mode);
      const significantIsFiner =
        !((value.precision as i32) === 0) && ((((value.scale + value.precision) | 0) - 1) | 0) !== oldMagnitude
          ? bySignificant < byFraction
          : bySignificant <= byFraction;
      if (relaxed === significantIsFiner) {
        displayMagnitude = magnitudeOfSignificant(value, significant.min);
      } else {
        displayMagnitude = 0 - fraction.min;
      }
      break;
    }
    case RoundingKind.Increment: {
      const mantissa: u64 = wholeOf(x.mantissa);
      const magnitude = x.magnitude;
      const minFraction = x.minFraction;
      if (mantissa === 1n) {
        decimalQuantityRoundToMultiple(value, 1, magnitude, roundingImpl.mode);
      } else if (mantissa === 5n) {
        decimalQuantityRoundToMultiple(value, 5, magnitude, roundingImpl.mode);
      } else {
        decimalQuantityRoundToIncrement(value, mantissa, magnitude, roundingImpl.mode);
      }
      displayMagnitude = 0 - minFraction;
      break;
    }
    case RoundingKind.OutOfBounds: {
      throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    }
  }
  if (!roundingImpl.hideZerosIfWhole || decimalQuantityGetPluralOperand(value, PluralOperand.T) !== 0)
    value.rReqPos = (0 - Math.max((0 - displayMagnitude) | 0, 0)) | 0;
}

// Made by tools/from-rust/bun.sh.
import { boxed } from "../rust/pointers.ts";
import { remEuclidI32 } from "../rust/rare.ts";
import { INFINITY_FLAG } from "./constants.ts";
import { NAN_FLAG } from "./constants-2.ts";
import { UFIELD_CATEGORY_NUMBER, UNUM_EXPONENT_FIELD, UNUM_EXPONENT_SIGN_FIELD, UNUM_EXPONENT_SYMBOL_FIELD } from "./constants-3.ts";
import { DcfmtsymSymbol } from "./records-2.ts";
import { DecimalFormatSymbols, DecimalQuantity } from "./records-3.ts";
import { FormattedStringBuilder } from "./records-4.ts";
import { RoundingImpl, RoundingKind, ScientificHandler, ScientificModifier } from "./records-9.ts";
import type { Rounding } from "./records-9.ts";
import { ScientificHandlerAsMultiplierProducer } from "./behind.ts";
import { roundingImplApply, roundingImplChooseMultiplierAndApply } from "./icu-i18n-number-rounding.ts";
import { formattedStringBuilderInsert, formattedStringBuilderInsertCodePoint } from "./icu-i18n-formatted-string-builder.ts";
import { smallUStringDeref } from "./icu-common-unistr.ts";

export function scientificModifierInsert(
  scientificModifier: ScientificModifier,
  output: Pinned<FormattedStringBuilder>,
  end: usize,
): usize {
  "use noinline";
  const exponent = scientificModifier.exponent;
  const handler = scientificModifier.handler;
  const symbols = scientificModifier.symbols;
  const append = (symbol: DcfmtsymSymbol, field: i32): void => {
    const x3 = end;
    let x: Lasting<u16[]>;
    if (symbol < 13) {
      const value: Lasting<u16[]> = smallUStringDeref(symbols.symbols[symbol]);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    const more = formattedStringBuilderInsert(output, x3, x2, ((UFIELD_CATEGORY_NUMBER << 4) | field) & 255);
    end += more;
  };
  append(DcfmtsymSymbol.Exponential, UNUM_EXPONENT_SYMBOL_FIELD);
  if (exponent < 0) {
    append(DcfmtsymSymbol.MinusSign, UNUM_EXPONENT_SIGN_FIELD);
  } else if (handler.alwaysShowsSign) {
    append(DcfmtsymSymbol.PlusSign, UNUM_EXPONENT_SIGN_FIELD);
  }
  const rest = Math.abs(exponent);
  const start = end;
  let rest2: u32 = rest as u32;
  let count: i16 = 0 as i16;
  while (count < handler.minExponentDigits || rest2 > 0) {
    const at = rest2 % 10;
    let x: u32;
    if (at < 10) {
      const value = symbols.digits[at];
      x = value;
    } else {
      x = 0;
    }
    const x2: u32 = x;
    const more = formattedStringBuilderInsertCodePoint(output, start, x2, ((UFIELD_CATEGORY_NUMBER << 4) | UNUM_EXPONENT_FIELD) & 255);
    end += more;
    rest2 = 0 + Math.trunc(rest2 / 10);
    count = ((count + 1) << 16) >> 16;
  }
  return end;
}

export function scientificHandlerGetMultiplier(scientificHandler: ScientificHandler, magnitude: i32): i32 {
  "use inline";
  const interval = scientificHandler.engineeringInterval;
  return (
    ((scientificHandler.requireMinInt
      ? interval - 1
      : interval <= 1
        ? 0
        : interval === 3
          ? remEuclidI32(magnitude, 3)
          : remEuclidI32(magnitude, interval)) -
      magnitude) |
    0
  );
}

/** Chooses the exponent and rounds. Infinity and NaN have no exponent. */
export function scientificHandlerProcessQuantity(
  scientificHandler: ScientificHandler,
  quantity: Pinned<DecimalQuantity>,
  rounder: Pinned<RoundingImpl>,
  symbols: Pinned<DecimalFormatSymbols>,
): ScientificModifier | null {
  if ((quantity.flags & INFINITY_FLAG) !== 0 || (quantity.flags & NAN_FLAG) !== 0) return null;
  let x: i32;
  if (quantity.precision !== 0) {
    x = roundingImplChooseMultiplierAndApply(
      rounder,
      quantity,
      new ScientificHandlerAsMultiplierProducer(boxed<ScientificHandler>(scientificHandler)),
    );
  } else {
    done2: {
      if (scientificHandler.requireMinInt) {
        const x2 = rounder.rounding;
        if (x2 !== null && x2.kind === RoundingKind.Significant) {
          const digits = x2.value;
          quantity.rReqPos = (0 - (digits.min - scientificHandler.engineeringInterval)) | 0;
          x = 0;
          break done2;
        }
      }
      const x2 = roundingImplApply(rounder, quantity);
      x = 0;
    }
  }
  const exponent = (0 - x) | 0;
  quantity.exponent = (quantity.exponent + exponent) | 0;
  rounder.rounding = null as Rounding | null;
  return new ScientificModifier(exponent, scientificHandler, symbols);
}

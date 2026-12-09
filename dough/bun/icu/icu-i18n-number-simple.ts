// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { checkedPowU32, checkedRemU32 } from "../rust/rare.ts";
import { UNDEFINED_FIELD } from "./constants-3.ts";
import { CodePoints, ConstantMultiFieldModifier } from "./records-2.ts";
import { DecimalFormatSymbols } from "./records-3.ts";
import { FormattedStringBuilder, Grouping } from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberWriter } from "./records-7.ts";
import { PatternModifier, PluralForm } from "./records-8.ts";
import { SignDisplay, Signum, SimpleNumberFormatter } from "./records-9.ts";
import { ThrownUErrorCode, UnitWidth } from "./records-11.ts";
import { BYTES_DECIMALFORMAT } from "./literals.ts";
import { GROUPER_OFF, NO_CURRENCY } from "./tables-5.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { formattedStringBuilderChars } from "./icu-i18n-formatted-string-builder.ts";
import { grouperResolve } from "./icu-i18n-number-grouping.ts";
import { constantMultiFieldModifierApply, newAdoptingSignumModifierStore_Fn } from "./icu-i18n-number-modifiers.ts";
import { decimalQuantityFromInteger } from "./icu-i18n-number-decimalquantity.ts";
import { parsedPatternInfoLoad } from "./icu-i18n-number-patternstring.ts";
import { patternModifierRender } from "./icu-i18n-number-patternmodifier.ts";
import { numberWriterWrite } from "./icu-i18n-number-formatimpl.ts";

export function newSimpleNumberFormatter(locale: LocidStorage, symbols: Pinned<DecimalFormatSymbols>): SimpleNumberFormatter {
  const nsName = pinned(symbols.numberingSystem.copy());
  let x: Bytes;
  if (nsName.length <= 9) {
    const value: Bytes = cut(nsName.units, 0, nsName.length);
    x = value;
  } else {
    x = NOTHING;
  }
  const pattern = pinned(parsedPatternInfoLoad(locale, x, BYTES_DECIMALFORMAT));
  const grouping: Grouping | null = grouperResolve(GROUPER_OFF, pattern.groupings, locale);
  const modifier = pinned(new PatternModifier(SignDisplay.ExceptZero, false, false, symbols, NO_CURRENCY, UnitWidth.Short, null));
  const modifiers: Lasting<Pinned<ConstantMultiFieldModifier>[]> = newAdoptingSignumModifierStore_Fn(
    (modifier2: Pinned<ConstantMultiFieldModifier>, signum: Signum): void => {
      patternModifierRender(modifier, modifier2, [pattern, UNDEFINED_FIELD], signum, PluralForm.Other);
    },
  );
  const writer = new NumberWriter(grouping, false, false, null, modifier.symbols);
  return new SimpleNumberFormatter(writer, modifiers);
}

/** Returns whether a number that is not negative consists of its digits alone. */
export function simpleNumberFormatterHasBareDigits(simpleNumberFormatter: Pinned<SimpleNumberFormatter>): boolean {
  const posZero = simpleNumberFormatter.modifiers[2];
  let iterator: CodePoints = new CodePoints(formattedStringBuilderChars(posZero.prefix));
  let count = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    count++;
  }
  let iterator2: CodePoints = new CodePoints(formattedStringBuilderChars(posZero.suffix));
  let count2 = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator2);
    const result = codePointsNext(lent);
    iterator2 = lent.value;
    if (result === null) break;
    count2++;
  }
  return count + count2 === 0 && !posZero.overwrite;
}

/** Writes the last `max_digits` digits of `value`, padded to `min_digits`, to `string`, which must be empty. */
export function simpleNumberFormatterWrite(
  simpleNumberFormatter: Pinned<SimpleNumberFormatter>,
  value: i32,
  minDigits: i32,
  maxDigits: i32,
  string_: Pinned<FormattedStringBuilder>,
): void {
  const digits = Math.abs(value);
  const limit: u32 | null = checkedPowU32(10, maxDigits >>> 0);
  const kept2: u32 | null = limit !== null ? checkedRemU32(digits, limit) : null;
  const quantity = pinned(decimalQuantityFromInteger(u64(kept2 ?? digits)));
  quantity.lReqPos = Math.max(quantity.lReqPos, Math.min(minDigits, maxDigits));
  const length = numberWriterWrite(simpleNumberFormatter.writer, quantity, string_, 0);
  const signum = value < 0 ? Signum.Neg : Signum.PosZero;
  const pos = simpleNumberFormatter.modifiers[0];
  const negZero = simpleNumberFormatter.modifiers[1];
  const posZero = simpleNumberFormatter.modifiers[2];
  const neg = simpleNumberFormatter.modifiers[3];
  const x2 = signum as Signum;
  let x: Pinned<ConstantMultiFieldModifier>;
  switch (x2) {
    case Signum.Pos: {
      x = pos;
      break;
    }
    case Signum.NegZero: {
      x = negZero;
      break;
    }
    case Signum.PosZero: {
      x = posZero;
      break;
    }
    default: {
      x = neg;
      break;
    }
  }
  constantMultiFieldModifierApply(x, string_, 0, length);
  const result = string_.outcome;
  if (result instanceof ThrownUErrorCode) throw result;
}

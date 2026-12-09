// Made by tools/from-rust/bun.sh.
import { i64, int, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { Vec, filled, pinned } from "../rust/vec.ts";
import { i32OfFloat, unsignedAbsI64 } from "../rust/integers.ts";
import { numberAbs, numberIsSignNegative } from "../rust/formatting.ts";
import { MAX_FAST_DIGITS } from "./constants.ts";
import { UNDEFINED_FIELD, U_INTERNAL_PROGRAM_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynTextBuf } from "./abstract.ts";
import { ArrayVecFormattedvalImplSpan2 } from "./records.ts";
import { DcfmtsymSymbol } from "./records-2.ts";
import { DecimalFormat, DecimalFormatProperties, DecimalFormatSymbols, FastFormat } from "./records-3.ts";
import { FormattedValueStringBuilderImpl } from "./records-4.ts";
import { LocalizedNumberFormatter, MacroProps } from "./records-5.ts";
import { NumberFormatterImpl } from "./records-7.ts";
import { ParsedPatternInfo, PatternProps } from "./records-8.ts";
import { RoundingKind } from "./records-9.ts";
import { UFormattedNumberData } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { formattedvalImplSpanDefault } from "./icu-i18n-formattedval-impl.ts";
import { oldToNew } from "./icu-i18n-number-mapper.ts";
import {
  formattedStringBuilderChars,
  formattedStringBuilderWriteTerminator,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { decimalFormatPropertiesEqualsDefaultExceptFastFormat } from "./icu-i18n-number-decimfmtprops.ts";
import { smallUStringDeref } from "./icu-common-unistr.ts";
import { decimalQuantityDefault, decimalQuantityFromLong, decimalQuantitySetToDouble } from "./icu-i18n-number-decimalquantity.ts";
import { parsedPatternInfoParseToProperties, parsedPatternInfoTryClone } from "./icu-i18n-number-patternstring.ts";
import { parsedPatternInfoHasTrivialAffixes } from "./icu-i18n-number-patternstring-2.ts";
import { numberFormatterImplFormatTo } from "./icu-i18n-number-formatimpl.ts";
import {
  localizedNumberFormatterAffixes,
  localizedNumberFormatterComputeCompiled,
  localizedNumberFormatterFormatStatic,
} from "./icu-i18n-number-fluent.ts";

export function newFastFormat(properties: Pinned<DecimalFormatProperties>, macros: Pinned<MacroProps>): FastFormat | null {
  const x: Pinned<DecimalFormatSymbols> | null = macros.symbols;
  if (x === null) return null;
  const x2: Gc<Ref<PatternProps>> | null = macros.fromPattern;
  if (x2 === null) return null;
  let holds: boolean =
    !decimalFormatPropertiesEqualsDefaultExceptFastFormat(properties) ||
    !parsedPatternInfoHasTrivialAffixes(x2.value.affixes) ||
    x2.value.affixes.currencyAsDecimal ||
    macros.minIntegerDigits > MAX_FAST_DIGITS;
  if (!holds) {
    const x4 = macros.rounder.rounding;
    let x3: boolean;
    done2: {
      if (x4 !== null && x4.kind === RoundingKind.Fraction) {
        const digits = x4.value;
        if (digits.min <= 0) {
          x3 = true;
          break done2;
        }
      }
      x3 = false;
    }
    holds = !x3;
  }
  if (holds) return null;
  let x3: Lasting<u16[]>;
  if (DcfmtsymSymbol.GroupingSeparator < 13) {
    const value: Lasting<u16[]> = smallUStringDeref(x.symbols[DcfmtsymSymbol.GroupingSeparator]);
    x3 = value;
  } else {
    x3 = [];
  }
  const separator: Lasting<u16[]> = x3;
  const grouping = properties.groupingUsed;
  const grouping2 = properties.groupingSize;
  let groupingSeparator: u16;
  if (grouping && grouping2 === 3 && separator.length === 1) {
    const separator2 = separator[0];
    groupingSeparator = separator2;
  } else if (!grouping || (grouping && grouping2 <= 0 && separator.length === 1)) {
    groupingSeparator = 0;
  } else {
    return null;
  }
  let x4: Lasting<u16[]>;
  if (DcfmtsymSymbol.MinusSign < 13) {
    const value: Lasting<u16[]> = smallUStringDeref(x.symbols[DcfmtsymSymbol.MinusSign]);
    x4 = value;
  } else {
    x4 = [];
  }
  if (!(x4.length === 1)) return null;
  const minusSign = x4[0];
  const zero = x.digits[0];
  const zeroUnit: u16 | null = zero <= 0xffff ? zero : null;
  let x5: u16 | null;
  if (zeroUnit !== null) {
    const end = (zero + 10) >>> 0;
    x5 = 10 === Math.max(end - zero, 0) && allFrom(0, 10, i => x.digits[i] === zero + i) ? zeroUnit : null;
  } else {
    x5 = null;
  }
  if (x5 === null) return null;
  const x7 = Math.max(macros.minIntegerDigits, 1) & 255;
  let x6: i32;
  switch (x2.value.layout.maxIntegerDigits as i32) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9: {
      const max = x2.value.layout.maxIntegerDigits as i32;
      x6 = max;
      break;
    }
    default: {
      x6 = MAX_FAST_DIGITS;
    }
  }
  return new FastFormat(x5, groupingSeparator, minusSign, x7, x6 & 255);
}

export function fastFormatFormat(fastFormat: FastFormat, isNegative: boolean, number: u32, output: DynTextBuf): void {
  if (isNegative) output.add(fastFormat.minusSign);
  const buffer: Lasting<u16[]> = filled<u16>(13, 0);
  let start: usize = 13 as usize;
  const end = fastFormat.maxInt;
  for (let count = 0; count < end; count++) {
    if (number === 0 && count >= fastFormat.minInt) break;
    if (fastFormat.groupingSeparator !== 0 && (count === 3 || count === 6 || count === 9)) {
      start--;
      const value = fastFormat.groupingSeparator;
      const at = start;
      if (at < 13) buffer[at] = value as u16;
    }
    start--;
    const value = (fastFormat.zero + (number % 10)) & 0xffff;
    const at = start;
    if (at < 13) buffer[at] = value as u16;
    number = 0 + Math.trunc(number / 10);
  }
  let x: Lasting<u16[]>;
  if (start <= 13) {
    const value: Lasting<u16[]> = subarray(buffer, start, 13);
    x = value;
  } else {
    x = [];
  }
  output.addAll(x);
}

export function decimalFormatWithPattern(pattern: Pinned<Vec<u16>>, symbols: Pinned<DecimalFormatSymbols>): DecimalFormat {
  const x: [Pinned<ParsedPatternInfo>, Pinned<DecimalFormatProperties>] = parsedPatternInfoParseToProperties(pattern);
  const affixes = x[0];
  const properties = pinned(x[1].copy());
  const x2: [Pinned<DecimalFormat>, true | ThrownUErrorCode] = newDecimalFormat(affixes, properties, symbols);
  const format = x2[0];
  const currencyStatus: true | ThrownUErrorCode = x2[1];
  if (currencyStatus instanceof ThrownUErrorCode) throw currencyStatus;
  return format.moved();
}

/** The format is usable even if the lookups for its currency have failed. */
export function newDecimalFormat(
  affixes: Pinned<ParsedPatternInfo>,
  properties: Pinned<DecimalFormatProperties>,
  symbols: Pinned<DecimalFormatSymbols>,
): [Pinned<DecimalFormat>, true | ThrownUErrorCode] {
  const x: [Pinned<MacroProps>, true | ThrownUErrorCode] = oldToNew(affixes, properties, symbols);
  const macros = x[0];
  const currencyStatus: true | ThrownUErrorCode = x[1];
  const format = pinned(
    new DecimalFormat(
      symbols,
      properties.copy(),
      new LocalizedNumberFormatter(macros.moved(), undefined, 0),
      newFastFormat(properties, macros),
    ),
  );
  return [format, currencyStatus];
}

/** Fails for a format from `for_linked_locale`. The result counts its own calls. */
export function decimalFormatChanged(
  decimalFormat: Pinned<DecimalFormat>,
  change: (a: Pinned<DecimalFormatProperties>) => void,
): DecimalFormat {
  "use cold";
  const x: Pinned<ParsedPatternInfo> | null = localizedNumberFormatterAffixes(decimalFormat.formatter);
  if (x === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const properties = pinned(decimalFormat.properties.copy());
  change(properties);
  return newDecimalFormat(pinned(parsedPatternInfoTryClone(x)), properties, decimalFormat.symbols)[0].moved();
}

export function decimalFormatFormatDouble(decimalFormat: Pinned<DecimalFormat>, number: number, appendTo: DynTextBuf): void {
  const integer = i32OfFloat(numberAbs(+number));
  const fastFormat = decimalFormat.fastFormat;
  if (fastFormat !== null && (integer as number) === numberAbs(+number)) {
    fastFormatFormat(fastFormat, numberIsSignNegative(+number), Math.abs(integer), appendTo);
    return;
  }
  const x = formattedvalImplSpanDefault();
  const output = pinned(
    new UFormattedNumberData(
      new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), UNDEFINED_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
      decimalQuantityDefault(),
    ),
  );
  decimalQuantitySetToDouble(output.quantity, number);
  let result: true | ThrownUErrorCode;
  try {
    let result2: true | ThrownUErrorCode;
    try {
      const x2: Pinned<NumberFormatterImpl> | null | undefined = localizedNumberFormatterComputeCompiled(decimalFormat.formatter);
      if (x2 !== undefined && x2 !== null) {
        numberFormatterImplFormatTo(x2, output.quantity, output.base.string_);
      } else {
        if (x2 !== undefined && x2 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
        localizedNumberFormatterFormatStatic(decimalFormat.formatter, output);
      }
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    formattedStringBuilderWriteTerminator(output.base.string_);
    if (result2 instanceof ThrownUErrorCode) throw result2;
    const result3 = output.base.string_.outcome;
    if (result3 instanceof ThrownUErrorCode) throw result3;
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  appendTo.addAll(formattedStringBuilderChars(output.base.string_));
  if (result instanceof ThrownUErrorCode) throw result;
}

export function decimalFormatFormatInt64(decimalFormat: Pinned<DecimalFormat>, number: i64, appendTo: DynTextBuf): void {
  const fastFormat = decimalFormat.fastFormat;
  if (fastFormat !== null) {
    const x = unsignedAbsI64(number);
    if (x <= 0x7fffffffn) {
      const integer = int(x);
      fastFormatFormat(fastFormat, number < 0n, Math.abs(integer), appendTo);
      return;
    }
  }
  const x = formattedvalImplSpanDefault();
  const output = pinned(
    new UFormattedNumberData(
      new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), UNDEFINED_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
      decimalQuantityDefault(),
    ),
  );
  output.quantity.become(decimalQuantityFromLong(number));
  let result: true | ThrownUErrorCode;
  try {
    let result2: true | ThrownUErrorCode;
    try {
      const x2: Pinned<NumberFormatterImpl> | null | undefined = localizedNumberFormatterComputeCompiled(decimalFormat.formatter);
      if (x2 !== undefined && x2 !== null) {
        numberFormatterImplFormatTo(x2, output.quantity, output.base.string_);
      } else {
        if (x2 !== undefined && x2 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
        localizedNumberFormatterFormatStatic(decimalFormat.formatter, output);
      }
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    formattedStringBuilderWriteTerminator(output.base.string_);
    if (result2 instanceof ThrownUErrorCode) throw result2;
    const result3 = output.base.string_.outcome;
    if (result3 instanceof ThrownUErrorCode) throw result3;
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  appendTo.addAll(formattedStringBuilderChars(output.base.string_));
  if (result instanceof ThrownUErrorCode) throw result;
}

// Made by tools/from-rust/bun.sh.
import { i64, int } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, pinned, vecCopied } from "../rust/vec.ts";
import { INFINITY_FLAG, MAX_FORMATTED_DIGITS } from "./constants.ts";
import { NAN_FLAG } from "./constants-2.ts";
import {
  UFIELD_CATEGORY_NUMBER,
  UNDEFINED_FIELD,
  UNUM_CURRENCY_FIELD,
  UNUM_DECIMAL_SEPARATOR_FIELD,
  UNUM_FRACTION_FIELD,
  UNUM_GROUPING_SEPARATOR_FIELD,
  UNUM_INTEGER_FIELD,
  U_ILLEGAL_ARGUMENT_ERROR,
} from "./constants-3.ts";
import { ArrayVecU89, BuildMode } from "./records.ts";
import { CompactHandler, Complexity, ConstantMultiFieldModifier, DcfmtsymSymbol } from "./records-2.ts";
import { DecimalFormatSymbols, DecimalQuantity } from "./records-3.ts";
import { FormattedStringBuilder, Grouping, ImmutablePatternModifier } from "./records-4.ts";
import { LongNameHandler, MacroProps } from "./records-5.ts";
import {
  MeasureUnitImpl,
  MeasureUnitKind,
  MiddleModifierKind,
  MixedUnitLongNameHandler,
  MixedValue,
  Modifiers,
  NumberFluentLayout,
  NumberFluentNotationKind,
  NumberFormatterImpl,
  NumberWriter,
  OuterModifier,
} from "./records-7.ts";
import type { MeasureUnit, MiddleModifier, NumberFluentNotation } from "./records-7.ts";
import { Padder, ParsedPatternInfo, PatternModifier, PatternProps, PluralForm, RareSettings } from "./records-8.ts";
import { ScientificHandler, ScientificModifier, SimpleModifier } from "./records-9.ts";
import { ThrownUErrorCode, UnitWidth } from "./records-11.ts";
import { BYTES_ACCOUNTINGFORMAT, BYTES_CURRENCYFORMAT, BYTES_DECIMALFORMAT } from "./literals.ts";
import { BYTES_PERCENTFORMAT } from "./literals-2.ts";
import { NO_CURRENCY } from "./tables-5.ts";
import { NUMBER_FLUENT_LAYOUT_DEFAULT } from "./tables-6.ts";
import { roundingForCurrency, roundingImplApply, roundingImplGetPluralSafe } from "./icu-i18n-number-rounding.ts";
import { formattedStringBuilderInsert, formattedStringBuilderInsertCodePoint } from "./icu-i18n-formatted-string-builder.ts";
import { grouperResolve, groupingGroupAtPosition } from "./icu-i18n-number-grouping.ts";
import { compactHandlerPrecomputeAllModifiers, compactHandlerProcessQuantity, newCompactHandler } from "./icu-i18n-number-compact.ts";
import { padderPadAndApply } from "./icu-i18n-number-padding.ts";
import { scientificHandlerProcessQuantity, scientificModifierInsert } from "./icu-i18n-number-scientific.ts";
import { constantMultiFieldModifierApply, simpleModifierApply } from "./icu-i18n-number-modifiers.ts";
import { numberingSystemCreateInstanceForLocale } from "./icu-i18n-numsys.ts";
import { smallUStringDeref } from "./icu-common-unistr.ts";
import {
  decimalQuantityAdjustMagnitude,
  decimalQuantityApplyMaxInteger,
  decimalQuantityGetDigitPos,
  decimalQuantityGetUpperDisplayMagnitude,
  decimalQuantitySignum,
} from "./icu-i18n-number-decimalquantity.ts";
import {
  bodyDefault,
  parsedPatternInfoLoad,
  parsedPatternInfoParseWithBody,
  parsedPatternInfoTryClone,
} from "./icu-i18n-number-patternstring.ts";
import {
  immutablePatternModifierModifierForQuantity,
  patternModifierCreateImmutable,
  patternModifierCreateOneShot,
  patternModifierCurrencySymbol,
} from "./icu-i18n-number-patternmodifier.ts";
import { decimalFormatSymbolsNewWithCurrency } from "./icu-i18n-dcfmtsym.ts";
import { pluralRulesCardinal } from "./icu-i18n-plurrule-2.ts";
import {
  longNameHandlerModifierFor,
  mixedUnitLongNameHandlerConvert,
  mixedValueSelectNames,
  newLongNameHandler,
  newMixedUnitLongNameHandler,
} from "./icu-i18n-number-longnames-5.ts";

/** Also returns the name of the numbering system whose patterns apply. */
export function loadSymbols(macros: Pinned<MacroProps>): [Pinned<DecimalFormatSymbols>, Pinned<ArrayVecU89>] {
  const system = pinned(numberingSystemCreateInstanceForLocale(macros.locale));
  const symbols2 = macros.symbols;
  let symbols: Pinned<DecimalFormatSymbols>;
  if (symbols2 !== null) {
    symbols = symbols2;
  } else {
    const x2 = macros.unit;
    let x: [u16, u16, u16] | null;
    if (x2.kind === MeasureUnitKind.Currency) {
      const currency = x2.value;
      x = currency;
    } else {
      x = null;
    }
    symbols = pinned(decimalFormatSymbolsNewWithCurrency(macros.locale, system, x));
  }
  return [symbols, pinned(system.name.copy())];
}

export function newRareSettings(macros: Pinned<MacroProps>, layout: NumberFluentLayout): Pinned<RareSettings> {
  "use cold";
  const load = (unit: Pinned<MeasureUnitImpl>): MixedUnitLongNameHandler =>
    newMixedUnitLongNameHandler(macros.locale, unit, macros.unitWidth);
  const x3 = layout.maxIntegerDigits;
  const x4: Padder | null = layout.padder;
  const x2 = macros.unit;
  let x: Pinned<MeasureUnitImpl> | null;
  done: {
    if (x2.kind === MeasureUnitKind.Parsed) {
      const parsed = x2.value;
      if (parsed.complexity === Complexity.Mixed) {
        x = parsed;
        break done;
      }
    }
    x = null;
  }
  return pinned(new RareSettings(x3, x4, x !== null ? load(x) : null));
}

export function newNumberFormatterImpl(macros: Pinned<MacroProps>, mode: BuildMode): NumberFormatterImpl {
  const locale = macros.locale;
  const unit = macros.unit;
  const unitWidth = macros.unitWidth;
  const isFullName = unitWidth === UnitWidth.FullName;
  const x = macros.notation;
  const isCompact = x.kind === NumberFluentNotationKind.Compact;
  const isPermille = unit.kind === MeasureUnitKind.Named && isText(unit.value, "concentr/permille");
  let holds: boolean = isPermille;
  if (!holds) {
    const x3 = unit as MeasureUnit;
    holds = x3.kind === MeasureUnitKind.Named && isText(x3.value, "concentr/percent");
  }
  const usesPercentPattern = holds && !isFullName && !isCompact;
  const x3 = unit as MeasureUnit;
  let x2: [u16, u16, u16] | null;
  if (x3.kind === MeasureUnitKind.Currency) {
    const currency = x3.value;
    x2 = currency;
  } else {
    x2 = null;
  }
  const hasCurrencySymbol = x2 !== null && !isFullName;
  const x4: [Pinned<DecimalFormatSymbols>, Pinned<ArrayVecU89>] = loadSymbols(macros);
  const symbols = x4[0];
  const nsName = pinned(x4[1].copy());
  const patternOfLocale = (): Pinned<ParsedPatternInfo> => {
    const x6: Pinned<Vec<u16>> | null = symbols.currencyPattern;
    if (x6 !== null) {
      const pattern: Lasting<u16[]> = x6.all();
      if (hasCurrencySymbol) {
        const room = pinned(bodyDefault());
        return pinned(parsedPatternInfoParseWithBody(pinned(vecCopied<u16>(pattern)), room));
      }
    }
    const key = usesPercentPattern
      ? BYTES_PERCENTFORMAT
      : !hasCurrencySymbol
        ? BYTES_DECIMALFORMAT
        : macros.isAccounting
          ? BYTES_ACCOUNTINGFORMAT
          : BYTES_CURRENCYFORMAT;
    let x5: Bytes;
    if (nsName.length <= 9) {
      const value: Bytes = cut(nsName.units, 0, nsName.length);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    const x52: Bytes = x5;
    return pinned(parsedPatternInfoLoad(locale, x52, key));
  };
  const x6: Gc<Ref<PatternProps>> | null = macros.fromPattern;
  let x5: Pinned<ParsedPatternInfo>;
  if (x6 === null) {
    x5 = patternOfLocale();
  } else {
    const affixes = x6.value.affixes;
    const status = x6.value.status;
    if (status instanceof ThrownUErrorCode) throw status;
    x5 = pinned(parsedPatternInfoTryClone(affixes));
  }
  const x52: Pinned<ParsedPatternInfo> = x5;
  let groupings: [i16, i16, i16] = x52.groupings;
  let layout: NumberFluentLayout = NUMBER_FLUENT_LAYOUT_DEFAULT as NumberFluentLayout;
  const fromPattern = macros.fromPattern;
  if (fromPattern !== null) {
    layout = fromPattern.value.layout;
    groupings = patternOfLocale().groupings;
  }
  const rounder = pinned(macros.rounder.copy());
  const x7 = rounder.rounding;
  if (x7 === null && x2 !== null) {
    const currency = x2 as [u16, u16, u16];
    rounder.rounding = roundingForCurrency(currency);
  }
  const grouping: Grouping | null = grouperResolve(macros.grouper, groupings, locale);
  const patternModifier = pinned(
    new PatternModifier(
      macros.sign,
      mode === BuildMode.ReusableApproximately,
      isPermille,
      symbols,
      x2 !== null ? x2 : NO_CURRENCY,
      unitWidth,
      null,
    ),
  );
  if (x52.needsPlurals) patternModifier.rules = pluralRulesCardinal(locale);
  let immutable: ImmutablePatternModifier | null = null as ImmutablePatternModifier | null;
  if (!((mode as BuildMode) === BuildMode.OneShot)) immutable = patternModifierCreateImmutable(patternModifier, [x52, UNDEFINED_FIELD]);
  let currencyAsDecimal: Pinned<Vec<u16>> | null = null as Pinned<Vec<u16>> | null;
  if (x52.currencyAsDecimal) currencyAsDecimal = pinned(patternModifierCurrencySymbol(patternModifier));
  let longNames: Pinned<LongNameHandler> | null = null as Pinned<LongNameHandler> | null;
  let rare: Pinned<RareSettings> | null = null as Pinned<RareSettings> | null;
  const x9 = unit as MeasureUnit;
  let x8: Pinned<MeasureUnitImpl> | null;
  done: {
    if (x9.kind === MeasureUnitKind.Parsed) {
      const parsed = x9.value;
      if (parsed.complexity === Complexity.Mixed) {
        x8 = parsed;
        break done;
      }
    }
    x8 = null;
  }
  if (x8 !== null || layout.maxIntegerDigits !== -1 || layout.padder !== null) rare = newRareSettings(macros, layout);
  let holds2: boolean = x8 === null;
  if (holds2) {
    const x11 = unit as MeasureUnit;
    holds2 = x11.kind !== MeasureUnitKind.None;
  }
  if (holds2 && !hasCurrencySymbol && !usesPercentPattern) {
    let result: Pinned<LongNameHandler> | ThrownUErrorCode;
    try {
      result = pinned(newLongNameHandler(locale, unit, unitWidth));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let handler: Pinned<LongNameHandler> | ThrownUErrorCode = result;
    const value = handler;
    let x10: Pinned<LongNameHandler>;
    if (!(value instanceof ThrownUErrorCode)) {
      x10 = value;
    } else {
      const code = value.error;
      throw new ThrownUErrorCode(code);
    }
    longNames = x10;
  }
  let scientific: ScientificHandler | null = null as ScientificHandler | null;
  let compact: Pinned<CompactHandler> | null = null as Pinned<CompactHandler> | null;
  const x10 = macros.notation as NumberFluentNotation;
  switch (x10.kind) {
    case NumberFluentNotationKind.Simple: {
      break;
    }
    case NumberFluentNotationKind.Scientific: {
      const handler = x10.value;
      scientific = handler as ScientificHandler | null;
      break;
    }
    case NumberFluentNotationKind.Compact: {
      const isLong = x10.isLong;
      const rules = pluralRulesCardinal(locale);
      let result: Pinned<CompactHandler> | ThrownUErrorCode;
      try {
        let x11: Bytes;
        if (nsName.length <= 9) {
          const value: Bytes = cut(nsName.units, 0, nsName.length);
          x11 = value;
        } else {
          x11 = NOTHING;
        }
        result = pinned(newCompactHandler(locale, x11, isLong, hasCurrencySymbol, rules));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      let handler: Pinned<CompactHandler> | ThrownUErrorCode = result;
      const value = handler;
      let x11: Pinned<CompactHandler>;
      if (!(value instanceof ThrownUErrorCode)) {
        x11 = value;
      } else {
        const code = value.error;
        throw new ThrownUErrorCode(code);
      }
      if (!((mode as BuildMode) === BuildMode.OneShot)) compactHandlerPrecomputeAllModifiers(x11, patternModifier);
      compact = x11 as Pinned<CompactHandler> | null;
      break;
    }
  }
  return new NumberFormatterImpl(
    new NumberWriter(grouping, x2 !== null, layout.alwaysShowsDecimal, currencyAsDecimal, symbols),
    nsName.copy(),
    macros.scale,
    rounder.copy(),
    macros.minIntegerDigits,
    scientific,
    longNames,
    compact,
    x52.moved(),
    patternModifier.moved(),
    immutable,
    rare,
  );
}

export function numberFormatterImplFormatTo(
  numberFormatterImpl: Pinned<NumberFormatterImpl>,
  quantity: Pinned<DecimalQuantity>,
  string_: Pinned<FormattedStringBuilder>,
): void {
  const rare = numberFormatterImpl.rare;
  if (rare !== null) {
    numberFormatterImplFormatRare(numberFormatterImpl, rare, quantity, string_);
    return;
  }
  const modifiers = pinned(numberFormatterImplPreProcess(numberFormatterImpl, quantity, null));
  const end = numberWriterWrite(numberFormatterImpl.writer, quantity, string_, 0);
  const x: ScientificModifier | null = modifiers.inner;
  const end2 = x !== null ? scientificModifierInsert(x, string_, end) : end;
  const x3 = modifiers.middle;
  let x2: Pinned<ConstantMultiFieldModifier>;
  if (x3.kind === MiddleModifierKind.Borrowed) {
    const modifier = x3.value;
    x2 = modifier;
  } else {
    const modifier = x3.value;
    x2 = modifier;
  }
  const end3 = constantMultiFieldModifierApply(x2, string_, 0, end2);
  const x4: OuterModifier | null = modifiers.outer;
  let x5: SimpleModifier | null;
  if (x4 !== null) {
    const of = (form: PluralForm): SimpleModifier | null => {
      if (!(form < 8)) return null;
      return x4.byPlural[form];
    };
    const x6: SimpleModifier | null = of(x4.plural);
    x5 = x6 !== null ? x6 : of(PluralForm.Other);
  } else {
    x5 = null;
  }
  let x6: usize;
  if (x5 !== null) {
    const modifier = x5;
    x6 = simpleModifierApply(modifier, string_, 0, end3);
  } else {
    x6 = end3;
  }
}

export function numberFormatterImplFormatRare(
  numberFormatterImpl: Pinned<NumberFormatterImpl>,
  rare: Pinned<RareSettings>,
  quantity: Pinned<DecimalQuantity>,
  string_: Pinned<FormattedStringBuilder>,
): void {
  "use cold";
  const x: MixedUnitLongNameHandler | null = rare.mixedNames;
  let x2: Pinned<MixedValue> | ThrownUErrorCode | null;
  if (x !== null) {
    let result: Pinned<MixedValue> | ThrownUErrorCode;
    try {
      result = pinned(mixedUnitLongNameHandlerConvert(x, quantity, numberFormatterImpl.rounder));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    x2 = result;
  } else {
    x2 = null;
  }
  let x3: Pinned<MixedValue> | null;
  if (x2 !== null) {
    if (x2 instanceof ThrownUErrorCode) throw x2;
    x3 = x2;
  } else {
    x3 = null;
  }
  let mixed: Pinned<MixedValue> | null = x3;
  const modifiers = pinned(numberFormatterImplPreProcess(numberFormatterImpl, quantity, mixed));
  if (rare.maxIntegerDigits !== -1) decimalQuantityApplyMaxInteger(quantity, rare.maxIntegerDigits);
  const end = numberWriterWrite(numberFormatterImpl.writer, quantity, string_, 0);
  const x4: ScientificModifier | null = modifiers.inner;
  const end2 = x4 !== null ? scientificModifierInsert(x4, string_, end) : end;
  const padder = rare.padder;
  if (padder !== null) {
    const x6 = modifiers.middle;
    let x5: Pinned<ConstantMultiFieldModifier>;
    if (x6.kind === MiddleModifierKind.Borrowed) {
      const modifier = x6.value;
      x5 = modifier;
    } else {
      const modifier = x6.value;
      x5 = modifier;
    }
    padderPadAndApply(padder, x5, string_, end2);
    return;
  }
  const x6 = modifiers.middle as MiddleModifier;
  let x5: Pinned<ConstantMultiFieldModifier>;
  if (x6.kind === MiddleModifierKind.Borrowed) {
    const modifier = x6.value;
    x5 = modifier;
  } else {
    const modifier = x6.value;
    x5 = modifier;
  }
  const end3 = constantMultiFieldModifierApply(x5, string_, 0, end2);
  const x7: Pinned<MixedValue> | null = mixed;
  const outer: SimpleModifier | null = x7 !== null ? x7.modifier : null;
  if (outer !== null) simpleModifierApply(outer, string_, 0, end3);
}

/** Scales and rounds `quantity`, and selects its modifiers. */
export function numberFormatterImplPreProcess(
  numberFormatterImpl: Pinned<NumberFormatterImpl>,
  quantity: Pinned<DecimalQuantity>,
  mixed: Pinned<MixedValue> | null,
): Modifiers {
  const rounder = pinned(numberFormatterImpl.rounder.copy());
  let inner: ScientificModifier | null = null as ScientificModifier | null;
  let middle: MiddleModifier | null = null as MiddleModifier | null;
  let outer: OuterModifier | null = null as OuterModifier | null;
  decimalQuantityAdjustMagnitude(quantity, numberFormatterImpl.scale);
  const scientific = numberFormatterImpl.scientific;
  if (scientific !== null) inner = scientificHandlerProcessQuantity(scientific, quantity, rounder, numberFormatterImpl.writer.symbols);
  const longNames = numberFormatterImpl.longNames;
  if (longNames !== null) {
    outer = longNameHandlerModifierFor(longNames, quantity, rounder);
  } else if (mixed !== null) {
    mixedValueSelectNames(mixed, quantity, rounder);
  }
  const compact = numberFormatterImpl.compact;
  if (compact !== null) middle = compactHandlerProcessQuantity(compact, quantity, rounder, numberFormatterImpl.patternModifier);
  roundingImplApply(rounder, quantity);
  const middle3: MiddleModifier | null = middle;
  const immutable = numberFormatterImpl.immutable;
  let middle2: MiddleModifier;
  if (middle3 !== null) {
    middle2 = middle3;
  } else if (middle3 === null && immutable !== null) {
    middle2 = immutablePatternModifierModifierForQuantity(immutable, numberFormatterImpl.patternModifier, rounder, quantity);
  } else {
    const rules = numberFormatterImpl.patternModifier.rules;
    middle2 = patternModifierCreateOneShot(
      numberFormatterImpl.patternModifier,
      [numberFormatterImpl.pattern, UNDEFINED_FIELD],
      decimalQuantitySignum(quantity),
      rules !== null ? roundingImplGetPluralSafe(rounder, rules, quantity) : PluralForm.Other,
    );
  }
  quantity.lReqPos = Math.max(quantity.lReqPos, numberFormatterImpl.minIntegerDigits);
  return new Modifiers(inner, middle2, outer);
}

/** Inserts the number without affixes at `index` of `string`. Returns the number of code units added. */
export function numberWriterWrite(
  numberWriter: NumberWriter,
  quantity: Pinned<DecimalQuantity>,
  string_: Pinned<FormattedStringBuilder>,
  index: usize,
): usize {
  const symbols = numberWriter.symbols;
  if ((quantity.flags & INFINITY_FLAG) !== 0 || (quantity.flags & NAN_FLAG) !== 0) {
    const symbol = (quantity.flags & INFINITY_FLAG) !== 0 ? DcfmtsymSymbol.Infinity : DcfmtsymSymbol.NaN;
    let x: Lasting<u16[]>;
    if (symbol < 13) {
      const value: Lasting<u16[]> = smallUStringDeref(symbols.symbols[symbol]);
      x = value;
    } else {
      x = [];
    }
    return formattedStringBuilderInsert(string_, index, x, ((UFIELD_CATEGORY_NUMBER << 4) | UNUM_INTEGER_FIELD) & 255);
  }
  const x = i64(decimalQuantityGetUpperDisplayMagnitude(quantity)) + 1n;
  let x2: i32 | null;
  if (x >= -0x80000000n && x <= 0x7fffffffn) {
    const count = int(x);
    x2 = count <= MAX_FORMATTED_DIGITS ? int(x) : null;
  } else {
    x2 = null;
  }
  if (x2 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const integerCount = x2;
  const x3 = -i64(Math.min(quantity.rReqPos, quantity.scale));
  let x4: i32 | null;
  if (x3 >= -0x80000000n && x3 <= 0x7fffffffn) {
    const count = int(x3);
    x4 = count <= MAX_FORMATTED_DIGITS ? int(x3) : null;
  } else {
    x4 = null;
  }
  if (x4 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const fractionCount = x4;
  let end: usize = index + numberWriterWriteIntegerDigits(numberWriter, quantity, integerCount, string_, index);
  if (fractionCount > 0 || numberWriter.alwaysShowsDecimal) {
    const symbol = numberWriter.isCurrency ? DcfmtsymSymbol.MonetarySeparator : DcfmtsymSymbol.DecimalSeparator;
    let separator: Lasting<u16[]>;
    let field: i32;
    const currency = numberWriter.currencyAsDecimal;
    if (currency !== null) {
      separator = currency.all();
      field = UNUM_CURRENCY_FIELD;
    } else {
      let x5: Lasting<u16[]>;
      if (symbol < 13) {
        const value: Lasting<u16[]> = smallUStringDeref(symbols.symbols[symbol]);
        x5 = value;
      } else {
        x5 = [];
      }
      separator = x5;
      field = UNUM_DECIMAL_SEPARATOR_FIELD;
    }
    const more = formattedStringBuilderInsert(string_, end, separator, ((UFIELD_CATEGORY_NUMBER << 4) | field) & 255);
    end += more;
  }
  const from = 0 - fractionCount;
  for (let magnitude = 0 - 1; magnitude >= from; magnitude--) {
    const at = decimalQuantityGetDigitPos(quantity, (magnitude - quantity.scale) | 0);
    let x5: u32;
    if (at < 10) {
      const value = symbols.digits[at];
      x5 = value;
    } else {
      x5 = 0;
    }
    const more = formattedStringBuilderInsertCodePoint(string_, end, x5, ((UFIELD_CATEGORY_NUMBER << 4) | UNUM_FRACTION_FIELD) & 255);
    end += more;
  }
  if (end === index) {
    const field = ((UFIELD_CATEGORY_NUMBER << 4) | UNUM_INTEGER_FIELD) & 255;
    let x5: u32;
    if (0 < 10) {
      const value = symbols.digits[0];
      x5 = value;
    } else {
      x5 = 0;
    }
    const more = formattedStringBuilderInsertCodePoint(string_, index, x5, field);
    end += more;
  }
  return end - index;
}

/** Inserts the digits at `index`, least significant first. Returns the number of code units added. */
export function numberWriterWriteIntegerDigits(
  numberWriter: NumberWriter,
  quantity: Pinned<DecimalQuantity>,
  count: i32,
  string_: Pinned<FormattedStringBuilder>,
  index: usize,
): usize {
  const at = numberWriter.isCurrency ? DcfmtsymSymbol.MonetaryGroupingSeparator : DcfmtsymSymbol.GroupingSeparator;
  let x: Lasting<u16[]>;
  if (at < 13) {
    const value: Lasting<u16[]> = smallUStringDeref(numberWriter.symbols.symbols[at]);
    x = value;
  } else {
    x = [];
  }
  const separator: Lasting<u16[]> = x as Lasting<u16[]>;
  let length: usize = 0;
  for (let magnitude = 0; magnitude < count; magnitude++) {
    const grouping = numberWriter.grouping;
    if (grouping !== null && groupingGroupAtPosition(grouping, magnitude, count)) {
      const field = ((UFIELD_CATEGORY_NUMBER << 4) | UNUM_GROUPING_SEPARATOR_FIELD) & 255;
      const more = formattedStringBuilderInsert(string_, index, separator, field);
      length += more;
    }
    const at6 = decimalQuantityGetDigitPos(quantity, (magnitude - quantity.scale) | 0);
    let x2: u32;
    if (at6 < 10) {
      const value = numberWriter.symbols.digits[at6];
      x2 = value;
    } else {
      x2 = 0;
    }
    const more = formattedStringBuilderInsertCodePoint(string_, index, x2, ((UFIELD_CATEGORY_NUMBER << 4) | UNUM_INTEGER_FIELD) & 255);
    length += more;
  }
  return length;
}

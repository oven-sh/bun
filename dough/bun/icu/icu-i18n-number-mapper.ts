// Made by tools/from-rust/bun.sh.
import { Ref, unreachable } from "../rust/core.ts";
import { upper } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { ToRef, aim, aimed, boxed } from "../rust/pointers.ts";
import type { Aim } from "../rust/pointers.ts";
import { MAX_INT_FRAC_SIG } from "./constants.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { DecimalFormatProperties, DecimalFormatSymbols } from "./records-3.ts";
import { Grouper } from "./records-4.ts";
import { MacroProps } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { MeasureUnitKind, NumberFluentLayout, NumberFluentNotationKind } from "./records-7.ts";
import type { MeasureUnit, NumberFluentNotation } from "./records-7.ts";
import { ParsedPatternInfo, PatternProps } from "./records-8.ts";
import { RoundingKind, ScientificHandler } from "./records-9.ts";
import type { Rounding } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { GROUPER_AUTO, GROUPER_OFF, NO_CURRENCY } from "./tables-5.ts";
import { newDigits, roundingForCurrency, roundingIncrement } from "./icu-i18n-number-rounding.ts";
import { findMetaData, ucurrForLocale } from "./icu-common-ucurr.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { newMacroProps } from "./icu-i18n-number-fluent.ts";

export function resolveCurrency(locale: LocidStorage): [u16, u16, u16] {
  let result: [u16, u16, u16] | ThrownUErrorCode;
  try {
    result = ucurrForLocale(localeGetName(locale));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode || result[0] === 0) return NO_CURRENCY;
  if (!(result instanceof ThrownUErrorCode) && (result[1] === 0 || result[2] === 0)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  if (!(result instanceof ThrownUErrorCode)) {
    const code: [u16, u16, u16] = result as [u16, u16, u16];
    const all: Lasting<u16[]> = [code[0], code[1], code[2]];
    if (
      !all.every(x => {
        const at = x >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (x & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
  }
  if (!!(result instanceof ThrownUErrorCode)) unreachable();
  const code: [u16, u16, u16] = result as [u16, u16, u16];
  return [upper(code[0] & 255), upper(code[1] & 255), upper(code[2] & 255)];
}

export function grouperForProperties(properties: Pinned<DecimalFormatProperties>): Grouper {
  if (!properties.groupingUsed) return GROUPER_OFF;
  const grouping1 = (properties.groupingSize << 16) >> 16;
  const grouping2 = (properties.secondaryGroupingSize << 16) >> 16;
  const grouping12 = grouping1 > 0 || grouping2 <= 0 ? grouping1 : grouping2;
  if (grouping12 === -3) return GROUPER_AUTO;
  return new Grouper(grouping12, grouping2 > 0 ? grouping2 : grouping12, (properties.minimumGroupingDigits << 16) >> 16);
}

/** Returns whether a positive increment is too small to matter with `max_frac` fraction digits. */
export function ignoresRoundingIncrement(increment: number, maxFrac: i32): boolean {
  let scaled: number = increment * 2;
  let holds: boolean = maxFrac >= 0;
  if (holds) {
    const end = maxFrac + 1;
    let found: boolean = true;
    for (let item = 0; item < end; item++) {
      const isSmall = scaled <= 1;
      scaled *= 10;
      if (!isSmall) {
        found = false;
        break;
      }
    }
    holds = found;
  }
  return holds;
}

/** Uses the counts of digits as they were set, not as `old_to_new` adjusts them. */
export function scientificRounding(properties: Pinned<DecimalFormatProperties>): Rounding {
  const minInt = properties.minimumIntegerDigits;
  const minFrac = properties.minimumFractionDigits;
  const maxFrac = properties.maximumFractionDigits;
  if (minInt === 0 && maxFrac === 0) {
    return { kind: RoundingKind.Unlimited };
  }
  if (minInt === 0 && minFrac === 0) {
    return { kind: RoundingKind.Significant, value: newDigits(1, (maxFrac + 1) | 0) };
  }
  const maxSig = (minInt + maxFrac) | 0;
  const minInt2 = properties.maximumIntegerDigits > minInt ? Math.min(minInt, 1) : minInt;
  return { kind: RoundingKind.Significant, value: newDigits((minInt2 + minFrac) | 0, maxSig) };
}

/** Fills in the digits of the currency. No setter leaves a maximum without a minimum. */
export function applyCurrency(currency: [u16, u16, u16], given: [Aim<i32>, Aim<i32>]): void {
  "use cold";
  const minFrac = given[0];
  const maxFrac = given[1];
  if (aimed<i32>(maxFrac) !== -1) return;
  let result: i32 | ThrownUErrorCode;
  try {
    const x: [i32, i32] = findMetaData([currency[0], currency[1], currency[2]]);
    result = x[0];
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: i32;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = 2;
  }
  if (aimed<i32>(minFrac) === -1) aim<i32>(minFrac, result2);
  aim<i32>(maxFrac, Math.max(result2, aimed<i32>(minFrac)));
  if (result instanceof ThrownUErrorCode) throw result;
}

/** Also returns whether the lookups for the currency succeeded. The settings are usable after a failure. */
export function oldToNew(
  affixes: Pinned<ParsedPatternInfo>,
  properties: Pinned<DecimalFormatProperties>,
  symbols: Pinned<DecimalFormatSymbols>,
): [Pinned<MacroProps>, true | ThrownUErrorCode] {
  const macros = pinned(newMacroProps(symbols.locale));
  macros.symbols = symbols;
  macros.grouper = grouperForProperties(properties);
  macros.scale = properties.magnitudeMultiplier;
  let maxInt: i32 = properties.maximumIntegerDigits;
  let minInt: i32 = properties.minimumIntegerDigits;
  const maxFrac: Gc<Ref<i32>> = new Ref<i32>(properties.maximumFractionDigits);
  const minFrac: Gc<Ref<i32>> = new Ref<i32>(properties.minimumFractionDigits);
  const minSig = properties.minimumSignificantDigits;
  const maxSig = properties.maximumSignificantDigits;
  const increment = properties.roundingIncrement;
  const explicitMinMaxFrac = minFrac.value !== -1 || maxFrac.value !== -1;
  let currency: [u16, u16, u16] | null = null as [u16, u16, u16] | null;
  let currencyStatus: true | ThrownUErrorCode = true as true | ThrownUErrorCode;
  if (affixes.hasCurrencySign) {
    let result: [u16, u16, u16] | ThrownUErrorCode;
    try {
      result = resolveCurrency(symbols.locale);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let result2: [u16, u16, u16];
    try {
      if (result instanceof ThrownUErrorCode) throw result;
      result2 = result;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = NO_CURRENCY;
    }
    currency = result2;
    const code = currency!;
    let result3: true | ThrownUErrorCode;
    try {
      const x = applyCurrency(code, [new ToRef<i32>(minFrac), new ToRef<i32>(maxFrac)]);
      if (result instanceof ThrownUErrorCode) throw result;
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    currencyStatus = result3;
    macros.unit = { kind: MeasureUnitKind.Currency, value: code } as MeasureUnit;
  }
  if (minInt === 0 && (maxFrac.value as i32) !== 0) {
    if (minFrac.value < 0 || ((minFrac.value as i32) === 0 && maxInt === 0)) {
      minFrac.value = 1;
    }
  } else {
    minFrac.value = Math.max(minFrac.value, 0);
    minInt = minInt > MAX_INT_FRAC_SIG ? 1 : Math.max(minInt, 1);
  }
  maxFrac.value = maxFrac.value < 0 ? -1 : Math.max(maxFrac.value, minFrac.value);
  maxInt = maxInt >= 0 && maxInt <= MAX_INT_FRAC_SIG ? Math.max(maxInt, minInt) : -1;
  let status: true | ThrownUErrorCode = true as true | ThrownUErrorCode;
  let roundsFraction: boolean = false as boolean;
  if (increment !== 0 && !ignoresRoundingIncrement(increment, maxFrac.value)) {
    let result: Rounding | ThrownUErrorCode;
    try {
      result = roundingIncrement(increment, minFrac.value);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let result2: Rounding | null;
    try {
      const result3 = result as Rounding | ThrownUErrorCode;
      if (result3 instanceof ThrownUErrorCode) throw result3;
      result2 = result3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    let result3: true | ThrownUErrorCode;
    try {
      const result4 = result as Rounding | ThrownUErrorCode;
      if (result4 instanceof ThrownUErrorCode) throw result4;
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    macros.rounder.rounding = result2;
    status = result3;
  } else if (increment === 0 && minSig !== -1) {
    const minSig2 = Math.min(minSig, MAX_INT_FRAC_SIG);
    const digits = newDigits(minSig2, Math.min(maxSig, MAX_INT_FRAC_SIG));
    macros.rounder.rounding = { kind: RoundingKind.Significant, value: digits } as Rounding | null;
  } else if (explicitMinMaxFrac) {
    macros.rounder.rounding = { kind: RoundingKind.Fraction, value: newDigits(minFrac.value, maxFrac.value) } as Rounding | null;
    roundsFraction = true as boolean;
  } else {
    const currency2: [u16, u16, u16] | null = currency;
    if (currency2 !== null) {
      macros.rounder.rounding = null as Rounding | null;
      let result: true | ThrownUErrorCode;
      try {
        const x: Rounding = roundingForCurrency(currency2);
        const result2 = currencyStatus;
        if (result2 instanceof ThrownUErrorCode) throw result2;
        result = result2;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      currencyStatus = result as true | ThrownUErrorCode;
    }
  }
  if (properties.minimumExponentDigits !== -1) {
    if (maxInt > 8) {
      maxInt = minInt;
    } else if (maxInt > minInt && minInt > 1) {
      minInt = 1;
    }
    macros.notation = {
      kind: NumberFluentNotationKind.Scientific,
      value: new ScientificHandler(
        (maxInt << 24) >> 24,
        maxInt === minInt,
        (properties.minimumExponentDigits << 16) >> 16,
        properties.exponentSignAlwaysShown,
      ),
    } as NumberFluentNotation;
    if (roundsFraction) macros.rounder.rounding = scientificRounding(properties);
  }
  macros.minIntegerDigits = minInt;
  macros.fromPattern = boxed<PatternProps>(
    new PatternProps(affixes, new NumberFluentLayout(maxInt, properties.decimalSeparatorAlwaysShown, properties.padder), status),
  );
  return [macros, currencyStatus];
}

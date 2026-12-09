// Made by tools/from-rust/bun.sh.
import { i64 } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { wrappingAbsI64 } from "../rust/rare.ts";
import { NEGATIVE_FLAG } from "./constants-2.ts";
import { UNDEFINED_FIELD, U_INTERNAL_PROGRAM_ERROR } from "./constants-3.ts";
import { ArrayVecFormattedvalImplSpan2 } from "./records.ts";
import { DecimalQuantity } from "./records-3.ts";
import { FormattedValueStringBuilderImpl } from "./records-4.ts";
import { LocalizedNumberFormatter, LongNameHandler } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import {
  MeasureUnitImpl,
  MeasureUnitKind,
  MixedUnitLongNameHandler,
  MixedValue,
  NumberFormatterImpl,
  NumberLongnamesNamesKind,
  OuterModifier,
} from "./records-7.ts";
import type { MeasureUnit, NumberLongnamesNames } from "./records-7.ts";
import { RoundingImpl, SimpleFormatter, SimpleModifier, SingleUnitImpl } from "./records-9.ts";
import { UFormattedNumberData } from "./records-10.ts";
import { ThrownUErrorCode, UnitWidth, Units } from "./records-11.ts";
import { BYTES_2F } from "./literals.ts";
import { BYTES_UNIT, BYTES_UNIT_2D_NARROW, BYTES_UNIT_2D_SHORT } from "./literals-2.ts";
import { CREATE_INSTANCE_TABLE } from "./tables.ts";
import { BUILT_IN_KEYS } from "./tables-4.ts";
import { formattedvalImplSpanDefault } from "./icu-i18n-formattedval-impl.ts";
import { packedStrsAt_2393915 } from "./icu-common-packed-strs.ts";
import { roundingImplGetPluralSafe } from "./icu-i18n-number-rounding.ts";
import {
  formattedStringBuilderChars,
  formattedStringBuilderWriteTerminator,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { listFormatterCreateInstance, listFormatterFormat } from "./icu-i18n-listformatter.ts";
import { complexUnitsConverterConvert, newComplexUnitsConverter } from "./icu-i18n-units-complexconverter.ts";
import { newSimpleModifier } from "./icu-i18n-number-modifiers.ts";
import { decimalQuantityDefault, decimalQuantityFromLong } from "./icu-i18n-number-decimalquantity.ts";
import { hasSubtype } from "./icu-i18n-measunit.ts";
import { simpleFormatterApplyPatternMinMaxArguments, simpleFormatterFormatUnlessTooLong } from "./icu-common-simpleformatter.ts";
import { singleUnitImplAppendNeutralIdentifier } from "./icu-i18n-measunit-extra.ts";
import { pluralRulesCardinal, pluralRulesSelectRule } from "./icu-i18n-plurrule-2.ts";
import { numberFormatterImplFormatTo } from "./icu-i18n-number-formatimpl.ts";
import { localizedNumberFormatterComputeCompiled, localizedNumberFormatterFormatStatic, newMacroProps } from "./icu-i18n-number-fluent.ts";
import { newUnits, numberLongnamesNamesPattern, unitsLoad } from "./icu-i18n-number-longnames.ts";
import { currencyModifiers, unitsForArbitraryUnit, unitsForNamedUnit, unitsForNamedUnits } from "./icu-i18n-number-longnames-4.ts";
import {
  tryCollectResults_NumberLongnamesNamesMapIterSingleUnitImplFn,
  tryCollectResults_VecU16MapEnumerateZipIterI64IterNumberLongna3rmxtb,
} from "./icu-common-memory.ts";

export function newLongNameHandler(locale: LocidStorage, unit: MeasureUnit, width: UnitWidth): LongNameHandler {
  const rules = pluralRulesCardinal(locale);
  const units = (): Units => newUnits(locale, width);
  let x: Lasting<(SimpleModifier | null)[]>;
  switch (unit.kind) {
    case MeasureUnitKind.None: {
      throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    }
    case MeasureUnitKind.Currency: {
      const currency = unit.value;
      x = currencyModifiers(locale, currency, rules);
      break;
    }
    case MeasureUnitKind.Named: {
      const unit2 = unit.value;
      x = unitsForNamedUnit(units(), unit2);
      break;
    }
    case MeasureUnitKind.Per: {
      const unit2 = unit.first;
      const per = unit.second;
      x = unitsForNamedUnits(units(), unit2, per);
      break;
    }
    case MeasureUnitKind.Parsed: {
      const unit2 = unit.value;
      x = unitsForArbitraryUnit(locale, width, unit2);
      break;
    }
  }
  return new LongNameHandler(x.slice(), rules);
}

export function longNameHandlerModifierFor(
  longNameHandler: Pinned<LongNameHandler>,
  quantity: Pinned<DecimalQuantity>,
  rounder: Pinned<RoundingImpl>,
): OuterModifier {
  "use inline";
  return new OuterModifier(longNameHandler.modifiers, roundingImplGetPluralSafe(rounder, longNameHandler.rules, quantity));
}

export function newMixedUnitLongNameHandler(
  locale: LocidStorage,
  unit: Pinned<MeasureUnitImpl>,
  width: UnitWidth,
): MixedUnitLongNameHandler {
  "use cold";
  const units = newUnits(locale, width);
  const all: Lasting<SingleUnitImpl[]> = unit.singleUnits.all();
  const style = width === UnitWidth.Narrow ? BYTES_UNIT_2D_NARROW : width === UnitWidth.FullName ? BYTES_UNIT : BYTES_UNIT_2D_SHORT;
  const x = pinned(newComplexUnitsConverter(unit.singleUnits.all()));
  const x2 = pluralRulesCardinal(locale);
  const all2: Pinned<Vec<NumberLongnamesNames | ThrownUErrorCode>> = pinned(new Vec<NumberLongnamesNames | ThrownUErrorCode>());
  all2.reserve(0 + all.length);
  for (const item of all) {
    let result: NumberLongnamesNames | ThrownUErrorCode;
    try {
      const identifier = pinned(new Buf());
      singleUnitImplAppendNeutralIdentifier(item, identifier);
      let found: Bytes | null = null;
      for (let i = 0; i < 238; i++) {
        const item2: Bytes = packedStrsAt_2393915(BUILT_IN_KEYS, i);
        if (hasSubtype(item2, identifier.bytes())) {
          found = item2;
          break;
        }
      }
      const result2: Bytes | null = found;
      const key: Bytes = result2 ?? BYTES_2F;
      const x2: Lasting<(Bytes | null)[]> = unitsLoad(units, key, NOTHING);
      result = { kind: NumberLongnamesNamesKind.BuiltIn, value: x2 };
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    all2.push(result);
  }
  return new MixedUnitLongNameHandler(
    x,
    x2,
    pinned(tryCollectResults_NumberLongnamesNamesMapIterSingleUnitImplFn(all2.all())),
    pinned(new LocalizedNumberFormatter(newMacroProps(locale), undefined, 0)),
    pinned(listFormatterCreateInstance(locale, style)),
  );
}

/** Replaces `quantity` with the smallest part and returns the others. */
export function mixedUnitLongNameHandlerConvert(
  mixedUnitLongNameHandler: MixedUnitLongNameHandler,
  quantity: Pinned<DecimalQuantity>,
  rounder: Pinned<RoundingImpl>,
): MixedValue {
  "use inline";
  return new MixedValue(
    mixedUnitLongNameHandler,
    complexUnitsConverterConvert(mixedUnitLongNameHandler.converter, quantity, rounder),
    null,
  );
}

export function mixedValueSelectNames(
  mixedValue: Pinned<MixedValue>,
  quantity: Pinned<DecimalQuantity>,
  rounder: Pinned<RoundingImpl>,
): void {
  "use cold";
  const handler = mixedValue.handler;
  const all: Lasting<i64[]> = mixedValue.measures.all();
  const all2: Lasting<NumberLongnamesNames[]> = handler.names.all();
  const count = Math.min(all.length, all2.length);
  const all3: Pinned<Vec<Pinned<Vec<u16>> | ThrownUErrorCode>> = pinned(new Vec<Pinned<Vec<u16>> | ThrownUErrorCode>());
  all3.reserve(0 + count);
  for (let i = 0; i < count; i++) {
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const f = (given: [usize, [i64, NumberLongnamesNames]]): Pinned<Vec<u16>> => {
        const i2 = given[0];
        const measure = given[1][0];
        const names = given[1][1];
        if (i2 === handler.converter.smallest.index) {
          if (i2 > 0 && (quantity.flags & NEGATIVE_FLAG) !== 0) quantity.flags ^= NEGATIVE_FLAG;
          const form = roundingImplGetPluralSafe(rounder, handler.rules, quantity);
          const all4 = pinned(numberLongnamesNamesPattern(names, form));
          const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
          const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, all4.all(), 0, 1);
          return simpleFormatterFormatUnlessTooLong(formatter, [CREATE_INSTANCE_TABLE]) ?? pinned(new Vec<u16>());
        }
        const measure2: i64 = i2 > 0 ? wrappingAbsI64(measure) : measure;
        const x = formattedvalImplSpanDefault();
        const number = pinned(
          new UFormattedNumberData(
            new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), UNDEFINED_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
            decimalQuantityDefault(),
          ),
        );
        number.quantity.become(decimalQuantityFromLong(measure2));
        const pattern = pinned(numberLongnamesNamesPattern(names, pluralRulesSelectRule(handler.rules, number.quantity).form));
        let result2: true | ThrownUErrorCode;
        try {
          const x2: Pinned<NumberFormatterImpl> | null | undefined = localizedNumberFormatterComputeCompiled(handler.integerFormatter);
          if (x2 !== undefined && x2 !== null) {
            numberFormatterImplFormatTo(x2, number.quantity, number.base.string_);
          } else {
            if (x2 !== undefined && x2 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
            localizedNumberFormatterFormatStatic(handler.integerFormatter, number);
          }
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = e;
        }
        const result22: true | ThrownUErrorCode = result2;
        formattedStringBuilderWriteTerminator(number.base.string_);
        const result3 = result22 as true | ThrownUErrorCode;
        if (result3 instanceof ThrownUErrorCode) throw result3;
        const result4 = number.base.string_.outcome;
        if (result4 instanceof ThrownUErrorCode) throw result4;
        const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
        const x3 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern.all(), 0, 1);
        return simpleFormatterFormatUnlessTooLong(formatter, [formattedStringBuilderChars(number.base.string_)]) ?? pinned(new Vec<u16>());
      };
      result = f([i, [all[i], all2[i]]]);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    all3.push(result);
  }
  const items = pinned(tryCollectResults_VecU16MapEnumerateZipIterI64IterNumberLongna3rmxtb(all3.all()));
  const all4: Lasting<Pinned<Vec<u16>>[]> = items.all();
  const all5 = pinned(new Vec<Lasting<u16[]>>());
  all5.reserve(0 + all4.length);
  for (const item of all4) {
    all5.push(item.all());
  }
  const all6: Lasting<u16[]> = formattedStringBuilderChars(pinned(listFormatterFormat(handler.listFormatter, all5.all())).string_);
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, all6, 0, 1);
  mixedValue.modifier = newSimpleModifier(formatter, UNDEFINED_FIELD);
}

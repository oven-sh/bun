// Made by tools/from-rust/bun.sh.
import { load16, subarray } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, pinned, vecCopied, vecOf } from "../rust/vec.ts";
import {
  UCURR_FORMAL_SYMBOL_NAME,
  UCURR_NARROW_SYMBOL_NAME,
  UCURR_SYMBOL_NAME,
  UFIELD_CATEGORY_NUMBER,
  UNUM_CURRENCY_FIELD,
} from "./constants-3.ts";
import { AffixTokenKind, AffixTokens } from "./records.ts";
import type { AffixToken } from "./records.ts";
import { CodePoints, ConstantMultiFieldModifier, CurrencyNameKind } from "./records-2.ts";
import type { CurrencyName } from "./records-2.ts";
import { DecimalQuantity } from "./records-3.ts";
import { FormattedStringBuilder, ImmutablePatternModifier } from "./records-4.ts";
import { MiddleModifierKind } from "./records-7.ts";
import type { MiddleModifier } from "./records-7.ts";
import { ParsedPatternInfo, PatternModifier, PatternSignType, PluralForm } from "./records-8.ts";
import { RoundingImpl, SignDisplay, Signum } from "./records-9.ts";
import { ThrownUErrorCode, UnitWidth } from "./records-11.ts";
import { PLURAL_FORM_ALL_AT_HAND } from "./tables-2.ts";
import { roundingImplGetPluralSafe } from "./icu-i18n-number-rounding.ts";
import {
  formattedStringBuilderInsert,
  formattedStringBuilderInsertCodePoint,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { affixTokensNext } from "./icu-i18n-number-affixutils.ts";
import { constantMultiFieldModifierEnableCurrencySpacing, newAdoptingSignumModifierStore_Fn } from "./icu-i18n-number-modifiers.ts";
import { smallUStringDeref } from "./icu-common-unistr.ts";
import { decimalQuantitySignum } from "./icu-i18n-number-decimalquantity.ts";
import { pluralFormKeyword } from "./icu-i18n-standardplural.ts";
import { parsedPatternInfoWriteAffix } from "./icu-i18n-number-patternstring-2.ts";
import { icuCommonUcurrUcurrUcurrGetName, ucurrGetPluralName } from "./icu-common-ucurr.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { tryCollectResults_AdoptingSignumModifierStoreMapTakeIntoIterPlso3f18 } from "./icu-common-memory.ts";

export function immutablePatternModifierModifierForQuantity(
  immutablePatternModifier: ImmutablePatternModifier,
  builder: Pinned<PatternModifier>,
  rounder: Pinned<RoundingImpl>,
  quantity: Pinned<DecimalQuantity>,
): MiddleModifier {
  const store: Lasting<Pinned<ConstantMultiFieldModifier>[]> =
    immutablePatternModifier.zeroToMany.length === 0
      ? immutablePatternModifier.other
      : immutablePatternModifierStoreForPlural(immutablePatternModifier, builder, rounder, quantity);
  const pos = store[0];
  const negZero = store[1];
  const posZero = store[2];
  const neg = store[3];
  const x2 = decimalQuantitySignum(quantity);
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
  return { kind: MiddleModifierKind.Borrowed, value: x };
}

export function immutablePatternModifierStoreForPlural(
  immutablePatternModifier: ImmutablePatternModifier,
  builder: Pinned<PatternModifier>,
  rounder: Pinned<RoundingImpl>,
  quantity: Pinned<DecimalQuantity>,
): Lasting<Pinned<ConstantMultiFieldModifier>[]> {
  "use cold";
  const rules = builder.rules;
  const plural = rules !== null ? roundingImplGetPluralSafe(rounder, rules, quantity) : PluralForm.Other;
  return plural < immutablePatternModifier.zeroToMany.length
    ? immutablePatternModifier.zeroToMany.room[plural]
    : immutablePatternModifier.other;
}

export function patternModifierCreateImmutable(
  patternModifier: Pinned<PatternModifier>,
  pattern: [Pinned<ParsedPatternInfo>, u8],
): ImmutablePatternModifier {
  const create = (plural: PluralForm): Lasting<Pinned<ConstantMultiFieldModifier>[]> =>
    newAdoptingSignumModifierStore_Fn((modifier: Pinned<ConstantMultiFieldModifier>, signum: Signum): void => {
      patternModifierRender(patternModifier, modifier, pattern, signum, plural);
    });
  let zeroToMany: Pinned<Vec<Lasting<Pinned<ConstantMultiFieldModifier>[]>>> = pinned(
    new Vec<Lasting<Pinned<ConstantMultiFieldModifier>[]>>(),
  );
  if (pattern[0].needsPlurals) {
    const count = Math.min(8, PluralForm.Other);
    const all: Pinned<Vec<Lasting<Pinned<ConstantMultiFieldModifier>[]> | ThrownUErrorCode>> = pinned(
      new Vec<Lasting<Pinned<ConstantMultiFieldModifier>[]> | ThrownUErrorCode>(),
    );
    all.reserve(0 + count);
    for (let i = 0; i < count; i++) {
      let result: Lasting<Pinned<ConstantMultiFieldModifier>[]> | ThrownUErrorCode;
      try {
        result = create(PLURAL_FORM_ALL_AT_HAND[i]);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      all.push(result);
    }
    zeroToMany = pinned(tryCollectResults_AdoptingSignumModifierStoreMapTakeIntoIterPlso3f18(all.all()));
  }
  return new ImmutablePatternModifier(zeroToMany, create(PluralForm.Other));
}

export function patternModifierCreateOneShot(
  patternModifier: Pinned<PatternModifier>,
  pattern: [Pinned<ParsedPatternInfo>, u8],
  signum: Signum,
  plural: PluralForm,
): MiddleModifier {
  const modifier = pinned(new ConstantMultiFieldModifier(newFormattedStringBuilder(), newFormattedStringBuilder(), false, null, null));
  patternModifierRender(patternModifier, modifier, pattern, signum, plural);
  return { kind: MiddleModifierKind.Owned, value: modifier };
}

export function patternModifierSignType(patternModifier: Pinned<PatternModifier>, signum: Signum): PatternSignType {
  let neg: PatternSignType;
  let negZero: PatternSignType;
  let posZero: PatternSignType;
  let pos: PatternSignType;
  const x = patternModifier.signDisplay;
  switch (x) {
    case SignDisplay.Auto: {
      neg = PatternSignType.Neg;
      negZero = PatternSignType.Neg;
      posZero = PatternSignType.Pos;
      pos = PatternSignType.Pos;
      break;
    }
    case SignDisplay.Always: {
      neg = PatternSignType.Neg;
      negZero = PatternSignType.Neg;
      posZero = PatternSignType.PosSign;
      pos = PatternSignType.PosSign;
      break;
    }
    case SignDisplay.Never: {
      neg = PatternSignType.Pos;
      negZero = PatternSignType.Pos;
      posZero = PatternSignType.Pos;
      pos = PatternSignType.Pos;
      break;
    }
    case SignDisplay.ExceptZero: {
      neg = PatternSignType.Neg;
      negZero = PatternSignType.Pos;
      posZero = PatternSignType.Pos;
      pos = PatternSignType.PosSign;
      break;
    }
    default: {
      neg = PatternSignType.Neg;
      negZero = PatternSignType.Pos;
      posZero = PatternSignType.Pos;
      pos = PatternSignType.Pos;
      break;
    }
  }
  switch (signum) {
    case Signum.Neg: {
      return neg;
    }
    case Signum.NegZero: {
      return negZero;
    }
    case Signum.PosZero: {
      return posZero;
    }
    default: {
      return pos;
    }
  }
}

export function patternModifierRender(
  patternModifier: Pinned<PatternModifier>,
  modifier: Pinned<ConstantMultiFieldModifier>,
  given: [Pinned<ParsedPatternInfo>, u8],
  signum: Signum,
  plural: PluralForm,
): void {
  const pattern = given[0];
  const field = given[1];
  modifier.overwrite = !pattern.hasBody;
  const signType = patternModifierSignType(patternModifier, signum);
  const affix = pinned(new Vec<u16>());
  const all: Lasting<[boolean, Pinned<FormattedStringBuilder>][]> = [
    [true, modifier.prefix],
    [false, modifier.suffix],
  ];
  for (const item of all) {
    const isPrefix = item[0];
    const output = item[1];
    parsedPatternInfoWriteAffix(pattern, isPrefix, signType, patternModifier.approximately, patternModifier.perMilleReplacesPercent, affix);
    patternModifierUnescape(patternModifier, affix.all(), output, field, plural);
    const result = output.outcome;
    if (result instanceof ThrownUErrorCode) throw result;
  }
  if (pattern.hasCurrencySign) constantMultiFieldModifierEnableCurrencySpacing(modifier, patternModifier.symbols);
}

/** `field` is that of literal text. ICU4C: number_affixutils.cpp, AffixUtils::unescape */
export function patternModifierUnescape(
  patternModifier: Pinned<PatternModifier>,
  affix: Lasting<u16[]>,
  output: Pinned<FormattedStringBuilder>,
  field: u8,
  plural: PluralForm,
): void {
  let iterator: Pinned<AffixTokens> = pinned(new AffixTokens(new CodePoints(affix), false));
  for (;;) {
    const next: AffixToken | null = affixTokensNext(iterator);
    if (next === null) break;
    const x = next as AffixToken;
    switch (x.kind) {
      case AffixTokenKind.CodePoint: {
        const c = x.value;
        formattedStringBuilderInsertCodePoint(output, output.length, c, field);
        break;
      }
      case AffixTokenKind.Symbol: {
        const symbol = x.first;
        const field2 = x.second;
        let x2: Lasting<u16[]>;
        if (symbol < 13) {
          const value: Lasting<u16[]> = smallUStringDeref(patternModifier.symbols.symbols[symbol]);
          x2 = value;
        } else {
          x2 = [];
        }
        formattedStringBuilderInsert(output, output.length, x2, ((UFIELD_CATEGORY_NUMBER << 4) | field2) & 255);
        break;
      }
      case AffixTokenKind.Currency: {
        const count = x.value;
        let text: Pinned<Vec<u16>> | ThrownUErrorCode;
        if (count === 1) {
          let result: Pinned<Vec<u16>> | ThrownUErrorCode;
          try {
            result = pinned(patternModifierCurrencySymbol(patternModifier));
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          text = result;
        } else {
          let result: Pinned<Vec<u16>> | ThrownUErrorCode;
          try {
            result = pinned(patternModifierRareCurrencyText(patternModifier, count, plural));
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          text = result;
        }
        const field2 = ((UFIELD_CATEGORY_NUMBER << 4) | UNUM_CURRENCY_FIELD) & 255;
        let result: Pinned<Vec<u16>>;
        try {
          if (text instanceof ThrownUErrorCode) throw text;
          result = text;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = pinned(new Vec<u16>());
        }
        formattedStringBuilderInsert(output, output.length, result.all(), field2);
        break;
      }
    }
  }
}

export function patternModifierCurrencySymbol(patternModifier: Pinned<PatternModifier>): Vec<u16> {
  const x = patternModifier.unitWidth;
  let style: i32;
  switch (x) {
    case UnitWidth.Hidden: {
      return new Vec<u16>();
    }
    case UnitWidth.IsoCode: {
      return vecOf<u16>([patternModifier.currency[0], patternModifier.currency[1], patternModifier.currency[2]]);
    }
    case UnitWidth.Narrow: {
      style = UCURR_NARROW_SYMBOL_NAME;
      break;
    }
    case UnitWidth.Formal: {
      style = UCURR_FORMAL_SYMBOL_NAME;
      break;
    }
    default: {
      style = UCURR_SYMBOL_NAME;
      break;
    }
  }
  const locale: Bytes = localeGetName(patternModifier.symbols.locale);
  const x2: CurrencyName = icuCommonUcurrUcurrUcurrGetName(
    [patternModifier.currency[0], patternModifier.currency[1], patternModifier.currency[2]],
    locale,
    style,
  );
  let x3: Pinned<Vec<u16>>;
  if (x2.kind === CurrencyNameKind.Name) {
    const name: Bytes = x2.value;
    const to = Math.trunc(name.length / 2);
    let x4: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = name.subarray(0, to2 * 2);
      x4 = units;
    } else {
      x4 = listed([]);
    }
    const to2 = Math.trunc(x4.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(0 + to2);
    for (let i = 0; i < to2; i++) {
      all.push(load16(x4, i * 2));
    }
    x3 = all;
  } else {
    const currency: Lasting<u16[]> = x2.value;
    let count = 0;
    for (const item of currency) {
      if (item === 0) break;
      count++;
    }
    let x4: Lasting<u16[]>;
    if (count <= currency.length) {
      const value: Lasting<u16[]> = subarray(currency, 0, count);
      x4 = value;
    } else {
      x4 = [];
    }
    x3 = pinned(vecCopied<u16>(x4));
  }
  return x3.moved();
}

/** Returns what stands for `count` currency signs. */
export function patternModifierRareCurrencyText(patternModifier: Pinned<PatternModifier>, count: usize, plural: PluralForm): Vec<u16> {
  "use cold";
  const locale: Bytes = localeGetName(patternModifier.symbols.locale);
  const keyword: Bytes = pluralFormKeyword(plural);
  if (count === 2) return vecOf<u16>([patternModifier.currency[0], patternModifier.currency[1], patternModifier.currency[2]]);
  if (count === 3) {
    const x2: CurrencyName = ucurrGetPluralName(
      [patternModifier.currency[0], patternModifier.currency[1], patternModifier.currency[2]],
      locale,
      keyword,
    );
    let x: Pinned<Vec<u16>>;
    if (x2.kind === CurrencyNameKind.Name) {
      const name: Bytes = x2.value;
      const to = Math.trunc(name.length / 2);
      let x3: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = name.subarray(0, to2 * 2);
        x3 = units;
      } else {
        x3 = listed([]);
      }
      const to2 = Math.trunc(x3.length / 2);
      const all = pinned(new Vec<u16>());
      all.reserve(0 + to2);
      for (let i = 0; i < to2; i++) {
        all.push(load16(x3, i * 2));
      }
      x = all;
    } else {
      const currency: Lasting<u16[]> = x2.value;
      let count2 = 0;
      for (const item of currency) {
        if (item === 0) break;
        count2++;
      }
      let x3: Lasting<u16[]>;
      if (count2 <= currency.length) {
        const value: Lasting<u16[]> = subarray(currency, 0, count2);
        x3 = value;
      } else {
        x3 = [];
      }
      x = pinned(vecCopied<u16>(x3));
    }
    return x.moved();
  }
  return vecOf<u16>([65533]);
}

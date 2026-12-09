// Made by tools/from-rust/bun.sh.
import { load16, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar, listed } from "../rust/buf.ts";
import { Vec, pinned, vecCopied } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { wrappingAbsI32 } from "../rust/rare.ts";
import { NUMBER_LONGNAMES_OTHER, NUMBER_LONGNAMES_PER } from "./constants-2.ts";
import {
  UFIELD_CATEGORY_NUMBER,
  UNIT_FIELD,
  UNUM_CURRENCY_FIELD,
  URES_ALIAS,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { CurrencyNameKind } from "./records-2.ts";
import type { CurrencyName } from "./records-2.ts";
import type { LocidStorage } from "./records-5.ts";
import { MeasureUnitImpl, NumberLongnamesNamesKind, Opened } from "./records-7.ts";
import type { NumberLongnamesNames } from "./records-7.ts";
import { PluralForm, PluralRules, ResourceValue } from "./records-8.ts";
import { Rule, SimpleFormatter, SimpleModifier, SingleUnitImpl, SmallChars } from "./records-9.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode, UnitWidth, Units } from "./records-11.ts";
import { BYTES_7B_1_7D, BYTES_CASE, BYTES_CURRENCYUNITPATTERNS } from "./literals.ts";
import { BYTES_PER } from "./literals-2.ts";
import { CREATE_INSTANCE_TABLE } from "./tables.ts";
import { PLURAL_FORM_ALL_AT_HAND, UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_CURR } from "./tables-3.ts";
import { BYTES_VIEW_EMPTY_U162 } from "./tables-6.ts";
import { FnAsResourceSink } from "./behind.ts";
import { fromLatin1_3 } from "./icu-common-utf16.ts";
import { smallCharsAdd, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { vecFindAndReplace } from "./icu-common-unistr.ts";
import { pluralFormFromKeyword, pluralFormKeyword } from "./icu-i18n-standardplural.ts";
import { ucurrGetPluralName } from "./icu-common-ucurr.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { simpleFormatterApplyPatternMinMaxArguments, simpleFormatterFormatUnlessTooLong } from "./icu-common-simpleformatter.ts";
import { measureUnitImplDefault } from "./icu-i18n-measunit-extra.ts";
import { measureUnitImplAppendSingleUnit } from "./icu-i18n-measunit-extra-2.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { putAliasTarget, uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import {
  derivedComponentsLoad,
  loadComponents,
  newUnits,
  numberLongnamesNamesPattern,
  toModifiers_Fn,
  toModifiers_Fn_2,
  trimSpaceChars,
  unitsGetCompoundValue,
  unitsLoad,
} from "./icu-i18n-number-longnames.ts";
import { unitsProcessPatternTimes } from "./icu-i18n-number-longnames-3.ts";

/** Builds "{0} per second" from "{0} per {1}" and "{0} second". */
export function unitsBuildPerPattern(units: Units, denominator: NumberLongnamesNames): Vec<u16> {
  const all = pinned(unitsGetCompoundValue(units, BYTES_PER));
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, all.all(), 2, 2);
  const all2 = pinned(numberLongnamesNamesPattern(denominator, PluralForm.One));
  const formatter2 = pinned(new SimpleFormatter(new Vec<u16>()));
  const x3 = simpleFormatterApplyPatternMinMaxArguments(formatter2, all2.all(), 0, 1);
  return (
    simpleFormatterFormatUnlessTooLong(formatter, [
      CREATE_INSTANCE_TABLE,
      trimSpaceChars((simpleFormatterFormatUnlessTooLong(formatter2, [[]]) ?? pinned(new Vec<u16>())).all()),
    ]) ?? pinned(new Vec<u16>())
  ).moved();
}

export function unitsQuotient(
  units: Units,
  numerator: NumberLongnamesNames,
  denominator: NumberLongnamesNames,
): Lasting<(SimpleModifier | null)[]> {
  let x: Bytes | null;
  switch (denominator.kind) {
    case NumberLongnamesNamesKind.BuiltIn: {
      const data: Lasting<(Bytes | null)[]> = denominator.value;
      let x2: Bytes | null;
      if (NUMBER_LONGNAMES_PER < 9) {
        const value = data[NUMBER_LONGNAMES_PER];
        x2 = value;
      } else {
        x2 = null;
      }
      x = x2;
      break;
    }
    case NumberLongnamesNamesKind.Composed: {
      x = null;
      break;
    }
    case NumberLongnamesNamesKind.Empty: {
      x = BYTES_VIEW_EMPTY_U162;
      break;
    }
  }
  let per: Pinned<Vec<u16>>;
  if (x !== null) {
    const per2: Bytes = x as Bytes;
    const to = Math.trunc(per2.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(0 + to);
    for (let i = 0; i < to; i++) {
      all.push(load16(per2, i * 2));
    }
    per = all;
  } else {
    per = pinned(unitsBuildPerPattern(units, denominator));
  }
  const per2: Pinned<Vec<u16>> = per;
  if (per2.length === 0) {
    return toModifiers_Fn(UNIT_FIELD, numerator, (a: Pinned<Vec<u16>>): Pinned<Vec<u16>> => {
      return a;
    });
  }
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x3 = simpleFormatterApplyPatternMinMaxArguments(formatter, per2.all(), 1, 1);
  return toModifiers_Fn_2(UNIT_FIELD, numerator, (lead: Pinned<Vec<u16>>): Pinned<Vec<u16>> => {
    if (lead.length === 0) return pinned(vecCopied<u16>(per2.all()));
    const lead2: Lasting<u16[]> = lead.all();
    return simpleFormatterFormatUnlessTooLong(formatter, [lead2]) ?? pinned(new Vec<u16>());
  });
}

export function unitsForNamedUnit(units: Units, unit: Bytes): Lasting<(SimpleModifier | null)[]> {
  "use inline";
  return toModifiers_Fn(
    UNIT_FIELD,
    { kind: NumberLongnamesNamesKind.BuiltIn, value: unitsLoad(units, unit, NOTHING) },
    (a: Pinned<Vec<u16>>): Pinned<Vec<u16>> => {
      return a;
    },
  );
}

export function unitsForNamedUnits(units: Units, numerator: Bytes, denominator: Bytes): Lasting<(SimpleModifier | null)[]> {
  let x: [Pinned<SmallChars> | null, Pinned<SmallChars> | null] | null;
  if (units.width === UnitWidth.FullName) {
    let result: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      result = pinned(loadComponents(units.locale));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let result2: [Bytes | null, Bytes | null];
    try {
      result2 = derivedComponentsLoad(result, BYTES_CASE, BYTES_PER);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = [null, null];
    }
    const value = result2[0];
    let x2: Bytes;
    if (value !== null) {
      const to = Math.trunc(value.length / 2);
      let x3: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units2: Bytes = value.subarray(0, to2 * 2);
        x3 = units2;
      } else {
        x3 = listed([]);
      }
      x2 = x3;
    } else {
      x2 = BYTES_VIEW_EMPTY_U162;
    }
    const to = Math.trunc(x2.length / 2);
    const all = "compound";
    let x3: Pinned<SmallChars> | null;
    if (!(to === 8 && allFrom(0, to, i => load16(x2, i * 2) === all.charCodeAt(i)))) {
      let result3: Pinned<SmallChars>;
      try {
        const to2 = Math.trunc(x2.length / 2);
        const chars2 = pinned(smallCharsDefault());
        if (
          !allFrom(0, to2, i => {
            const c = load16(x2, i * 2);
            const at = c >>> 5;
            return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
          })
        ) {
          throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
        }
        if (smallCharsDeref(chars2).length + to2 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        const x5 = smallCharsReserveAppend(chars2, to2);
        for (let i = 0; i < to2; i++) {
          const item = load16(x2, i * 2) & 255;
          smallCharsAdd(chars2, item);
        }
        result3 = chars2;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = pinned(smallCharsDefault());
      }
      x3 = result3;
    } else {
      x3 = null;
    }
    const value2 = result2[1];
    let x4: Bytes;
    if (value2 !== null) {
      const to2 = Math.trunc(value2.length / 2);
      let x5: Bytes;
      if (to2 > 0) {
        const to3 = to2 - 1;
        const units2: Bytes = value2.subarray(0, to3 * 2);
        x5 = units2;
      } else {
        x5 = listed([]);
      }
      x4 = x5;
    } else {
      x4 = BYTES_VIEW_EMPTY_U162;
    }
    const to2 = Math.trunc(x4.length / 2);
    const all2 = "compound";
    let x5: Pinned<SmallChars> | null;
    if (!(to2 === 8 && allFrom(0, to2, i => load16(x4, i * 2) === all2.charCodeAt(i)))) {
      let result3: Pinned<SmallChars>;
      try {
        const to3 = Math.trunc(x4.length / 2);
        const chars2 = pinned(smallCharsDefault());
        if (
          !allFrom(0, to3, i => {
            const c = load16(x4, i * 2);
            const at = c >>> 5;
            return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
          })
        ) {
          throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
        }
        if (smallCharsDeref(chars2).length + to3 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        const x7 = smallCharsReserveAppend(chars2, to3);
        for (let i = 0; i < to3; i++) {
          const item = load16(x4, i * 2) & 255;
          smallCharsAdd(chars2, item);
        }
        result3 = chars2;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = pinned(smallCharsDefault());
      }
      x5 = result3;
    } else {
      x5 = null;
    }
    x = [x3, x5];
  } else {
    x = null;
  }
  let x2: [Bytes, Bytes] | null;
  if (x !== null) {
    const x3: Pinned<SmallChars> | null = x[0];
    let x4: Bytes;
    if (x3 !== null) {
      const text: Bytes = smallCharsDeref(x3);
      let count = 0;
      for (const item of text) {
        if (item === 0) break;
        count++;
      }
      let x5: Bytes;
      if (count <= text.length) {
        const value: Bytes = cut(text, 0, count);
        x5 = value;
      } else {
        x5 = NOTHING;
      }
      x4 = x5;
    } else {
      x4 = NOTHING;
    }
    const x5: Pinned<SmallChars> | null = x[1];
    let x6: Bytes;
    if (x5 !== null) {
      const text: Bytes = smallCharsDeref(x5);
      let count = 0;
      for (const item of text) {
        if (item === 0) break;
        count++;
      }
      let x7: Bytes;
      if (count <= text.length) {
        const value: Bytes = cut(text, 0, count);
        x7 = value;
      } else {
        x7 = NOTHING;
      }
      x6 = x7;
    } else {
      x6 = NOTHING;
    }
    x2 = [x4, x6];
  } else {
    x2 = null;
  }
  const x3: [Bytes, Bytes] = x2 !== null ? x2 : [NOTHING, NOTHING];
  const case0: Bytes = x3[0];
  const case1: Bytes = x3[1];
  const numerator2: NumberLongnamesNames = {
    kind: NumberLongnamesNamesKind.BuiltIn,
    value: unitsLoad(units, numerator, case0),
  } as NumberLongnamesNames;
  return unitsQuotient(units, numerator2, { kind: NumberLongnamesNamesKind.BuiltIn, value: unitsLoad(units, denominator, case1) });
}

export function unitsForArbitraryUnit(
  locale: LocidStorage,
  width: UnitWidth,
  unit: Pinned<MeasureUnitImpl>,
): Lasting<(SimpleModifier | null)[]> {
  "use cold";
  const numerator = pinned(measureUnitImplDefault());
  const denominator = pinned(measureUnitImplDefault());
  denominator.constantDenominator = unit.constantDenominator;
  const all: Lasting<SingleUnitImpl[]> = unit.singleUnits.all();
  for (const part of all) {
    let part2: SingleUnitImpl = part;
    const side = part2.dimensionality > 0 ? numerator : denominator;
    part2 = part2.withDimensionality(wrappingAbsI32(part2.dimensionality));
    measureUnitImplAppendSingleUnit(side, part2);
  }
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result = pinned(loadComponents(locale));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: [Bytes | null, Bytes | null];
  try {
    result2 = derivedComponentsLoad(result, BYTES_CASE, BYTES_PER);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = [null, null];
  }
  const value = result2[0];
  let x: Bytes;
  if (value !== null) {
    const to = Math.trunc(value.length / 2);
    let x2: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = value.subarray(0, to2 * 2);
      x2 = units;
    } else {
      x2 = listed([]);
    }
    x = x2;
  } else {
    x = BYTES_VIEW_EMPTY_U162;
  }
  const to = Math.trunc(x.length / 2);
  const all2 = "compound";
  let x2: Pinned<SmallChars> | null;
  if (!(to === 8 && allFrom(0, to, i => load16(x, i * 2) === all2.charCodeAt(i)))) {
    let result3: Pinned<SmallChars>;
    try {
      const to2 = Math.trunc(x.length / 2);
      const chars2 = pinned(smallCharsDefault());
      if (
        !allFrom(0, to2, i => {
          const c = load16(x, i * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (smallCharsDeref(chars2).length + to2 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x4 = smallCharsReserveAppend(chars2, to2);
      for (let i = 0; i < to2; i++) {
        const item = load16(x, i * 2) & 255;
        smallCharsAdd(chars2, item);
      }
      result3 = chars2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = pinned(smallCharsDefault());
    }
    x2 = result3;
  } else {
    x2 = null;
  }
  const value2 = result2[1];
  let x3: Bytes;
  if (value2 !== null) {
    const to2 = Math.trunc(value2.length / 2);
    let x4: Bytes;
    if (to2 > 0) {
      const to3 = to2 - 1;
      const units: Bytes = value2.subarray(0, to3 * 2);
      x4 = units;
    } else {
      x4 = listed([]);
    }
    x3 = x4;
  } else {
    x3 = BYTES_VIEW_EMPTY_U162;
  }
  const to2 = Math.trunc(x3.length / 2);
  const all3 = "compound";
  let x4: Pinned<SmallChars> | null;
  if (!(to2 === 8 && allFrom(0, to2, i => load16(x3, i * 2) === all3.charCodeAt(i)))) {
    let result3: Pinned<SmallChars>;
    try {
      const to3 = Math.trunc(x3.length / 2);
      const chars2 = pinned(smallCharsDefault());
      if (
        !allFrom(0, to3, i => {
          const c = load16(x3, i * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (smallCharsDeref(chars2).length + to3 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x6 = smallCharsReserveAppend(chars2, to3);
      for (let i = 0; i < to3; i++) {
        const item = load16(x3, i * 2) & 255;
        smallCharsAdd(chars2, item);
      }
      result3 = chars2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = pinned(smallCharsDefault());
    }
    x4 = result3;
  } else {
    x4 = null;
  }
  let x5: Bytes;
  if (x2 !== null) {
    const text: Bytes = smallCharsDeref(x2);
    let count = 0;
    for (const item of text) {
      if (item === 0) break;
      count++;
    }
    let x6: Bytes;
    if (count <= text.length) {
      const value3: Bytes = cut(text, 0, count);
      x6 = value3;
    } else {
      x6 = NOTHING;
    }
    x5 = x6;
  } else {
    x5 = NOTHING;
  }
  let x6: Bytes;
  if (x4 !== null) {
    const text: Bytes = smallCharsDeref(x4);
    let count = 0;
    for (const item of text) {
      if (item === 0) break;
      count++;
    }
    let x7: Bytes;
    if (count <= text.length) {
      const value3: Bytes = cut(text, 0, count);
      x7 = value3;
    } else {
      x7 = NOTHING;
    }
    x6 = x7;
  } else {
    x6 = NOTHING;
  }
  const this_ = newUnits(locale, width);
  const numerator2: NumberLongnamesNames = unitsProcessPatternTimes(this_, numerator, x5, result);
  const denominator2: NumberLongnamesNames = unitsProcessPatternTimes(this_, denominator, x6, result);
  return unitsQuotient(this_, numerator2, denominator2);
}

export function currencyModifiers(
  locale: LocidStorage,
  currency: [u16, u16, u16],
  rules: Pinned<PluralRules>,
): Lasting<(SimpleModifier | null)[]> {
  const data: Lasting<(Bytes | null)[]> = [null, null, null, null, null, null, null, null, null];
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(U_ICUDATA_CURR, x2, UResOpenType.LocaleDefaultRoot, lent));
  const sink = (key: Bytes, value: ResourceValue): void => {
    if (isText(key, "case") || isText(key, "dnam") || isText(key, "gender")) return;
    let x: usize;
    if (isText(key, "per")) {
      x = NUMBER_LONGNAMES_PER;
    } else {
      const x3: PluralForm | null = pluralFormFromKeyword(key);
      if (x3 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      x = x3;
    }
    const x3: usize = x;
    const self: One<Bytes | null> | null = x3 < 9 ? oneOf<Bytes | null>(data, x3) : null;
    if (self !== null && !(self[0] !== null)) {
      let result: Bytes | ThrownUErrorCode;
      try {
        const x4: Bytes | null = resGetDataString(value.entry.data, value.res);
        if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
        const to = Math.trunc(x4.length / 2);
        let x5: Bytes;
        if (to > 0) {
          const to2 = to - 1;
          const units: Bytes = x4.subarray(0, to2 * 2);
          x5 = units;
        } else {
          x5 = listed([]);
        }
        const x52: Bytes = x5;
        result = x52;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: Bytes | ThrownUErrorCode = result;
      let result3: Bytes;
      try {
        if (result2 instanceof ThrownUErrorCode) throw result2;
        result3 = result2;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = listed([]);
      }
      const result32: Bytes = result3;
      self[0] = result32;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      return;
    }
  };
  const putChildren = (table: ResourceValue): void => {
    const self = resourceValueGetTable(table);
    const origin = self.origin;
    const keys = self.keys;
    const items = self.items;
    const length = items.second;
    for (let i = 0; i < length; i++) {
      const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
      const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
      const value2: usize | null = indexOfChar(key, 0);
      const to = value2 !== null ? value2 : 0;
      let x: Bytes;
      if (to <= key.length) {
        const value3: Bytes = cut(key, 0, to);
        x = value3;
      } else {
        x = NOTHING;
      }
      const x3: Bytes = x;
      if (value.res >>> 28 === URES_ALIAS) {
        putAliasTarget(value, (target: ResourceValue): void => {
          sink(x3, target);
        });
      } else {
        sink(x3, value);
      }
    }
  };
  uresGetAllItemsWithFallback(bundle, BYTES_CURRENCYUNITPATTERNS, new FnAsResourceSink(putChildren));
  const all: Lasting<Rule[]> = rules.rules;
  for (const item of all) {
    const form = item.form;
    let x: Bytes | null;
    if (form < 9) {
      const value = data[form];
      x = value;
    } else {
      x = null;
    }
    const x3: Bytes | null = x;
    let x4: Bytes | null;
    if (x3 !== null) {
      x4 = x3;
    } else {
      let x5: Bytes | null;
      if (NUMBER_LONGNAMES_OTHER < 9) {
        const value = data[NUMBER_LONGNAMES_OTHER];
        x5 = value;
      } else {
        x5 = null;
      }
      const x52: Bytes | null = x5;
      x4 = x52;
    }
    const x42: Bytes | null = x4;
    if (form < 9) data[form] = x42;
  }
  const patterns: Lasting<(Pinned<Vec<u16>> | null)[]> = [null, null, null, null, null, null, null, null];
  const count = Math.min(8, 9);
  for (let i = 0; i < count; i++) {
    const form = PLURAL_FORM_ALL_AT_HAND[i];
    const text = data[i];
    if (text !== null) {
      const keyword = pluralFormKeyword(form);
      const name: CurrencyName = ucurrGetPluralName([currency[0], currency[1], currency[2]], localeGetName(locale), keyword);
      const to = Math.trunc(text.length / 2);
      const all2 = pinned(new Vec<u16>());
      all2.reserve(0 + to);
      for (let i2 = 0; i2 < to; i2++) {
        all2.push(load16(text, i2 * 2));
      }
      const parts: [u16, u16, u16] = fromLatin1_3(BYTES_7B_1_7D);
      const all3: Lasting<u16[]> = [parts[0], parts[1], parts[2]];
      let x: Pinned<Vec<u16>>;
      if (name.kind === CurrencyNameKind.Name) {
        const name2: Bytes = name.value;
        const to2 = Math.trunc(name2.length / 2);
        let x3: Bytes;
        if (to2 > 0) {
          const to3 = to2 - 1;
          const units: Bytes = name2.subarray(0, to3 * 2);
          x3 = units;
        } else {
          x3 = listed([]);
        }
        const to3 = Math.trunc(x3.length / 2);
        const all3 = pinned(new Vec<u16>());
        all3.reserve(0 + to3);
        for (let i2 = 0; i2 < to3; i2++) {
          all3.push(load16(x3, i2 * 2));
        }
        x = all3;
      } else {
        const currency2: Lasting<u16[]> = name.value;
        let count2 = 0;
        for (const item of currency2) {
          if (item === 0) break;
          count2++;
        }
        let x3: Lasting<u16[]>;
        if (count2 <= currency2.length) {
          const value: Lasting<u16[]> = subarray(currency2, 0, count2);
          x3 = value;
        } else {
          x3 = [];
        }
        x = pinned(vecCopied<u16>(x3));
      }
      const x3: Pinned<Vec<u16>> = x;
      vecFindAndReplace(all2, all3, x3.all());
      if (form < 8) patterns[form] = all2;
    }
  }
  const names: NumberLongnamesNames = { kind: NumberLongnamesNamesKind.Composed, value: patterns.slice() } as NumberLongnamesNames;
  return toModifiers_Fn(((UFIELD_CATEGORY_NUMBER << 4) | UNUM_CURRENCY_FIELD) & 255, names, (a: Pinned<Vec<u16>>): Pinned<Vec<u16>> => {
    return a;
  });
}

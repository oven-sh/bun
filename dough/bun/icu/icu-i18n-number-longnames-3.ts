// Made by tools/from-rust/bun.sh.
import { load16, subarray, wrapI64 } from "dough";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, filled, pinned, vecCopied } from "../rust/vec.ts";
import { COUNT } from "./constants.ts";
import { NUMBER_LONGNAMES_OTHER, NUMBER_LONGNAMES_PER } from "./constants-2.ts";
import {
  UMEASURE_PREFIX_ONE,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INPUT_TOO_LONG_ERROR,
  U_INTERNAL_PROGRAM_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_UNSUPPORTED_ERROR,
} from "./constants-3.ts";
import { MeasureUnitImpl, NumberLongnamesNamesKind } from "./records-7.ts";
import type { NumberLongnamesNames } from "./records-7.ts";
import { Placeholder, PluralForm } from "./records-8.ts";
import { SimpleFormatter, SingleUnitImpl, SmallChars } from "./records-9.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode, Units } from "./records-11.ts";
import { BYTES_CASE } from "./literals.ts";
import { BYTES_PLURAL, BYTES_POWER, BYTES_TIMES } from "./literals-2.ts";
import { ARG0, CREATE_INSTANCE_TABLE } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { BUILT_IN_KEYS } from "./tables-4.ts";
import { BYTES_VIEW_EMPTY_U162 } from "./tables-6.ts";
import { charstrDecimal, smallCharsAdd, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { packedStrsAt_2393915 } from "./icu-common-packed-strs.ts";
import { tryConcat_U16 } from "./model-bun-icu-common.ts";
import { pluralFormFromKeyword } from "./icu-i18n-standardplural.ts";
import { hasSubtype } from "./icu-i18n-measunit.ts";
import { simpleFormatterApplyPatternMinMaxArguments, simpleFormatterFormatUnlessTooLong } from "./icu-common-simpleformatter.ts";
import { measureUnitImplSerialize } from "./icu-i18n-measunit-extra-2.ts";
import { optionSoftSome_MutVecU16, optionSoftSome_OptionBytesViewU162, optionSoftSome_OptionVecU16 } from "./icu-common-slice-ext.ts";
import { derivedComponentsLoad, extractCorePattern, unitsGetCompoundValue, unitsLoad } from "./icu-i18n-number-longnames.ts";
import { unitsCombineLowercasing, unitsGetGender, unitsGetPowerData, unitsGetPrefixPattern } from "./icu-i18n-number-longnames-2.ts";

/** `product` has no negative power. ICU4C: number_longnames.cpp, LongNameHandler::processPatternTimes */
export function unitsProcessPatternTimes(
  units: Units,
  product: Pinned<MeasureUnitImpl>,
  case_: Bytes,
  components: Pinned<UResourceBundle> | ThrownUErrorCode,
): NumberLongnamesNames {
  "use cold";
  measureUnitImplSerialize(product);
  if (product.identifier.length === 0) {
    return { kind: NumberLongnamesNamesKind.Empty };
  }
  let found: Bytes | null = null;
  for (let i = 0; i < 238; i++) {
    const item: Bytes = packedStrsAt_2393915(BUILT_IN_KEYS, i);
    if (hasSubtype(item, product.identifier.bytes())) {
      found = item;
      break;
    }
  }
  const result: Bytes | null = found;
  if (result !== null) {
    const x: Lasting<(Bytes | null)[]> = unitsLoad(units, result, case_);
    return { kind: NumberLongnamesNamesKind.BuiltIn, value: x };
  }
  const all = pinned(unitsGetCompoundValue(units, BYTES_TIMES));
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, all.all(), 2, 2);
  const patterns: Lasting<(Pinned<Vec<u16>> | null)[]> = [null, null, null, null, null, null, null, null];
  const value = pinned(new Vec<u16>());
  if (NUMBER_LONGNAMES_OTHER < 8) patterns[NUMBER_LONGNAMES_OTHER] = value;
  const placeholders: Lasting<Placeholder[]> = filled<Placeholder>(8, Placeholder.Empty);
  let joiner: u16 | null = null as u16 | null;
  let result2: [Bytes | null, Bytes | null];
  try {
    result2 = derivedComponentsLoad(components, BYTES_PLURAL, BYTES_TIMES);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = [null, null];
  }
  const value2 = result2[0];
  let x: Bytes;
  if (value2 !== null) {
    const to = Math.trunc(value2.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units2: Bytes = value2.subarray(0, to2 * 2);
      x3 = units2;
    } else {
      x3 = listed([]);
    }
    x = x3;
  } else {
    x = BYTES_VIEW_EMPTY_U162;
  }
  const to = Math.trunc(x.length / 2);
  const all2 = "compound";
  let x3: Pinned<SmallChars> | null;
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
      const x5 = smallCharsReserveAppend(chars2, to2);
      for (let i = 0; i < to2; i++) {
        const item = load16(x, i * 2) & 255;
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
  const value3 = result2[1];
  let x4: Bytes;
  if (value3 !== null) {
    const to2 = Math.trunc(value3.length / 2);
    let x5: Bytes;
    if (to2 > 0) {
      const to3 = to2 - 1;
      const units2: Bytes = value3.subarray(0, to3 * 2);
      x5 = units2;
    } else {
      x5 = listed([]);
    }
    x4 = x5;
  } else {
    x4 = BYTES_VIEW_EMPTY_U162;
  }
  const to2 = Math.trunc(x4.length / 2);
  const all3 = "compound";
  let x5: Pinned<SmallChars> | null;
  if (!(to2 === 8 && allFrom(0, to2, i => load16(x4, i * 2) === all3.charCodeAt(i)))) {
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
  let result3: [Bytes | null, Bytes | null];
  try {
    result3 = derivedComponentsLoad(components, BYTES_CASE, BYTES_TIMES);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = [null, null];
  }
  const value4 = result3[0];
  let x6: Bytes;
  if (value4 !== null) {
    const to3 = Math.trunc(value4.length / 2);
    let x7: Bytes;
    if (to3 > 0) {
      const to4 = to3 - 1;
      const units2: Bytes = value4.subarray(0, to4 * 2);
      x7 = units2;
    } else {
      x7 = listed([]);
    }
    x6 = x7;
  } else {
    x6 = BYTES_VIEW_EMPTY_U162;
  }
  const to3 = Math.trunc(x6.length / 2);
  const all4 = "compound";
  let x7: Pinned<SmallChars> | null;
  if (!(to3 === 8 && allFrom(0, to3, i => load16(x6, i * 2) === all4.charCodeAt(i)))) {
    let result4: Pinned<SmallChars>;
    try {
      const to4 = Math.trunc(x6.length / 2);
      const chars2 = pinned(smallCharsDefault());
      if (
        !allFrom(0, to4, i => {
          const c = load16(x6, i * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (smallCharsDeref(chars2).length + to4 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x9 = smallCharsReserveAppend(chars2, to4);
      for (let i = 0; i < to4; i++) {
        const item = load16(x6, i * 2) & 255;
        smallCharsAdd(chars2, item);
      }
      result4 = chars2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = pinned(smallCharsDefault());
    }
    x7 = result4;
  } else {
    x7 = null;
  }
  const value5 = result3[1];
  let x8: Bytes;
  if (value5 !== null) {
    const to4 = Math.trunc(value5.length / 2);
    let x9: Bytes;
    if (to4 > 0) {
      const to5 = to4 - 1;
      const units2: Bytes = value5.subarray(0, to5 * 2);
      x9 = units2;
    } else {
      x9 = listed([]);
    }
    x8 = x9;
  } else {
    x8 = BYTES_VIEW_EMPTY_U162;
  }
  const to4 = Math.trunc(x8.length / 2);
  const all5 = "compound";
  let x9: Pinned<SmallChars> | null;
  if (!(to4 === 8 && allFrom(0, to4, i => load16(x8, i * 2) === all5.charCodeAt(i)))) {
    let result4: Pinned<SmallChars>;
    try {
      const to5 = Math.trunc(x8.length / 2);
      const chars2 = pinned(smallCharsDefault());
      if (
        !allFrom(0, to5, i => {
          const c = load16(x8, i * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (smallCharsDeref(chars2).length + to5 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x11 = smallCharsReserveAppend(chars2, to5);
      for (let i = 0; i < to5; i++) {
        const item = load16(x8, i * 2) & 255;
        smallCharsAdd(chars2, item);
      }
      result4 = chars2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = pinned(smallCharsDefault());
    }
    x9 = result4;
  } else {
    x9 = null;
  }
  let result4: [Bytes | null, Bytes | null];
  try {
    result4 = derivedComponentsLoad(components, BYTES_CASE, BYTES_POWER);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result4 = [null, null];
  }
  const value6 = result4[0];
  let x10: Bytes;
  if (value6 !== null) {
    const to5 = Math.trunc(value6.length / 2);
    let x11: Bytes;
    if (to5 > 0) {
      const to6 = to5 - 1;
      const units2: Bytes = value6.subarray(0, to6 * 2);
      x11 = units2;
    } else {
      x11 = listed([]);
    }
    x10 = x11;
  } else {
    x10 = BYTES_VIEW_EMPTY_U162;
  }
  const to5 = Math.trunc(x10.length / 2);
  const all6 = "compound";
  let x11: Pinned<SmallChars> | null;
  if (!(to5 === 8 && allFrom(0, to5, i => load16(x10, i * 2) === all6.charCodeAt(i)))) {
    let result5: Pinned<SmallChars>;
    try {
      const to6 = Math.trunc(x10.length / 2);
      const chars2 = pinned(smallCharsDefault());
      if (
        !allFrom(0, to6, i => {
          const c = load16(x10, i * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (smallCharsDeref(chars2).length + to6 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x13 = smallCharsReserveAppend(chars2, to6);
      for (let i = 0; i < to6; i++) {
        const item = load16(x10, i * 2) & 255;
        smallCharsAdd(chars2, item);
      }
      result5 = chars2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result5 = pinned(smallCharsDefault());
    }
    x11 = result5;
  } else {
    x11 = null;
  }
  const value7 = result4[1];
  let x12: Bytes;
  if (value7 !== null) {
    const to6 = Math.trunc(value7.length / 2);
    let x13: Bytes;
    if (to6 > 0) {
      const to7 = to6 - 1;
      const units2: Bytes = value7.subarray(0, to7 * 2);
      x13 = units2;
    } else {
      x13 = listed([]);
    }
    x12 = x13;
  } else {
    x12 = BYTES_VIEW_EMPTY_U162;
  }
  const to6 = Math.trunc(x12.length / 2);
  const all7 = "compound";
  let x13: Pinned<SmallChars> | null;
  if (!(to6 === 8 && allFrom(0, to6, i => load16(x12, i * 2) === all7.charCodeAt(i)))) {
    let result5: Pinned<SmallChars>;
    try {
      const to7 = Math.trunc(x12.length / 2);
      const chars2 = pinned(smallCharsDefault());
      if (
        !allFrom(0, to7, i => {
          const c = load16(x12, i * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (smallCharsDeref(chars2).length + to7 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x15 = smallCharsReserveAppend(chars2, to7);
      for (let i = 0; i < to7; i++) {
        const item = load16(x12, i * 2) & 255;
        smallCharsAdd(chars2, item);
      }
      result5 = chars2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result5 = pinned(smallCharsDefault());
    }
    x13 = result5;
  } else {
    x13 = null;
  }
  let restPlural: Bytes = NOTHING;
  let restCase: Bytes = case_;
  const all8: Lasting<SingleUnitImpl[]> = product.singleUnits.all();
  let parts: Lasting<SingleUnitImpl[]> = all8;
  for (;;) {
    const left: Lasting<SingleUnitImpl[]> = parts;
    if (left.length > 0) parts = subarray(left, 1);
    if (!(left.length > 0)) break;
    const part = left[0];
    let x14: Bytes;
    if (x3 !== null) {
      const text: Bytes = smallCharsDeref(x3);
      let count = 0;
      for (const item of text) {
        if (item === 0) break;
        count++;
      }
      let x15: Bytes;
      if (count <= text.length) {
        const value8: Bytes = cut(text, 0, count);
        x15 = value8;
      } else {
        x15 = NOTHING;
      }
      x14 = x15;
    } else {
      x14 = restPlural;
    }
    let x15: Bytes;
    if (x5 !== null) {
      const text: Bytes = smallCharsDeref(x5);
      let count = 0;
      for (const item of text) {
        if (item === 0) break;
        count++;
      }
      let x16: Bytes;
      if (count <= text.length) {
        const value8: Bytes = cut(text, 0, count);
        x16 = value8;
      } else {
        x16 = NOTHING;
      }
      x15 = x16;
    } else {
      x15 = restPlural;
    }
    let x16: Bytes;
    if (x7 !== null) {
      const text: Bytes = smallCharsDeref(x7);
      let count = 0;
      for (const item of text) {
        if (item === 0) break;
        count++;
      }
      let x17: Bytes;
      if (count <= text.length) {
        const value8: Bytes = cut(text, 0, count);
        x17 = value8;
      } else {
        x17 = NOTHING;
      }
      x16 = x17;
    } else {
      x16 = restCase;
    }
    let x17: Bytes;
    if (x9 !== null) {
      const text: Bytes = smallCharsDeref(x9);
      let count = 0;
      for (const item of text) {
        if (item === 0) break;
        count++;
      }
      let x18: Bytes;
      if (count <= text.length) {
        const value8: Bytes = cut(text, 0, count);
        x18 = value8;
      } else {
        x18 = NOTHING;
      }
      x17 = x18;
    } else {
      x17 = restCase;
    }
    let pluralCategory: Bytes;
    let case2: Bytes;
    const left2: Lasting<SingleUnitImpl[]> = parts;
    if (left2.length > 0) {
      pluralCategory = x14;
      case2 = x16;
    } else {
      pluralCategory = x15;
      case2 = x17;
    }
    let case3: Bytes = case2;
    restPlural = x15 as Bytes;
    restCase = x17 as Bytes;
    let found2: Bytes | null = null;
    for (let i = 0; i < 238; i++) {
      const item: Bytes = packedStrsAt_2393915(BUILT_IN_KEYS, i);
      if (hasSubtype(item, part.simpleUnit.id)) {
        found2 = item;
        break;
      }
    }
    const result5: Bytes | null = found2;
    if (result5 === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
    const hasPrefix2 = part.unitPrefix !== UMEASURE_PREFIX_ONE;
    const power = part.dimensionality;
    const gender: Bytes = unitsGetGender(units, result5);
    const powerData: Lasting<(Bytes | null)[]> = [null, null, null, null, null, null, null, null, null];
    let powerData2: Lasting<(Bytes | null)[]> = powerData as Lasting<(Bytes | null)[]>;
    if (power !== 1) {
      powerData2 = unitsGetPowerData(units, power, gender, case3);
      let x18: Bytes;
      if (x11 !== null) {
        const text: Bytes = smallCharsDeref(x11);
        let count = 0;
        for (const item of text) {
          if (item === 0) break;
          count++;
        }
        let x19: Bytes;
        if (count <= text.length) {
          const value8: Bytes = cut(text, 0, count);
          x19 = value8;
        } else {
          x19 = NOTHING;
        }
        x18 = x19;
      } else {
        x18 = case3;
      }
      let x19: Bytes;
      if (x13 !== null) {
        const text: Bytes = smallCharsDeref(x13);
        let count = 0;
        for (const item of text) {
          if (item === 0) break;
          count++;
        }
        let x20: Bytes;
        if (count <= text.length) {
          const value8: Bytes = cut(text, 0, count);
          x20 = value8;
        } else {
          x20 = NOTHING;
        }
        x19 = x20;
      } else {
        x19 = case3;
      }
      case3 = x18 as Bytes;
    }
    const prefixPattern = hasPrefix2 ? pinned(unitsGetPrefixPattern(units, part)) : pinned(new Vec<u16>());
    const data: Lasting<(Bytes | null)[]> = unitsLoad(units, result5, case3);
    for (let form = 0; form < COUNT; form++) {
      const x19: Pinned<Vec<u16>> | null | undefined = optionSoftSome_OptionVecU16(form < 8 ? patterns[form] : undefined);
      let holds: boolean = x19 !== undefined && x19 === null;
      if (holds) {
        let x18: Bytes | null;
        if (form < 9) {
          const value8 = data[form];
          x18 = value8;
        } else {
          x18 = null;
        }
        holds = x18 === null;
      }
      if (holds) continue;
      let plural: usize;
      if (pluralCategory.length === 0) {
        plural = form;
      } else {
        let x18: usize;
        if (isText(pluralCategory, "per")) {
          x18 = NUMBER_LONGNAMES_PER;
        } else {
          const x20: PluralForm | null = pluralFormFromKeyword(pluralCategory);
          if (x20 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
          x18 = x20;
        }
        plural = x18;
      }
      const text = (index: usize): Bytes | null => {
        const x20: Bytes | null | undefined = optionSoftSome_OptionBytesViewU162(index < 9 ? data[index] : undefined);
        if (x20 === undefined) return null;
        return x20;
      };
      const x20: Bytes | null = text(plural);
      const x21: Bytes | null = x20 !== null ? x20 : text(NUMBER_LONGNAMES_OTHER);
      if (x21 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
      const to7 = Math.trunc(x21.length / 2);
      const all9 = pinned(new Vec<u16>());
      all9.reserve(0 + to7);
      for (let i = 0; i < to7; i++) {
        all9.push(load16(x21, i * 2));
      }
      const x18: [Lasting<u16[]>, Placeholder, u16 | null] = extractCorePattern(all9.all());
      const coreUnit: Lasting<u16[]> = x18[0];
      const placeholder = x18[1];
      const partJoiner: u16 | null = x18[2];
      if (placeholder === Placeholder.Middle) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
      let x22: Placeholder;
      if (form < 8) {
        const value8 = placeholders[form];
        x22 = value8;
      } else {
        x22 = Placeholder.Empty;
      }
      if ((x22 as Placeholder) === Placeholder.Empty) {
        if (form < 8) placeholders[form] = placeholder as Placeholder;
        joiner = partJoiner;
      }
      let coreUnit2: Pinned<Vec<u16>> = pinned(vecCopied<u16>(coreUnit));
      if (hasPrefix2) coreUnit2 = pinned(unitsCombineLowercasing(units, prefixPattern.all(), coreUnit2.all()));
      if (power !== 1) {
        const text2 = (index: usize): Bytes | null => {
          const x24: Bytes | null | undefined = optionSoftSome_OptionBytesViewU162(index < 9 ? powerData2[index] : undefined);
          if (x24 === undefined) return null;
          return x24;
        };
        const x24: Bytes | null = text2(plural);
        const x25: Bytes | null = x24 !== null ? x24 : text2(NUMBER_LONGNAMES_OTHER);
        if (x25 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
        const to8 = Math.trunc(x25.length / 2);
        const all10 = pinned(new Vec<u16>());
        all10.reserve(0 + to8);
        for (let i = 0; i < to8; i++) {
          all10.push(load16(x25, i * 2));
        }
        coreUnit2 = pinned(unitsCombineLowercasing(units, all10.all(), coreUnit2.all()));
      }
      let result6: Lasting<u16[]> | null;
      try {
        const text2 = (index: usize): Pinned<Vec<u16>> | null => {
          const x24: Pinned<Vec<u16>> | null | undefined = optionSoftSome_OptionVecU16(index < 8 ? patterns[index] : undefined);
          if (x24 === undefined) return null;
          return x24;
        };
        const x24: Pinned<Vec<u16>> | null = text2(form);
        const x25: Pinned<Vec<u16>> | null = x24 !== null ? x24 : text2(NUMBER_LONGNAMES_OTHER);
        if (x25 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
        result6 = x25.all();
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result6 = null;
      }
      let x23: Lasting<u16[]>;
      if (result6 !== null) {
        const value8: Lasting<u16[]> = result6 as Lasting<u16[]>;
        x23 = value8;
      } else {
        x23 = [];
      }
      let result7: Pinned<Vec<u16>>;
      if (x23.length === 0) {
        result7 = coreUnit2;
      } else {
        const x24: Pinned<Vec<u16>> | null = simpleFormatterFormatUnlessTooLong(formatter, [x23, coreUnit2.all()]);
        if (x24 === null) throw new ThrownUErrorCode(U_INPUT_TOO_LONG_ERROR);
        result7 = x24;
      }
      if (form < 8) patterns[form] = result7;
    }
  }
  if (product.constantDenominator !== 0n) {
    const digits = pinned(charstrDecimal(wrapI64(product.constantDenominator)));
    let x14: Bytes;
    if (digits.length <= 20) {
      const value8: Bytes = cut(digits.units, 0, digits.length);
      x14 = value8;
    } else {
      x14 = NOTHING;
    }
    const all9 = pinned(new Vec<u16>());
    all9.reserve(0 + x14.length);
    for (const item of x14) {
      all9.push(item);
    }
    let found2: Pinned<Vec<u16>> | null = null;
    for (let i = 0; i < 8; i++) {
      const item: Pinned<Vec<u16>> | null = patterns[i];
      if (item === null) continue;
      found2 = item;
      break;
    }
    const result5: Pinned<Vec<u16>> | null = found2;
    const first: Pinned<Vec<u16>> | null = optionSoftSome_MutVecU16(result5);
    if (first !== null) {
      let x15: Pinned<Vec<u16>>;
      if (first.length === 0) {
        x15 = all9;
      } else {
        const x16: Pinned<Vec<u16>> | null = simpleFormatterFormatUnlessTooLong(formatter, [all9.all(), first.all()]);
        if (x16 === null) throw new ThrownUErrorCode(U_INPUT_TOO_LONG_ERROR);
        x15 = x16;
      }
      first.become(x15);
    }
  }
  for (let i = 0; i < 8; i++) {
    const placeholder = placeholders[i];
    const core = patterns[i];
    const x14 = placeholder as Placeholder;
    if (core !== null && x14 === Placeholder.Beginning) {
      const x15: u16 | null = joiner;
      const all9: Lasting<u16[]> = x15 !== null ? [x15] : [];
      core.become(tryConcat_U16([CREATE_INSTANCE_TABLE, all9, core.all()]));
    } else if (core !== null && x14 === Placeholder.End) {
      const x15: u16 | null = joiner;
      const all9: Lasting<u16[]> = x15 !== null ? [x15] : [];
      const all10: Lasting<u16[]> = [ARG0[0], ARG0[1], ARG0[2]];
      core.add(all9);
      for (const item of [ARG0[0], ARG0[1], ARG0[2]] as const) {
        core.push(item);
      }
    }
  }
  return { kind: NumberLongnamesNamesKind.Composed, value: patterns.slice() };
}

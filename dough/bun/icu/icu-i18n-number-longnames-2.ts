// Made by tools/from-rust/bun.sh.
import { i64, load16 } from "dough";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed, stripSuffix } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { NUMBER_LONGNAMES_PER } from "./constants-2.ts";
import {
  UMEASURE_PREFIX_INTERNAL_ONE_BIN,
  UMEASURE_PREFIX_ONE,
  URES_ALIAS,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INPUT_TOO_LONG_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { PluralForm, ResourceValue } from "./records-8.ts";
import { SimpleFormatter, SingleUnitImpl, SmallChars } from "./records-9.ts";
import { UcaseKind, UcaseMapping } from "./records-10.ts";
import { ThrownUErrorCode, UnitWidth, Units } from "./records-11.ts";
import { BYTES_, BYTES_2F_GENDER, BYTES_COMPOUND_2F_POWER } from "./literals.ts";
import { BYTES_NEUTER, BYTES_NOMINATIVE, BYTES_P, BYTES_UNITS_2F } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { GENDERS } from "./tables-5.ts";
import { FnAsResourceSink } from "./behind.ts";
import {
  charstrDecimal,
  smallCharsAdd,
  smallCharsAddAll,
  smallCharsDefault,
  smallCharsDeref,
  smallCharsReserveAppend,
} from "./icu-common-charstr.ts";
import { ustrcaseMap } from "./icu-common-ustrcase.ts";
import { pluralFormFromKeyword } from "./icu-i18n-standardplural.ts";
import { localeGetBaseName } from "./icu-common-locid.ts";
import { simpleFormatterApplyPatternMinMaxArguments, simpleFormatterFormatUnlessTooLong } from "./icu-common-simpleformatter.ts";
import { putAliasTarget, uResourceBundleGetStringByKeyWithFallback, uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { unitsGetCompoundValue } from "./icu-i18n-number-longnames.ts";
import { caseLocaleOf } from "./icu-common-ucase.ts";

/** Returns one of `GENDERS`, or else an empty text. */
export function unitsGetGender(units: Units, unit: Bytes): Bytes {
  const x: Bytes | null = stripSuffix(unit, "-person");
  const key = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const all: Lasting<Bytes[]> = [BYTES_UNITS_2F, x !== null && x.length !== 0 ? x : unit, BYTES_2F_GENDER];
  for (const item of all) {
    smallCharsAddAll(key, item);
  }
  let result: Pinned<SmallChars>;
  try {
    const x2: Bytes = uResourceBundleGetStringByKeyWithFallback(units.bundle, smallCharsDeref(key));
    const to = Math.trunc(x2.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units2: Bytes = x2.subarray(0, to2 * 2);
      x3 = units2;
    } else {
      x3 = listed([]);
    }
    const to2 = Math.trunc(x3.length / 2);
    const chars2 = pinned(smallCharsDefault());
    if (
      !allFrom(0, to2, i => {
        const c = load16(x3, i * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(chars2).length + to2 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x5 = smallCharsReserveAppend(chars2, to2);
    for (let i = 0; i < to2; i++) {
      const item = load16(x3, i * 2) & 255;
      smallCharsAdd(chars2, item);
    }
    result = chars2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = pinned(smallCharsDefault());
  }
  let found: Bytes | null = null;
  for (const item of GENDERS) {
    const result2: Bytes = smallCharsDeref(result);
    let count = 0;
    for (const item2 of result2) {
      if (item2 === 0) break;
      count++;
    }
    let x2: Bytes;
    if (count <= result2.length) {
      const value: Bytes = cut(result2, 0, count);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    if (isSame(item, x2)) {
      found = item;
      break;
    }
  }
  const result2: Bytes | null = found;
  return result2 ?? NOTHING;
}

/** Returns patterns such as "{0} squared". ICU4C: number_longnames.cpp, getInflectedMeasureData */
export function unitsGetPowerData(units: Units, power: i32, gender: Bytes, case_: Bytes): Lasting<(Bytes | null)[]> {
  const result = pinned(charstrDecimal(i64(power)));
  let x: Bytes;
  if (result.length <= 20) {
    const value: Bytes = cut(result.units, 0, result.length);
    x = value;
  } else {
    x = NOTHING;
  }
  const key = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const all: Lasting<Bytes[]> = [units.table, BYTES_COMPOUND_2F_POWER, x];
  for (const item of all) {
    smallCharsAddAll(key, item);
  }
  const data: Lasting<(Bytes | null)[]> = [null, null, null, null, null, null, null, null, null];
  let result2: true | ThrownUErrorCode;
  try {
    const sink = (key2: Bytes, value: ResourceValue): void => {
      let x2: usize;
      if (isText(key2, "per")) {
        x2 = NUMBER_LONGNAMES_PER;
      } else {
        const x3: PluralForm | null = pluralFormFromKeyword(key2);
        if (x3 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        x2 = x3;
      }
      const x22: usize = x2;
      const self: One<Bytes | null> | null = x22 < 9 ? oneOf<Bytes | null>(data, x22) : null;
      if (!(self !== null && !(self[0] !== null))) return;
      const genders = resourceValueGetTable(value);
      const all2: Lasting<Bytes[]> = [gender, BYTES_NEUTER, BYTES_];
      const from = gender.length === 0 ? 2 : 0;
      for (let i = from; i < 3; i++) {
        const item: ResourceValue | null = resourceTableGet(genders, all2[i]);
        if (item === null) continue;
        const cases = resourceValueGetTable(item);
        const all3: Lasting<Bytes[]> = [case_, BYTES_NOMINATIVE, BYTES_];
        const from2 = case_.length === 0 ? 2 : 0;
        let found: ResourceValue | null = null;
        for (let i2 = from2; i2 < 3; i2++) {
          const x3: ResourceValue | null = resourceTableGet(cases, all3[i2]);
          if (x3 !== null) {
            found = x3;
            break;
          }
        }
        const result3: ResourceValue | null = found;
        if (result3 !== null) {
          let result4: Bytes | ThrownUErrorCode;
          try {
            const x3: Bytes | null = resGetDataString(result3.entry.data, result3.res);
            if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
            const to = Math.trunc(x3.length / 2);
            let x4: Bytes;
            if (to > 0) {
              const to2 = to - 1;
              const units2: Bytes = x3.subarray(0, to2 * 2);
              x4 = units2;
            } else {
              x4 = listed([]);
            }
            const x42: Bytes = x4;
            result4 = x42;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result4 = e;
          }
          const result42: Bytes | ThrownUErrorCode = result4;
          let result5: Bytes;
          try {
            if (result42 instanceof ThrownUErrorCode) throw result42;
            result5 = result42;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result5 = listed([]);
          }
          const result52: Bytes = result5;
          self[0] = result52;
          if (result42 instanceof ThrownUErrorCode) throw result42;
          return;
        }
      }
    };
    const putChildren = (table: ResourceValue): void => {
      const self = resourceValueGetTable(table);
      const origin = self.origin;
      const keys = self.keys;
      const items = self.items;
      const length = items.second;
      for (let i = 0; i < length; i++) {
        const key2: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
        const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
        const value2: usize | null = indexOfChar(key2, 0);
        const to = value2 !== null ? value2 : 0;
        let x2: Bytes;
        if (to <= key2.length) {
          const value3: Bytes = cut(key2, 0, to);
          x2 = value3;
        } else {
          x2 = NOTHING;
        }
        const x22: Bytes = x2;
        if (value.res >>> 28 === URES_ALIAS) {
          putAliasTarget(value, (target: ResourceValue): void => {
            sink(x22, target);
          });
        } else {
          sink(x22, value);
        }
      }
    };
    uresGetAllItemsWithFallback(units.bundle, smallCharsDeref(key), new FnAsResourceSink(putChildren));
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  if (units.width === UnitWidth.Short) {
    if (result2 instanceof ThrownUErrorCode) throw result2;
  }
  return data.slice();
}

/** Returns a pattern such as "kilo{0}". */
export function unitsGetPrefixPattern(units: Units, unit: SingleUnitImpl): Vec<u16> {
  const base = pinned(charstrDecimal(i64(unit.unitPrefix < 0 ? 0x400 : 10)));
  const power = pinned(
    charstrDecimal(
      i64(unit.unitPrefix < 0 ? (unit.unitPrefix - UMEASURE_PREFIX_INTERNAL_ONE_BIN) | 0 : (unit.unitPrefix - UMEASURE_PREFIX_ONE) | 0),
    ),
  );
  let x: Bytes;
  if (base.length <= 20) {
    const value: Bytes = cut(base.units, 0, base.length);
    x = value;
  } else {
    x = NOTHING;
  }
  let x2: Bytes;
  if (power.length <= 20) {
    const value: Bytes = cut(power.units, 0, power.length);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const key = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  for (const item of [x, BYTES_P, x2] as const) {
    smallCharsAddAll(key, item);
  }
  return unitsGetCompoundValue(units, smallCharsDeref(key));
}

/** Combines "kilo{0}" and "Meter" into "kilometer". */
export function unitsCombineLowercasing(units: Units, pattern: Lasting<u16[]>, coreUnit: Lasting<u16[]>): Vec<u16> {
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern, 1, 1);
  if (units.width !== UnitWidth.FullName) {
    const x: Pinned<Vec<u16>> | null = simpleFormatterFormatUnlessTooLong(formatter, [coreUnit]);
    if (x === null) throw new ThrownUErrorCode(U_INPUT_TOO_LONG_ERROR);
    return x.moved();
  }
  const mapping = new UcaseMapping(UcaseKind.Lower, caseLocaleOf(localeGetBaseName(units.locale)));
  const count = ustrcaseMap(mapping, coreUnit, []);
  const all = pinned(new Vec<u16>());
  all.resize(count, 0);
  ustrcaseMap(mapping, coreUnit, all.all());
  const x: Pinned<Vec<u16>> | null = simpleFormatterFormatUnlessTooLong(formatter, [all.all()]);
  if (x === null) throw new ThrownUErrorCode(U_INPUT_TOO_LONG_ERROR);
  return x.moved();
}

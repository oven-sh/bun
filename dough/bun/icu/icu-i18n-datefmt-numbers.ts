// Made by tools/from-rust/bun.sh.
import { i64, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { filled, pinned } from "../rust/vec.ts";
import { saturatingPowU32 } from "../rust/rare.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { DynTextBuf } from "./abstract.ts";
import { DateNumberFormatKind } from "./records-2.ts";
import type { DateNumberFormat } from "./records-2.ts";
import { DecimalFormat, DecimalFormatProperties, DecimalFormatSymbols } from "./records-3.ts";
import { LocidStorageKind, MapEntryVecU8ResultArcSimpleNumbersUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcSimpleNumbersUErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcSimpleNumbersUErrorCode, MapVacantEntryVecU8ResultArcSimpleNumbersUErrorCode } from "./records-6.ts";
import { NumberFormatKind } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { RbnfNumberKind } from "./records-8.ts";
import { SimpleNumbers } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0 } from "./literals.ts";
import { SHARED_INSTANCES } from "./tables-3.ts";
import { TEN } from "./tables-5.ts";
import { BOGUS, ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE } from "./tables-6.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { formattedStringBuilderChars, newFormattedStringBuilder } from "./icu-i18n-formatted-string-builder.ts";
import { newSimpleNumberFormatter, simpleNumberFormatterHasBareDigits, simpleNumberFormatterWrite } from "./icu-i18n-number-simple.ts";
import { numberFormatForOneUser, numberFormatMakeInstance } from "./icu-i18n-numfmt.ts";
import { decimalFormatChanged, decimalFormatFormatInt64 } from "./icu-i18n-decimfmt.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { localeGetName, localeInit } from "./icu-common-locid.ts";
import { ruleBasedNumberFormatFormat } from "./icu-i18n-rbnf-4.ts";
import { localeCacheInsert_NumberFormat1000 } from "./model-bun-icu-i18n.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function newSimpleNumbers(locale: LocidStorage, symbols: Pinned<DecimalFormatSymbols>): SimpleNumbers {
  const formatter = pinned(newSimpleNumberFormatter(locale, symbols));
  const zero = symbols.digits[0];
  const zeroUnit: u16 | null = zero <= 0xffff ? zero : null;
  let x: u16 | null;
  if (zeroUnit !== null) {
    const end = (zero + 10) >>> 0;
    x = 10 === Math.max(end - zero, 0) && allFrom(0, 10, i => symbols.digits[i] === zero + i) ? zeroUnit : null;
  } else {
    x = null;
  }
  return new SimpleNumbers(formatter.moved(), x !== null && x <= 65526 && simpleNumberFormatterHasBareDigits(formatter) ? x : null);
}

export function simpleNumbersFormat(
  simpleNumbers: Pinned<SimpleNumbers>,
  out: DynTextBuf,
  value: i32,
  minDigits: usize,
  maxDigits: usize,
): void {
  const zero = simpleNumbers.zero;
  if (zero !== null && value >= 0) {
    writeDigits(out, zero, value, minDigits, maxDigits);
    return;
  }
  const min = Math.min(minDigits, 0x7fffffff);
  const max = Math.min(maxDigits, 0x7fffffff);
  const text = pinned(newFormattedStringBuilder());
  let result: true | ThrownUErrorCode;
  try {
    simpleNumberFormatterWrite(simpleNumbers.formatter, value, min, max, text);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    out.addAll(formattedStringBuilderChars(text));
    return;
  }
}

/** Fast path: appends the digits that `SimpleNumberFormatter` would produce. */
export function writeDigits(out: DynTextBuf, zero: u16, value: u32, minDigits: usize, maxDigits: usize): void {
  const units: Lasting<u16[]> = filled<u16>(10, 0);
  let count: usize = 0 as usize;
  if (maxDigits < 10) value %= saturatingPowU32(TEN, maxDigits >>> 0);
  const minDigits2 = Math.min(minDigits, maxDigits);
  for (let i = 10 - 1; i >= 0; i--) {
    if (value === 0 && count >= minDigits2) break;
    units[i] = (zero + (value % 10)) & 0xffff;
    value = 0 + Math.trunc(value / 10);
    count++;
  }
  const from = 10 - count;
  let x: Lasting<u16[]>;
  if (from <= 10) {
    const value2: Lasting<u16[]> = subarray(units, from, 10);
    x = value2;
  } else {
    x = [];
  }
  if (x.length === 1) {
    const unit = x[0];
    out.add(unit);
    return;
  }
  const all: Lasting<u16[]> = x;
  out.addAll(all);
}

export function dateNumberFormatForLocale(locale: LocidStorage): DateNumberFormat {
  const name: Bytes = localeGetName(locale);
  const make = (): NumberFormat => {
    let x2: LocidStorage;
    if (name.length > STRING_LIMIT) {
      x2 = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x3: LocidStorage | null = localeInit(cstringSplitOnce(name, 0)[0]);
      x2 = x3 !== null ? x3 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    const x22: LocidStorage = x2;
    return numberFormatMakeInstance(x22, true);
  };
  let state: u32 = 0;
  const all = name.length === 0 ? BYTES_0 : name;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x2: usize | null = placesFind_Fn(SHARED_INSTANCES.places, u64(state), (i: usize): boolean =>
    isSame(name.length === 0 ? BYTES_0 : name, SHARED_INSTANCES.keys.room[i].bytes()),
  );
  let x3: NumberFormat;
  if (x2 !== null) {
    const result = SHARED_INSTANCES.values.room[x2];
    if (result instanceof ThrownUErrorCode) throw result;
    x3 = result;
  } else {
    let result: NumberFormat | ThrownUErrorCode;
    try {
      const x4: NumberFormat = make();
      result = x4;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: NumberFormat | ThrownUErrorCode = result;
    x3 = localeCacheInsert_NumberFormat1000(SHARED_INSTANCES, name, result2);
  }
  const x = x3 as NumberFormat;
  if (x.kind === NumberFormatKind.Decimal) {
    const decimal = x.value;
    const symbols = decimal.symbols;
    const create = (): Pinned<SimpleNumbers> => {
      let result: Pinned<SimpleNumbers> | ThrownUErrorCode;
      try {
        result = pinned(newSimpleNumbers(locale, symbols));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: Pinned<SimpleNumbers> | ThrownUErrorCode = result;
      let x4: Pinned<SimpleNumbers>;
      if (!(result2 instanceof ThrownUErrorCode)) {
        const value = result2 as Pinned<SimpleNumbers>;
        x4 = value;
      } else {
        const code = result2.error;
        throw new ThrownUErrorCode(code);
      }
      const x42: Pinned<SimpleNumbers> = x4;
      return x42;
    };
    const result: Bytes = localeGetName(locale);
    let state2: u32 = 0;
    const all2 = result.length === 0 ? BYTES_0 : result;
    state2 = Math.imul((state2 ^ all2.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, all2);
    state2 = lent2.value;
    const x4: usize | null = placesFind_Fn(ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.places, u64(state2), (i: usize): boolean =>
      isSame(result.length === 0 ? BYTES_0 : result, ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.keys.room[i].bytes()),
    );
    let x5: Pinned<SimpleNumbers>;
    if (x4 !== null) {
      const result2 = ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.values.room[x4];
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x5 = result2;
    } else {
      const result2: Pinned<SimpleNumbers> | ThrownUErrorCode = create();
      if (ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.keys.length >= 100) {
        placesClear(ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.places);
        ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.keys.length = 0;
        ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.values.length = 0;
      }
      const key = pinned(Buf.of(result.length === 0 ? BYTES_0 : result));
      let state3: u32 = 0;
      state3 = Math.imul((state3 ^ key.length) >>> 0, 0x1000193) >>> 0;
      const lent3 = new Ref<u32>(state3);
      oneShotHasherWrite(lent3, key.bytes());
      state3 = lent3.value;
      const hash: u64 = u64(state3);
      const at: usize | null = placesFind_Fn(ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.places, hash, (i: usize): boolean =>
        isSame(ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE.value.keys.room[i].bytes(), key.bytes()),
      );
      const x8: MapEntryVecU8ResultArcSimpleNumbersUErrorCode =
        at !== null
          ? {
              kind: MapEntryVecU8ResultArcSimpleNumbersUErrorCodeKind.Occupied,
              value: new MapOccupiedEntryVecU8ResultArcSimpleNumbersUErrorCode(ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE, at),
            }
          : {
              kind: MapEntryVecU8ResultArcSimpleNumbersUErrorCodeKind.Vacant,
              value: new MapVacantEntryVecU8ResultArcSimpleNumbersUErrorCode(ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE, hash, key),
            };
      let x7: Pinned<SimpleNumbers> | ThrownUErrorCode | null;
      if (x8.kind === MapEntryVecU8ResultArcSimpleNumbersUErrorCodeKind.Occupied) {
        const it = x8.value;
        let result3: Pinned<SimpleNumbers> | ThrownUErrorCode;
        try {
          const to = it.map;
          const at6 = it.at;
          const old = to.value.values.room[at6];
          to.value.values.room[at6] = result2 as Pinned<SimpleNumbers> | ThrownUErrorCode;
          result3 = old;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        x7 = result3;
      } else {
        const it = x8.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        to.value.keys.push(it.key);
        to.value.values.push(result2);
        placesAdd(to.value.places, hash2);
        x7 = null;
      }
      const result3 = result2 as Pinned<SimpleNumbers> | ThrownUErrorCode;
      if (result3 instanceof ThrownUErrorCode) throw result3;
      x5 = result3;
    }
    return { kind: DateNumberFormatKind.Decimal, value: x5 };
  }
  const x4: NumberFormat = numberFormatForOneUser(x3, (a: Pinned<DecimalFormat>): Pinned<DecimalFormat> => {
    return pinned(decimalFormatChanged(a, (given: Pinned<DecimalFormatProperties>): void => {}));
  });
  return { kind: DateNumberFormatKind.Other, value: x4 };
}

export function dateNumberFormatForField(locale: LocidStorage): DateNumberFormat {
  const name: Bytes = localeGetName(locale);
  const make = (): NumberFormat => {
    let x2: LocidStorage;
    if (name.length > STRING_LIMIT) {
      x2 = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x3: LocidStorage | null = localeInit(cstringSplitOnce(name, 0)[0]);
      x2 = x3 !== null ? x3 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    const x22: LocidStorage = x2;
    return numberFormatMakeInstance(x22, true);
  };
  let state: u32 = 0;
  const all = name.length === 0 ? BYTES_0 : name;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x2: usize | null = placesFind_Fn(SHARED_INSTANCES.places, u64(state), (i: usize): boolean =>
    isSame(name.length === 0 ? BYTES_0 : name, SHARED_INSTANCES.keys.room[i].bytes()),
  );
  let x3: NumberFormat;
  if (x2 !== null) {
    const result = SHARED_INSTANCES.values.room[x2];
    if (result instanceof ThrownUErrorCode) throw result;
    x3 = result;
  } else {
    let result: NumberFormat | ThrownUErrorCode;
    try {
      const x4: NumberFormat = make();
      result = x4;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    x3 = localeCacheInsert_NumberFormat1000(SHARED_INSTANCES, name, result);
  }
  const x: NumberFormat = numberFormatForOneUser(x3, (a: Pinned<DecimalFormat>): Pinned<DecimalFormat> => {
    return pinned(decimalFormatChanged(a, (given: Pinned<DecimalFormatProperties>): void => {}));
  });
  return { kind: DateNumberFormatKind.Other, value: x };
}

/** Pads `value` to `min_digits` and appends its last `max_digits` digits. Rules ignore both. */
export function dateNumberFormatFormat(
  dateNumberFormat: DateNumberFormat,
  out: DynTextBuf,
  value: i32,
  minDigits: usize,
  maxDigits: usize,
): void {
  if (dateNumberFormat.kind === DateNumberFormatKind.Decimal) {
    const numbers = dateNumberFormat.value;
    simpleNumbersFormat(numbers, out, value, minDigits, maxDigits);
  } else {
    const format = dateNumberFormat.value;
    if (format.kind === NumberFormatKind.RuleBased) {
      const rules = format.value;
      ruleBasedNumberFormatFormat(rules, { kind: RbnfNumberKind.Int, value: i64(value) }, out);
    } else {
      const decimal = format.value;
      const minInt = Math.min(minDigits, 0x7fffffff);
      const maxInt = Math.min(maxDigits, 0x7fffffff);
      const copy_ = pinned(
        decimalFormatChanged(decimal, (properties: Pinned<DecimalFormatProperties>): void => {
          properties.groupingUsed = false as boolean;
          properties.decimalSeparatorAlwaysShown = false as boolean;
          if (0 !== properties.minimumFractionDigits) {
            if (properties.maximumFractionDigits >= 0) properties.maximumFractionDigits = Math.max(0, properties.maximumFractionDigits);
            properties.minimumFractionDigits = 0;
          }
          if (minInt !== properties.minimumIntegerDigits) {
            if (properties.maximumIntegerDigits >= 0) properties.maximumIntegerDigits = Math.max(minInt, properties.maximumIntegerDigits);
            properties.minimumIntegerDigits = minInt;
          }
          if (maxInt !== properties.maximumIntegerDigits) {
            if (properties.minimumIntegerDigits >= 0) properties.minimumIntegerDigits = Math.min(maxInt, properties.minimumIntegerDigits);
            properties.maximumIntegerDigits = maxInt;
          }
        }),
      );
      let result: true | ThrownUErrorCode;
      try {
        decimalFormatFormatInt64(copy_, i64(value), out);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
    }
  }
}

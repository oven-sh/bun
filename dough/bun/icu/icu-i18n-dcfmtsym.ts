// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame, isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed, zeros } from "../rust/buf.ts";
import { Vec, filled, madeTimes, pinned } from "../rust/vec.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { CodePoints, DcfmtsymSymbol } from "./records-2.ts";
import { DecimalFormatSymbols, Form } from "./records-3.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberingSystem, Opened } from "./records-7.ts";
import { ReprKind, ResourceValue } from "./records-8.ts";
import type { Repr } from "./records-8.ts";
import { SmallChars, Spacing } from "./records-9.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import {
  BYTES_20,
  BYTES_2F_SYMBOLS,
  BYTES_5B_3A_DIGIT_3A_5D,
  BYTES_5B_3A_LETTER_3A_5D,
  BYTES_CURRENCIES,
  BYTES_CURRENCY,
} from "./literals.ts";
import { BYTES_NUMBERELEMENTS, BYTES_NUMBERELEMENTS_2F, BYTES_NUMBERELEMENTS_2F_LATN_2F_SYMBOLS, BYTES_XXX } from "./literals-2.ts";
import { DEFAULT_SYMBOLS_AT_HAND } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { LATN, U_ICUDATA_CURR } from "./tables-3.ts";
import { NO_CURRENCY } from "./tables-5.ts";
import { BYTES_VIEW_EMPTY_U162, DATA_STRING_EMPTY } from "./tables-6.ts";
import { FnAsResourceSink, SmallCharsAsTextSink } from "./behind.ts";
import { put2 } from "./members.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { smallCharsAddAll, smallCharsDeref } from "./icu-common-charstr.ts";
import { numberingSystemCreateInstanceForLocale } from "./icu-i18n-numsys.ts";
import { smallUStringDeref, smallUStringSetToUnits_CopiedIterU16, smallUStringSetToUnits_MapIterU8s2Fn } from "./icu-common-unistr.ts";
import { icuCommonUlocUlocCanonicalize } from "./icu-common-uloc-2.ts";
import { ucurrForLocale } from "./icu-common-ucurr.ts";
import { localeGetName, localeSetKeywordValue } from "./icu-common-locid.ts";
import { decimalFormatSymbolsLoadSpacing } from "./icu-i18n-dcfmtsym-2.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByIndex,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByIndex,
} from "./icu-common-uresbund-3.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";

export function symbolOfKey(key: Bytes): DcfmtsymSymbol | null {
  let x: DcfmtsymSymbol;
  if (isText(key, "decimal")) {
    x = DcfmtsymSymbol.DecimalSeparator;
  } else if (isText(key, "group")) {
    x = DcfmtsymSymbol.GroupingSeparator;
  } else if (isText(key, "currencyDecimal")) {
    x = DcfmtsymSymbol.MonetarySeparator;
  } else if (isText(key, "currencyGroup")) {
    x = DcfmtsymSymbol.MonetaryGroupingSeparator;
  } else if (isText(key, "percentSign")) {
    x = DcfmtsymSymbol.PercentSign;
  } else if (isText(key, "minusSign")) {
    x = DcfmtsymSymbol.MinusSign;
  } else if (isText(key, "plusSign")) {
    x = DcfmtsymSymbol.PlusSign;
  } else if (isText(key, "approximatelySign")) {
    x = DcfmtsymSymbol.ApproximatelySign;
  } else if (isText(key, "exponential")) {
    x = DcfmtsymSymbol.Exponential;
  } else if (isText(key, "infinity")) {
    x = DcfmtsymSymbol.Infinity;
  } else if (isText(key, "nan")) {
    x = DcfmtsymSymbol.NaN;
  } else if (isText(key, "perMille")) {
    x = DcfmtsymSymbol.PerMilleSign;
  } else if (isText(key, "superscriptingExponent")) {
    x = DcfmtsymSymbol.ExponentMultiplication;
  } else {
    return null;
  }
  return x;
}

export function SPACING_EMPTY(): Pinned<Spacing> {
  return pinned(new Spacing(BYTES_VIEW_EMPTY_U162, BYTES_VIEW_EMPTY_U162, BYTES_VIEW_EMPTY_U162));
}

export function SPACING_DEFAULT(): Pinned<Spacing> {
  const all = utf16Bytes_20(BYTES_5B_3A_LETTER_3A_5D);
  const count = Math.trunc(20 / 2);
  const all2 = utf16Bytes_18(BYTES_5B_3A_DIGIT_3A_5D);
  const count2 = Math.trunc(18 / 2);
  const all3 = utf16Bytes_2(BYTES_20);
  const count3 = Math.trunc(2 / 2);
  return pinned(new Spacing(all.subarray(0, count * 2), all2.subarray(0, count2 * 2), all3.subarray(0, count3 * 2)));
}

/** `N` is twice the length of `ascii`. */
export function utf16Bytes_18(ascii: Bytes): Bytes {
  const bytes: Bytes = zeros(18);
  const count = Math.trunc(18 / 2);
  let rest: Bytes = bytes.subarray(0, count * 2);
  for (;;) {
    const x = ascii;
    if (!(Math.trunc(rest.length / 2) >= 1 && x.length >= 1)) break;
    const unit = cut(rest, 0, 2);
    const units: Bytes = rest.subarray(2, Math.trunc(rest.length / 2) * 2);
    const c = x[0];
    const chars2: Bytes = cut(x, 1);
    put2(unit, 0, listed([(c >>> 0) & 255, (c >>> 8) & 255]));
    rest = units;
    ascii = chars2;
  }
  return kept(bytes);
}

/** `N` is twice the length of `ascii`. */
export function utf16Bytes_2(ascii: Bytes): Bytes {
  const bytes: Bytes = zeros(2);
  const count = Math.trunc(2 / 2);
  let rest: Bytes = bytes.subarray(0, count * 2);
  for (;;) {
    const x = ascii;
    if (!(Math.trunc(rest.length / 2) >= 1 && x.length >= 1)) break;
    const unit = cut(rest, 0, 2);
    const units: Bytes = rest.subarray(2, Math.trunc(rest.length / 2) * 2);
    const c = x[0];
    const chars2: Bytes = cut(x, 1);
    put2(unit, 0, listed([(c >>> 0) & 255, (c >>> 8) & 255]));
    rest = units;
    ascii = chars2;
  }
  return kept(bytes);
}

/** `N` is twice the length of `ascii`. */
export function utf16Bytes_20(ascii: Bytes): Bytes {
  const bytes: Bytes = zeros(20);
  const count = Math.trunc(20 / 2);
  let rest: Bytes = bytes.subarray(0, count * 2);
  for (;;) {
    const x = ascii;
    if (!(Math.trunc(rest.length / 2) >= 1 && x.length >= 1)) break;
    const unit = cut(rest, 0, 2);
    const units: Bytes = rest.subarray(2, Math.trunc(rest.length / 2) * 2);
    const c = x[0];
    const chars2: Bytes = cut(x, 1);
    put2(unit, 0, listed([(c >>> 0) & 255, (c >>> 8) & 255]));
    rest = units;
    ascii = chars2;
  }
  return kept(bytes);
}

export function newDecimalFormatSymbols(locale: LocidStorage): DecimalFormatSymbols {
  "use inline";
  const system = pinned(numberingSystemCreateInstanceForLocale(locale));
  return decimalFormatSymbolsNewWithNumberingSystem(locale, system);
}

/** For a decimal format, whose currency is that of `locale`. */
export function decimalFormatSymbolsNewWithNumberingSystem(locale: LocidStorage, system: Pinned<NumberingSystem>): DecimalFormatSymbols {
  const this_ = pinned(decimalFormatSymbolsWithoutCurrency(locale, system));
  let result: [u16, u16, u16] | null;
  try {
    result = ucurrForLocale(localeGetName(locale));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  let x: [u16, u16, u16] | null;
  if (result !== null) {
    const code = result;
    x = !(code[0] === 0 || code[1] === 0 || code[2] === 0) ? result : null;
  } else {
    x = null;
  }
  decimalFormatSymbolsLoadCurrency(this_, x);
  return this_.moved();
}

/** Fails if `locale` is bogus or has no room for one more keyword. */
export function decimalFormatSymbolsNewWithCurrency(
  locale: LocidStorage,
  system: Pinned<NumberingSystem>,
  currency: [u16, u16, u16] | null,
): DecimalFormatSymbols {
  let locale2: LocidStorage = locale;
  const lent = new Ref<LocidStorage>(locale2);
  try {
    localeSetKeywordValue(lent, BYTES_CURRENCY, BYTES_XXX);
  } finally {
    locale2 = lent.value;
  }
  const this_ = pinned(decimalFormatSymbolsWithoutCurrency(locale2, system));
  decimalFormatSymbolsLoadCurrency(this_, currency !== null ? currency : NO_CURRENCY);
  return this_.moved();
}

export function decimalFormatSymbolsWithoutCurrency(locale: LocidStorage, system: Pinned<NumberingSystem>): DecimalFormatSymbols {
  const x: Lasting<Repr[]> = madeTimes<Repr>(13, (): Repr => ({ kind: ReprKind.Inline, length: 0, units: filled<u16>(7, 0) }));
  const all: Lasting<u32[]> = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 10; i++) {
    all[i] = (48 + (i >>> 0)) >>> 0;
  }
  const this_ = pinned(
    new DecimalFormatSymbols(x.slice(), all.slice(), locale, LATN.copy(), null, SPACING_EMPTY().moved(), SPACING_EMPTY().moved()),
  );
  if (system.radix === 10 && !system.isAlgorithmic) {
    this_.numberingSystem.become(system.name);
    const digits = new CodePoints(system.description.all());
    const all2: Lasting<u32[]> = this_.digits;
    let iterator: CodePoints = digits;
    let count = 0;
    for (;;) {
      if (!(count < 10)) break;
      const lent = new Ref<CodePoints>(iterator);
      const result = codePointsNext(lent);
      iterator = lent.value;
      if (result === null) break;
      const i2 = count++;
      all2[i2] = result as u32;
    }
  }
  decimalFormatSymbolsLoadSymbols(this_);
  return this_.moved();
}

export function decimalFormatSymbolsLoadSymbols(decimalFormatSymbols: Pinned<DecimalFormatSymbols>): void {
  const x2: Bytes = localeGetName(decimalFormatSymbols.locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  const system = pinned(decimalFormatSymbols.numberingSystem.copy());
  let seen: u32 = 0;
  pinned(uResourceBundleGetByKeyWithFallback(bundle, BYTES_NUMBERELEMENTS));
  const sink = (table: ResourceValue): void => {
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
      const symbol: DcfmtsymSymbol | null = symbolOfKey(x3);
      if (symbol !== null && (seen & (1 << symbol)) === 0) {
        seen = (seen | (1 << symbol)) >>> 0;
        const x4: Bytes | null = resGetDataString(value.entry.data, value.res);
        if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
        const to2 = Math.trunc(x4.length / 2);
        let x5: Bytes;
        if (to2 > 0) {
          const to3 = to2 - 1;
          const units: Bytes = x4.subarray(0, to3 * 2);
          x5 = units;
        } else {
          x5 = listed([]);
        }
        const x52: Bytes = x5;
        const to3 = Math.trunc(x52.length / 2);
        let text: Repr = { kind: ReprKind.Inline, length: 0, units: filled<u16>(7, 0) } as Repr;
        let result: true | ThrownUErrorCode;
        try {
          const lent2 = new Ref<Repr>(text);
          const all: Pinned<Vec<u16>> = pinned(new Vec<u16>());
          all.reserve(0 + to3);
          for (let i2 = 0; i2 < to3; i2++) {
            all.push(load16(x52, i2 * 2));
          }
          try {
            smallUStringSetToUnits_MapIterU8s2Fn(lent2, all.all());
          } finally {
            text = lent2.value;
          }
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        const result2: true | ThrownUErrorCode = result;
        const value3: Repr = text;
        if (symbol < 13) decimalFormatSymbols.symbols[symbol] = value3 as Repr;
      }
    }
  };
  let x: Bytes;
  if (system.length <= 9) {
    const value: Bytes = cut(system.units, 0, system.length);
    x = value;
  } else {
    x = NOTHING;
  }
  const x3: Bytes = x;
  let x4: Bytes;
  if (LATN.length <= 9) {
    const value: Bytes = cut(LATN.units, 0, LATN.length);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  const x42: Bytes = x4;
  if (!isSame(x3, x42)) {
    const path = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    let x5: Bytes;
    if (system.length <= 9) {
      const value: Bytes = cut(system.units, 0, system.length);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    const x52: Bytes = x5;
    const all: Lasting<Bytes[]> = [BYTES_NUMBERELEMENTS_2F, x52, BYTES_2F_SYMBOLS];
    for (const part of [BYTES_NUMBERELEMENTS_2F, x52, BYTES_2F_SYMBOLS] as const) {
      smallCharsAddAll(path, part);
    }
    let result: true | ThrownUErrorCode;
    try {
      uresGetAllItemsWithFallback(bundle, smallCharsDeref(path), new FnAsResourceSink(sink));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: true | ThrownUErrorCode = result;
    if (!(!(result2 instanceof ThrownUErrorCode) || (result2 instanceof ThrownUErrorCode && result2.error === 2))) {
      const code = result2.error as i32;
      throw new ThrownUErrorCode(code);
    }
  }
  uresGetAllItemsWithFallback(bundle, BYTES_NUMBERELEMENTS_2F_LATN_2F_SYMBOLS, new FnAsResourceSink(sink));
  decimalFormatSymbolsPutDefaults(decimalFormatSymbols, seen);
  const all: Lasting<[DcfmtsymSymbol, DcfmtsymSymbol][]> = [
    [DcfmtsymSymbol.MonetarySeparator, DcfmtsymSymbol.DecimalSeparator],
    [DcfmtsymSymbol.MonetaryGroupingSeparator, DcfmtsymSymbol.GroupingSeparator],
  ];
  for (const item of all) {
    const monetary = item[0];
    const standard = item[1];
    if ((seen & (1 << monetary)) === 0) {
      let x5: Lasting<u16[]>;
      if (standard < 13) {
        const value: Lasting<u16[]> = smallUStringDeref(decimalFormatSymbols.symbols[standard]);
        x5 = value;
      } else {
        x5 = [];
      }
      const x52: Lasting<u16[]> = x5;
      let text: Repr = { kind: ReprKind.Inline, length: 0, units: filled<u16>(7, 0) } as Repr;
      let result: true | ThrownUErrorCode;
      try {
        const lent2 = new Ref<Repr>(text);
        try {
          smallUStringSetToUnits_CopiedIterU16(lent2, x52);
        } finally {
          text = lent2.value;
        }
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: true | ThrownUErrorCode = result;
      const value: Repr = text;
      if (monetary < 13) decimalFormatSymbols.symbols[monetary] = value as Repr;
    }
  }
}

/** `seen` has a bit for each symbol that the data have. */
export function decimalFormatSymbolsPutDefaults(decimalFormatSymbols: Pinned<DecimalFormatSymbols>, seen: u32): void {
  const all: Lasting<Repr[]> = decimalFormatSymbols.symbols;
  for (let index = 0; index < 13; index++) {
    const default_: Lasting<u16[]> = DEFAULT_SYMBOLS_AT_HAND[index];
    if ((seen & (1 << index)) === 0) {
      let text: Repr = { kind: ReprKind.Inline, length: 0, units: filled<u16>(7, 0) } as Repr;
      let result: true | ThrownUErrorCode;
      try {
        const lent = new Ref<Repr>(text);
        try {
          smallUStringSetToUnits_CopiedIterU16(lent, default_);
        } finally {
          text = lent.value;
        }
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      all[index] = text as Repr;
    }
  }
}

export function decimalFormatSymbolsLoadCurrency(
  decimalFormatSymbols: Pinned<DecimalFormatSymbols>,
  currency: [u16, u16, u16] | null,
): void {
  const x2: Bytes = localeGetName(decimalFormatSymbols.locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(U_ICUDATA_CURR, x2, UResOpenType.LocaleDefaultRoot, lent));
  if (currency !== null) {
    try {
      const x: Bytes = localeGetName(decimalFormatSymbols.locale);
      const room = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
      icuCommonUlocUlocCanonicalize(x, Form.Name, new SmallCharsAsTextSink(room));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
    decimalFormatSymbolsSetCurrency(decimalFormatSymbols, bundle, currency);
  }
  decimalFormatSymbolsLoadSpacing(decimalFormatSymbols, bundle);
}

/** Loads the pattern and the separators that `currency` may have. */
export function decimalFormatSymbolsSetCurrency(
  decimalFormatSymbols: Pinned<DecimalFormatSymbols>,
  bundle: Pinned<UResourceBundle>,
  currency: [u16, u16, u16],
): void {
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    const x = pinned(uResourceBundleGetByKeyWithFallback(bundle, BYTES_CURRENCIES));
    const u = currency[0];
    const at = u >>> 5;
    const x2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
    const u2 = currency[1];
    const at6 = u2 >>> 5;
    const x3 = at6 < 4 && (UCURR_GET_NAME_TABLE[at6] & (1 << (u2 & 31))) !== 0 ? u2 & 255 : 0;
    const u3 = currency[2];
    const at7 = u3 >>> 5;
    const x4 = at7 < 4 && (UCURR_GET_NAME_TABLE[at7] & (1 << (u3 & 31))) !== 0 ? u3 & 255 : 0;
    const all = listed([x2, x3, x4]);
    let count = 0;
    for (const item of [x2, x3, x4] as const) {
      if (item === 0) break;
      count++;
    }
    let x5: Bytes;
    if (count <= 3) {
      const value: Bytes = cut(all, 0, count);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    result = pinned(uResourceBundleGetByKeyWithFallback(x, x5));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const found = result as Pinned<UResourceBundle>;
    if (found.size > 2) {
      let result2: Pinned<UResourceBundle> | ThrownUErrorCode;
      try {
        result2 = pinned(uResourceBundleGetByIndex(found, 2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      if (!(result2 instanceof ThrownUErrorCode)) {
        const format = result2 as Pinned<UResourceBundle>;
        let result3: Bytes | null | ThrownUErrorCode;
        try {
          result3 = uResourceBundleGetDataStringByIndex(format, 0);
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        if (!(result3 instanceof ThrownUErrorCode)) {
          const pattern: Bytes | null = result3 as Bytes | null;
          let x: Pinned<Vec<u16>> | ThrownUErrorCode | null;
          if (pattern !== null) {
            let result4: Pinned<Vec<u16>> | ThrownUErrorCode;
            try {
              const to = Math.trunc(pattern.length / 2);
              let x2: Bytes;
              if (to > 0) {
                const to2 = to - 1;
                const units: Bytes = pattern.subarray(0, to2 * 2);
                x2 = units;
              } else {
                x2 = listed([]);
              }
              const to2 = Math.trunc(x2.length / 2);
              let count = 0;
              for (let i = 0; i < to2; i++) {
                const item = load16(x2, i * 2);
                if (item === 0) break;
                count++;
              }
              const rows: Bytes = bytesViewSlice_U162RangeUsize(x2.subarray(0, to2 * 2), [0, count]);
              const to3 = Math.trunc(rows.length / 2);
              const all = pinned(new Vec<u16>());
              all.reserve(0 + to3);
              for (let i = 0; i < to3; i++) {
                all.push(load16(rows, i * 2));
              }
              result4 = all;
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result4 = e;
            }
            x = result4;
          } else {
            x = null;
          }
          let x2: Pinned<Vec<u16>> | null;
          if (x !== null) {
            if (x instanceof ThrownUErrorCode) throw x;
            x2 = x;
          } else {
            x2 = null;
          }
          decimalFormatSymbols.currencyPattern = x2;
          let result4: Bytes | null | ThrownUErrorCode;
          try {
            result4 = uResourceBundleGetDataStringByIndex(format, 1);
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result4 = e;
          }
          if (!(result4 instanceof ThrownUErrorCode)) {
            const decimal: Bytes | null = result4 as Bytes | null;
            let result5: Bytes | null | ThrownUErrorCode;
            try {
              result5 = uResourceBundleGetDataStringByIndex(format, 2);
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result5 = e;
            }
            if (!(result5 instanceof ThrownUErrorCode)) {
              const grouping: Bytes | null = result5 as Bytes | null;
              const all: Lasting<[DcfmtsymSymbol, Bytes | null][]> = [
                [DcfmtsymSymbol.MonetarySeparator, decimal],
                [DcfmtsymSymbol.MonetaryGroupingSeparator, grouping],
              ];
              for (const item of all) {
                const symbol = item[0];
                const text = item[1];
                const rows: Bytes = text !== null ? text : DATA_STRING_EMPTY;
                const to = Math.trunc(rows.length / 2);
                let x3: Bytes;
                if (to > 0) {
                  const to2 = to - 1;
                  const units: Bytes = rows.subarray(0, to2 * 2);
                  x3 = units;
                } else {
                  x3 = listed([]);
                }
                const text2: Bytes = x3;
                const to2 = Math.trunc(text2.length / 2);
                let text3: Repr = { kind: ReprKind.Inline, length: 0, units: filled<u16>(7, 0) } as Repr;
                let result6: true | ThrownUErrorCode;
                try {
                  const lent = new Ref<Repr>(text3);
                  const all2: Pinned<Vec<u16>> = pinned(new Vec<u16>());
                  all2.reserve(0 + to2);
                  for (let i = 0; i < to2; i++) {
                    all2.push(load16(text2, i * 2));
                  }
                  try {
                    smallUStringSetToUnits_MapIterU8s2Fn(lent, all2.all());
                  } finally {
                    text3 = lent.value;
                  }
                  result6 = true;
                } catch (e) {
                  if (!(e instanceof ThrownUErrorCode)) throw e;
                  result6 = e;
                }
                const value: Repr = text3;
                if (symbol < 13) decimalFormatSymbols.symbols[symbol] = value as Repr;
              }
            }
          }
        }
      }
    }
  }
}

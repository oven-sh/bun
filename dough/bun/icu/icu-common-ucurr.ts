// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { pow, usizeOfInt } from "../rust/integers.ts";
import {
  UCURR_FORMAL_SYMBOL_NAME,
  UCURR_LONG_NAME,
  UCURR_NARROW_SYMBOL_NAME,
  UCURR_SYMBOL_NAME,
  URES_INT_VECTOR,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_MISSING_RESOURCE_ERROR,
} from "./constants-3.ts";
import { CurrencyNameKind } from "./records-2.ts";
import type { CurrencyName } from "./records-2.ts";
import { Form } from "./records-3.ts";
import { Opened } from "./records-7.ts";
import { SmallChars } from "./records-9.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import {
  BYTES_CURRENCIES,
  BYTES_CURRENCIES_25_FORMAL_2F,
  BYTES_CURRENCIES_25_NARROW_2F,
  BYTES_CURRENCY,
  BYTES_CURRENCYMAP,
  BYTES_CURRENCYMETA,
  BYTES_CURRENCYPLURALS,
  BYTES_DEFAULT_2,
  BYTES_ID,
} from "./literals.ts";
import { BYTES_OTHER, BYTES_SUPPLEMENTALDATA, BYTES_TENDER } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_CURR } from "./tables-3.ts";
import { SUBTAG_EMPTY_3 } from "./tables-5.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { smallCharsAddAll, smallCharsDeref } from "./icu-common-charstr.ts";
import { ulocimpGetRegionForSupplementalData } from "./icu-common-loclikely.ts";
import { icuCommonUlocUlocCanonicalize, ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByIndex,
  uResourceBundleGetByKey,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByIndex,
  uResourceBundleGetDataStringByKey,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";
import { resourceValuePayload } from "./icu-common-uresdata-2.ts";

export function normalizedName(locale: Bytes): SmallChars {
  const name = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  try {
    icuCommonUlocUlocCanonicalize(locale, Form.Name, new SmallCharsAsTextSink(name));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  return name.moved();
}

export function icuCommonUcurrUcurrUcurrGetName(currency: Lasting<u16[]>, locale: Bytes, style: i32): CurrencyName {
  let result: Bytes | null | ThrownUErrorCode;
  try {
    const x2: Bytes = smallCharsDeref(pinned(normalizedName(locale)));
    const subtag = pinned(SUBTAG_EMPTY_3.copy());
    const all = subtag.bytes;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of currency) {
      const at = item >>> 5;
      const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
      if (item2 === 0) break;
      all2.push(upper(item2));
    }
    const all3 = all2;
    const all4: Lasting<u8[]> = all3.all();
    const count = Math.min(3, all4.length);
    for (let i = 0; i < count; i++) {
      const byte = all4[i];
      all[i] = byte;
      subtag.len = (subtag.len + 1) & 255;
    }
    let x: Bytes;
    if (subtag.len <= 3) {
      const value: Bytes = cut(subtag.bytes, 0, subtag.len);
      x = value;
    } else {
      x = NOTHING;
    }
    result = ucurrFindName(x2, x, style);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Bytes | null | undefined;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = undefined;
  }
  const x: Bytes | null = result2 !== undefined ? result2 : null;
  return x !== null ? { kind: CurrencyNameKind.Name, value: x } : { kind: CurrencyNameKind.IsoCode, value: currency };
}

export function ucurrFindName(locale: Bytes, key: Bytes, style: i32): Bytes | null {
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(U_ICUDATA_CURR, locale, UResOpenType.LocaleDefaultRoot, lent));
  const table =
    style === UCURR_NARROW_SYMBOL_NAME
      ? BYTES_CURRENCIES_25_NARROW_2F
      : style === UCURR_FORMAL_SYMBOL_NAME
        ? BYTES_CURRENCIES_25_FORMAL_2F
        : NOTHING;
  if (table.length !== 0) {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    smallCharsAddAll(chars2, table);
    smallCharsAddAll(chars2, key);
    let result: Bytes | ThrownUErrorCode;
    try {
      result = uResourceBundleGetStringByKeyWithFallback(bundle, smallCharsDeref(chars2));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (result instanceof ThrownUErrorCode && result.error === 2) {
      style = UCURR_SYMBOL_NAME;
    } else {
      const result2 = result as Bytes | ThrownUErrorCode;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      return result2;
    }
  }
  const names = pinned(uResourceBundleGetByKeyWithFallback(pinned(uResourceBundleGetByKey(bundle, BYTES_CURRENCIES)), key));
  return uResourceBundleGetDataStringByIndex(names, usizeOfInt(style));
}

export function ucurrGetPluralName(currency: Lasting<u16[]>, locale: Bytes, pluralCount: Bytes): CurrencyName {
  let result: CurrencyName;
  try {
    const x2: Bytes = smallCharsDeref(pinned(normalizedName(locale)));
    const subtag = pinned(SUBTAG_EMPTY_3.copy());
    const all = subtag.bytes;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of currency) {
      const at = item >>> 5;
      const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
      if (item2 === 0) break;
      all2.push(item2);
    }
    const all3 = all2;
    const all4: Lasting<u8[]> = all3.all();
    const count = Math.min(3, all4.length);
    for (let i = 0; i < count; i++) {
      const byte = all4[i];
      all[i] = byte;
      subtag.len = (subtag.len + 1) & 255;
    }
    let x: Bytes;
    if (subtag.len <= 3) {
      const value: Bytes = cut(subtag.bytes, 0, subtag.len);
      x = value;
    } else {
      x = NOTHING;
    }
    const x3: Bytes = findPluralName(x2, x, pluralCount);
    result = { kind: CurrencyNameKind.Name, value: x3 };
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = icuCommonUcurrUcurrUcurrGetName(currency, locale, UCURR_LONG_NAME);
  }
  return result;
}

export function findPluralName(locale: Bytes, key: Bytes, count: Bytes): Bytes {
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const plurals = pinned(
    uResourceBundleGetByKey(pinned(openWithType(U_ICUDATA_CURR, locale, UResOpenType.LocaleDefaultRoot, lent)), BYTES_CURRENCYPLURALS),
  );
  const names = pinned(uResourceBundleGetByKeyWithFallback(plurals, key));
  let result: Bytes;
  try {
    result = uResourceBundleGetStringByKeyWithFallback(names, count);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = uResourceBundleGetStringByKeyWithFallback(names, BYTES_OTHER);
  }
  return result;
}

export function supplementalData(key: Bytes): UResourceBundle {
  "use inline";
  const x = entryOpenDirect(U_ICUDATA_CURR, BYTES_SUPPLEMENTALDATA);
  return uResourceBundleGetByKey(pinned(uResourceBundleRoot(x, x)), key);
}

/** Returns the keyword "currency", else the first currency of the region that is legal tender, else its first one. */
export function ucurrForLocale(locale: Bytes): [u16, u16, u16] {
  const keyword = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  let result: true | ThrownUErrorCode;
  try {
    ulocimpGetKeywordValueTo(locale, BYTES_CURRENCY, new SmallCharsAsTextSink(keyword));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const x = smallCharsDeref(keyword);
    if (x.length === 3) {
      const a = x[0];
      const b = x[1];
      const c = x[2];
      return [upper(a), upper(b), upper(c)];
    }
  }
  const region = pinned(ulocimpGetRegionForSupplementalData(locale, false));
  let x: Bytes;
  if (region.len <= 3) {
    const value: Bytes = cut(region.bytes, 0, region.len);
    x = value;
  } else {
    x = NOTHING;
  }
  if (x.length === 0) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  const x3 = pinned(supplementalData(BYTES_CURRENCYMAP));
  let x2: Bytes;
  if (region.len <= 3) {
    const value: Bytes = cut(region.bytes, 0, region.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const entries = pinned(uResourceBundleGetByKey(x3, x2));
  let found: [u16, u16, u16] | null = null as [u16, u16, u16] | null;
  const end = entries.size;
  for (let index = 0; index < end; index++) {
    const entry = pinned(uResourceBundleGetByIndex(entries, index));
    let result2: Bytes | null;
    try {
      const x4: Bytes = uResourceBundleGetDataStringByKey(entry, BYTES_ID);
      const to = Math.trunc(x4.length / 2);
      let x5: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x4.subarray(0, to2 * 2);
        x5 = units;
      } else {
        x5 = listed([]);
      }
      result2 = x5;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (!(result2 !== null && Math.trunc(result2.length / 2) === 3)) continue;
    const id: Bytes = result2;
    const to = Math.trunc(id.length / 2);
    let x4: u16;
    if (0 < to) {
      const bytes = cut(id, 0, 2);
      x4 = load16(bytes, 0);
    } else {
      x4 = 0;
    }
    const to2 = Math.trunc(id.length / 2);
    let x5: u16;
    if (1 < to2) {
      const bytes = cut(id, 2, 4);
      x5 = load16(bytes, 0);
    } else {
      x5 = 0;
    }
    const to3 = Math.trunc(id.length / 2);
    let x6: u16;
    if (2 < to3) {
      const bytes = cut(id, 4, 6);
      x6 = load16(bytes, 0);
    } else {
      x6 = 0;
    }
    let result3: Bytes | ThrownUErrorCode;
    try {
      const x7: Bytes = uResourceBundleGetDataStringByKey(entry, BYTES_TENDER);
      const to4 = Math.trunc(x7.length / 2);
      let x8: Bytes;
      if (to4 > 0) {
        const to5 = to4 - 1;
        const units: Bytes = x7.subarray(0, to5 * 2);
        x8 = units;
      } else {
        x8 = listed([]);
      }
      result3 = x8;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    let x7: boolean;
    if (!(result3 instanceof ThrownUErrorCode)) {
      const to4 = Math.trunc(result3.length / 2);
      const all = "false";
      x7 = to4 === 5 && allFrom(0, to4, i => load16(result3, i * 2) === all.charCodeAt(i));
    } else {
      x7 = false;
    }
    if (!x7) return [x4, x5, x6];
    if (found === null) found = [x4, x5, x6];
  }
  const x4: [u16, u16, u16] | null = found;
  if (x4 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  return x4;
}

/** Returns the fraction digits and the rounding increment in units of the last digit. */
export function findMetaData(currency: Lasting<u16[]>): [i32, i32] {
  const all = pinned(supplementalData(BYTES_CURRENCYMETA));
  let result: Pinned<UResourceBundle>;
  try {
    const subtag = pinned(SUBTAG_EMPTY_3.copy());
    const all2 = subtag.bytes;
    const all3: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of currency) {
      const at = item >>> 5;
      const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
      if (item2 === 0) break;
      all3.push(item2);
    }
    const all4 = all3;
    const all5: Lasting<u8[]> = all4.all();
    const count = Math.min(3, all5.length);
    for (let i = 0; i < count; i++) {
      const byte = all5[i];
      all2[i] = byte;
      subtag.len = (subtag.len + 1) & 255;
    }
    let x: Bytes;
    if (subtag.len <= 3) {
      const value: Bytes = cut(subtag.bytes, 0, subtag.len);
      x = value;
    } else {
      x = NOTHING;
    }
    result = pinned(uResourceBundleGetByKey(all, x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = pinned(uResourceBundleGetByKey(all, BYTES_DEFAULT_2));
  }
  const x: Bytes = resourceValuePayload(result.resource, URES_INT_VECTOR, 4);
  const length = x.length;
  const count = Math.trunc(length / 4);
  const data: Bytes = x.subarray(0, count * 4);
  if (Math.trunc(data.length / 4) === 4) {
    const to = Math.trunc(data.length / 4);
    let x2: i32;
    if (0 < to) {
      const bytes = cut(data, 0, 4);
      x2 = load32(bytes, 0) | 0;
    } else {
      x2 = 0;
    }
    const to2 = Math.trunc(data.length / 4);
    let x3: i32;
    if (1 < to2) {
      const bytes = cut(data, 4, 8);
      x3 = load32(bytes, 0) | 0;
    } else {
      x3 = 0;
    }
    return [x2, x3];
  }
  throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
}

export function ucurrGetRoundingIncrement(currency: Lasting<u16[]>): number {
  const x: [i32, i32] = findMetaData(currency);
  if (x[0] >= 0 && x[0] <= 9 && x[1] >= 2) {
    const digits = x[0];
    const increment = x[1];
    return (increment as number) / (pow(10, digits >>> 0) as number);
  }
  if (x[0] >= 0 && x[0] <= 9) return 0;
  throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
}

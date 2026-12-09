// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { UCAL_SUNDAY } from "./constants-2.ts";
import { URES_INT_VECTOR, U_INVALID_FORMAT_ERROR, U_MILLIS_PER_DAY } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { ArrayVecU8129 } from "./records.ts";
import { CalendarNames, CalendarType } from "./records-2.ts";
import { Form } from "./records-3.ts";
import { LikelySubtags, LocidFields, LocidStorageKind, Lsr } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { SmallChars, SplitIterator } from "./records-9.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode, WeekData } from "./records-11.ts";
import {
  BYTES_0,
  BYTES_001,
  BYTES_BUDDHIST,
  BYTES_CALENDAR,
  BYTES_CALENDARPREFERENCEDATA,
  BYTES_CHINESE,
  BYTES_COPTIC,
  BYTES_DANGI,
  BYTES_ETHIOPIC,
  BYTES_ETHIOPIC_2D_AMETE_2D_ALEM,
  BYTES_FW,
  BYTES_GREGORIAN,
  BYTES_HEBREW,
  BYTES_INDIAN,
  BYTES_ISLAMIC,
  BYTES_ISLAMIC_2D_CIVIL,
  BYTES_ISLAMIC_2D_RGSA,
  BYTES_ISLAMIC_2D_TBLA,
  BYTES_ISLAMIC_2D_UMALQURA,
  BYTES_ISO8601,
  BYTES_JAPANESE,
} from "./literals.ts";
import { BYTES_MONTHNAMES, BYTES_PERSIAN, BYTES_ROC, BYTES_SUPPLEMENTALDATA, BYTES_WEEKDATA } from "./literals-2.ts";
import { CALENDAR_TYPE_ALL, CALENDAR_TYPE_ALL_AT_HAND, DAYS_AT_HAND } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { BOGUS, DATA_STRING_EMPTY, SINGLETON, WEEK_DATA_DEFAULT } from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { replaceLsr, ulocimpGetRegionForSupplementalData } from "./icu-common-loclikely.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { uresGetStringByIndex } from "./icu-common-uresimp.ts";
import { likelySubtagsLoad } from "./icu-common-loclikelysubtags-2.ts";
import { likelySubtagsMinimizeSubtags } from "./icu-common-loclikelysubtags-3.ts";
import { onceBoxGetOrInitCachingErr_LikelySubtagsFn } from "./icu-common-umutex.ts";
import { icuCommonUlocUlocCanonicalize, ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { localeAddLikelySubtags, localeFromParts, localeGetBaseName, localeGetName, localeInit } from "./icu-common-locid.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByIndex,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { resourceValuePayload } from "./icu-common-uresdata-2.ts";
import { splitIteratorNext } from "./core-string-immutable.ts";

export function calendarTypeName(calendarType: CalendarType): Bytes {
  switch (calendarType) {
    case CalendarType.Gregorian: {
      return BYTES_GREGORIAN;
    }
    case CalendarType.Japanese: {
      return BYTES_JAPANESE;
    }
    case CalendarType.Buddhist: {
      return BYTES_BUDDHIST;
    }
    case CalendarType.Roc: {
      return BYTES_ROC;
    }
    case CalendarType.Persian: {
      return BYTES_PERSIAN;
    }
    case CalendarType.IslamicCivil: {
      return BYTES_ISLAMIC_2D_CIVIL;
    }
    case CalendarType.Islamic: {
      return BYTES_ISLAMIC;
    }
    case CalendarType.Hebrew: {
      return BYTES_HEBREW;
    }
    case CalendarType.Chinese: {
      return BYTES_CHINESE;
    }
    case CalendarType.Indian: {
      return BYTES_INDIAN;
    }
    case CalendarType.Coptic: {
      return BYTES_COPTIC;
    }
    case CalendarType.Ethiopic: {
      return BYTES_ETHIOPIC;
    }
    case CalendarType.EthiopicAmeteAlem: {
      return BYTES_ETHIOPIC_2D_AMETE_2D_ALEM;
    }
    case CalendarType.Iso8601: {
      return BYTES_ISO8601;
    }
    case CalendarType.Dangi: {
      return BYTES_DANGI;
    }
    case CalendarType.IslamicUmalqura: {
      return BYTES_ISLAMIC_2D_UMALQURA;
    }
    case CalendarType.IslamicTbla: {
      return BYTES_ISLAMIC_2D_TBLA;
    }
    default: {
      return BYTES_ISLAMIC_2D_RGSA;
    }
  }
}

/** Returns the type named by the keyword `calendar`, or else the first preference of the region. */
export function calendarTypeForLocaleId(localeId2: Bytes): CalendarType {
  let result: Pinned<Buf> | ThrownUErrorCode;
  try {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
    icuCommonUlocUlocCanonicalize(localeId2, Form.Canonical, sink);
    let x2: Pinned<Buf>;
    if (chars2.len <= 64) {
      x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
    } else {
      const result2 = chars2.heap;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x2 = result2;
    }
    result = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return CalendarType.Gregorian;
  const canonical = result as Pinned<Buf>;
  let result2: Pinned<Buf> | null;
  try {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
    ulocimpGetKeywordValueTo(canonical.bytes(), BYTES_CALENDAR, sink);
    let x2: Pinned<Buf>;
    if (chars2.len <= 64) {
      x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
    } else {
      const result3 = chars2.heap;
      if (result3 instanceof ThrownUErrorCode) throw result3;
      x2 = result3;
    }
    result2 = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  let x: CalendarType | null;
  if (result2 !== null) {
    let found: CalendarType | null = null;
    for (const item of CALENDAR_TYPE_ALL) {
      if (eqIgnoreAsciiCase(result2.bytes(), calendarTypeName(item))) {
        found = item;
        break;
      }
    }
    const result3: CalendarType | null = found;
    x = result3;
  } else {
    x = null;
  }
  const x2: CalendarType | null = x !== null ? x : calendarTypePreferredInRegion(canonical.bytes());
  return x2 ?? CalendarType.Gregorian;
}

export function calendarTypePreferredInRegion(localeId2: Bytes): CalendarType | null {
  let result: Pinned<UResourceBundle> | null;
  try {
    result = pinned(supplementalDataForRegion(BYTES_CALENDARPREFERENCEDATA, localeId2));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const order = result;
  let result2: Bytes | null | undefined;
  try {
    result2 = uresGetStringByIndex(order, 0);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = undefined;
  }
  const x: Bytes | null = result2 !== undefined ? result2 : null;
  if (x === null) return null;
  const to = Math.trunc(x.length / 2);
  const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
  const all = new_.units;
  const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (let i = 0; i < to; i++) {
    const u = load16(x, i * 2);
    const at = u >>> 5;
    const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
    if (item === 0) break;
    all2.push(item);
  }
  const all3 = all2;
  const all4: Lasting<u8[]> = all3.all();
  const count = Math.min(129, all4.length);
  for (let i = 0; i < count; i++) {
    const unit = all4[i];
    all[i] = unit;
    new_.length = (new_.length + 1) & 255;
  }
  let x2: Bytes;
  if (new_.length <= 129) {
    const value: Bytes = cut(new_.units, 0, new_.length);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  let found: CalendarType | null = null;
  for (const item of CALENDAR_TYPE_ALL) {
    if (eqIgnoreAsciiCase(x2, calendarTypeName(item))) {
      found = item;
      break;
    }
  }
  const result3: CalendarType | null = found;
  let x3: CalendarType | null;
  if (result3 !== null) {
    const to2 = Math.trunc(x.length / 2);
    x3 = allFrom(0, to2, i => {
      const c = load16(x, i * 2);
      const at = c >>> 5;
      return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
    })
      ? result3
      : null;
  } else {
    x3 = null;
  }
  return x3;
}

/** Returns the preferences of the region, followed by all other types unless `commonly_used`. */
export function calendarTypeKeywordValuesForLocale(localeId2: Bytes, commonlyUsed: boolean): CalendarNames {
  const order = pinned(supplementalDataForRegion(BYTES_CALENDARPREFERENCEDATA, localeId2));
  const values = pinned(new Buf());
  const end = order.size;
  for (let index = 0; index < end; index++) {
    const x: Bytes | null = uResourceBundleGetDataStringByIndex(order, index);
    const name: Bytes = x !== null ? x : DATA_STRING_EMPTY;
    const to = Math.trunc(name.length / 2);
    let x2: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = name.subarray(0, to2 * 2);
      x2 = units;
    } else {
      x2 = listed([]);
    }
    const to2 = Math.trunc(x2.length / 2);
    for (let i = 0; i < to2; i++) {
      const u = load16(x2, i * 2);
      const at = u >>> 5;
      const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
      if (item === 0) break;
      values.push(item);
    }
    values.push(0);
  }
  if (!commonlyUsed) {
    const preferred = values.length;
    const all = pinned(new Vec<Bytes>());
    all.reserve(0 + 18);
    for (let i = 0; i < 18; i++) {
      all.push(calendarTypeName(CALENDAR_TYPE_ALL_AT_HAND[i]));
    }
    const all2: Lasting<Bytes[]> = all.all();
    for (const other of all2) {
      const name = other;
      let x: Bytes;
      if (preferred <= values.length) {
        const value: Bytes = cut(values.room, 0, preferred);
        x = value;
      } else {
        x = NOTHING;
      }
      const room = pinned(new SplitIterator(x, 0, BYTES_0));
      let iterator: Pinned<SplitIterator> = room;
      let found: boolean = false;
      for (;;) {
        const next: Bytes | null = splitIteratorNext(iterator);
        if (next === null) break;
        if (isSame(next, name)) {
          found = true;
          break;
        }
      }
      if (!found) {
        const buffer = pinned(concat(other, BYTES_0));
        values.add(buffer.bytes());
      }
    }
  }
  return new CalendarNames(values, 0);
}

/** Returns the entry for the locale's region, or else for 001, which is at the top level if `table` is missing. */
export function supplementalDataForRegion(table: Bytes, localeId2: Bytes): UResourceBundle {
  const region = pinned(ulocimpGetRegionForSupplementalData(localeId2, true));
  const x = entryOpenDirect(null, BYTES_SUPPLEMENTALDATA);
  const bundle = pinned(uResourceBundleRoot(x, x));
  let result: true | ThrownUErrorCode;
  try {
    const x2 = pinned(uResourceBundleGetByKey(bundle, table));
    bundle.become(x2);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    let x2: Bytes;
    if (region.len <= 3) {
      const value: Bytes = cut(region.bytes, 0, region.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    result2 = pinned(uResourceBundleGetByKey(bundle, x2));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  if (result2 instanceof ThrownUErrorCode && result2.error === 2) return uResourceBundleGetByKey(bundle, BYTES_001);
  const result3 = result2 as Pinned<UResourceBundle> | ThrownUErrorCode;
  if (result3 instanceof ThrownUErrorCode) throw result3;
  return result3.moved();
}

/** False if the language names a bundle that is not a locale, such as "plurals". */
export function hasMonthNames(locale: LocidStorage): boolean {
  const hasNoScript = (minimal: Pinned<Buf>): boolean => {
    const x: LocidStorage | null = localeInit(cstringSplitOnce(minimal.bytes(), 0)[0]);
    const x3: LocidStorage = x !== null ? x : { kind: LocidStorageKind.Constant, value: BOGUS };
    let x2: Pinned<LocidFields>;
    if (x3.kind === LocidStorageKind.Constant) {
      const fields = x3.value;
      x2 = fields;
    } else {
      const fields = x3.value;
      x2 = fields;
    }
    const x22: Pinned<LocidFields> = x2;
    let x4: Bytes;
    if (x22.script.len <= 4) {
      const value: Bytes = cut(x22.script.bytes, 0, x22.script.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    const x42: Bytes = x4;
    return x42.length === 0;
  };
  let used: LocidStorage = locale;
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  let x2: Bytes;
  if (x.region.len <= 3) {
    const value: Bytes = cut(x.region.bytes, 0, x.region.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const x22: Bytes = x2;
  let holds: boolean = x22.length === 0;
  if (!holds) {
    const x4 = locale as LocidStorage;
    let x3: Pinned<LocidFields>;
    if (x4.kind === LocidStorageKind.Constant) {
      const fields = x4.value;
      x3 = fields;
    } else {
      const fields = x4.value;
      x3 = fields;
    }
    let x5: Bytes;
    if (x3.script.len <= 4) {
      const value: Bytes = cut(x3.script.bytes, 0, x3.script.len);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    let holds2: boolean = x5.length !== 0;
    if (holds2) {
      let result: Pinned<Buf> | ThrownUErrorCode;
      try {
        const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
        const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
        replaceLsr(localeGetName(locale), sink, (given: Bytes, lsr: Pinned<Lsr>): Pinned<Lsr> =>
          pinned(
            likelySubtagsMinimizeSubtags(
              onceBoxGetOrInitCachingErr_LikelySubtagsFn(SINGLETON, (): Pinned<LikelySubtags> => {
                return pinned(likelySubtagsLoad());
              }),
              lsr,
            ),
          ),
        );
        let x7: Pinned<Buf>;
        if (chars2.len <= 64) {
          x7 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
        } else {
          const result2 = chars2.heap;
          if (result2 instanceof ThrownUErrorCode) throw result2;
          x7 = result2;
        }
        result = x7;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      holds2 = !(result instanceof ThrownUErrorCode) && hasNoScript(result);
    }
    holds = holds2;
  }
  if (holds) {
    let result: true | ThrownUErrorCode;
    try {
      const lent = new Ref<LocidStorage>(used);
      try {
        localeAddLikelySubtags(lent);
      } finally {
        used = lent.value;
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const x4 = used as LocidStorage;
    let x3: Pinned<LocidFields>;
    if (x4.kind === LocidStorageKind.Constant) {
      const fields = x4.value;
      x3 = fields;
    } else {
      const fields = x4.value;
      x3 = fields;
    }
    let x5: Bytes;
    if (x3.language.len <= 11) {
      const value: Bytes = cut(x3.language.bytes, 0, x3.language.len);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    const x7 = used as LocidStorage;
    let x6: Pinned<LocidFields>;
    if (x7.kind === LocidStorageKind.Constant) {
      const fields = x7.value;
      x6 = fields;
    } else {
      const fields = x7.value;
      x6 = fields;
    }
    let x8: Bytes;
    if (x6.region.len <= 3) {
      const value: Bytes = cut(x6.region.bytes, 0, x6.region.len);
      x8 = value;
    } else {
      x8 = NOTHING;
    }
    used = localeFromParts(x5, x8, NOTHING, NOTHING);
  }
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    const x4: Bytes = localeGetBaseName(used);
    const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
    const x3 = pinned(openWithType(null, x4, UResOpenType.LocaleDefaultRoot, lent));
    let result2: true | ThrownUErrorCode;
    try {
      const x6 = pinned(uResourceBundleGetByKey(x3, BYTES_CALENDAR));
      x3.become(x6);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    const x5 = pinned(uResourceBundleGetByKeyWithFallback(x3, BYTES_GREGORIAN));
    result = pinned(uResourceBundleGetByKeyWithFallback(x5, BYTES_MONTHNAMES));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return !(result instanceof ThrownUErrorCode);
}

export function weekDataFromResource(numbers: Bytes): WeekData | null {
  let holds: boolean = Math.trunc(numbers.length / 4) === 6;
  if (holds) {
    const all: Lasting<usize[]> = [0, 1, 2, 4];
    let found: boolean = true;
    for (const item of all) {
      const to = Math.trunc(numbers.length / 4);
      let x: i32;
      if (item < to) {
        const bytes = cut(numbers, item * 4, item * 4 + 4);
        x = load32(bytes, 0) | 0;
      } else {
        x = 0;
      }
      if (!(x >= 1 && x <= 7)) {
        found = false;
        break;
      }
    }
    holds = found;
  }
  const isValid = holds;
  let x: WeekData | null;
  if (isValid) {
    const to = Math.trunc(numbers.length / 4);
    let x2: i32;
    if (0 < to) {
      const bytes = cut(numbers, 0, 4);
      x2 = load32(bytes, 0) | 0;
    } else {
      x2 = 0;
    }
    const to2 = Math.trunc(numbers.length / 4);
    let x3: i32;
    if (1 < to2) {
      const bytes = cut(numbers, 4, 8);
      x3 = load32(bytes, 0) | 0;
    } else {
      x3 = 0;
    }
    const to3 = Math.trunc(numbers.length / 4);
    let x4: i32;
    if (2 < to3) {
      const bytes = cut(numbers, 8, 12);
      x4 = load32(bytes, 0) | 0;
    } else {
      x4 = 0;
    }
    const x8 = (x4 << 24) >> 24;
    const to4 = Math.trunc(numbers.length / 4);
    let x5: i32;
    if (4 < to4) {
      const bytes = cut(numbers, 16, 20);
      x5 = load32(bytes, 0) | 0;
    } else {
      x5 = 0;
    }
    const x9 = (x5 << 24) >> 24;
    const to5 = Math.trunc(numbers.length / 4);
    let x6: i32;
    if (3 < to5) {
      const bytes = cut(numbers, 12, 16);
      x6 = load32(bytes, 0) | 0;
    } else {
      x6 = 0;
    }
    const x10 = x6 === 0;
    const to6 = Math.trunc(numbers.length / 4);
    let x7: i32;
    if (5 < to6) {
      const bytes = cut(numbers, 20, 24);
      x7 = load32(bytes, 0) | 0;
    } else {
      x7 = 0;
    }
    x = new WeekData(x2, x3, x8, x9, x10, x7 >= U_MILLIS_PER_DAY);
  } else {
    x = null;
  }
  return x;
}

export function weekDataLoad(locale: LocidStorage): WeekData {
  if (!hasMonthNames(locale)) return WEEK_DATA_DEFAULT;
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result = pinned(supplementalDataForRegion(BYTES_WEEKDATA, localeGetName(locale)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return WEEK_DATA_DEFAULT;
  const numbers = result as Pinned<UResourceBundle>;
  let result2: Bytes | null;
  try {
    const x: Bytes = resourceValuePayload(numbers.resource, URES_INT_VECTOR, 4);
    const length = x.length;
    const count = Math.trunc(length / 4);
    result2 = x.subarray(0, count * 4);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  const x: WeekData | null = result2 !== null ? weekDataFromResource(result2) : null;
  if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  let week: WeekData = x;
  let result3: Pinned<Buf>;
  try {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
    ulocimpGetKeywordValueTo(localeGetName(locale), BYTES_FW, sink);
    let x3: Pinned<Buf>;
    if (chars2.len <= 64) {
      x3 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
    } else {
      const result4 = chars2.heap;
      if (result4 instanceof ThrownUErrorCode) throw result4;
      x3 = result4;
    }
    result3 = x3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = pinned(new Buf());
  }
  let found: [Bytes, i32] | null = null;
  for (let i = 0; i < 7; i++) {
    const item: Bytes = DAYS_AT_HAND[i];
    const item2 = UCAL_SUNDAY + i;
    if (isSame(item, result3.bytes())) {
      found = [item, item2];
      break;
    }
  }
  const result4: [Bytes, i32] | null = found;
  if (result4 !== null) {
    const day = result4[1];
    week = week.withFirstDayOfWeek(day);
  }
  return week;
}

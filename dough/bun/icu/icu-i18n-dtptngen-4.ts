// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { CalendarType } from "./records-2.ts";
import { DtptngenFields } from "./records-3.ts";
import { LocaleData, MapEntryVecU8ResultArcLocaleDataUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcLocaleDataUErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcLocaleDataUErrorCode, MapVacantEntryVecU8ResultArcLocaleDataUErrorCode } from "./records-6.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_CALENDAR, BYTES_DATETIMEPATTERNS, BYTES_DATETIMEPATTERNS_25_ATTIME } from "./literals.ts";
import { ICU_I18N_CALENDAR_FOR_LOCALE_CACHE } from "./tables-6.ts";
import { uresGetUnicodeStringByIndex } from "./icu-common-uresimp.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { uResourceBundleGetByKey, uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { calendarTypeName } from "./icu-i18n-calendar.ts";
import { localeDataLoad } from "./icu-i18n-calendar-2.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function dtptngenFieldsSetDateTimeFromCalendar(
  dtptngenFields: Pinned<DtptngenFields>,
  bundle: Pinned<UResourceBundle>,
  locale: LocidStorage,
): void {
  const calendars = pinned(uResourceBundleGetByKey(bundle, BYTES_CALENDAR));
  let result: CalendarType;
  try {
    const result2: Bytes = localeGetName(locale);
    let state: u32 = 0;
    const all = result2.length === 0 ? BYTES_0 : result2;
    state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, all);
    state = lent.value;
    const x: usize | null = placesFind_Fn(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.places, u64(state), (i: usize): boolean =>
      isSame(result2.length === 0 ? BYTES_0 : result2, ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.room[i].bytes()),
    );
    let x2: Pinned<LocaleData>;
    if (x !== null) {
      const result3 = ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.values.room[x];
      if (result3 instanceof ThrownUErrorCode) throw result3;
      x2 = result3;
    } else {
      let result3: Pinned<LocaleData> | ThrownUErrorCode;
      try {
        const x3 = pinned(localeDataLoad(locale));
        result3 = x3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      const result32: Pinned<LocaleData> | ThrownUErrorCode = result3;
      if (ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.length >= 1000) {
        placesClear(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.places);
        ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.length = 0;
        ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.values.length = 0;
      }
      const key = pinned(Buf.of(result2.length === 0 ? BYTES_0 : result2));
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
      const lent2 = new Ref<u32>(state2);
      oneShotHasherWrite(lent2, key.bytes());
      state2 = lent2.value;
      const hash: u64 = u64(state2);
      const at: usize | null = placesFind_Fn(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.places, hash, (i: usize): boolean =>
        isSame(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE.value.keys.room[i].bytes(), key.bytes()),
      );
      const x5: MapEntryVecU8ResultArcLocaleDataUErrorCode =
        at !== null
          ? {
              kind: MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Occupied,
              value: new MapOccupiedEntryVecU8ResultArcLocaleDataUErrorCode(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE, at),
            }
          : {
              kind: MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Vacant,
              value: new MapVacantEntryVecU8ResultArcLocaleDataUErrorCode(ICU_I18N_CALENDAR_FOR_LOCALE_CACHE, hash, key),
            };
      let x4: Pinned<LocaleData> | ThrownUErrorCode | null;
      if (x5.kind === MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Occupied) {
        const it = x5.value;
        let result4: Pinned<LocaleData> | ThrownUErrorCode;
        try {
          const to = it.map;
          const at6 = it.at;
          const old = to.value.values.room[at6];
          to.value.values.room[at6] = result32;
          result4 = old;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result4 = e;
        }
        x4 = result4;
      } else {
        const it = x5.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        to.value.keys.push(it.key);
        to.value.values.push(result32);
        placesAdd(to.value.places, hash2);
        x4 = null;
      }
      if (result32 instanceof ThrownUErrorCode) throw result32;
      x2 = result32;
    }
    result = x2.calendarType;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = CalendarType.Gregorian;
  }
  const result2: CalendarType = result;
  const findIn = (calendarType: CalendarType, tag: Bytes): Pinned<UResourceBundle> =>
    pinned(
      uResourceBundleGetByKeyWithFallback(pinned(uResourceBundleGetByKeyWithFallback(calendars, calendarTypeName(calendarType))), tag),
    );
  const find = (tag: Bytes): Pinned<UResourceBundle> => {
    let result3: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      result3 = findIn(result2, tag);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    const result32: Pinned<UResourceBundle> | ThrownUErrorCode = result3;
    if (result32 instanceof ThrownUErrorCode && !((result2 as CalendarType) === CalendarType.Gregorian))
      return findIn(CalendarType.Gregorian, tag);
    const result4 = result32 as Pinned<UResourceBundle> | ThrownUErrorCode;
    if (result4 instanceof ThrownUErrorCode) throw result4;
    return result4;
  };
  let patterns: Pinned<UResourceBundle>;
  let offset: usize;
  let result3: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result3 = find(BYTES_DATETIMEPATTERNS_25_ATTIME);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = e;
  }
  const result32: Pinned<UResourceBundle> | ThrownUErrorCode = result3;
  if (result32 instanceof ThrownUErrorCode && result32.error === 2) {
    patterns = find(BYTES_DATETIMEPATTERNS);
    offset = 9;
  } else {
    const result4 = result32 as Pinned<UResourceBundle> | ThrownUErrorCode;
    if (result4 instanceof ThrownUErrorCode) throw result4;
    patterns = result4;
    offset = 0;
  }
  const all: Lasting<Pinned<Vec<u16>>[]> = dtptngenFields.dateTimeFormats;
  for (let i = 0; i < 4; i++) {
    const format = all[i];
    format.become(uresGetUnicodeStringByIndex(patterns, offset + i));
  }
}

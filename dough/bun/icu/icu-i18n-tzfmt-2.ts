// Made by tools/from-rust/bun.sh.
import { ch, load16, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, encodeUtf16 } from "../rust/buf.ts";
import { Vec, pinned, vecOf } from "../rust/vec.ts";
import { timeForIcu } from "../rust/icu.ts";
import { USUAL_GMT_CAPACITY, U_MILLIS_PER_MINUTE, U_MILLIS_PER_SECOND } from "./constants-3.ts";
import { IsoStyle } from "./records-4.ts";
import {
  MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind,
  MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind,
} from "./records-5.ts";
import type {
  LocidStorage,
  MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  MapEntryVecU8ResultArcTimeZoneNamesUErrorCode,
} from "./records-5.ts";
import {
  MapOccupiedEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode,
  MapVacantEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode,
} from "./records-6.ts";
import { NameType } from "./records-7.ts";
import { TimeZoneFormat, TimeZoneGenericNames, TimeZoneKind, TimeZoneNames, TzfmtPatternItemKind } from "./records-10.ts";
import type { TimeZone, TzfmtPatternItem } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0 } from "./literals.ts";
import { BYTES_UNK } from "./literals-2.ts";
import { UNKNOWN_ZONE_ID } from "./tables-5.ts";
import { ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES, ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES } from "./tables-6.ts";
import { fromLatin1_3 } from "./icu-common-utf16.ts";
import { textSinkAddCodePoint_VecU16U16 } from "./icu-common-sink.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { smallUStringDeref } from "./icu-common-unistr.ts";
import { getCanonicalCldrId } from "./icu-i18n-zonemeta.ts";
import { getShortIdOf } from "./icu-i18n-zonemeta-3.ts";
import { newTimeZoneNames, timeZoneNamesDisplayName, timeZoneNamesExemplarLocationName } from "./icu-i18n-tznames.ts";
import { newTimeZoneGenericNames, timeZoneGenericNamesDisplayName, timeZoneGenericNamesGenericLocationName } from "./icu-i18n-tzgnames.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { timeZoneCurrentOffset, timeZoneGetOffset, zoneIdDeref } from "./icu-i18n-timezone.ts";
import { offsetFields, timeZoneFormatCreateInstance } from "./icu-i18n-tzfmt.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function timeZoneFormatFormatGeneric(
  timeZoneFormat: Pinned<TimeZoneFormat>,
  tz: TimeZone,
  isLong: boolean,
  date: number,
  name: Pinned<Vec<u16>>,
): void {
  let result: Pinned<TimeZoneGenericNames> | ThrownUErrorCode;
  try {
    const value = timeZoneFormat.timeZoneGenericNames;
    let x: Pinned<TimeZoneGenericNames>;
    if (value !== null) {
      x = value;
    } else {
      const result2: Bytes = localeGetName(timeZoneFormat.locale);
      let state: u32 = 0;
      const all = result2.length === 0 ? BYTES_0 : result2;
      state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, all);
      state = lent.value;
      const x2: usize | null = placesFind_Fn(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.places, u64(state), (i: usize): boolean =>
        isSame(result2.length === 0 ? BYTES_0 : result2, ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes()),
      );
      let x3: Pinned<TimeZoneGenericNames>;
      if (x2 !== null) {
        const result3 = ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.values.room[x2];
        if (result3 instanceof ThrownUErrorCode) throw result3;
        x3 = result3;
      } else {
        let result3: Pinned<TimeZoneGenericNames> | ThrownUErrorCode;
        try {
          result3 = pinned(newTimeZoneGenericNames(timeZoneFormat.locale));
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        let x4: Pinned<TimeZoneGenericNames>;
        if (!(result3 instanceof ThrownUErrorCode)) {
          const value2 = result3 as Pinned<TimeZoneGenericNames>;
          x4 = value2;
        } else {
          const code = result3.error;
          throw new ThrownUErrorCode(code);
        }
        if (ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length >= 1000) {
          placesClear(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.places);
          ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length = 0;
          ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.values.length = 0;
        }
        const key = pinned(Buf.of(result2.length === 0 ? BYTES_0 : result2));
        let state2: u32 = 0;
        state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
        const lent2 = new Ref<u32>(state2);
        oneShotHasherWrite(lent2, key.bytes());
        state2 = lent2.value;
        const hash: u64 = u64(state2);
        const at: usize | null = placesFind_Fn(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.places, hash, (i: usize): boolean =>
          isSame(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes(), key.bytes()),
        );
        const x7: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode =
          at !== null
            ? {
                kind: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Occupied,
                value: new MapOccupiedEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES, at),
              }
            : {
                kind: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Vacant,
                value: new MapVacantEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode(
                  ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES,
                  hash,
                  key,
                ),
              };
        let x6: Pinned<TimeZoneGenericNames> | ThrownUErrorCode | null;
        if (x7.kind === MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Occupied) {
          const it = x7.value;
          let result4: Pinned<TimeZoneGenericNames> | ThrownUErrorCode;
          try {
            const to = it.map;
            const at6 = it.at;
            const old = to.value.values.room[at6];
            to.value.values.room[at6] = x4;
            result4 = old;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result4 = e;
          }
          x6 = result4;
        } else {
          const it = x7.value;
          const to = it.map;
          const hash2: u64 = it.hash;
          to.value.keys.push(it.key);
          to.value.values.push(x4);
          placesAdd(to.value.places, hash2);
          x6 = null;
        }
        if (x4 instanceof ThrownUErrorCode) throw x4;
        x3 = x4;
      }
      if (timeZoneFormat.timeZoneGenericNames === null) {
        timeZoneFormat.timeZoneGenericNames = null as Pinned<TimeZoneGenericNames> | null;
        timeZoneFormat.timeZoneGenericNames = x3 as Pinned<TimeZoneGenericNames> | null;
      }
      x = timeZoneFormat.timeZoneGenericNames!;
    }
    result = x;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const names = result as Pinned<TimeZoneGenericNames>;
    timeZoneGenericNamesDisplayName(names, tz, isLong, date, name);
    return;
  }
}

export function timeZoneFormatFormatGenericLocation(timeZoneFormat: Pinned<TimeZoneFormat>, tz: TimeZone, name: Pinned<Vec<u16>>): void {
  "use cold";
  let result: Pinned<TimeZoneGenericNames> | ThrownUErrorCode;
  try {
    const value = timeZoneFormat.timeZoneGenericNames;
    let x: Pinned<TimeZoneGenericNames>;
    if (value !== null) {
      x = value;
    } else {
      const result2: Bytes = localeGetName(timeZoneFormat.locale);
      let state: u32 = 0;
      const all = result2.length === 0 ? BYTES_0 : result2;
      state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, all);
      state = lent.value;
      const x2: usize | null = placesFind_Fn(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.places, u64(state), (i: usize): boolean =>
        isSame(result2.length === 0 ? BYTES_0 : result2, ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes()),
      );
      let x3: Pinned<TimeZoneGenericNames>;
      if (x2 !== null) {
        const result3 = ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.values.room[x2];
        if (result3 instanceof ThrownUErrorCode) throw result3;
        x3 = result3;
      } else {
        let result3: Pinned<TimeZoneGenericNames> | ThrownUErrorCode;
        try {
          result3 = pinned(newTimeZoneGenericNames(timeZoneFormat.locale));
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        let x4: Pinned<TimeZoneGenericNames>;
        if (!(result3 instanceof ThrownUErrorCode)) {
          const value2 = result3 as Pinned<TimeZoneGenericNames>;
          x4 = value2;
        } else {
          const code = result3.error;
          throw new ThrownUErrorCode(code);
        }
        if (ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length >= 1000) {
          placesClear(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.places);
          ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length = 0;
          ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.values.length = 0;
        }
        const key = pinned(Buf.of(result2.length === 0 ? BYTES_0 : result2));
        let state2: u32 = 0;
        state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
        const lent2 = new Ref<u32>(state2);
        oneShotHasherWrite(lent2, key.bytes());
        state2 = lent2.value;
        const hash: u64 = u64(state2);
        const at: usize | null = placesFind_Fn(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.places, hash, (i: usize): boolean =>
          isSame(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes(), key.bytes()),
        );
        const x7: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode =
          at !== null
            ? {
                kind: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Occupied,
                value: new MapOccupiedEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode(ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES, at),
              }
            : {
                kind: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Vacant,
                value: new MapVacantEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode(
                  ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES,
                  hash,
                  key,
                ),
              };
        let x6: Pinned<TimeZoneGenericNames> | ThrownUErrorCode | null;
        if (x7.kind === MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Occupied) {
          const it = x7.value;
          let result4: Pinned<TimeZoneGenericNames> | ThrownUErrorCode;
          try {
            const to = it.map;
            const at6 = it.at;
            const old = to.value.values.room[at6];
            to.value.values.room[at6] = x4;
            result4 = old;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result4 = e;
          }
          x6 = result4;
        } else {
          const it = x7.value;
          const to = it.map;
          const hash2: u64 = it.hash;
          to.value.keys.push(it.key);
          to.value.values.push(x4);
          placesAdd(to.value.places, hash2);
          x6 = null;
        }
        if (x4 instanceof ThrownUErrorCode) throw x4;
        x3 = x4;
      }
      if (timeZoneFormat.timeZoneGenericNames === null) {
        timeZoneFormat.timeZoneGenericNames = null as Pinned<TimeZoneGenericNames> | null;
        timeZoneFormat.timeZoneGenericNames = x3 as Pinned<TimeZoneGenericNames> | null;
      }
      x = timeZoneFormat.timeZoneGenericNames!;
    }
    result = x;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const names = result as Pinned<TimeZoneGenericNames>;
    let x: Lasting<u16[]> | null;
    if (tz.kind === TimeZoneKind.Olson) {
      const zone = tz.value;
      x = zone.canonicalId;
    } else {
      const id = tz.id;
      let result2: Lasting<u16[]> | null;
      try {
        result2 = getCanonicalCldrId(zoneIdDeref(id));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = null;
      }
      x = result2;
    }
    if (x !== null) {
      const tzid: Lasting<u16[]> = x as Lasting<u16[]>;
      timeZoneGenericNamesGenericLocationName(names, tzid, name);
      return;
    }
  }
}

export function timeZoneFormatFormatExemplarLocation(timeZoneFormat: Pinned<TimeZoneFormat>, tz: TimeZone, name: Pinned<Vec<u16>>): void {
  let x: Lasting<u16[]> | null;
  if (tz.kind === TimeZoneKind.Olson) {
    const zone = tz.value;
    x = zone.canonicalId;
  } else {
    const id = tz.id;
    let result: Lasting<u16[]> | null;
    try {
      result = getCanonicalCldrId(zoneIdDeref(id));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    x = result;
  }
  const all: Lasting<Lasting<u16[]>[]> = x !== null ? [x] : [];
  let found: Pinned<Vec<u16>> | null = null;
  outer: {
    for (const item of all) {
      const item2 = pinned(timeZoneNamesExemplarLocationName(timeZoneFormat.timeZoneNames, item));
      if (item2.length !== 0) {
        found = item2;
        break outer;
      }
    }
    for (const item of [UNKNOWN_ZONE_ID] as const) {
      const item2 = pinned(timeZoneNamesExemplarLocationName(timeZoneFormat.timeZoneNames, item));
      if (item2.length !== 0) {
        found = item2;
        break outer;
      }
    }
  }
  const result: Pinned<Vec<u16>> | null = found;
  let x2: Pinned<Vec<u16>>;
  if (result !== null) {
    x2 = result;
  } else {
    const all3: Lasting<u16[]> = encodeUtf16("Unknown");
    let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      result2 = pinned(vecOf<u16>(all3));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    x2 = deferOom_VecU16(result2) ?? pinned(new Vec<u16>());
  }
  name.add(x2.all());
}

export function timeZoneFormatFormatSpecific(
  timeZoneFormat: Pinned<TimeZoneFormat>,
  tz: TimeZone,
  isLong: boolean,
  isDaylight: boolean,
  date: number,
  name: Pinned<Vec<u16>>,
): void {
  const nameType =
    isLong && !isDaylight
      ? NameType.LongStandard
      : isLong && isDaylight
        ? NameType.LongDaylight
        : !isLong && !isDaylight
          ? NameType.ShortStandard
          : NameType.ShortDaylight;
  let x: Lasting<u16[]> | null;
  if (tz.kind === TimeZoneKind.Olson) {
    const zone = tz.value;
    x = zone.canonicalId;
  } else {
    const id = tz.id;
    let result: Lasting<u16[]> | null;
    try {
      result = getCanonicalCldrId(zoneIdDeref(id));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    x = result;
  }
  if (x !== null) {
    const tzid: Lasting<u16[]> = x as Lasting<u16[]>;
    const names = timeZoneFormat.timeZoneNames;
    const rows: Bytes = timeZoneNamesDisplayName(names, tzid, nameType, date);
    const to = Math.trunc(rows.length / 2);
    for (let i = 0; i < to; i++) {
      name.push(load16(rows, i * 2));
    }
    return;
  }
}

/** Appends "GMT-08:00" if `is_long`, else "GMT-8". */
export function timeZoneFormatFormatOffsetLocalizedGmt(
  timeZoneFormat: Pinned<TimeZoneFormat>,
  offset: i32,
  isLong: boolean,
  name: Pinned<Vec<u16>>,
): void {
  const x: [u32, u32, u32] | null = offsetFields(offset);
  if (x === null) return;
  const hours = x[0];
  const minutes = x[1];
  const seconds = x[2];
  const patterns = offset >= 0 ? timeZoneFormat.positivePatterns : timeZoneFormat.negativePatterns;
  const pattern: Pinned<Vec<TzfmtPatternItem>> | null = seconds !== 0 ? patterns.hms : minutes !== 0 || isLong ? patterns.hm : patterns.h;
  if (pattern === null) return;
  let result: true | ThrownUErrorCode;
  try {
    name.reserve(USUAL_GMT_CAPACITY);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  name.add(timeZoneFormat.gmtPatternPrefix.all());
  const all: Lasting<TzfmtPatternItem[]> = pattern.all();
  for (const item of all) {
    switch (item.kind) {
      case TzfmtPatternItemKind.Text: {
        const text = item.value;
        name.add(smallUStringDeref(text));
        break;
      }
      case TzfmtPatternItemKind.Hour: {
        timeZoneFormatAppendOffsetDigits(timeZoneFormat, name, hours, isLong);
        break;
      }
      case TzfmtPatternItemKind.Minute: {
        timeZoneFormatAppendOffsetDigits(timeZoneFormat, name, minutes, true);
        break;
      }
      case TzfmtPatternItemKind.Second: {
        timeZoneFormatAppendOffsetDigits(timeZoneFormat, name, seconds, true);
        break;
      }
    }
  }
  name.add(timeZoneFormat.gmtPatternSuffix.all());
}

export function timeZoneFormatAppendOffsetDigits(
  timeZoneFormat: Pinned<TimeZoneFormat>,
  name: Pinned<Vec<u16>>,
  n: u32,
  isPadded: boolean,
): void {
  if (n >= 10 || isPadded) {
    const at = 0 + Math.trunc(n / 10);
    let x: u32;
    if (at < 10) {
      const value = timeZoneFormat.gmtOffsetDigits[at];
      x = value;
    } else {
      x = 0;
    }
    textSinkAddCodePoint_VecU16U16(name, x);
  }
  const at = n % 10;
  let x: u32;
  if (at < 10) {
    const value = timeZoneFormat.gmtOffsetDigits[at];
    x = value;
  } else {
    x = 0;
  }
  textSinkAddCodePoint_VecU16U16(name, x);
}

export function formatIsoOffset(style: IsoStyle, tz: TimeZone, date: number, name: Pinned<Vec<u16>>): void {
  let result: i32 | ThrownUErrorCode;
  try {
    const x = timeZoneGetOffset(tz, date, false);
    result = (x.rawOffset + x.dstSavings) | 0;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return;
  const offset = result as i32;
  const resolution = style.ignoresSeconds ? U_MILLIS_PER_MINUTE : U_MILLIS_PER_SECOND;
  if (style.hasZForZero && Math.abs(offset) < resolution) {
    name.push(90);
    return;
  }
  const fields: [u32, u32, u32] | null = offsetFields(offset);
  if (fields === null) return;
  const seconds = fields[2];
  const fieldCount = seconds !== 0 && !style.ignoresSeconds ? 3 : fields[1] === 0 && style.omitsZeroMinutes ? 1 : 2;
  name.push(offset <= 0 - resolution ? ch("-") : ch("+"));
  const all: Lasting<u32[]> = [fields[0], fields[1], fields[2]];
  const count = Math.min(3, fieldCount);
  for (let index = 0; index < count; index++) {
    const field = all[index];
    if (index > 0 && style.hasColons) name.push(58);
    name.pushAll((48 + ((0 + Math.trunc(field / 10)) & 0xffff)) & 0xffff, (48 + ((field % 10) & 0xffff)) & 0xffff);
  }
}

/** Appends the BCP 47 type of `tz`. */
export function formatShortId(tz: TimeZone, name: Pinned<Vec<u16>>): void {
  const shortId: Bytes | null = getShortIdOf(tz);
  if (shortId !== null) {
    const to = Math.trunc(shortId.length / 2);
    for (let i = 0; i < to; i++) {
      name.push(load16(shortId, i * 2));
    }
    return;
  }
  const parts: [u16, u16, u16] = fromLatin1_3(BYTES_UNK);
  name.pushAll(parts[0], parts[1], parts[2]);
}

/** Returns the long name at the current time. ICU4C: timezone.cpp, TimeZone::getDisplayName */
export function displayName(tz: TimeZone, isDaylight: boolean, locale: LocidStorage): Vec<u16> {
  const name = pinned(new Vec<u16>());
  let result: Pinned<TimeZoneNames> | ThrownUErrorCode;
  try {
    const name2: Bytes = localeGetName(locale);
    let state: u32 = 0;
    const all = name2.length === 0 ? BYTES_0 : name2;
    state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, all);
    state = lent.value;
    const x2: usize | null = placesFind_Fn(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.places, u64(state), (i: usize): boolean =>
      isSame(name2.length === 0 ? BYTES_0 : name2, ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes()),
    );
    let x3: Pinned<TimeZoneNames>;
    if (x2 !== null) {
      const result2 = ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.values.room[x2];
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x3 = result2;
    } else {
      let result2: Pinned<TimeZoneNames> | ThrownUErrorCode;
      try {
        result2 = pinned(newTimeZoneNames(name2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      let x4: Pinned<TimeZoneNames>;
      if (!(result2 instanceof ThrownUErrorCode)) {
        const value = result2 as Pinned<TimeZoneNames>;
        x4 = value;
      } else {
        const code = result2.error;
        throw new ThrownUErrorCode(code);
      }
      if (ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length >= 1000) {
        placesClear(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.places);
        ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length = 0;
        ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.values.length = 0;
      }
      const key = pinned(Buf.of(name2.length === 0 ? BYTES_0 : name2));
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
      const lent2 = new Ref<u32>(state2);
      oneShotHasherWrite(lent2, key.bytes());
      state2 = lent2.value;
      const hash: u64 = u64(state2);
      const at: usize | null = placesFind_Fn(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.places, hash, (i: usize): boolean =>
        isSame(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes(), key.bytes()),
      );
      const x7: MapEntryVecU8ResultArcTimeZoneNamesUErrorCode =
        at !== null
          ? {
              kind: MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Occupied,
              value: new MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES, at),
            }
          : {
              kind: MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Vacant,
              value: new MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES, hash, key),
            };
      let x6: Pinned<TimeZoneNames> | ThrownUErrorCode | null;
      if (x7.kind === MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Occupied) {
        const it = x7.value;
        let result3: Pinned<TimeZoneNames> | ThrownUErrorCode;
        try {
          const to = it.map;
          const at6 = it.at;
          const old = to.value.values.room[at6];
          to.value.values.room[at6] = x4;
          result3 = old;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        x6 = result3;
      } else {
        const it = x7.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        to.value.keys.push(it.key);
        to.value.values.push(x4);
        placesAdd(to.value.places, hash2);
        x6 = null;
      }
      if (x4 instanceof ThrownUErrorCode) throw x4;
      x3 = x4;
    }
    result = x3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return name.moved();
  const names = result as Pinned<TimeZoneNames>;
  let x: Lasting<u16[]> | null;
  if (tz.kind === TimeZoneKind.Olson) {
    const zone = tz.value;
    x = zone.canonicalId;
  } else {
    const id = tz.id;
    let result2: Lasting<u16[]> | null;
    try {
      result2 = getCanonicalCldrId(zoneIdDeref(id));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    x = result2;
  }
  const tzid: Lasting<u16[]> = x !== null ? x : [];
  const nameType = isDaylight ? NameType.LongDaylight : NameType.LongStandard;
  const now: number = timeForIcu();
  const rows: Bytes = timeZoneNamesDisplayName(names, tzid, nameType, now);
  const to = Math.trunc(rows.length / 2);
  for (let i = 0; i < to; i++) {
    name.push(load16(rows, i * 2));
  }
  if (name.length === 0) {
    let result2: Pinned<TimeZoneFormat> | ThrownUErrorCode;
    try {
      result2 = pinned(timeZoneFormatCreateInstance(locale));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (!(result2 instanceof ThrownUErrorCode)) {
      const format = result2 as Pinned<TimeZoneFormat>;
      timeZoneFormatFormatOffsetLocalizedGmt(format, timeZoneCurrentOffset(tz, isDaylight), true, name);
    }
  }
  return name.moved();
}

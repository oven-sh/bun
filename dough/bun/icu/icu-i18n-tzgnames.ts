// Made by tools/from-rust/bun.sh.
import { bitOf, load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, encodeUtf16, listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned, vecOf } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { aimed } from "../rust/pointers.ts";
import { NAME_LIMIT } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, ZID_KEY_MAX } from "./constants-3.ts";
import { DynTextBuf, DynTextSink } from "./abstract.ts";
import { ArrayVecU8129 } from "./records.ts";
import { HashMapU16sAndOptionU16sAndBoolVecU16, HashMapU16sMetaZonePeriods } from "./records-4.ts";
import {
  LikelySubtags,
  LocidFields,
  LocidStorageKind,
  Lsr,
  MapEntryU16sAndOptionU16sAndBoolVecU16Kind,
  MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind,
} from "./records-5.ts";
import type { LocidStorage, MapEntryU16sAndOptionU16sAndBoolVecU16, MapEntryVecU8ResultArcTimeZoneNamesUErrorCode } from "./records-5.ts";
import {
  MapOccupiedEntryU16sAndOptionU16sAndBoolVecU16,
  MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode,
  MapVacantEntryU16sAndOptionU16sAndBoolVecU16,
  MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode,
} from "./records-6.ts";
import { MetaZonePeriod, NameType } from "./records-7.ts";
import { SimpleFormatter, SmallChars } from "./records-9.ts";
import { TimeZoneGenericNames, TimeZoneKind, TimeZoneNames } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_COUNTRIES, BYTES_FALLBACKFORMAT } from "./literals.ts";
import { BYTES_REGIONFORMAT } from "./literals-2.ts";
import { U_ICUDATA_REGION } from "./tables-3.ts";
import { BOGUS, ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES, PERIODS, SINGLETON } from "./tables-6.ts";
import { SmallCharsAsTextSink, ToCacheOfTimeZoneGenericNames } from "./behind.ts";
import { VecU16AsTextBuf } from "./behind-2.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { arrayVecExtend_U8129 } from "./icu-common-arrayvec.ts";
import { replaceLsr } from "./icu-common-loclikely.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { likelySubtagsLoad, likelySubtagsMakeMaximizedLsrFrom } from "./icu-common-loclikelysubtags-2.ts";
import { nameOrCode } from "./icu-common-locdspnm.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_LikelySubtagsFn } from "./icu-common-umutex.ts";
import { icuCommonUlocUlocUlocGetCountry } from "./icu-common-uloc.ts";
import { getCanonicalCldrId, getCanonicalCountry } from "./icu-i18n-zonemeta.ts";
import { getZoneIdByMetazone, isPrimaryZone, loadMetaZonePeriods } from "./icu-i18n-zonemeta-2.ts";
import { isListedMetaZone } from "./icu-i18n-zonemeta-3.ts";
import { newTimeZoneNames, timeZoneNamesExemplarLocationName, timeZoneNamesFind, timeZoneNamesLoadMetaZone } from "./icu-i18n-tznames.ts";
import { timeZoneGenericNamesFormatGenericNonLocationName, timeZoneGenericNamesPartialLocationName } from "./icu-i18n-tzgnames-2.ts";
import { localeGetName, localeInit } from "./icu-common-locid.ts";
import { preloadedZoneId, timezoneFindName, zoneIdDeref } from "./icu-i18n-timezone.ts";
import { formatParts, simpleFormatterApplyPatternMinMaxArguments } from "./icu-common-simpleformatter.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";
import { staticMapWithReserved_U16sMetaZonePeriodsMetaZonePeriodsAndOptionU1lzu3c } from "./icu-common-static-map.ts";
import { deferOom_MetaZonePeriods, deferOom_VecU16 } from "./icu-common-memory.ts";
import {
  hashMapDefault_U16sAndOptionU16sAndBoolVecU16BuildHasherDef4sh3tc,
  hashMapInsert_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher,
} from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Returns the region of `locale`, or else its likely region. */
export function targetRegion(locale: LocidStorage): ArrayVecU8129 {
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
  if (x2.length !== 0) {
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
    if (x3.region.len <= 3) {
      const value: Bytes = cut(x3.region.bytes, 0, x3.region.len);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
    arrayVecExtend_U8129(new_, x5);
    return new_.copy();
  }
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
  replaceLsr(localeGetName(locale), sink, (localeId2: Bytes, lsr: Pinned<Lsr>): Pinned<Lsr> => {
    let x4: Bytes;
    if (lsr.language.len <= 11) {
      const value: Bytes = cut(lsr.language.bytes, 0, lsr.language.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    const x42: Bytes = x4;
    let holds: boolean = x42.length === 4;
    if (holds) {
      let x5: Bytes;
      if (lsr.script.len <= 4) {
        const value: Bytes = cut(lsr.script.bytes, 0, lsr.script.len);
        x5 = value;
      } else {
        x5 = NOTHING;
      }
      holds = x5.length !== 0;
    }
    let holds2: boolean = holds;
    if (!holds2) {
      let x5: Bytes;
      if (lsr.language.len <= 11) {
        const value: Bytes = cut(lsr.language.bytes, 0, lsr.language.len);
        x5 = value;
      } else {
        x5 = NOTHING;
      }
      holds2 = x5.length > 8;
    }
    if (holds2) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x6 = onceBoxGetOrInitCachingErr_LikelySubtagsFn(SINGLETON, (): Pinned<LikelySubtags> => {
      return pinned(likelySubtagsLoad());
    });
    const x5: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    return pinned(likelySubtagsMakeMaximizedLsrFrom(x6, x5 !== null ? x5 : { kind: LocidStorageKind.Constant, value: BOGUS }));
  });
  let x4: Pinned<Buf>;
  if (chars2.len <= 64) {
    x4 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result = chars2.heap;
    if (result instanceof ThrownUErrorCode) throw result;
    x4 = result;
  }
  const x42: Pinned<Buf> = x4;
  const self = pinned(icuCommonUlocUlocUlocGetCountry(x42.bytes()));
  let x3: Bytes;
  if (self.len <= 3) {
    const value: Bytes = cut(self.bytes, 0, self.len);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
  arrayVecExtend_U8129(new_, x3);
  return new_.copy();
}

/** In the key of a partial location name the empty ID stands for all IDs that the data do not list. */
export function mergeUnlistedIds(
  given: [Lasting<u16[]>, [Lasting<u16[]>, boolean] | null],
): [Lasting<u16[]>, [Lasting<u16[]>, boolean] | null] {
  const tzid: Lasting<u16[]> = given[0];
  const partial = given[1];
  if (partial === null) return [tzid, null];
  const mzid: Lasting<u16[]> = partial[0];
  const isLong = partial[1];
  const orEmpty = (id: Lasting<u16[]>, isListed: boolean): Lasting<u16[]> => {
    if (isListed) return id;
    return [];
  };
  let result: [usize, Bytes] | null;
  try {
    result = timezoneFindName(tzid);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return [orEmpty(tzid, result !== null), [orEmpty(mzid, isListedMetaZone(mzid)), isLong]];
}

export function newTimeZoneGenericNames(locale: LocidStorage): TimeZoneGenericNames {
  const name: Bytes = localeGetName(locale);
  let state: u32 = 0;
  const all = name.length === 0 ? BYTES_0 : name;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x2: usize | null = placesFind_Fn(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.places, u64(state), (i: usize): boolean =>
    isSame(name.length === 0 ? BYTES_0 : name, ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes()),
  );
  let x3: Pinned<TimeZoneNames>;
  if (x2 !== null) {
    const result = ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.values.room[x2];
    if (result instanceof ThrownUErrorCode) throw result;
    x3 = result;
  } else {
    let result: Pinned<TimeZoneNames> | ThrownUErrorCode;
    try {
      result = pinned(newTimeZoneNames(name));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: Pinned<TimeZoneNames> | ThrownUErrorCode = result;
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
    const key = pinned(Buf.of(name.length === 0 ? BYTES_0 : name));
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
      const result32: Pinned<TimeZoneNames> | ThrownUErrorCode = result3;
      x6 = result32;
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
  const x32: Pinned<TimeZoneNames> = x3;
  const format = (key: Bytes, default_: string, arguments_: usize): Pinned<SimpleFormatter> => {
    let result: Bytes | ThrownUErrorCode;
    try {
      const x: Bytes = uResourceBundleGetStringByKeyWithFallback(x32.zoneStrings, key);
      const to = Math.trunc(x.length / 2);
      let x4: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x.subarray(0, to2 * 2);
        x4 = units;
      } else {
        x4 = listed([]);
      }
      const to2 = Math.trunc(x4.length / 2);
      let count = 0;
      for (let i = 0; i < to2; i++) {
        const item = load16(x4, i * 2);
        if (item === 0) break;
        count++;
      }
      result = bytesViewSlice_U162RangeUsize(x4.subarray(0, to2 * 2), [0, count]);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: Bytes | ThrownUErrorCode = result;
    let pattern: Pinned<Vec<u16>>;
    done: {
      if (!(result2 instanceof ThrownUErrorCode)) {
        const pattern2: Bytes = result2 as Bytes;
        if (Math.trunc(pattern2.length / 2) !== 0) {
          const to = Math.trunc(pattern2.length / 2);
          const all2 = pinned(new Vec<u16>());
          all2.reserve(0 + to);
          for (let i = 0; i < to; i++) {
            all2.push(load16(pattern2, i * 2));
          }
          pattern = all2;
          break done;
        }
      }
      const all2: Lasting<u16[]> = encodeUtf16(default_);
      let result3: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        result3 = pinned(vecOf<u16>(all2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      const result32: Pinned<Vec<u16>> | ThrownUErrorCode = result3;
      pattern = deferOom_VecU16(result32) ?? pinned(new Vec<u16>());
    }
    const pattern2: Pinned<Vec<u16>> = pattern;
    const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
    const x4 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern2.all(), arguments_, arguments_);
    return formatter;
  };
  const regionFormat = format(BYTES_REGIONFORMAT, "{0}", 1);
  const fallbackFormat = format(BYTES_FALLBACKFORMAT, "{1} ({0})", 2);
  const targetRegion2 = pinned(targetRegion(locale));
  const cache = hashMapDefault_U16sAndOptionU16sAndBoolVecU16BuildHasherDef4sh3tc();
  const names = pinned(new TimeZoneGenericNames(locale, x32, regionFormat.moved(), fallbackFormat.moved(), targetRegion2.moved(), cache));
  const tzid: Lasting<u16[]> | null = preloadedZoneId();
  if (tzid !== null) timeZoneGenericNamesLoadStrings(names, tzid);
  return names.moved();
}

/** Caches the location name and the partial location names of a zone. */
export function timeZoneGenericNamesLoadStrings(timeZoneGenericNames: Pinned<TimeZoneGenericNames>, tzid: Lasting<u16[]>): void {
  "use cold";
  const room = pinned(new Vec<u16>());
  timeZoneGenericNamesGenericLocationName(timeZoneGenericNames, tzid, room);
  let state: u32 = 0;
  state = Math.imul((state ^ tzid.length) >>> 0, 0x1000193) >>> 0;
  for (const item of tzid) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x: usize | null = placesFind_Fn(PERIODS.places, u64(state), (i: usize): boolean =>
    isSameList<u16>(tzid, PERIODS.keys.room[i], (x, y) => x === y),
  );
  let x2: Lasting<MetaZonePeriod[]> | null;
  if (x !== null) {
    x2 = PERIODS.values.room[x];
  } else {
    const f = (): Lasting<MetaZonePeriod[]> | null => {
      let result: Pinned<Vec<MetaZonePeriod>> | null;
      try {
        const x3: Pinned<Vec<MetaZonePeriod>> | null = loadMetaZonePeriods(tzid);
        if (x3 === null) return null;
        result = x3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      const result2: Pinned<Vec<MetaZonePeriod>> | null = result;
      if (result2 === null) return null;
      const periods = result2;
      let result3: Lasting<MetaZonePeriod[]> | ThrownUErrorCode;
      try {
        let result4: [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null] | ThrownUErrorCode;
        try {
          result4 = staticMapWithReserved_U16sMetaZonePeriodsMetaZonePeriodsAndOptionU1lzu3c(
            PERIODS,
            (
              map: Pinned<HashMapU16sMetaZonePeriods>,
            ): [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null] => {
              let state2: u32 = 0;
              state2 = Math.imul((state2 ^ tzid.length) >>> 0, 0x1000193) >>> 0;
              for (const item of tzid) {
                state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
              }
              const x4: usize | null = placesFind_Fn(map.places, u64(state2), (i: usize): boolean =>
                isSameList<u16>(tzid, map.keys.room[i], (x, y) => x === y),
              );
              if (x4 !== null) {
                const found: Lasting<MetaZonePeriod[]> = map.values.room[x4];
                return [found, [tzid, (): Lasting<MetaZonePeriod[]> => periods.all()]];
              }
              const finish = (): Lasting<MetaZonePeriod[]> => periods.all();
              const value: Lasting<MetaZonePeriod[]> = finish();
              hashMapInsert_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(map, tzid, value);
              return [value, null];
            },
          );
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result4 = e;
        }
        const result42: [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null] | ThrownUErrorCode = result4;
        if (result42 instanceof ThrownUErrorCode) throw result42;
        result3 = result42[0];
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      const result32: Lasting<MetaZonePeriod[]> | ThrownUErrorCode = result3;
      return deferOom_MetaZonePeriods(result32);
    };
    x2 = f();
  }
  const periods: Lasting<MetaZonePeriod[]> = x2 !== null ? x2 : [];
  for (const item of periods) {
    if (item.mzid.length === 0) continue;
    const mzid: Lasting<u16[]> = item.mzid;
    let x3: Bytes;
    if (timeZoneGenericNames.targetRegion.length <= 129) {
      const value: Bytes = cut(timeZoneGenericNames.targetRegion.units, 0, timeZoneGenericNames.targetRegion.length);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    const goldenId: Bytes | null = getZoneIdByMetazone(mzid, x3);
    let holds: boolean;
    if (goldenId !== null) {
      const to = Math.trunc(goldenId.length / 2);
      holds = to === tzid.length && allFrom(0, to, i => load16(goldenId, i * 2) === tzid[i]);
    } else {
      holds = false;
    }
    if (holds) continue;
    const all: Lasting<[boolean, NameType][]> = [
      [true, NameType.LongGeneric],
      [false, NameType.ShortGeneric],
    ];
    for (const item2 of all) {
      const isLong = item2[0];
      const nameType = item2[1];
      const x4: Bytes | null = timeZoneNamesFind(
        timeZoneGenericNames.timeZoneNames,
        timeZoneGenericNames.timeZoneNames.loaded.metaZones,
        mzid,
        timeZoneNamesLoadMetaZone,
        nameType,
      );
      const mzName: Bytes = x4 !== null ? x4 : listed([]);
      if (Math.trunc(mzName.length / 2) !== 0) {
        timeZoneGenericNamesAppendCached(timeZoneGenericNames, [tzid, [mzid, isLong]], room, (new_: Pinned<Vec<u16>>): void => {
          timeZoneGenericNamesPartialLocationName(timeZoneGenericNames, tzid, mzid, mzName, new_);
        });
      }
    }
  }
}

/** Appends the non-location name, or else the location name, or nothing. */
export function timeZoneGenericNamesDisplayName(
  timeZoneGenericNames: Pinned<TimeZoneGenericNames>,
  tz: TimeZone,
  isLong: boolean,
  date: number,
  name: Pinned<Vec<u16>>,
): void {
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
  if (x === null) return;
  const tzid: Lasting<u16[]> = x as Lasting<u16[]>;
  const start = name.length;
  timeZoneGenericNamesFormatGenericNonLocationName(timeZoneGenericNames, tz, tzid, isLong, date, name);
  if (name.length === start) {
    timeZoneGenericNamesGenericLocationName(timeZoneGenericNames, tzid, name);
    return;
  }
}

export function timeZoneGenericNamesGenericLocationName(
  timeZoneGenericNames: Pinned<TimeZoneGenericNames>,
  tzid: Lasting<u16[]>,
  name: Pinned<Vec<u16>>,
): void {
  "use inline";
  if (tzid.length >= 1 && tzid.length <= ZID_KEY_MAX) {
    timeZoneGenericNamesAppendCached(timeZoneGenericNames, [tzid, null], name, (new_: Pinned<Vec<u16>>): void => {
      timeZoneGenericNamesLocationName(timeZoneGenericNames, tzid, new_);
    });
    return;
  }
}

export function timeZoneGenericNamesAppendCached(
  timeZoneGenericNames: Pinned<TimeZoneGenericNames>,
  key: [Lasting<u16[]>, [Lasting<u16[]>, boolean] | null],
  name: Pinned<Vec<u16>>,
  make: (a: Pinned<Vec<u16>>) => void,
): void {
  const key2: [Lasting<u16[]>, [Lasting<u16[]>, boolean] | null] = mergeUnlistedIds(key);
  let state: u32 = 0;
  const all: Lasting<u16[]> = key2[0];
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  for (const item of all) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x: [Lasting<u16[]>, boolean] | null = key2[1];
  state = Math.imul((state ^ usizeOfInt(bitOf(x !== null))) >>> 0, 0x1000193) >>> 0;
  if (x !== null) {
    const all2: Lasting<u16[]> = x[0];
    state = Math.imul((state ^ all2.length) >>> 0, 0x1000193) >>> 0;
    for (const item of all2) {
      state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
    }
    state = Math.imul((state ^ bitOf(x[1])) >>> 0, 0x1000193) >>> 0;
  }
  const x2: usize | null = placesFind_Fn(timeZoneGenericNames.cache.places, u64(state), (i: usize): boolean => {
    const pair: [Lasting<u16[]>, [Lasting<u16[]>, boolean] | null] = timeZoneGenericNames.cache.keys.room[i];
    const x2: [Lasting<u16[]>, boolean] | null = key2[1];
    const y: [Lasting<u16[]>, boolean] | null = pair[1];
    return (
      isSameList<u16>(key2[0], pair[0], (x, y) => x === y) &&
      (x2 === null || y === null ? x2 === null && y === null : isSameList<u16>(x2[0], y[0], (x, y) => x === y) && x2[1] === y[1])
    );
  });
  if (x2 !== null) {
    const cached = timeZoneGenericNames.cache.values.room[x2];
    name.add(cached.all());
    return;
  }
  const new_ = pinned(new Vec<u16>());
  make(new_);
  const all2: Lasting<u16[]> = new_.all();
  let count = 0;
  for (const item of all2) {
    if (item === 0) break;
    count++;
  }
  let x3: Lasting<u16[]>;
  if (count <= new_.length) {
    const value: Lasting<u16[]> = subarray(new_.room, 0, count);
    x3 = value;
  } else {
    x3 = [];
  }
  new_.truncate(x3.length);
  if (new_.length < NAME_LIMIT) {
    name.add(new_.all());
    let result: Pinned<Vec<u16>> | null | ThrownUErrorCode;
    try {
      let state2: u32 = 0;
      const all3: Lasting<u16[]> = key2[0];
      state2 = Math.imul((state2 ^ all3.length) >>> 0, 0x1000193) >>> 0;
      for (const item of all3) {
        state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
      }
      const x5: [Lasting<u16[]>, boolean] | null = key2[1];
      state2 = Math.imul((state2 ^ usizeOfInt(bitOf(x5 !== null))) >>> 0, 0x1000193) >>> 0;
      if (x5 !== null) {
        const all4: Lasting<u16[]> = x5[0];
        state2 = Math.imul((state2 ^ all4.length) >>> 0, 0x1000193) >>> 0;
        for (const item of all4) {
          state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
        }
        state2 = Math.imul((state2 ^ bitOf(x5[1])) >>> 0, 0x1000193) >>> 0;
      }
      const hash: u64 = u64(state2);
      const at: usize | null = placesFind_Fn(timeZoneGenericNames.cache.places, hash, (i: usize): boolean => {
        const pair: [Lasting<u16[]>, [Lasting<u16[]>, boolean] | null] = timeZoneGenericNames.cache.keys.room[i];
        const x7: [Lasting<u16[]>, boolean] | null = pair[1];
        const y: [Lasting<u16[]>, boolean] | null = key2[1];
        return (
          isSameList<u16>(pair[0], key2[0], (x, y) => x === y) &&
          (x7 === null || y === null ? x7 === null && y === null : isSameList<u16>(x7[0], y[0], (x, y) => x === y) && x7[1] === y[1])
        );
      });
      const x6: MapEntryU16sAndOptionU16sAndBoolVecU16 =
        at !== null
          ? {
              kind: MapEntryU16sAndOptionU16sAndBoolVecU16Kind.Occupied,
              value: new MapOccupiedEntryU16sAndOptionU16sAndBoolVecU16(new ToCacheOfTimeZoneGenericNames(timeZoneGenericNames), at),
            }
          : {
              kind: MapEntryU16sAndOptionU16sAndBoolVecU16Kind.Vacant,
              value: new MapVacantEntryU16sAndOptionU16sAndBoolVecU16(new ToCacheOfTimeZoneGenericNames(timeZoneGenericNames), hash, key2),
            };
      let x4: Pinned<Vec<u16>> | null;
      if (x6.kind === MapEntryU16sAndOptionU16sAndBoolVecU16Kind.Occupied) {
        const it = x6.value;
        const to = it.map;
        const at6 = it.at;
        const old = pinned(aimed<HashMapU16sAndOptionU16sAndBoolVecU16>(to).values.room[at6].moved());
        aimed<HashMapU16sAndOptionU16sAndBoolVecU16>(to).values.room[at6].become(new_);
        x4 = old;
      } else {
        const it = x6.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        aimed<HashMapU16sAndOptionU16sAndBoolVecU16>(to).keys.push(it.key);
        aimed<HashMapU16sAndOptionU16sAndBoolVecU16>(to).values.push(new_);
        placesAdd(aimed<HashMapU16sAndOptionU16sAndBoolVecU16>(to).places, hash2);
        x4 = null;
      }
      result = x4;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    return;
  }
}

/** Appends a name such as "Germany Time" or "Los Angeles Time", or nothing if the zone has no country. */
export function timeZoneGenericNamesLocationName(
  timeZoneGenericNames: Pinned<TimeZoneGenericNames>,
  tzid: Lasting<u16[]>,
  name: Pinned<Vec<u16>>,
): void {
  const country: Pinned<ArrayVecU8129> | null = getCanonicalCountry(tzid);
  if (country !== null) {
    let x: Bytes;
    if (country.length <= 129) {
      const value: Bytes = cut(country.units, 0, country.length);
      x = value;
    } else {
      x = NOTHING;
    }
    const isPrimary = isPrimaryZone(tzid, x);
    const location = pinned(timeZoneGenericNamesCountryOrCity(timeZoneGenericNames, tzid, isPrimary ? country : null));
    const all: Lasting<Lasting<u16[]>[]> = [location.all()];
    const appendTo: DynTextBuf = new VecU16AsTextBuf(name);
    const all2: Lasting<u16[]> =
      timeZoneGenericNames.regionFormat.compiledPattern.length === 0 ? [0] : timeZoneGenericNames.regionFormat.compiledPattern.all();
    let x2: Lasting<u16[]>;
    if (1 <= all2.length) {
      const value: Lasting<u16[]> = subarray(all2, 1);
      x2 = value;
    } else {
      x2 = [];
    }
    formatParts(x2, all, appendTo);
    return;
  }
}

/** Returns the display name of `country`, or else the exemplar city of `tzid`. */
export function timeZoneGenericNamesCountryOrCity(
  timeZoneGenericNames: Pinned<TimeZoneGenericNames>,
  tzid: Lasting<u16[]>,
  country: Pinned<ArrayVecU8129> | null,
): Vec<u16> {
  if (country !== null) {
    let x: Bytes;
    if (country.length <= 129) {
      const value: Bytes = cut(country.units, 0, country.length);
      x = value;
    } else {
      x = NOTHING;
    }
    return nameOrCode(timeZoneGenericNames.locale, U_ICUDATA_REGION, BYTES_COUNTRIES, x);
  }
  return timeZoneNamesExemplarLocationName(timeZoneGenericNames.timeZoneNames, tzid);
}

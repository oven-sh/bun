// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { lastPositionFrom, positionFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar, listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { MZID_MAX } from "./constants-2.ts";
import { U_INTERNAL_PROGRAM_ERROR, U_RESOURCE_TYPE_MISMATCH, ZID_KEY_MAX } from "./constants-3.ts";
import { ArrayVecU8129 } from "./records.ts";
import { HashMapU16sMetaZonePeriods, HashMapU16sOptionBytesViewU162s7 } from "./records-4.ts";
import { LoadedNames } from "./records-5.ts";
import { MetaZonePeriod, NameType, NamesLoader, Opened } from "./records-7.ts";
import { ResourceValue } from "./records-8.ts";
import { TimeZoneNames, UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_ZONESTRINGS } from "./literals-3.ts";
import { TZNAMES_KEYS_AT_HAND, UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_ZONE } from "./tables-3.ts";
import { MZ_PREFIX } from "./tables-5.ts";
import { BYTES_VIEW_EMPTY_U162, PERIODS } from "./tables-6.ts";
import { NamesLoaderAsResourceSink } from "./behind.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { getCanonicalCountry } from "./icu-i18n-zonemeta.ts";
import { getMetazoneId, loadMetaZonePeriods } from "./icu-i18n-zonemeta-2.ts";
import { preloadedZoneId } from "./icu-i18n-timezone.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { staticMapWithReserved_U16sMetaZonePeriodsMetaZonePeriodsAndOptionU1lzu3c } from "./icu-common-static-map.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable, resourceValueIsNoInheritanceMarker } from "./icu-common-uresdata-2.ts";
import { deferOom_MetaZonePeriods, deferOom_VecU16 } from "./icu-common-memory.ts";
import {
  hashMapDefault_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl,
  hashMapInsert_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher,
  hashMapInsert_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl,
} from "./model-hashbrown-map.ts";

export function namesLoaderDefault(): NamesLoader {
  "use inline";
  return new NamesLoader([null, null, null, null, null, null, null], [false, false, false, false, false, false, false]);
}

/** Keeps the first name of each type: the most specific bundle comes first. */
export function namesLoaderPut(namesLoader: Pinned<NamesLoader>, value: ResourceValue): void {
  const self = resourceValueGetTable(value);
  const origin = self.origin;
  const keys = self.keys;
  const items = self.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value2 = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value3: usize | null = indexOfChar(key, 0);
    const to = value3 !== null ? value3 : 0;
    let x: Bytes;
    if (to <= key.length) {
      const value4: Bytes = cut(key, 0, to);
      x = value4;
    } else {
      x = NOTHING;
    }
    const index: usize | null = positionFrom(0, 7, i2 => isSame(TZNAMES_KEYS_AT_HAND[i2], x));
    if (index !== null) {
      let x2: boolean;
      if (index < 7) {
        const value4 = namesLoader.isFound[index];
        x2 = value4;
      } else {
        x2 = false;
      }
      if (!x2) {
        if (!resourceValueIsNoInheritanceMarker(value2)) {
          const x3: Bytes | null = resGetDataString(value2.entry.data, value2.res);
          if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
          const to2 = Math.trunc(x3.length / 2);
          let x4: Bytes;
          if (to2 > 0) {
            const to3 = to2 - 1;
            const units: Bytes = x3.subarray(0, to3 * 2);
            x4 = units;
          } else {
            x4 = listed([]);
          }
          const to3 = Math.trunc(x4.length / 2);
          let count = 0;
          for (let i2 = 0; i2 < to3; i2++) {
            const item = load16(x4, i2 * 2);
            if (item === 0) break;
            count++;
          }
          const name: Bytes = bytesViewSlice_U162RangeUsize(x4.subarray(0, to3 * 2), [0, count]);
          if (index < 7) namesLoader.names[index] = name;
        }
        if (index < 7) namesLoader.isFound[index] = true as boolean;
      }
    }
  }
}

export function loadedNamesDefault(): LoadedNames {
  "use inline";
  return new LoadedNames(
    hashMapDefault_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(),
    hashMapDefault_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(),
  );
}

export function newTimeZoneNames(localeName: Bytes): TimeZoneNames {
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(U_ICUDATA_ZONE, localeName, UResOpenType.LocaleDefaultRoot, lent));
  const names = pinned(new TimeZoneNames(uResourceBundleGetByKeyWithFallback(bundle, BYTES_ZONESTRINGS), loadedNamesDefault()));
  const tzid: Lasting<u16[]> | null = preloadedZoneId();
  if (tzid !== null) timeZoneNamesLoadStrings(names, tzid);
  return names.moved();
}

/** Caches the names of a zone and of its meta zones. */
export function timeZoneNamesLoadStrings(timeZoneNames: Pinned<TimeZoneNames>, tzid: Lasting<u16[]>): void {
  "use cold";
  if (tzid.length > ZID_KEY_MAX) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  const x: Bytes | null = timeZoneNamesFind(
    timeZoneNames,
    timeZoneNames.loaded.timeZones,
    tzid,
    timeZoneNamesLoadTimeZone,
    NameType.LongGeneric,
  );
  let state: u32 = 0;
  state = Math.imul((state ^ tzid.length) >>> 0, 0x1000193) >>> 0;
  for (const item of tzid) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x2: usize | null = placesFind_Fn(PERIODS.places, u64(state), (i: usize): boolean =>
    isSameList<u16>(tzid, PERIODS.keys.room[i], (x, y) => x === y),
  );
  let x3: Lasting<MetaZonePeriod[]> | null;
  if (x2 !== null) {
    x3 = PERIODS.values.room[x2];
  } else {
    const f = (): Lasting<MetaZonePeriod[]> | null => {
      let result: Pinned<Vec<MetaZonePeriod>> | null;
      try {
        const x4: Pinned<Vec<MetaZonePeriod>> | null = loadMetaZonePeriods(tzid);
        if (x4 === null) return null;
        result = x4;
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
              const x5: usize | null = placesFind_Fn(map.places, u64(state2), (i: usize): boolean =>
                isSameList<u16>(tzid, map.keys.room[i], (x, y) => x === y),
              );
              if (x5 !== null) {
                const found: Lasting<MetaZonePeriod[]> = map.values.room[x5];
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
    x3 = f();
  }
  const periods: Lasting<MetaZonePeriod[]> = x3 !== null ? x3 : [];
  for (const item of periods) {
    const mzid: Lasting<u16[]> = item.mzid;
    if (mzid.length > MZID_MAX) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    const x4: Bytes | null = timeZoneNamesFind(
      timeZoneNames,
      timeZoneNames.loaded.metaZones,
      mzid,
      timeZoneNamesLoadMetaZone,
      NameType.LongGeneric,
    );
  }
}

/** The empty ID has no names but a location. */
export function timeZoneNamesLoadTimeZone(timeZoneNames: Pinned<TimeZoneNames>, tzid: Lasting<u16[]>): Lasting<(Bytes | null)[]> {
  let names: Lasting<(Bytes | null)[]> = [null, null, null, null, null, null, null];
  if (tzid.length <= ZID_KEY_MAX) {
    const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
    const all = new_.units;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of tzid) {
      const at = item >>> 5;
      const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
      if (item2 === 0) break;
      all2.push(item2);
    }
    const all3 = all2;
    const all4: Lasting<u8[]> = all3.all();
    const count = Math.min(129, all4.length);
    for (let i = 0; i < count; i++) {
      const unit = all4[i];
      all[i] = unit;
      new_.length = (new_.length + 1) & 255;
    }
    const key = pinned(new_.copy());
    let x: Bytes;
    if (key.length <= 129) {
      const value: Bytes = cut(key.units, 0, key.length);
      x = value;
    } else {
      x = NOTHING;
    }
    for (let i = 0; i < x.length; i++) {
      if (x[i] !== ch("/")) continue;
      x[i] = ch(":");
    }
    let x2: Bytes;
    if (key.length <= 129) {
      const value: Bytes = cut(key.units, 0, key.length);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    const loader = pinned(namesLoaderDefault());
    let result: true | ThrownUErrorCode;
    try {
      uresGetAllItemsWithFallback(timeZoneNames.zoneStrings, x2, new NamesLoaderAsResourceSink(loader));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    names = loader.names.slice();
  }
  if (tzid.length === 0) {
    let x: Lasting<(Bytes | null)[]>;
    if (1 <= 7) {
      const value: Lasting<(Bytes | null)[]> = subarray(names, 1, 7);
      x = value;
    } else {
      x = [];
    }
    x.fill(null);
  }
  return names.slice();
}

export function timeZoneNamesLoadMetaZone(timeZoneNames: Pinned<TimeZoneNames>, mzid: Lasting<u16[]>): Lasting<(Bytes | null)[]> {
  if (mzid.length > MZID_MAX) return [null, null, null, null, null, null, null];
  const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
  const all = new_.units;
  const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  outer: {
    for (const item of [MZ_PREFIX[0], MZ_PREFIX[1], MZ_PREFIX[2], MZ_PREFIX[3], MZ_PREFIX[4]] as const) {
      const at = item >>> 5;
      const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
      if (item2 === 0) break outer;
      all2.push(item2);
    }
    for (const item of mzid) {
      const at = item >>> 5;
      const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
      if (item2 === 0) break outer;
      all2.push(item2);
    }
  }
  const all3 = all2;
  const all4: Lasting<u8[]> = all3.all();
  const count = Math.min(129, all4.length);
  for (let i = 0; i < count; i++) {
    const unit = all4[i];
    all[i] = unit;
    new_.length = (new_.length + 1) & 255;
  }
  let x: Bytes;
  if (new_.length <= 129) {
    const value: Bytes = cut(new_.units, 0, new_.length);
    x = value;
  } else {
    x = NOTHING;
  }
  const loader = pinned(namesLoaderDefault());
  let result: true | ThrownUErrorCode;
  try {
    uresGetAllItemsWithFallback(timeZoneNames.zoneStrings, x, new NamesLoaderAsResourceSink(loader));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return loader.names.slice();
}

export function timeZoneNamesFind(
  timeZoneNames: Pinned<TimeZoneNames>,
  loaded: Pinned<HashMapU16sOptionBytesViewU162s7>,
  id: Lasting<u16[]>,
  load: (a: Pinned<TimeZoneNames>, b: Lasting<u16[]>) => Lasting<(Bytes | null)[]>,
  nameType: NameType,
): Bytes | null {
  let state: u32 = 0;
  state = Math.imul((state ^ id.length) >>> 0, 0x1000193) >>> 0;
  for (const item of id) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x: usize | null = placesFind_Fn(loaded.places, u64(state), (i: usize): boolean =>
    isSameList<u16>(id, loaded.keys.room[i], (x, y) => x === y),
  );
  if (x !== null) {
    const names: Lasting<(Bytes | null)[]> = loaded.values.room[x];
    let x2: Bytes | null;
    if (nameType < 7) {
      const value = names[nameType];
      x2 = value;
    } else {
      x2 = null;
    }
    return x2;
  }
  const names: Lasting<(Bytes | null)[]> = load(timeZoneNames, id);
  let result: Lasting<(Bytes | null)[]> | null | ThrownUErrorCode;
  try {
    result = hashMapInsert_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(loaded, id, names);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let x2: Bytes | null;
  if (nameType < 7) {
    const value = names[nameType];
    x2 = value;
  } else {
    x2 = null;
  }
  return x2;
}

/** Returns the name of the zone, or else the name of its meta zone at `date`. */
export function timeZoneNamesDisplayName(
  timeZoneNames: Pinned<TimeZoneNames>,
  tzid: Lasting<u16[]>,
  nameType: NameType,
  date: number,
): Bytes {
  const own: Bytes | null = timeZoneNamesFind(timeZoneNames, timeZoneNames.loaded.timeZones, tzid, timeZoneNamesLoadTimeZone, nameType);
  if (own !== null && Math.trunc(own.length / 2) !== 0) return own;
  const x: Lasting<u16[]> | null = getMetazoneId(tzid, date);
  let x2: Bytes;
  if (x !== null) {
    const x3: Bytes | null = timeZoneNamesFind(timeZoneNames, timeZoneNames.loaded.metaZones, x, timeZoneNamesLoadMetaZone, nameType);
    x2 = x3 !== null ? x3 : listed([]);
  } else {
    x2 = BYTES_VIEW_EMPTY_U162;
  }
  return x2;
}

/** Falls back to the last segment of the ID if the zone has a country. */
export function timeZoneNamesExemplarLocationName(timeZoneNames: Pinned<TimeZoneNames>, tzid: Lasting<u16[]>): Vec<u16> {
  const name: Bytes | null = timeZoneNamesFind(
    timeZoneNames,
    timeZoneNames.loaded.timeZones,
    tzid,
    timeZoneNamesLoadTimeZone,
    NameType.ExemplarLocation,
  );
  if (name !== null || tzid.length > ZID_KEY_MAX || getCanonicalCountry(tzid) === null) {
    const rows: Bytes = name !== null ? name : listed([]);
    const to = Math.trunc(rows.length / 2);
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const all = pinned(new Vec<u16>());
      all.reserve(0 + to);
      for (let i = 0; i < to; i++) {
        all.push(load16(rows, i * 2));
      }
      result = all;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    return (deferOom_VecU16(result) ?? pinned(new Vec<u16>())).moved();
  }
  const slash: usize | null = lastPositionFrom(0, tzid.length, i => tzid[i] === 47);
  const slash2: usize | null = slash !== null && slash > 0 ? slash : null;
  let x: Lasting<u16[]>;
  if (slash2 !== null) {
    const from = slash2 + 1;
    let x2: Lasting<u16[]>;
    if (from <= tzid.length) {
      const value: Lasting<u16[]> = subarray(tzid, from);
      x2 = value;
    } else {
      x2 = [];
    }
    x = x2;
  } else {
    x = [];
  }
  let result: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    const all = pinned(new Vec<u16>());
    all.reserve(0 + x.length);
    for (const item of x) {
      all.push(item === 95 ? 32 : item);
    }
    result = all;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return (deferOom_VecU16(result) ?? pinned(new Vec<u16>())).moved();
}

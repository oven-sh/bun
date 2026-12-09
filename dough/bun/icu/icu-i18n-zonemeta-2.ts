// Made by tools/from-rust/bun.sh.
import { bitOf, ch, i64, load16, u64, wrapI64 } from "dough";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { U_MILLIS_PER_DAY, U_MILLIS_PER_HOUR, U_MILLIS_PER_MINUTE, ZID_KEY_MAX } from "./constants-3.ts";
import { ArrayVecU8129 } from "./records.ts";
import { CowU32sKind } from "./records-2.ts";
import { HashMapOptionU8s2Bool, HashMapU16sMetaZonePeriods } from "./records-4.ts";
import { MetaZonePeriod } from "./records-7.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import type { ZoneId } from "./records-11.ts";
import { BYTES_001 } from "./literals.ts";
import { BYTES_MAPTIMEZONES, BYTES_METAZONEINFO, BYTES_PRIMARYZONES } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { DEFAULT_PERIOD, META_ZONES } from "./tables-3.ts";
import { CANONICAL, HAS_SINGLE_ZONE, MAP_TIMEZONES, METAZONE_INFO, PERIODS, PRIMARY_ZONES } from "./tables-6.ts";
import { bytesViewSliceClamped_U162 } from "./icu-common-bytes.ts";
import { uresGetStringByIndex } from "./icu-common-uresimp.ts";
import { fieldsToDay } from "./icu-i18n-gregoimp.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { onceBoxInitialize_UResourceBundleFn } from "./icu-common-umutex.ts";
import { getCanonicalCldrId, internId } from "./icu-i18n-zonemeta.ts";
import { tzEnumerationCached, tzEnumerationInRegion, zoneIdDeref } from "./icu-i18n-timezone.ts";
import { timeZoneGetCanonicalId } from "./icu-i18n-timezone-2.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByKey,
  uResourceBundleGetNextResource,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import {
  staticMapWithReserved_OptionU8s2BoolBoolAndOptionOptionU8s2AndFnFn,
  staticMapWithReserved_U16sMetaZonePeriodsMetaZonePeriodsAndOptionU1lzu3c,
} from "./icu-common-static-map.ts";
import { slicesEqual_U16 } from "./icu-common-slice-ext.ts";
import { deferOom_MetaZonePeriods, deferOom_U16s } from "./icu-common-memory.ts";
import {
  hashMapInsert_OptionU8s2BoolBuildHasherDefaultOneShotHasher,
  hashMapInsert_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher,
} from "./model-hashbrown-map.ts";

/** Returns whether `tzid` is the only zone of `country`, or else its primary zone. */
export function isPrimaryZone(tzid: Lasting<u16[]>, country: Bytes): boolean {
  const country2: Bytes = 2 <= country.length ? cut(country, 0, 2) : country;
  const key: u8 | null = 0 < country2.length ? country2[0] : null;
  const key2: u8 | null = 1 < country2.length ? country2[1] : null;
  const countZones = (): boolean => {
    let result: usize | ThrownUErrorCode;
    try {
      const x2 = pinned(
        tzEnumerationInRegion(
          pinned(tzEnumerationCached(CANONICAL, (id: Lasting<u16[]>): boolean => slicesEqual_U16(getCanonicalCldrId(id), id))),
          country2,
        ),
      ).map;
      let x: Lasting<u32[]>;
      if (x2.kind === CowU32sKind.Borrowed) {
        const it: Lasting<u32[]> = x2.value;
        x = it;
      } else {
        const it = x2.value;
        x = it.all();
      }
      const x3: Lasting<u32[]> = x;
      result = x3.length;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: usize | ThrownUErrorCode = result;
    let result3: [boolean, [[u8 | null, u8 | null], () => boolean] | null] | ThrownUErrorCode;
    try {
      result3 = staticMapWithReserved_OptionU8s2BoolBoolAndOptionOptionU8s2AndFnFn(
        HAS_SINGLE_ZONE,
        (map: Pinned<HashMapOptionU8s2Bool>): [boolean, [[u8 | null, u8 | null], () => boolean] | null] => {
          const new_: [[u8 | null, u8 | null], () => boolean] = [
            [key, key2],
            (): boolean => {
              const x2: usize | ThrownUErrorCode = result2;
              const y = 1 as usize | ThrownUErrorCode;
              return x2 instanceof ThrownUErrorCode
                ? y instanceof ThrownUErrorCode && x2.error === y.error
                : !(y instanceof ThrownUErrorCode) && x2 === y;
            },
          ];
          let state: u32 = 0;
          const parts: [u8 | null, u8 | null] = new_[0];
          const all: Lasting<(u8 | null)[]> = [parts[0], parts[1]];
          state = Math.imul((state ^ 2) >>> 0, 0x1000193) >>> 0;
          for (const item of [parts[0], parts[1]] as const) {
            state = Math.imul((state ^ usizeOfInt(bitOf(item !== null))) >>> 0, 0x1000193) >>> 0;
            if (item !== null) state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
          }
          const x2: usize | null = placesFind_Fn(map.places, u64(state), (i: usize): boolean => {
            const parts2: [u8 | null, u8 | null] = map.keys.room[i];
            const pair: [u8 | null, u8 | null] = new_[0];
            return pair[0] === [parts2[0], parts2[1]][0] && pair[1] === [parts2[0], parts2[1]][1];
          });
          if (x2 !== null) {
            const found = map.values.room[x2];
            return [
              found,
              [
                [key, key2],
                (): boolean => {
                  const x3: usize | ThrownUErrorCode = result2;
                  const y = 1 as usize | ThrownUErrorCode;
                  return x3 instanceof ThrownUErrorCode
                    ? y instanceof ThrownUErrorCode && x3.error === y.error
                    : !(y instanceof ThrownUErrorCode) && x3 === y;
                },
              ],
            ];
          }
          const finish = (): boolean => {
            const x3: usize | ThrownUErrorCode = result2;
            const y = 1 as usize | ThrownUErrorCode;
            return x3 instanceof ThrownUErrorCode
              ? y instanceof ThrownUErrorCode && x3.error === y.error
              : !(y instanceof ThrownUErrorCode) && x3 === y;
          };
          const value = finish();
          hashMapInsert_OptionU8s2BoolBuildHasherDefaultOneShotHasher(map, [key, key2], value);
          return [value, null];
        },
      );
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    const result32: [boolean, [[u8 | null, u8 | null], () => boolean] | null] | ThrownUErrorCode = result3;
    if (result32 instanceof ThrownUErrorCode) throw result32;
    return result32[0];
  };
  const isTzid = (primary: Bytes): boolean => {
    const to = Math.trunc(primary.length / 2);
    let holds: boolean = to === tzid.length && allFrom(0, to, i => load16(primary, i * 2) === tzid[i]);
    if (!holds) {
      let result: ZoneId | ThrownUErrorCode;
      try {
        result = timeZoneGetCanonicalId(tzid);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: ZoneId | ThrownUErrorCode = result;
      let x: boolean;
      if (!(result2 instanceof ThrownUErrorCode)) {
        const to2 = Math.trunc(primary.length / 2);
        const all: Lasting<u16[]> = zoneIdDeref(result2);
        x = to2 === all.length && allFrom(0, to2, i => load16(primary, i * 2) === all[i]);
      } else {
        x = false;
      }
      const x2: boolean = x;
      holds = x2;
    }
    return holds;
  };
  const isPrimary = (): boolean => {
    let result: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      const all: Lasting<Bytes[]> = [BYTES_PRIMARYZONES];
      const x: Pinned<UResourceBundle> | null = PRIMARY_ZONES.value;
      result =
        x !== null
          ? x
          : onceBoxInitialize_UResourceBundleFn(PRIMARY_ZONES, (): Pinned<UResourceBundle> => {
              const x3 = entryOpenDirect(null, META_ZONES);
              const top = pinned(uResourceBundleRoot(x3, x3));
              let sum: Pinned<UResourceBundle> = top;
              for (const item of [BYTES_PRIMARYZONES] as const) {
                sum = pinned(uResourceBundleGetByKey(sum, item));
              }
              return sum;
            });
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: Pinned<UResourceBundle> | ThrownUErrorCode = result;
    let x: boolean;
    if (!(result2 instanceof ThrownUErrorCode)) {
      let result3: Bytes | null;
      try {
        const x2: Bytes = uResourceBundleGetDataStringByKey(result2, country2);
        const to = Math.trunc(x2.length / 2);
        let x3: Bytes;
        if (to > 0) {
          const to2 = to - 1;
          const units: Bytes = x2.subarray(0, to2 * 2);
          x3 = units;
        } else {
          x3 = listed([]);
        }
        const x32: Bytes = x3;
        result3 = x32;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = null;
      }
      const result32: Bytes | null = result3;
      x = result32 !== null && isTzid(result32);
    } else {
      x = false;
    }
    const x2: boolean = x;
    return x2;
  };
  let result: boolean | ThrownUErrorCode;
  try {
    let state: u32 = 0;
    const all: Lasting<(u8 | null)[]> = [key, key2];
    state = Math.imul((state ^ 2) >>> 0, 0x1000193) >>> 0;
    for (const item of [key, key2] as const) {
      state = Math.imul((state ^ usizeOfInt(bitOf(item !== null))) >>> 0, 0x1000193) >>> 0;
      if (item !== null) state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
    }
    const x: usize | null = placesFind_Fn(HAS_SINGLE_ZONE.places, u64(state), (i: usize): boolean => {
      const parts: [u8 | null, u8 | null] = HAS_SINGLE_ZONE.keys.room[i];
      return key === [parts[0], parts[1]][0] && key2 === [parts[0], parts[1]][1];
    });
    result = x !== null ? HAS_SINGLE_ZONE.values.room[x] : countZones();
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const result2: boolean | ThrownUErrorCode = result;
  return !(result2 instanceof ThrownUErrorCode) && (result2 || isPrimary());
}

/** Returns the meta zone of `tzid` at `date`. */
export function getMetazoneId(tzid: Lasting<u16[]>, date: number): Lasting<u16[]> | null {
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
  if (x2 === null) return null;
  let found: MetaZonePeriod | null = null;
  for (const item of x2) {
    if (item.from <= date && item.to > date) {
      found = item;
      break;
    }
  }
  const result: MetaZonePeriod | null = found;
  return result !== null && result.mzid.length !== 0 ? result.mzid : null;
}

/** Skips invalid periods. Returns `None` if no period is valid. */
export function loadMetaZonePeriods(tzid: Lasting<u16[]>): Pinned<Vec<MetaZonePeriod>> | null {
  let result: Pinned<UResourceBundle> | null;
  try {
    const all: Lasting<Bytes[]> = [BYTES_METAZONEINFO];
    const x: Pinned<UResourceBundle> | null = METAZONE_INFO.value;
    result =
      x !== null
        ? x
        : onceBoxInitialize_UResourceBundleFn(METAZONE_INFO, (): Pinned<UResourceBundle> => {
            const x3 = entryOpenDirect(null, META_ZONES);
            const top = pinned(uResourceBundleRoot(x3, x3));
            let sum: Pinned<UResourceBundle> = top;
            for (const item of [BYTES_METAZONEINFO] as const) {
              sum = pinned(uResourceBundleGetByKey(sum, item));
            }
            return sum;
          });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const info = result;
  let result2: Lasting<u16[]> | null;
  try {
    result2 = getCanonicalCldrId(tzid);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  if (result2 === null) return null;
  const canonical: Lasting<u16[]> = result2;
  let result3: Pinned<UResourceBundle> | null;
  try {
    const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
    const all = new_.units;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of canonical) {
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
    result3 = pinned(uResourceBundleGetByKey(info, x2));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = null;
  }
  if (result3 === null) return null;
  const periods = result3;
  const count = periods.size;
  const entry = (given: usize): MetaZonePeriod | null => {
    let result4: Pinned<UResourceBundle> | null;
    try {
      result4 = pinned(uResourceBundleGetNextResource(periods));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = null;
    }
    const result42: Pinned<UResourceBundle> | null = result4;
    if (result42 === null) return null;
    const period = result42;
    const string_ = (index: usize): Bytes | null => {
      let result5: Bytes | null | undefined;
      try {
        result5 = uresGetStringByIndex(period, index);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result5 = undefined;
      }
      const result52: Bytes | null | undefined = result5;
      if (result52 === undefined) return null;
      return result52;
    };
    const date = (index: usize): number | null => {
      const x: Bytes | null = string_(index);
      return x !== null ? zonemetaParseDate(x) : null;
    };
    const x: Bytes | null = string_(0);
    if (x === null) return null;
    let from: number;
    let to: number;
    if (period.size >= 3) {
      const x2: number | null = date(1);
      if (x2 === null) return null;
      const x3: number | null = date(2);
      if (x3 === null) return null;
      from = x2;
      to = x3;
    } else {
      from = DEFAULT_PERIOD[0];
      to = DEFAULT_PERIOD[1];
    }
    const from2: number = from;
    const to2: number = to;
    let result5: Lasting<u16[]> | ThrownUErrorCode;
    try {
      result5 = internId(x);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result5 = e;
    }
    const result52: Lasting<u16[]> | ThrownUErrorCode = result5;
    const x2: Lasting<u16[]> | null = deferOom_U16s(result52);
    if (x2 === null) return null;
    return new MetaZonePeriod(x2, from2, to2);
  };
  const valid = pinned(new Vec<MetaZonePeriod>());
  for (let item = 0; item < count; item++) {
    const item2: MetaZonePeriod | null = entry(item);
    if (item2 === null) continue;
    valid.push(item2);
  }
  return valid.length !== 0 ? valid : null;
}

/** Parses "yyyy-MM-dd HH:mm" or "yyyy-MM-dd". */
export function zonemetaParseDate(text: Bytes): number | null {
  if (Math.trunc(text.length / 2) !== 16 && Math.trunc(text.length / 2) !== 10) return null;
  const number = (start: usize, end: usize): i32 | null => {
    const rows: Bytes = bytesViewSliceClamped_U162(text, [start, end]);
    const to = Math.trunc(rows.length / 2);
    let sum: i32 | null = 0;
    for (let i = 0; i < to; i++) {
      if (sum === null) break;
      const soFar: i32 = sum;
      const unit = load16(rows, i * 2);
      sum = unit >= 48 && unit <= 57 ? ((Math.imul(10, soFar) | 0) + ((unit - 48) & 0xffff)) | 0 : null;
    }
    return sum;
  };
  const x: i32 | null = number(0, 4);
  if (x === null) return null;
  const x2: i32 | null = number(5, 7);
  if (x2 === null) return null;
  const x4 = (x2 - 1) | 0;
  const x3: i32 | null = number(8, 10);
  if (x3 === null) return null;
  const day: i64 = fieldsToDay(x, x4, x3);
  const x5: i32 | null = number(11, 13);
  if (x5 === null) return null;
  const x7 = Math.imul(x5, U_MILLIS_PER_HOUR) | 0;
  const x6: i32 | null = number(14, 16);
  if (x6 === null) return null;
  const millis = (x7 + (Math.imul(x6, U_MILLIS_PER_MINUTE) | 0)) | 0;
  return Number(wrapI64(wrapI64(day * i64(U_MILLIS_PER_DAY)) + i64(millis)));
}

/** Returns the reference zone of `mzid` for `region`, or else for "001". */
export function getZoneIdByMetazone(mzid: Lasting<u16[]>, region: Bytes): Bytes | null {
  let result: Pinned<UResourceBundle> | null;
  try {
    let result2: Pinned<UResourceBundle> | null;
    try {
      const all: Lasting<Bytes[]> = [BYTES_MAPTIMEZONES];
      const x: Pinned<UResourceBundle> | null = MAP_TIMEZONES.value;
      result2 =
        x !== null
          ? x
          : onceBoxInitialize_UResourceBundleFn(MAP_TIMEZONES, (): Pinned<UResourceBundle> => {
              const x3 = entryOpenDirect(null, META_ZONES);
              const top = pinned(uResourceBundleRoot(x3, x3));
              let sum: Pinned<UResourceBundle> = top;
              for (const item of [BYTES_MAPTIMEZONES] as const) {
                sum = pinned(uResourceBundleGetByKey(sum, item));
              }
              return sum;
            });
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (!(result2 !== null && mzid.length <= ZID_KEY_MAX)) return null;
    const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
    const all = new_.units;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of mzid) {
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
    let x: Bytes;
    if (new_.length <= 129) {
      const value: Bytes = cut(new_.units, 0, new_.length);
      x = value;
    } else {
      x = NOTHING;
    }
    result = pinned(uResourceBundleGetByKey(result2, x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const zones = result;
  const x = region.length;
  if (x === 2 || x === 3) {
    let result2: Bytes | ThrownUErrorCode;
    try {
      const x2: Bytes = uResourceBundleGetDataStringByKey(zones, region);
      const to = Math.trunc(x2.length / 2);
      let x3: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x2.subarray(0, to2 * 2);
        x3 = units;
      } else {
        x3 = listed([]);
      }
      result2 = x3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (!(result2 instanceof ThrownUErrorCode && result2.error === 2)) {
      let result3: Bytes | null;
      try {
        const result4 = result2 as Bytes | ThrownUErrorCode;
        if (result4 instanceof ThrownUErrorCode) throw result4;
        result3 = result4;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = null;
      }
      return result3;
    }
  }
  let result2: Bytes | null;
  try {
    const x2: Bytes = uResourceBundleGetDataStringByKey(zones, BYTES_001);
    const to = Math.trunc(x2.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x2.subarray(0, to2 * 2);
      x3 = units;
    } else {
      x3 = listed([]);
    }
    result2 = x3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

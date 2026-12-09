// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray, u64 } from "dough";
import { allFrom, anyFrom } from "../rust/lists.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned, vecCopied } from "../rust/vec.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, ZID_KEY_MAX } from "./constants-3.ts";
import { ArrayVecU8129 } from "./records.ts";
import { HashMapU16sOptionU16s } from "./records-4.ts";
import { ResourceValue } from "./records-8.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode, ZoneIdKind } from "./records-11.ts";
import type { ZoneId } from "./records-11.ts";
import { BYTES_IANAMAP } from "./literals.ts";
import { BYTES_TIMEZONE, BYTES_TYPEALIAS, BYTES_TYPEMAP } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { KEY_TYPE_DATA } from "./tables-3.ts";
import { IDS } from "./tables-5.ts";
import { IANA_MAP, TYPE_ALIAS, TYPE_MAP } from "./tables-6.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { onceBoxInitialize_UResourceBundleFn } from "./icu-common-umutex.ts";
import { timeZoneDereferOlsonLink, timeZoneGetRegion, timezoneFindName, zoneIdDeref, zoneIdFromData } from "./icu-i18n-timezone.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByKey,
  uResourceBundleGetValueByKey,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { staticMapWithReserved_U16sOptionU16sU16sAndOptionVecU16Fn } from "./icu-common-static-map.ts";
import { hashMapInsert_U16sOptionU16sBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";

/** Returns the shared copy of `id`. */
export function internId(id: Bytes): Lasting<u16[]> {
  const find = (ids: Pinned<HashMapU16sOptionU16s>, id2: Lasting<u16[]>): Lasting<u16[]> | null => {
    let state: u32 = 0;
    state = Math.imul((state ^ id2.length) >>> 0, 0x1000193) >>> 0;
    for (const item of id2) {
      state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
    }
    const x: usize | null = placesFind_Fn(ids.places, u64(state), (i: usize): boolean =>
      isSameList<u16>(id2, ids.keys.room[i], (x, y) => x === y),
    );
    return x !== null ? ids.keys.room[x] : null;
  };
  const id2: ZoneId = zoneIdFromData(id);
  const shared: Lasting<u16[]> | null = find(IDS, zoneIdDeref(id2));
  if (shared !== null) return shared;
  const new_ = pinned(vecCopied<u16>(zoneIdDeref(id2)));
  let result: [Lasting<u16[]>, Pinned<Vec<u16>> | null] | ThrownUErrorCode;
  try {
    result = staticMapWithReserved_U16sOptionU16sU16sAndOptionVecU16Fn(
      IDS,
      (ids: Pinned<HashMapU16sOptionU16s>): [Lasting<u16[]>, Pinned<Vec<u16>> | null] => {
        const shared2: Lasting<u16[]> | null = find(ids, new_.all());
        if (shared2 !== null) return [shared2, new_];
        const id3: Lasting<u16[]> = new_.all();
        hashMapInsert_U16sOptionU16sBuildHasherDefaultOneShotHasher(ids, id3, null);
        return [id3, null];
      },
    );
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  return result[0];
}

/** Returns the canonical ID of a system zone ID. */
export function getCanonicalCldrId(tzid: Lasting<u16[]>): Lasting<u16[]> {
  if (tzid.length > ZID_KEY_MAX) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  let count = 0;
  for (const item of tzid) {
    if (item === 0) break;
    count++;
  }
  let x: Lasting<u16[]>;
  if (count <= tzid.length) {
    const value: Lasting<u16[]> = subarray(tzid, 0, count);
    x = value;
  } else {
    x = [];
  }
  const x2: Lasting<u16[]> = x;
  const key: Lasting<u16[]> = x2;
  if (
    !key.every(x3 => {
      const at = x3 >>> 5;
      return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (x3 & 31))) !== 0;
    }) ||
    anyFrom(key.length, tzid.length, i => tzid[i] !== 0)
  ) {
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  for (const item of key) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x3: usize | null = placesFind_Fn(IDS.places, u64(state), (i: usize): boolean =>
    isSameList<u16>(key, IDS.keys.room[i], (x, y) => x === y),
  );
  const canonical: Lasting<u16[]> | null = x3 !== null ? IDS.values.room[x3] : null;
  if (canonical !== null) return canonical;
  const x4: [Bytes, boolean] | null = findCanonicalId(tzid);
  if (x4 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const canonical2: Bytes = x4[0];
  const isCanonical = x4[1];
  const canonical3: Lasting<u16[]> = internId(canonical2);
  let result: [usize, Bytes] | null;
  try {
    result = timezoneFindName(tzid);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  const key2: Lasting<u16[]> | null = result !== null ? internId(result[1]) : null;
  const all: Lasting<Lasting<u16[]>[]> = key2 !== null ? [key2] : [];
  const all2: Lasting<Lasting<u16[]>[]> = isCanonical ? [canonical3] : [];
  {
    for (const id of all) {
      const ids = IDS;
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ id.length) >>> 0, 0x1000193) >>> 0;
      for (const item of id) {
        state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
      }
      const x5: usize | null = placesFind_Fn(ids.places, u64(state2), (i: usize): boolean =>
        isSameList<u16>(id, ids.keys.room[i], (x, y) => x === y),
      );
      let x6: Lasting<u16[]> | null;
      if (x5 !== null) {
        if (ids.values.room[x5] === null) ids.values.room[x5] = canonical3;
        x6 = ids.values.room[x5]!;
      } else {
        x6 = null;
      }
    }
    for (const id of all2) {
      const ids = IDS;
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ id.length) >>> 0, 0x1000193) >>> 0;
      for (const item of id) {
        state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
      }
      const x5: usize | null = placesFind_Fn(ids.places, u64(state2), (i: usize): boolean =>
        isSameList<u16>(id, ids.keys.room[i], (x, y) => x === y),
      );
      let x6: Lasting<u16[]> | null;
      if (x5 !== null) {
        if (ids.values.room[x5] === null) ids.values.room[x5] = canonical3;
        x6 = ids.values.room[x5]!;
      } else {
        x6 = null;
      }
    }
  }
  return canonical3;
}

/** Returns the canonical ID, and whether to cache that ID as canonical itself. */
export function findCanonicalId(tzid: Lasting<u16[]>): [Bytes, boolean] | null {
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
  for (let i = 1; i < x.length; i++) {
    if (x[i] !== ch("/")) continue;
    x[i] = ch(":");
  }
  const key2 = pinned(key.copy());
  let result: Pinned<UResourceBundle> | null;
  try {
    const x2: Pinned<UResourceBundle> | null = TYPE_MAP.value;
    result =
      x2 !== null
        ? x2
        : onceBoxInitialize_UResourceBundleFn(TYPE_MAP, (): Pinned<UResourceBundle> => {
            const x4 = entryOpenDirect(null, KEY_TYPE_DATA);
            const top = pinned(uResourceBundleRoot(x4, x4));
            let sum: Pinned<UResourceBundle> = top;
            for (const item of [BYTES_TYPEMAP, BYTES_TIMEZONE] as const) {
              sum = pinned(uResourceBundleGetByKey(sum, item));
            }
            return sum;
          });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  let holds: boolean;
  if (result !== null) {
    let result2: ResourceValue | ThrownUErrorCode;
    try {
      let x2: Bytes;
      if (key2.length <= 129) {
        const value: Bytes = cut(key2.units, 0, key2.length);
        x2 = value;
      } else {
        x2 = NOTHING;
      }
      result2 = uResourceBundleGetValueByKey(result, x2);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    const result22: ResourceValue | ThrownUErrorCode = result2;
    holds = !(result22 instanceof ThrownUErrorCode);
  } else {
    holds = false;
  }
  const holds2: boolean = holds;
  if (holds2) {
    let result2: [usize, Bytes] | null;
    try {
      result2 = timezoneFindName(tzid);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    const result22: [usize, Bytes] | null = result2;
    if (result22 !== null) {
      const own: Bytes = result22[1];
      return [own, true];
    }
  }
  let result2: Pinned<UResourceBundle> | null;
  try {
    const x2: Pinned<UResourceBundle> | null = TYPE_ALIAS.value;
    result2 =
      x2 !== null
        ? x2
        : onceBoxInitialize_UResourceBundleFn(TYPE_ALIAS, (): Pinned<UResourceBundle> => {
            const x4 = entryOpenDirect(null, KEY_TYPE_DATA);
            const top = pinned(uResourceBundleRoot(x4, x4));
            let sum: Pinned<UResourceBundle> = top;
            for (const item of [BYTES_TYPEALIAS, BYTES_TIMEZONE] as const) {
              sum = pinned(uResourceBundleGetByKey(sum, item));
            }
            return sum;
          });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  const result22: Pinned<UResourceBundle> | null = result2;
  const alias = (key3: Bytes): [Bytes, boolean] | null => {
    if (result22 === null) return null;
    let result3: Bytes | null;
    try {
      const x2: Bytes = uResourceBundleGetDataStringByKey(result22, key3);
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
    if (result32 === null) return null;
    return [result32, holds2];
  };
  let x2: Bytes;
  if (key2.length <= 129) {
    const value: Bytes = cut(key2.units, 0, key2.length);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const x3: [Bytes, boolean] | null = alias(x2);
  let x4: [Bytes, boolean] | null;
  if (x3 !== null) {
    x4 = x3;
  } else {
    const f = (): [Bytes, boolean] | null => {
      const x5: Bytes | null = timeZoneDereferOlsonLink(tzid);
      if (x5 === null) return null;
      const to = Math.trunc(x5.length / 2);
      const new2 = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
      const all5 = new2.units;
      const all6: Pinned<Vec<u8>> = pinned(new Vec<u8>());
      for (let i = 0; i < to; i++) {
        const u = load16(x5, i * 2);
        const at = u >>> 5;
        const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
        if (item === 0) break;
        all6.push(item);
      }
      const all7 = all6;
      const all8: Lasting<u8[]> = all7.all();
      const count2 = Math.min(129, all8.length);
      for (let i = 0; i < count2; i++) {
        const unit = all8[i];
        all5[i] = unit;
        new2.length = (new2.length + 1) & 255;
      }
      const key3 = pinned(new2.copy());
      let x6: Bytes;
      if (key3.length <= 129) {
        const value: Bytes = cut(key3.units, 0, key3.length);
        x6 = value;
      } else {
        x6 = NOTHING;
      }
      const x62: Bytes = x6;
      for (let i = 1; i < x62.length; i++) {
        if (x62[i] !== ch("/")) continue;
        x62[i] = ch(":");
      }
      let x7: Bytes;
      if (key3.length <= 129) {
        const value: Bytes = cut(key3.units, 0, key3.length);
        x7 = value;
      } else {
        x7 = NOTHING;
      }
      const x72: Bytes = x7;
      const x8: [Bytes, boolean] | null = alias(x72);
      return x8 !== null ? x8 : [x5, true];
    };
    x4 = f();
  }
  return x4;
}

export function getIanaId(tzid: Lasting<u16[]>): ZoneId {
  const canonical: Lasting<u16[]> = getCanonicalCldrId(tzid);
  if (canonical.length <= ZID_KEY_MAX + 1) {
    let result: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      const x: Pinned<UResourceBundle> | null = IANA_MAP.value;
      result =
        x !== null
          ? x
          : onceBoxInitialize_UResourceBundleFn(IANA_MAP, (): Pinned<UResourceBundle> => {
              const x3 = entryOpenDirect(null, KEY_TYPE_DATA);
              const top = pinned(uResourceBundleRoot(x3, x3));
              let sum: Pinned<UResourceBundle> = top;
              for (const item of [BYTES_IANAMAP, BYTES_TIMEZONE] as const) {
                sum = pinned(uResourceBundleGetByKey(sum, item));
              }
              return sum;
            });
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownUErrorCode)) {
      const map = result as Pinned<UResourceBundle>;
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
      let result2: Bytes | null;
      try {
        const x3: Bytes = uResourceBundleGetDataStringByKey(map, x2);
        const to = Math.trunc(x3.length / 2);
        let x4: Bytes;
        if (to > 0) {
          const to2 = to - 1;
          const units: Bytes = x3.subarray(0, to2 * 2);
          x4 = units;
        } else {
          x4 = listed([]);
        }
        result2 = x4;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = null;
      }
      if (result2 !== null) {
        const iana: Bytes = result2 as Bytes;
        return zoneIdFromData(iana);
      }
    }
  }
  return { kind: ZoneIdKind.Static, value: canonical };
}

/** Returns the region of a zone, or `None` if the region is unknown, empty or "001". */
export function getCanonicalCountry(tzid: Lasting<u16[]>): Pinned<ArrayVecU8129> | null {
  let result: Bytes | null;
  try {
    result = timeZoneGetRegion(tzid);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const region: Bytes = result;
  let holds: boolean = Math.trunc(region.length / 2) !== 0;
  if (holds) {
    const to = Math.trunc(region.length / 2);
    const all = "001";
    holds = !(to === 3 && allFrom(0, to, i => load16(region, i * 2) === all.charCodeAt(i)));
  }
  let x: Pinned<ArrayVecU8129> | null;
  if (holds) {
    const to = Math.trunc(region.length / 2);
    const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
    const all = new_.units;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (let i = 0; i < to; i++) {
      const u = load16(region, i * 2);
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
    x = pinned(new_.copy());
  } else {
    x = null;
  }
  return x;
}

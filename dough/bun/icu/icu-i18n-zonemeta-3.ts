// Made by tools/from-rust/bun.sh.
import { ch } from "dough";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { ArrayVecU8129 } from "./records.ts";
import { ResourceValue } from "./records-8.ts";
import { TimeZoneKind, UResourceBundle } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_MAPTIMEZONES, BYTES_TIMEZONE, BYTES_TYPEMAP } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { KEY_TYPE_DATA, META_ZONES } from "./tables-3.ts";
import { MAP_TIMEZONES, TYPE_MAP } from "./tables-6.ts";
import { onceBoxInitialize_UResourceBundleFn } from "./icu-common-umutex.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByKey,
  uResourceBundleGetValueByKey,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";

/** Returns whether `mzid` is a key of the table of reference zones. */
export function isListedMetaZone(mzid: Lasting<u16[]>): boolean {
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
  const key = pinned(new_.copy());
  let holds: boolean = key.length === mzid.length;
  if (holds) {
    let result: Pinned<UResourceBundle> | null;
    try {
      const x: Pinned<UResourceBundle> | null = MAP_TIMEZONES.value;
      result =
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
      result = null;
    }
    let holds2: boolean;
    if (result !== null) {
      let result2: ResourceValue | ThrownUErrorCode;
      try {
        let x: Bytes;
        if (key.length <= 129) {
          const value: Bytes = cut(key.units, 0, key.length);
          x = value;
        } else {
          x = NOTHING;
        }
        result2 = uResourceBundleGetValueByKey(result, x);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      holds2 = !(result2 instanceof ThrownUErrorCode);
    } else {
      holds2 = false;
    }
    holds = holds2;
  }
  return holds;
}

/** Returns the BCP 47 type of a system zone, such as "uslax". */
export function getShortIdOf(tz: TimeZone): Bytes | null {
  if (tz.kind === TimeZoneKind.Olson) {
    const zone = tz.value;
    let result: Pinned<UResourceBundle> | null;
    try {
      const x: Pinned<UResourceBundle> | null = TYPE_MAP.value;
      result =
        x !== null
          ? x
          : onceBoxInitialize_UResourceBundleFn(TYPE_MAP, (): Pinned<UResourceBundle> => {
              const x3 = entryOpenDirect(null, KEY_TYPE_DATA);
              const top = pinned(uResourceBundleRoot(x3, x3));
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
    if (result === null) return null;
    const all: Lasting<u16[]> = zone.canonicalId;
    const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
    const all2 = new_.units;
    const all3: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of all) {
      const at = item >>> 5;
      const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
      if (item2 === 0) break;
      all3.push(item2);
    }
    const all4 = all3;
    const all5: Lasting<u8[]> = all4.all();
    const count = Math.min(129, all5.length);
    for (let i = 0; i < count; i++) {
      const unit = all5[i];
      all2[i] = unit;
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
    let x2: Bytes;
    if (key.length <= 129) {
      const value: Bytes = cut(key.units, 0, key.length);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    let result2: Bytes | null;
    try {
      const x3: Bytes = uResourceBundleGetDataStringByKey(result, x2);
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
    return result2;
  }
  return null;
}

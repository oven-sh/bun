// Made by tools/from-rust/bun.sh.
import { bitOf, ch, load16, subarray } from "dough";
import { Ref, USIZE_MAX, unreachable } from "../rust/core.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, isSameList, orderOfAll, pinned, roomy, vecOf } from "../rust/vec.ts";
import { checkedAddI32, checkedMulI32, usizeOfInt } from "../rust/integers.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { timeForIcu } from "../rust/icu.ts";
import { URES_INT_VECTOR, U_BUFFER_OVERFLOW_ERROR, U_MISSING_RESOURCE_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { ArrayVecU8129 } from "./records.ts";
import { CowU32sKind } from "./records-2.ts";
import { FinalZone } from "./records-3.ts";
import { ItemKind } from "./records-4.ts";
import type { Item } from "./records-4.ts";
import { LocalOptions } from "./records-5.ts";
import { OlsonTimeZone } from "./records-7.ts";
import { ResourceArray, ResourceValue } from "./records-8.ts";
import { TZEnumeration, TimeZoneKind, TimeZoneRule, UResourceBundle } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode, ZoneIdKind } from "./records-11.ts";
import type { ZoneId } from "./records-11.ts";
import { BYTES_NAMES, BYTES_REGIONS, BYTES_RULES_2 } from "./literals-2.ts";
import { BYTES_ZONES } from "./literals-3.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { ZONEINFO } from "./tables-3.ts";
import { UNKNOWN_ZONE_ID } from "./tables-5.ts";
import { DATA_STRING_EMPTY, LOAD_RULE_RULES, NAMES_NAMES, REGION_AT_REGIONS, ZONES } from "./tables-6.ts";
import { filled32U16 } from "./members.ts";
import { utf16Get } from "./icu-common-utf16.ts";
import { bytesViewCopyTo_U162 } from "./icu-common-bytes.ts";
import { uresGetStringByIndex } from "./icu-common-uresimp.ts";
import { timeToDay } from "./icu-i18n-gregoimp.ts";
import { onceBoxInitialize_UResourceBundleFn } from "./icu-common-umutex.ts";
import { onceBoxGetOrInitCachingErr_VecU32Fn } from "./icu-common-umutex-2.ts";
import {
  historyOffsetsAt,
  newOlsonTimeZone,
  olsonTimeZoneCurrentDstSavings,
  olsonTimeZoneGetOffset,
  olsonTimeZoneGetOffsetFromLocal,
} from "./icu-i18n-olsontz.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByIndex,
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByIndex,
  uResourceBundleGetValueByKey,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { resGetDataString, resourceDataItemAt } from "./icu-common-uresdata.ts";
import { resourceValueGetArray, resourceValueGetInt, resourceValuePayload } from "./icu-common-uresdata-2.ts";
import { uCharDigitValue } from "./icu-common-uchar.ts";
import { fnsCopyAt_U16 } from "./icu-common-slice-ext.ts";

export function zoneIdFromData(id: Bytes): ZoneId {
  const units: Lasting<u16[]> = filled32U16(0);
  const to = Math.trunc(id.length / 2);
  if (!(to <= 32)) {
    const to2 = Math.trunc(id.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(0 + to2);
    for (let i = 0; i < to2; i++) {
      all.push(load16(id, i * 2));
    }
    return { kind: ZoneIdKind.Heap, value: all };
  }
  const used: Lasting<u16[]> = subarray(units, 0, to);
  bytesViewCopyTo_U162(id, 0, used);
  return { kind: ZoneIdKind.Inline, first: units.slice(), second: Math.trunc(id.length / 2) & 255 };
}

export function zoneIdDeref(zoneId: ZoneId): Lasting<u16[]> {
  switch (zoneId.kind) {
    case ZoneIdKind.Static: {
      const units: Lasting<u16[]> = zoneId.value;
      return units;
    }
    case ZoneIdKind.Inline: {
      const units: Lasting<u16[]> = zoneId.first;
      const length = zoneId.second;
      let x: Lasting<u16[]>;
      if (length <= 32) {
        const value: Lasting<u16[]> = subarray(units, 0, length);
        x = value;
      } else {
        x = [];
      }
      return x;
    }
    case ZoneIdKind.Heap: {
      const units = zoneId.value;
      return units.all();
    }
  }
  unreachable();
}

/** Returns the raw offset and the DST savings at `date`, which is a wall time if `local`, else UTC. */
export function timeZoneGetOffset(timeZone: TimeZone, date: number, local: boolean): TimeZoneRule {
  if (timeZone.kind === TimeZoneKind.Fixed) {
    const rawOffset = timeZone.rawOffset;
    const shift = local ? 0 : rawOffset;
    const x: [i32, i32] = timeToDay(date + (shift as number));
    return new TimeZoneRule(rawOffset, 0);
  }
  const zone = timeZone.value;
  return olsonTimeZoneGetOffset(zone, date, local);
}

export function timeZoneGetOffsetFromLocal(timeZone: TimeZone, date: number, options: LocalOptions): TimeZoneRule {
  "use inline";
  if (timeZone.kind === TimeZoneKind.Fixed) {
    const rawOffset = timeZone.rawOffset;
    const x: [i32, i32] = timeToDay(date);
    return new TimeZoneRule(rawOffset, 0);
  }
  const zone = timeZone.value;
  return olsonTimeZoneGetOffsetFromLocal(zone, date, options);
}

/** Returns the offset of standard time, or of daylight time if the zone observes it in the current year. */
export function timeZoneCurrentOffset(timeZone: TimeZone, isDaylight: boolean): i32 {
  switch (timeZone.kind) {
    case TimeZoneKind.Fixed: {
      const rawOffset = timeZone.rawOffset;
      return rawOffset;
    }
    case TimeZoneKind.Olson: {
      const zone = timeZone.value;
      if (isDaylight) {
        const now: number = timeForIcu();
        const x: FinalZone | null = zone.finalZone;
        return (
          ((x !== null && now >= x.start ? x.rules.rawOffset : historyOffsetsAt(zone.history, now, null).rawOffset) +
            olsonTimeZoneCurrentDstSavings(zone)) |
          0
        );
      }
      const zone2 = timeZone.value;
      const now: number = timeForIcu();
      const x: FinalZone | null = zone2.finalZone;
      return x !== null && now >= x.start ? x.rules.rawOffset : historyOffsetsAt(zone2.history, now, null).rawOffset;
    }
  }
  unreachable();
}

/** An item that is not a string counts as empty. */
export function nameAt(index: usize): Bytes {
  const x: Pinned<UResourceBundle> | null = NAMES_NAMES.value;
  const x2: Bytes | null = uResourceBundleGetDataStringByIndex(
    x !== null
      ? x
      : onceBoxInitialize_UResourceBundleFn(NAMES_NAMES, (): Pinned<UResourceBundle> => {
          const x3 = entryOpenDirect(null, ZONEINFO);
          const top = pinned(uResourceBundleRoot(x3, x3));
          let sum: Pinned<UResourceBundle> = top;
          for (const item of [BYTES_NAMES] as const) {
            sum = pinned(uResourceBundleGetByKey(sum, item));
          }
          return sum;
        }),
    index,
  );
  return x2 !== null ? x2 : DATA_STRING_EMPTY;
}

export function regionAt(index: usize): Bytes {
  const x: Pinned<UResourceBundle> | null = REGION_AT_REGIONS.value;
  const regions =
    x !== null
      ? x
      : onceBoxInitialize_UResourceBundleFn(REGION_AT_REGIONS, (): Pinned<UResourceBundle> => {
          const x3 = entryOpenDirect(null, ZONEINFO);
          const top = pinned(uResourceBundleRoot(x3, x3));
          let sum: Pinned<UResourceBundle> = top;
          for (const item of [BYTES_REGIONS] as const) {
            sum = pinned(uResourceBundleGetByKey(sum, item));
          }
          return sum;
        });
  const x2: Bytes | null = uresGetStringByIndex(regions, index);
  if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  return x2;
}

/** Returns the index of `id` in Names, and the item. ICU4C: timezone.cpp, findInStringArray */
export function timezoneFindName(id: Lasting<u16[]>): [usize, Bytes] {
  const x: Pinned<UResourceBundle> | null = NAMES_NAMES.value;
  const names =
    x !== null
      ? x
      : onceBoxInitialize_UResourceBundleFn(NAMES_NAMES, (): Pinned<UResourceBundle> => {
          const x3 = entryOpenDirect(null, ZONEINFO);
          const top = pinned(uResourceBundleRoot(x3, x3));
          let sum: Pinned<UResourceBundle> = top;
          for (const item of [BYTES_NAMES] as const) {
            sum = pinned(uResourceBundleGetByKey(sum, item));
          }
          return sum;
        });
  let result: ResourceArray | null;
  try {
    result = resourceValueGetArray(names.resource);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  let start: usize = 0 as usize;
  let limit: usize = names.size;
  let last: usize = USIZE_MAX as usize;
  while (last !== 0 + Math.trunc((start + limit) / 2)) {
    last = 0 + Math.trunc((start + limit) / 2);
    let x2: Bytes | null;
    if (result !== null) {
      const f = (array: ResourceArray): Bytes | null => {
        let result2: Bytes | null;
        try {
          const i = last;
          const x4 = array.items;
          const length = x4.second;
          let x3: ResourceValue | null;
          if (i < length) {
            const result3 = resourceDataItemAt(array.origin.entry.data, array.items, i);
            x3 = new ResourceValue(array.origin.entry, array.origin.validLocaleEntry, result3);
          } else {
            x3 = null;
          }
          const x32: ResourceValue | null = x3;
          if (x32 === null) return null;
          const x5: Bytes | null = resGetDataString(x32.entry.data, x32.res);
          if (x5 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
          const to = Math.trunc(x5.length / 2);
          let x6: Bytes;
          if (to > 0) {
            const to2 = to - 1;
            const units: Bytes = x5.subarray(0, to2 * 2);
            x6 = units;
          } else {
            x6 = listed([]);
          }
          const x62: Bytes = x6;
          result2 = x62;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = null;
        }
        const result22: Bytes | null = result2;
        return result22;
      };
      x2 = f(result);
    } else {
      x2 = null;
    }
    let name: Bytes;
    if (x2 !== null) {
      const name2: Bytes = x2 as Bytes;
      name = name2;
    } else {
      const self: Bytes = nameAt(last);
      const to = Math.trunc(self.length / 2);
      let x3: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = self.subarray(0, to2 * 2);
        x3 = units;
      } else {
        x3 = listed([]);
      }
      const x32: Bytes = x3;
      name = x32;
    }
    const to = Math.trunc(name.length / 2);
    const all2 = pinned(new Vec<u16>());
    all2.reserve(0 + to);
    for (let i = 0; i < to; i++) {
      all2.push(load16(name, i * 2));
    }
    const list = pinned(vecOf<u16>(id.slice()));
    const x3 = orderOfAll<u16>(list.all(), all2.all(), (x, y) => (x < y ? -1 : bitOf(x > y)));
    if (x3 === 0) return [last, name];
    if (x3 < 0) {
      limit = last;
    } else {
      start = last;
    }
  }
  throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
}

/** Reads the table of the zone, or of the target if the zone is a link. */
export function createSystemTimeZone(id: Lasting<u16[]>): OlsonTimeZone {
  const x2 = timezoneFindName(id)[0];
  const x: Pinned<UResourceBundle> | null = ZONES.value;
  const zones =
    x !== null
      ? x
      : onceBoxInitialize_UResourceBundleFn(ZONES, (): Pinned<UResourceBundle> => {
          const x3 = entryOpenDirect(null, ZONEINFO);
          const top = pinned(uResourceBundleRoot(x3, x3));
          let sum: Pinned<UResourceBundle> = top;
          for (const item of [BYTES_ZONES] as const) {
            sum = pinned(uResourceBundleGetByKey(sum, item));
          }
          return sum;
        });
  let zone: Pinned<UResourceBundle> = pinned(uResourceBundleGetByIndex(zones, x2));
  let result: i32 | ThrownUErrorCode;
  try {
    result = resourceValueGetInt(zone.resource);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const link = result as i32;
    zone = pinned(uResourceBundleGetByIndex(zones, usizeOfInt(link)));
  }
  return newOlsonTimeZone(zone, id, x2);
}

export function timeZoneLoadRule(ruleId: Bytes): Bytes {
  const to = Math.trunc(ruleId.length / 2);
  const count = Math.min(to, 63);
  const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
  const all = new_.units;
  const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (let i = 0; i < count; i++) {
    const u = load16(ruleId, i * 2);
    const at = u >>> 5;
    const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
    if (item === 0) break;
    all2.push(item);
  }
  const all3 = all2;
  const all4: Lasting<u8[]> = all3.all();
  const count2 = Math.min(129, all4.length);
  for (let i = 0; i < count2; i++) {
    const unit = all4[i];
    all[i] = unit;
    new_.length = (new_.length + 1) & 255;
  }
  const key = pinned(new_.copy());
  const x: Pinned<UResourceBundle> | null = LOAD_RULE_RULES.value;
  const rules =
    x !== null
      ? x
      : onceBoxInitialize_UResourceBundleFn(LOAD_RULE_RULES, (): Pinned<UResourceBundle> => {
          const x3 = entryOpenDirect(null, ZONEINFO);
          const top = pinned(uResourceBundleRoot(x3, x3));
          let sum: Pinned<UResourceBundle> = top;
          for (const item of [BYTES_RULES_2] as const) {
            sum = pinned(uResourceBundleGetByKey(sum, item));
          }
          return sum;
        });
  let x2: Bytes;
  if (key.length <= 129) {
    const value: Bytes = cut(key.units, 0, key.length);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const x3: Bytes = resourceValuePayload(uResourceBundleGetValueByKey(rules, x2), URES_INT_VECTOR, 4);
  const length = x3.length;
  const count3 = Math.trunc(length / 4);
  return x3.subarray(0, count3 * 4);
}

export function timeZoneAppendId(timeZone: TimeZone, text: Pinned<Vec<u16>>): void {
  if (timeZone.kind === TimeZoneKind.Fixed) {
    const id = timeZone.id;
    text.add(zoneIdDeref(id));
    return;
  }
  const zone = timeZone.value;
  let result: Bytes | ThrownUErrorCode;
  try {
    const x: Bytes = nameAt(zone.index);
    const to = Math.trunc(x.length / 2);
    let x2: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x.subarray(0, to2 * 2);
      x2 = units;
    } else {
      x2 = listed([]);
    }
    result = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Bytes;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = listed([]);
  }
  const to = Math.trunc(result2.length / 2);
  for (let i = 0; i < to; i++) {
    text.push(load16(result2, i * 2));
  }
}

/** Returns the canonical ID of the host's zone at the first call, whose names are loaded first if data can come from files. */
export function preloadedZoneId(): Lasting<u16[]> | null {
  "use inline";
  return null;
}

export function tzEnumerationNext(tzEnumeration: Pinned<TZEnumeration>): Item | null {
  const x2 = tzEnumeration.map;
  let x: Lasting<u32[]>;
  if (x2.kind === CowU32sKind.Borrowed) {
    const it: Lasting<u32[]> = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it.all();
  }
  const at = tzEnumeration.pos;
  if (!(at < x.length)) return null;
  const index = x[at];
  tzEnumeration.pos++;
  const x3: Bytes = nameAt(index);
  return { kind: ItemKind.Resource, value: x3 };
}

export function tzEnumerationCached(
  cell: Gc<Ref<Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> | null>>,
  filter: (a: Lasting<u16[]>) => boolean,
): TZEnumeration {
  const map = onceBoxGetOrInitCachingErr_VecU32Fn(cell, (): Pinned<Vec<u32>> => {
    const all: Lasting<Bytes[]> = [BYTES_NAMES];
    const x: Pinned<UResourceBundle> | null = NAMES_NAMES.value;
    const size = (
      x !== null
        ? x
        : onceBoxInitialize_UResourceBundleFn(NAMES_NAMES, (): Pinned<UResourceBundle> => {
            const x3 = entryOpenDirect(null, ZONEINFO);
            const top = pinned(uResourceBundleRoot(x3, x3));
            let sum: Pinned<UResourceBundle> = top;
            for (const item of [BYTES_NAMES] as const) {
              sum = pinned(uResourceBundleGetByKey(sum, item));
            }
            return sum;
          })
    ).size;
    const map = pinned(roomy<u32>(size));
    const id = pinned(new Vec<u16>());
    for (let index = 0; index < size; index++) {
      id.length = 0;
      const self: Bytes = nameAt(index);
      const to = Math.trunc(self.length / 2);
      let x2: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = self.subarray(0, to2 * 2);
        x2 = units;
      } else {
        x2 = listed([]);
      }
      const x22: Bytes = x2;
      const to2 = Math.trunc(x22.length / 2);
      for (let i = 0; i < to2; i++) {
        id.push(load16(x22, i * 2));
      }
      if (!isSameList<u16>(id.all(), UNKNOWN_ZONE_ID, (x, y) => x === y) && filter(id.all())) map.push(index >>> 0);
    }
    return map;
  });
  return new TZEnumeration({ kind: CowU32sKind.Borrowed, value: map.all() }, 0);
}

export function tzEnumerationInRegion(tzEnumeration: Pinned<TZEnumeration>, region: Bytes): TZEnumeration {
  const map = pinned(new Vec<u32>());
  const x2 = tzEnumeration.map;
  let x: Lasting<u32[]>;
  if (x2.kind === CowU32sKind.Borrowed) {
    const it: Lasting<u32[]> = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it.all();
  }
  for (const index of x) {
    const found: Bytes = regionAt(index);
    if (Math.trunc(found.length / 2) > 4) throw new ThrownUErrorCode(U_BUFFER_OVERFLOW_ERROR);
    const to = Math.trunc(found.length / 2);
    const new_ = pinned(new ArrayVecU8129(new Uint8Array(129), 0));
    const all = new_.units;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (let i = 0; i < to; i++) {
      const u = load16(found, i * 2);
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
    let x3: Bytes;
    if (new_.length <= 129) {
      const value: Bytes = cut(new_.units, 0, new_.length);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    if (eqIgnoreAsciiCase(x3, region)) map.push(index);
  }
  return new TZEnumeration({ kind: CowU32sKind.Owned, value: map }, 0);
}

/** Returns the entry of Names for the zone, or for the target if the zone is a link. */
export function timeZoneDereferOlsonLink(id: Lasting<u16[]>): Bytes | null {
  let result: [usize, Bytes] | null;
  try {
    result = timezoneFindName(id);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const index = result[0];
  const name: Bytes = result[1];
  const target = (): Bytes => {
    const all: Lasting<Bytes[]> = [BYTES_ZONES];
    const x: Pinned<UResourceBundle> | null = ZONES.value;
    return nameAt(
      usizeOfInt(
        resourceValueGetInt(
          pinned(
            uResourceBundleGetByIndex(
              x !== null
                ? x
                : onceBoxInitialize_UResourceBundleFn(ZONES, (): Pinned<UResourceBundle> => {
                    const x3 = entryOpenDirect(null, ZONEINFO);
                    const top = pinned(uResourceBundleRoot(x3, x3));
                    let sum: Pinned<UResourceBundle> = top;
                    for (const item of [BYTES_ZONES] as const) {
                      sum = pinned(uResourceBundleGetByKey(sum, item));
                    }
                    return sum;
                  }),
              index,
            ),
          ).resource,
        ),
      ),
    );
  };
  let result2: Bytes | ThrownUErrorCode;
  try {
    result2 = target();
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  let x: Bytes;
  if (!(result2 instanceof ThrownUErrorCode)) {
    const to = Math.trunc(result2.length / 2);
    let x2: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = result2.subarray(0, to2 * 2);
      x2 = units;
    } else {
      x2 = listed([]);
    }
    x = x2;
  } else {
    x = name;
  }
  return x;
}

export function timeZoneGetRegion(id: Lasting<u16[]>): Bytes {
  "use inline";
  return regionAt(timezoneFindName(id)[0]);
}

/** Returns "GMT", "GMT+hh:mm" or "GMT+hh:mm:ss". `seconds` is less than a day. */
export function customId(isNegative: boolean, seconds: i32): ZoneId {
  const digits = (value: i32): Bytes =>
    listed([(ch("0") + ((0 + Math.trunc(value / 10)) & 255)) & 255, (ch("0") + ((0 + (value % 10)) & 255)) & 255]);
  const x: Bytes = digits(0 + Math.trunc(seconds / 3600));
  const x2: Bytes = digits(0 + ((0 + Math.trunc(seconds / 60)) % 60));
  const x3: Bytes = digits(0 + (seconds % 60));
  const h1 = x[0];
  const h2 = x[1];
  const m1 = x2[0];
  const m2 = x2[1];
  const s1 = x3[0];
  const s2 = x3[1];
  const sign = isNegative ? ch("-") : ch("+");
  const length = seconds === 0 ? 3 : 0 + (seconds % 60) === 0 ? 9 : 12;
  const units: Lasting<u16[]> = filled32U16(0);
  fnsCopyAt_U16(units, 0, [ch("G"), ch("M"), ch("T"), sign, h1, h2, ch(":"), m1, m2, ch(":"), s1, s2]);
  return { kind: ZoneIdKind.Inline, first: units.slice(), second: length };
}

/** Parses a decimal number. Returns `None` and leaves `pos` unchanged if there is no digit or on overflow. */
export function timezoneParseNumber(text: Lasting<u16[]>, pos: Ref<usize>): i32 | null {
  let n: i32 = 0;
  let p: usize = pos.value;
  while (p < text.length) {
    const d = uCharDigitValue(p < text.length ? utf16Get(text, p) : 0xffff);
    if (!(d >= 0)) break;
    const x: i32 | null = checkedMulI32(n, 10);
    if (x === null) return null;
    const x2: i32 | null = checkedAddI32(x, d);
    if (x2 === null) return null;
    n = x2;
    p++;
  }
  if (p === pos.value) return null;
  pos.value = p;
  return n;
}

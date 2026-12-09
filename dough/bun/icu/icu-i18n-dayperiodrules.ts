// Made by tools/from-rust/bun.sh.
import { ch, load16, u64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, bytesOf, cut, isAsciiDigit, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Buf, indexOfChar, listed, stripPrefix } from "../rust/buf.ts";
import { Vec, madeTimes, pinned } from "../rust/vec.ts";
import { aim, aimed } from "../rust/pointers.ts";
import type { Aim } from "../rust/pointers.ts";
import { DAY_PERIOD_NOON } from "./constants.ts";
import {
  URES_ARRAY,
  URES_ARRAY16,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { Cutoffs, DayPeriodRules } from "./records-2.ts";
import { HashMapI32DayPeriodRules, HashMapU8sOptionDayPeriodRules } from "./records-4.ts";
import { MapEntryI32DayPeriodRulesKind, MapEntryU8sOptionDayPeriodRulesKind } from "./records-5.ts";
import type { MapEntryI32DayPeriodRules, MapEntryU8sOptionDayPeriodRules } from "./records-5.ts";
import {
  MapOccupiedEntryI32DayPeriodRules,
  MapOccupiedEntryU8sOptionDayPeriodRules,
  MapVacantEntryI32DayPeriodRules,
  MapVacantEntryU8sOptionDayPeriodRules,
} from "./records-6.ts";
import { ResourceTable, ResourceValue } from "./records-8.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_AM, BYTES_DAYPERIODS } from "./literals.ts";
import { BYTES_LOCALES, BYTES_PM, BYTES_RULES } from "./literals-2.ts";
import { DAY_PERIOD_KEYS_AT_HAND } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { BY_LOCALE } from "./tables-5.ts";
import { FnAsResourceSink, ToAtOfCutoffs, ToBeforeOfCutoffs, ToFromOfCutoffs } from "./behind.ts";
import { bytesViewSlice_U162RangeFromUsize } from "./icu-common-bytes.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_HashMapU8sOptionDayPeriodRulesFn } from "./icu-common-umutex.ts";
import { ulocGetParent } from "./icu-common-uloc-2.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetArray, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import {
  hashMapDefault_I32DayPeriodRulesBuildHasherDefaultOneShotHasher,
  hashMapDefault_U8sOptionDayPeriodRulesBuildHasherDefaultOne31mpmp,
} from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function dayPeriodFromKey(key: Bytes): u8 | null {
  const all: Lasting<Bytes[]> = [BYTES_AM, BYTES_PM];
  let found: [u8, Bytes] | null = null;
  for (let item = 0; item < 12; item++) {
    const item2: Bytes = item < 10 ? DAY_PERIOD_KEYS_AT_HAND[item] : all[item - 10];
    if (isSame(item2, key)) {
      found = [item, item2];
      break;
    }
  }
  const result: [u8, Bytes] | null = found;
  return result !== null ? result[0] : null;
}

export function dayPeriodRulesDefault(): DayPeriodRules {
  "use inline";
  return new DayPeriodRules(false, madeTimes<u8 | null>(24, (): u8 | null => null).slice());
}

/** Returns the rules of the locale, or of its nearest parent that is mapped to a rule set. */
export function dayPeriodRulesGetInstance(baseName: Bytes): Pinned<DayPeriodRules> | null {
  "use inline";
  const byLocale = onceBoxGetOrInitCachingErr_HashMapU8sOptionDayPeriodRulesFn(BY_LOCALE, dayperiodrulesLoad);
  let name: Bytes = baseName;
  while (name.length !== 0) {
    let state: u32 = 0;
    state = Math.imul((state ^ name.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, name);
    state = lent.value;
    const x: usize | null = placesFind_Fn(byLocale.places, u64(state), (i: usize): boolean => isSame(name, byLocale.keys.room[i]));
    if (x !== null) {
      const rules = byLocale.values.room[x];
      return rules;
    }
    name = ulocGetParent(name);
  }
  let state: u32 = 0;
  const all = "root";
  state = Math.imul((state ^ 4) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, bytesOf(all));
  state = lent.value;
  const x: usize | null = placesFind_Fn(byLocale.places, u64(state), (i: usize): boolean => isText(byLocale.keys.room[i], "root"));
  return x !== null ? byLocale.values.room[x] : null;
}

export function dayPeriodRulesAdd(dayPeriodRules: Pinned<DayPeriodRules>, period: u8, cutoffs: Pinned<Cutoffs>): void {
  const allowedAt = period === 0 ? 1 : period === 1 ? 0x1000 : 0;
  if ((cutoffs.at & ~allowedAt) !== 0) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  dayPeriodRules.hasNoon ||= period === DAY_PERIOD_NOON && cutoffs.at !== 0;
  let starts: u32 = cutoffs.from;
  while (starts !== 0) {
    const start = ctz32(starts);
    starts = (starts & (starts - 1)) >>> 0;
    const later = ((((cutoffs.before >>> start) >>> 1) << start) << 1) >>> 0;
    const earlier = (cutoffs.before & (((1 << Math.max(start, 1)) >>> 0) - 1)) >>> 0;
    if (later === 0 && earlier === 0) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const limits = later === 0 ? earlier : true ? later : unreachable();
    const limit = ctz32(limits);
    for (let i = 0; i < 24; i++) {
      if (start <= limit ? start <= i && i < limit : start <= i || i < limit) dayPeriodRules.dayPeriodForHour[i] = period as u8 | null;
    }
  }
}

/** What a parent bundle has replaces what its child has. */
export function dayperiodrulesLoad(): HashMapU8sOptionDayPeriodRules {
  const x = entryOpenDirect(null, BYTES_DAYPERIODS);
  const bundle = pinned(uResourceBundleRoot(x, x));
  pinned(uResourceBundleGetByKeyWithFallback(bundle, BYTES_RULES));
  const sets = hashMapDefault_I32DayPeriodRulesBuildHasherDefaultOneShotHasher();
  const localeTables = pinned(new Vec<Pinned<ResourceTable>>());
  let sets2: HashMapI32DayPeriodRules = sets as HashMapI32DayPeriodRules;
  uresGetAllItemsWithFallback(
    bundle,
    NOTHING,
    new FnAsResourceSink((top: ResourceValue): void => {
      const top2 = resourceValueGetTable(top);
      const rules: ResourceValue | null = resourceTableGet(top2, BYTES_RULES);
      if (rules !== null) sets2 = readRules(rules);
      const locales: ResourceValue | null = resourceTableGet(top2, BYTES_LOCALES);
      if (locales !== null) {
        localeTables.push(resourceValueGetTable(locales));
        return;
      }
    }),
  );
  const byLocale = hashMapDefault_U8sOptionDayPeriodRulesBuildHasherDefaultOne31mpmp();
  const name = pinned(new Buf());
  const byLocale2: Gc<Ref<HashMapU8sOptionDayPeriodRules>> = new Ref<HashMapU8sOptionDayPeriodRules>(byLocale);
  const all: Lasting<Pinned<ResourceTable>[]> = localeTables.all();
  for (const part of all) {
    const origin = part.origin;
    const keys = part.keys;
    const items = part.items;
    const length = items.second;
    for (let i = 0; i < length; i++) {
      const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
      const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
      const value2: usize | null = indexOfChar(key, 0);
      const to = value2 !== null ? value2 : 0;
      let x2: Bytes;
      if (to <= key.length) {
        const value3: Bytes = cut(key, 0, to);
        x2 = value3;
      } else {
        x2 = NOTHING;
      }
      const x22: Bytes = x2;
      name.length = 0;
      const x3: Bytes | null = resGetDataString(value.entry.data, value.res);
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
      if (
        !allFrom(0, to3, i2 => {
          const c = load16(x4, i2 * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (name.length + to3 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      name.reserve(to3);
      for (let i2 = 0; i2 < to3; i2++) {
        name.push(load16(x4, i2 * 2) & 255);
      }
      const k = parseSetNumber(name.bytes());
      const x5 = sets2.places;
      let state: u32 = 0;
      state = Math.imul((state ^ k) >>> 0, 0x1000193) >>> 0;
      const x6: usize | null = placesFind_Fn(x5, u64(state), (i2: usize): boolean => k === sets2.keys.room[i2]);
      const rules: Pinned<DayPeriodRules> | null = x6 !== null ? pinned(sets2.values.room[x6].copy()) : null;
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ x22.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state2);
      oneShotHasherWrite(lent, x22);
      state2 = lent.value;
      const hash: u64 = u64(state2);
      const at: usize | null = placesFind_Fn(byLocale2.value.places, hash, (i2: usize): boolean =>
        isSame(byLocale2.value.keys.room[i2], x22),
      );
      const x8: MapEntryU8sOptionDayPeriodRules =
        at !== null
          ? { kind: MapEntryU8sOptionDayPeriodRulesKind.Occupied, value: new MapOccupiedEntryU8sOptionDayPeriodRules(byLocale2, at) }
          : { kind: MapEntryU8sOptionDayPeriodRulesKind.Vacant, value: new MapVacantEntryU8sOptionDayPeriodRules(byLocale2, hash, x22) };
      let x7: Pinned<DayPeriodRules> | null | undefined;
      if (x8.kind === MapEntryU8sOptionDayPeriodRulesKind.Occupied) {
        const it = x8.value;
        const to4 = it.map;
        const at6 = it.at;
        const x9 = to4.value.values.room[at6];
        const old: Pinned<DayPeriodRules> | null = x9 === null ? null : pinned(x9.copy());
        to4.value.values.room[at6] = rules === null ? null : pinned(rules.copy());
        x7 = old;
      } else {
        const it = x8.value;
        const to4 = it.map;
        const hash2: u64 = it.hash;
        const value3: Pinned<DayPeriodRules> | null = rules === null ? null : pinned(rules.copy());
        to4.value.keys.push(it.key);
        to4.value.values.push(value3);
        placesAdd(to4.value.places, hash2);
        x7 = undefined;
      }
    }
  }
  return byLocale2.value;
}

export function readRules(rules: ResourceValue): HashMapI32DayPeriodRules {
  const sets: Gc<Ref<HashMapI32DayPeriodRules>> = new Ref<HashMapI32DayPeriodRules>(
    hashMapDefault_I32DayPeriodRulesBuildHasherDefaultOneShotHasher(),
  );
  const self = resourceValueGetTable(rules);
  const origin = self.origin;
  const keys = self.keys;
  const items = self.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value2: usize | null = indexOfChar(key, 0);
    const to = value2 !== null ? value2 : 0;
    let x: Bytes;
    if (to <= key.length) {
      const value3: Bytes = cut(key, 0, to);
      x = value3;
    } else {
      x = NOTHING;
    }
    const number = parseSetNumber(x);
    if (!(number >= 0)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    let state: u32 = 0;
    state = Math.imul((state ^ number) >>> 0, 0x1000193) >>> 0;
    const x2: usize | null = placesFind_Fn(sets.value.places, u64(state), (i2: usize): boolean => number === sets.value.keys.room[i2]);
    const set = x2 !== null ? pinned(sets.value.values.room[x2].copy()) : pinned(dayPeriodRulesDefault());
    const self2 = resourceValueGetTable(value);
    const origin2 = self2.origin;
    const keys2 = self2.keys;
    const items2 = self2.items;
    const length2 = items2.second;
    for (let i2 = 0; i2 < length2; i2++) {
      const key2: Bytes = resourceDataKeyAt(origin2.entry.data, keys2, i2);
      const value3 = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
      const value4: usize | null = indexOfChar(key2, 0);
      const to2 = value4 !== null ? value4 : 0;
      let x3: Bytes;
      if (to2 <= key2.length) {
        const value5: Bytes = cut(key2, 0, to2);
        x3 = value5;
      } else {
        x3 = NOTHING;
      }
      const x4: u8 | null = dayPeriodFromKey(x3);
      if (x4 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
      dayPeriodRulesAdd(set, x4, pinned(cutoffsRead(value3)));
    }
    if (set.dayPeriodForHour.some(other => other === null)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ number) >>> 0, 0x1000193) >>> 0;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(sets.value.places, hash, (i2: usize): boolean => sets.value.keys.room[i2] === number);
    const x4: MapEntryI32DayPeriodRules =
      at !== null
        ? { kind: MapEntryI32DayPeriodRulesKind.Occupied, value: new MapOccupiedEntryI32DayPeriodRules(sets, at) }
        : { kind: MapEntryI32DayPeriodRulesKind.Vacant, value: new MapVacantEntryI32DayPeriodRules(sets, hash, number) };
    let x3: Pinned<DayPeriodRules> | null;
    if (x4.kind === MapEntryI32DayPeriodRulesKind.Occupied) {
      const it = x4.value;
      const to2 = it.map;
      const at6 = it.at;
      const old = pinned(to2.value.values.room[at6].copy());
      to2.value.values.room[at6] = pinned(set.copy());
      x3 = old;
    } else {
      const it = x4.value;
      const to2 = it.map;
      const hash2: u64 = it.hash;
      const value3 = pinned(set.copy());
      to2.value.keys.push(it.key);
      to2.value.values.push(value3);
      placesAdd(to2.value.places, hash2);
      x3 = null;
    }
  }
  return sets.value;
}

/** Parses "set12" as 12, up to a NUL. The number 0 is invalid. */
export function parseSetNumber(name: Bytes): i32 {
  const x: Bytes | null = stripPrefix(name, "set");
  if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const add = (number: i32, digit: u8): i32 | null => {
    if (!isAsciiDigit(digit)) return null;
    const value = (digit - ch("0")) & 255;
    return ((Math.imul(number, 10) | 0) + value) | 0;
  };
  let sum: i32 | null = 0;
  for (const item of x) {
    if (item === 0) break;
    if (sum === null) break;
    const soFar: i32 = sum;
    sum = add(soFar, item);
  }
  if (!(sum !== null && sum !== 0)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return sum;
}

/** Parses "6:00" and "06:00" as 6. The maximum is "24:00". */
export function parseHour(time: Bytes): u16 | null {
  const digit = (index: usize): u16 | null => {
    const to = Math.trunc(time.length / 2);
    if (!(index < to)) return null;
    const digit = (load16(time, index * 2) - 48) & 0xffff;
    return digit <= 9 ? (load16(time, index * 2) - 48) & 0xffff : null;
  };
  const x = Math.trunc(time.length / 2);
  let hour: u16;
  if (x === 4) {
    const x2: u16 | null = digit(0);
    if (x2 === null) return null;
    hour = x2;
  } else if (x === 5) {
    const x2: u16 | null = digit(0);
    if (x2 === null) return null;
    const x4 = (10 * x2) & 0xffff;
    const x3: u16 | null = digit(1);
    if (x3 === null) return null;
    hour = (x4 + x3) & 0xffff;
  } else {
    return null;
  }
  let holds: boolean = hour <= 24;
  if (holds) {
    const self: Bytes = bytesViewSlice_U162RangeFromUsize(time, [Math.trunc(time.length / 2) - 3, Math.trunc(time.length / 2) - 3]);
    const to = Math.trunc(self.length / 2);
    const all = ":00";
    holds = to === 3 && allFrom(0, to, i => load16(self, i * 2) === all.charCodeAt(i));
  }
  return holds ? hour : null;
}

export function cutoffsDefault(): Cutoffs {
  "use inline";
  return new Cutoffs(0, 0, 0);
}

export function cutoffsRead(definition: ResourceValue): Cutoffs {
  const cutoffs = pinned(cutoffsDefault());
  const self = resourceValueGetTable(definition);
  const origin = self.origin;
  const keys = self.keys;
  const items = self.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value2: usize | null = indexOfChar(key, 0);
    const to = value2 !== null ? value2 : 0;
    let x: Bytes;
    if (to <= key.length) {
      const value3: Bytes = cut(key, 0, to);
      x = value3;
    } else {
      x = NOTHING;
    }
    const public_ = value.res >>> 28;
    let x2: i32;
    switch (public_) {
      case URES_TABLE32:
      case URES_TABLE16: {
        x2 = URES_TABLE;
        break;
      }
      case URES_STRING_V2: {
        x2 = URES_STRING;
        break;
      }
      case URES_ARRAY16: {
        x2 = URES_ARRAY;
        break;
      }
      default: {
        x2 = public_;
      }
    }
    if (x2 === URES_STRING) {
      cutoffsAdd(cutoffs, x, value);
    } else {
      const self2 = resourceValueGetArray(value);
      const origin2 = self2.origin;
      const items2 = self2.items;
      const length2 = items2.second;
      for (let i2 = 0; i2 < length2; i2++) {
        const hour = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
        cutoffsAdd(cutoffs, x, hour);
      }
    }
  }
  return cutoffs.moved();
}

export function cutoffsAdd(cutoffs: Pinned<Cutoffs>, cutoffType: Bytes, time: ResourceValue): void {
  let x: Aim<u32>;
  if (isText(cutoffType, "before")) {
    x = new ToBeforeOfCutoffs(cutoffs);
  } else if (isText(cutoffType, "from") || isText(cutoffType, "after")) {
    x = new ToFromOfCutoffs(cutoffs);
  } else if (isText(cutoffType, "at")) {
    x = new ToAtOfCutoffs(cutoffs);
  } else {
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  }
  const x2: Bytes | null = resGetDataString(time.entry.data, time.res);
  if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const to = Math.trunc(x2.length / 2);
  let x3: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = x2.subarray(0, to2 * 2);
    x3 = units;
  } else {
    x3 = listed([]);
  }
  const x4: u16 | null = parseHour(x3);
  if (x4 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  aim<u32>(x, (aimed<u32>(x) | (1 << x4)) >>> 0);
}

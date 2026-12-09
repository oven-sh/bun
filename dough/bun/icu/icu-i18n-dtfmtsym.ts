// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom, positionFrom } from "../rust/lists.ts";
import { NOTHING, cut, endsWith, isSame, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed, stripPrefix, stripPrefixBytes } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { aimed } from "../rust/pointers.ts";
import { DTFMTSYM_MAX_DEPTH } from "./constants.ts";
import {
  URES_ALIAS,
  URES_ARRAY,
  URES_ARRAY16,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_INTERNAL_PROGRAM_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { AliasKind, CalendarData } from "./records.ts";
import type { Alias } from "./records.ts";
import { DateFormatSymbols } from "./records-2.ts";
import { HashMapVecU8ResourceArray, HashMapVecU8ResourceTable } from "./records-4.ts";
import { List, MapEntryVecU8ResourceArrayKind, MapEntryVecU8ResourceTableKind } from "./records-5.ts";
import type { MapEntryVecU8ResourceArray, MapEntryVecU8ResourceTable } from "./records-5.ts";
import {
  MapOccupiedEntryVecU8ResourceArray,
  MapOccupiedEntryVecU8ResourceTable,
  MapVacantEntryVecU8ResourceArray,
  MapVacantEntryVecU8ResourceTable,
} from "./records-6.ts";
import { ResourceArray, ResourceTable, ResourceValue } from "./records-8.ts";
import { ThrownUErrorCode, WidthsList } from "./records-11.ts";
import { BYTES_2F_DAYPARTS, BYTES_2F_YEARS, BYTES_2F_ZODIACS } from "./literals.ts";
import { ALIAS_PREFIX, GREGORIAN, VARIANT } from "./tables-6.ts";
import { ToArraysOfCalendarData, ToTablesOfCalendarData } from "./behind.ts";
import { bytesViewSliceClamped_U162, bytesViewSlice_U162RangeFromUsize, bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { newDataString, resGetDataString, resourceDataItemAt, resourceDataKeyAt, resourceDataSplitCount32 } from "./icu-common-uresdata.ts";
import { resourceValueGetArray, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import {
  hashMapDefault_VecU8ResourceArrayBuildHasherDefaultOneShotHasher,
  hashMapDefault_VecU8ResourceTableBuildHasherDefaultOneShotHasher,
} from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function listDefault(): List {
  "use inline";
  return new List(0xffffffff, 0);
}

export function dtfmtsymNameDefault(): u32 {
  "use inline";
  return 0xffffffff;
}

export function widthsDefault_List(): WidthsList {
  "use inline";
  return new WidthsList(listDefault(), listDefault(), listDefault());
}

export function dateFormatSymbolsName(dateFormatSymbols: Pinned<DateFormatSymbols>, name: u32): Lasting<u16[]> | null {
  if (!(name < dateFormatSymbols.names.length)) return null;
  const x = dateFormatSymbols.names.room[name];
  const start = x[0];
  const end = x[1];
  let x2: Lasting<u16[]>;
  if (start <= end && end <= dateFormatSymbols.units.length) {
    const value: Lasting<u16[]> = subarray(dateFormatSymbols.units.room, start, end);
    x2 = value;
  } else {
    x2 = [];
  }
  return x2;
}

export function dateFormatSymbolsNameIn(dateFormatSymbols: Pinned<DateFormatSymbols>, list: List, index: usize): Lasting<u16[]> | null {
  "use inline";
  if (index < list.len) return dateFormatSymbolsName(dateFormatSymbols, (list.start + (index >>> 0)) >>> 0);
  return null;
}

export function calendarDataDefault(): CalendarData {
  "use inline";
  return new CalendarData(
    hashMapDefault_VecU8ResourceArrayBuildHasherDefaultOneShotHasher(),
    hashMapDefault_VecU8ResourceTableBuildHasherDefaultOneShotHasher(),
    new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
    new Buf(),
    null,
    new Vec<Bytes>(),
  );
}

/** `rest` is a path without the prefix `cyclicNameSets`. An alias can lead from the years to the other sets. */
export function isUsedCyclicNameSet(rest: Bytes): boolean {
  let found: Bytes | null = null;
  for (const item of [BYTES_2F_YEARS, BYTES_2F_ZODIACS, BYTES_2F_DAYPARTS] as const) {
    const x: Bytes | null = stripPrefixBytes(rest, item);
    if (x !== null) {
      found = x;
      break;
    }
  }
  const result: Bytes | null = found;
  let holds: boolean;
  if (result !== null) {
    let holds2: boolean = result.length === 0;
    if (!holds2) {
      const x: Bytes | null = stripPrefix(result, "/format");
      holds2 = x !== null && (x.length === 0 || startsWithText(x, "/abbreviated"));
    }
    holds = holds2;
  } else {
    holds = false;
  }
  return holds;
}

/** Returns the keys and strings of the table at `path`. */
export function calendarDataStrings(calendarData: Pinned<CalendarData>, path: Bytes): Lasting<[Bytes, Bytes][]> | null {
  let state: u32 = 0;
  state = Math.imul((state ^ path.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, path);
  state = lent.value;
  const x: usize | null = placesFind_Fn(calendarData.tables.places, u64(state), (i: usize): boolean =>
    isSame(path, calendarData.tables.keys.room[i].bytes()),
  );
  if (x === null) return null;
  const x2 = calendarData.tables.values.room[x];
  const origin = x2.origin;
  const keys = x2.keys;
  const items = x2.items;
  const length = items.second;
  const all: Pinned<Vec<[Bytes, Bytes]>> = pinned(new Vec<[Bytes, Bytes]>());
  for (let i = 0; i < length; i++) {
    const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value2: usize | null = indexOfChar(key, 0);
    const to = value2 !== null ? value2 : 0;
    let x3: Bytes;
    if (to <= key.length) {
      const value3: Bytes = cut(key, 0, to);
      x3 = value3;
    } else {
      x3 = NOTHING;
    }
    if (endsWith(x3, VARIANT)) continue;
    let result: Bytes | null;
    try {
      const x4: Bytes | null = resGetDataString(value.entry.data, value.res);
      if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to2 = Math.trunc(x4.length / 2);
      let x5: Bytes;
      if (to2 > 0) {
        const to3 = to2 - 1;
        const units: Bytes = x4.subarray(0, to3 * 2);
        x5 = units;
      } else {
        x5 = listed([]);
      }
      result = x5;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    if (result === null) continue;
    all.push([x3, result]);
  }
  return all.all();
}

export function calendarDataPutArray(calendarData: Pinned<CalendarData>, path: Bytes, array: ResourceArray): void {
  const origin = array.origin;
  const items = array.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const self = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const x: Bytes | null = resGetDataString(self.entry.data, self.res);
    if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  }
  const key = pinned(Buf.of(path));
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, key.bytes());
  state = lent.value;
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(calendarData.arrays.places, hash, (i: usize): boolean =>
    isSame(calendarData.arrays.keys.room[i].bytes(), key.bytes()),
  );
  const x2: MapEntryVecU8ResourceArray =
    at !== null
      ? {
          kind: MapEntryVecU8ResourceArrayKind.Occupied,
          value: new MapOccupiedEntryVecU8ResourceArray(new ToArraysOfCalendarData(calendarData), at),
        }
      : {
          kind: MapEntryVecU8ResourceArrayKind.Vacant,
          value: new MapVacantEntryVecU8ResourceArray(new ToArraysOfCalendarData(calendarData), hash, key),
        };
  let x: ResourceArray | null;
  if (x2.kind === MapEntryVecU8ResourceArrayKind.Occupied) {
    const it = x2.value;
    const to = it.map;
    const at6 = it.at;
    const old = aimed<HashMapVecU8ResourceArray>(to).values.room[at6];
    aimed<HashMapVecU8ResourceArray>(to).values.room[at6] = array as ResourceArray;
    x = old;
  } else {
    const it = x2.value;
    const to = it.map;
    const hash2: u64 = it.hash;
    aimed<HashMapVecU8ResourceArray>(to).keys.push(it.key);
    aimed<HashMapVecU8ResourceArray>(to).values.push(array);
    placesAdd(aimed<HashMapVecU8ResourceArray>(to).places, hash2);
    x = null;
  }
}

export function calendarDataProcessAlias(calendarData: Pinned<CalendarData>, path: Bytes, value: ResourceValue): Alias {
  const public_ = value.res >>> 28;
  let x: i32;
  switch (public_) {
    case URES_TABLE32:
    case URES_TABLE16: {
      x = URES_TABLE;
      break;
    }
    case URES_STRING_V2: {
      x = URES_STRING;
      break;
    }
    case URES_ARRAY16: {
      x = URES_ARRAY;
      break;
    }
    default: {
      x = public_;
    }
  }
  if (x !== URES_ALIAS) {
    return { kind: AliasKind.None };
  }
  let x3: Bytes | null | undefined;
  if (value.res >>> 28 === URES_ALIAS) {
    const x4: [Bytes, usize] | null = resourceDataSplitCount32(value.entry.data, value.res, 2);
    let x5: Bytes | null;
    if (x4 !== null) {
      const all = x4[0];
      const length = all.length;
      const count = Math.trunc(length / 2);
      x5 = newDataString(all.subarray(0, count * 2), x4[1]);
    } else {
      x5 = null;
    }
    x3 = x5;
  } else {
    x3 = undefined;
  }
  const x4: Bytes | null = x3 !== undefined ? x3 : null;
  let x5: Bytes | null;
  if (x4 !== null) {
    const to = Math.trunc(x4.length / 2);
    let x6: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x4.subarray(0, to2 * 2);
      x6 = units;
    } else {
      x6 = listed([]);
    }
    x5 = x6;
  } else {
    x5 = null;
  }
  if (x5 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const alias: Bytes = x5;
  const rest: Bytes = bytesViewSliceClamped_U162(alias, [ALIAS_PREFIX.length, Math.trunc(alias.length / 2)]);
  const self: Bytes = bytesViewSliceClamped_U162(alias, [0, ALIAS_PREFIX.length]);
  const to = Math.trunc(self.length / 2);
  if (to === ALIAS_PREFIX.length && allFrom(0, to, i => load16(self, i * 2) === ALIAS_PREFIX[i])) {
    const to2 = Math.trunc(rest.length / 2);
    const slash: usize | null = positionFrom(0, to2, i => load16(rest, i * 2) === 47);
    if (slash !== null && slash >= 1) {
      const calendarType: Bytes = bytesViewSlice_U162RangeUsize(rest, [0, slash]);
      const target: Bytes = bytesViewSlice_U162RangeFromUsize(rest, [slash + 1, slash + 1]);
      const to3 = Math.trunc(calendarType.length / 2);
      const to4 = Math.trunc(target.length / 2);
      const x2 =
        to3 === calendarData.calendarType.length && allFrom(0, to3, i => load16(calendarType, i * 2) === calendarData.calendarType.room[i]);
      const x6 = to4 === path.length && allFrom(0, to4, i => load16(target, i * 2) === path[i]);
      if (x2 && !x6) {
        const to5 = Math.trunc(target.length / 2);
        const all = pinned(new Buf());
        all.reserve(0 + to5);
        for (let i = 0; i < to5; i++) {
          const x7 = load16(target, i * 2);
          all.push(x7 <= 255 ? x7 : 0);
        }
        return { kind: AliasKind.SameCalendar, value: all };
      }
      if (!x2 && x6) {
        const to5 = Math.trunc(calendarType.length / 2);
        if (to5 === GREGORIAN.length && allFrom(0, to5, i => load16(calendarType, i * 2) === GREGORIAN[i])) {
          return { kind: AliasKind.Gregorian };
        }
      }
      if (!x2 && x6) {
        if (calendarData.nextCalendarType === null) calendarData.nextCalendarType = calendarType as Bytes | null;
        const rows: Bytes = calendarData.nextCalendarType!;
        if (isSame(cut(rows, 0, Math.trunc(rows.length / 2) * 2), cut(calendarType, 0, Math.trunc(calendarType.length / 2) * 2))) {
          return { kind: AliasKind.DifferentCalendar };
        }
      }
    }
  }
  throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
}

export function calendarDataProcessResource(
  calendarData: Pinned<CalendarData>,
  path: Pinned<Buf>,
  value: ResourceValue,
  depth: usize,
): void {
  if (depth > DTFMTSYM_MAX_DEPTH) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  const table = resourceValueGetTable(value);
  const pathLength = path.length;
  let hasStrings: boolean = false as boolean;
  const origin = table.origin;
  const keys = table.keys;
  const items = table.items;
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
    if (endsWith(x, VARIANT)) continue;
    const public_ = value2.res >>> 28;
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
      hasStrings = true as boolean;
      continue;
    }
    path.push(ch("/"));
    path.add(x);
    const x3: Bytes | null = stripPrefix(path.bytes(), "cyclicNameSets");
    let holds: boolean = x3 === null || isUsedCyclicNameSet(x3);
    if (holds) {
      let state: u32 = 0;
      state = Math.imul((state ^ path.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, path.bytes());
      state = lent.value;
      let holds2: boolean =
        placesFind_Fn(calendarData.arrays.places, u64(state), (i2: usize): boolean =>
          isSame(path.bytes(), calendarData.arrays.keys.room[i2].bytes()),
        ) !== null;
      if (!holds2) {
        let state2: u32 = 0;
        state2 = Math.imul((state2 ^ path.length) >>> 0, 0x1000193) >>> 0;
        const lent2 = new Ref<u32>(state2);
        oneShotHasherWrite(lent2, path.bytes());
        state2 = lent2.value;
        holds2 =
          placesFind_Fn(calendarData.tables.places, u64(state2), (i2: usize): boolean =>
            isSame(path.bytes(), calendarData.tables.keys.room[i2].bytes()),
          ) !== null;
      }
      holds = !holds2;
    }
    if (holds) {
      const x5: Alias = calendarDataProcessAlias(calendarData, path.bytes(), value2);
      const public2 = value2.res >>> 28;
      let x4: i32;
      switch (public2) {
        case URES_TABLE32:
        case URES_TABLE16: {
          x4 = URES_TABLE;
          break;
        }
        case URES_STRING_V2: {
          x4 = URES_STRING;
          break;
        }
        case URES_ARRAY16: {
          x4 = URES_ARRAY;
          break;
        }
        default: {
          x4 = public2;
        }
      }
      if (x5.kind === AliasKind.SameCalendar) {
        const target = x5.value;
        calendarData.pendingAliases.push([target, pinned(Buf.of(path.bytes()))]);
      } else if (x4 === URES_ARRAY) {
        calendarDataPutArray(calendarData, path.bytes(), resourceValueGetArray(value2));
      } else if (x4 === URES_TABLE) {
        calendarDataProcessResource(calendarData, path, value2, depth + 1);
      }
    }
    path.truncate(pathLength);
  }
  if (hasStrings) {
    const key = pinned(Buf.of(path.bytes()));
    let state: u32 = 0;
    state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, key.bytes());
    state = lent.value;
    const hash: u64 = u64(state);
    const at: usize | null = placesFind_Fn(calendarData.tables.places, hash, (i: usize): boolean =>
      isSame(calendarData.tables.keys.room[i].bytes(), key.bytes()),
    );
    const x2: MapEntryVecU8ResourceTable =
      at !== null
        ? {
            kind: MapEntryVecU8ResourceTableKind.Occupied,
            value: new MapOccupiedEntryVecU8ResourceTable(new ToTablesOfCalendarData(calendarData), at),
          }
        : {
            kind: MapEntryVecU8ResourceTableKind.Vacant,
            value: new MapVacantEntryVecU8ResourceTable(new ToTablesOfCalendarData(calendarData), hash, key),
          };
    let x: Pinned<ResourceTable> | null;
    if (x2.kind === MapEntryVecU8ResourceTableKind.Occupied) {
      const it = x2.value;
      const to = it.map;
      const at6 = it.at;
      const old = aimed<HashMapVecU8ResourceTable>(to).values.room[at6];
      aimed<HashMapVecU8ResourceTable>(to).values.room[at6] = table as Pinned<ResourceTable>;
      x = old;
    } else {
      const it = x2.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      aimed<HashMapVecU8ResourceTable>(to).keys.push(it.key);
      aimed<HashMapVecU8ResourceTable>(to).values.push(table);
      placesAdd(aimed<HashMapVecU8ResourceTable>(to).places, hash2);
      x = null;
    }
  }
}

/** Copies each target to the path of its alias. An alias whose target has not been loaded stays pending. */
export function calendarDataResolveAliases(calendarData: Pinned<CalendarData>): void {
  for (;;) {
    const old = pinned(calendarData.pendingAliases.moved());
    calendarData.pendingAliases.become(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    const before = old.length;
    const all: Lasting<[Pinned<Buf>, Pinned<Buf>][]> = old.all();
    for (const item of all) {
      const target = item[0];
      const path = item[1];
      let state: u32 = 0;
      state = Math.imul((state ^ target.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, target.bytes());
      state = lent.value;
      const x: usize | null = placesFind_Fn(calendarData.arrays.places, u64(state), (i: usize): boolean =>
        isSame(target.bytes(), calendarData.arrays.keys.room[i].bytes()),
      );
      if (x !== null) {
        const array = calendarData.arrays.values.room[x];
        let state2: u32 = 0;
        state2 = Math.imul((state2 ^ path.length) >>> 0, 0x1000193) >>> 0;
        const lent2 = new Ref<u32>(state2);
        oneShotHasherWrite(lent2, path.bytes());
        state2 = lent2.value;
        if (
          !(
            placesFind_Fn(calendarData.arrays.places, u64(state2), (i: usize): boolean =>
              isSame(path.bytes(), calendarData.arrays.keys.room[i].bytes()),
            ) !== null
          )
        ) {
          let state3: u32 = 0;
          state3 = Math.imul((state3 ^ path.length) >>> 0, 0x1000193) >>> 0;
          const lent3 = new Ref<u32>(state3);
          oneShotHasherWrite(lent3, path.bytes());
          state3 = lent3.value;
          const hash: u64 = u64(state3);
          const at: usize | null = placesFind_Fn(calendarData.arrays.places, hash, (i: usize): boolean =>
            isSame(calendarData.arrays.keys.room[i].bytes(), path.bytes()),
          );
          const x3: MapEntryVecU8ResourceArray =
            at !== null
              ? {
                  kind: MapEntryVecU8ResourceArrayKind.Occupied,
                  value: new MapOccupiedEntryVecU8ResourceArray(new ToArraysOfCalendarData(calendarData), at),
                }
              : {
                  kind: MapEntryVecU8ResourceArrayKind.Vacant,
                  value: new MapVacantEntryVecU8ResourceArray(new ToArraysOfCalendarData(calendarData), hash, path),
                };
          let x2: ResourceArray | null;
          if (x3.kind === MapEntryVecU8ResourceArrayKind.Occupied) {
            const it = x3.value;
            const to = it.map;
            const at6 = it.at;
            const old2 = aimed<HashMapVecU8ResourceArray>(to).values.room[at6];
            aimed<HashMapVecU8ResourceArray>(to).values.room[at6] = array;
            x2 = old2;
          } else {
            const it = x3.value;
            const to = it.map;
            const hash2: u64 = it.hash;
            aimed<HashMapVecU8ResourceArray>(to).keys.push(it.key);
            aimed<HashMapVecU8ResourceArray>(to).values.push(array);
            placesAdd(aimed<HashMapVecU8ResourceArray>(to).places, hash2);
            x2 = null;
          }
        }
      } else {
        let state2: u32 = 0;
        state2 = Math.imul((state2 ^ target.length) >>> 0, 0x1000193) >>> 0;
        const lent2 = new Ref<u32>(state2);
        oneShotHasherWrite(lent2, target.bytes());
        state2 = lent2.value;
        const x2: usize | null = placesFind_Fn(calendarData.tables.places, u64(state2), (i: usize): boolean =>
          isSame(target.bytes(), calendarData.tables.keys.room[i].bytes()),
        );
        if (x2 !== null) {
          const table = calendarData.tables.values.room[x2];
          let state3: u32 = 0;
          state3 = Math.imul((state3 ^ path.length) >>> 0, 0x1000193) >>> 0;
          const lent3 = new Ref<u32>(state3);
          oneShotHasherWrite(lent3, path.bytes());
          state3 = lent3.value;
          if (
            !(
              placesFind_Fn(calendarData.tables.places, u64(state3), (i: usize): boolean =>
                isSame(path.bytes(), calendarData.tables.keys.room[i].bytes()),
              ) !== null
            )
          ) {
            let state4: u32 = 0;
            state4 = Math.imul((state4 ^ path.length) >>> 0, 0x1000193) >>> 0;
            const lent4 = new Ref<u32>(state4);
            oneShotHasherWrite(lent4, path.bytes());
            state4 = lent4.value;
            const hash: u64 = u64(state4);
            const at: usize | null = placesFind_Fn(calendarData.tables.places, hash, (i: usize): boolean =>
              isSame(calendarData.tables.keys.room[i].bytes(), path.bytes()),
            );
            const x4: MapEntryVecU8ResourceTable =
              at !== null
                ? {
                    kind: MapEntryVecU8ResourceTableKind.Occupied,
                    value: new MapOccupiedEntryVecU8ResourceTable(new ToTablesOfCalendarData(calendarData), at),
                  }
                : {
                    kind: MapEntryVecU8ResourceTableKind.Vacant,
                    value: new MapVacantEntryVecU8ResourceTable(new ToTablesOfCalendarData(calendarData), hash, path),
                  };
            let x3: Pinned<ResourceTable> | null;
            if (x4.kind === MapEntryVecU8ResourceTableKind.Occupied) {
              const it = x4.value;
              const to = it.map;
              const at6 = it.at;
              const old2 = aimed<HashMapVecU8ResourceTable>(to).values.room[at6];
              aimed<HashMapVecU8ResourceTable>(to).values.room[at6] = table;
              x3 = old2;
            } else {
              const it = x4.value;
              const to = it.map;
              const hash2: u64 = it.hash;
              aimed<HashMapVecU8ResourceTable>(to).keys.push(it.key);
              aimed<HashMapVecU8ResourceTable>(to).values.push(table);
              placesAdd(aimed<HashMapVecU8ResourceTable>(to).places, hash2);
              x3 = null;
            }
          }
        } else {
          calendarData.pendingAliases.push([target, path]);
        }
      }
    }
    const x = calendarData.pendingAliases.length;
    if (x === 0 || x === before) return;
  }
}

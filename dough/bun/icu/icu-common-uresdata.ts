// Made by tools/from-rust/bun.sh.
import { int, load16, load32 } from "dough";
import { Ref, USIZE_MAX } from "../rust/core.ts";
import { positionFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { lastIndexOfChar, stripSuffixBytes, zeros } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { castSignedU32, usizeOfInt } from "../rust/integers.ts";
import { saturatingMulUsize } from "../rust/rare.ts";
import { RES_PATH_SEPARATOR } from "./constants-2.ts";
import {
  URES_ARRAY,
  URES_ARRAY16,
  URES_ATT_IS_POOL_BUNDLE,
  URES_ATT_NO_FALLBACK,
  URES_ATT_USES_POOL_BUNDLE,
  URES_INDEX_16BIT_TOP,
  URES_INDEX_ATTRIBUTES,
  URES_INDEX_KEYS_TOP,
  URES_INDEX_LENGTH,
  URES_INDEX_MAX_TABLE_LENGTH,
  URES_INDEX_POOL_CHECKSUM,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_INVALID_FORMAT_ERROR,
} from "./constants-3.ts";
import { ItemsKind } from "./records-4.ts";
import type { Items } from "./records-4.ts";
import { ResourceData } from "./records-8.ts";
import { UDataInfo, UDataMemory } from "./records-10.ts";
import { ThrownUErrorCode, UresdataKeysKind } from "./records-11.ts";
import type { UresdataKeys } from "./records-11.ts";
import { BYTES_RES } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { RES_FIND_LAST_KEY_TABLE } from "./tables-2.ts";
import { BYTES_VIEW_EMPTY_U162, BYTES_VIEW_EMPTY_U324, URESDATA_EMPTY } from "./tables-6.ts";
import { unpack4 } from "./members.ts";
import { bytesViewSliceClamped_U162, bytesViewSliceClamped_U324 } from "./icu-common-bytes.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { doOpenChoice } from "./model-bun-icu-common.ts";
import { uresdataStrtol } from "./icu-common-uresdata-2.ts";

/** Returns `None` unless the unit at `length` is a NUL. */
export function newDataString(rest: Bytes, length: usize): Bytes | null {
  const to = Math.trunc(rest.length / 2) * 2;
  const units: Bytes = cut(rest, 0, to);
  const count = Math.trunc(to / 2);
  const to2 = length + 1;
  let x: Bytes | null;
  if (to2 <= count) {
    const units2: Bytes = units.subarray(0, to2 * 2);
    const to3 = Math.trunc(units2.length / 2);
    x = to3 > 0 && isSame(cut(units2, (to3 - 1) * 2, (to3 - 1) * 2 + 2), zeros(2)) ? units.subarray(0, to2 * 2) : null;
  } else {
    x = null;
  }
  return x !== null ? x : null;
}

/** Without a NUL `table_key` is not equal to any key. */
export function compareKeys(key: Bytes, given: Bytes): int {
  const count = Math.min(key.length, given.length);
  let found: [u8, u8] | null = null;
  for (let i = 0; i < count; i++) {
    const item = key[i];
    const item2 = given[i];
    if (item !== item2) {
      found = [item, item2];
      break;
    }
  }
  const result: [u8, u8] | null = found;
  if (result !== null) {
    const c1 = result[0];
    const c2 = result[1];
    if (c1 < c2) return -1;
    return 1;
  }
  const at = key.length;
  if (at < given.length && given[at] === 0) return 0;
  if (at < given.length) return -1;
  return 1;
}

/** The root is the empty string. */
export function resourceDataEmpty(): ResourceData {
  const units: Bytes = cut(URESDATA_EMPTY, 0, 2);
  const count = Math.trunc(2 / 2);
  return new ResourceData(ALL_LOCALES_TABLE, units.subarray(0, count * 2), null, ALL_LOCALES_TABLE, 0, 0, 0, 0, false, false, false);
}

export function newResourceData(given: Pinned<UDataMemory>): ResourceData {
  const info = given.info;
  const bytes = given.memory;
  const length = bytes.length;
  const count = Math.trunc(length / 4);
  const rootRes = 0 < count ? load32(bytes, 0) : 0;
  const units: Bytes = cut(URESDATA_EMPTY, 0, 2);
  const count2 = Math.trunc(2 / 2);
  const data = pinned(
    new ResourceData(bytes, units.subarray(0, count2 * 2), null, ALL_LOCALES_TABLE, rootRes, 0, 0, 0, false, false, false),
  );
  if (!(data.rootRes >>> 28 === URES_TABLE || data.rootRes >>> 28 === URES_TABLE16 || data.rootRes >>> 28 === URES_TABLE32))
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const x: Bytes = unpack4(info.formatVersion);
  if (x[0] === 1 && x[1] === 0) {
    data.localKeyLimit = 0x10000;
    return data.moved();
  }
  const length2 = data.bytes.length;
  const units2: Bytes = data.bytes;
  const count3 = Math.trunc(length2 / 4);
  const at = 1 + URES_INDEX_LENGTH;
  const indexLength = (at < count3 ? load32(units2, at * 4) : 0) & 255;
  if (indexLength <= URES_INDEX_MAX_TABLE_LENGTH) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const length3 = data.bytes.length;
  const units3: Bytes = data.bytes;
  const count4 = Math.trunc(length3 / 4);
  const at6 = 1 + URES_INDEX_KEYS_TOP;
  const keysTop = castSignedU32(at6 < count4 ? load32(units3, at6 * 4) : 0);
  if (keysTop > 1 + indexLength) data.localKeyLimit = Math.imul(keysTop, 4) | 0;
  const x2: Bytes = unpack4(info.formatVersion);
  if (x2[0] === 3) {
    const length4 = data.bytes.length;
    const units4: Bytes = data.bytes;
    const count5 = Math.trunc(length4 / 4);
    const at7 = 1 + URES_INDEX_LENGTH;
    data.poolStringIndexLimit = (at7 < count5 ? load32(units4, at7 * 4) : 0) >>> 8;
  }
  if (indexLength > URES_INDEX_ATTRIBUTES) {
    const length4 = data.bytes.length;
    const units4: Bytes = data.bytes;
    const count5 = Math.trunc(length4 / 4);
    const at7 = 1 + URES_INDEX_ATTRIBUTES;
    const attributes = at7 < count5 ? load32(units4, at7 * 4) : 0;
    data.noFallback = (attributes & URES_ATT_NO_FALLBACK) !== 0;
    data.isPoolBundle = (attributes & URES_ATT_IS_POOL_BUNDLE) !== 0;
    data.usesPoolBundle = (attributes & URES_ATT_USES_POOL_BUNDLE) !== 0;
    data.poolStringIndexLimit = (data.poolStringIndexLimit | ((attributes & 61440) << 12)) >>> 0;
    data.poolStringIndex16Limit = attributes >>> 16;
  }
  if ((data.isPoolBundle || data.usesPoolBundle) && indexLength <= URES_INDEX_POOL_CHECKSUM)
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  let holds: boolean = indexLength > URES_INDEX_16BIT_TOP;
  if (holds) {
    const length4 = data.bytes.length;
    const units4: Bytes = data.bytes;
    const count5 = Math.trunc(length4 / 4);
    const at7 = 1 + URES_INDEX_16BIT_TOP;
    holds = castSignedU32(at7 < count5 ? load32(units4, at7 * 4) : 0) > keysTop;
  }
  if (holds) {
    const length4 = bytes.length;
    const count5 = Math.trunc(length4 / 2);
    data.units = bytesViewSliceClamped_U162(bytes.subarray(0, count5 * 2), [saturatingMulUsize(usizeOfInt(keysTop), 2), USIZE_MAX]);
  }
  return data.moved();
}

export function resourceDataUsePool(resourceData: Pinned<ResourceData>, pool: Pinned<ResourceData>): void {
  let holds: boolean = !pool.isPoolBundle;
  if (!holds) {
    const length = resourceData.bytes.length;
    const units: Bytes = resourceData.bytes;
    const count = Math.trunc(length / 4);
    const at = 1 + URES_INDEX_POOL_CHECKSUM;
    const length2 = pool.bytes.length;
    const units2: Bytes = pool.bytes;
    const count2 = Math.trunc(length2 / 4);
    const at6 = 1 + URES_INDEX_POOL_CHECKSUM;
    holds = (at < count ? load32(units, at * 4) : 0) !== (at6 < count2 ? load32(units2, at6 * 4) : 0);
  }
  if (holds) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const length = pool.bytes.length;
  const units: Bytes = pool.bytes;
  const count = Math.trunc(length / 4);
  const at = 1 + URES_INDEX_LENGTH;
  const from = 4 * (1 + ((at < count ? load32(units, at * 4) : 0) & 255));
  let x: Bytes;
  if (from <= pool.bytes.length) {
    const value: Bytes = cut(pool.bytes, from);
    x = value;
  } else {
    x = NOTHING;
  }
  resourceData.poolKeys = x;
  resourceData.pool = pool;
}

export function resourceDataKeyAt(resourceData: Pinned<ResourceData>, keys: UresdataKeys, i: usize): Bytes {
  let x: Bytes;
  if (keys.kind === UresdataKeysKind.Offsets16) {
    const offsets: Bytes = keys.value;
    const to = Math.trunc(offsets.length / 2);
    let x2: u16;
    if (i < to) {
      const bytes = cut(offsets, i * 2, i * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    const offset = x2 as i32;
    if (offset < resourceData.localKeyLimit) {
      const from = usizeOfInt(offset);
      let x3: Bytes;
      if (from <= resourceData.bytes.length) {
        const value: Bytes = cut(resourceData.bytes, from);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      x = x3;
    } else {
      const offset2 = x2 as i32;
      const from = usizeOfInt((offset2 - resourceData.localKeyLimit) | 0);
      let x3: Bytes;
      if (from <= resourceData.poolKeys.length) {
        const value: Bytes = cut(resourceData.poolKeys, from);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      x = x3;
    }
  } else {
    const offsets: Bytes = keys.value;
    const to = Math.trunc(offsets.length / 4);
    let x2: i32;
    if (i < to) {
      const bytes = cut(offsets, i * 4, i * 4 + 4);
      x2 = load32(bytes, 0) | 0;
    } else {
      x2 = 0;
    }
    if (x2 >= 0) {
      const from = usizeOfInt(x2);
      let x3: Bytes;
      if (from <= resourceData.bytes.length) {
        const value: Bytes = cut(resourceData.bytes, from);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      x = x3;
    } else {
      const from = usizeOfInt(x2 & 0x7fffffff);
      let x3: Bytes;
      if (from <= resourceData.poolKeys.length) {
        const value: Bytes = cut(resourceData.poolKeys, from);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      x = x3;
    }
  }
  return x;
}

export function resourceDataSearch(resourceData: Pinned<ResourceData>, keys: UresdataKeys, length: usize, key: Bytes): usize | null {
  "use inline";
  let start: usize = 0 as usize;
  let limit: usize = length;
  while (start < limit) {
    const middle = 0 + Math.trunc((start + limit) / 2);
    const x = compareKeys(key, resourceDataKeyAt(resourceData, keys, middle));
    if (x < 0) {
      limit = middle;
    } else if (x > 0) {
      start = middle + 1;
    } else {
      return middle;
    }
  }
  return null;
}

export function resourceDataItemAt(resourceData: Pinned<ResourceData>, items: Items, i: usize): u32 {
  if (items.kind === ItemsKind.Resources) {
    const resources: Bytes = items.first;
    const to = Math.trunc(resources.length / 4);
    let x: u32;
    if (i < to) {
      const bytes = cut(resources, i * 4, i * 4 + 4);
      x = load32(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  const units: Bytes = items.first;
  const to = Math.trunc(units.length / 2);
  let x: u16;
  if (i < to) {
    const bytes = cut(units, i * 2, i * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const offset = x;
  const local: u32 | null = offset >= resourceData.poolStringIndex16Limit ? offset - resourceData.poolStringIndex16Limit : null;
  return ((URES_STRING_V2 << 28) | (local !== null ? (local + resourceData.poolStringIndexLimit) >>> 0 : offset)) >>> 0;
}

/** Returns the bytes after the count at the offset of `res`, and the count, if so many elements of `size` bytes follow. */
export function resourceDataSplitCount32(resourceData: Pinned<ResourceData>, res: u32, size: usize): [Bytes, usize] | null {
  const offset = res & 0xfffffff;
  let start: Bytes;
  if (offset === 0) {
    start = URESDATA_EMPTY;
  } else {
    const from = 4 * offset;
    if (!(from <= resourceData.bytes.length)) return null;
    start = cut(resourceData.bytes, from);
  }
  if (!(start.length >= 4)) return null;
  const count = cut(start, 0, 4);
  const rest = cut(start, 4);
  const count2 = count;
  const rest2 = rest;
  const count3 = usizeOfInt(load32(count2, 0) | 0);
  return count3 <= 0 + Math.trunc(rest2.length / size) ? [rest2, count3] : null;
}

/** Returns `None` if `res` is not a table, or if its length is invalid. */
export function resourceDataTable(resourceData: Pinned<ResourceData>, res: u32): [UresdataKeys, Items] | null {
  const offset = res & 0xfffffff;
  const x2 = res >>> 28;
  let x: [UresdataKeys, Items];
  switch (x2) {
    case URES_TABLE: {
      if (offset === 0) {
        x = [
          { kind: UresdataKeysKind.Offsets16, value: BYTES_VIEW_EMPTY_U162 },
          { kind: ItemsKind.Resources, first: BYTES_VIEW_EMPTY_U324, second: 0 },
        ];
        break;
      }
      const length = resourceData.bytes.length;
      const units: Bytes = resourceData.bytes;
      const count = Math.trunc(length / 2);
      const index = 2 * offset;
      const x3: [Bytes, usize] | null =
        index < count ? [bytesViewSliceClamped_U162(units.subarray(0, count * 2), [index + 1, USIZE_MAX]), load16(units, index * 2)] : null;
      if (x3 === null) return null;
      const keys: Bytes = x3[0];
      const length2 = x3[1];
      const length3 = resourceData.bytes.length;
      const units2: Bytes = resourceData.bytes;
      const count2 = Math.trunc(length3 / 4);
      const items: Bytes = bytesViewSliceClamped_U324(units2.subarray(0, count2 * 4), [
        offset + 1 + (0 + Math.trunc(length2 / 2)),
        USIZE_MAX,
      ]);
      x = [
        { kind: UresdataKeysKind.Offsets16, value: keys },
        { kind: ItemsKind.Resources, first: items, second: length2 },
      ];
      break;
    }
    case URES_TABLE16: {
      const units: Bytes = resourceData.units;
      const index = res & 0xfffffff;
      const to = Math.trunc(units.length / 2);
      const x3: [Bytes, usize] | null =
        index < to ? [bytesViewSliceClamped_U162(units, [index + 1, USIZE_MAX]), load16(units, index * 2)] : null;
      if (x3 === null) return null;
      const keys: Bytes = x3[0];
      const length = x3[1];
      x = [
        { kind: UresdataKeysKind.Offsets16, value: keys },
        { kind: ItemsKind.Strings16, first: bytesViewSliceClamped_U162(keys, [length, USIZE_MAX]), second: length },
      ];
      break;
    }
    case URES_TABLE32: {
      const x3: [Bytes, usize] | null = resourceDataSplitCount32(resourceData, res, 8);
      if (x3 === null) return null;
      const keys: Bytes = x3[0];
      const length = x3[1];
      const length2 = keys.length;
      const count = Math.trunc(length2 / 4);
      const length3 = keys.length;
      const count2 = Math.trunc(length3 / 4);
      x = [
        { kind: UresdataKeysKind.Offsets32, value: keys.subarray(0, count * 4) },
        { kind: ItemsKind.Resources, first: bytesViewSliceClamped_U324(keys.subarray(0, count2 * 4), [length, USIZE_MAX]), second: length },
      ];
      break;
    }
    default: {
      return null;
    }
  }
  return x;
}

/** Returns `None` if `res` is not an array, or if its length is invalid. */
export function resourceDataArray(resourceData: Pinned<ResourceData>, res: u32): Items | null {
  const x = res >>> 28;
  if (x === URES_ARRAY) {
    const x2: [Bytes, usize] | null = resourceDataSplitCount32(resourceData, res, 4);
    let x3: Items | null;
    if (x2 !== null) {
      const all = x2[0];
      const length = all.length;
      const count = Math.trunc(length / 4);
      x3 = { kind: ItemsKind.Resources, first: all.subarray(0, count * 4), second: x2[1] };
    } else {
      x3 = null;
    }
    return x3;
  }
  if (x === URES_ARRAY16) {
    const units: Bytes = resourceData.units;
    const index = res & 0xfffffff;
    const to = Math.trunc(units.length / 2);
    const x2: [Bytes, usize] | null =
      index < to ? [bytesViewSliceClamped_U162(units, [index + 1, USIZE_MAX]), load16(units, index * 2)] : null;
    return x2 !== null ? { kind: ItemsKind.Strings16, first: x2[0], second: x2[1] } : null;
  }
  return null;
}

export function resourceDataTableItemByKey(resourceData: Pinned<ResourceData>, table: u32, key: Bytes): u32 | null {
  const x: [UresdataKeys, Items] | null = resourceDataTable(resourceData, table);
  if (x === null) return null;
  const keys: UresdataKeys = x[0];
  const items: Items = x[1];
  const length = items.second;
  const x2: usize | null = resourceDataSearch(resourceData, keys, length, key);
  if (x2 === null) return null;
  return resourceDataItemAt(resourceData, items, x2);
}

/** Returns the copy of `key` that the data have. */
export function resourceDataFindKey(resourceData: Pinned<ResourceData>, table: u32, key: Bytes): Bytes | null {
  "use cold";
  const x: [UresdataKeys, Items] | null = resourceDataTable(resourceData, table);
  if (x === null) return null;
  const keys: UresdataKeys = x[0];
  const items: Items = x[1];
  const length = items.second;
  const x2: usize | null = resourceDataSearch(resourceData, keys, length, key);
  if (x2 === null) return null;
  return resourceDataKeyAt(resourceData, keys, x2);
}

/** Returns the items of a table or an array. */
export function resourceDataItems(resourceData: Pinned<ResourceData>, container: u32): Items | null {
  "use inline";
  if (container >>> 28 === URES_TABLE || container >>> 28 === URES_TABLE16 || container >>> 28 === URES_TABLE32) {
    const x: [UresdataKeys, Items] | null = resourceDataTable(resourceData, container);
    if (x === null) return null;
    return x[1];
  }
  return resourceDataArray(resourceData, container);
}

export function resourceDataItemByIndex(resourceData: Pinned<ResourceData>, container: u32, i: usize): u32 | null {
  const x: Items | null = resourceDataItems(resourceData, container);
  if (x === null) return null;
  const length = x.second;
  return i < length ? resourceDataItemAt(resourceData, x, i) : null;
}

export function resourceDataKeyByIndex(resourceData: Pinned<ResourceData>, table: u32, i: usize): Bytes | null {
  const x: [UresdataKeys, Items] | null = resourceDataTable(resourceData, table);
  if (x === null) return null;
  const keys: UresdataKeys = x[0];
  const items: Items = x[1];
  const length = items.second;
  return i < length ? resourceDataKeyAt(resourceData, keys, i) : null;
}

/** Returns `None` if the length of a table or array is invalid. Other types are checked when read. */
export function resourceDataCountItems(resourceData: Pinned<ResourceData>, res: u32): usize | null {
  const type_ = res >>> 28;
  if (type_ === URES_TABLE || type_ === URES_TABLE16 || type_ === URES_TABLE32 || type_ === URES_ARRAY || type_ === URES_ARRAY16) {
    const x: Items | null = resourceDataItems(resourceData, res);
    let x2: usize | null;
    if (x !== null) {
      const x4 = x as Items;
      const length = x4.second;
      x2 = length;
    } else {
      x2 = null;
    }
    return x2;
  }
  return 1;
}

/** Returns the units from `offset` to the end of this bundle or the pool bundle. */
export function resourceDataStringV2At(resourceData: Pinned<ResourceData>, offset: u32): Bytes | null {
  let x: Bytes;
  if (offset >= resourceData.poolStringIndexLimit) {
    const local = offset - resourceData.poolStringIndexLimit;
    x = bytesViewSliceClamped_U162(resourceData.units, [local, USIZE_MAX]);
  } else {
    const x2: Pinned<ResourceData> | null = resourceData.pool;
    if (x2 === null) return null;
    x = bytesViewSliceClamped_U162(x2.units, [offset, USIZE_MAX]);
  }
  return x;
}

export function resLoad(path: Bytes | null, name: Bytes): ResourceData {
  return newResourceData(
    doOpenChoice(path, BYTES_RES, name, (info: UDataInfo): boolean => {
      let holds: boolean = info.sizeofUchar === 2 && isText(unpack4(info.dataFormat), "ResB");
      if (holds) {
        const x2: Bytes = unpack4(info.formatVersion);
        holds = x2[0] >= 1 && x2[0] <= 3;
      }
      return holds;
    }),
  );
}

export function resGetDataString(data: Pinned<ResourceData>, res: u32): Bytes | null {
  const x = res >>> 28;
  if (x === URES_STRING) {
    const x2: [Bytes, usize] | null = resourceDataSplitCount32(data, res, 2);
    let x3: Bytes | null;
    if (x2 !== null) {
      const all = x2[0];
      const length = all.length;
      const count = Math.trunc(length / 2);
      x3 = newDataString(all.subarray(0, count * 2), x2[1]);
    } else {
      x3 = null;
    }
    const x32: Bytes | null = x3;
    return x32;
  }
  if (x === URES_STRING_V2) {
    const x2: Bytes | null = resourceDataStringV2At(data, res & 0xfffffff);
    if (x2 === null) return null;
    const unit = (at: usize): i32 => {
      const to = Math.trunc(x2.length / 2);
      let x3: u16;
      if (at < to) {
        const bytes = cut(x2, at * 2, at * 2 + 2);
        x3 = load16(bytes, 0);
      } else {
        x3 = 0;
      }
      const x32: u16 = x3;
      return x32;
    };
    let start: usize;
    let length: i32;
    const to = Math.trunc(x2.length / 2);
    if (!(0 < to)) return null;
    const first = load16(x2, 0);
    if (first < 56320 || first >= 57344) {
      const to2 = Math.trunc(x2.length / 2) * 2;
      const units: Bytes = cut(x2, 0, to2);
      const count = Math.trunc(to2 / 2);
      const units2: Bytes = units.subarray(0, count * 2);
      const to3 = Math.trunc(units2.length / 2);
      const x3: usize | null = positionFrom(0, to3, i => isSame(cut(units2, i * 2, i * 2 + 2), zeros(2)));
      if (x3 === null) return null;
      const to4 = Math.trunc(units2.length / 2);
      const to5 = x3 + 1;
      return to5 <= to4 ? units2.subarray(0, to5 * 2) : null;
    }
    if (first < 57327) {
      start = 1;
      length = first & 0x3ff;
    } else if (first < 57343) {
      start = 2;
      length = (((first - 57327) | 0) << 16) | unit(1);
    } else {
      start = 3;
      length = (unit(1) << 16) | unit(2);
    }
    return newDataString(bytesViewSliceClamped_U162(x2, [start, USIZE_MAX]), usizeOfInt(length));
  }
  return null;
}

/** Follows `path` ("zoneStrings/3/2") through tables and arrays, and leaves the unresolved part in `path`. */
export function resFindResource(data: Pinned<ResourceData>, res: u32, path: Ref<Bytes>): u32 | null {
  while (path.value.length !== 0) {
    const x: [Bytes, Bytes | null] = cstringSplitOnce(path.value, RES_PATH_SEPARATOR);
    const key: Bytes = x[0];
    const rest: Bytes | null = x[1];
    let x2: u32 | null;
    if (key.length === 0) {
      x2 = null;
    } else if (res >>> 28 === URES_ARRAY || res >>> 28 === URES_ARRAY16) {
      const x3: [i32, boolean] = uresdataStrtol(key);
      if (x3[1]) {
        const index = x3[0];
        x2 = resourceDataItemByIndex(data, res, usizeOfInt(index));
      } else {
        x2 = null;
      }
    } else {
      x2 = resourceDataTableItemByKey(data, res, key);
    }
    if (x2 === null) return null;
    res = x2;
    path.value = rest ?? NOTHING;
    const type_ = res >>> 28;
    if (!(type_ === URES_TABLE || type_ === URES_TABLE16 || type_ === URES_TABLE32 || type_ === URES_ARRAY || type_ === URES_ARRAY16))
      break;
  }
  return res;
}

/** Returns the last key of `path`, all of which `res_find_resource` follows, unless it is an index into an array. */
export function resFindLastKey(data: Pinned<ResourceData>, res: u32, path: Bytes): Bytes | null {
  "use cold";
  const path2: Bytes = stripSuffixBytes(path, RES_FIND_LAST_KEY_TABLE) ?? path;
  const x: usize | null = lastIndexOfChar(path2, RES_PATH_SEPARATOR);
  const start = x !== null ? x + 1 : 0;
  const x2: [Bytes, Bytes] = start <= path2.length ? [cut(path2, 0, start), cut(path2, start)] : [NOTHING, NOTHING];
  let toContainer: Bytes = x2[0];
  const key: Bytes = x2[1];
  const lent = new Ref<Bytes>(toContainer);
  const result = resFindResource(data, res, lent);
  toContainer = lent.value;
  if (result === null) return null;
  return resourceDataFindKey(data, result, key);
}

// Made by tools/from-rust/bun.sh.
import { ch, i64, int, load16, wrapI64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { NOTHING, cut, isAsciiDigit, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { castSignedU32, saturatingAddI64, saturatingMulI64 } from "../rust/integers.ts";
import { URES_ALIAS, URES_INT, URES_STRING, URES_STRING_V2, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import type { Items } from "./records-4.ts";
import { ResourceArray, ResourceTable, ResourceValue } from "./records-8.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import type { UresdataKeys } from "./records-11.ts";
import {
  newDataString,
  resGetDataString,
  resourceDataArray,
  resourceDataItemAt,
  resourceDataKeyAt,
  resourceDataSearch,
  resourceDataSplitCount32,
  resourceDataStringV2At,
  resourceDataTable,
} from "./icu-common-uresdata.ts";

/** Returns `(int32_t)strtol(s, &end, 10)` and whether `*end == 0`. */
export function uresdataStrtol(s: Bytes): [i32, boolean] {
  let sign: i64;
  let number: Bytes;
  let count = 0;
  for (const item of s) {
    let x: boolean;
    switch (item) {
      case 32:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13: {
        x = true;
        break;
      }
      default: {
        x = false;
      }
    }
    if (!x) break;
    count++;
  }
  const x: Bytes = (count <= s.length ? [cut(s, 0, count), cut(s, count)] : [NOTHING, NOTHING])[1];
  if (x.length >= 1 && x[0] === ch("-")) {
    const number2: Bytes = cut(x, 1);
    sign = -1n;
    number = number2;
  } else {
    const number2: Bytes = x.length >= 1 && x[0] === ch("+") ? cut(x, 1) : true ? x : unreachable();
    sign = 1n;
    number = number2;
  }
  const sign2: i64 = sign;
  let count2 = 0;
  for (const item of number) {
    if (!isAsciiDigit(item)) break;
    count2++;
  }
  const x2: [Bytes, Bytes] = count2 <= number.length ? [cut(number, 0, count2), cut(number, count2)] : [NOTHING, NOTHING];
  const digits: Bytes = x2[0];
  const rest: Bytes = x2[1];
  const add = (value: i64, digit: u8): i64 => saturatingAddI64(saturatingMulI64(value, 10n), wrapI64(sign2 * i64((digit - ch("0")) & 255)));
  const isAtEnd = rest.length === 0 && (digits.length === 0) === (s.length === 0);
  let sum: i64 = 0n;
  for (const item of digits) {
    sum = add(sum, item);
  }
  return [int(sum & 0xffffffffn) | 0, isAtEnd];
}

export function resourceValueGetUnicodeString(resourceValue: ResourceValue): Vec<u16> {
  const x: Bytes | null = resGetDataString(resourceValue.entry.data, resourceValue.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const to = Math.trunc(x.length / 2);
  let x2: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = x.subarray(0, to2 * 2);
    x2 = units;
  } else {
    x2 = listed([]);
  }
  const to2 = Math.trunc(x2.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to2);
  for (let i = 0; i < to2; i++) {
    all.push(load16(x2, i * 2));
  }
  return all.moved();
}

/** Returns whether the value is CLDR's "∅∅∅". The offset 0 and a length field of two or three units do not match. */
export function resourceValueIsNoInheritanceMarker(resourceValue: ResourceValue): boolean {
  const isMarker = (units: Bytes): boolean => {
    const to = Math.trunc(units.length / 2);
    const x = 0 < to ? load16(units, 0) : 0;
    const to2 = Math.trunc(units.length / 2);
    const x2 = 1 < to2 ? load16(units, 2) : 0;
    const to3 = Math.trunc(units.length / 2);
    const x3 = 2 < to3 ? load16(units, 4) : 0;
    const to4 = Math.trunc(units.length / 2);
    const x4 = 3 < to4 ? load16(units, 6) : 0;
    if ((x === 8709 && x2 === 8709 && x3 === 8709 && x4 === 0) || (x === 56323 && x2 === 8709 && x3 === 8709 && x4 === 8709)) return true;
    return false;
  };
  const offset = resourceValue.res & 0xfffffff;
  const data = resourceValue.entry.data;
  const x = resourceValue.res >>> 28;
  if (x === URES_STRING_V2 && offset !== 0) {
    const x2: Bytes | null = resourceDataStringV2At(data, offset);
    return x2 !== null && isMarker(x2);
  }
  if (x === URES_STRING) {
    const x2: [Bytes, usize] | null = resourceDataSplitCount32(data, resourceValue.res, 2);
    let x3: Bytes | null;
    if (x2 !== null) {
      const all = x2[0];
      const length = all.length;
      const count = Math.trunc(length / 2);
      x3 = newDataString(all.subarray(0, count * 2), x2[1]);
    } else {
      x3 = null;
    }
    return (
      x3 !== null &&
      Math.trunc(x3.length / 2) === 4 &&
      isText(cut(x3, 0, 2), '\u0005"') &&
      isText(cut(x3, 2, 4), '\u0005"') &&
      isText(cut(x3, 4, 6), '\u0005"')
    );
  }
  return false;
}

/** Returns the elements of a binary or an integer vector, each of `size` bytes. */
export function resourceValuePayload(resourceValue: ResourceValue, type_: i32, size: usize): Bytes {
  const found: [Bytes, usize] | null =
    resourceValue.res >>> 28 === type_ ? resourceDataSplitCount32(resourceValue.entry.data, resourceValue.res, size) : null;
  let x: Bytes | null;
  if (found !== null) {
    const all = found[0];
    const to = size * found[1];
    let x2: Bytes;
    if (to <= all.length) {
      const value: Bytes = cut(all, 0, to);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    x = x2;
  } else {
    x = null;
  }
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  return x;
}

export function resourceValueGetInt(resourceValue: ResourceValue): i32 {
  "use inline";
  if (resourceValue.res >>> 28 === URES_INT) return castSignedU32((resourceValue.res << 4) >>> 0) >> 4;
  throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
}

export function resourceValueGetArray(resourceValue: ResourceValue): ResourceArray {
  "use inline";
  const x: Items | null = resourceDataArray(resourceValue.entry.data, resourceValue.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  return new ResourceArray(resourceValue, x);
}

export function resourceValueGetTable(resourceValue: ResourceValue): Pinned<ResourceTable> {
  const x: [UresdataKeys, Items] | null = resourceDataTable(resourceValue.entry.data, resourceValue.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const keys: UresdataKeys = x[0];
  const items: Items = x[1];
  return pinned(new ResourceTable(resourceValue, keys, items));
}

export function resourceTableGet(resourceTable: Pinned<ResourceTable>, key: Bytes): ResourceValue | null {
  const x2 = resourceTable.items;
  const length = x2.second;
  const x: usize | null = resourceDataSearch(resourceTable.origin.entry.data, resourceTable.keys, length, key);
  if (x === null) return null;
  return new ResourceValue(
    resourceTable.origin.entry,
    resourceTable.origin.validLocaleEntry,
    resourceDataItemAt(resourceTable.origin.entry.data, resourceTable.items, x),
  );
}

export function resourceTableKeyUnlessAlias(resourceTable: Pinned<ResourceTable>, i: usize): Bytes | null {
  "use inline";
  const data = resourceTable.origin.entry.data;
  return resourceDataItemAt(data, resourceTable.items, i) >>> 28 !== URES_ALIAS ? resourceDataKeyAt(data, resourceTable.keys, i) : null;
}

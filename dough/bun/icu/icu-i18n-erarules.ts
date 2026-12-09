// Made by tools/from-rust/bun.sh.
import { load16, load32, subarray } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { isNegativeI32 } from "../rust/rare.ts";
import { EARLIEST } from "./constants.ts";
import { NO_ERA } from "./constants-2.ts";
import { URES_INT_VECTOR, U_ILLEGAL_ARGUMENT_ERROR, U_INVALID_FORMAT_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { ArrayVecU831 } from "./records.ts";
import { EraRules, Eras } from "./records-3.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_CALENDARDATA, BYTES_ERAS, BYTES_INHERITERAS } from "./literals.ts";
import { BYTES_SUPPLEMENTALDATA } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { bytesViewSliceClamped_U162 } from "./icu-common-bytes.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByKey,
  uResourceBundleGetNextResource,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { resGetDataString } from "./icu-common-uresdata.ts";
import { resourceValuePayload, uresdataStrtol } from "./icu-common-uresdata-2.ts";

export function encodeDate(year: i16, month: i32, day: i32): i32 {
  "use inline";
  return (year << 16) | (month << 8) | day;
}

/** Returns the start date of an era, and false if the era is tentative. */
export function readEra(era: Pinned<UResourceBundle>): [i32, boolean] {
  let start: i32 = EARLIEST as i32;
  let hasName: boolean = true as boolean;
  while (era.next < era.size) {
    const item = pinned(uResourceBundleGetNextResource(era));
    const x: Bytes | null = item.key;
    let x2: Bytes | null;
    if (x !== null) {
      const value: usize | null = indexOfChar(x, 0);
      const to = value !== null ? value : 0;
      let x3: Bytes;
      if (to <= x.length) {
        const value2: Bytes = cut(x, 0, to);
        x3 = value2;
      } else {
        x3 = NOTHING;
      }
      x2 = x3;
    } else {
      x2 = null;
    }
    if (x2 !== null && isText(x2, "start")) {
      const x3: Bytes = resourceValuePayload(item.resource, URES_INT_VECTOR, 4);
      const length = x3.length;
      const count = Math.trunc(length / 4);
      const fields: Bytes = x3.subarray(0, count * 4);
      if (Math.trunc(fields.length / 4) !== 3) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
      const to = Math.trunc(fields.length / 4);
      let x4: i32;
      if (0 < to) {
        const bytes = cut(fields, 0, 4);
        x4 = load32(bytes, 0) | 0;
      } else {
        x4 = 0;
      }
      const x7: i16 | null = x4 >= -0x8000 && x4 <= 0x7fff ? x4 : null;
      const to2 = Math.trunc(fields.length / 4);
      let x5: i32;
      if (1 < to2) {
        const bytes = cut(fields, 4, 8);
        x5 = load32(bytes, 0) | 0;
      } else {
        x5 = 0;
      }
      const to3 = Math.trunc(fields.length / 4);
      let x6: i32;
      if (2 < to3) {
        const bytes = cut(fields, 8, 12);
        x6 = load32(bytes, 0) | 0;
      } else {
        x6 = 0;
      }
      if (!(x7 !== null && x5 >= 1 && x5 <= 12 && x6 >= 1 && x6 <= 31)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
      start = encodeDate(x7, x5, x6);
    } else if (x2 !== null && isText(x2, "named")) {
      const x3: Bytes | null = resGetDataString(item.resource.entry.data, item.resource.res);
      if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to = Math.trunc(x3.length / 2);
      let x4: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x3.subarray(0, to2 * 2);
        x4 = units;
      } else {
        x4 = listed([]);
      }
      const self: Bytes = bytesViewSliceClamped_U162(x4, [0, 5]);
      const to2 = Math.trunc(self.length / 2);
      const all = "false";
      hasName &&= !(to2 === 5 && allFrom(0, to2, i => load16(self, i * 2) === all.charCodeAt(i)));
    }
  }
  return [start, hasName];
}

/** Returns the eras of one calendar type, and the type that it inherits from. */
export function erasLoad(calType: Pinned<ArrayVecU831>, includeTentativeEra: boolean): [Pinned<Eras>, Pinned<ArrayVecU831> | null] {
  const x = entryOpenDirect(null, BYTES_SUPPLEMENTALDATA);
  const calendar = pinned(uResourceBundleRoot(x, x));
  const x2 = pinned(uResourceBundleGetByKey(calendar, BYTES_CALENDARDATA));
  calendar.become(x2);
  let x3: Bytes;
  if (calType.length <= 31) {
    const value: Bytes = cut(calType.units, 0, calType.length);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  const x4 = pinned(uResourceBundleGetByKey(calendar, x3));
  calendar.become(x4);
  const eras = pinned(uResourceBundleGetByKey(calendar, BYTES_ERAS));
  const starts = pinned(new Vec<i32>());
  let firstTentative: usize = USIZE_MAX;
  while (eras.next < eras.size) {
    const era = pinned(uResourceBundleGetNextResource(eras));
    const x5: Bytes | null = era.key;
    let x6: Bytes | null;
    if (x5 !== null) {
      const value: usize | null = indexOfChar(x5, 0);
      const to = value !== null ? value : 0;
      let x7: Bytes;
      if (to <= x5.length) {
        const value2: Bytes = cut(x5, 0, to);
        x7 = value2;
      } else {
        x7 = NOTHING;
      }
      x6 = x7;
    } else {
      x6 = null;
    }
    const x7: [i32, boolean] = uresdataStrtol(x6 ?? NOTHING);
    if (!(x7[0] >= 0 && x7[0] <= 0x7fff && x7[1])) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const number = x7[0];
    const number2 = usizeOfInt(number);
    if (number2 >= starts.length) starts.resize(number2 + 1, NO_ERA);
    let x8: i32;
    if (number2 < starts.length) {
      const value = starts.room[number2];
      x8 = value;
    } else {
      x8 = 0;
    }
    if (x8 !== NO_ERA) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const x9: [i32, boolean] = readEra(era);
    const start = x9[0];
    const hasName = x9[1];
    if (number2 < starts.length) starts.room[number2] = start;
    if (!hasName) {
      firstTentative = Math.min(firstTentative, number2);
    } else if (number2 >= firstTentative) {
      throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    }
  }
  if (!includeTentativeEra) {
    starts.truncate(firstTentative);
    while ((starts.length > 0 && starts.room[starts.length - 1] === NO_ERA ? (() => starts.pop())() : null) !== null) {}
  }
  const x5 = pinned(calType.copy());
  const all: Lasting<i32[]> = starts.all();
  let count = 0;
  for (const item of all) {
    if (item !== NO_ERA) break;
    count++;
  }
  const eras2 = pinned(new Eras(x5.moved(), starts.moved(), count));
  let result: Bytes | null;
  try {
    const x6: Bytes = uResourceBundleGetDataStringByKey(calendar, BYTES_INHERITERAS);
    const to = Math.trunc(x6.length / 2);
    let x7: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x6.subarray(0, to2 * 2);
      x7 = units;
    } else {
      x7 = listed([]);
    }
    result = x7;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  const toName = (name: Bytes): Pinned<ArrayVecU831> => {
    const to = Math.trunc(name.length / 2);
    const new_ = pinned(new ArrayVecU831(new Uint8Array(31), 0));
    const all2 = new_.units;
    const all3: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (let i = 0; i < to; i++) {
      const u = load16(name, i * 2);
      const at = u >>> 5;
      const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
      if (item === 0) break;
      all3.push(item);
    }
    const all4 = all3;
    const all5: Lasting<u8[]> = all4.all();
    const count2 = Math.min(31, all5.length);
    for (let i = 0; i < count2; i++) {
      const unit = all5[i];
      all2[i] = unit;
      new_.length = (new_.length + 1) & 255;
    }
    return pinned(new_.copy());
  };
  return [eras2, result !== null ? toName(result) : null];
}

/** Returns the era of a date, or `None` if the date is before all eras. */
export function erasEraCode(eras: Pinned<Eras>, date: i32): usize | null {
  const hasBegun = (given: i32): boolean => given !== NO_ERA && given <= date;
  let x: Lasting<i32[]>;
  if (eras.minEra <= eras.starts.length) {
    const value: Lasting<i32[]> = subarray(eras.starts.room, eras.minEra, eras.starts.length);
    x = value;
  } else {
    x = [];
  }
  let starts: Lasting<i32[]> = x;
  let found: usize | null;
  if (eras.starts.length > 0 && eras.starts.room[eras.starts.length - 1] === EARLIEST) {
    let found2: usize | null = null;
    let count = 0;
    for (;;) {
      const left: Lasting<i32[]> = starts;
      if (!(left.length > 0)) break;
      starts = subarray(left, 1);
      if (hasBegun(left[0])) {
        found2 = count;
        break;
      }
      count++;
    }
    const result: usize | null = found2;
    found = result;
  } else {
    const all: Pinned<Vec<i32>> = pinned(new Vec<i32>());
    for (;;) {
      const left: Lasting<i32[]> = starts;
      if (!(left.length > 0)) break;
      starts = subarray(left, 1);
      all.push(left[0]);
    }
    const all2 = all;
    const all3: Lasting<i32[]> = all2.all();
    const count = all3.length;
    let found2: usize | null = null;
    for (let item = count - 1; item >= 0; item--) {
      if (hasBegun(all3[item])) {
        found2 = item;
        break;
      }
    }
    const result: usize | null = found2;
    found = result;
  }
  return found !== null ? eras.minEra + found : null;
}

/** Fails for an inherited code that falls into a gap of nearer codes. */
export function eraRulesGetStartYear(eraRules: EraRules, eraCode: i32): i32 {
  const eraCode2 = usizeOfInt(eraCode);
  const all: Lasting<Pinned<Eras>[]> = [eraRules.own];
  const all2: Lasting<Eras[]> = eraRules.inherited.all();
  let found: Pinned<Eras> | null = null;
  outer: {
    for (const item of all) {
      if (
        eraCode2 >= item.minEra ||
        eraCode2 < (eraRules.inherited.length > 0 ? eraRules.inherited.room[eraRules.inherited.length - 1] : eraRules.own).minEra
      ) {
        found = item;
        break outer;
      }
    }
    for (const item of all2) {
      if (
        eraCode2 >= item.minEra ||
        eraCode2 < (eraRules.inherited.length > 0 ? eraRules.inherited.room[eraRules.inherited.length - 1] : eraRules.own).minEra
      ) {
        found = item;
        break outer;
      }
    }
  }
  const result: Pinned<Eras> | null = found;
  const start: i32 | null = result !== null ? (eraCode2 < result.starts.length ? result.starts.room[eraCode2] : null) : null;
  if (start === null || (start !== null && start === NO_ERA)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  if (start !== null && start === EARLIEST) return -1;
  return start >> 16;
}

/** Returns the era of a Gregorian date. `month` is 1-based. */
export function eraRulesGetEraCode(eraRules: EraRules, year: i32, month: i32, day: i32): i32 {
  const date =
    year >= -0x8000 && year <= 0x7fff
      ? encodeDate(year, month, day)
      : !(year >= -0x8000 && year <= 0x7fff) && isNegativeI32(year)
        ? EARLIEST
        : 0x7fffffff;
  const all: Lasting<Pinned<Eras>[]> = [eraRules.own];
  const all2: Lasting<Eras[]> = eraRules.inherited.all();
  let found: usize | null = null;
  outer: {
    for (const item of all) {
      const x: usize | null = erasEraCode(item, date);
      if (x !== null) {
        found = x;
        break outer;
      }
    }
    for (const item of all2) {
      const x: usize | null = erasEraCode(item, date);
      if (x !== null) {
        found = x;
        break outer;
      }
    }
  }
  const result: usize | null = found;
  return (
    (result !== null
      ? result
      : (eraRules.inherited.length > 0 ? eraRules.inherited.room[eraRules.inherited.length - 1] : eraRules.own).minEra) | 0
  );
}

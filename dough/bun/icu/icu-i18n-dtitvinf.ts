// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { absDiff } from "../rust/integers.ts";
import { DIFFERENT_FIELD, MAX_POSITIVE_INT } from "./constants.ts";
import { OCCUPIED, STRING_NUMERIC_DIFFERENCE } from "./constants-2.ts";
import {
  URES_ALIAS,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { CalendarField } from "./records.ts";
import { DateIntervalInfo, DateIntervalSink } from "./records-2.ts";
import { IntervalField } from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { ResourceTable, ResourceValue } from "./records-8.ts";
import { SkeletonDifference, Slot } from "./records-9.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_7B_0_7D, BYTES_7B_1_7D, BYTES_CALENDAR, BYTES_FALLBACK, BYTES_INTERVALFORMATS } from "./literals.ts";
import { CALENDAR_FIELD_TABLE } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { CALENDAR_TYPE_FROM_PATH_PREFIX, CALENDAR_TYPE_FROM_PATH_SUFFIX } from "./tables-6.ts";
import { DateIntervalSinkAsResourceSink } from "./behind.ts";
import { copied58U32, filled58U32 } from "./members.ts";
import { bytesViewSliceClamped_U162, bytesViewSlice_U162RangeFromUsize } from "./icu-common-bytes.ts";
import { hashtableDefault_BytesViewU162s7, hashtableGetOrPut_BytesViewU162s7Fn } from "./icu-common-uhash.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { uResourceBundleGetStringByKeyWithFallback, uresGetAllItemsWithFallback, uresGetCalendarType } from "./icu-common-uresbund-4.ts";
import { newDataString, resGetDataString, resourceDataItemAt, resourceDataKeyAt, resourceDataSplitCount32 } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { optionSoftSome_VecU16AndBytesViewU162s7 } from "./icu-common-slice-ext.ts";

export function intervalFieldCalendarField(intervalField: IntervalField): CalendarField {
  "use inline";
  return CALENDAR_FIELD_TABLE[intervalField];
}

export function intervalFieldFromPatternLetter(key: Bytes): IntervalField | null {
  if (key.length === 1 && key[0] === ch("G")) return IntervalField.Era;
  if (key.length === 1 && key[0] === ch("y")) return IntervalField.Year;
  if (key.length === 1 && key[0] === ch("M")) return IntervalField.Month;
  if (key.length === 1 && key[0] === ch("d")) return IntervalField.Date;
  if ((key.length === 1 && key[0] === ch("a")) || (key.length === 1 && key[0] === ch("B"))) return IntervalField.AmPm;
  if ((key.length === 1 && key[0] === ch("h")) || (key.length === 1 && key[0] === ch("H"))) return IntervalField.Hour;
  if (key.length === 1 && key[0] === ch("m")) return IntervalField.Minute;
  return null;
}

export function fieldWidthsOf(skeleton: Lasting<u16[]>): Lasting<u32[]> {
  const widths: Lasting<u32[]> = filled58U32(0);
  for (const unit of skeleton) {
    const at = wrappingSub(unit, 65);
    if (at < 58) widths[at] = (widths[at] + 1) >>> 0;
  }
  return copied58U32(widths);
}

export function dateIntervalInfoForLocale(locale: LocidStorage): DateIntervalInfo {
  let result: Pinned<Buf>;
  try {
    result = pinned(uresGetCalendarType(localeGetName(locale)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = pinned(Buf.ofText("gregorian"));
  }
  let calendarType: Pinned<Buf> = result;
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  const calendars = pinned(uResourceBundleGetByKeyWithFallback(bundle, BYTES_CALENDAR));
  const calendar = pinned(uResourceBundleGetByKeyWithFallback(calendars, calendarType.bytes()));
  const formats = pinned(uResourceBundleGetByKeyWithFallback(calendar, BYTES_INTERVALFORMATS));
  const fallbackPattern: Bytes = uResourceBundleGetStringByKeyWithFallback(formats, BYTES_FALLBACK);
  const to = Math.trunc(fallbackPattern.length / 2);
  let x: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = fallbackPattern.subarray(0, to2 * 2);
    x = units;
  } else {
    x = listed([]);
  }
  const x3: Bytes = x;
  const to2 = Math.trunc(x3.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to2);
  for (let i = 0; i < to2; i++) {
    all.push(load16(x3, i * 2));
  }
  const indexOf2 = (argument: Bytes): usize | null => {
    const all2: Bytes = kept(argument);
    const lent2: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, all.length]);
    const from = lent2.value[0];
    const end = lent2.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      let x4: Lasting<u16[]>;
      if (item <= all.length) {
        const value: Lasting<u16[]> = subarray(all.room, item, all.length);
        x4 = value;
      } else {
        x4 = [];
      }
      const x42: Lasting<u16[]> = x4;
      const all3: Lasting<u16[]> = [all2[0], all2[1], all2[2]];
      if (x42.length >= 3 && isSameList<u16>(subarray(x42, 0, 3), all3, (x, y) => x === y)) {
        found = item;
        break;
      }
    }
    const result2: usize | null = found;
    return result2;
  };
  const earlier: usize | null = indexOf2(BYTES_7B_0_7D);
  const later: usize | null = indexOf2(BYTES_7B_1_7D);
  if (!(earlier !== null && later !== null)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const sink = pinned(dateIntervalSinkDefault());
  const loaded = pinned(new Vec<Pinned<Buf>>());
  for (;;) {
    let count = 0;
    for (const item of calendarType.bytes()) {
      if (item === 0) break;
      count++;
    }
    let x4: Bytes;
    if (count <= calendarType.length) {
      const value: Bytes = cut(calendarType.room, 0, count);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    const x42: Bytes = x4;
    uresGetAllItemsWithFallback(calendars, x42, new DateIntervalSinkAsResourceSink(sink));
    loaded.push(calendarType);
    const old = sink.nextCalendarType;
    sink.nextCalendarType = null as Bytes | null;
    if (old === null) break;
    const all2: Lasting<Pinned<Buf>[]> = loaded.all();
    if (
      all2.some(x5 => {
        const to3 = Math.trunc(old.length / 2);
        return to3 === x5.length && allFrom(0, to3, i => load16(old, i * 2) === x5.room[i]);
      })
    ) {
      throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    }
    calendarType = pinned(new Buf());
    const to3 = Math.trunc(old.length / 2);
    if (
      !allFrom(0, to3, i => {
        const c = load16(old, i * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (calendarType.length + to3 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    calendarType.reserve(to3);
    for (let i = 0; i < to3; i++) {
      calendarType.push(load16(old, i * 2) & 255);
    }
  }
  return new DateIntervalInfo(all, earlier > later, sink.patterns);
}

/** Returns the closest skeleton of the data. In `skeleton`, z, k and K count as v, H and h; a and b are ignored. */
export function dateIntervalInfoBestSkeleton(
  dateIntervalInfo: DateIntervalInfo,
  skeleton: Lasting<u16[]>,
): [Lasting<u16[]>, SkeletonDifference] | null {
  const input: Lasting<u32[]> = fieldWidthsOf(skeleton);
  const all: Lasting<[u8, u8][]> = [
    [ch("z"), ch("v")],
    [ch("k"), ch("H")],
    [ch("K"), ch("h")],
  ];
  for (const item of all) {
    const letter = item[0];
    const replacement = item[1];
    const at = (replacement - ch("A")) & 255;
    let x: u32;
    if (at < 58) {
      const value = input[at];
      x = value;
    } else {
      x = 0;
    }
    const at6 = (letter - ch("A")) & 255;
    let x2: u32;
    if (at6 < 58) {
      const value = input[at6];
      x2 = value;
    } else {
      x2 = 0;
    }
    const width = (x + x2) >>> 0;
    const at7 = (replacement - ch("A")) & 255;
    if (at7 < 58) input[at7] = width;
  }
  const all2 = "zkKab";
  for (let i = 0; i < 5; i++) {
    const letter = all2.charCodeAt(i);
    const at = (letter - ch("A")) & 255;
    if (at < 58) input[at] = 0;
  }
  let best: [Lasting<u16[]>, SkeletonDifference] | null = null as [Lasting<u16[]>, SkeletonDifference] | null;
  let bestDistance: u32 = MAX_POSITIVE_INT as u32;
  const all3: Lasting<Slot[]> = dateIntervalInfo.patterns.slots.slots.all();
  for (const item of all3) {
    if (!(item.code >= OCCUPIED)) continue;
    const at = item.entry;
    const item2: [Pinned<Vec<u16>>, Lasting<Bytes[]>] | null = optionSoftSome_VecU16AndBytesViewU162s7(
      at < dateIntervalInfo.patterns.entries.length ? dateIntervalInfo.patterns.entries.room[at] : null,
    );
    if (item2 === null) continue;
    const key = item2[0];
    const value: Lasting<Bytes[]> = item2[1];
    const candidate: Lasting<u16[]> = key.all();
    let distance: u32 = 0 as u32;
    let difference: SkeletonDifference = SkeletonDifference.Width as SkeletonDifference;
    const all4: Lasting<u32[]> = fieldWidthsOf(candidate);
    for (let i = 0; i < 58; i++) {
      const letter = ch("A") + i;
      const inputWidth = input[i];
      const width = all4[i];
      if (inputWidth === width) continue;
      const x2 = distance;
      let x: u32;
      if (inputWidth === 0 || width === 0) {
        difference = SkeletonDifference.Fields as SkeletonDifference;
        x = DIFFERENT_FIELD;
      } else if (letter === ch("M") && inputWidth <= 2 !== width <= 2) {
        x = STRING_NUMERIC_DIFFERENCE;
      } else {
        x = absDiff(inputWidth, width);
      }
      distance = (x2 + x) >>> 0;
    }
    if (distance === 0) return [candidate, SkeletonDifference.None];
    if (distance < bestDistance) {
      best = [candidate, difference];
      bestDistance = distance;
    }
  }
  return best;
}

export function dateIntervalSinkDefault(): DateIntervalSink {
  "use inline";
  return new DateIntervalSink(hashtableDefault_BytesViewU162s7(), new Vec<u16>(), null);
}

export function dateIntervalSinkPut(dateIntervalSink: Pinned<DateIntervalSink>, value: ResourceValue): void {
  const formats: ResourceValue | null = resourceTableGet(resourceValueGetTable(value), BYTES_INTERVALFORMATS);
  if (formats === null) return;
  let result: Bytes | ThrownUErrorCode;
  try {
    let x2: Bytes | null | undefined;
    if (formats.res >>> 28 === URES_ALIAS) {
      const x3: [Bytes, usize] | null = resourceDataSplitCount32(formats.entry.data, formats.res, 2);
      let x4: Bytes | null;
      if (x3 !== null) {
        const all = x3[0];
        const length = all.length;
        const count = Math.trunc(length / 2);
        x4 = newDataString(all.subarray(0, count * 2), x3[1]);
      } else {
        x4 = null;
      }
      x2 = x4;
    } else {
      x2 = undefined;
    }
    const x3: Bytes | null = x2 !== undefined ? x2 : null;
    let x4: Bytes | null;
    if (x3 !== null) {
      const to = Math.trunc(x3.length / 2);
      let x5: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x3.subarray(0, to2 * 2);
        x5 = units;
      } else {
        x5 = listed([]);
      }
      x4 = x5;
    } else {
      x4 = null;
    }
    if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    result = x4;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const path: Bytes = result as Bytes;
    dateIntervalSink.nextCalendarType = calendarTypeFromPath(path);
  } else {
    let result2: Pinned<ResourceTable> | ThrownUErrorCode;
    try {
      result2 = resourceValueGetTable(formats);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (!(result2 instanceof ThrownUErrorCode)) {
      const skeletons = result2 as Pinned<ResourceTable>;
      const origin = skeletons.origin;
      const keys = skeletons.keys;
      const items = skeletons.items;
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
        let result3: Pinned<ResourceTable> | ThrownUErrorCode;
        try {
          result3 = resourceValueGetTable(value2);
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        if (!(result3 instanceof ThrownUErrorCode)) {
          const table = result3 as Pinned<ResourceTable>;
          dateIntervalSinkPutSkeleton(dateIntervalSink, x, table);
        }
      }
    }
  }
}

/** Stores the patterns that are missing. A table without patterns leaves no entry. */
export function dateIntervalSinkPutSkeleton(
  dateIntervalSink: Pinned<DateIntervalSink>,
  skeleton: Bytes,
  table: Pinned<ResourceTable>,
): void {
  const found: Lasting<Bytes[]> = [listed([]), listed([]), listed([]), listed([]), listed([]), listed([]), listed([])];
  let hasPatterns: boolean = false as boolean;
  const origin = table.origin;
  const keys = table.keys;
  const items = table.items;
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
    const x2: IntervalField | null = intervalFieldFromPatternLetter(x);
    let result: Bytes | ThrownUErrorCode;
    try {
      const x2: Bytes | null = resGetDataString(value.entry.data, value.res);
      if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to2 = Math.trunc(x2.length / 2);
      let x3: Bytes;
      if (to2 > 0) {
        const to3 = to2 - 1;
        const units: Bytes = x2.subarray(0, to3 * 2);
        x3 = units;
      } else {
        x3 = listed([]);
      }
      result = x3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (x2 !== null && !(result instanceof ThrownUErrorCode)) {
      const pattern: Bytes = result as Bytes;
      hasPatterns = true as boolean;
      let x3: Bytes;
      if (x2 < 7) {
        const value3: Bytes = found[x2];
        x3 = value3;
      } else {
        x3 = listed([]);
      }
      if (Math.trunc(x3.length / 2) === 0) {
        if (x2 < 7) found[x2] = pattern;
      }
    }
  }
  if (!hasPatterns) return;
  dateIntervalSink.skeleton.length = 0;
  for (const item of skeleton) {
    dateIntervalSink.skeleton.push(item);
  }
  const patterns: Lasting<Bytes[]> = hashtableGetOrPut_BytesViewU162s7Fn(
    dateIntervalSink.patterns,
    dateIntervalSink.skeleton.all(),
    (): Lasting<Bytes[]> => [listed([]), listed([]), listed([]), listed([]), listed([]), listed([]), listed([])],
  );
  for (let i = 0; i < 7; i++) {
    const pattern: Bytes = found[i];
    const rows: Bytes = patterns[i];
    if (Math.trunc(rows.length / 2) === 0) patterns[i] = pattern;
  }
}

/** Returns "chinese" for "/LOCALE/calendar/chinese/intervalFormats". */
export function calendarTypeFromPath(path: Bytes): Bytes {
  const end = Math.max(Math.trunc(path.length / 2) - CALENDAR_TYPE_FROM_PATH_SUFFIX.length, 0);
  const self: Bytes = bytesViewSliceClamped_U162(path, [0, CALENDAR_TYPE_FROM_PATH_PREFIX.length]);
  const to = Math.trunc(self.length / 2);
  let holds: boolean =
    to === CALENDAR_TYPE_FROM_PATH_PREFIX.length && allFrom(0, to, i => load16(self, i * 2) === CALENDAR_TYPE_FROM_PATH_PREFIX[i]);
  if (holds) {
    const self2: Bytes = bytesViewSlice_U162RangeFromUsize(path, [end, end]);
    const to2 = Math.trunc(self2.length / 2);
    holds =
      to2 === CALENDAR_TYPE_FROM_PATH_SUFFIX.length && allFrom(0, to2, i => load16(self2, i * 2) === CALENDAR_TYPE_FROM_PATH_SUFFIX[i]);
  }
  if (holds) return bytesViewSliceClamped_U162(path, [CALENDAR_TYPE_FROM_PATH_PREFIX.length, end]);
  throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
}

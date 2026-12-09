// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, pinned, roomy } from "../rust/vec.ts";
import { log32 } from "../rust/integers.ts";
import { BOTH, DTPTNGEN_DOT, DTPTNGEN_QUOTE, FRACTIONAL_SECOND, MAX_FRACTIONS } from "./constants.ts";
import {
  URES_ARRAY,
  URES_ARRAY16,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  USUAL_GROWTH,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INTERNAL_PROGRAM_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { DtptngenEntry, DtptngenField, DtptngenFields, FieldType } from "./records-3.ts";
import { HourFormat, HourFormats } from "./records-4.ts";
import { Request, ResourceTable, ResourceValue } from "./records-8.ts";
import { Tokens } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_ALLOWED } from "./literals.ts";
import { BYTES_PREFERRED, BYTES_SUPPLEMENTALDATA, BYTES_TIMEDATA } from "./literals-2.ts";
import { DEFAULT_APPEND_ITEM_FORMAT, HOUR_FORMAT_H } from "./tables-10.ts";
import { FnAsResourceSink } from "./behind.ts";
import { tryConcat_U16 } from "./model-bun-icu-common.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetArray, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import {
  dtptngenFieldsFieldDisplayName,
  dtptngenJoin,
  fieldTypeOf,
  patternMapBestMatch,
  patternMapFirstLike,
  tokensNext,
} from "./icu-i18n-dtptngen.ts";

export function dtptngenFieldsAdjustFieldTypes_False(
  dtptngenFields: Pinned<DtptngenFields>,
  pattern: Lasting<u16[]>,
  request: Pinned<Request>,
  matched: Pinned<DtptngenEntry>,
): Vec<u16> {
  let count = 0;
  for (const item of pattern) {
    if (item !== DTPTNGEN_DOT) break;
    count++;
  }
  const adjusted = pinned(roomy<u16>(pattern.length + USUAL_GROWTH));
  let kept2: usize = 0 as usize;
  let end: usize = 0 as usize;
  let fractionCount: usize = 0 as usize;
  let iterator: Pinned<Tokens> = pinned(new Tokens(pattern));
  for (;;) {
    const next: [u16, Lasting<u16[]>] | null = tokensNext(iterator);
    if (next === null) break;
    const first = next[0];
    const token: Lasting<u16[]> = next[1];
    const start = end;
    end += token.length;
    const appendKept = (): void => {
      const old = kept2;
      kept2 = end;
      let x: Lasting<u16[]>;
      if (old <= start && start <= pattern.length) {
        const value: Lasting<u16[]> = subarray(pattern, old, start);
        x = value;
      } else {
        x = [];
      }
      const x2: Lasting<u16[]> = x;
      adjusted.add(x2);
    };
    const x: FieldType | null = fieldTypeOf(first, token.length);
    if (x !== null && token.length > count) {
      const at = x.field;
      let x2: i16;
      if (at < 16) {
        const value = request.skeleton.kinds[at];
        x2 = value;
      } else {
        x2 = 0;
      }
      if (x2 !== 0) {
        const field = first & 255;
        const field2 = token.length;
        const x3: [u8, usize] = dtptngenFieldsAdjustField(dtptngenFields, x, [field, field2], request, matched);
        const letter = x3[0];
        const length = x3[1];
        if (!(letter === field && length === field2)) {
          appendKept();
          for (let i = 0; i < length; i++) {
            adjusted.push(letter);
          }
        }
      }
    }
  }
  let x: Lasting<u16[]>;
  if (kept2 <= end && end <= pattern.length) {
    const value: Lasting<u16[]> = subarray(pattern, kept2, end);
    x = value;
  } else {
    x = [];
  }
  const x2: Lasting<u16[]> = x;
  adjusted.add(x2);
  return adjusted.moved();
}

export function dtptngenFieldsAdjustFieldTypes_True(
  dtptngenFields: Pinned<DtptngenFields>,
  pattern: Lasting<u16[]>,
  request: Pinned<Request>,
  matched: Pinned<DtptngenEntry>,
): Vec<u16> {
  let count = 0;
  for (const item of pattern) {
    if (item !== DTPTNGEN_DOT) break;
    count++;
  }
  const adjusted = pinned(roomy<u16>(pattern.length + USUAL_GROWTH));
  let kept2: usize = 0 as usize;
  let end: usize = 0 as usize;
  let fractionCount: usize = 0 as usize;
  let iterator: Pinned<Tokens> = pinned(new Tokens(pattern));
  for (;;) {
    const next: [u16, Lasting<u16[]>] | null = tokensNext(iterator);
    if (next === null) break;
    const first = next[0];
    const token: Lasting<u16[]> = next[1];
    const start = end;
    end += token.length;
    const appendKept = (): void => {
      const old = kept2;
      kept2 = end;
      let x: Lasting<u16[]>;
      if (old <= start && start <= pattern.length) {
        const value: Lasting<u16[]> = subarray(pattern, old, start);
        x = value;
      } else {
        x = [];
      }
      const x2: Lasting<u16[]> = x;
      adjusted.add(x2);
    };
    const x: FieldType | null = fieldTypeOf(first, token.length);
    if (x !== null && token.length > count && x.field === DtptngenField.Second) {
      fractionCount++;
      if (fractionCount > MAX_FRACTIONS) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      appendKept();
      let x2: i16;
      if (14 < 16) {
        const value = request.skeleton.lengths[14];
        x2 = value;
      } else {
        x2 = 0;
      }
      const fraction = Math.max(x2, 0);
      adjusted.add(token);
      adjusted.add(dtptngenFields.decimal.all());
      for (let i = 0; i < fraction; i++) {
        adjusted.push(83);
      }
    } else if (x !== null && token.length > count) {
      const at = x.field;
      let x2: i16;
      if (at < 16) {
        const value = request.skeleton.kinds[at];
        x2 = value;
      } else {
        x2 = 0;
      }
      if (x2 !== 0) {
        const field = first & 255;
        const field2 = token.length;
        const x3: [u8, usize] = dtptngenFieldsAdjustField(dtptngenFields, x, [field, field2], request, matched);
        const letter = x3[0];
        const length = x3[1];
        if (!(letter === field && length === field2)) {
          appendKept();
          for (let i = 0; i < length; i++) {
            adjusted.push(letter);
          }
        }
      }
    }
  }
  let x: Lasting<u16[]>;
  if (kept2 <= end && end <= pattern.length) {
    const value: Lasting<u16[]> = subarray(pattern, kept2, end);
    x = value;
  } else {
    x = [];
  }
  const x2: Lasting<u16[]> = x;
  adjusted.add(x2);
  return adjusted.moved();
}

/** Returns the letter and the length for a field of both the pattern and the request. */
export function dtptngenFieldsAdjustField(
  dtptngenFields: Pinned<DtptngenFields>,
  found: FieldType,
  given: [u8, usize],
  request: Pinned<Request>,
  matched: Pinned<DtptngenEntry>,
): [u8, usize] {
  "use inline";
  const foundLetter = given[0];
  const foundLength = given[1];
  const field = found.field;
  let x: u8;
  if (field < 16) {
    const value = request.skeleton.letters[field];
    x = value;
  } else {
    x = 0;
  }
  let x2: i16;
  if (field < 16) {
    const value = request.skeleton.lengths[field];
    x2 = value;
  } else {
    x2 = 0;
  }
  let requestedLength: i16 = x2;
  if (x === ch("E")) requestedLength = Math.max(requestedLength, 3);
  const x3 = found.field;
  const isTime = x3 === DtptngenField.Hour || x3 === DtptngenField.Minute || x3 === DtptngenField.Second;
  let holds: boolean = isTime && (request.options & (1 << field)) === 0;
  if (!holds) {
    let holds2: boolean = matched.skeletonWasSpecified && !(x === 99 || x === 101);
    if (holds2) {
      let x4: i16;
      if (field < 16) {
        const value = matched.skeleton.lengths[field];
        x4 = value;
      } else {
        x4 = 0;
      }
      let holds3: boolean = x4 === requestedLength;
      if (!holds3) {
        const x6 = found.kind > 0;
        let x5: i16;
        if (field < 16) {
          const value = matched.skeleton.kinds[field];
          x5 = value;
        } else {
          x5 = 0;
        }
        holds3 = x6 !== x5 > 0;
      }
      holds2 = holds3;
    }
    holds = holds2;
  }
  const keepsLength = holds;
  const length = keepsLength ? foundLength : Math.max(requestedLength, 0);
  const preferred = dtptngenFields.hourFormats.preferred;
  const x4 = found.field as DtptngenField;
  let letter: u8;
  matched2: {
    switch (x4) {
      case DtptngenField.Hour: {
        if (
          request.usesCapJ ||
          ((x === 104 || x === 75) && (preferred === 104 || preferred === 75)) ||
          ((x === 72 || x === 107) && (preferred === 72 || preferred === 107))
        ) {
          letter = preferred;
          break matched2;
        }
        letter = foundLetter;
        break matched2;
      }
      case DtptngenField.Weekday: {
        if (foundLetter === ch("E") && length < 3) {
          letter = ch("e");
          break matched2;
        }
        letter = foundLetter;
        break matched2;
      }
      case DtptngenField.Month: {
        letter = foundLetter;
        break matched2;
      }
      case DtptngenField.Year: {
        if (x !== ch("Y")) {
          letter = foundLetter;
          break matched2;
        }
        break;
      }
    }
    letter = x;
  }
  return [letter, length];
}

/** Returns the best pattern, with the best pattern for its missing fields appended. */
export function dtptngenFieldsGetBestAppending(dtptngenFields: Pinned<DtptngenFields>, request: Pinned<Request>, wanted: u16): Vec<u16> {
  const best: Pinned<DtptngenEntry> | null = patternMapBestMatch(dtptngenFields.patterns, request.skeleton, wanted);
  if (best === null) return new Vec<u16>();
  const entry = patternMapFirstLike(dtptngenFields.patterns, best);
  const missing = wanted & (~best.skeleton.fields & 0xffff);
  let missing2: u16 = missing as u16;
  let result: Pinned<Vec<u16>> = pinned(dtptngenFieldsAdjustFieldTypes_False(dtptngenFields, entry.pattern.all(), request, entry));
  if ((missing2 & BOTH) === FRACTIONAL_SECOND && (wanted & BOTH) === BOTH) {
    result = pinned(dtptngenFieldsAdjustFieldTypes_True(dtptngenFields, result.all(), request, entry));
    missing2 &= ~FRACTIONAL_SECOND & 0xffff;
  }
  if (missing2 === 0) return result.moved();
  const best2: Pinned<DtptngenEntry> | null = patternMapBestMatch(dtptngenFields.patterns, request.skeleton, missing2);
  if (best2 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  const entry2 = patternMapFirstLike(dtptngenFields.patterns, best2);
  const topField = log32(best2.skeleton.fields | 1);
  let format: Lasting<u16[]>;
  done: {
    if (topField < 16) {
      const format2 = dtptngenFields.appendItemFormats[topField];
      if (format2.length !== 0) {
        format = format2.all();
        break done;
      }
    }
    format = DEFAULT_APPEND_ITEM_FORMAT;
  }
  const item = pinned(dtptngenFieldsAdjustFieldTypes_False(dtptngenFields, entry2.pattern.all(), request, entry2));
  const x: Lasting<u16[]> | null = dtptngenFieldsFieldDisplayName(dtptngenFields, topField, 0);
  const name: Lasting<u16[]> = x !== null ? x : [];
  const name2 = pinned(tryConcat_U16([[DTPTNGEN_QUOTE], name, [DTPTNGEN_QUOTE]]));
  return dtptngenJoin(format, [result.all(), item.all(), name2.all()]);
}

export function fieldOfAppendItem(key: Bytes): DtptngenField | null {
  let x: DtptngenField;
  if (isText(key, "Era")) {
    x = DtptngenField.Era;
  } else if (isText(key, "Year")) {
    x = DtptngenField.Year;
  } else if (isText(key, "Quarter")) {
    x = DtptngenField.Quarter;
  } else if (isText(key, "Month")) {
    x = DtptngenField.Month;
  } else if (isText(key, "Week")) {
    x = DtptngenField.WeekOfYear;
  } else if (key.length === 1 && key[0] === ch("*")) {
    x = DtptngenField.WeekOfMonth;
  } else if (isText(key, "Day-Of-Week")) {
    x = DtptngenField.Weekday;
  } else if (isText(key, "Day")) {
    x = DtptngenField.Day;
  } else if (isText(key, "Hour")) {
    x = DtptngenField.Hour;
  } else if (isText(key, "Minute")) {
    x = DtptngenField.Minute;
  } else if (isText(key, "Second")) {
    x = DtptngenField.Second;
  } else if (isText(key, "Timezone")) {
    x = DtptngenField.Zone;
  } else {
    return null;
  }
  return x;
}

/** Returns the field for a key of `fields`, without its width. */
export function fieldOfDisplayName(key: Bytes): DtptngenField | null {
  let x: DtptngenField;
  if (isText(key, "era")) {
    x = DtptngenField.Era;
  } else if (isText(key, "year")) {
    x = DtptngenField.Year;
  } else if (isText(key, "quarter")) {
    x = DtptngenField.Quarter;
  } else if (isText(key, "month")) {
    x = DtptngenField.Month;
  } else if (isText(key, "week")) {
    x = DtptngenField.WeekOfYear;
  } else if (isText(key, "weekOfMonth")) {
    x = DtptngenField.WeekOfMonth;
  } else if (isText(key, "weekday")) {
    x = DtptngenField.Weekday;
  } else if (isText(key, "dayOfYear")) {
    x = DtptngenField.DayOfYear;
  } else if (isText(key, "weekdayOfMonth")) {
    x = DtptngenField.DayOfWeekInMonth;
  } else if (isText(key, "day")) {
    x = DtptngenField.Day;
  } else if (isText(key, "dayperiod")) {
    x = DtptngenField.DayPeriod;
  } else if (isText(key, "hour")) {
    x = DtptngenField.Hour;
  } else if (isText(key, "minute")) {
    x = DtptngenField.Minute;
  } else if (isText(key, "second")) {
    x = DtptngenField.Second;
  } else if (key.length === 1 && key[0] === ch("*")) {
    x = DtptngenField.FractionalSecond;
  } else if (isText(key, "zone")) {
    x = DtptngenField.Zone;
  } else {
    return null;
  }
  return x;
}

/** Fails if `value` is not a string, even if `target` is not empty. */
export function setIfEmpty(target: Pinned<Vec<u16>>, value: ResourceValue): void {
  if (target.length === 0) {
    const x: Bytes | null = resGetDataString(value.entry.data, value.res);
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
    target.become(all);
  } else {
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
    if (x !== URES_STRING) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  }
}

export function hourFormatParse(text: Bytes): HourFormat | null {
  const to = Math.trunc(text.length / 2);
  const all: Pinned<Vec<u16>> = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(text, i * 2));
  }
  let left: Lasting<u16[]> = all.all();
  let hour: u8;
  let dayPeriod: u8;
  let found: u8 | null = null;
  for (;;) {
    const left2: Lasting<u16[]> = left;
    if (!(left2.length > 0)) break;
    left = subarray(left2, 1);
    const item = left2[0];
    found = item <= 255 ? item : 0;
    break;
  }
  const result: u8 | null = found;
  let found2: u8 | null = null;
  for (;;) {
    const left2: Lasting<u16[]> = left;
    if (!(left2.length > 0)) break;
    left = subarray(left2, 1);
    const item = left2[0];
    found2 = item <= 255 ? item : 0;
    break;
  }
  const result2: u8 | null = found2;
  let found3: u8 | null = null;
  for (;;) {
    const left2: Lasting<u16[]> = left;
    if (!(left2.length > 0)) break;
    left = subarray(left2, 1);
    const item = left2[0];
    found3 = item <= 255 ? item : 0;
    break;
  }
  const result3: u8 | null = found3;
  if (result !== null && (result === ch("h") || result === ch("H") || result === ch("K") || result === ch("k")) && result2 === null) {
    hour = result;
    dayPeriod = ch("a");
  } else if (
    result !== null &&
    (result === ch("h") || result === ch("H") || result === ch("K")) &&
    result2 !== null &&
    (result2 === ch("b") || result2 === ch("B")) &&
    result3 === null
  ) {
    hour = result;
    dayPeriod = result2;
  } else {
    return null;
  }
  return new HourFormat(hour, dayPeriod);
}

/** Returns the tables from the child bundle up. The keys are regions, or languages with regions. */
export function loadTimeData(): Vec<Pinned<ResourceTable>> {
  const tables = pinned(new Vec<Pinned<ResourceTable>>());
  const x = entryOpenDirect(null, BYTES_SUPPLEMENTALDATA);
  const bundle = pinned(uResourceBundleRoot(x, x));
  uresGetAllItemsWithFallback(
    bundle,
    BYTES_TIMEDATA,
    new FnAsResourceSink((table: ResourceValue): void => {
      tables.push(resourceValueGetTable(table));
    }),
  );
  return tables.moved();
}

export function hourFormatsFromTable(value: ResourceValue): HourFormats {
  const table = resourceValueGetTable(value);
  let allowed: HourFormat | null | undefined = undefined as HourFormat | null | undefined;
  const value2: ResourceValue | null = resourceTableGet(table, BYTES_ALLOWED);
  if (value2 !== null) {
    let result: Bytes | ThrownUErrorCode;
    try {
      const x: Bytes | null = resGetDataString(value2.entry.data, value2.res);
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
      result = x2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownUErrorCode)) {
      const format: Bytes = result as Bytes;
      allowed = hourFormatParse(format);
    } else {
      const self = resourceValueGetArray(value2);
      const origin = self.origin;
      const items = self.items;
      const length = items.second;
      for (let i = 0; i < length; i++) {
        const format = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
        const x: Bytes | null = resGetDataString(format.entry.data, format.res);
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
        if (allowed === undefined) allowed = hourFormatParse(x2);
      }
    }
  }
  const format: ResourceValue | null = resourceTableGet(table, BYTES_PREFERRED);
  let preferred: HourFormat | null;
  if (format !== null) {
    const x: Bytes | null = resGetDataString(format.entry.data, format.res);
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
    preferred = hourFormatParse(x2);
  } else {
    preferred = null;
  }
  const x: HourFormat | null | undefined = allowed;
  const allowed2: HourFormat | null = x !== undefined ? x : (preferred ?? HOUR_FORMAT_H);
  const x2: HourFormat | null = preferred ?? allowed2;
  const preferred2: HourFormat | null = x2 !== null && x2.dayPeriod === ch("a") ? x2 : null;
  return new HourFormats((preferred2 ?? HOUR_FORMAT_H).hour, allowed2);
}

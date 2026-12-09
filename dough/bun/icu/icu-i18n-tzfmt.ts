// Made by tools/from-rust/bun.sh.
import { bitOf, load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { lastPositionFrom } from "../rust/lists.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, encodeUtf16, listed } from "../rust/buf.ts";
import { Vec, filled, isSameList, pinned, roomy, vecOf } from "../rust/vec.ts";
import { H, HOUR, M, MAX_OFFSET } from "./constants.ts";
import { MINUTE, TZFMT_QUOTE, TZFMT_S, TZFMT_SECOND, TZFMT_SEMICOLON } from "./constants-2.ts";
import { USUAL_ITEM_COUNT, U_ILLEGAL_ARGUMENT_ERROR, U_INTERNAL_PROGRAM_ERROR, U_MILLIS_PER_SECOND } from "./constants-3.ts";
import { CodePoints } from "./records-2.ts";
import { MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcTimeZoneNamesUErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode, MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode } from "./records-6.ts";
import { OffsetPatterns } from "./records-7.ts";
import { ReprKind } from "./records-8.ts";
import type { Repr } from "./records-8.ts";
import { TimeZoneFormat, TimeZoneNames, TimeZoneRule, TzfmtPatternItemKind } from "./records-10.ts";
import type { TimeZone, TzfmtPatternItem } from "./records-10.ts";
import { ThrownUErrorCode, ZoneStyle } from "./records-11.ts";
import { BYTES_0, BYTES_GMTFORMAT, BYTES_HOURFORMAT } from "./literals.ts";
import { CREATE_INSTANCE_TABLE } from "./tables.ts";
import { FIND_FIELDS_TABLE, NEW_TABLE } from "./tables-2.ts";
import { DEFAULT_GMT_DIGITS, DEFAULT_HOUR_FORMAT } from "./tables-5.ts";
import { ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES } from "./tables-6.ts";
import { copied10U32, filled10U32 } from "./members.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { tryConcat_U16 } from "./model-bun-icu-common.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { numberingSystemCreateInstanceForLocale } from "./icu-i18n-numsys.ts";
import { smallUStringSetToUnits_CopiedIterU16 } from "./icu-common-unistr.ts";
import { newTimeZoneNames } from "./icu-i18n-tznames.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { timeZoneGetOffset } from "./icu-i18n-timezone.ts";
import {
  timeZoneFormatFormatGeneric,
  timeZoneFormatFormatGenericLocation,
  timeZoneFormatFormatOffsetLocalizedGmt,
  timeZoneFormatFormatSpecific,
} from "./icu-i18n-tzfmt-2.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Returns hours, minutes and seconds, or `None` for 24 hours or more. */
export function offsetFields(offset: i32): [u32, u32, u32] | null {
  "use inline";
  const seconds = 0 + Math.trunc(Math.abs(offset) / U_MILLIS_PER_SECOND);
  return Math.abs(offset) < MAX_OFFSET ? [0 + Math.trunc(seconds / 3600), (0 + Math.trunc(seconds / 60)) % 60, seconds % 60] : null;
}

export function parseOffsetPattern(pattern: Lasting<u16[]>, required: u8): Pinned<Vec<TzfmtPatternItem>> | null {
  const items = pinned(roomy<TzfmtPatternItem>(USUAL_ITEM_COUNT));
  let inQuote: boolean = false as boolean;
  let fields: u8 = 0 as u8;
  while (pattern.length > 0) {
    const first = pattern[0];
    const isSyntax2 = (unit: u16): boolean => unit === TZFMT_QUOTE || (!inQuote && (unit === H || unit === M || unit === TZFMT_S));
    let run: Lasting<u16[]>;
    let rest: Lasting<u16[]>;
    if (isSyntax2(first)) {
      let count = 0;
      for (const item of pattern) {
        if (item !== first) break;
        count++;
      }
      const pair: [Lasting<u16[]>, Lasting<u16[]>] =
        count <= pattern.length ? [subarray(pattern, 0, count), subarray(pattern, count)] : [[], []];
      run = pair[0];
      rest = pair[1];
    } else {
      let count = 0;
      for (const item of pattern) {
        if (isSyntax2(item)) break;
        count++;
      }
      const pair: [Lasting<u16[]>, Lasting<u16[]>] =
        count <= pattern.length ? [subarray(pattern, 0, count), subarray(pattern, count)] : [[], []];
      run = pair[0];
      rest = pair[1];
    }
    pattern = rest;
    let item: TzfmtPatternItem;
    let field: u8;
    if (((run.length === 1 && run[0] === H) || (run.length === 2 && run[0] === H && run[1] === H)) && !inQuote) {
      item = { kind: TzfmtPatternItemKind.Hour };
      field = HOUR;
    } else if (run.length === 2 && run[0] === M && run[1] === M && !inQuote) {
      item = { kind: TzfmtPatternItemKind.Minute };
      field = MINUTE;
    } else if (run.length === 2 && run[0] === TZFMT_S && run[1] === TZFMT_S && !inQuote) {
      item = { kind: TzfmtPatternItemKind.Second };
      field = TZFMT_SECOND;
    } else {
      if (run.length >= 1 && (run[0] === H || run[0] === M || run[0] === TZFMT_S) && !inQuote)
        throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      if (run.length === 1 && run[0] === TZFMT_QUOTE) {
        inQuote = !inQuote;
        continue;
      }
      const text: Repr = { kind: ReprKind.Inline, length: 0, units: filled<u16>(7, 0) } as Repr;
      const isQuotes = first === TZFMT_QUOTE;
      let text2: Repr = text as Repr;
      const to = run.length >> bitOf(isQuotes);
      let x: Lasting<u16[]>;
      if (to <= run.length) {
        const value: Lasting<u16[]> = subarray(run, 0, to);
        x = value;
      } else {
        x = [];
      }
      const lent = new Ref<Repr>(text2);
      try {
        smallUStringSetToUnits_CopiedIterU16(lent, x);
      } finally {
        text2 = lent.value;
      }
      inQuote = inQuote !== (isQuotes && run.length % 2 === 1);
      item = { kind: TzfmtPatternItemKind.Text, value: text2 };
      field = 0;
    }
    items.push(item);
    fields |= field;
  }
  return fields === required ? items : null;
}

/** Splits "positive;negative". */
export function splitHourFormat(format: Lasting<u16[]>): [[Lasting<u16[]>, usize, usize], [Lasting<u16[]>, usize, usize]] | null {
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, format.length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= format.length) {
      const value: Lasting<u16[]> = subarray(format, item);
      x = value;
    } else {
      x = [];
    }
    const all: Lasting<u16[]> = [TZFMT_SEMICOLON];
    if (x.length >= 1 && isSameList<u16>(subarray(x, 0, 1), all, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  if (result === null) return null;
  let x: Lasting<u16[]>;
  if (result <= format.length) {
    const value: Lasting<u16[]> = subarray(format, 0, result);
    x = value;
  } else {
    x = [];
  }
  const x2: [Lasting<u16[]>, usize, usize] | null = findFields(x);
  if (x2 === null) return null;
  const from2 = result + 1;
  let x3: Lasting<u16[]>;
  if (from2 <= format.length) {
    const value: Lasting<u16[]> = subarray(format, from2);
    x3 = value;
  } else {
    x3 = [];
  }
  const x4: [Lasting<u16[]>, usize, usize] | null = findFields(x3);
  if (x4 === null) return null;
  return [x2, x4];
}

export function findFields(hm: Lasting<u16[]>): [Lasting<u16[]>, usize, usize] | null {
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, hm.length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= hm.length) {
      const value: Lasting<u16[]> = subarray(hm, item);
      x = value;
    } else {
      x = [];
    }
    if (x.length >= 2 && isSameList<u16>(subarray(x, 0, 2), FIND_FIELDS_TABLE, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  if (result === null) return null;
  let x: Lasting<u16[]>;
  if (result <= hm.length) {
    const value: Lasting<u16[]> = subarray(hm, 0, result);
    x = value;
  } else {
    x = [];
  }
  const x2: usize | null = lastPositionFrom(0, x.length, i => x[i] === H);
  if (x2 === null) return null;
  return [hm, x2 + 1, result];
}

/** Derives "+HH" and "+HH:mm:ss" from "+HH:mm". */
export function newOffsetPatterns(given: [Lasting<u16[]>, usize, usize]): OffsetPatterns {
  const hm: Lasting<u16[]> = given[0];
  const afterH = given[1];
  const mm = given[2];
  let x: Lasting<u16[]>;
  if (afterH <= hm.length) {
    const value: Lasting<u16[]> = subarray(hm, 0, afterH);
    x = value;
  } else {
    x = [];
  }
  const count = Math.max(x.length + 1 - 2, 0);
  const x2: usize | null = lastPositionFrom(0, count, i => {
    const to = i + 2;
    const pair: [u16, u16] = [x[i], x[i + 1]];
    return pair[0] === H && pair[1] === H;
  });
  const afterHours = x2 !== null ? x2 + 2 : afterH;
  const to = mm + 2;
  let x3: Lasting<u16[]>;
  if (to <= hm.length) {
    const value: Lasting<u16[]> = subarray(hm, 0, to);
    x3 = value;
  } else {
    x3 = [];
  }
  let x4: Lasting<u16[]>;
  if (afterH <= mm && mm <= hm.length) {
    const value: Lasting<u16[]> = subarray(hm, afterH, mm);
    x4 = value;
  } else {
    x4 = [];
  }
  const from = mm + 2;
  let x5: Lasting<u16[]>;
  if (from <= hm.length) {
    const value: Lasting<u16[]> = subarray(hm, from);
    x5 = value;
  } else {
    x5 = [];
  }
  const hms = pinned(tryConcat_U16([x3, x4, NEW_TABLE, x5]));
  let x6: Lasting<u16[]>;
  if (afterHours <= hm.length) {
    const value: Lasting<u16[]> = subarray(hm, 0, afterHours);
    x6 = value;
  } else {
    x6 = [];
  }
  return new OffsetPatterns(
    parseOffsetPattern(x6, HOUR),
    parseOffsetPattern(hm, HOUR | MINUTE),
    parseOffsetPattern(hms.all(), HOUR | MINUTE | TZFMT_SECOND),
  );
}

/** Fails if a pattern is `None` before the first pattern in which a field directly follows the hours. */
export function checkOffsetPatterns(patterns: Lasting<(Pinned<Vec<TzfmtPatternItem>> | null)[]>): void {
  for (const pattern of patterns) {
    if (pattern === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const all: Lasting<TzfmtPatternItem[]> = pattern.all();
    let found: TzfmtPatternItem | null = null;
    let count = 0;
    let skips = true;
    for (const item of all) {
      if (skips && item.kind !== TzfmtPatternItemKind.Hour) continue;
      skips = false;
      if (!(count++ >= 1)) continue;
      found = item;
      break;
    }
    const result: TzfmtPatternItem | null = found;
    if (!(result === null || (result !== null && result.kind === TzfmtPatternItemKind.Text))) break;
  }
}

/** Removes single quotes. A doubled quote becomes one quote. */
export function tzfmtUnquote(pattern: Lasting<u16[]>): Vec<u16> {
  const text = pinned(roomy<u16>(pattern.length));
  let rest: Lasting<u16[]> = pattern;
  const next = (): Lasting<u16[]> | null => {
    let run: Lasting<u16[]>;
    const count = Math.max(rest.length + 1 - 2, 0);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const to = i + 2;
      const a = rest[i];
      const b = rest[i + 1];
      if (!((a === TZFMT_QUOTE) === (b === TZFMT_QUOTE))) break;
      count2++;
    }
    const at = 1 + count2;
    if (!(at <= rest.length)) return null;
    const lhs: Lasting<u16[]> = subarray(rest, 0, at);
    const lhs2: Lasting<u16[]> = subarray(rest, at);
    run = lhs;
    rest = lhs2;
    return run;
  };
  for (;;) {
    const run = next();
    if (run === null) break;
    const to = run.length >> bitOf(run.length > 0 && run[0] === TZFMT_QUOTE);
    let x: Lasting<u16[]>;
    if (to <= run.length) {
      const value: Lasting<u16[]> = subarray(run, 0, to);
      x = value;
    } else {
      x = [];
    }
    text.add(x);
  }
  return text.moved();
}

export function toCodePoints(digits: Lasting<u16[]>): Lasting<u32[]> | null {
  const codePoints2: Lasting<u32[]> = filled10U32(0);
  let iterator: CodePoints = new CodePoints(digits);
  let count = 0;
  for (;;) {
    if (!(count < 10)) break;
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    const i = count++;
    codePoints2[i] = result as u32;
  }
  let iterator2: CodePoints = new CodePoints(digits);
  let count2 = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator2);
    const result = codePointsNext(lent);
    iterator2 = lent.value;
    if (result === null) break;
    count2++;
  }
  return count2 === 10 ? codePoints2.slice() : null;
}

export function timeZoneFormatCreateInstance(locale: LocidStorage): TimeZoneFormat {
  const name: Bytes = localeGetName(locale);
  let state: u32 = 0;
  const all = name.length === 0 ? BYTES_0 : name;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x2: usize | null = placesFind_Fn(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.places, u64(state), (i: usize): boolean =>
    isSame(name.length === 0 ? BYTES_0 : name, ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes()),
  );
  let x3: Pinned<TimeZoneNames>;
  if (x2 !== null) {
    const result = ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.values.room[x2];
    if (result instanceof ThrownUErrorCode) throw result;
    x3 = result;
  } else {
    let result: Pinned<TimeZoneNames> | ThrownUErrorCode;
    try {
      result = pinned(newTimeZoneNames(name));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let x4: Pinned<TimeZoneNames>;
    if (!(result instanceof ThrownUErrorCode)) {
      const value = result as Pinned<TimeZoneNames>;
      x4 = value;
    } else {
      const code = result.error;
      throw new ThrownUErrorCode(code);
    }
    if (ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length >= 1000) {
      placesClear(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.places);
      ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.length = 0;
      ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.values.length = 0;
    }
    const key = pinned(Buf.of(name.length === 0 ? BYTES_0 : name));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, key.bytes());
    state2 = lent2.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.places, hash, (i: usize): boolean =>
      isSame(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES.value.keys.room[i].bytes(), key.bytes()),
    );
    const x7: MapEntryVecU8ResultArcTimeZoneNamesUErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES, at),
          }
        : {
            kind: MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode(ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES, hash, key),
          };
    let x6: Pinned<TimeZoneNames> | ThrownUErrorCode | null;
    if (x7.kind === MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Occupied) {
      const it = x7.value;
      let result2: Pinned<TimeZoneNames> | ThrownUErrorCode;
      try {
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = x4;
        result2 = old;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      x6 = result2;
    } else {
      const it = x7.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(x4);
      placesAdd(to.value.places, hash2);
      x6 = null;
    }
    if (x4 instanceof ThrownUErrorCode) throw x4;
    x3 = x4;
  }
  let result: Bytes | ThrownUErrorCode;
  try {
    result = uResourceBundleGetStringByKeyWithFallback(x3.zoneStrings, BYTES_GMTFORMAT);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let gmtPattern: Pinned<Vec<u16>>;
  done: {
    if (!(result instanceof ThrownUErrorCode)) {
      const pattern: Bytes = result as Bytes;
      const to = Math.trunc(pattern.length / 2);
      let x: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = pattern.subarray(0, to2 * 2);
        x = units;
      } else {
        x = listed([]);
      }
      if (Math.trunc(x.length / 2) !== 0) {
        const to2 = Math.trunc(pattern.length / 2);
        let x4: Bytes;
        if (to2 > 0) {
          const to3 = to2 - 1;
          const units: Bytes = pattern.subarray(0, to3 * 2);
          x4 = units;
        } else {
          x4 = listed([]);
        }
        const to3 = Math.trunc(x4.length / 2);
        let count = 0;
        for (let i = 0; i < to3; i++) {
          const item = load16(x4, i * 2);
          if (item === 0) break;
          count++;
        }
        const rows: Bytes = bytesViewSlice_U162RangeUsize(x4.subarray(0, to3 * 2), [0, count]);
        const to4 = Math.trunc(rows.length / 2);
        const all2 = pinned(new Vec<u16>());
        all2.reserve(0 + to4);
        for (let i = 0; i < to4; i++) {
          all2.push(load16(rows, i * 2));
        }
        gmtPattern = all2;
        break done;
      }
    }
    const all2: Lasting<u16[]> = encodeUtf16("GMT{0}");
    let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      result2 = pinned(vecOf<u16>(all2));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    gmtPattern = deferOom_VecU16(result2) ?? pinned(new Vec<u16>());
  }
  const lent2: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, gmtPattern.length]);
  const from = lent2.value[0];
  const end = lent2.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= gmtPattern.length) {
      const value: Lasting<u16[]> = subarray(gmtPattern.room, item, gmtPattern.length);
      x = value;
    } else {
      x = [];
    }
    if (x.length >= 3 && isSameList<u16>(subarray(x, 0, 3), CREATE_INSTANCE_TABLE, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result2: usize | null = found;
  if (result2 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const hourFormat: Bytes = uResourceBundleGetStringByKeyWithFallback(x3.zoneStrings, BYTES_HOURFORMAT);
  const to = Math.trunc(hourFormat.length / 2);
  let x: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = hourFormat.subarray(0, to2 * 2);
    x = units;
  } else {
    x = listed([]);
  }
  const to2 = Math.trunc(x.length / 2);
  let count = 0;
  for (let i = 0; i < to2; i++) {
    const item = load16(x, i * 2);
    if (item === 0) break;
    count++;
  }
  const rows: Bytes = bytesViewSlice_U162RangeUsize(x.subarray(0, to2 * 2), [0, count]);
  const to3 = Math.trunc(rows.length / 2);
  const all2 = pinned(new Vec<u16>());
  all2.reserve(0 + to3);
  for (let i = 0; i < to3; i++) {
    all2.push(load16(rows, i * 2));
  }
  const x4: [[Lasting<u16[]>, usize, usize], [Lasting<u16[]>, usize, usize]] | null = splitHourFormat(all2.all());
  const x5: [[Lasting<u16[]>, usize, usize], [Lasting<u16[]>, usize, usize]] | null =
    x4 !== null ? x4 : splitHourFormat(DEFAULT_HOUR_FORMAT);
  if (x5 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  const plus: [Lasting<u16[]>, usize, usize] = x5[0];
  const minus: [Lasting<u16[]>, usize, usize] = x5[1];
  const plus2 = newOffsetPatterns(plus);
  const minus2 = newOffsetPatterns(minus);
  checkOffsetPatterns([plus2.hm, plus2.hms, minus2.hm, minus2.hms, plus2.h, minus2.h]);
  const ns = pinned(numberingSystemCreateInstanceForLocale(locale));
  const x6: Lasting<u32[]> | null = toCodePoints(ns.description.all());
  const digits: Lasting<u32[]> | null = x6 !== null && !ns.isAlgorithmic ? x6 : null;
  let x7: Lasting<u16[]>;
  if (result2 <= gmtPattern.length) {
    const value: Lasting<u16[]> = subarray(gmtPattern.room, 0, result2);
    x7 = value;
  } else {
    x7 = [];
  }
  const x9 = pinned(tzfmtUnquote(x7));
  const from2 = result2 + 3;
  let x8: Lasting<u16[]>;
  if (from2 <= gmtPattern.length) {
    const value: Lasting<u16[]> = subarray(gmtPattern.room, from2, gmtPattern.length);
    x8 = value;
  } else {
    x8 = [];
  }
  return new TimeZoneFormat(
    locale,
    x3,
    null,
    x9.moved(),
    tzfmtUnquote(x8),
    plus2,
    minus2,
    (digits !== null ? copied10U32(digits) : copied10U32(DEFAULT_GMT_DIGITS)).slice(),
  );
}

/** Appends the name of `tz` in `style`, or its offset if it has no such name. */
export function timeZoneFormatFormat(
  timeZoneFormat: Pinned<TimeZoneFormat>,
  style: ZoneStyle,
  isLong: boolean,
  tz: TimeZone,
  date: number,
  name: Pinned<Vec<u16>>,
): void {
  let result: TimeZoneRule | ThrownUErrorCode;
  try {
    result = timeZoneGetOffset(tz, date, false);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return;
  const offsets = result as TimeZoneRule;
  const start = name.length;
  switch (style) {
    case ZoneStyle.Generic: {
      timeZoneFormatFormatGeneric(timeZoneFormat, tz, isLong, date, name);
      break;
    }
    case ZoneStyle.Specific: {
      timeZoneFormatFormatSpecific(timeZoneFormat, tz, isLong, offsets.dstSavings !== 0, date, name);
      break;
    }
    case ZoneStyle.LocalizedGmt: {
      break;
    }
    default: {
      timeZoneFormatFormatGenericLocation(timeZoneFormat, tz, name);
      break;
    }
  }
  if (name.length === start) {
    timeZoneFormatFormatOffsetLocalizedGmt(timeZoneFormat, (offsets.rawOffset + offsets.dstSavings) | 0, isLong, name);
    return;
  }
}

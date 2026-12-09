// Made by tools/from-rust/bun.sh.
import { rawEquals, u64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned, vecCopied } from "../rust/vec.ts";
import { untilNul } from "../rust/pointers.ts";
import { DATE_OFFSET, DATE_TIME, DATE_TIME_OFFSET, HAN_YEAR_CHAR } from "./constants.ts";
import { SMPDTFMT_QUOTE, STRING_LIMIT } from "./constants-2.ts";
import { U_INVALID_FORMAT_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynTextBuf } from "./abstract.ts";
import { Calendar } from "./records.ts";
import { CalendarType, DateFormatSymbols } from "./records-2.ts";
import type { DateNumberFormat } from "./records-2.ts";
import { FieldPositionIteratorHandler } from "./records-3.ts";
import { LocidFields, LocidStorageKind, MapEntryVecU8ResultArcDateFormatSymbolsUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcDateFormatSymbolsUErrorCode } from "./records-5.ts";
import {
  MapOccupiedEntryVecU8ResultArcDateFormatSymbolsUErrorCode,
  MapVacantEntryVecU8ResultArcDateFormatSymbolsUErrorCode,
} from "./records-6.ts";
import { Opened } from "./records-7.ts";
import { PatternItems } from "./records-8.ts";
import { SharedCalendar, SimpleDateFormat, SimpleFormatter, SmpdtfmtPatternItemKind, SmpdtfmtWriter } from "./records-9.ts";
import type { SmpdtfmtPatternItem } from "./records-9.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_DATETIMEPATTERNS, BYTES_DATETIMEPATTERNS_25_ATTIME } from "./literals.ts";
import { DEFAULT_PATTERN, JPANYEAR } from "./tables-5.ts";
import { BOGUS, SHARED_CACHE } from "./tables-6.ts";
import { cloneCalendar } from "./members.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { uresGetUnicodeStringByIndex } from "./icu-common-uresimp.ts";
import { dateNumberFormatForField, dateNumberFormatForLocale } from "./icu-i18n-datefmt-numbers.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { dateFormatSymbolsLoad } from "./icu-i18n-dtfmtsym-2.ts";
import { fieldPositionIteratorHandlerAddAttribute } from "./icu-i18n-fphdlimp.ts";
import { localeFromParts, localeGetBaseName, localeGetName, localeInit } from "./icu-common-locid.ts";
import { simpleFormatterApplyPatternMinMaxArguments, simpleFormatterFormatUnlessTooLong } from "./icu-common-simpleformatter.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import {
  calendarResource,
  checkNumberingSystems,
  copyPattern,
  patternAt,
  patternItemsNext,
  timePatternFromGenerator,
} from "./icu-i18n-smpdtfmt.ts";
import { smpdtfmtWriterField } from "./icu-i18n-smpdtfmt-3.ts";
import { calendarComplete, calendarForLocale, calendarSetTime } from "./icu-i18n-calendar-2.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function simpleDateFormatWithPattern(pattern: Lasting<u16[]>, locale: LocidStorage, zone: TimeZone): SimpleDateFormat {
  const calendar = pinned(calendarForLocale(zone, locale));
  const calendarType = calendar.calendarType;
  const result: Bytes = localeGetName(locale);
  let state: u32 = 0;
  const all = result.length === 0 ? BYTES_0 : result;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x: usize | null = placesFind_Fn(SHARED_CACHE.value.places, u64(state), (i: usize): boolean =>
    isSame(result.length === 0 ? BYTES_0 : result, SHARED_CACHE.value.keys.room[i].bytes()),
  );
  let x2: Pinned<DateFormatSymbols>;
  if (x !== null) {
    const result2 = SHARED_CACHE.value.values.room[x];
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x2 = result2;
  } else {
    let result2: Pinned<DateFormatSymbols> | ThrownUErrorCode;
    try {
      const x3 = pinned(dateFormatSymbolsLoad(locale, calendarType));
      result2 = x3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (SHARED_CACHE.value.keys.length >= 1000) {
      placesClear(SHARED_CACHE.value.places);
      SHARED_CACHE.value.keys.length = 0;
      SHARED_CACHE.value.values.length = 0;
    }
    const key = pinned(Buf.of(result.length === 0 ? BYTES_0 : result));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, key.bytes());
    state2 = lent2.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(SHARED_CACHE.value.places, hash, (i: usize): boolean =>
      isSame(SHARED_CACHE.value.keys.room[i].bytes(), key.bytes()),
    );
    const x5: MapEntryVecU8ResultArcDateFormatSymbolsUErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcDateFormatSymbolsUErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcDateFormatSymbolsUErrorCode(SHARED_CACHE, at),
          }
        : {
            kind: MapEntryVecU8ResultArcDateFormatSymbolsUErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcDateFormatSymbolsUErrorCode(SHARED_CACHE, hash, key),
          };
    let x4: Pinned<DateFormatSymbols> | ThrownUErrorCode | null;
    if (x5.kind === MapEntryVecU8ResultArcDateFormatSymbolsUErrorCodeKind.Occupied) {
      const it = x5.value;
      let result3: Pinned<DateFormatSymbols> | ThrownUErrorCode;
      try {
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = result2;
        result3 = old;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      x4 = result3;
    } else {
      const it = x5.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(result2);
      placesAdd(to.value.places, hash2);
      x4 = null;
    }
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x2 = result2;
  }
  const numberFormat: DateNumberFormat = dateNumberFormatForLocale(locale);
  const calendar2 = pinned(new SharedCalendar(calendar.moved(), null, null));
  const pattern2 = pinned(copyPattern(pattern));
  const format = pinned(new SimpleDateFormat(calendar2.moved(), pattern2.moved(), false, false, locale, x2, numberFormat, null, null));
  simpleDateFormatYearFormat(format, calendarType, pattern);
  return format.moved();
}

/** A style is a number from `UDAT_FULL` to `UDAT_SHORT`. At least one is `Some`. */
export function simpleDateFormatWithStyles(
  timeStyle: usize | null,
  dateStyle: usize | null,
  locale: LocidStorage,
  zone: TimeZone,
): SimpleDateFormat {
  const format = pinned(simpleDateFormatWithPattern([], locale, zone));
  format.isFromStyles = true as boolean;
  let result: Pinned<Vec<u16>>;
  try {
    result = pinned(simpleDateFormatPatternOfStyles(format, timeStyle, dateStyle));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = pinned(vecCopied<u16>(DEFAULT_PATTERN));
  }
  format.pattern.become(result);
  return format.moved();
}

export function simpleDateFormatPatternOfStyles(
  simpleDateFormat: Pinned<SimpleDateFormat>,
  timeStyle: usize | null,
  dateStyle: usize | null,
): Vec<u16> {
  const x: Pinned<Calendar> | null = simpleDateFormat.calendar.complete;
  const x2: Pinned<Calendar> | null = x !== null ? x : simpleDateFormat.calendar.timed;
  const locale = simpleDateFormat.locale;
  const calendarType = (x2 ?? simpleDateFormat.calendar.base).calendarType;
  const x4: Bytes = localeGetBaseName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x4, UResOpenType.LocaleDefaultRoot, lent));
  const patterns = pinned(calendarResource(bundle, calendarType, BYTES_DATETIMEPATTERNS));
  if (patterns.size <= DATE_TIME) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  let x3: [Pinned<Vec<u16>>, Bytes | null] | ThrownUErrorCode | null;
  if (timeStyle !== null) {
    let result: [Pinned<Vec<u16>>, Bytes | null] | ThrownUErrorCode;
    try {
      const all = untilNul(patterns.resource.validLocaleEntry.name);
      let x6: LocidStorage;
      if (all.length > STRING_LIMIT) {
        x6 = { kind: LocidStorageKind.Constant, value: BOGUS };
      } else {
        const x7: LocidStorage | null = localeInit(cstringSplitOnce(all, 0)[0]);
        x6 = x7 !== null ? x7 : { kind: LocidStorageKind.Constant, value: BOGUS };
      }
      const x7: Pinned<Vec<u16>> | null = timePatternFromGenerator(locale, x6, timeStyle);
      result = x7 !== null ? [x7, null] : patternAt(patterns, timeStyle);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    x3 = result;
  } else {
    x3 = null;
  }
  let x5: [usize, [Pinned<Vec<u16>>, Bytes | null] | ThrownUErrorCode] | null;
  if (dateStyle !== null) {
    let result: [Pinned<Vec<u16>>, Bytes | null] | ThrownUErrorCode;
    try {
      result = patternAt(patterns, DATE_OFFSET + dateStyle);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    x5 = [dateStyle, result];
  } else {
    x5 = null;
  }
  if (x3 === null && x5 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  let x6: [[Pinned<Vec<u16>>, Bytes | null], Bytes | null];
  if ((x3 !== null && x5 === null) || (x3 === null && x5 !== null)) {
    const only2: [Pinned<Vec<u16>>, Bytes | null] | ThrownUErrorCode =
      x3 !== null && x5 === null ? x3! : x3 === null && x5 !== null ? x5![1] : unreachable();
    if (only2 instanceof ThrownUErrorCode) throw only2;
    x6 = [only2, null];
  } else {
    if (!(x3 !== null && x5 !== null)) unreachable();
    const time = x3 as [Pinned<Vec<u16>>, Bytes | null] | ThrownUErrorCode;
    const style = x5[0];
    const date = x5[1];
    if (time instanceof ThrownUErrorCode) throw time;
    if (date instanceof ThrownUErrorCode) throw date;
    const time2 = time[0];
    const timeNumbers: Bytes | null = time[1];
    const date2 = date[0];
    const dateNumbers: Bytes | null = date[1];
    let result: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      result = pinned(calendarResource(bundle, calendarType, BYTES_DATETIMEPATTERNS_25_ATTIME));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let x7: Pinned<Vec<u16>>;
    done2: {
      if (!(result instanceof ThrownUErrorCode)) {
        const atTime = result as Pinned<UResourceBundle>;
        if (atTime.size >= 4) {
          x7 = pinned(uresGetUnicodeStringByIndex(atTime, style));
          break done2;
        }
      }
      if (patterns.size >= DATE_TIME_OFFSET + 4) {
        x7 = pinned(uresGetUnicodeStringByIndex(patterns, DATE_TIME_OFFSET + style));
      } else {
        x7 = pinned(uresGetUnicodeStringByIndex(patterns, DATE_TIME));
      }
    }
    const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
    const x9 = simpleFormatterApplyPatternMinMaxArguments(formatter, x7.all(), 2, 2);
    const joined = simpleFormatterFormatUnlessTooLong(formatter, [time2.all(), date2.all()]) ?? pinned(new Vec<u16>());
    x6 = [[joined, dateNumbers], timeNumbers];
  }
  const pattern = x6[0][0];
  const numbers: Bytes | null = x6[0][1];
  const timeNumbers: Bytes | null = x6[1];
  if (numbers === null && simpleDateFormatWantsJapaneseYear(simpleDateFormat, calendarType, pattern.all())) {
    let x7: Pinned<LocidFields>;
    if (locale.kind === LocidStorageKind.Constant) {
      const fields = locale.value;
      x7 = fields;
    } else {
      const fields = locale.value;
      x7 = fields;
    }
    let x8: Bytes;
    if (x7.language.len <= 11) {
      const value: Bytes = cut(x7.language.bytes, 0, x7.language.len);
      x8 = value;
    } else {
      x8 = NOTHING;
    }
    const x10 = locale as LocidStorage;
    let x9: Pinned<LocidFields>;
    if (x10.kind === LocidStorageKind.Constant) {
      const fields = x10.value;
      x9 = fields;
    } else {
      const fields = x10.value;
      x9 = fields;
    }
    let x11: Bytes;
    if (x9.region.len <= 3) {
      const value: Bytes = cut(x9.region.bytes, 0, x9.region.len);
      x11 = value;
    } else {
      x11 = NOTHING;
    }
    const x13 = locale as LocidStorage;
    let x12: Pinned<LocidFields>;
    if (x13.kind === LocidStorageKind.Constant) {
      const fields = x13.value;
      x12 = fields;
    } else {
      const fields = x13.value;
      x12 = fields;
    }
    const x14: usize | null = x12.variantBegin;
    let x15: Bytes | null;
    if (x14 !== null) {
      const all = localeGetBaseName(locale);
      x15 = x14 <= all.length ? cut(all, x14) : null;
    } else {
      x15 = null;
    }
    dateNumberFormatForField(localeFromParts(x8, x11, x15 ?? NOTHING, JPANYEAR));
  }
  const all: Lasting<Bytes[]> = numbers !== null ? [numbers] : [];
  const all2: Lasting<Bytes[]> = timeNumbers !== null ? [timeNumbers] : [];
  {
    for (const numbers2 of all) {
      checkNumberingSystems(locale, numbers2);
    }
    for (const numbers2 of all2) {
      checkNumberingSystems(locale, numbers2);
    }
  }
  return pattern.moved();
}

export function simpleDateFormatWantsJapaneseYear(
  simpleDateFormat: Pinned<SimpleDateFormat>,
  calendarType: CalendarType,
  pattern: Lasting<u16[]>,
): boolean {
  let holds: boolean = calendarType === CalendarType.Japanese;
  if (holds) {
    const x2 = simpleDateFormat.locale;
    let x: Pinned<LocidFields>;
    if (x2.kind === LocidStorageKind.Constant) {
      const fields = x2.value;
      x = fields;
    } else {
      const fields = x2.value;
      x = fields;
    }
    let x3: Bytes;
    if (x.language.len <= 11) {
      const value: Bytes = cut(x.language.bytes, 0, x.language.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    holds = isText(x3, "ja");
  }
  return holds && pattern.includes(HAN_YEAR_CHAR);
}

export function simpleDateFormatYearFormat(
  simpleDateFormat: Pinned<SimpleDateFormat>,
  calendarType: CalendarType,
  pattern: Lasting<u16[]>,
): DateNumberFormat {
  const make = (): DateNumberFormat => {
    const x2 = simpleDateFormat.locale;
    let x: Pinned<LocidFields>;
    if (x2.kind === LocidStorageKind.Constant) {
      const fields = x2.value;
      x = fields;
    } else {
      const fields = x2.value;
      x = fields;
    }
    const x3: Pinned<LocidFields> = x;
    let x4: Bytes;
    if (x3.language.len <= 11) {
      const value: Bytes = cut(x3.language.bytes, 0, x3.language.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    const x42: Bytes = x4;
    const x6 = simpleDateFormat.locale as LocidStorage;
    let x5: Pinned<LocidFields>;
    if (x6.kind === LocidStorageKind.Constant) {
      const fields = x6.value;
      x5 = fields;
    } else {
      const fields = x6.value;
      x5 = fields;
    }
    const x52: Pinned<LocidFields> = x5;
    let x7: Bytes;
    if (x52.region.len <= 3) {
      const value: Bytes = cut(x52.region.bytes, 0, x52.region.len);
      x7 = value;
    } else {
      x7 = NOTHING;
    }
    const x72: Bytes = x7;
    const x9 = simpleDateFormat.locale as LocidStorage;
    let x8: Pinned<LocidFields>;
    if (x9.kind === LocidStorageKind.Constant) {
      const fields = x9.value;
      x8 = fields;
    } else {
      const fields = x9.value;
      x8 = fields;
    }
    const x82: Pinned<LocidFields> = x8;
    const x10: usize | null = x82.variantBegin;
    let x11: Bytes | null;
    if (x10 !== null) {
      const all = localeGetBaseName(simpleDateFormat.locale);
      x11 = x10 <= all.length ? cut(all, x10) : null;
    } else {
      x11 = null;
    }
    const x112: Bytes | null = x11;
    return dateNumberFormatForField(localeFromParts(x42, x72, x112 ?? NOTHING, JPANYEAR));
  };
  if (simpleDateFormatWantsJapaneseYear(simpleDateFormat, calendarType, pattern)) {
    let result: DateNumberFormat | ThrownUErrorCode;
    try {
      const value = simpleDateFormat.japaneseYearFormat;
      let x: DateNumberFormat;
      if (value !== null) {
        x = value;
      } else {
        const x2: DateNumberFormat = make();
        if (simpleDateFormat.japaneseYearFormat === null) {
          simpleDateFormat.japaneseYearFormat = null as DateNumberFormat | null;
          simpleDateFormat.japaneseYearFormat = x2 as DateNumberFormat | null;
        }
        x = simpleDateFormat.japaneseYearFormat!;
      }
      const x2: DateNumberFormat = x;
      result = x2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownUErrorCode)) {
      const numbers: DateNumberFormat = result as DateNumberFormat;
      return numbers;
    }
  }
  return simpleDateFormat.numberFormat;
}

export function simpleDateFormatCheckSupports(simpleDateFormat: Pinned<SimpleDateFormat>, date: number): void {
  "use inline";
  if (simpleDateFormat.isFromStyles || !rawEquals(date, date)) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
}

/** After a failure `append_to` has the text up to the field that failed, and one more unit. */
export function simpleDateFormatFormat(
  simpleDateFormat: Pinned<SimpleDateFormat>,
  date: number,
  appendTo: DynTextBuf,
  handler: Pinned<FieldPositionIteratorHandler> | null,
): void {
  const x: Pinned<Calendar> | null = simpleDateFormat.calendar.complete;
  const x2: Pinned<Calendar> | null = x !== null ? x : simpleDateFormat.calendar.timed;
  const calendar = pinned(cloneCalendar(x2 ?? simpleDateFormat.calendar.base));
  let result: true | ThrownUErrorCode;
  try {
    const x3 = calendarSetTime(calendar, date);
    calendarComplete(calendar);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Pinned<Calendar> | ThrownUErrorCode;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = calendar;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  simpleDateFormatFormatWithPattern(simpleDateFormat, simpleDateFormat.pattern.all(), result2, appendTo, handler);
}

/** `calendar` has the type of `self.calendar` and computed fields, or is the error from computing them. */
export function simpleDateFormatFormatWithPattern(
  simpleDateFormat: Pinned<SimpleDateFormat>,
  pattern: Lasting<u16[]>,
  calendar: Pinned<Calendar> | ThrownUErrorCode,
  appendTo: DynTextBuf,
  handler: Pinned<FieldPositionIteratorHandler> | null,
): void {
  const writer = pinned(new SmpdtfmtWriter(simpleDateFormat, pattern, appendTo));
  const items = pinned(new PatternItems(pattern, false));
  for (;;) {
    const item: SmpdtfmtPatternItem | null = patternItemsNext(items);
    if (item === null) break;
    let letter: u8;
    let count: usize;
    const x = item as SmpdtfmtPatternItem;
    switch (x.kind) {
      case SmpdtfmtPatternItemKind.Literal: {
        if (x.value.length === 1 || x.value.length === 2) {
          const text: Lasting<u16[]> = x.value;
          for (const item2 of text) {
            writer.text.add(item2);
          }
          continue;
        }
        const text: Lasting<u16[]> = x.value;
        writer.text.addAll(text);
        continue;
      }
      case SmpdtfmtPatternItemKind.Field: {
        const letter2 = x.first;
        const count2 = x.second;
        letter = letter2;
        count = count2;
        break;
      }
    }
    const begin = writer.text.len();
    let result: true | ThrownUErrorCode;
    try {
      const x2: [i32, true | ThrownUErrorCode] = smpdtfmtWriterField(writer, letter, count, calendar);
      const handler2 = handler;
      if (handler2 !== null)
        fieldPositionIteratorHandlerAddAttribute(handler2, x2[0], Math.min(begin, 0x7fffffff), Math.min(writer.text.len(), 0x7fffffff));
      const result2 = x2[1];
      if (result2 instanceof ThrownUErrorCode) throw result2;
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (result instanceof ThrownUErrorCode) {
      if (items.rest.length >= 2 && items.rest[0] === SMPDTFMT_QUOTE && items.rest[1] === SMPDTFMT_QUOTE) {
        writer.text.add(SMPDTFMT_QUOTE);
      } else if (items.rest.length >= 1) {
        const unit = items.rest[0];
        let holds: boolean = unit !== SMPDTFMT_QUOTE;
        if (holds) {
          let x2: boolean;
          switch (unit) {
            case 65:
            case 66:
            case 67:
            case 68:
            case 69:
            case 70:
            case 71:
            case 72:
            case 73:
            case 74:
            case 75:
            case 76:
            case 77:
            case 78:
            case 79:
            case 80:
            case 81:
            case 82:
            case 83:
            case 84:
            case 85:
            case 86:
            case 87:
            case 88:
            case 89:
            case 90:
            case 97:
            case 98:
            case 99:
            case 100:
            case 101:
            case 102:
            case 103:
            case 104:
            case 105:
            case 106:
            case 107:
            case 108:
            case 109:
            case 110:
            case 111:
            case 112:
            case 113:
            case 114:
            case 115:
            case 116:
            case 117:
            case 118:
            case 119:
            case 120:
            case 121:
            case 122: {
              x2 = true;
              break;
            }
            default: {
              x2 = false;
            }
          }
          holds = !x2;
        }
        if (holds) writer.text.add(unit);
      }
      const result2 = result as true | ThrownUErrorCode;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      return;
    }
  }
}

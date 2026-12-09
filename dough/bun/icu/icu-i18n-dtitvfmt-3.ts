// Made by tools/from-rust/bun.sh.
import { ch, subarray } from "dough";
import { unreachable } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { BestPatterns, Calendar, CalendarField } from "./records.ts";
import { CowU16sKind, DatePlusTimeRange } from "./records-2.ts";
import type { CowU16s } from "./records-2.ts";
import { DtitvfmtFields, FieldPositionIteratorHandler } from "./records-3.ts";
import { IntervalField, IntervalPatternKind, IntervalPatternsBuilder, IntervalWriter } from "./records-4.ts";
import type { IntervalPattern } from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { PatternItems, PatternParts } from "./records-8.ts";
import { SimpleFormatter, SmpdtfmtPatternItemKind } from "./records-9.ts";
import type { SmpdtfmtPatternItem } from "./records-9.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { INTERVAL_FIELD_ALL_AT_HAND, SET_TIME_PATTERNS_TABLE } from "./tables-2.ts";
import { BYTES_VIEW_EMPTY_U162 } from "./tables-6.ts";
import { VecU16AsTextBuf } from "./behind-2.ts";
import { cloneCalendar } from "./members.ts";
import { hashtableGet_BytesViewU162s7 } from "./icu-common-uhash.ts";
import { dateIntervalInfoForLocale, intervalFieldCalendarField } from "./icu-i18n-dtitvinf.ts";
import {
  newPatternParts,
  patternPartsPieces,
  simpleFormatterApplyPatternMinMaxArguments,
  simpleFormatterFormatUnlessTooLong,
} from "./icu-common-simpleformatter.ts";
import { patternItemsNext } from "./icu-i18n-smpdtfmt.ts";
import { simpleDateFormatFormatWithPattern, simpleDateFormatWithPattern } from "./icu-i18n-smpdtfmt-2.ts";
import { adjustFieldWidth, bestPatternsGet, intervalPatternParts } from "./icu-i18n-dtitvfmt.ts";
import { intervalPatternsBuilderInitialize, intervalPatternsDefault } from "./icu-i18n-dtitvfmt-2.ts";
import { calendarComplete, calendarSetTime, calendarShareTimeZoneOf } from "./icu-i18n-calendar-2.ts";
import { getSkeleton } from "./icu-i18n-dtptngen.ts";

export function intervalPatternsBuilderSetTimePatterns(
  intervalPatternsBuilder: Pinned<IntervalPatternsBuilder>,
  skeleton: Lasting<u16[]>,
  bestSkeleton: Lasting<u16[]>,
): void {
  for (const field of SET_TIME_PATTERNS_TABLE) {
    const x: Lasting<Bytes[]> | null = hashtableGet_BytesViewU162s7(intervalPatternsBuilder.info.patterns, bestSkeleton);
    let x2: Bytes;
    if (x !== null) {
      let x3: Bytes;
      if (field < 7) {
        const value: Bytes = x[field];
        x3 = value;
      } else {
        x3 = listed([]);
      }
      x2 = x3;
    } else {
      x2 = BYTES_VIEW_EMPTY_U162;
    }
    let pattern: Bytes = x2;
    let holds: boolean = Math.trunc(pattern.length / 2) === 0 && field === IntervalField.AmPm;
    if (holds) {
      const items = pinned(new PatternItems(bestSkeleton, false));
      const next = (): [u8, usize, usize] | null => {
        for (;;) {
          const x3: SmpdtfmtPatternItem | null = patternItemsNext(items);
          if (x3 === null) return null;
          if (x3.kind === SmpdtfmtPatternItemKind.Field) {
            const letter = x3.first;
            const count = x3.second;
            return [letter, count, bestSkeleton.length - items.rest.length];
          }
        }
      };
      let found: boolean = false;
      for (;;) {
        const item = next();
        if (item === null) break;
        const f = (given: [u8, usize, usize]): boolean => {
          const letter = given[0];
          let unit: IntervalField;
          switch (letter) {
            case ch("G"):
            case ch("O"):
            case ch("V"):
            case ch("X"):
            case ch("Z"):
            case ch("g"):
            case ch("l"):
            case ch("v"):
            case ch("x"):
            case ch("z"): {
              unit = IntervalField.Era;
              break;
            }
            case ch("U"):
            case ch("Y"):
            case ch("r"):
            case ch("u"):
            case ch("y"): {
              unit = IntervalField.Year;
              break;
            }
            case ch("D"):
            case ch("L"):
            case ch("M"):
            case ch("Q"):
            case ch("q"):
            case ch("w"): {
              unit = IntervalField.Month;
              break;
            }
            case ch("E"):
            case ch("F"):
            case ch("W"):
            case ch("c"):
            case ch("d"):
            case ch("e"): {
              unit = IntervalField.Date;
              break;
            }
            case ch("A"):
            case ch("a"): {
              unit = IntervalField.AmPm;
              break;
            }
            case ch("H"):
            case ch("K"):
            case ch("h"):
            case ch("k"): {
              unit = IntervalField.Hour;
              break;
            }
            case ch("m"): {
              unit = IntervalField.Minute;
              break;
            }
            case ch("s"): {
              unit = IntervalField.Second;
              break;
            }
            case ch("S"): {
              unit = IntervalField.Millisecond;
              break;
            }
            default: {
              return false;
            }
          }
          const unit2: IntervalField = unit;
          return field <= unit2;
        };
        if (f(item)) {
          found = true;
          break;
        }
      }
      holds = found;
    }
    if (holds) {
      const x3: Lasting<Bytes[]> | null = hashtableGet_BytesViewU162s7(intervalPatternsBuilder.info.patterns, bestSkeleton);
      let x4: Bytes;
      if (x3 !== null) {
        let x5: Bytes;
        if (IntervalField.Hour < 7) {
          const value: Bytes = x3[IntervalField.Hour];
          x5 = value;
        } else {
          x5 = listed([]);
        }
        x4 = x5;
      } else {
        x4 = BYTES_VIEW_EMPTY_U162;
      }
      pattern = x4;
    }
    intervalPatternsBuilderSetAdjustedPattern(intervalPatternsBuilder, field, skeleton, bestSkeleton, pattern);
  }
}

export function intervalPatternsBuilderSetAdjustedPattern(
  intervalPatternsBuilder: Pinned<IntervalPatternsBuilder>,
  field: IntervalField,
  skeleton: Lasting<u16[]>,
  bestSkeleton: Lasting<u16[]>,
  pattern: Bytes,
): void {
  const hasCapJ = intervalPatternsBuilder.skeleton.includes(ch("J"));
  const pattern2 = pinned(adjustFieldWidth(skeleton, bestSkeleton, pattern, hasCapJ));
  const pattern3: IntervalPattern = intervalPatternParts(pattern2, intervalPatternsBuilder.info.laterDateFirst);
  if (field < 9) intervalPatternsBuilder.patterns.byField[field] = pattern3;
}

export function intervalPatternsBuilderConcatSingleDateToTimeIntervals(
  intervalPatternsBuilder: Pinned<IntervalPatternsBuilder>,
  format: Lasting<u16[]>,
  date: Lasting<u16[]>,
): void {
  let result: Pinned<SimpleFormatter> | ThrownUErrorCode;
  try {
    const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
    const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, format, 2, 2);
    result = formatter;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let x: Lasting<IntervalPattern[]>;
  if (4 <= 9) {
    const value: Lasting<IntervalPattern[]> = subarray(intervalPatternsBuilder.patterns.byField, 4, 9);
    x = value;
  } else {
    x = [];
  }
  for (let i = 0; i < x.length; i++) {
    const x2 = x[i];
    if (x2.kind === IntervalPatternKind.Parts) {
      const pattern = x2.pattern;
      let laterDateFirst: boolean = x2.laterDateFirst;
      let result2: Pinned<SimpleFormatter>;
      try {
        const result3 = result as Pinned<SimpleFormatter> | ThrownUErrorCode;
        if (result3 instanceof ThrownUErrorCode) throw result3;
        result2 = result3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        const code = e.error;
        throw new ThrownUErrorCode(code);
      }
      const combined = simpleFormatterFormatUnlessTooLong(result2, [pattern.all(), date]) ?? pinned(new Vec<u16>());
      const next: IntervalPattern = intervalPatternParts(combined, laterDateFirst);
      x[i] = next;
    }
  }
}

export function intervalWriterFormatDate(
  intervalWriter: Pinned<IntervalWriter>,
  pattern: Lasting<u16[]>,
  calendar: Pinned<Calendar>,
): void {
  const format = intervalWriter.formatter.dateFormat;
  const x: Pinned<Calendar> | null = format.calendar.complete;
  const x2: Pinned<Calendar> | null = x !== null ? x : format.calendar.timed;
  if (!(calendar.calendarType === (x2 ?? format.calendar.base).calendarType)) {
    intervalWriterFormatConvertedDate(intervalWriter, pattern, calendar);
    return;
  }
  const handler: Pinned<FieldPositionIteratorHandler> | null = intervalWriter.handler;
  simpleDateFormatFormatWithPattern(format, pattern, calendar, new VecU16AsTextBuf(intervalWriter.text), handler);
}

export function intervalWriterFormatConvertedDate(
  intervalWriter: Pinned<IntervalWriter>,
  pattern: Lasting<u16[]>,
  calendar: Pinned<Calendar>,
): void {
  "use cold";
  const format = intervalWriter.formatter.dateFormat;
  const x: Pinned<Calendar> | null = format.calendar.complete;
  const x2: Pinned<Calendar> | null = x !== null ? x : format.calendar.timed;
  const converted = pinned(cloneCalendar(x2 ?? format.calendar.base));
  calendarSetTime(converted, calendar.time);
  calendarShareTimeZoneOf(converted, calendar);
  let result: Pinned<Calendar> | ThrownUErrorCode;
  try {
    const x3 = calendarComplete(converted);
    result = converted;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  simpleDateFormatFormatWithPattern(format, pattern, result, new VecU16AsTextBuf(intervalWriter.text), intervalWriter.handler);
}

export function intervalWriterInOrder(
  intervalWriter: Pinned<IntervalWriter>,
  laterDateFirst: boolean,
): [Pinned<Calendar>, Pinned<Calendar>] {
  "use inline";
  if (laterDateFirst) return [intervalWriter.to, intervalWriter.from];
  return [intervalWriter.from, intervalWriter.to];
}

/** Returns whether the later date is written first. */
export function intervalWriterFormatRange(intervalWriter: Pinned<IntervalWriter>, pattern: Lasting<u16[]>): boolean {
  let result: PatternParts;
  try {
    const result2 = intervalWriter.formatter.fallback as PatternParts | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    const code = e.error;
    throw new ThrownUErrorCode(code);
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>, Lasting<u16[]>] = patternPartsPieces(result);
  const before: Lasting<u16[]> = x[0];
  const between: Lasting<u16[]> = x[1];
  const after: Lasting<u16[]> = x[2];
  const x2: [Pinned<Calendar>, Pinned<Calendar>] = intervalWriterInOrder(intervalWriter, result.order >= 0);
  const first = x2[0];
  const second = x2[1];
  intervalWriter.text.add(before);
  intervalWriterFormatDate(intervalWriter, pattern, first);
  intervalWriter.text.add(between);
  intervalWriterFormatDate(intervalWriter, pattern, second);
  intervalWriter.text.add(after);
  return result.order >= 0;
}

/** Like `format_range`, but writes the time range for {0} and the earlier date for {1}. */
export function intervalWriterFormatDatePlusTimeRange(intervalWriter: Pinned<IntervalWriter>, patterns: DatePlusTimeRange): boolean {
  let result: PatternParts;
  try {
    const result2 = patterns.dateTimeFormat as PatternParts | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    const code = e.error;
    throw new ThrownUErrorCode(code);
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>, Lasting<u16[]>] = patternPartsPieces(result);
  const before: Lasting<u16[]> = x[0];
  const between: Lasting<u16[]> = x[1];
  const after: Lasting<u16[]> = x[2];
  intervalWriter.text.add(before);
  let laterDateFirst: boolean;
  if (result.order < 0) {
    laterDateFirst = intervalWriterFormatRange(intervalWriter, patterns.timePattern.all());
    intervalWriter.text.add(between);
    intervalWriterFormatDate(intervalWriter, patterns.datePattern.all(), intervalWriter.from);
  } else {
    intervalWriterFormatDate(intervalWriter, patterns.datePattern.all(), intervalWriter.from);
    intervalWriter.text.add(between);
    laterDateFirst = intervalWriterFormatRange(intervalWriter, patterns.timePattern.all());
  }
  intervalWriter.text.add(after);
  return laterDateFirst;
}

/** Like `format_range`. Returns `None` if a single date is written. ICU4C: dtitvfmt.cpp, DateIntervalFormat::formatImpl */
export function intervalWriterFormat(intervalWriter: Pinned<IntervalWriter>): boolean | null {
  const formatter = intervalWriter.formatter;
  const singlePattern = formatter.dateFormat.pattern;
  const differ = (field: CalendarField): boolean => {
    let x: i32;
    if (field < 24) {
      const value = intervalWriter.from.fields.values[field];
      x = value;
    } else {
      x = 0;
    }
    const x2: i32 = x;
    let x3: i32;
    if (field < 24) {
      const value = intervalWriter.to.fields.values[field];
      x3 = value;
    } else {
      x3 = 0;
    }
    const x32: i32 = x3;
    return x2 !== x32;
  };
  let found: [IntervalField, IntervalPattern] | null = null;
  for (let i = 0; i < 9; i++) {
    const item = INTERVAL_FIELD_ALL_AT_HAND[i];
    const item2: IntervalPattern = formatter.patterns.byField[i];
    let holds: boolean = differ(intervalFieldCalendarField(item));
    if (!holds) {
      let holds2: boolean = item === IntervalField.Month && differ(CalendarField.OrdinalMonth);
      if (holds2) {
        const x: Pinned<Calendar> | null = formatter.dateFormat.calendar.complete;
        const x2: Pinned<Calendar> | null = x !== null ? x : formatter.dateFormat.calendar.timed;
        holds2 = intervalWriter.from.calendarType === (x2 ?? formatter.dateFormat.calendar.base).calendarType;
      }
      holds = holds2 && dtitvfmtFieldsShowsLeapMonth(formatter, item2);
    }
    if (holds) {
      found = [item, item2];
      break;
    }
  }
  const result: [IntervalField, IntervalPattern] | null = found;
  if (result === null) {
    const x = intervalWriterFormatDate(intervalWriter, singlePattern.all(), intervalWriter.from);
    return null;
  }
  const field = result[0];
  const interval: IntervalPattern = result[1];
  let fullPattern: Pinned<Vec<u16>>;
  switch (interval.kind) {
    case IntervalPatternKind.Parts: {
      const pattern = interval.pattern;
      const split = interval.split;
      const laterDateFirst = interval.laterDateFirst;
      const x: [Pinned<Calendar>, Pinned<Calendar>] = intervalWriterInOrder(intervalWriter, laterDateFirst);
      const first = x[0];
      const second = x[1];
      let x2: Lasting<u16[]>;
      if (split <= pattern.length) {
        const value: Lasting<u16[]> = subarray(pattern.room, 0, split);
        x2 = value;
      } else {
        x2 = [];
      }
      const x22: Lasting<u16[]> = x2;
      intervalWriterFormatDate(intervalWriter, x22, first);
      let x3: Lasting<u16[]>;
      if (split <= pattern.length) {
        const value: Lasting<u16[]> = subarray(pattern.room, split, pattern.length);
        x3 = value;
      } else {
        x3 = [];
      }
      const x32: Lasting<u16[]> = x3;
      intervalWriterFormatDate(intervalWriter, x32, second);
      return laterDateFirst;
    }
    case IntervalPatternKind.None: {
      const items = pinned(new PatternItems(singlePattern.all(), false));
      const next = (): [u8, usize, usize] | null => {
        for (;;) {
          const x: SmpdtfmtPatternItem | null = patternItemsNext(items);
          if (x === null) return null;
          const x2 = x as SmpdtfmtPatternItem;
          if (x2.kind === SmpdtfmtPatternItemKind.Field) {
            const letter = x2.first;
            const count = x2.second;
            return [letter, count, singlePattern.length - items.rest.length];
          }
        }
      };
      let found2: boolean = false;
      for (;;) {
        const item = next();
        if (item === null) break;
        const f = (given: [u8, usize, usize]): boolean => {
          const letter = given[0];
          let unit: IntervalField;
          switch (letter) {
            case ch("G"):
            case ch("O"):
            case ch("V"):
            case ch("X"):
            case ch("Z"):
            case ch("g"):
            case ch("l"):
            case ch("v"):
            case ch("x"):
            case ch("z"): {
              unit = IntervalField.Era;
              break;
            }
            case ch("U"):
            case ch("Y"):
            case ch("r"):
            case ch("u"):
            case ch("y"): {
              unit = IntervalField.Year;
              break;
            }
            case ch("D"):
            case ch("L"):
            case ch("M"):
            case ch("Q"):
            case ch("q"):
            case ch("w"): {
              unit = IntervalField.Month;
              break;
            }
            case ch("E"):
            case ch("F"):
            case ch("W"):
            case ch("c"):
            case ch("d"):
            case ch("e"): {
              unit = IntervalField.Date;
              break;
            }
            case ch("A"):
            case ch("a"): {
              unit = IntervalField.AmPm;
              break;
            }
            case ch("H"):
            case ch("K"):
            case ch("h"):
            case ch("k"): {
              unit = IntervalField.Hour;
              break;
            }
            case ch("m"): {
              unit = IntervalField.Minute;
              break;
            }
            case ch("s"): {
              unit = IntervalField.Second;
              break;
            }
            case ch("S"): {
              unit = IntervalField.Millisecond;
              break;
            }
            default: {
              return false;
            }
          }
          const unit2: IntervalField = unit;
          return field <= unit2;
        };
        if (f(item)) {
          found2 = true;
          break;
        }
      }
      if (!found2) {
        const x = intervalWriterFormatDate(intervalWriter, singlePattern.all(), intervalWriter.from);
        return null;
      }
      fullPattern = singlePattern;
      break;
    }
    case IntervalPatternKind.Fallback: {
      const pattern = interval.value;
      fullPattern = pattern;
      break;
    }
  }
  const onSameDay = field >= 4;
  const patterns = formatter.patterns.datePlusTimeRange;
  const x =
    patterns !== null && onSameDay
      ? intervalWriterFormatDatePlusTimeRange(intervalWriter, patterns)
      : intervalWriterFormatRange(intervalWriter, fullPattern.all());
  return x;
}

/** Returns whether both dates are formatted with a month or a weekday. */
export function dtitvfmtFieldsShowsLeapMonth(dtitvfmtFields: Pinned<DtitvfmtFields>, months: IntervalPattern): boolean {
  const shows = (pattern: Lasting<u16[]>): boolean => {
    const items = pinned(new PatternItems(pattern, false));
    const next = (): [u8, usize, usize] | null => {
      for (;;) {
        const x: SmpdtfmtPatternItem | null = patternItemsNext(items);
        if (x === null) return null;
        if (x.kind === SmpdtfmtPatternItemKind.Field) {
          const letter = x.first;
          const count = x.second;
          return [letter, count, pattern.length - items.rest.length];
        }
      }
    };
    let found: boolean = false;
    for (;;) {
      const item = next();
      if (item === null) break;
      const letter = item[0];
      let x: boolean;
      switch (letter) {
        case 77:
        case 76:
        case 69:
        case 99:
        case 101: {
          x = true;
          break;
        }
        default: {
          x = false;
        }
      }
      const x2: boolean = x;
      if (x2) {
        found = true;
        break;
      }
    }
    return found;
  };
  switch (months.kind) {
    case IntervalPatternKind.None: {
      return shows(dtitvfmtFields.dateFormat.pattern.all());
    }
    case IntervalPatternKind.Fallback: {
      const pattern = months.value;
      return shows(pattern.all());
    }
    case IntervalPatternKind.Parts: {
      const pattern = months.pattern;
      const split = months.split;
      let x: Lasting<u16[]>;
      if (split <= pattern.length) {
        const value: Lasting<u16[]> = subarray(pattern.room, 0, split);
        x = value;
      } else {
        x = [];
      }
      const x2: Lasting<u16[]> = x;
      let holds: boolean = shows(x2);
      if (holds) {
        let x3: Lasting<u16[]>;
        if (split <= pattern.length) {
          const value: Lasting<u16[]> = subarray(pattern.room, split, pattern.length);
          x3 = value;
        } else {
          x3 = [];
        }
        holds = shows(x3);
      }
      return holds;
    }
  }
  unreachable();
}

export function dateIntervalFormatCreateInstance(skeleton: Lasting<u16[]>, locale: LocidStorage, zone: TimeZone): Pinned<DtitvfmtFields> {
  const info = dateIntervalInfoForLocale(locale);
  const best = pinned(new BestPatterns(locale, null));
  const dateFormat = pinned(simpleDateFormatWithPattern(pinned(bestPatternsGet(best, skeleton)).all(), locale, zone));
  const skeleton2: CowU16s =
    skeleton.length === 0
      ? { kind: CowU16sKind.Owned, value: pinned(getSkeleton(dateFormat.pattern.all())) }
      : { kind: CowU16sKind.Borrowed, value: skeleton };
  const x2 = skeleton2 as CowU16s;
  let x: Lasting<u16[]>;
  if (x2.kind === CowU16sKind.Borrowed) {
    const it: Lasting<u16[]> = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it.all();
  }
  const builder = pinned(new IntervalPatternsBuilder(info, best, x, intervalPatternsDefault()));
  intervalPatternsBuilderInitialize(builder);
  const x3 = builder.patterns;
  let result: PatternParts | ThrownUErrorCode;
  try {
    result = newPatternParts(info.fallbackPattern.all());
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return pinned(new DtitvfmtFields(dateFormat.moved(), x3.moved(), result));
}

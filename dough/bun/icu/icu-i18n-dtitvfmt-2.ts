// Made by tools/from-rust/bun.sh.
import { bitOf, ch, load16, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, filled, pinned, vecCopied } from "../rust/vec.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { DATE_TIME, DTITVFMT_QUOTE } from "./constants.ts";
import { U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { BestPatterns } from "./records.ts";
import { CowU16sKind, DatePlusTimeRange } from "./records-2.ts";
import type { CowU16s } from "./records-2.ts";
import { IntervalField, IntervalPatternKind, IntervalPatterns, IntervalPatternsBuilder } from "./records-4.ts";
import type { IntervalPattern } from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { PatternItems, PatternParts } from "./records-8.ts";
import { SkeletonDifference, SmpdtfmtPatternItemKind, SplitU16Fn } from "./records-9.ts";
import type { SmpdtfmtPatternItem } from "./records-9.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_CALENDAR, BYTES_DATETIMEPATTERNS, BYTES_GREGORIAN } from "./literals.ts";
import { INITIALIZE_TABLE } from "./tables-2.ts";
import { DTITVFMT_DATE_FIELDS } from "./tables-3.ts";
import { BYTES_VIEW_EMPTY_U162 } from "./tables-6.ts";
import { hashtableGet_BytesViewU162s7 } from "./icu-common-uhash.ts";
import { tryConcat_U16 } from "./model-bun-icu-common.ts";
import { dateIntervalInfoBestSkeleton } from "./icu-i18n-dtitvinf.ts";
import { localeGetBaseName } from "./icu-common-locid.ts";
import { newPatternParts } from "./icu-common-simpleformatter.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByIndex,
} from "./icu-common-uresbund-3.ts";
import { patternItemsNext } from "./icu-i18n-smpdtfmt.ts";
import { bestPatternsGet, intervalPatternDefault, skeletonPartsOf } from "./icu-i18n-dtitvfmt.ts";
import {
  intervalPatternsBuilderConcatSingleDateToTimeIntervals,
  intervalPatternsBuilderSetAdjustedPattern,
  intervalPatternsBuilderSetTimePatterns,
} from "./icu-i18n-dtitvfmt-3.ts";
import { trySplice_U16 } from "./icu-common-memory.ts";
import { splitNext_U16Fn } from "./model-core-slice.ts";

/** Replaces the day period and the hour, which follows it, with the locale's hour letter and a day period for h and K. */
export function normalizeHour(skeleton: Lasting<u16[]>, best: Pinned<BestPatterns>): CowU16s {
  const isHour = (given: u16): boolean => {
    const x = given <= 255 ? given : 0;
    switch (x) {
      case 106:
      case 74:
      case 67:
      case 104:
      case 72:
      case 107:
      case 75: {
        return true;
      }
      default: {
        return false;
      }
    }
  };
  const isDayPeriod = (given: u16): boolean => {
    const x = given <= 255 ? given : 0;
    if (x === 97 || x === 98 || x === 66) return true;
    return false;
  };
  let count = 0;
  for (const item of skeleton) {
    if (!(!isHour(item) && !isDayPeriod(item))) break;
    count++;
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>] =
    count <= skeleton.length ? [subarray(skeleton, 0, count), subarray(skeleton, count)] : [[], []];
  const before: Lasting<u16[]> = x[0];
  const rest: Lasting<u16[]> = x[1];
  let count2 = 0;
  for (const item of rest) {
    if (!isDayPeriod(item)) break;
    count2++;
  }
  const x2: [Lasting<u16[]>, Lasting<u16[]>] = count2 <= rest.length ? [subarray(rest, 0, count2), subarray(rest, count2)] : [[], []];
  const dayPeriod: Lasting<u16[]> = x2[0];
  const rest2: Lasting<u16[]> = x2[1];
  let count3 = 0;
  for (const item of rest2) {
    if (!isHour(item)) break;
    count3++;
  }
  const x3: [Lasting<u16[]>, Lasting<u16[]>] = count3 <= rest2.length ? [subarray(rest2, 0, count3), subarray(rest2, count3)] : [[], []];
  const hour: Lasting<u16[]> = x3[0];
  const after: Lasting<u16[]> = x3[1];
  if (after.some(x4 => isHour(x4) || isDayPeriod(x4))) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  if (!(hour.length > 0)) {
    return { kind: CowU16sKind.Borrowed, value: skeleton };
  }
  const requested = hour[0];
  let result: Pinned<Vec<u16>>;
  try {
    result = pinned(bestPatternsGet(best, [requested]));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = pinned(new Vec<u16>());
  }
  const result2: Pinned<Vec<u16>> = result;
  const all: Lasting<u16[]> = result2.all();
  let count4 = 0;
  for (const item of all) {
    if (item !== DTITVFMT_QUOTE) continue;
    count4++;
  }
  const isUnquoted = (given: u8): boolean => {
    let iterator: Pinned<SplitU16Fn> = pinned(new SplitU16Fn(result2.all(), (given2: u16): boolean => given2 === DTITVFMT_QUOTE, false));
    let found: boolean = false;
    let count5 = 0;
    for (;;) {
      const next: Lasting<u16[]> | null = splitNext_U16Fn(iterator);
      if (next === null) break;
      const i = count5++;
      if ((i % 2 === 0 || i === count4) && next.includes(given)) {
        found = true;
        break;
      }
    }
    return found;
  };
  const all2 = "hKk";
  let found: u8 | null = null;
  for (let i = 0; i < 3; i++) {
    const item = all2.charCodeAt(i);
    if (isUnquoted(item)) {
      found = item;
      break;
    }
  }
  const result3: u8 | null = found;
  const hourLetter = result3 ?? ch("H");
  const all3 = "bB";
  let found2: u8 | null = null;
  for (let i = 0; i < 2; i++) {
    const item = all3.charCodeAt(i);
    if (isUnquoted(item)) {
      found2 = item;
      break;
    }
  }
  const result4: u8 | null = found2;
  const shownDayPeriod: u16 | null = result4 !== null ? result4 : null;
  const dayPeriodLetter: u16 | null = shownDayPeriod !== null ? shownDayPeriod : dayPeriod.length > 0 ? dayPeriod[0] : null;
  const x4 = Math.max(dayPeriod.length, hour.length);
  const length = hourLetter === ch("H") || hourLetter === ch("k") ? 1 : x4 >= 5 ? 6 : x4 >= 3 ? 4 : 2;
  const hourAndDayPeriod: Lasting<u16[]> = filled<u16>(6, dayPeriodLetter !== null ? dayPeriodLetter : 97);
  hourAndDayPeriod[0] = hourLetter as u16;
  let x5: Lasting<u16[]>;
  if (length <= 6) {
    const value: Lasting<u16[]> = subarray(hourAndDayPeriod, 0, length);
    x5 = value;
  } else {
    x5 = [];
  }
  const x6 = pinned(tryConcat_U16([before, x5, after]));
  return { kind: CowU16sKind.Owned, value: x6 };
}

/** Loads the Gregorian pattern that combines a date and a time. `None` if it is not a string of 3 or more units. */
export function loadDateTimeFormat(locale: LocidStorage): Pinned<Vec<u16>> | null {
  const x2: Bytes = localeGetBaseName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const x = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  const x3 = pinned(uResourceBundleGetByKey(x, BYTES_CALENDAR));
  const x4 = pinned(uResourceBundleGetByKeyWithFallback(x3, BYTES_GREGORIAN));
  const x5 = pinned(uResourceBundleGetByKeyWithFallback(x4, BYTES_DATETIMEPATTERNS));
  const x6: Bytes | null = uResourceBundleGetDataStringByIndex(x5, DATE_TIME);
  let x7: Bytes | null;
  if (x6 !== null) {
    const to = Math.trunc(x6.length / 2);
    let x8: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x6.subarray(0, to2 * 2);
      x8 = units;
    } else {
      x8 = listed([]);
    }
    x7 = Math.trunc(x8.length / 2) >= 3 ? x6 : null;
  } else {
    x7 = null;
  }
  let x8: Pinned<Vec<u16>> | null;
  if (x7 !== null) {
    const to = Math.trunc(x7.length / 2);
    let x9: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x7.subarray(0, to2 * 2);
      x9 = units;
    } else {
      x9 = listed([]);
    }
    const to2 = Math.trunc(x9.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(0 + to2);
    for (let i = 0; i < to2; i++) {
      all.push(load16(x9, i * 2));
    }
    x8 = all;
  } else {
    x8 = null;
  }
  return x8;
}

export function intervalPatternsDefault(): IntervalPatterns {
  "use inline";
  return new IntervalPatterns(
    [
      intervalPatternDefault(),
      intervalPatternDefault(),
      intervalPatternDefault(),
      intervalPatternDefault(),
      intervalPatternDefault(),
      intervalPatternDefault(),
      intervalPatternDefault(),
      intervalPatternDefault(),
      intervalPatternDefault(),
    ],
    null,
  );
}

export function intervalPatternsBuilderInitialize(intervalPatternsBuilder: Pinned<IntervalPatternsBuilder>): void {
  const best = intervalPatternsBuilder.best;
  const x2 = normalizeHour(intervalPatternsBuilder.skeleton, best);
  let x: Lasting<u16[]>;
  if (x2.kind === CowU16sKind.Borrowed) {
    const it: Lasting<u16[]> = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it.all();
  }
  const parts = skeletonPartsOf(x);
  const difference: SkeletonDifference | null = intervalPatternsBuilderSetSeparateDateTimePatterns(
    intervalPatternsBuilder,
    parts.normalizedDate.all(),
    parts.normalizedTime.all(),
  );
  if (parts.time.length === 0) return;
  if (parts.date.length === 0) {
    const all: Lasting<u16[]> = ["yMd".charCodeAt(0), "yMd".charCodeAt(1), "yMd".charCodeAt(2)];
    let result: true | ThrownUErrorCode;
    try {
      trySplice_U16(parts.time, 0, saturatingAddUsize(0, 0), all);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const pattern = pinned(bestPatternsGet(best, parts.time.all()));
    for (const field of INITIALIZE_TABLE) {
      const pattern2 = pinned(vecCopied<u16>(pattern.all()));
      const value: IntervalPattern =
        pattern2.length === 0 ? { kind: IntervalPatternKind.None } : { kind: IntervalPatternKind.Fallback, value: pattern2 };
      if (field < 9) intervalPatternsBuilder.patterns.byField[field] = value;
    }
    const all2: Lasting<u16[]> = [71];
    let result2: true | ThrownUErrorCode;
    try {
      trySplice_U16(parts.time, 0, saturatingAddUsize(0, 0), all2);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    intervalPatternsBuilderSetFallbackPattern(intervalPatternsBuilder, IntervalField.Era, parts.time.all());
    return;
  }
  const format: Pinned<Vec<u16>> | null = loadDateTimeFormat(best.locale);
  if (difference === null) return;
  if (!((difference as SkeletonDifference) === SkeletonDifference.Fields)) {
    const skeleton = pinned(vecCopied<u16>(intervalPatternsBuilder.skeleton));
    const all: Lasting<[IntervalField, u8][]> = [
      DTITVFMT_DATE_FIELDS[0],
      DTITVFMT_DATE_FIELDS[1],
      DTITVFMT_DATE_FIELDS[2],
      DTITVFMT_DATE_FIELDS[3],
    ];
    for (const item of all) {
      const field = item[0];
      const letter = item[1];
      if (!parts.date.all().includes(letter)) {
        const all2: Lasting<u16[]> = [letter];
        let result: true | ThrownUErrorCode;
        try {
          trySplice_U16(skeleton, 0, saturatingAddUsize(0, 0), all2);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        intervalPatternsBuilderSetFallbackPattern(intervalPatternsBuilder, field, skeleton.all());
      }
    }
    if (format !== null)
      intervalPatternsBuilderConcatSingleDateToTimeIntervals(
        intervalPatternsBuilder,
        format.all(),
        pinned(bestPatternsGet(best, parts.date.all())).all(),
      );
  }
  let x3: DatePlusTimeRange | null;
  if (format !== null) {
    let result: Pinned<Vec<u16>>;
    try {
      result = pinned(bestPatternsGet(best, parts.normalizedDate.all()));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = pinned(new Vec<u16>());
    }
    let result2: Pinned<Vec<u16>>;
    try {
      result2 = pinned(bestPatternsGet(best, parts.normalizedTime.all()));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = pinned(new Vec<u16>());
    }
    let result3: PatternParts | ThrownUErrorCode;
    try {
      result3 = newPatternParts(format.all());
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    x3 = new DatePlusTimeRange(result, result2, result3);
  } else {
    x3 = null;
  }
  intervalPatternsBuilder.patterns.datePlusTimeRange = x3 as DatePlusTimeRange | null;
}

export function intervalPatternsBuilderSetFallbackPattern(
  intervalPatternsBuilder: Pinned<IntervalPatternsBuilder>,
  field: IntervalField,
  skeleton: Lasting<u16[]>,
): void {
  "use inline";
  const pattern = pinned(bestPatternsGet(intervalPatternsBuilder.best, skeleton));
  const value: IntervalPattern =
    pattern.length === 0 ? { kind: IntervalPatternKind.None } : { kind: IntervalPatternKind.Fallback, value: pattern };
  if (field < 9) intervalPatternsBuilder.patterns.byField[field] = value;
}

/** Returns the difference between the closest skeleton of the data and `time`, or `date` if `time` is empty. */
export function intervalPatternsBuilderSetSeparateDateTimePatterns(
  intervalPatternsBuilder: Pinned<IntervalPatternsBuilder>,
  date: Lasting<u16[]>,
  time: Lasting<u16[]>,
): SkeletonDifference | null {
  const skeleton: Lasting<u16[]> = time.length === 0 ? date : time;
  const x: [Lasting<u16[]>, SkeletonDifference] | null = dateIntervalInfoBestSkeleton(intervalPatternsBuilder.info, skeleton);
  if (x === null) return null;
  const bestSkeleton: Lasting<u16[]> = x[0];
  const difference = x[1];
  if (!(difference === SkeletonDifference.Fields)) {
    if (time.length === 0) {
      intervalPatternsBuilderSetDatePatterns(intervalPatternsBuilder, skeleton, bestSkeleton, difference);
    } else {
      intervalPatternsBuilderSetTimePatterns(intervalPatternsBuilder, skeleton, bestSkeleton);
    }
  }
  return difference;
}

export function intervalPatternsBuilderSetDatePatterns(
  intervalPatternsBuilder: Pinned<IntervalPatternsBuilder>,
  skeleton: Lasting<u16[]>,
  bestSkeleton: Lasting<u16[]>,
  difference: SkeletonDifference,
): void {
  const info = intervalPatternsBuilder.info;
  const skeleton2 = pinned(vecCopied<u16>(skeleton));
  const best = pinned(vecCopied<u16>(bestSkeleton));
  let prefix: usize = 0 as usize;
  let extended: boolean = false as boolean;
  const all: Lasting<[IntervalField, u8][]> = [
    DTITVFMT_DATE_FIELDS[0],
    DTITVFMT_DATE_FIELDS[1],
    DTITVFMT_DATE_FIELDS[2],
    DTITVFMT_DATE_FIELDS[3],
  ];
  for (const item of all) {
    const field = item[0];
    const letter = item[1];
    let x: Lasting<u16[]>;
    if (prefix <= best.length) {
      const value: Lasting<u16[]> = subarray(best.room, prefix, best.length);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    const x3: Lasting<Bytes[]> | null = hashtableGet_BytesViewU162s7(info.patterns, x2);
    let x4: Bytes;
    if (x3 !== null) {
      let x5: Bytes;
      if (field < 7) {
        const value: Bytes = x3[field];
        x5 = value;
      } else {
        x5 = listed([]);
      }
      const x52: Bytes = x5;
      x4 = x52;
    } else {
      x4 = BYTES_VIEW_EMPTY_U162;
    }
    const x42: Bytes = x4;
    let pattern: Bytes = x42;
    let extendedMatch: [Lasting<u16[]>, SkeletonDifference] | null = null as [Lasting<u16[]>, SkeletonDifference] | null;
    if (Math.trunc(pattern.length / 2) === 0) {
      let x5: Lasting<u16[]>;
      if (prefix <= best.length) {
        const value: Lasting<u16[]> = subarray(best.room, prefix, best.length);
        x5 = value;
      } else {
        x5 = [];
      }
      const x52: Lasting<u16[]> = x5;
      const items = pinned(new PatternItems(x52, false));
      const next = (): [u8, usize, usize] | null => {
        for (;;) {
          const x6: SmpdtfmtPatternItem | null = patternItemsNext(items);
          if (x6 === null) return null;
          if (x6.kind === SmpdtfmtPatternItemKind.Field) {
            const letter2 = x6.first;
            const count = x6.second;
            return [letter2, count, x52.length - items.rest.length];
          }
        }
      };
      let found: boolean = false;
      for (;;) {
        const item2 = next();
        if (item2 === null) break;
        const f = (given: [u8, usize, usize]): boolean => {
          const letter2 = given[0];
          let unit: IntervalField;
          switch (letter2) {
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
        if (f(item2)) {
          found = true;
          break;
        }
      }
      if (!found) continue;
      const all2: Lasting<u16[]> = [letter];
      let result: true | ThrownUErrorCode;
      try {
        trySplice_U16(skeleton2, 0, saturatingAddUsize(0, prefix), all2);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const all3: Lasting<u16[]> = [letter];
      let result2: true | ThrownUErrorCode;
      try {
        trySplice_U16(best, 0, saturatingAddUsize(0, prefix), all3);
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      prefix = bitOf(!extended);
      const x6: Lasting<Bytes[]> | null = hashtableGet_BytesViewU162s7(info.patterns, best.all());
      let x7: Bytes;
      if (x6 !== null) {
        let x8: Bytes;
        if (field < 7) {
          const value: Bytes = x6[field];
          x8 = value;
        } else {
          x8 = listed([]);
        }
        x7 = x8;
      } else {
        x7 = BYTES_VIEW_EMPTY_U162;
      }
      pattern = x7;
      if (Math.trunc(pattern.length / 2) === 0 && difference === SkeletonDifference.None) {
        const x8: [Lasting<u16[]>, SkeletonDifference] | null = dateIntervalInfoBestSkeleton(info, best.all());
        extendedMatch = x8 !== null && x8[1] !== SkeletonDifference.Fields ? x8 : null;
        const x9: [Lasting<u16[]>, SkeletonDifference] | null = extendedMatch;
        let x10: Bytes;
        if (x9 !== null) {
          const x11: Lasting<Bytes[]> | null = hashtableGet_BytesViewU162s7(info.patterns, x9[0]);
          let x12: Bytes;
          if (x11 !== null) {
            let x13: Bytes;
            if (field < 7) {
              const value: Bytes = x11[field];
              x13 = value;
            } else {
              x13 = listed([]);
            }
            x12 = x13;
          } else {
            x12 = BYTES_VIEW_EMPTY_U162;
          }
          x10 = x12;
        } else {
          x10 = pattern;
        }
        pattern = x10;
      }
    }
    if (Math.trunc(pattern.length / 2) === 0) continue;
    const x5: [Lasting<u16[]>, SkeletonDifference] | null = extendedMatch;
    let x6: Lasting<u16[]>;
    if (x5 !== null) {
      x6 = x5[0];
    } else {
      let x7: Lasting<u16[]>;
      if (prefix <= best.length) {
        const value: Lasting<u16[]> = subarray(best.room, prefix, best.length);
        x7 = value;
      } else {
        x7 = [];
      }
      x6 = x7;
    }
    let x7: Lasting<u16[]>;
    if (prefix <= skeleton2.length) {
      const value: Lasting<u16[]> = subarray(skeleton2.room, prefix, skeleton2.length);
      x7 = value;
    } else {
      x7 = [];
    }
    intervalPatternsBuilderSetAdjustedPattern(intervalPatternsBuilder, field, x7, x6, pattern);
    if (field === IntervalField.Month) {
      const next = prefix === 1;
      prefix = 0 as usize;
      extended = next;
    }
  }
}

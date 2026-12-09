// Made by tools/from-rust/bun.sh.
import { bitOf } from "dough";
import { bytesOf, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, isSameList, pinned, vecOf } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { boxed } from "../rust/pointers.ts";
import { bytesIn, ofBytes, ofUnits, unitsIn } from "../rust/icu.ts";
import { CACHE_SIZE } from "./constants.ts";
import { STRING_LIMIT, UBRK_DONE } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_MILLIS_PER_SECOND } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { BreakIterator, Breaks, Calendar } from "./records.ts";
import { CalendarNames, DateRuleType, DateTimeRule } from "./records-2.ts";
import { FinalZone } from "./records-3.ts";
import { History, KeywordValues } from "./records-4.ts";
import { LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { RuleBasedBreakIterator, SmallChars } from "./records-9.ts";
import { TZEnumeration, TimeRuleType, TimeZoneKind, UKeywordsContext, UResourceBundle } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode, Zone, ZoneIdKind } from "./records-11.ts";
import type { ZoneId } from "./records-11.ts";
import { BYTES_SENTENCE, BYTES_SS, BYTES_WORD } from "./literals-2.ts";
import { BYTES_ZONES } from "./literals-3.ts";
import { COLLATIONS, OFFSET_ZONE_MAPPINGS, U_ICUDATA_COLL, ZONEINFO } from "./tables-3.ts";
import { UNKNOWN_ZONE_ID } from "./tables-5.ts";
import { ALL, BOGUS, CANONICAL, ZONES } from "./tables-6.ts";
import {
  CalendarNamesAsStringEnumeration,
  KeywordValuesAsStringEnumeration,
  SmallCharsAsTextSink,
  TZEnumerationAsStringEnumeration,
} from "./behind.ts";
import { UKeywordsContextAsStringEnumeration } from "./behind-2.ts";
import {
  breakCacheNext,
  breakCachePrevious,
  breakCacheReset,
  breakCacheSeekOrPopulate,
  checkpointsDefault,
} from "./icu-common-rbbi-cache.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { undefined_VecU8UErrorCodeFn } from "./model-bun-icu-common.ts";
import { breakIteratorBuildInstance, breakIteratorSkipExceptions, breakIteratorTryClone } from "./icu-common-brkiter.ts";
import { keywordValuesForLocale } from "./icu-i18n-ucol-res-2.ts";
import { onceBoxInitialize_UResourceBundleFn } from "./icu-common-umutex.ts";
import { historyOffsetsAfter, historySeconds, newFinalZone, newHistory } from "./icu-i18n-olsontz.ts";
import { ruleBasedBreakIteratorFollowing } from "./icu-common-rbbi.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { loadAbbreviations, newExceptions } from "./icu-common-filteredbrk.ts";
import { getCanonicalCldrId, getIanaId } from "./icu-i18n-zonemeta.ts";
import { rbbiDataRuleStatus } from "./icu-common-rbbidata.ts";
import { localeGetName, localeInit } from "./icu-common-locid.ts";
import {
  createSystemTimeZone,
  customId,
  timezoneFindName,
  tzEnumerationCached,
  tzEnumerationInRegion,
  zoneIdDeref,
} from "./icu-i18n-timezone.ts";
import { parseCustomId, timeZoneGetCanonicalId } from "./icu-i18n-timezone-2.ts";
import { icuListed } from "./model-icu.ts";
import { displayName } from "./icu-i18n-tzfmt-2.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByIndex, uResourceBundleGetByKey, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { uresGetKeywordValues } from "./icu-common-uresbund-5.ts";
import { resourceValueGetInt } from "./icu-common-uresdata-2.ts";
import { slicesEqual_U16 } from "./icu-common-slice-ext.ts";
import { calendarTypeKeywordValuesForLocale } from "./icu-i18n-calendar.ts";
import { calendarDayOfWeekType, calendarForLocale } from "./icu-i18n-calendar-2.ts";

export function allCollations(): string | null {
  "use gate";
  let result: Pinned<UKeywordsContext> | null;
  try {
    result = pinned(uresGetKeywordValues(U_ICUDATA_COLL, COLLATIONS));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return icuListed(new UKeywordsContextAsStringEnumeration(result));
}

export function collationsOf(id: string): string | null {
  "use gate";
  let result: Pinned<KeywordValues> | null;
  try {
    result = pinned(keywordValuesForLocale(bytesIn(id)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return icuListed(new KeywordValuesAsStringEnumeration(result));
}

export function openBreaks(id: string, ofWords: boolean): Pinned<BreakIterator> | null {
  "use gate";
  const localeId2: Bytes = bytesIn(id);
  let x: LocidStorage;
  if (localeId2.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  const x2: LocidStorage = x;
  let result: Pinned<BreakIterator> | null;
  try {
    let x3: Pinned<BreakIterator>;
    if (ofWords) {
      x3 = pinned(breakIteratorBuildInstance(x2, BYTES_WORD));
    } else {
      const result2 = pinned(breakIteratorBuildInstance(x2, BYTES_SENTENCE));
      let result3: Pinned<Buf> | ThrownUErrorCode;
      try {
        result3 = pinned(
          undefined_VecU8UErrorCodeFn((): Pinned<Buf> => {
            const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
            const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
            ulocimpGetKeywordValueTo(localeGetName(x2), BYTES_SS, sink);
            let x5: Pinned<Buf>;
            if (chars2.len <= 64) {
              x5 = pinned(Buf.of(chars2.inline.subarray(0, chars2.len)));
            } else {
              const result4 = chars2.heap;
              if (result4 instanceof ThrownUErrorCode) throw result4;
              x5 = result4;
            }
            const x52: Pinned<Buf> = x5;
            return x52;
          }),
        );
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      if (!(result3 instanceof ThrownUErrorCode) && isText(result3.bytes(), "standard")) {
        let result4: Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
        try {
          result4 = pinned(loadAbbreviations(x2));
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result4 = e;
        }
        if (!(result4 instanceof ThrownUErrorCode)) {
          const abbreviations = result4 as Pinned<Vec<Pinned<Vec<u16>>>>;
          result2.exceptions = pinned(newExceptions(abbreviations));
        }
      }
      x3 = result2;
    }
    const x32: Pinned<BreakIterator> = x3;
    result = x32;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

export function breaksIn(of: Pinned<BreakIterator>, text: string): Pinned<Breaks> | null {
  "use gate";
  let result: Pinned<BreakIterator> | null;
  try {
    result = pinned(breakIteratorTryClone(of));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const it = result;
  breakCacheReset(it.rules.breakCache, 0, 0);
  it.rules.breakCache.checkpoints.become(checkpointsDefault());
  it.rules.segmenter.dictionaryCache.breaks.length = 0;
  return pinned(new Breaks(it.moved(), unitsIn(text)));
}

export function breaksAgain(of: Pinned<Breaks>): Pinned<Breaks> | null {
  "use gate";
  let result: Pinned<BreakIterator> | null;
  try {
    result = pinned(breakIteratorTryClone(of.it));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const it = result;
  breakCacheSeekOrPopulate(it.rules.breakCache, it.rules.segmenter, of.text, 0);
  return pinned(new Breaks(it.moved(), of.text));
}

export function nextBreak(of: Pinned<Breaks>): i32 {
  "use gate";
  const n = breakCacheNext(of.it.rules.breakCache, of.it.rules.segmenter, of.text) ?? UBRK_DONE;
  return breakIteratorSkipExceptions(of.it, of.text, n, (a: Pinned<RuleBasedBreakIterator>, b: Lasting<u16[]>): i32 => {
    return breakCacheNext(a.breakCache, a.segmenter, b) ?? UBRK_DONE;
  });
}

export function previousBreak(of: Pinned<Breaks>): i32 {
  "use gate";
  const n = breakCachePrevious(of.it.rules.breakCache, of.it.rules.segmenter, of.text) ?? UBRK_DONE;
  return breakIteratorSkipExceptions(of.it, of.text, n, (a: Pinned<RuleBasedBreakIterator>, b: Lasting<u16[]>): i32 => {
    return breakCachePrevious(a.breakCache, a.segmenter, b) ?? UBRK_DONE;
  });
}

export function breakAfter(of: Pinned<Breaks>, offset: i32): i32 {
  "use gate";
  const n = ruleBasedBreakIteratorFollowing(of.it.rules, of.text, offset);
  return breakIteratorSkipExceptions(of.it, of.text, n, (a: Pinned<RuleBasedBreakIterator>, b: Lasting<u16[]>): i32 => {
    return breakCacheNext(a.breakCache, a.segmenter, b) ?? UBRK_DONE;
  });
}

export function statusOfBreak(of: Pinned<Breaks>): i32 {
  "use gate";
  const x2 = of.it.exceptions;
  let x: i32;
  if (x2 !== null) {
    x = 0;
  } else {
    const at = of.it.rules.breakCache.bufIdx & (CACHE_SIZE - 1);
    let x3: u16;
    if (at < 128) {
      const value = of.it.rules.breakCache.statuses[at];
      x3 = value;
    } else {
      x3 = 0;
    }
    x = rbbiDataRuleStatus(of.it.rules.segmenter.data, x3);
  }
  return x;
}

export function calendarsOf(id: string, areCommon: boolean): string | null {
  "use gate";
  let result: CalendarNames | null;
  try {
    result = calendarTypeKeywordValuesForLocale(bytesIn(id), areCommon);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return icuListed(new CalendarNamesAsStringEnumeration(boxed<CalendarNames>(result)));
}

/** The first day, then the kind of each, from Sunday on */
export function weekOf(id: string): Pinned<Vec<i32>> | null {
  "use gate";
  let result: Pinned<Calendar> | null;
  try {
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    result = pinned(calendarForLocale(null, x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const it = result;
  const all: Lasting<i32[]> = [it.week.firstDayOfWeek];
  const all2 = pinned(new Vec<i32>());
  all2.add(all);
  for (let i = 1; i < 8; i++) {
    all2.push(calendarDayOfWeekType(it, i));
  }
  return all2;
}

export function allZones(): string | null {
  "use gate";
  let result: Pinned<TZEnumeration> | null;
  try {
    result = pinned(tzEnumerationCached(ALL, (given: Lasting<u16[]>): boolean => true));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return icuListed(new TZEnumerationAsStringEnumeration(result));
}

export function canonicalZones(region: string | null): string | null {
  "use gate";
  let result: Pinned<TZEnumeration> | null;
  try {
    result = pinned(tzEnumerationCached(CANONICAL, (id: Lasting<u16[]>): boolean => slicesEqual_U16(getCanonicalCldrId(id), id)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const zones = result;
  let x: Pinned<TZEnumeration>;
  if (region !== null) {
    let result2: Pinned<TZEnumeration> | null;
    try {
      result2 = pinned(tzEnumerationInRegion(zones, bytesIn(region)));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (result2 === null) return null;
    x = result2;
  } else {
    x = zones;
  }
  return icuListed(new TZEnumerationAsStringEnumeration(x));
}

export function canonicalZone(id: string): string | null {
  "use gate";
  let result: ZoneId | null;
  try {
    result = timeZoneGetCanonicalId(unitsIn(id));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return ofUnits(zoneIdDeref(result));
}

export function ianaZone(id: string): string | null {
  "use gate";
  let result: ZoneId | null;
  try {
    const all: Lasting<u16[]> = unitsIn(id);
    if (isSameList<u16>(all, UNKNOWN_ZONE_ID, (x, y) => x === y)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    result = getIanaId(all);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return ofUnits(zoneIdDeref(result));
}

export function nameOfZone(of: string, isDaylight: boolean, id: string): string {
  "use gate";
  const all: Lasting<u16[]> = unitsIn(of);
  const custom = (given: [boolean, i32]): TimeZone => {
    const isNegative = given[0];
    const seconds = given[1];
    return {
      kind: TimeZoneKind.Fixed,
      id: customId(isNegative, seconds),
      rawOffset: Math.imul(isNegative ? 0 - seconds : seconds, U_MILLIS_PER_SECOND) | 0,
    };
  };
  let result: TimeZone;
  try {
    const x = pinned(createSystemTimeZone(all));
    result = { kind: TimeZoneKind.Olson, value: x };
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    const x: [boolean, i32] | null = parseCustomId(all);
    result = x !== null ? custom(x) : { kind: TimeZoneKind.Fixed, id: { kind: ZoneIdKind.Static, value: UNKNOWN_ZONE_ID }, rawOffset: 0 };
  }
  const localeId2: Bytes = bytesIn(id);
  let x: LocidStorage;
  if (localeId2.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  return ofUnits(pinned(displayName(result, isDaylight, x)).all());
}

/**
 * How many periods there are, and the start, the offset and the part of it for the summer of each. What holds in the last is a rule
 * if there follow the savings, and for its two changes the month, the day, the day of the week, whether to look back, and the time.
 */
export function factsOfZone(id: string): Pinned<Vec<number>> | null {
  "use gate";
  let result: Pinned<UResourceBundle> | null;
  try {
    let result2: Pinned<UResourceBundle> | null;
    try {
      const all: Lasting<Bytes[]> = [BYTES_ZONES];
      const x: Pinned<UResourceBundle> | null = ZONES.value;
      result2 =
        x !== null
          ? x
          : onceBoxInitialize_UResourceBundleFn(ZONES, (): Pinned<UResourceBundle> => {
              const x3 = entryOpenDirect(null, ZONEINFO);
              const top = pinned(uResourceBundleRoot(x3, x3));
              let sum: Pinned<UResourceBundle> = top;
              for (const item of [BYTES_ZONES] as const) {
                sum = pinned(uResourceBundleGetByKey(sum, item));
              }
              return sum;
            });
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (result2 === null) return null;
    let result3: [usize, Bytes] | null;
    try {
      result3 = timezoneFindName(unitsIn(id));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = null;
    }
    if (result3 === null) return null;
    result = pinned(uResourceBundleGetByIndex(result2, result3[0]));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  let zone: Pinned<UResourceBundle> = result;
  let result2: i32 | ThrownUErrorCode;
  try {
    result2 = resourceValueGetInt(zone.resource);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  if (!(result2 instanceof ThrownUErrorCode)) {
    const link = result2 as i32;
    let result3: Pinned<UResourceBundle> | null;
    try {
      let result4: Pinned<UResourceBundle> | null;
      try {
        const all: Lasting<Bytes[]> = [BYTES_ZONES];
        const x: Pinned<UResourceBundle> | null = ZONES.value;
        result4 =
          x !== null
            ? x
            : onceBoxInitialize_UResourceBundleFn(ZONES, (): Pinned<UResourceBundle> => {
                const x3 = entryOpenDirect(null, ZONEINFO);
                const top = pinned(uResourceBundleRoot(x3, x3));
                let sum: Pinned<UResourceBundle> = top;
                for (const item of [BYTES_ZONES] as const) {
                  sum = pinned(uResourceBundleGetByKey(sum, item));
                }
                return sum;
              });
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result4 = null;
      }
      if (result4 === null) return null;
      result3 = pinned(uResourceBundleGetByIndex(result4, usizeOfInt(link)));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = null;
    }
    if (result3 === null) return null;
    zone = result3;
  }
  let result3: Pinned<History> | null;
  try {
    result3 = pinned(newHistory(zone));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = null;
  }
  if (result3 === null) return null;
  let result4: FinalZone | null | undefined;
  try {
    result4 = newFinalZone(zone);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result4 = undefined;
  }
  if (result4 === undefined) return null;
  const history = result3 as Pinned<History>;
  const last: FinalZone | null = result4 as FinalZone | null;
  const all = pinned(vecOf<number>([(history.typeMap.length + 1 + bitOf(last !== null)) as number]));
  const end = history.typeMap.length + 1;
  for (let passed = 0; passed < end; passed++) {
    const x: [i32, i32] = historyOffsetsAfter(history, passed);
    const raw = x[0];
    const savings = x[1];
    const start: number = passed === 0 ? -9007199254740991 : Number(historySeconds(history, passed - 1)) * (U_MILLIS_PER_SECOND as number);
    all.pushAll(start, (((raw + savings) | 0) as number) * 1000, savings as number);
  }
  if (last === null) return all;
  const rules = last.rules;
  const start = last.start;
  all.pushAll(start, rules.rawOffset as number, 0);
  const x = rules.startAndEnd;
  if (x === null) return all;
  const from = x[0];
  const to = x[1];
  all.push(rules.dstSavings as number);
  const all2: Lasting<[DateTimeRule, i32][]> = [
    [from, 0],
    [to, rules.dstSavings],
  ];
  for (const item of all2) {
    const rule = item[0];
    const savings = item[1];
    const month = rule.month;
    const day = rule.day;
    let month2: i32;
    let day2: i32;
    let looksBack: i32;
    const x2 = rule.dateType;
    switch (x2) {
      case DateRuleType.Dow: {
        if (day > 0) {
          month2 = month;
          day2 = ((Math.imul(7, day) | 0) - 6) | 0;
          looksBack = 0;
          break;
        }
        month2 = (month + 1) | 0;
        day2 = ((Math.imul(7, day) | 0) + 7) | 0;
        looksBack = 1;
        break;
      }
      case DateRuleType.DowLeqDom: {
        month2 = month;
        day2 = day;
        looksBack = 1;
        break;
      }
      default: {
        month2 = month;
        day2 = day;
        looksBack = 0;
      }
    }
    const x3 = rule.timeType;
    let time: i32;
    switch (x3) {
      case TimeRuleType.Wall: {
        time = rule.millis;
        break;
      }
      case TimeRuleType.Standard: {
        time = (rule.millis + savings) | 0;
        break;
      }
      default: {
        time = (((rule.millis + savings) | 0) + rules.rawOffset) | 0;
        break;
      }
    }
    all.pushAll(month2 as number, day2 as number, (rule.dayOfWeek - 1) as number, looksBack as number, time as number);
  }
  return all;
}

/** `summer`: 0 for never, 1 for in June, 2 for in December */
export function zoneByAbbreviations(west: i32, summer: i32, standard: string, other: string): string | null {
  "use gate";
  const standard2: Bytes = bytesIn(standard);
  const other2: Bytes = bytesIn(other);
  let found: [i32, i32, string, string, string] | null = null;
  for (const item of OFFSET_ZONE_MAPPINGS) {
    if (item[0] === west && item[1] === summer && isText(standard2, item[2]) && isText(other2, item[3])) {
      found = item;
      break;
    }
  }
  const result: [i32, i32, string, string, string] | null = found;
  if (result === null) return null;
  return ofBytes(bytesOf(result[4]));
}

export function openZone(id: string): Pinned<Zone> {
  "use gate";
  const all: Lasting<u16[]> = unitsIn(id);
  const custom = (given: [boolean, i32]): TimeZone => {
    const isNegative = given[0];
    const seconds = given[1];
    return {
      kind: TimeZoneKind.Fixed,
      id: customId(isNegative, seconds),
      rawOffset: Math.imul(isNegative ? 0 - seconds : seconds, U_MILLIS_PER_SECOND) | 0,
    };
  };
  let result: TimeZone;
  try {
    const x = pinned(createSystemTimeZone(all));
    result = { kind: TimeZoneKind.Olson, value: x };
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    const x: [boolean, i32] | null = parseCustomId(all);
    result = x !== null ? custom(x) : { kind: TimeZoneKind.Fixed, id: { kind: ZoneIdKind.Static, value: UNKNOWN_ZONE_ID }, rawOffset: 0 };
  }
  return pinned(new Zone(result));
}

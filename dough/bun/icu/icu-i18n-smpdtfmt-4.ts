// Made by tools/from-rust/bun.sh.
import { ch, subarray } from "dough";
import { Vec, pinned, splitInclusiveList } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { boxed } from "../rust/pointers.ts";
import { DAY_PERIOD_NOON, MAX_INT_COUNT } from "./constants.ts";
import { SMPDTFMT_QUOTE } from "./constants-2.ts";
import { U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynIFixedDecimal, DynTextBuf } from "./abstract.ts";
import { Calendar, CalendarField } from "./records.ts";
import { CalendarType, DayPeriodRules } from "./records-2.ts";
import { FixedDecimal } from "./records-3.ts";
import { IsoStyle } from "./records-4.ts";
import { LeapMonthPatterns, List } from "./records-5.ts";
import { PluralForm, PluralRules, Relation } from "./records-8.ts";
import { Rule, SimpleFormatter, SinkState, SmpdtfmtWriter, SplitU16Fn } from "./records-9.ts";
import { TimeZoneFormat } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode, WritableAlias, ZoneStyle } from "./records-11.ts";
import { OTHER_RULE } from "./tables-6.ts";
import { FixedDecimalAsIFixedDecimal } from "./behind.ts";
import { VecU16AsTextBuf, WritableAliasAsTextBuf } from "./behind-2.ts";
import { filled16U16 } from "./members.ts";
import { writableAliasAsSlice } from "./icu-common-sink.ts";
import { dayPeriodRulesGetInstance } from "./icu-i18n-dayperiodrules.ts";
import { dateNumberFormatFormat } from "./icu-i18n-datefmt-numbers.ts";
import { hebrwcalIsLeapYear } from "./icu-i18n-hebrwcal.ts";
import { dateFormatSymbolsName, dateFormatSymbolsNameIn } from "./icu-i18n-dtfmtsym.ts";
import { localeGetBaseName } from "./icu-common-locid.ts";
import { timeZoneAppendId } from "./icu-i18n-timezone.ts";
import { timeZoneFormatCreateInstance, timeZoneFormatFormat } from "./icu-i18n-tzfmt.ts";
import { formatIsoOffset, formatShortId, timeZoneFormatFormatExemplarLocation } from "./icu-i18n-tzfmt-2.ts";
import { formatParts, simpleFormatterApplyPatternMinMaxArguments } from "./icu-common-simpleformatter.ts";
import { relationIsFulfilled } from "./icu-i18n-plurrule.ts";
import { newFixedDecimal, pluralRulesOrdinalWithoutRanges } from "./icu-i18n-plurrule-2.ts";
import { smpdtfmtWriterNameIn } from "./icu-i18n-smpdtfmt-3.ts";
import { splitNext_U16Fn } from "./model-core-slice.ts";

export function smpdtfmtWriterMonth(
  smpdtfmtWriter: Pinned<SmpdtfmtWriter>,
  isStandalone: boolean,
  count: usize,
  cal: Pinned<Calendar>,
): void {
  let x: i32;
  if (CalendarField.Month < 24) {
    const value = cal.fields.values[CalendarField.Month];
    x = value;
  } else {
    x = 0;
  }
  let month: i32 = x;
  if (cal.calendarType === CalendarType.Hebrew) {
    let x2: i32;
    if (CalendarField.Year < 24) {
      const value = cal.fields.values[CalendarField.Year];
      x2 = value;
    } else {
      x2 = 0;
    }
    const x3 = hebrwcalIsLeapYear(x2);
    if (x3 && count >= 3 && month === 6) {
      month = 13;
    } else if (!x3 && count < 3 && month >= 6) {
      month = (month - 1) | 0;
    }
  }
  const symbols = smpdtfmtWriter.format.symbols;
  const x2: LeapMonthPatterns | null = symbols.leapMonthPatterns;
  let x3: LeapMonthPatterns | null;
  if (x2 !== null) {
    let x4: i32;
    if (CalendarField.IsLeapMonth < 24) {
      const value = cal.fields.values[CalendarField.IsLeapMonth];
      x4 = value;
    } else {
      x4 = 0;
    }
    x3 = x4 !== 0 ? x2 : null;
  } else {
    x3 = null;
  }
  if (!(count >= 3 && count <= 5)) {
    const buffer: Lasting<u16[]> = filled16U16(0);
    const number = pinned(new WritableAlias(buffer, Math.min(0, 16), new Vec<u16>(), SinkState.Buffer));
    const numbers = smpdtfmtWriter.format.numberFormat;
    dateNumberFormatFormat(numbers, new WritableAliasAsTextBuf(number), (month + 1) | 0, count, MAX_INT_COUNT);
    smpdtfmtWriterAppendMonth(smpdtfmtWriter, writableAliasAsSlice(number), x3 !== null ? x3.numeric : null);
    return;
  }
  const names =
    count === 4
      ? (isStandalone ? symbols.months.standalone : symbols.months.format).wide
      : count === 5
        ? (isStandalone ? symbols.months.standalone : symbols.months.format).narrow
        : (isStandalone ? symbols.months.standalone : symbols.months.format).abbreviated;
  const pattern: u32 | null =
    x3 !== null
      ? count === 4
        ? (isStandalone ? x3.names.standalone : x3.names.format).wide
        : count === 5
          ? (isStandalone ? x3.names.standalone : x3.names.format).narrow
          : (isStandalone ? x3.names.standalone : x3.names.format).abbreviated
      : null;
  const x4: Lasting<u16[]> | null = dateFormatSymbolsNameIn(symbols, names, usizeOfInt(month));
  if (x4 !== null) smpdtfmtWriterAppendMonth(smpdtfmtWriter, x4, pattern);
}

export function smpdtfmtWriterAppendMonth(
  smpdtfmtWriter: Pinned<SmpdtfmtWriter>,
  month: Lasting<u16[]>,
  leapMonthPattern: u32 | null,
): void {
  const pattern: Lasting<u16[]> | null =
    leapMonthPattern !== null ? dateFormatSymbolsName(smpdtfmtWriter.format.symbols, leapMonthPattern) : null;
  if (pattern === null) {
    smpdtfmtWriter.text.addAll(month);
    return;
  }
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern, 1, 1);
  const all: Lasting<Lasting<u16[]>[]> = [month];
  const all2: Lasting<u16[]> = formatter.compiledPattern.length === 0 ? [0] : formatter.compiledPattern.all();
  let x: Lasting<u16[]>;
  if (1 <= all2.length) {
    const value: Lasting<u16[]> = subarray(all2, 1);
    x = value;
  } else {
    x = [];
  }
  formatParts(x, all, smpdtfmtWriter.text);
}

export function smpdtfmtWriterZone(smpdtfmtWriter: Pinned<SmpdtfmtWriter>, style: ZoneStyle, count: usize, cal: Pinned<Calendar>): void {
  const x: TimeZone | null = cal.zone;
  if (x === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const name = pinned(new Vec<u16>());
  const time = cal.time;
  const make = (): Pinned<TimeZoneFormat> => {
    let result: Pinned<TimeZoneFormat> | ThrownUErrorCode;
    try {
      result = pinned(timeZoneFormatCreateInstance(smpdtfmtWriter.format.locale));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: Pinned<TimeZoneFormat> | ThrownUErrorCode = result;
    let x3: Pinned<TimeZoneFormat>;
    if (!(result2 instanceof ThrownUErrorCode)) {
      const value = result2 as Pinned<TimeZoneFormat>;
      x3 = value;
    } else {
      const code = result2.error;
      throw new ThrownUErrorCode(code);
    }
    const x32: Pinned<TimeZoneFormat> = x3;
    return x32;
  };
  const value = smpdtfmtWriter.format.timeZoneFormat;
  let x3: Pinned<TimeZoneFormat>;
  if (value !== null) {
    x3 = value;
  } else {
    const x4 = make();
    if (smpdtfmtWriter.format.timeZoneFormat === null) {
      smpdtfmtWriter.format.timeZoneFormat = null as Pinned<TimeZoneFormat> | null;
      smpdtfmtWriter.format.timeZoneFormat = x4 as Pinned<TimeZoneFormat> | null;
    }
    x3 = smpdtfmtWriter.format.timeZoneFormat!;
  }
  const x32: Pinned<TimeZoneFormat> = x3;
  timeZoneFormatFormat(x32, style, count >= 4, x, time, name);
  smpdtfmtWriter.text.addAll(name.all());
}

/** Some counts of letters write nothing. */
export function smpdtfmtWriterRareZone(smpdtfmtWriter: Pinned<SmpdtfmtWriter>, letter: u8, count: usize, cal: Pinned<Calendar>): void {
  const make = (): Pinned<TimeZoneFormat> => {
    let result: Pinned<TimeZoneFormat> | ThrownUErrorCode;
    try {
      result = pinned(timeZoneFormatCreateInstance(smpdtfmtWriter.format.locale));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: Pinned<TimeZoneFormat> | ThrownUErrorCode = result;
    let x2: Pinned<TimeZoneFormat>;
    if (!(result2 instanceof ThrownUErrorCode)) {
      const value = result2 as Pinned<TimeZoneFormat>;
      x2 = value;
    } else {
      const code = result2.error;
      throw new ThrownUErrorCode(code);
    }
    const x22: Pinned<TimeZoneFormat> = x2;
    return x22;
  };
  const value = smpdtfmtWriter.format.timeZoneFormat;
  let x2: Pinned<TimeZoneFormat>;
  if (value !== null) {
    x2 = value;
  } else {
    const x3 = make();
    if (smpdtfmtWriter.format.timeZoneFormat === null) {
      smpdtfmtWriter.format.timeZoneFormat = null as Pinned<TimeZoneFormat> | null;
      smpdtfmtWriter.format.timeZoneFormat = x3 as Pinned<TimeZoneFormat> | null;
    }
    x2 = smpdtfmtWriter.format.timeZoneFormat!;
  }
  const x22: Pinned<TimeZoneFormat> = x2;
  const x: TimeZone | null = cal.zone;
  if (x === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const name = pinned(new Vec<u16>());
  const time = cal.time;
  const iso = (hasZForZero: boolean, count2: usize): IsoStyle =>
    new IsoStyle(count2 === 3 || count2 === 5, hasZForZero, count2 === 1, count2 <= 3);
  matched: {
    if (count <= 3 && letter === ch("Z")) {
      formatIsoOffset(iso(false, 4), x, time, name);
      break matched;
    }
    switch (count) {
      case 5: {
        if (letter === ch("Z")) {
          formatIsoOffset(iso(true, 5), x, time, name);
          break matched;
        }
        break;
      }
    }
    if (letter === ch("Z")) {
      timeZoneFormatFormat(x22, ZoneStyle.LocalizedGmt, true, x, time, name);
      break matched;
    }
    switch (count) {
      case 1: {
        if (letter === ch("V")) {
          formatShortId(x, name);
          break matched;
        }
        break;
      }
      case 2: {
        if (letter === ch("V")) {
          timeZoneAppendId(x, name);
          break matched;
        }
        break;
      }
      case 3: {
        if (letter === ch("V")) {
          timeZoneFormatFormatExemplarLocation(x22, x, name);
          break matched;
        }
        break;
      }
      case 4: {
        if (letter === ch("V")) {
          timeZoneFormatFormat(x22, ZoneStyle.GenericLocation, true, x, time, name);
          break matched;
        }
        break;
      }
    }
    if (count <= 5 && (letter === ch("X") || letter === ch("x"))) {
      formatIsoOffset(iso(letter === ch("X"), count), x, time, name);
      break matched;
    }
  }
  smpdtfmtWriter.text.addAll(name.all());
}

/** Writes the name of the day, else its ordinal number, else its number. */
export function smpdtfmtWriterDayOfMonth(smpdtfmtWriter: Pinned<SmpdtfmtWriter>, day: i32): void {
  const symbols = smpdtfmtWriter.format.symbols;
  const names = symbols.dayOfMonthNames;
  const nonEmpty = (list: List, index: usize): Lasting<u16[]> | null => {
    const x: Lasting<u16[]> | null = dateFormatSymbolsNameIn(symbols, list, index);
    return x !== null && x.length !== 0 ? x : null;
  };
  const name: Lasting<u16[]> | null = nonEmpty(names.cardinal, usizeOfInt(day));
  if (name !== null) {
    smpdtfmtWriter.text.addAll(name);
    return;
  }
  let result: Pinned<PluralRules> | null;
  try {
    result = pluralRulesOrdinalWithoutRanges(smpdtfmtWriter.format.locale);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  let x: Lasting<u16[]> | null;
  if (result !== null) {
    const rules = result;
    const number: DynIFixedDecimal = new FixedDecimalAsIFixedDecimal(boxed<FixedDecimal>(newFixedDecimal(day as number)));
    const all: Lasting<Rule[]> = rules.rules;
    let found: Rule | null = null;
    for (const item of all) {
      const all2: Lasting<Lasting<Pinned<Relation>[]>[]> = splitInclusiveList(
        item.condition.all(),
        (relation: Pinned<Relation>): boolean => relation.followedByOr,
      );
      if (all2.some(x2 => x2.every(x3 => relationIsFulfilled(x3, number)))) {
        found = item;
        break;
      }
    }
    const result2: Rule | null = found;
    const all2: Lasting<PluralForm[]> = [(result2 ?? OTHER_RULE).form, PluralForm.Other];
    let found2: Lasting<u16[]> | null = null;
    for (const item of all2) {
      const x2: Lasting<u16[]> | null = nonEmpty(names.ordinal, item);
      if (x2 !== null) {
        found2 = x2;
        break;
      }
    }
    const result3: Lasting<u16[]> | null = found2;
    x = result3;
  } else {
    x = null;
  }
  const number = pinned(new Vec<u16>());
  const ordinal = pinned(new Vec<u16>());
  const numbers = smpdtfmtWriter.format.numberFormat;
  let result2: true | ThrownUErrorCode;
  try {
    dateNumberFormatFormat(numbers, new VecU16AsTextBuf(number), day, 1, MAX_INT_COUNT);
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  let written: true | ThrownUErrorCode = result2;
  if (x !== null) {
    const pattern: Lasting<u16[]> = x as Lasting<u16[]>;
    let result3: true | ThrownUErrorCode;
    try {
      const result4 = written;
      if (result4 instanceof ThrownUErrorCode) throw result4;
      const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
      const x3 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern, 0, 1);
      const all: Lasting<Lasting<u16[]>[]> = [number.all()];
      const appendTo: DynTextBuf = new VecU16AsTextBuf(ordinal);
      const all2: Lasting<u16[]> = formatter.compiledPattern.length === 0 ? [0] : formatter.compiledPattern.all();
      let x2: Lasting<u16[]>;
      if (1 <= all2.length) {
        const value: Lasting<u16[]> = subarray(all2, 1);
        x2 = value;
      } else {
        x2 = [];
      }
      formatParts(x2, all, appendTo);
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    written = result3;
  }
  smpdtfmtWriter.text.addAll(ordinal.length === 0 ? number.all() : ordinal.all());
  const result3 = written;
  if (result3 instanceof ThrownUErrorCode) throw result3;
}

export function smpdtfmtWriterFlexibleDayPeriod(
  smpdtfmtWriter: Pinned<SmpdtfmtWriter>,
  count: usize,
  cal: Pinned<Calendar> | ThrownUErrorCode,
): void {
  "use inline";
  const rules: Pinned<DayPeriodRules> | null = dayPeriodRulesGetInstance(localeGetBaseName(smpdtfmtWriter.format.locale));
  if (rules === null) {
    smpdtfmtWriterAmPm(smpdtfmtWriter, count, cal);
    return;
  }
  smpdtfmtWriterDayPeriod(smpdtfmtWriter, rules, count, cal);
}

/** Without rules there is only noon. Falls back to AM and PM. The hour is 0 if the calendar has failed. */
export function smpdtfmtWriterDayPeriod(
  smpdtfmtWriter: Pinned<SmpdtfmtWriter>,
  rules: Pinned<DayPeriodRules> | null,
  count: usize,
  cal: Pinned<Calendar> | ThrownUErrorCode,
): void {
  "use inline";
  const symbols = smpdtfmtWriter.format.symbols;
  const get = (field: CalendarField): i32 => {
    let x: i32;
    if (!(cal instanceof ThrownUErrorCode)) {
      let x2: i32;
      if (field < 24) {
        const value = cal.fields.values[field];
        x2 = value;
      } else {
        x2 = 0;
      }
      const x22: i32 = x2;
      x = x22;
    } else {
      x = 0;
    }
    const x2: i32 = x;
    return x2;
  };
  const hour = get(CalendarField.HourOfDay);
  let holds: boolean = hour === 12 && (rules === null || rules.hasNoon);
  if (holds) {
    let holds2: boolean = get(CalendarField.Minute) === 0;
    if (!holds2) {
      let iterator: Pinned<SplitU16Fn> = pinned(
        new SplitU16Fn(smpdtfmtWriter.pattern, (given: u16): boolean => given === SMPDTFMT_QUOTE, false),
      );
      let found: boolean = false;
      let count2 = 0;
      for (;;) {
        const next: Lasting<u16[]> | null = splitNext_U16Fn(iterator);
        if (next === null) break;
        if (!(count2++ % 2 === 0)) continue;
        if (next.includes(ch("m"))) {
          found = true;
          break;
        }
      }
      holds2 = !found;
    }
    holds = holds2;
  }
  let holds2: boolean = holds;
  if (holds2) {
    let holds3: boolean = get(CalendarField.Second) === 0;
    if (!holds3) {
      let iterator: Pinned<SplitU16Fn> = pinned(
        new SplitU16Fn(smpdtfmtWriter.pattern, (given: u16): boolean => given === SMPDTFMT_QUOTE, false),
      );
      let found: boolean = false;
      let count2 = 0;
      for (;;) {
        const next: Lasting<u16[]> | null = splitNext_U16Fn(iterator);
        if (next === null) break;
        if (!(count2++ % 2 === 0)) continue;
        if (next.includes(ch("s"))) {
          found = true;
          break;
        }
      }
      holds3 = !found;
    }
    holds2 = holds3;
  }
  const isNoon = holds2;
  const x2 = count > 5 ? 4 : count;
  const names: Lasting<u32[]> = x2 === 4 ? symbols.dayPeriods.wide : x2 === 5 ? symbols.dayPeriods.narrow : symbols.dayPeriods.abbreviated;
  const nameOf = (given: u8): Lasting<u16[]> | null => {
    if (!(given < 10)) return null;
    return dateFormatSymbolsName(symbols, names[given]);
  };
  const noon: Lasting<u16[]> | null = isNoon ? nameOf(DAY_PERIOD_NOON) : null;
  let x: Lasting<u16[]> | null;
  if (noon !== null) {
    x = noon;
  } else {
    const f = (): Lasting<u16[]> | null => {
      if (rules === null) return null;
      const at = usizeOfInt(hour);
      let x3: u8 | null;
      if (at < 24) {
        const value = rules.dayPeriodForHour[at];
        x3 = value;
      } else {
        x3 = null;
      }
      const x32: u8 | null = x3;
      return x32 !== null ? nameOf(x32) : null;
    };
    x = f();
  }
  const x3: Lasting<u16[]> | null = x;
  if (x3 !== null) {
    const name: Lasting<u16[]> = x3 as Lasting<u16[]>;
    smpdtfmtWriter.text.addAll(name);
    if (cal instanceof ThrownUErrorCode) throw cal;
    return;
  }
  smpdtfmtWriterAmPm(smpdtfmtWriter, count, cal);
}

export function smpdtfmtWriterAmPm(smpdtfmtWriter: Pinned<SmpdtfmtWriter>, count: usize, cal: Pinned<Calendar> | ThrownUErrorCode): void {
  const names = smpdtfmtWriter.format.symbols.amPm;
  if (cal instanceof ThrownUErrorCode) throw cal;
  let x: i32;
  if (CalendarField.AmPm < 24) {
    const value = cal.fields.values[CalendarField.AmPm];
    x = value;
  } else {
    x = 0;
  }
  smpdtfmtWriterNameIn(smpdtfmtWriter, count === 4 ? names.wide : count === 5 ? names.narrow : names.abbreviated, x);
}

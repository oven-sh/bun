// Made by tools/from-rust/bun.sh.
import { bitOf, int, load32 } from "dough";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { checkedAddI32, i64OfFloat } from "../rust/integers.ts";
import { orderOfOptions } from "../rust/formatting.ts";
import { wrappingAbsI8 } from "../rust/rare.ts";
import { DAYS_FROM_1_TO_1970, LEAP_YEAR } from "./constants.ts";
import { UCAL_DECEMBER, UCAL_JANUARY, UCAL_SATURDAY } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_MILLIS_PER_DAY, U_MILLIS_PER_SECOND } from "./constants-3.ts";
import { AnnualRules } from "./records.ts";
import { DateRuleType, DateTimeRule } from "./records-2.ts";
import { GregoFields } from "./records-4.ts";
import { LocalOptions } from "./records-5.ts";
import { SimpleRules } from "./records-9.ts";
import { TimeRuleType, TimeZoneRule, TimeZoneTransition } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { ONE_DAY } from "./tables-3.ts";
import { MONTH_LENGTH } from "./tables-5.ts";
import { bytesViewSlice_I324RangeFromUsize } from "./icu-common-bytes.ts";
import { dayToFields, gregoIsLeapYear, monthEntry_I8, timeToDay, yearAndDay } from "./icu-i18n-gregoimp.ts";
import { annualTimeZoneRuleNextStart, annualTimeZoneRulePreviousStart } from "./icu-i18n-tzrule.ts";

/** Decodes month, day, day of the week, seconds and time mode. The signs select the type, and day 0 means no rule. */
export function decodeRule(numbers: Bytes): DateTimeRule | null {
  const to = Math.trunc(numbers.length / 4);
  let x: i32;
  if (0 < to) {
    const bytes = cut(numbers, 0, 4);
    x = load32(bytes, 0) | 0;
  } else {
    x = 0;
  }
  const x4 = (x << 24) >> 24;
  const to2 = Math.trunc(numbers.length / 4);
  let x2: i32;
  if (1 < to2) {
    const bytes = cut(numbers, 4, 8);
    x2 = load32(bytes, 0) | 0;
  } else {
    x2 = 0;
  }
  const x5 = (x2 << 24) >> 24;
  const to3 = Math.trunc(numbers.length / 4);
  let x3: i32;
  if (2 < to3) {
    const bytes = cut(numbers, 8, 12);
    x3 = load32(bytes, 0) | 0;
  } else {
    x3 = 0;
  }
  const dayOfWeek2 = (x3 << 24) >> 24;
  if (x5 === 0) return null;
  const to4 = Math.trunc(numbers.length / 4);
  let x6: i32;
  if (3 < to4) {
    const bytes = cut(numbers, 12, 16);
    x6 = load32(bytes, 0) | 0;
  } else {
    x6 = 0;
  }
  const millis = Math.imul(x6, U_MILLIS_PER_SECOND) | 0;
  const to5 = Math.trunc(numbers.length / 4);
  let x7: i32;
  if (4 < to5) {
    const bytes = cut(numbers, 16, 20);
    x7 = load32(bytes, 0) | 0;
  } else {
    x7 = 0;
  }
  let timeType: TimeRuleType;
  switch (x7) {
    case 0: {
      timeType = TimeRuleType.Wall;
      break;
    }
    case 1: {
      timeType = TimeRuleType.Standard;
      break;
    }
    case 2: {
      timeType = TimeRuleType.Utc;
      break;
    }
    default: {
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
  }
  const to6 = monthEntry_I8(MONTH_LENGTH, gregoIsLeapYear(LEAP_YEAR), x4);
  let dateType: DateRuleType;
  let day: i8;
  let days: [i8, i8];
  if (dayOfWeek2 === 0) {
    dateType = DateRuleType.Dom;
    day = x5;
    days = [1, to6];
  } else if (dayOfWeek2 >= 1) {
    dateType = DateRuleType.Dow;
    day = x5;
    days = [-5, 5];
  } else if (x5 > 0) {
    dateType = DateRuleType.DowGeqDom;
    day = x5;
    days = [1, to6];
  } else {
    dateType = DateRuleType.DowLeqDom;
    day = ((0 - x5) << 24) >> 24;
    days = [1, to6];
  }
  const dayOfWeek3 = wrappingAbsI8(dayOfWeek2);
  const isValid =
    x4 >= UCAL_JANUARY &&
    x4 <= UCAL_DECEMBER &&
    millis >= 0 &&
    millis <= U_MILLIS_PER_DAY &&
    dayOfWeek3 <= UCAL_SATURDAY &&
    day >= days[0] &&
    day <= days[1];
  const rule = new DateTimeRule(dateType, x4, day, dayOfWeek3, millis, timeType);
  if (!isValid) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return rule;
}

/** Compares `date` plus `delta` milliseconds with the time at which `rule` takes effect in the year of `date`. */
export function compareToRule(date: GregoFields, delta: i32, rule: DateTimeRule): int {
  const month = date.month;
  const day = date.dom;
  const dayOfWeek2 = date.dow;
  let month2: i32 = month as i32;
  let day2: i32 = day as i32;
  let dayOfWeek3: i32 = dayOfWeek2 as i32;
  const length = monthEntry_I8(MONTH_LENGTH, gregoIsLeapYear(date.year), month2);
  let millis: i32 = (date.mid + delta) | 0;
  while (millis >= U_MILLIS_PER_DAY) {
    millis = (millis - U_MILLIS_PER_DAY) | 0;
    dayOfWeek3 = (1 + (0 + (dayOfWeek3 % 7))) | 0;
    let lhs: i32;
    let lhs2: i32;
    if (day2 < length) {
      lhs = month2;
      lhs2 = (day2 + 1) | 0;
    } else {
      lhs = (month2 + 1) | 0;
      lhs2 = 1;
    }
    month2 = lhs;
    day2 = lhs2;
  }
  while (millis < 0) {
    millis = (millis + U_MILLIS_PER_DAY) | 0;
    dayOfWeek3 = (1 + (0 + (((dayOfWeek3 + 5) | 0) % 7))) | 0;
    day2 = (day2 - 1) | 0;
    if (day2 < 1) {
      day2 = monthEntry_I8(MONTH_LENGTH, gregoIsLeapYear(date.year), 0 + (((month2 + 11) | 0) % 12));
      month2 = (month2 - 1) | 0;
    }
  }
  if (month2 !== rule.month) return month2 < rule.month ? -1 : bitOf(month2 > rule.month);
  const ruleDay = Math.min(length, rule.day);
  const weekday = rule.dayOfWeek;
  const x = rule.dateType;
  let ruleDay2: i32;
  switch (x) {
    case DateRuleType.Dom: {
      ruleDay2 = ruleDay;
      break;
    }
    case DateRuleType.Dow: {
      if (ruleDay > 0) {
        ruleDay2 =
          (((1 + (Math.imul((ruleDay - 1) | 0, 7) | 0)) | 0) +
            (0 + (((((7 + weekday) | 0) - ((((dayOfWeek3 - day2) | 0) + 1) | 0)) | 0) % 7))) |
          0;
        break;
      }
      ruleDay2 =
        (((length + (Math.imul((ruleDay + 1) | 0, 7) | 0)) | 0) -
          (0 + (((((7 + ((((dayOfWeek3 + length) | 0) - day2) | 0)) | 0) - weekday) | 0) % 7))) |
        0;
      break;
    }
    case DateRuleType.DowGeqDom: {
      ruleDay2 = (ruleDay + (0 + (((((((((49 + weekday) | 0) - ruleDay) | 0) - dayOfWeek3) | 0) + day2) | 0) % 7))) | 0;
      break;
    }
    default: {
      ruleDay2 = (ruleDay - (0 + (((((((((49 - weekday) | 0) + ruleDay) | 0) + dayOfWeek3) | 0) - day2) | 0) % 7))) | 0;
      break;
    }
  }
  return (day2 < ruleDay2 ? -1 : bitOf(day2 > ruleDay2)) || (millis < rule.millis ? -1 : bitOf(millis > rule.millis));
}

/** Decodes the eleven numbers of a rule of zoneinfo64: start rule, end rule, savings in seconds. */
export function newSimpleRules(rawOffset: i32, numbers: Bytes): SimpleRules {
  const x: DateTimeRule | null = decodeRule(numbers);
  const x2: DateTimeRule | null = decodeRule(bytesViewSlice_I324RangeFromUsize(numbers, [5, 5]));
  const startAndEnd: [DateTimeRule, DateTimeRule] | null = x !== null && x2 !== null ? [x, x2] : null;
  const to = Math.trunc(numbers.length / 4);
  let x3: i32;
  if (10 < to) {
    const bytes = cut(numbers, 40, 44);
    x3 = load32(bytes, 0) | 0;
  } else {
    x3 = 0;
  }
  const dstSavings = Math.imul(x3, U_MILLIS_PER_SECOND) | 0;
  if (dstSavings === 0) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return new SimpleRules(rawOffset, dstSavings, startAndEnd);
}

/** Returns the DST savings at a local standard time. */
export function simpleRulesSavingsAt(simpleRules: SimpleRules, time: number): i32 {
  const x: [i32, i32] = timeToDay(time);
  const date = dayToFields(x[0], x[1]);
  const x2: [DateTimeRule, DateTimeRule] | null = simpleRules.startAndEnd;
  if (!(x2 !== null && date.year >= 0)) return 0;
  const start = x2[0];
  const end = x2[1];
  const compare = (rule: DateTimeRule, savings: i32): int => {
    const x3 = rule.timeType;
    let delta: i32;
    switch (x3) {
      case TimeRuleType.Wall: {
        delta = savings;
        break;
      }
      case TimeRuleType.Standard: {
        delta = 0;
        break;
      }
      default: {
        delta = (0 - simpleRules.rawOffset) | 0;
        break;
      }
    }
    const delta2: i32 = delta;
    return compareToRule(date, delta2, rule);
  };
  const isSouthern = start.month > end.month;
  const hasStarted = compare(start, 0) >= 0;
  const isDaylight = isSouthern === hasStarted ? hasStarted : compare(end, simpleRules.dstSavings) < 0;
  return isDaylight ? simpleRules.dstSavings : 0;
}

export function simpleRulesGetOffset(simpleRules: SimpleRules, date: number, local: boolean): TimeZoneRule {
  const first = simpleRulesSavingsAt(simpleRules, local ? date : date + (simpleRules.rawOffset as number));
  let savings: i32 | ThrownUErrorCode;
  if (local && first !== 0) {
    let result: i32 | ThrownUErrorCode;
    try {
      result = simpleRulesSavingsAt(simpleRules, date - (first as number));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    savings = result;
  } else {
    savings = first;
  }
  if (savings instanceof ThrownUErrorCode) throw savings;
  return new TimeZoneRule(simpleRules.rawOffset, savings);
}

export function simpleRulesGetOffsetFromLocal(simpleRules: SimpleRules, date: number, options: LocalOptions): TimeZoneRule {
  "use inline";
  let savings: i32 = simpleRulesSavingsAt(simpleRules, date);
  if (!(savings > 0 ? options.skippedIsLatter : options.repeatedIsLatter))
    savings = simpleRulesSavingsAt(simpleRules, date - (simpleRules.dstSavings as number));
  return new TimeZoneRule(simpleRules.rawOffset, savings);
}

/** Returns `None` if both rules take effect at the same time. */
export function annualRulesNextTransition(annualRules: AnnualRules, base: number): TimeZoneTransition | null {
  let result: i32;
  try {
    const x = i64OfFloat(Math.floor(+(base / ONE_DAY)));
    let x2: i32;
    if (x >= -0x80000000n && x <= 0x7fffffffn) {
      x2 = int(x);
    } else {
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
    const x3: i32 | null = checkedAddI32(x2, DAYS_FROM_1_TO_1970);
    if (x3 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    result = yearAndDay(x3)[0];
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = 0;
  }
  const std: number = annualTimeZoneRuleNextStart(annualRules.std, base, result, annualRules.dst.offsets);
  const dst: number = annualTimeZoneRuleNextStart(annualRules.dst, base, result, annualRules.std.offsets);
  if (std < dst) return new TimeZoneTransition(std, annualRules.dst.offsets, annualRules.std.offsets);
  return dst < std ? new TimeZoneTransition(dst, annualRules.std.offsets, annualRules.dst.offsets) : null;
}

/** Requires `base` to be later than the first transition. */
export function annualRulesPreviousTransition(annualRules: AnnualRules, base: number, inclusive: boolean): TimeZoneTransition | null {
  let result: i32;
  try {
    const x = i64OfFloat(Math.floor(+(base / ONE_DAY)));
    let x2: i32;
    if (x >= -0x80000000n && x <= 0x7fffffffn) {
      x2 = int(x);
    } else {
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
    const x3: i32 | null = checkedAddI32(x2, DAYS_FROM_1_TO_1970);
    if (x3 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    result = yearAndDay(x3)[0];
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = 0;
  }
  const std: number | null = annualTimeZoneRulePreviousStart(annualRules.std, base, result, annualRules.dst.offsets, inclusive);
  const dst: number | null = annualTimeZoneRulePreviousStart(annualRules.dst, base, result, annualRules.std.offsets, inclusive);
  if (orderOfOptions(std, dst, (x, y) => (x < y ? -1 : bitOf(x > y))) > 0)
    return std !== null ? new TimeZoneTransition(std, annualRules.dst.offsets, annualRules.std.offsets) : null;
  const x: number | null = dst !== null && orderOfOptions(dst, std, (x, y) => (x < y ? -1 : bitOf(x > y))) > 0 ? dst : null;
  return x !== null ? new TimeZoneTransition(x, annualRules.std.offsets, annualRules.dst.offsets) : null;
}

// Made by tools/from-rust/bun.sh.
import { i32OfFloat } from "../rust/integers.ts";
import { remEuclidI32 } from "../rust/rare.ts";
import { UCAL_FEBRUARY, UCAL_SATURDAY, UCAL_THURSDAY } from "./constants-2.ts";
import { U_MILLIS_PER_DAY } from "./constants-3.ts";
import { AnnualTimeZoneRule } from "./records.ts";
import { DateRuleType } from "./records-2.ts";
import { TimeRuleType, TimeZoneRule } from "./records-10.ts";
import { MONTH_LENGTH } from "./tables-5.ts";
import { fieldsToDay, gregoIsLeapYear, monthEntry_I8 } from "./icu-i18n-gregoimp.ts";

export function annualTimeZoneRuleStartIn(annualTimeZoneRule: AnnualTimeZoneRule, year: i32, previous: TimeZoneRule): number {
  const month = annualTimeZoneRule.rule.month;
  const day = annualTimeZoneRule.rule.day;
  const rule = annualTimeZoneRule.rule;
  let dayOfMonth: i32;
  let after: boolean;
  const x = rule.dateType;
  switch (x) {
    case DateRuleType.Dom:
    case DateRuleType.DowGeqDom: {
      dayOfMonth = day;
      after = true;
      break;
    }
    case DateRuleType.Dow: {
      if (day > 0) {
        dayOfMonth = ((Math.imul(7, day) | 0) - 6) | 0;
        after = true;
        break;
      }
      dayOfMonth = (monthEntry_I8(MONTH_LENGTH, gregoIsLeapYear(year), month) + (Math.imul(7, (day + 1) | 0) | 0)) | 0;
      after = false;
      break;
    }
    default: {
      if (month === UCAL_FEBRUARY && day === 29 && !gregoIsLeapYear(year)) {
        dayOfMonth = 28;
        after = false;
        break;
      }
      dayOfMonth = day;
      after = false;
      break;
    }
  }
  let ruleDay: number = Number(fieldsToDay(year, month, dayOfMonth));
  if (!((rule.dateType as DateRuleType) === DateRuleType.Dom)) {
    const dayOfWeek2 = remEuclidI32(((ruleDay < 2147483648 ? i32OfFloat(ruleDay) : -0x80000000) + UCAL_THURSDAY) | 0, 7);
    const delta = (rule.dayOfWeek - (dayOfWeek2 === 0 ? UCAL_SATURDAY : dayOfWeek2)) | 0;
    ruleDay += (after && delta < 0 ? (delta + 7) | 0 : !after && delta > 0 ? (delta - 7) | 0 : delta) as number;
  }
  let start: number = ruleDay * (U_MILLIS_PER_DAY as number) + (rule.millis as number);
  if (rule.timeType !== TimeRuleType.Utc) start -= previous.rawOffset as number;
  if ((rule.timeType as TimeRuleType) === TimeRuleType.Wall) start -= previous.dstSavings as number;
  return start;
}

export function annualTimeZoneRuleNextStart(
  annualTimeZoneRule: AnnualTimeZoneRule,
  base: number,
  year: i32,
  previous: TimeZoneRule,
): number {
  "use inline";
  if (year < annualTimeZoneRule.startYear) return annualTimeZoneRuleStartIn(annualTimeZoneRule, annualTimeZoneRule.startYear, previous);
  const start: number = annualTimeZoneRuleStartIn(annualTimeZoneRule, year, previous);
  if (start <= base) return annualTimeZoneRuleStartIn(annualTimeZoneRule, (year + 1) | 0, previous);
  return start;
}

export function annualTimeZoneRulePreviousStart(
  annualTimeZoneRule: AnnualTimeZoneRule,
  base: number,
  year: i32,
  previous: TimeZoneRule,
  inclusive: boolean,
): number | null {
  if (year < annualTimeZoneRule.startYear) return null;
  const start: number = annualTimeZoneRuleStartIn(annualTimeZoneRule, year, previous);
  if (start > base || (!inclusive && start === base))
    return year > annualTimeZoneRule.startYear ? annualTimeZoneRuleStartIn(annualTimeZoneRule, (year - 1) | 0, previous) : null;
  return start;
}

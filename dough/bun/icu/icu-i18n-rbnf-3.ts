// Made by tools/from-rust/bun.sh.
import { bitOf, i64, int, subarray, u64, wrapI64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { Vec, isSameList, orderOfAll, pinned, reversePart, sortPart } from "../rust/vec.ts";
import {
  absDiff,
  checkedDivI64,
  checkedRemI64,
  i32OfFloat,
  i64OfFloat,
  isPowerOfTwo,
  maxI64,
  minI64,
  saturatingAddU32,
  usizeOf,
} from "../rust/integers.ts";
import { numberAbs } from "../rust/formatting.ts";
import { checkedDivU64, wrappingAbsI64 } from "../rust/rare.ts";
import { INFINITY_RULE, MAX_FORMAT_WORK, MAX_INT64_IN_DOUBLE } from "./constants.ts";
import { NAN_RULE, PLURAL_VALUE_LIMIT, RBNF_PERCENT, RBNF_SEMICOLON, RECURSION_LIMIT } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_PARSE_ERROR } from "./constants-3.ts";
import { CycleDetector, DcfmtsymSymbol } from "./records-2.ts";
import { DecimalFormat, DecimalQuantity, FormatState, Formats } from "./records-3.ts";
import type { LocidStorage } from "./records-5.ts";
import { NFRule, NFRuleSet, NFSubstitution } from "./records-7.ts";
import { PluralPart, RbnfKindKind, RbnfNumberKind } from "./records-8.ts";
import type { RbnfKind, RbnfNumber } from "./records-8.ts";
import { RoundingMode, RuleCall, RuleParser, Rules } from "./records-9.ts";
import { TargetKind } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { NEW_TABLE_3 } from "./tables-2.ts";
import { pluralFormatFormat } from "./icu-i18n-plurfmt.ts";
import { decimalFormatFormatDouble, decimalFormatFormatInt64 } from "./icu-i18n-decimfmt.ts";
import { smallUStringDeref } from "./icu-common-unistr.ts";
import { decimalQuantityDefault, decimalQuantityRoundToMultiple, decimalQuantitySetToDouble } from "./icu-i18n-number-decimalquantity.ts";
import {
  formatsDefault,
  nfRuleFromSymbol,
  nfRuleSetFindDoubleRule,
  nfRuleSetFindFractionRuleSetRule,
  nfRuleSetFindNormalRule,
  ruleParserFindRuleSet,
  ruleParserParseRules,
  utilLcm,
} from "./icu-i18n-rbnf.ts";
import { initDefaultRuleSet, removeLenientParseRules, splitRuleSet, stripWhitespace } from "./icu-i18n-rbnf-2.ts";
import { formatStateSubstituteByRules } from "./icu-i18n-rbnf-4.ts";
import { newDecimalFormatSymbols } from "./icu-i18n-dcfmtsym.ts";
import { optionSoftSome_BoxDecimalFormat, optionSoftSome_DecimalFormat } from "./icu-common-slice-ext.ts";
import {
  tryCollectResults_NFRuleSetMapEnumerateIterU16sAndU16sFn,
  tryCollectResults_U16sAndU16sMapFromFnFnFn,
} from "./icu-common-memory.ts";

/** An empty `name` stands for the default rule set. ICU4C: rbnf.cpp, RuleBasedNumberFormat::init */
export function newRules(description: Pinned<Vec<u16>>, locale: LocidStorage, name: Lasting<u16[]>): [Pinned<Rules>, Pinned<Formats>] {
  const symbols = pinned(newDecimalFormatSymbols(locale));
  description = pinned(stripWhitespace(description.all()));
  removeLenientParseRules(description);
  if (description.length === 0) throw new ThrownUErrorCode(U_PARSE_ERROR);
  let rest: Lasting<u16[]> = description.all();
  const next = (): Lasting<u16[]> | null => {
    let run: Lasting<u16[]>;
    const count = Math.max(rest.length + 1 - 2, 0);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const to = i + 2;
      const a = rest[i];
      const b = rest[i + 1];
      if (!!(a === RBNF_SEMICOLON && b === RBNF_PERCENT)) break;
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
  const all: Pinned<Vec<[Lasting<u16[]>, Lasting<u16[]>] | ThrownUErrorCode>> = pinned(
    new Vec<[Lasting<u16[]>, Lasting<u16[]>] | ThrownUErrorCode>(),
  );
  for (;;) {
    const item = next();
    if (item === null) break;
    let result: [Lasting<u16[]>, Lasting<u16[]>] | ThrownUErrorCode;
    try {
      result = splitRuleSet(item);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    all.push(result);
  }
  const descriptions = pinned(tryCollectResults_U16sAndU16sMapFromFnFnFn(all.all()));
  const all2: Lasting<[Lasting<u16[]>, Lasting<u16[]>][]> = descriptions.all();
  const count = all2.length;
  const all3 = pinned(new Vec<[Lasting<u16[]>, usize]>());
  all3.reserve(0 + count);
  for (let i = 0; i < count; i++) {
    const x = all2[i];
    all3.push([x[0], i]);
  }
  const all4 = pinned(new Vec<boolean>());
  all4.resize(descriptions.length, false);
  const parser = pinned(
    new RuleParser(locale, symbols, all3.moved(), all4.moved(), initDefaultRuleSet(descriptions.all()), formatsDefault()),
  );
  sortPart(parser.names.room, 0, parser.names.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return orderOfAll<u16>(x[0], y[0], (x, y) => (x < y ? -1 : bitOf(x > y))) || (x2 < x3 ? -1 : bitOf(x2 > x3));
  });
  const all5: Lasting<[Lasting<u16[]>, Lasting<u16[]>][]> = descriptions.all();
  const all6: Pinned<Vec<Pinned<NFRuleSet> | ThrownUErrorCode>> = pinned(new Vec<Pinned<NFRuleSet> | ThrownUErrorCode>());
  all6.reserve(0 + all5.length);
  for (let i = 0; i < all5.length; i++) {
    let result: Pinned<NFRuleSet> | ThrownUErrorCode;
    try {
      const x = all5[i];
      const rules: Lasting<u16[]> = x[1];
      result = pinned(ruleParserParseRules(parser, i, rules));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    all6.push(result);
  }
  const ruleSets = pinned(tryCollectResults_NFRuleSetMapEnumerateIterU16sAndU16sFn(all6.all()));
  const all7: Lasting<NFRuleSet[]> = ruleSets.all();
  const all8: Lasting<boolean[]> = parser.isFractionRuleSet.all();
  const count2 = Math.min(all7.length, all8.length);
  for (let i = 0; i < count2; i++) {
    const set = all7[i];
    const isFractionRuleSet = all8[i];
    set.isFractionRuleSet = isFractionRuleSet;
    if (isFractionRuleSet) {
      const all9: Lasting<Pinned<NFRule>[]> = set.rules.all();
      let sum: i64 | null = null;
      for (const item of all9) {
        sum = sum === null ? item.baseValue : utilLcm(sum, item.baseValue);
      }
      set.leastCommonMultiple = sum ?? i64(0);
    }
  }
  const at = parser.defaultRuleSet;
  let x: [Lasting<u16[]>, Lasting<u16[]>];
  if (at < descriptions.length) {
    const value = descriptions.room[at];
    x = value;
  } else {
    x = [[], []];
  }
  const initial: Lasting<u16[]> = x[0];
  let defaultRuleSet: usize;
  if (name.length === 0 && !!(initial.length >= 2 && isSameList<u16>(subarray(initial, 0, 2), NEW_TABLE_3, (x, y) => x === y))) {
    defaultRuleSet = parser.defaultRuleSet;
  } else if (name.length === 0 && !(initial.length >= 2 && isSameList<u16>(subarray(initial, 0, 2), NEW_TABLE_3, (x, y) => x === y))) {
    defaultRuleSet = ruleParserFindRuleSet(parser, initial);
  } else if (!(name.length >= 2 && isSameList<u16>(subarray(name, 0, 2), NEW_TABLE_3, (x, y) => x === y))) {
    defaultRuleSet = ruleParserFindRuleSet(parser, name);
  } else {
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  const fromSymbol = (baseValue: i64, symbol: DcfmtsymSymbol): Pinned<NFRule> => {
    let x2: Lasting<u16[]>;
    if (symbol < 13) {
      const value: Lasting<u16[]> = smallUStringDeref(parser.symbols.symbols[symbol]);
      x2 = value;
    } else {
      x2 = [];
    }
    const x22: Lasting<u16[]> = x2;
    return pinned(nfRuleFromSymbol(baseValue, x22));
  };
  const rules = pinned(
    new Rules(
      ruleSets.moved(),
      defaultRuleSet,
      fromSymbol(INFINITY_RULE, DcfmtsymSymbol.Infinity).moved(),
      fromSymbol(NAN_RULE, DcfmtsymSymbol.NaN).moved(),
    ),
  );
  return [rules, parser.formats];
}

/** Rounds to 20 fraction digits. Also returns the power of ten of the last digit to write. */
export function fractionDigits(number: number): [Pinned<DecimalQuantity>, i32] {
  const digits = pinned(decimalQuantityDefault());
  decimalQuantitySetToDouble(digits, number);
  decimalQuantityRoundToMultiple(digits, 1, -20, RoundingMode.HalfEven);
  const lowest = Math.min(Math.min(digits.rReqPos, digits.scale), -1);
  return [digits, lowest];
}

export function cycleDetectorDefault(): CycleDetector {
  "use inline";
  return new CycleDetector(0, null);
}

/** Returns `None` if a cycle is detected. */
export function cycleDetectorVisit(cycleDetector: CycleDetector, set: usize, number: number): CycleDetector | null {
  const steps = (cycleDetector.steps + 1) >>> 0;
  const current: [u32, boolean] | null = [set >>> 0, number < 0];
  return !(current === null || cycleDetector.saved === null
    ? current === null && cycleDetector.saved === null
    : current[0] === cycleDetector.saved[0] && current[1] === cycleDetector.saved[1])
    ? new CycleDetector(steps, isPowerOfTwo(steps) ? current : cycleDetector.saved)
    : null;
}

/** Returns `None` if the substitution writes nothing for an integer. */
export function rbnfKindTransformI64(rbnfKind: RbnfKind, number: i64): i64 | null {
  switch (rbnfKind.kind) {
    case RbnfKindKind.SameValue:
    case RbnfKindKind.IntegralPart: {
      return number;
    }
    case RbnfKindKind.Multiplier: {
      const divisor = rbnfKind.divisor;
      return checkedDivI64(number, divisor);
    }
    case RbnfKindKind.Modulus: {
      const divisor = rbnfKind.divisor;
      return checkedRemI64(number, divisor);
    }
    case RbnfKindKind.AbsoluteValue: {
      return wrappingAbsI64(number);
    }
    case RbnfKindKind.FractionalPart:
    case RbnfKindKind.Numerator: {
      return null;
    }
  }
  unreachable();
}

export function rbnfKindTransformF64(rbnfKind: RbnfKind, number: number, floorQuotient: boolean): number {
  switch (rbnfKind.kind) {
    case RbnfKindKind.SameValue: {
      return number;
    }
    case RbnfKindKind.Multiplier: {
      const divisor = rbnfKind.divisor;
      if (floorQuotient) return Math.floor(+(number / Number(divisor)));
      const divisor2 = rbnfKind.divisor;
      return number / Number(divisor2);
    }
    case RbnfKindKind.Modulus: {
      const divisor = rbnfKind.divisor;
      return number % Number(divisor);
    }
    case RbnfKindKind.IntegralPart: {
      return Math.floor(+number);
    }
    case RbnfKindKind.FractionalPart: {
      return number - Math.floor(+number);
    }
    case RbnfKindKind.AbsoluteValue: {
      return numberAbs(+number);
    }
    case RbnfKindKind.Numerator: {
      const denominator = rbnfKind.denominator;
      return Math.floor(+(number * denominator + 0.5));
    }
  }
  unreachable();
}

/** Returns the number that selects the plural form, cast to `i32` unless the rule writes that number. */
export function pluralValue(number: RbnfNumber, rule: Pinned<NFRule>): i64 {
  const divisor = rule.divisor;
  const all: Lasting<(NFSubstitution | null)[]> = rule.substitutions;
  let found: boolean = false;
  for (const item of all) {
    if (item === null) continue;
    const kind = item.kind;
    if (kind.kind === RbnfKindKind.Multiplier) {
      found = true;
      break;
    }
  }
  let holds: boolean = found;
  if (holds) {
    const all2: Lasting<(NFSubstitution | null)[]> = rule.substitutions;
    let found2: boolean = false;
    for (const item of all2) {
      if (item === null) continue;
      const kind = item.kind;
      const x2 = kind as RbnfKind;
      if (x2.kind === RbnfKindKind.Modulus) {
        found2 = true;
        break;
      }
    }
    holds = found2;
  }
  const isFloored = holds;
  if (number.kind === RbnfNumberKind.Int) {
    const number2 = number.value;
    const quotient: u64 = checkedDivU64(wrapU64(number2), divisor) ?? 0n;
    const isOutputNumber = number2 >= 0n && (isFloored || wrapU64(quotient * divisor) === wrapU64(number2));
    if (isOutputNumber && quotient <= PLURAL_VALUE_LIMIT) return wrapI64(quotient);
    return i64(int(quotient & 0xffffffffn) | 0);
  }
  const number2 = number.value;
  let value: number;
  let isOutputNumber: boolean;
  if (number2 >= 0 && number2 < 1) {
    value = Math.floor(+(number2 * Number(divisor) + 0.5));
    isOutputNumber = divisor === wrapU64(rule.baseValue);
  } else {
    const value2: number = number2 / Number(divisor);
    const all2: Lasting<(NFSubstitution | null)[]> = rule.substitutions;
    const all3: Lasting<(NFSubstitution | null)[]> = rule.substitutions;
    let found2: RbnfKind | null = null;
    for (const item of all3) {
      if (item === null) continue;
      found2 = item.kind;
      break;
    }
    const result: RbnfKind | null = found2;
    const isIntegralPart = result !== null && result.kind === RbnfKindKind.IntegralPart;
    value = value2;
    isOutputNumber = ((isIntegralPart || isFloored) && number2 > 0) || value2 === Math.floor(+value2);
  }
  if (isOutputNumber && numberAbs(+value) <= Number(PLURAL_VALUE_LIMIT)) return i64OfFloat(value);
  return i64(value < 2147483648 ? i32OfFloat(value) : -0x80000000);
}

/** Makes `text` end at `pos`, which is pinned to the bounds of the whole text. */
export function formatStateSeek(formatState: Pinned<FormatState>, pos: i64): void {
  const end = formatState.text.len();
  if (pos === i64(end)) return;
  const pos2 = usizeOf(wrapU64(minI64(maxI64(pos, 0n), i64(end + formatState.tail.length))));
  formatState.work = saturatingAddU32(formatState.work, Math.min(0 + Math.trunc(absDiff(end, pos2) / 0x200), 0x7fffffff) >>> 0);
  const all: Lasting<u16[]> = formatState.text.asSlice();
  if (pos2 <= all.length) {
    const following: Lasting<u16[]> = subarray(all, pos2);
    if (formatState.tail.length === 0) {
      let result: true | ThrownUErrorCode;
      try {
        formatState.tail.reserve(32);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
    }
    for (let i = following.length - 1; i >= 0; i--) {
      formatState.tail.push(following[i]);
    }
    formatState.text.truncate(pos2);
    return;
  }
  formatStateRestoreTail(formatState, pos2 - end);
}

export function formatStateInsert(formatState: Pinned<FormatState>, pos: i64, piece: Lasting<u16[]>): void {
  "use inline";
  if (piece.length !== 0) {
    formatStateSeek(formatState, pos);
    formatState.work = saturatingAddU32(formatState.work, Math.min(32 + 2 * piece.length, 0x7fffffff) >>> 0);
    formatState.text.addAll(piece);
    return;
  }
}

/** Moves `count` units from the tail to the end of `text`. */
export function formatStateRestoreTail(formatState: Pinned<FormatState>, count: usize): void {
  const kept2 = formatState.tail.length - count;
  let x: Lasting<u16[]>;
  if (kept2 <= formatState.tail.length) {
    const value: Lasting<u16[]> = subarray(formatState.tail.room, kept2, formatState.tail.length);
    x = value;
  } else {
    x = [];
  }
  const restored: Lasting<u16[]> = x;
  reversePart(restored, 0, restored.length);
  formatState.text.addAll(restored);
  formatState.tail.truncate(kept2);
}

export function formatStateFindRule(formatState: Pinned<FormatState>, set: Pinned<NFRuleSet>, number: RbnfNumber): Pinned<NFRule> | null {
  if (set.isFractionRuleSet)
    formatState.work = saturatingAddU32(formatState.work, Math.min(0 + Math.trunc(set.rules.length / 2), 0x7fffffff) >>> 0);
  switch (number.kind) {
    case RbnfNumberKind.Int: {
      const number2 = number.value;
      if (set.isFractionRuleSet as boolean) return nfRuleSetFindFractionRuleSetRule(set, Number(number2));
      const number3 = number.value;
      return nfRuleSetFindNormalRule(set, number3);
    }
    case RbnfNumberKind.Double: {
      const number2 = number.value;
      if (set.isFractionRuleSet as boolean) return nfRuleSetFindFractionRuleSetRule(set, number2);
      const number3 = number.value;
      return nfRuleSetFindDoubleRule(set, number3, formatState.rules);
    }
  }
  unreachable();
}

/** Returns the call of the rule for `number`, or `None` if there is no rule or the recursion limit is reached. */
export function formatStateEnterRuleSet(
  formatState: Pinned<FormatState>,
  set: Pinned<NFRuleSet>,
  number: RbnfNumber,
  pos: i64,
  recursionCount: i32,
): RuleCall | null {
  if (recursionCount >= RECURSION_LIMIT) {
    formatState.hasFailed = true as boolean;
    return null;
  }
  const x: Pinned<NFRule> | null = formatStateFindRule(formatState, set, number);
  if (x === null) return null;
  return new RuleCall(x, number, pos, cycleDetectorDefault(), (recursionCount + 1) | 0);
}

/** The limit of recursion covers neither `>>>` nor infinite numbers. Only digits and leading zeros use the stack. */
export function formatStateFormat(
  formatState: Pinned<FormatState>,
  set: Pinned<NFRuleSet>,
  number: RbnfNumber,
  pos: i64,
  recursionCount: i32,
): void {
  const outerPending = formatState.pending.length;
  let next: RuleCall | null = formatStateEnterRuleSet(formatState, set, number, pos, recursionCount);
  for (;;) {
    const x: RuleCall | null = next;
    const x2: [RuleCall, NFSubstitution] | null = x !== null ? formatStateApply(formatState, x) : null;
    let x3: [RuleCall, NFSubstitution] | null;
    if (x2 !== null) {
      x3 = x2;
    } else {
      const f = (): [RuleCall, NFSubstitution] | null => {
        const x4: [RuleCall, NFSubstitution] | null | undefined =
          formatState.pending.length > outerPending ? (formatState.pending.length > 0 ? formatState.pending.pop() : null) : undefined;
        if (x4 === undefined) return null;
        return x4;
      };
      x3 = f();
    }
    if (x3 === null) break;
    const call = x3[0];
    const sub = x3[1];
    next = formatStateSubstitute(formatState, call, sub);
  }
}

/** Inserts the rule text. Returns the last substitution and pushes the first of two on `pending`. */
export function formatStateApply(formatState: Pinned<FormatState>, call: RuleCall): [RuleCall, NFSubstitution] | null {
  if (formatState.work >= MAX_FORMAT_WORK) {
    formatState.hasFailed = true as boolean;
    formatState.isOverBudget = true as boolean;
    return null;
  }
  formatState.work = (formatState.work + 1) >>> 0;
  const rule = call.rule;
  const number = call.number;
  const pos = call.pos;
  let pluralStart: usize;
  let growth: i64;
  const part = rule.pluralPart;
  if (part !== null) {
    pluralStart = part.value.start;
    growth = formatStateInsertWithPluralPart(formatState, rule, part.value, number, pos);
  } else {
    formatStateInsert(formatState, pos, rule.ruleText.all());
    pluralStart = 0;
    growth = 0n;
  }
  const pluralStart2: usize = pluralStart;
  const growth2: i64 = growth;
  const callOf = (sub: NFSubstitution): [RuleCall, NFSubstitution] => {
    const pos2: i64 = wrapI64(wrapI64(pos + i64(sub.pos)) + (sub.pos > pluralStart2 ? growth2 : i64(0)));
    return [new RuleCall(call.rule, call.number, pos2, call.cycle, call.recursionCount), sub];
  };
  if (rule.substitutions[0] !== null && rule.substitutions[1] !== null) {
    const first = rule.substitutions[0]!;
    const second = rule.substitutions[1]!;
    formatState.pending.push(callOf(first));
    return callOf(second);
  }
  const first = rule.substitutions[0];
  return first !== null ? callOf(first) : null;
}

/** Returns the length of the inserted text minus the length of the rule text. */
export function formatStateInsertWithPluralPart(
  formatState: Pinned<FormatState>,
  rule: Pinned<NFRule>,
  part: PluralPart,
  number: RbnfNumber,
  pos: i64,
): i64 {
  const length = formatState.text.len() + formatState.tail.length;
  let x: Lasting<u16[]>;
  if (part.end <= rule.ruleText.length) {
    const value: Lasting<u16[]> = subarray(rule.ruleText.room, part.end, rule.ruleText.length);
    x = value;
  } else {
    x = [];
  }
  formatStateInsert(formatState, pos, x);
  formatState.work = saturatingAddU32(formatState.work, Math.min(16, 0x7fffffff) >>> 0);
  const selected = pinned(new Vec<u16>());
  if (!formatState.hasFailed) {
    const numberFormat: Pinned<DecimalFormat> | null = optionSoftSome_BoxDecimalFormat(formatState.formats.plural);
    if (numberFormat !== null) {
      const number2: i64 = pluralValue(number, rule);
      let result: usize | ThrownUErrorCode;
      try {
        result = pluralFormatFormat(part.format, numberFormat, number2, selected);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownUErrorCode)) {
        const cost = result as usize;
        formatState.work = saturatingAddU32(formatState.work, Math.min(cost, 0x7fffffff) >>> 0);
      } else {
        formatState.hasFailed = true as boolean;
      }
    }
  }
  formatStateInsert(formatState, pos, selected.all());
  let x2: Lasting<u16[]>;
  if (part.start <= rule.ruleText.length) {
    const value: Lasting<u16[]> = subarray(rule.ruleText.room, 0, part.start);
    x2 = value;
  } else {
    x2 = [];
  }
  formatStateInsert(formatState, pos, x2);
  return i64(formatState.text.len() + formatState.tail.length) - i64(length + rule.ruleText.length);
}

export function formatStateSubstitute(formatState: Pinned<FormatState>, call: RuleCall, sub: NFSubstitution): RuleCall | null {
  if (formatState.hasFailed as boolean) return null;
  const x = sub.target;
  switch (x.kind) {
    case TargetKind.RuleSet: {
      const set = x.value;
      return formatStateSubstituteByRules(formatState, call, sub.kind, set);
    }
    case TargetKind.NumberFormat: {
      const format = x.value;
      formatStateSubstituteByFormat(formatState, call, sub.kind, format);
      return null;
    }
    case TargetKind.None: {
      return null;
    }
  }
  unreachable();
}

export function formatStateSubstituteByFormat(formatState: Pinned<FormatState>, call: RuleCall, kind: RbnfKind, format: usize): void {
  const all: Lasting<(NFSubstitution | null)[]> = call.rule.substitutions;
  let found: boolean = false;
  for (const item of all) {
    if (item === null) continue;
    const kind2 = item.kind;
    if (kind2.kind === RbnfKindKind.Modulus) {
      found = true;
      break;
    }
  }
  const x = call.number;
  let number: RbnfNumber;
  if (x.kind === RbnfNumberKind.Int) {
    const number2 = x.value;
    const large: i64 | null = rbnfKindTransformI64(kind, number2);
    if (large !== null && number2 > MAX_INT64_IN_DOUBLE) {
      number = { kind: RbnfNumberKind.Int, value: large };
    } else if (large !== null) {
      number = { kind: RbnfNumberKind.Double, value: rbnfKindTransformF64(kind, Number(number2), found) };
    } else {
      return;
    }
  } else {
    const number2 = x.value;
    number = { kind: RbnfNumberKind.Double, value: rbnfKindTransformF64(kind, number2, found) };
  }
  const x2 = call.number as RbnfNumber;
  const checksStatus = x2.kind === RbnfNumberKind.Int || kind.kind === RbnfKindKind.Numerator;
  formatStateSeek(formatState, call.pos);
  const start = formatState.text.len();
  const format2: Pinned<DecimalFormat> | null = optionSoftSome_DecimalFormat(
    format < formatState.formats.decimal.length ? formatState.formats.decimal.room[format] : null,
  );
  if (format2 !== null) {
    const x3 = number as RbnfNumber;
    let result: true | ThrownUErrorCode;
    if (x3.kind === RbnfNumberKind.Int) {
      const number2 = x3.value;
      let result2: true | ThrownUErrorCode;
      try {
        decimalFormatFormatInt64(format2, number2, formatState.text);
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      result = result2;
    } else {
      const number2 = x3.value;
      let result2: true | ThrownUErrorCode;
      try {
        decimalFormatFormatDouble(format2, number2, formatState.text);
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      result = result2;
    }
    formatState.hasFailed = result instanceof ThrownUErrorCode && checksStatus;
  }
  const count = Math.max(formatState.text.len() - start, 0);
  formatState.work = saturatingAddU32(formatState.work, Math.min(count === 0 ? 16 : 48 + 2 * count, 0x7fffffff) >>> 0);
}

// Made by tools/from-rust/bun.sh.
import { bitOf, ch, floatOf, i64, int, rawEquals, subarray, u64, wrapI64, wrapU64 } from "dough";
import { allFrom, positionFrom } from "../rust/lists.ts";
import { encodeUtf16 } from "../rust/buf.ts";
import { Vec, isSameList, orderOfAll, partitionPoint, pinned, splitInclusiveList, vecCopied } from "../rust/vec.ts";
import {
  checkedAddI64,
  checkedDivI64,
  checkedMulI64,
  checkedRemI64,
  i32OfFloat,
  i64OfFloat,
  minI64,
  usizeOf,
  wrappingPowU64,
  wrappingRemI64,
} from "../rust/integers.ts";
import { numberAbs, numberClamp, numberIsInfinite, numberLn, numberPowi } from "../rust/formatting.ts";
import { checkedIlogU32, checkedRemU64, powI64 } from "../rust/rare.ts";
import { DEFAULT_RULE, GREATER, IMPROPER_FRACTION_RULE, INFINITY_RULE } from "./constants.ts";
import { NAN_RULE, NEGATIVE_NUMBER_RULE, PROPER_FRACTION_RULE, RBNF_SEMICOLON, RBNF_ZERO } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_PARSE_ERROR, X } from "./constants-3.ts";
import { DcfmtsymSymbol } from "./records-2.ts";
import { DecimalFormat, Descriptor, Formats } from "./records-3.ts";
import { NFRule, NFRuleSet, NFSubstitution, Owner } from "./records-7.ts";
import { RbnfKindKind } from "./records-8.ts";
import { RuleParser, Rules } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { skipWhiteSpace } from "./icu-common-patternprops.ts";
import { tryConcat_U16 } from "./model-bun-icu-common.ts";
import { smallUStringDeref, u16sTempSubString } from "./icu-common-unistr.ts";
import {
  decimalQuantityConvertToAccurateDouble,
  decimalQuantityDefault,
  decimalQuantitySetToDouble,
  decimalQuantityToFractionLong,
} from "./icu-i18n-number-decimalquantity.ts";
import { ruleParserExtractSubstitution, ruleParserParsePluralPart } from "./icu-i18n-rbnf-2.ts";
import { optionSoftSome_NFRule, optionSoftSome_OptionBoxNFRule } from "./icu-common-slice-ext.ts";

/** Returns (7, 10) for 9621.7, whose binary fraction is 0.7000000000007276. More than 15 digits can be a rounded 1/3. */
export function shortestFraction(number: number): [i64, i64] | null {
  const quantity = pinned(decimalQuantityDefault());
  decimalQuantitySetToDouble(quantity, number);
  if (quantity.isApproximate) decimalQuantityConvertToAccurateDouble(quantity);
  const places = 0 - Math.min(quantity.rReqPos, quantity.scale);
  return number > 0 && places <= 18 && ((((((quantity.scale + quantity.precision) | 0) - 1) | 0) + places) | 0) < 15
    ? [wrapI64(decimalQuantityToFractionLong(quantity, true)), powI64(10n, places >>> 0)]
    : null;
}

/** Returns the least common multiple modulo 2^64, or 0 if an operand is not positive. */
export function utilLcm(x: i64, y: i64): i64 {
  if (x <= 0n || y <= 0n) return 0n;
  let gcd: i64 = x;
  let rest: i64 = y;
  while (rest !== 0n) {
    const next: i64 = gcd % rest;
    gcd = rest;
    rest = next;
  }
  const value: i64 | null = checkedDivI64(x, gcd);
  return wrapI64((value !== null ? value : i64(0)) * y);
}

export function formatsDefault(): Formats {
  "use inline";
  return new Formats(new Vec<Pinned<DecimalFormat>>(), null);
}

/** Parses a number up to `end` or '>', ignoring white space, commas and periods. Also returns the rest. */
export function rbnfParseNumber(descriptor: Lasting<u16[]>, end: u16): [i64, Lasting<u16[]>] {
  let count = 0;
  for (const item of descriptor) {
    if (!(item !== end && item !== GREATER)) break;
    count++;
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>] =
    count <= descriptor.length ? [subarray(descriptor, 0, count), subarray(descriptor, count)] : [[], []];
  const digits: Lasting<u16[]> = x[0];
  const rest: Lasting<u16[]> = x[1];
  let sum: i64 | null = 0n;
  for (const item of digits) {
    if (sum === null) break;
    const soFar: i64 = sum;
    const f = (value: i64, given: u16): i64 | null => {
      switch (given) {
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57: {
          const x2: i64 | null = checkedMulI64(value, 10n);
          if (x2 === null) return null;
          return checkedAddI64(x2, i64((given - RBNF_ZERO) & 0xffff));
        }
        default: {
          let x2: boolean;
          switch (given) {
            case 9:
            case 10:
            case 11:
            case 12:
            case 13:
            case 32:
            case 133:
            case 8206:
            case 8207:
            case 8232:
            case 8233: {
              x2 = true;
              break;
            }
            default: {
              x2 = false;
            }
          }
          const x22: boolean = x2;
          return x22 || given === 44 || given === 46 ? value : null;
        }
      }
    };
    sum = f(soFar, item);
  }
  if (sum === null) throw new ThrownUErrorCode(U_PARSE_ERROR);
  return [sum, rest];
}

/** Returns the exponent of the highest power of `radix` that does not exceed `base_value`, if logarithms suffice to tell. */
export function expectedExponent(baseValue: i64, radix: i32): i16 {
  if (baseValue < 1n) return 0;
  if (baseValue >= 0n && baseValue <= 0xffffffffn) {
    const small = int(baseValue);
    const exponent: u32 | null = radix >= 0 ? checkedIlogU32(small, radix) : null;
    if (exponent !== null) return (exponent << 16) >> 16;
  }
  const ln = (number: number): number => numberLn(+number);
  const d: number = ln(Number(baseValue)) / ln(radix as number);
  const exponent = ((d < 2147483648 ? i32OfFloat(d) : -0x80000000) << 16) >> 16;
  const next = ((exponent + 1) << 16) >> 16;
  if (wrapI64(wrappingPowU64(u64(radix >>> 0), next & 0xffff)) <= baseValue) return next;
  return exponent;
}

/** Also returns the text after the descriptor. ICU4C: nfrule.cpp, NFRule::parseRuleDescriptor */
export function descriptorParse(description: Lasting<u16[]>): [Descriptor, Lasting<u16[]>] {
  const of = (baseValue: i64, decimalPoint: u16): Descriptor => new Descriptor(baseValue, 1n, decimalPoint);
  let count = 0;
  for (const item of description) {
    if (item === 58) break;
    count++;
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>] =
    count <= description.length ? [subarray(description, 0, count), subarray(description, count)] : [[], []];
  if (!(x[1].length >= 1)) {
    const x2 = of(0n, 0);
    const all: Lasting<u16[]> = [39];
    const has = description.length >= 1 && isSameList(subarray(description, 0, 1), all, (x, y) => x === y);
    return [x2, has ? subarray(description, 1) : description];
  }
  const descriptor: Lasting<u16[]> = x[0];
  const text: Lasting<u16[]> = subarray(x[1], 1);
  let descriptor2: Descriptor;
  if (descriptor.length === 3 && descriptor[0] === RBNF_ZERO && descriptor[2] === X) {
    const point = descriptor[1];
    descriptor2 = of(PROPER_FRACTION_RULE, point);
  } else if (descriptor.length === 3 && descriptor[0] === X && descriptor[2] === X) {
    const point = descriptor[1];
    descriptor2 = of(IMPROPER_FRACTION_RULE, point);
  } else if (descriptor.length === 3 && descriptor[0] === X && descriptor[2] === RBNF_ZERO) {
    const point = descriptor[1];
    descriptor2 = of(DEFAULT_RULE, point);
  } else if (descriptor.length >= 2 && descriptor[0] >= 48 && descriptor[0] <= 57 && descriptor[descriptor.length - 1] === X) {
    descriptor2 = of(0n, 0);
  } else if (descriptor.length >= 1 && descriptor[0] >= 48 && descriptor[0] <= 57) {
    descriptor2 = descriptorParseBaseValue(descriptor);
  } else {
    const all: Lasting<u16[]> = encodeUtf16("-x");
    const count2 = descriptor.length;
    if (count2 === all.length && allFrom(0, count2, i => descriptor[i] === all[i])) {
      descriptor2 = of(NEGATIVE_NUMBER_RULE, 0);
    } else {
      const all2: Lasting<u16[]> = encodeUtf16("NaN");
      const count3 = descriptor.length;
      if (count3 === all2.length && allFrom(0, count3, i => descriptor[i] === all2[i])) {
        descriptor2 = of(NAN_RULE, 0);
      } else {
        const all3: Lasting<u16[]> = encodeUtf16("Inf");
        const count4 = descriptor.length;
        if (count4 === all3.length && allFrom(0, count4, i => descriptor[i] === all3[i])) {
          descriptor2 = of(INFINITY_RULE, 0);
        } else {
          descriptor2 = of(0n, 0);
        }
      }
    }
  }
  const from = skipWhiteSpace(text, 0);
  let x2: Lasting<u16[]>;
  if (from <= text.length) {
    const value: Lasting<u16[]> = subarray(text, from);
    x2 = value;
  } else {
    x2 = [];
  }
  const text2: Lasting<u16[]> = x2;
  const all: Lasting<u16[]> = [39];
  const has = text2.length >= 1 && isSameList(subarray(text2, 0, 1), all, (x, y) => x === y);
  return [descriptor2, has ? subarray(text2, 1) : text2];
}

/** Parses the base value, an optional '/' and radix, and any '>', each of which lowers the exponent by one. */
export function descriptorParseBaseValue(descriptor: Lasting<u16[]>): Descriptor {
  const x: [i64, Lasting<u16[]>] = rbnfParseNumber(descriptor, 47);
  const baseValue: i64 = x[0];
  let rest: Lasting<u16[]> = x[1];
  let radix: i32 = 10;
  const all: Lasting<u16[]> = [47];
  const has = rest.length >= 1 && isSameList(subarray(rest, 0, 1), all, (x, y) => x === y);
  if (has) {
    const afterSlash: Lasting<u16[]> = subarray(rest, 1);
    let number: i64;
    const x2: [i64, Lasting<u16[]>] = rbnfParseNumber(afterSlash, GREATER);
    const lhs: i64 = x2[0];
    const lhs2: Lasting<u16[]> = x2[1];
    number = lhs;
    rest = lhs2;
    radix = int(number & 0xffffffffn) | 0;
    if (radix === 0) throw new ThrownUErrorCode(U_PARSE_ERROR);
  }
  let exponent: i16 = expectedExponent(baseValue, radix);
  for (const unit of rest) {
    if (unit !== GREATER || exponent <= 0) throw new ThrownUErrorCode(U_PARSE_ERROR);
    exponent = ((exponent - 1) << 16) >> 16;
  }
  return new Descriptor(baseValue, wrappingPowU64(u64(radix >>> 0), exponent & 0xffff), 0);
}

/** Creates the default rule for infinity or NaN. */
export function nfRuleFromSymbol(baseValue: i64, symbol: Lasting<u16[]>): NFRule {
  const from = skipWhiteSpace(symbol, 0);
  let x: Lasting<u16[]>;
  if (from <= symbol.length) {
    const value: Lasting<u16[]> = subarray(symbol, from);
    x = value;
  } else {
    x = [];
  }
  const all: Lasting<u16[]> = [39];
  const has = x.length >= 1 && isSameList(subarray(x, 0, 1), all, (x, y) => x === y);
  const text: Lasting<u16[]> = has ? subarray(x, 1) : x;
  return new NFRule(baseValue, 1n, vecCopied<u16>(text), [null, null], null);
}

export function nfRuleSetBaseValue(nfRule: Pinned<NFRule>, baseValue: i64): void {
  nfRule.baseValue = baseValue;
  const exponent = expectedExponent(baseValue, 10);
  nfRule.divisor = wrappingPowU64(u64(10 >>> 0), exponent & 0xffff);
  const all: Lasting<(NFSubstitution | null)[]> = nfRule.substitutions;
  for (let i = 0; i < 2; i++) {
    const item: NFSubstitution | null = all[i];
    if (item === null) continue;
    const x = all[i]!.kind;
    if (x.kind === RbnfKindKind.Multiplier || x.kind === RbnfKindKind.Modulus) {
      let divisor: i64 = x.divisor;
      divisor = wrapI64(nfRule.divisor);
      all[i] = all[i]!.withKind({ kind: RbnfKindKind.Multiplier, divisor });
    }
  }
}

/** "100: << hundred[ >>];" is split into rules for 100 and 101, and 200 rolls back to the rule for 100. */
export function nfRuleShouldRollBack(nfRule: Pinned<NFRule>, number: i64): boolean {
  const divides = (number2: i64): boolean => checkedRemI64(number2, wrapI64(nfRule.divisor)) === 0n;
  const all: Lasting<(NFSubstitution | null)[]> = nfRule.substitutions;
  let found: boolean = false;
  for (const item of all) {
    if (item === null) continue;
    const kind = item.kind;
    if (kind.kind === RbnfKindKind.Modulus) {
      found = true;
      break;
    }
  }
  return found && divides(number) && !divides(nfRule.baseValue);
}

export function nfRuleSetNonNumericalRule(nfRuleSet: Pinned<NFRuleSet>, baseValue: i64): Pinned<NFRule> | null {
  "use inline";
  const at = usizeOf(wrapU64(~baseValue));
  const x: Pinned<NFRule> | null | undefined = optionSoftSome_OptionBoxNFRule(at < 6 ? nfRuleSet.nonNumericalRules[at] : undefined);
  if (x === undefined) return null;
  return x;
}

/** A rule for fractions replaces an earlier one only if it `has_point_of_locale`. */
export function nfRuleSetAddRule(nfRuleSet: Pinned<NFRuleSet>, rule: Pinned<NFRule>, hasPointOfLocale: boolean): void {
  if (rule.baseValue >= 0n) {
    nfRuleSet.rules.push(rule);
    return;
  }
  const isForFractions = rule.baseValue >= DEFAULT_RULE && rule.baseValue <= IMPROPER_FRACTION_RULE;
  const at = usizeOf(wrapU64(~rule.baseValue));
  if (at < 6 && (nfRuleSet.nonNumericalRules[at] === null || !isForFractions || hasPointOfLocale)) nfRuleSet.nonNumericalRules[at] = rule;
}

/** Gives each rule without a base value the preceding value plus one, or the same value in a fraction rule set. */
export function nfRuleSetAssignBaseValues(nfRuleSet: Pinned<NFRuleSet>): void {
  let next: i64 = 0n;
  const all: Lasting<Pinned<NFRule>[]> = nfRuleSet.rules.all();
  for (const rule of all) {
    if (rule.baseValue === 0n) {
      nfRuleSetBaseValue(rule, next);
    } else if (rule.baseValue < next) {
      throw new ThrownUErrorCode(U_PARSE_ERROR);
    }
    next = wrapI64(rule.baseValue + i64(bitOf(!nfRuleSet.isFractionRuleSet)));
  }
}

/** Finds the first rule below the last base value that makes the fraction an integer of up to 15 digits. */
export function nfRuleSetFindExactDenominatorRule(nfRuleSet: Pinned<NFRuleSet>, numerator: i64, denominator: i64): Pinned<NFRule> | null {
  if (!(nfRuleSet.rules.length > 0 && nfRuleSet.rules.room[0].baseValue !== 0n)) return null;
  if (!(nfRuleSet.rules.length > 0)) return null;
  const last = nfRuleSet.rules.room[nfRuleSet.rules.length - 1].baseValue;
  while (numerator % 2n === 0n && denominator % 2n === 0n) {
    numerator = numerator / 2n;
    denominator = denominator / 2n;
  }
  while (numerator % 5n === 0n && denominator % 5n === 0n) {
    numerator = numerator / 5n;
    denominator = denominator / 5n;
  }
  const count = Math.max(nfRuleSet.rules.length + 1 - 2, 0);
  let found: [Pinned<NFRule>, Pinned<NFRule>] | null = null;
  for (let i = 0; i < count; i++) {
    const rule = nfRuleSet.rules.room[i];
    const base = rule.baseValue;
    let holds: boolean = base < last && checkedRemI64(base, denominator) === 0n;
    if (holds) {
      const x = wrapI64((base / denominator) * numerator);
      holds = x >= 1n && x < powI64(10n, 15);
    }
    if (holds) {
      found = [nfRuleSet.rules.room[i], nfRuleSet.rules.room[i + 1]];
      break;
    }
  }
  const result: [Pinned<NFRule>, Pinned<NFRule>] | null = found;
  if (result === null) return null;
  const rule = result[0];
  const next = result[1];
  const usesNext = next.baseValue === rule.baseValue && wrapI64((rule.baseValue / denominator) * numerator) !== 1n;
  return usesNext ? next : rule;
}

/** Finds the closest denominator. Of two rules with that base value, the first is for the numerator 1. */
export function nfRuleSetFindFractionRuleSetRule(nfRuleSet: Pinned<NFRuleSet>, number: number): Pinned<NFRule> | null {
  const multiple = nfRuleSet.leastCommonMultiple;
  if (multiple === 0n) return null;
  const numerator: i64 = i64OfFloat(
    numberClamp(+(number * Number(multiple) + 0.5), +-(numberPowi(+2, ((53 | 0) + 1) | 0) - 1), +(numberPowi(+2, ((53 | 0) + 1) | 0) - 1)),
  );
  const difference: i64 = i64OfFloat(
    numberClamp(+floatOf(0x7fefffffffffffffn), +-(numberPowi(+2, ((53 | 0) + 1) | 0) - 1), +(numberPowi(+2, ((53 | 0) + 1) | 0) - 1)),
  );
  let difference2: i64 = difference as i64;
  let winner: usize = 0 as usize;
  const all: Lasting<Pinned<NFRule>[]> = nfRuleSet.rules.all();
  for (let index = 0; index < all.length; index++) {
    const rule = all[index];
    const remainder: i64 = wrappingRemI64(wrapI64(numerator * rule.baseValue), multiple);
    const distance: i64 = minI64(remainder, wrapI64(multiple - remainder));
    if (distance < difference2) {
      difference2 = distance;
      winner = index as usize;
      if (difference2 === 0n) break;
    }
  }
  let x: Lasting<Pinned<NFRule>[]>;
  if (winner <= nfRuleSet.rules.length) {
    const value: Lasting<Pinned<NFRule>[]> = subarray(nfRuleSet.rules.room, winner, nfRuleSet.rules.length);
    x = value;
  } else {
    x = [];
  }
  const rules: Lasting<Pinned<NFRule>[]> = x;
  if (rules.length >= 2) {
    const rule = rules[0];
    const next = rules[1];
    if (next.baseValue === rule.baseValue) {
      const numerator2: number = Number(rule.baseValue) * number;
      if (numerator2 < 0.5 || numerator2 >= 2) return next;
    }
  }
  return rules.length > 0 ? rules[0] : null;
}

export function nfRuleSetFindNormalRule(nfRuleSet: Pinned<NFRuleSet>, number: i64): Pinned<NFRule> | null {
  if (number < 0n) {
    const rule: Pinned<NFRule> | null = nfRuleSetNonNumericalRule(nfRuleSet, NEGATIVE_NUMBER_RULE);
    if (rule !== null) return rule;
    number = wrapI64(0n - number);
  }
  const high = nfRuleSet.rules.length;
  let low: usize = 0 as usize;
  let high2: usize = high as usize;
  while (low < high2) {
    const middle = 0 + Math.trunc((low + high2) / 2);
    const x: Pinned<NFRule> | null = optionSoftSome_NFRule(middle < nfRuleSet.rules.length ? nfRuleSet.rules.room[middle] : null);
    if (x === null) return null;
    const x2 = x.baseValue < number ? -1 : bitOf(x.baseValue > number);
    if (x2 < 0) {
      low = middle + 1;
    } else {
      if (x2 === 0) return x;
      high2 = middle;
    }
  }
  let x: Lasting<Pinned<NFRule>[]>;
  if (high2 <= nfRuleSet.rules.length) {
    const value: Lasting<Pinned<NFRule>[]> = subarray(nfRuleSet.rules.room, 0, high2);
    x = value;
  } else {
    x = [];
  }
  if (x.length > 0) {
    const rule = x[x.length - 1];
    const before: Lasting<Pinned<NFRule>[]> = subarray(x, 0, x.length - 1);
    if (nfRuleShouldRollBack(rule, number)) return before.length > 0 ? before[before.length - 1] : null;
  }
  if (x.length > 0) {
    const rule = x[x.length - 1];
    return rule;
  }
  if (!(x.length > 0) && nfRuleSet.rules.length === 0) return nfRuleSetNonNumericalRule(nfRuleSet, DEFAULT_RULE);
  return null;
}

export function nfRuleSetFindDoubleRule(nfRuleSet: Pinned<NFRuleSet>, number: number, owner: Pinned<Rules>): Pinned<NFRule> | null {
  if (!rawEquals(number, number)) return nfRuleSetNonNumericalRule(nfRuleSet, NAN_RULE) ?? owner.defaultNanRule;
  if (number < 0) {
    const rule: Pinned<NFRule> | null = nfRuleSetNonNumericalRule(nfRuleSet, NEGATIVE_NUMBER_RULE);
    if (rule !== null) return rule;
  }
  const number2: number = numberAbs(+number);
  if (numberIsInfinite(+number2)) return nfRuleSetNonNumericalRule(nfRuleSet, INFINITY_RULE) ?? owner.defaultInfinityRule;
  if (number2 !== Math.floor(+number2)) {
    if (number2 < 1) {
      const rule: Pinned<NFRule> | null = nfRuleSetNonNumericalRule(nfRuleSet, PROPER_FRACTION_RULE);
      if (rule !== null) return rule;
    }
    const rule: Pinned<NFRule> | null = nfRuleSetNonNumericalRule(nfRuleSet, IMPROPER_FRACTION_RULE);
    if (rule !== null) return rule;
  }
  const x: Pinned<NFRule> | null = nfRuleSetNonNumericalRule(nfRuleSet, DEFAULT_RULE);
  return x !== null
    ? x
    : nfRuleSetFindNormalRule(
        nfRuleSet,
        i64OfFloat(numberClamp(+(number2 + 0.5), +-(numberPowi(+2, ((53 | 0) + 1) | 0) - 1), +(numberPowi(+2, ((53 | 0) + 1) | 0) - 1))),
      );
}

/** Returns the index of the first rule set named `name`. */
export function ruleParserFindRuleSet(ruleParser: Pinned<RuleParser>, name: Lasting<u16[]>): usize {
  const at = partitionPoint(
    ruleParser.names.room,
    0,
    ruleParser.names.length,
    (named: [Lasting<u16[]>, usize]): boolean => orderOfAll<u16>(named[0], name, (x, y) => (x < y ? -1 : bitOf(x > y))) < 0,
  );
  const found: [Lasting<u16[]>, usize] | null = at < ruleParser.names.length ? ruleParser.names.room[at] : null;
  if (!(found !== null && isSameList<u16>(found[0], name, (x, y) => x === y))) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return found[1];
}

export function ruleParserParseRules(ruleParser: Pinned<RuleParser>, index: usize, description: Lasting<u16[]>): NFRuleSet {
  let x: boolean;
  if (index < ruleParser.isFractionRuleSet.length) {
    const value = ruleParser.isFractionRuleSet.room[index];
    x = value;
  } else {
    x = false;
  }
  const set = pinned(new NFRuleSet(new Vec<Pinned<NFRule>>(), [null, null, null, null, null, null], x, 0n));
  const addsRule = (given: u16): boolean => given === RBNF_SEMICOLON || given === 91;
  let count = 0;
  for (const item of description) {
    if (!addsRule(item)) continue;
    count++;
  }
  set.rules.reserve(Math.min(count, 2000));
  const all: Lasting<Lasting<u16[]>[]> = splitInclusiveList(description, (given: u16): boolean => given === RBNF_SEMICOLON);
  for (const rule of all) {
    const all2: Lasting<u16[]> = [RBNF_SEMICOLON];
    const has = rule.length >= 1 && isSameList(subarray(rule, rule.length - 1), all2, (x, y) => x === y);
    const rule2: Lasting<u16[]> = has ? subarray(rule, 0, rule.length - 1) : rule;
    ruleParserMakeRules(ruleParser, set, index, rule2);
  }
  const x2 = nfRuleSetAssignBaseValues(set);
  return set.moved();
}

/** Adds one rule, or two for "[a|b]": the first has the optional `b` in place of the brackets, the second `a`. */
export function ruleParserMakeRules(
  ruleParser: Pinned<RuleParser>,
  set: Pinned<NFRuleSet>,
  index: usize,
  description: Lasting<u16[]>,
): void {
  const x: [Descriptor, Lasting<u16[]>] = descriptorParse(description);
  const descriptor = x[0];
  const text: Lasting<u16[]> = x[1];
  let baseValue: i64 = descriptor.baseValue;
  const divisor = descriptor.divisor;
  const owner = new Owner(index, set.isFractionRuleSet, set.rules.length >= 1 ? set.rules.length - 1 : null);
  let x2: Lasting<u16[]>;
  if (DcfmtsymSymbol.DecimalSeparator < 13) {
    const value: Lasting<u16[]> = smallUStringDeref(ruleParser.symbols.symbols[DcfmtsymSymbol.DecimalSeparator]);
    x2 = value;
  } else {
    x2 = [];
  }
  const separator: Lasting<u16[]> = x2;
  const separator2 = 0 < separator.length ? separator[0] : 0xffff;
  const add = (baseValue2: i64, decimalPoint: u16, parts: Lasting<Lasting<u16[]>[]>): void => {
    const rule = pinned(new NFRule(baseValue2, divisor, tryConcat_U16(parts), [null, null], null));
    ruleParserExtractSubstitutions(ruleParser, rule, owner);
    nfRuleSetAddRule(set, rule, decimalPoint === separator2);
  };
  const find = (wanted: u32): usize | null => positionFrom(0, text.length, i => text[i] === (wanted & 0xffff));
  const allowsBrackets = baseValue === IMPROPER_FRACTION_RULE || baseValue === DEFAULT_RULE || baseValue >= 0n;
  const x3: usize | null = find(ch("["));
  let x4: [usize, usize] | null;
  if (x3 !== null) {
    const f = (open: usize): [usize, usize] | null => {
      const x5: usize | null = find(ch("]"));
      if (x5 === null) return null;
      return [open, x5];
    };
    x4 = f(x3);
  } else {
    x4 = null;
  }
  let x5: [usize, usize] | null;
  if (x4 !== null) {
    const open = x4[0];
    const close = x4[1];
    x5 = open < close && allowsBrackets ? x4 : null;
  } else {
    x5 = null;
  }
  if (x5 === null) {
    add(baseValue, descriptor.decimalPoint, [text]);
    return;
  }
  const open = x5[0];
  const close = x5[1];
  let x6: Lasting<u16[]>;
  if (open <= text.length) {
    const value: Lasting<u16[]> = subarray(text, 0, open);
    x6 = value;
  } else {
    x6 = [];
  }
  const x8: usize | null = find(ch("|"));
  const from = close + 1;
  let x7: Lasting<u16[]>;
  if (from <= text.length) {
    const value: Lasting<u16[]> = subarray(text, from);
    x7 = value;
  } else {
    x7 = [];
  }
  const before: Lasting<u16[]> = x6;
  const after: Lasting<u16[]> = x7;
  let baseValues: [i64, i64] | null;
  switch (baseValue) {
    case 0n: {
      baseValues = null;
      break;
    }
    case IMPROPER_FRACTION_RULE: {
      baseValues = [PROPER_FRACTION_RULE, IMPROPER_FRACTION_RULE];
      break;
    }
    case DEFAULT_RULE: {
      baseValues = [DEFAULT_RULE, IMPROPER_FRACTION_RULE];
      break;
    }
    default: {
      const base = baseValue as i64;
      const x9: u64 | null = checkedRemU64(wrapU64(base), divisor);
      if (x9 === null) throw new ThrownUErrorCode(U_PARSE_ERROR);
      const next: i64 = wrapI64(base + i64(bitOf(!owner.isFractionRuleSet)));
      baseValues = x9 === 0n ? [base, next] : null;
    }
  }
  if (baseValues !== null) {
    const firstBase = baseValues[0];
    const secondBase = baseValues[1];
    let x9: Lasting<u16[]> | null;
    if (x8 !== null) {
      const start = x8 + 1;
      x9 = u16sTempSubString(text, start, Math.max(close - start, 0));
    } else {
      x9 = null;
    }
    add(firstBase, 0, [before, x9 !== null ? x9 : [], after]);
    baseValue = secondBase;
  }
  const start = open + 1;
  const optional: Lasting<u16[]> = u16sTempSubString(text, start, Math.max((x8 ?? close) - start, 0));
  add(baseValue, descriptor.decimalPoint, [before, optional, after]);
}

export function ruleParserExtractSubstitutions(ruleParser: Pinned<RuleParser>, rule: Pinned<NFRule>, owner: Owner): void {
  const x: [NFSubstitution | null, true | ThrownUErrorCode] = ruleParserExtractSubstitution(ruleParser, rule, owner);
  const first: NFSubstitution | null = x[0];
  const status: true | ThrownUErrorCode = x[1];
  if (status instanceof ThrownUErrorCode) throw status;
  if (first !== null) {
    const x2: [NFSubstitution | null, true | ThrownUErrorCode] = ruleParserExtractSubstitution(ruleParser, rule, owner);
    const second: NFSubstitution | null = x2[0];
    const status2: true | ThrownUErrorCode = x2[1];
    if (second === null || first.kind.kind !== second.kind.kind) {
      if (status2 instanceof ThrownUErrorCode) throw status2;
    }
    const group: [NFSubstitution | null, NFSubstitution | null] = [first, second];
    rule.substitutions[0] = group[0];
    rule.substitutions[1] = group[1];
  }
  if (rule.ruleText.all().includes(36)) rule.pluralPart = ruleParserParsePluralPart(ruleParser, rule.ruleText.all());
}

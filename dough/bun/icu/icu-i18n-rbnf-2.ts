// Made by tools/from-rust/bun.sh.
import { bitOf, i64, subarray, wrapI64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom, positionFrom } from "../rust/lists.ts";
import { encodeUtf16 } from "../rust/buf.ts";
import { Vec, isSameList, pinned, roomy, splitInclusiveList, vecCopied } from "../rust/vec.ts";
import { boxed } from "../rust/pointers.ts";
import { EQUALS, FIND_TARGET_POUND, GREATER, LESS } from "./constants.ts";
import { NEGATIVE_NUMBER_RULE, RBNF_PERCENT, RBNF_SEMICOLON, RBNF_ZERO } from "./constants-2.ts";
import {
  UPLURAL_TYPE_CARDINAL,
  UPLURAL_TYPE_ORDINAL,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_PARSE_ERROR,
  U_UNSUPPORTED_ERROR,
} from "./constants-3.ts";
import { DecimalFormat } from "./records-3.ts";
import { NFRule, NFSubstitution, Owner } from "./records-7.ts";
import { PluralPart, PluralRules, RbnfKindKind } from "./records-8.ts";
import type { RbnfKind } from "./records-8.ts";
import { RuleParser } from "./records-9.ts";
import { TargetKind } from "./records-10.ts";
import type { Target } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_25_25_LENIENT_2D_PARSE_3A, BYTES_25_DEFAULT, BYTES_40_NOPARSE } from "./literals.ts";
import { INIT_DEFAULT_RULE_SET_TABLE, MAKE_SUBSTITUTION_TABLE, NEW_TABLE_3, REMOVE_LENIENT_PARSE_RULES_TABLE } from "./tables-2.ts";
import { ORDINALS } from "./tables-6.ts";
import { withByDigitsOfRbnfKind } from "./members.ts";
import { fromLatin1_16, fromLatin1_8 } from "./icu-common-utf16.ts";
import { skipWhiteSpace } from "./icu-common-patternprops.ts";
import { newPluralFormat } from "./icu-i18n-plurfmt.ts";
import { numberFormatCreateDecimalInstance } from "./icu-i18n-numfmt.ts";
import { decimalFormatWithPattern } from "./icu-i18n-decimfmt.ts";
import { u16sTempSubString } from "./icu-common-unistr.ts";
import { ruleParserFindRuleSet } from "./icu-i18n-rbnf.ts";
import { pluralRulesCardinal, pluralRulesLoad } from "./icu-i18n-plurrule-2.ts";
import { removeRange_U16 } from "./icu-common-slice-ext.ts";

export function ruleParserParsePluralPart(ruleParser: Pinned<RuleParser>, text: Lasting<u16[]>): Gc<Ref<PluralPart>> | null {
  "use cold";
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, text.length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= text.length) {
      const value: Lasting<u16[]> = subarray(text, item);
      x = value;
    } else {
      x = [];
    }
    const all: Lasting<u16[]> = [36, 40];
    if (x.length >= 2 && isSameList<u16>(subarray(x, 0, 2), all, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  let x: usize | null;
  if (result !== null) {
    const lent2: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([result, text.length]);
    const from2 = lent2.value[0];
    const end2 = lent2.value[1];
    let found2: usize | null = null;
    for (let item = from2; item < end2; item++) {
      let x2: Lasting<u16[]>;
      if (item <= text.length) {
        const value: Lasting<u16[]> = subarray(text, item);
        x2 = value;
      } else {
        x2 = [];
      }
      const x22: Lasting<u16[]> = x2;
      const all: Lasting<u16[]> = [41, 36];
      if (x22.length >= 2 && isSameList<u16>(subarray(x22, 0, 2), all, (x, y) => x === y)) {
        found2 = item;
        break;
      }
    }
    const result2: usize | null = found2;
    x = result2;
  } else {
    x = null;
  }
  if (!(result !== null && x !== null)) return null;
  const close = x;
  const lent2: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([result, text.length]);
  const from2 = lent2.value[0];
  const end2 = lent2.value[1];
  let found2: usize | null = null;
  for (let item = from2; item < end2; item++) {
    let x2: Lasting<u16[]>;
    if (item <= text.length) {
      const value: Lasting<u16[]> = subarray(text, item);
      x2 = value;
    } else {
      x2 = [];
    }
    const x22: Lasting<u16[]> = x2;
    const all: Lasting<u16[]> = [44];
    if (x22.length >= 1 && isSameList<u16>(subarray(x22, 0, 1), all, (x, y) => x === y)) {
      found2 = item;
      break;
    }
  }
  const result2: usize | null = found2;
  if (result2 === null) throw new ThrownUErrorCode(U_PARSE_ERROR);
  const isType = (name: string): boolean => {
    const from3 = result + 2;
    let x2: Lasting<u16[]>;
    if (from3 <= text.length) {
      const value: Lasting<u16[]> = subarray(text, from3);
      x2 = value;
    } else {
      x2 = [];
    }
    const x22: Lasting<u16[]> = x2;
    let rest: Lasting<u16[]> = x22;
    const all: Lasting<u16[]> = encodeUtf16(name);
    let found3: boolean = true;
    for (const item of all) {
      const left: Lasting<u16[]> = rest;
      if (left.length > 0) rest = subarray(left, 1);
      if (!(left.length > 0 && left[0] === item)) {
        found3 = false;
        break;
      }
    }
    return found3;
  };
  const x2 = isType("cardinal");
  const x3 = isType("ordinal");
  let pluralType: i32;
  if (x2) {
    pluralType = UPLURAL_TYPE_CARDINAL;
  } else if (x3) {
    pluralType = UPLURAL_TYPE_ORDINAL;
  } else {
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  let x4: Pinned<PluralRules>;
  if (pluralType === UPLURAL_TYPE_CARDINAL) {
    x4 = pluralRulesCardinal(ruleParser.locale);
  } else if (pluralType === UPLURAL_TYPE_ORDINAL) {
    x4 = pluralRulesLoad(ruleParser.locale, ORDINALS);
  } else {
    throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  }
  if (ruleParser.formats.plural === null) {
    let result3: Pinned<DecimalFormat> | ThrownUErrorCode;
    try {
      result3 = pinned(numberFormatCreateDecimalInstance(ruleParser.locale));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    let format: Pinned<DecimalFormat> | ThrownUErrorCode = result3;
    const value = format;
    let x5: Pinned<DecimalFormat>;
    if (!(value instanceof ThrownUErrorCode)) {
      x5 = value;
    } else {
      const code = value.error;
      throw new ThrownUErrorCode(code);
    }
    ruleParser.formats.plural = x5;
  }
  const start = result2 + 1;
  const pattern: Lasting<u16[]> = u16sTempSubString(text, start, Math.max(close - start, 0));
  const part = new PluralPart(newPluralFormat(x4, pattern), result, close + 2);
  const x5: Gc<Ref<PluralPart>> = boxed<PluralPart>(part);
  return x5;
}

/** Removes the first token from the rule text. ICU4C: nfrule.cpp, NFRule::extractSubstitution */
export function ruleParserExtractSubstitution(
  ruleParser: Pinned<RuleParser>,
  rule: Pinned<NFRule>,
  owner: Owner,
): [NFSubstitution | null, true | ThrownUErrorCode] {
  const isText2 = (given: u16): boolean => !(given === LESS || given === GREATER || given === EQUALS);
  const all: Lasting<u16[]> = rule.ruleText.all();
  let count = 0;
  for (const item of all) {
    if (!isText2(item)) break;
    count++;
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>] =
    count <= rule.ruleText.length
      ? [subarray(rule.ruleText.room, 0, count), subarray(rule.ruleText.room, count, rule.ruleText.length)]
      : [[], []];
  const before: Lasting<u16[]> = x[0];
  const token: Lasting<u16[]> = x[1];
  let length: usize | null;
  if (token.length >= 3 && token[0] === GREATER && token[1] === GREATER && token[2] === GREATER) {
    length = 3;
  } else if (token.length >= 1) {
    const sign = token[0];
    const rest: Lasting<u16[]> = subarray(token, 1);
    const x2: usize | null = positionFrom(0, rest.length, i => rest[i] === sign);
    let x3: usize | null;
    if (x2 !== null) {
      const x4 = x2 + 2;
      let holds: boolean = sign === LESS;
      if (holds) {
        const at = x2 + 1;
        holds = (at < rest.length ? rest[at] : 0xffff) === LESS;
      }
      x3 = x4 + bitOf(holds);
    } else {
      x3 = null;
    }
    length = x3;
  } else {
    length = null;
  }
  if (length === null) return [null, true];
  const length2 = length as usize;
  const start = before.length;
  let x2: Lasting<u16[]>;
  if (length2 <= token.length) {
    const value: Lasting<u16[]> = subarray(token, 0, length2);
    x2 = value;
  } else {
    x2 = [];
  }
  const extracted: [NFSubstitution | null, true | ThrownUErrorCode] = ruleParserMakeSubstitution(ruleParser, start, rule, owner, x2);
  removeRange_U16(rule.ruleText, [start, start + length2]);
  return extracted;
}

export function ruleParserMakeSubstitution(
  ruleParser: Pinned<RuleParser>,
  pos: usize,
  rule: Pinned<NFRule>,
  owner: Owner,
  token: Lasting<u16[]>,
): [NFSubstitution | null, true | ThrownUErrorCode] {
  const isTriple = isSameList<u16>(token, [GREATER, GREATER, GREATER], (x, y) => x === y);
  const divisor: i64 = wrapI64(rule.divisor);
  let x2: u16;
  if (0 < token.length) {
    const value = token[0];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x: RbnfKind;
  if (x2 === EQUALS) {
    x = { kind: RbnfKindKind.SameValue };
  } else {
    if (x2 === LESS && rule.baseValue === NEGATIVE_NUMBER_RULE) return [null, new ThrownUErrorCode(U_PARSE_ERROR)];
    if (rule.baseValue === NEGATIVE_NUMBER_RULE) {
      x = { kind: RbnfKindKind.AbsoluteValue };
    } else if (x2 === LESS && rule.baseValue >= -4n && rule.baseValue <= -2n) {
      x = { kind: RbnfKindKind.IntegralPart };
    } else if (rule.baseValue >= -4n && rule.baseValue <= -2n) {
      x = { kind: RbnfKindKind.FractionalPart, byDigits: false, useSpaces: !isTriple };
    } else {
      done5: {
        if (x2 === LESS) {
          const baseValue = rule.baseValue as i64;
          if (owner.isFractionRuleSet) {
            x = {
              kind: RbnfKindKind.Numerator,
              denominator: Number(baseValue),
              withZeros:
                token.length >= 2 && isSameList<u16>(subarray(token, token.length - 2), MAKE_SUBSTITUTION_TABLE, (x, y) => x === y),
            };
            break done5;
          }
        }
        if (owner.isFractionRuleSet as boolean) return [null, new ThrownUErrorCode(U_PARSE_ERROR)];
        if (x2 === LESS) {
          x = { kind: RbnfKindKind.Multiplier, divisor };
        } else {
          const x3: u32 | null = owner.predecessor;
          x = { kind: RbnfKindKind.Modulus, divisor, ruleToUse: x3 !== null && isTriple ? x3 : null };
        }
      }
    }
  }
  let kind: RbnfKind = x as RbnfKind;
  const x3: RbnfKind = kind;
  let target: Target | ThrownUErrorCode;
  if (x3.kind === RbnfKindKind.Numerator) {
    const withZeros = x3.withZeros;
    let result: Target | ThrownUErrorCode;
    try {
      const x5 = ruleParser.defaultRuleSet;
      const to = token.length - bitOf(withZeros);
      let x4: Lasting<u16[]>;
      if (to <= token.length) {
        const value: Lasting<u16[]> = subarray(token, 0, to);
        x4 = value;
      } else {
        x4 = [];
      }
      result = ruleParserFindTarget(ruleParser, x5, x4);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    target = result;
  } else {
    let result: Target | ThrownUErrorCode;
    try {
      result = ruleParserFindTarget(ruleParser, owner.ruleSet, token);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    target = result;
  }
  const x4 = kind as RbnfKind;
  let status: true | ThrownUErrorCode;
  if (x4.kind === RbnfKindKind.Multiplier && x4.divisor === 0n) {
    status = new ThrownUErrorCode(U_PARSE_ERROR);
  } else if (target instanceof ThrownUErrorCode) {
    const code = target.error;
    status = new ThrownUErrorCode(code);
  } else if (x4.kind === RbnfKindKind.FractionalPart && target.kind === TargetKind.RuleSet) {
    let byDigits: boolean = x4.byDigits;
    const set = target.value;
    byDigits = set === owner.ruleSet;
    kind = withByDigitsOfRbnfKind(kind, byDigits);
    if (!byDigits) {
      if (set < ruleParser.isFractionRuleSet.length) ruleParser.isFractionRuleSet.room[set] = true as boolean;
    }
    status = true;
  } else if (x4.kind === RbnfKindKind.FractionalPart || (x4.kind === RbnfKindKind.Modulus && x4.divisor === 0n)) {
    status = new ThrownUErrorCode(U_PARSE_ERROR);
  } else if (isSameList<u16>(token, [EQUALS, EQUALS], (x, y) => x === y)) {
    status = new ThrownUErrorCode(U_PARSE_ERROR);
  } else {
    status = true;
  }
  const x5: Target = { kind: TargetKind.None } as Target;
  let result: Target;
  try {
    const result2 = target as Target | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = x5;
  }
  return [new NFSubstitution(pos, result, kind), status];
}

/** Resolves the text between the delimiters of `token`. `rule_set` is the target if that text is empty. */
export function ruleParserFindTarget(ruleParser: Pinned<RuleParser>, ruleSet: usize, token: Lasting<u16[]>): Target {
  if (token.length === 2 || (token.length >= 3 && token[1] === GREATER)) {
    return { kind: TargetKind.RuleSet, value: ruleSet };
  }
  if (token.length >= 2) {
    const name: Lasting<u16[]> = subarray(token, 1, token.length - 1);
    let x: u16;
    if (0 < name.length) {
      const value = name[0];
      x = value;
    } else {
      x = 0;
    }
    if (x === RBNF_PERCENT) {
      const x2 = ruleParserFindRuleSet(ruleParser, name);
      return { kind: TargetKind.RuleSet, value: x2 };
    }
  }
  if (token.length >= 2) {
    const pattern: Lasting<u16[]> = subarray(token, 1, token.length - 1);
    let x2: u16;
    if (0 < pattern.length) {
      const value = pattern[0];
      x2 = value;
    } else {
      x2 = 0;
    }
    if (x2 === FIND_TARGET_POUND || x2 === RBNF_ZERO) {
      const target: Target = { kind: TargetKind.NumberFormat, value: ruleParser.formats.decimal.length } as Target;
      const format = pinned(decimalFormatWithPattern(pinned(vecCopied<u16>(pattern)), ruleParser.symbols));
      ruleParser.formats.decimal.push(format);
      return target;
    }
  }
  throw new ThrownUErrorCode(U_PARSE_ERROR);
}

/** Removes empty rules and the white space before each rule. */
export function stripWhitespace(description: Lasting<u16[]>): Vec<u16> {
  const result = pinned(roomy<u16>(description.length));
  const all: Lasting<Lasting<u16[]>[]> = splitInclusiveList(description, (given: u16): boolean => given === RBNF_SEMICOLON);
  for (const rule of all) {
    const from = skipWhiteSpace(rule, 0);
    let x: Lasting<u16[]>;
    if (from <= rule.length) {
      const value: Lasting<u16[]> = subarray(rule, from);
      x = value;
    } else {
      x = [];
    }
    const rule2: Lasting<u16[]> = x;
    if (!isSameList<u16>(rule2, [RBNF_SEMICOLON], (x, y) => x === y)) result.add(rule2);
  }
  return result.moved();
}

/** Removes the rule set "%%lenient-parse", which holds rules for a collator. */
export function removeLenientParseRules(description: Pinned<Vec<u16>>): void {
  const isRuleStart = (given: usize): boolean => {
    let x: Lasting<u16[]>;
    if (given <= description.length) {
      const value: Lasting<u16[]> = subarray(description.room, 0, given);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    if (x2.length === 0 || (x2.length >= 1 && x2[x2.length - 1] === RBNF_SEMICOLON)) return true;
    return false;
  };
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, description.length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= description.length) {
      const value: Lasting<u16[]> = subarray(description.room, item, description.length);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    const all: Lasting<u16[]> = fromLatin1_16(BYTES_25_25_LENIENT_2D_PARSE_3A);
    if (x2.length >= 16 && isSameList<u16>(subarray(x2, 0, 16), all, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  if (result !== null && isRuleStart(result)) {
    const lent2: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([result, description.length]);
    const from2 = lent2.value[0];
    const end2 = lent2.value[1];
    let found2: usize | null = null;
    for (let item = from2; item < end2; item++) {
      let x: Lasting<u16[]>;
      if (item <= description.length) {
        const value: Lasting<u16[]> = subarray(description.room, item, description.length);
        x = value;
      } else {
        x = [];
      }
      const x2: Lasting<u16[]> = x;
      if (x2.length >= 2 && isSameList<u16>(subarray(x2, 0, 2), REMOVE_LENIENT_PARSE_RULES_TABLE, (x, y) => x === y)) {
        found2 = item;
        break;
      }
    }
    const result2: usize | null = found2;
    const end3 = result2 !== null ? result2 + 1 : description.length;
    removeRange_U16(description, [result, end3]);
    return;
  }
}

/** Splits "%name: rule;rule;" into name and rules. ICU4C: nfrs.cpp, NFRuleSet::NFRuleSet */
export function splitRuleSet(description: Lasting<u16[]>): [Lasting<u16[]>, Lasting<u16[]>] {
  const all: Lasting<u16[]> = fromLatin1_8(BYTES_25_DEFAULT);
  let name: Lasting<u16[]> = all;
  let rules: Lasting<u16[]> = description;
  let x: u16;
  if (0 < description.length) {
    const value = description[0];
    x = value;
  } else {
    x = 0;
  }
  if (x === RBNF_PERCENT) {
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, description.length]);
    const from = lent.value[0];
    const end = lent.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      let x2: Lasting<u16[]>;
      if (item <= description.length) {
        const value: Lasting<u16[]> = subarray(description, item);
        x2 = value;
      } else {
        x2 = [];
      }
      const all2: Lasting<u16[]> = [58];
      if (x2.length >= 1 && isSameList<u16>(subarray(x2, 0, 1), all2, (x, y) => x === y)) {
        found = item;
        break;
      }
    }
    const result: usize | null = found;
    if (!(result !== null && result >= 2)) throw new ThrownUErrorCode(U_PARSE_ERROR);
    let x2: Lasting<u16[]>;
    if (result <= description.length) {
      const value: Lasting<u16[]> = subarray(description, 0, result);
      x2 = value;
    } else {
      x2 = [];
    }
    name = x2;
    const from2 = skipWhiteSpace(description, result + 1);
    let x3: Lasting<u16[]>;
    if (from2 <= description.length) {
      const value: Lasting<u16[]> = subarray(description, from2);
      x3 = value;
    } else {
      x3 = [];
    }
    rules = x3;
  }
  if (rules.length === 0) throw new ThrownUErrorCode(U_PARSE_ERROR);
  const all2: Lasting<u16[]> = fromLatin1_8(BYTES_40_NOPARSE);
  const has = name.length >= 8 && isSameList(subarray(name, name.length - 8), all2, (x, y) => x === y);
  const name2: Lasting<u16[]> = has ? subarray(name, 0, name.length - 8) : name;
  return [name2, rules];
}

export function initDefaultRuleSet(ruleSets: Lasting<[Lasting<u16[]>, Lasting<u16[]>][]>): usize {
  const names = (): Lasting<Lasting<u16[]>[]> => {
    const all: Pinned<Vec<Lasting<u16[]>>> = pinned(new Vec<Lasting<u16[]>>());
    all.reserve(0 + ruleSets.length);
    for (const item of ruleSets) {
      all.push(item[0]);
    }
    return all.all();
  };
  const lent: Gc<Ref<Lasting<Lasting<u16[]>[]>>> = new Ref<Lasting<Lasting<u16[]>[]>>(names());
  let found: usize | null = null;
  let count = 0;
  for (;;) {
    const left: Lasting<Lasting<u16[]>[]> = lent.value;
    if (!(left.length > 0)) break;
    lent.value = subarray(left, 1);
    const item = left[0];
    if (
      INIT_DEFAULT_RULE_SET_TABLE.some(x => {
        const all: Lasting<u16[]> = encodeUtf16(x);
        const count2 = item.length;
        return count2 === all.length && allFrom(0, count2, i => item[i] === all[i]);
      })
    ) {
      found = count;
      break;
    }
    count++;
  }
  const result: usize | null = found;
  let x: usize | null;
  if (result !== null) {
    x = result;
  } else {
    const lent2: Gc<Ref<Lasting<Lasting<u16[]>[]>>> = new Ref<Lasting<Lasting<u16[]>[]>>(names());
    const all: Pinned<Vec<Lasting<u16[]>>> = pinned(new Vec<Lasting<u16[]>>());
    for (;;) {
      const left: Lasting<Lasting<u16[]>[]> = lent2.value;
      if (!(left.length > 0)) break;
      lent2.value = subarray(left, 1);
      const item = left[0];
      all.push(item);
    }
    const all2 = all;
    const all3: Lasting<Lasting<u16[]>[]> = all2.all();
    const count2 = all3.length;
    let found2: usize | null = null;
    for (let item = count2 - 1; item >= 0; item--) {
      const all4: Lasting<u16[]> = all3[item];
      if (!(all4.length >= 2 && isSameList<u16>(subarray(all4, 0, 2), NEW_TABLE_3, (x, y) => x === y))) {
        found2 = item;
        break;
      }
    }
    const result2: usize | null = found2;
    x = result2;
  }
  return x !== null ? x : Math.max(ruleSets.length - 1, 0);
}

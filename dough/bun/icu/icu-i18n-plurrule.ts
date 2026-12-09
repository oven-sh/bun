// Made by tools/from-rust/bun.sh.
import { ch, load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isAsciiDigit, isAsciiLower, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { checkedAddI32, checkedMulI32, i32OfFloat } from "../rust/integers.ts";
import { checkedRemI32 } from "../rust/rare.ts";
import { PLURRULE_UNSET } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_MISSING_RESOURCE_ERROR, U_UNEXPECTED_TOKEN } from "./constants-3.ts";
import { DynIFixedDecimal } from "./abstract.ts";
import { CowCStrKind } from "./records-2.ts";
import type { CowCStr } from "./records-2.ts";
import { PluralForm, PluralOperand, PlurruleTokenKind, Relation, ResourceTable } from "./records-8.ts";
import type { PlurruleToken } from "./records-8.ts";
import { Rule } from "./records-9.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownNulError, ThrownUErrorCode } from "./records-11.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { uresGetStringByIndex } from "./icu-common-uresimp.ts";
import { ulocGetParent } from "./icu-common-uloc-2.ts";
import { pluralFormFromKeyword, pluralFormKeyword } from "./icu-i18n-standardplural.ts";
import { uResourceBundleGetByKey, uResourceBundleGetDataStringByKey } from "./icu-common-uresbund-3.ts";
import { resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { newCString_U8s } from "./model-alloc-ffi.ts";

export function relationDefault(): Relation {
  "use inline";
  return new Relation(PluralOperand.N, null, false, new Vec<[i32, i32]>(), false, false, false);
}

export function relationIsFulfilled(relation: Pinned<Relation>, number: DynIFixedDecimal): boolean {
  const value: number = number.getPluralOperand(relation.operand);
  const x: i32 | null = relation.modulus;
  const n: number = x !== null ? plurruleFmod(value, x) : value;
  const contains = (given: [i32, i32]): boolean => {
    const low = given[0];
    const high = given[1];
    return (low as number) <= n && n <= (high as number);
  };
  const all: Lasting<[i32, i32][]> = relation.ranges.all();
  const passes = all.some(x2 => contains(x2)) ? value === Math.floor(+value) || !relation.integersOnly : relation.ranges.length === 0;
  return passes !== relation.negated;
}

export function relationStartRangeList(relation: Pinned<Relation>, token: PlurruleToken): void {
  relation.negated ||= token.kind === PlurruleTokenKind.NotEqual;
  relation.integersOnly = !((token as PlurruleToken).kind === PlurruleTokenKind.Within);
  const old = relation.hasRangeList;
  relation.hasRangeList = true as boolean;
  if (old) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
  relation.ranges.length = 0;
  relationStartNextRange(relation);
}

export function relationStartNextRange(relation: Pinned<Relation>): void {
  "use inline";
  if (!relation.hasRangeList) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
  relation.ranges.push([PLURRULE_UNSET, PLURRULE_UNSET]);
}

export function relationAddNumber(relation: Pinned<Relation>, number: i32): void {
  const last = relation.ranges.length - 1;
  if (!(relation.ranges.length > 0 && relation.hasRangeList)) {
    relation.ranges.length = 0;
    relation.ranges.push([number, number]);
    return;
  }
  if (relation.ranges.room[last][0] === PLURRULE_UNSET) relation.ranges.room[last] = [number, relation.ranges.room[last][1]];
  relation.ranges.room[last] = [relation.ranges.room[last][0], number];
  if (relation.ranges.room[last][0] > number) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
}

export function plurruleFmod(n: number, modulus: i32): number {
  "use inline";
  const integer = i32OfFloat(n);
  const remainder: i32 | null = checkedRemI32(integer, modulus);
  if (remainder !== null && (integer as number) === n) return remainder as number;
  return n % (modulus as number);
}

export function ruleIsOther(rule: Rule): boolean {
  "use inline";
  let holds: boolean = rule.form === PluralForm.Other;
  if (holds) {
    const x2 = rule.keyword;
    holds = x2.kind === CowCStrKind.Borrowed;
  }
  return holds;
}

/** The first word of a rule is a keyword even if it is reserved. */
export function plurruleTokenResolveReservedWord(plurruleToken: PlurruleToken): PlurruleToken {
  if (!(plurruleToken.kind === PlurruleTokenKind.Keyword)) return plurruleToken;
  const word = plurruleToken.value;
  if (word.length === 1 && word[0] === ch("n")) {
    return { kind: PlurruleTokenKind.Operand, value: PluralOperand.N };
  }
  if (word.length === 1 && word[0] === ch("i")) {
    return { kind: PlurruleTokenKind.Operand, value: PluralOperand.I };
  }
  if (word.length === 1 && word[0] === ch("f")) {
    return { kind: PlurruleTokenKind.Operand, value: PluralOperand.F };
  }
  if (word.length === 1 && word[0] === ch("t")) {
    return { kind: PlurruleTokenKind.Operand, value: PluralOperand.T };
  }
  if ((word.length === 1 && word[0] === ch("e")) || (word.length === 1 && word[0] === ch("c"))) {
    return { kind: PlurruleTokenKind.Operand, value: PluralOperand.E };
  }
  if (word.length === 1 && word[0] === ch("v")) {
    return { kind: PlurruleTokenKind.Operand, value: PluralOperand.V };
  }
  if (isText(word, "is")) {
    return { kind: PlurruleTokenKind.Is };
  }
  if (isText(word, "and")) {
    return { kind: PlurruleTokenKind.And };
  }
  if (isText(word, "in")) {
    return { kind: PlurruleTokenKind.In };
  }
  if (isText(word, "within")) {
    return { kind: PlurruleTokenKind.Within };
  }
  if (isText(word, "not")) {
    return { kind: PlurruleTokenKind.Not };
  }
  if (isText(word, "mod")) {
    return { kind: PlurruleTokenKind.Mod };
  }
  if (isText(word, "or")) {
    return { kind: PlurruleTokenKind.Or };
  }
  if (isText(word, "decimal") || isText(word, "integer")) {
    return { kind: PlurruleTokenKind.SampleType };
  }
  return plurruleToken;
}

export function tokenizerNextToken(tokenizer: Ref<Bytes>): PlurruleToken {
  const all = tokenizer.value;
  let count = 0;
  for (const item of all) {
    if (item !== ch(" ")) break;
    count++;
  }
  const rest: Bytes = (
    count <= tokenizer.value.length ? [cut(tokenizer.value, 0, count), cut(tokenizer.value, count)] : [NOTHING, NOTHING]
  )[1];
  let length: usize;
  let token: PlurruleToken;
  if (rest.length >= 1 && rest[0] >= ch("0") && rest[0] <= ch("9")) {
    let count2 = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    const digits: Bytes = (count2 <= rest.length ? [cut(rest, 0, count2), cut(rest, count2)] : [NOTHING, NOTHING])[0];
    length = digits.length;
    token = { kind: PlurruleTokenKind.Number, value: digits };
  } else if (rest.length >= 1 && rest[0] >= ch("a") && rest[0] <= ch("z")) {
    let count2 = 0;
    for (const item of rest) {
      if (!isAsciiLower(item)) break;
      count2++;
    }
    const word: Bytes = (count2 <= rest.length ? [cut(rest, 0, count2), cut(rest, count2)] : [NOTHING, NOTHING])[0];
    length = word.length;
    token = { kind: PlurruleTokenKind.Keyword, value: word };
  } else if (rest.length >= 1 && rest[0] === ch(":")) {
    length = 1;
    token = { kind: PlurruleTokenKind.Colon };
  } else if (rest.length >= 1 && rest[0] === ch(";")) {
    length = 1;
    token = { kind: PlurruleTokenKind.Semicolon };
  } else if (rest.length >= 1 && rest[0] === ch(",")) {
    length = 1;
    token = { kind: PlurruleTokenKind.Comma };
  } else if (rest.length >= 1 && rest[0] === ch("=")) {
    length = 1;
    token = { kind: PlurruleTokenKind.Equal };
  } else if (rest.length >= 1 && rest[0] === ch("%")) {
    length = 1;
    token = { kind: PlurruleTokenKind.Mod };
  } else if (rest.length >= 1 && rest[0] === ch("@")) {
    length = 1;
    token = { kind: PlurruleTokenKind.At };
  } else if (rest.length >= 2 && rest[0] === ch("!") && rest[1] === ch("=")) {
    length = 2;
    token = { kind: PlurruleTokenKind.NotEqual };
  } else if (rest.length >= 2 && rest[0] === ch(".") && rest[1] === ch(".")) {
    length = 2;
    token = { kind: PlurruleTokenKind.DotDot };
  } else {
    throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
  }
  let x: Bytes;
  if (length <= rest.length) {
    const value: Bytes = cut(rest, length);
    x = value;
  } else {
    x = NOTHING;
  }
  tokenizer.value = x;
  return token;
}

/** Parses a rule after its keyword. ICU4C: plurrule.cpp, PluralRuleParser::parse, checkSyntax */
export function tokenizerParseCondition(tokenizer: Ref<Bytes>): Vec<Pinned<Relation>> {
  const condition = pinned(new Vec<Pinned<Relation>>());
  const relation = pinned(relationDefault());
  const previous: PlurruleToken = { kind: PlurruleTokenKind.Keyword, value: ALL_LOCALES_TABLE } as PlurruleToken;
  let relation2: Pinned<Relation> = relation as Pinned<Relation>;
  let previous2: PlurruleToken = previous as PlurruleToken;
  while (previous2.kind !== PlurruleTokenKind.Semicolon) {
    let token: PlurruleToken = plurruleTokenResolveReservedWord(tokenizerNextToken(tokenizer));
    const x = previous2 as PlurruleToken;
    const x2: PlurruleToken = token;
    matched: {
      let digits: Bytes;
      arm2: {
        arm: {
          switch (x.kind) {
            case PlurruleTokenKind.Keyword: {
              if (x2.kind === PlurruleTokenKind.Colon) break matched;
              break;
            }
            case PlurruleTokenKind.Colon: {
              if (x2.kind === PlurruleTokenKind.At) break matched;
              if (x2.kind === PlurruleTokenKind.Operand) {
                const operand = x2.value;
                relation2.operand = operand;
                break matched;
              }
              break;
            }
            case PlurruleTokenKind.Number: {
              if (x2.kind === PlurruleTokenKind.At) break matched;
              if (x2.kind === PlurruleTokenKind.Is) break matched;
              if (x2.kind === PlurruleTokenKind.DotDot || x2.kind === PlurruleTokenKind.Semicolon) break matched;
              if (x2.kind === PlurruleTokenKind.And || x2.kind === PlurruleTokenKind.Or) {
                relation2.followedByOr = (token as PlurruleToken).kind === PlurruleTokenKind.Or;
                const old = relation2;
                relation2 = pinned(relationDefault());
                condition.push(old);
                break matched;
              }
              if (x2.kind === PlurruleTokenKind.Not) {
                relation2.negated = true as boolean;
                break matched;
              }
              if (x2.kind === PlurruleTokenKind.Equal || x2.kind === PlurruleTokenKind.NotEqual) break arm;
              if (x2.kind === PlurruleTokenKind.In || x2.kind === PlurruleTokenKind.Within) break arm;
              if (x2.kind === PlurruleTokenKind.Comma) {
                relationStartNextRange(relation2);
                break matched;
              }
              break;
            }
            case PlurruleTokenKind.Operand: {
              if (x2.kind === PlurruleTokenKind.Is) break matched;
              if (x2.kind === PlurruleTokenKind.Mod) break matched;
              if (x2.kind === PlurruleTokenKind.Not) {
                relation2.negated = true as boolean;
                break matched;
              }
              if (x2.kind === PlurruleTokenKind.Equal || x2.kind === PlurruleTokenKind.NotEqual) break arm;
              if (x2.kind === PlurruleTokenKind.In || x2.kind === PlurruleTokenKind.Within) break arm;
              break;
            }
            case PlurruleTokenKind.And:
            case PlurruleTokenKind.Or: {
              if (x2.kind === PlurruleTokenKind.Operand) {
                const operand = x2.value;
                relation2.operand = operand;
                break matched;
              }
              break;
            }
            case PlurruleTokenKind.Mod: {
              if (x2.kind === PlurruleTokenKind.Number) {
                const digits2 = x2.value;
                const add = (number: i32, given: u8): i32 | null => {
                  const x4: i32 | null = checkedMulI32(number, 10);
                  if (x4 === null) return null;
                  return checkedAddI32(x4, (given - ch("0")) & 255);
                };
                let sum: i32 | null = 0;
                for (const item of digits2) {
                  if (sum === null) break;
                  const soFar: i32 = sum;
                  sum = add(soFar, item);
                }
                if (sum === null) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
                relation2.modulus = sum;
                break matched;
              }
              break;
            }
            case PlurruleTokenKind.Is: {
              if (x2.kind === PlurruleTokenKind.Not) {
                relation2.negated = true as boolean;
                break matched;
              }
              if (x2.kind === PlurruleTokenKind.Number) {
                const digits2 = x2.value;
                digits = digits2;
                break arm2;
              }
              break;
            }
            case PlurruleTokenKind.Not: {
              if (x2.kind === PlurruleTokenKind.In || x2.kind === PlurruleTokenKind.Within) break arm;
              if (x2.kind === PlurruleTokenKind.Number) {
                const digits2 = x2.value;
                digits = digits2;
                break arm2;
              }
              break;
            }
            case PlurruleTokenKind.In:
            case PlurruleTokenKind.Within:
            case PlurruleTokenKind.Equal:
            case PlurruleTokenKind.NotEqual:
            case PlurruleTokenKind.DotDot:
            case PlurruleTokenKind.Comma: {
              if (x2.kind === PlurruleTokenKind.Number) {
                const digits2 = x2.value;
                digits = digits2;
                break arm2;
              }
              break;
            }
            case PlurruleTokenKind.At: {
              if (x2.kind === PlurruleTokenKind.SampleType) {
                const all = tokenizer.value;
                let count = 0;
                for (const item of all) {
                  let x3: boolean;
                  switch (item) {
                    case 48:
                    case 49:
                    case 50:
                    case 51:
                    case 52:
                    case 53:
                    case 54:
                    case 55:
                    case 56:
                    case 57:
                    case 58:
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
                    case 122:
                    case 32:
                    case 33:
                    case 37:
                    case 44:
                    case 46:
                    case 61:
                    case 126: {
                      x3 = true;
                      break;
                    }
                    default: {
                      x3 = false;
                    }
                  }
                  if (!x3) break;
                  count++;
                }
                tokenizer.value = (
                  count <= tokenizer.value.length ? [cut(tokenizer.value, 0, count), cut(tokenizer.value, count)] : [NOTHING, NOTHING]
                )[1];
                token = tokenizerNextToken(tokenizer);
                break matched;
              }
              break;
            }
          }
          throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
        }
        relationStartRangeList(relation2, token);
        break matched;
      }
      const x3 = relation2;
      const add = (number: i32, given: u8): i32 | null => {
        const x4: i32 | null = checkedMulI32(number, 10);
        if (x4 === null) return null;
        return checkedAddI32(x4, (given - ch("0")) & 255);
      };
      let sum: i32 | null = 0;
      for (const item of digits) {
        if (sum === null) break;
        const soFar: i32 = sum;
        sum = add(soFar, item);
      }
      if (sum === null) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
      relationAddNumber(x3, sum);
    }
    previous2 = token as PlurruleToken;
  }
  condition.push(relation2);
  return condition.moved();
}

/** Leaves out "other" unless it is the first of several rules: only there does its condition count. `text` is empty or ends with ';'. */
export function plurruleParse(text: Bytes): Vec<Rule> {
  const rules = pinned(new Vec<Rule>());
  let tokens: Bytes = text;
  while (tokens.length !== 0) {
    const lent = new Ref<Bytes>(tokens);
    let given: PlurruleToken;
    try {
      given = tokenizerNextToken(lent);
    } finally {
      tokens = lent.value;
    }
    const result: PlurruleToken = given;
    if (!(result.kind === PlurruleTokenKind.Keyword)) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
    const keyword: Bytes = result.value;
    const form: PluralForm | null = pluralFormFromKeyword(keyword);
    const lent2 = new Ref<Bytes>(tokens);
    let given2: Pinned<Vec<Pinned<Relation>>>;
    try {
      given2 = pinned(tokenizerParseCondition(lent2));
    } finally {
      tokens = lent2.value;
    }
    const result2: Pinned<Vec<Pinned<Relation>>> = given2;
    if (form !== PluralForm.Other || rules.length === 0) {
      const x2 = form ?? PluralForm.Other;
      let x: CowCStr;
      if (form !== null) {
        x = { kind: CowCStrKind.Borrowed, value: pluralFormKeyword(form) };
      } else {
        let result3: Bytes;
        try {
          result3 = newCString_U8s(keyword);
        } catch (e) {
          if (!(e instanceof ThrownNulError)) throw e;
          throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        }
        x = { kind: CowCStrKind.Owned, value: result3 };
      }
      rules.push(new Rule(x2, x, result2));
    }
  }
  if (rules.length === 1) {
    const only2 = rules.room[0];
    if (ruleIsOther(only2)) rules.length = 0;
  }
  return rules.moved();
}

/** Joins the items of `set` as "keyword:condition;". A condition can have more rules after a ';'. */
export function joinRules(set: Pinned<UResourceBundle>): Buf {
  const x = pinned(new Buf());
  let result: Pinned<ResourceTable> | null;
  try {
    result = resourceValueGetTable(set.resource);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  const end = set.size;
  for (let index = 0; index < end; index++) {
    let x2: Bytes | null;
    if (result !== null) {
      const x4 = result.items;
      const length = x4.second;
      x2 = index < length ? resourceDataKeyAt(result.origin.entry.data, result.keys, index) : null;
    } else {
      x2 = null;
    }
    let x3: Bytes | null;
    if (x2 !== null) {
      const value: usize | null = indexOfChar(x2, 0);
      const to = value !== null ? value : 0;
      let x4: Bytes;
      if (to <= x2.length) {
        const value2: Bytes = cut(x2, 0, to);
        x4 = value2;
      } else {
        x4 = NOTHING;
      }
      x3 = x4;
    } else {
      x3 = null;
    }
    const keyword: Bytes = x3 ?? NOTHING;
    const x4: Bytes | null = uresGetStringByIndex(set, index);
    const condition: Bytes = x4 !== null ? x4 : listed([]);
    x.add(keyword);
    x.push(ch(":"));
    const to = Math.trunc(condition.length / 2);
    for (let i = 0; i < to; i++) {
      const unit = load16(condition, i * 2);
      x.push(unit < 128 ? unit & 255 : unit === 8230 ? ch("~") : 0);
    }
    x.push(ch(";"));
  }
  return x.moved();
}

/** Returns the name of the rules of `base_name` or of its nearest parent that has any. `table` maps locales to names. */
export function findSet(plurals: Pinned<UResourceBundle>, baseName: Bytes, table: Bytes): Buf {
  const locales = pinned(uResourceBundleGetByKey(plurals, table));
  let name: Bytes = baseName;
  for (;;) {
    let result: Bytes | ThrownUErrorCode;
    try {
      const x: Bytes = uResourceBundleGetDataStringByKey(locales, name);
      const to = Math.trunc(x.length / 2);
      let x2: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x.subarray(0, to2 * 2);
        x2 = units;
      } else {
        x2 = listed([]);
      }
      result = x2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownUErrorCode)) {
      const set: Bytes = result as Bytes;
      const to = Math.trunc(set.length / 2);
      const all = pinned(new Buf());
      for (let i = 0; i < to; i++) {
        const u = load16(set, i * 2);
        const at = u >>> 5;
        const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
        if (item === 0) break;
        all.push(item);
      }
      return all.moved();
    }
    name = ulocGetParent(name);
    if (name.length === 0) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  }
}

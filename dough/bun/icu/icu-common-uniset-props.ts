// Made by tools/from-rust/bun.sh.
import { bitOf, ch, subarray } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { fromU32, toDigit } from "../rust/integers.ts";
import { MAX_U_NOTATION_LEN } from "./constants.ts";
import { NOT_EQUAL } from "./constants-2.ts";
import { UNISET_MAX_VALUE, U_ILLEGAL_ARGUMENT_ERROR, U_INVARIANT_CONVERSION_ERROR } from "./constants-3.ts";
import { CodePoints } from "./records-2.ts";
import { LexResult, Lexer } from "./records-5.ts";
import { RuleCharacterIterator, SeparationRuleKind, SmallChars } from "./records-9.ts";
import type { SeparationRule } from "./records-9.ts";
import { UnicodeSet, UnisetPropsNotation } from "./records-10.ts";
import { ThrownUErrorCode, UnisetPropsTokenKind } from "./records-11.ts";
import type { UnisetPropsToken } from "./records-11.ts";
import { BYTES_3A_5D, BYTES_7D } from "./literals.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { codePointsNext, fromLatin1_1, fromLatin1_2, getSupplementary, utf16Get } from "./icu-common-utf16.ts";
import { skipWhiteSpace } from "./icu-common-patternprops.ts";
import { smallCharsAdd, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { unicodeSetCombine } from "./icu-common-uniset.ts";
import { unescapeAt } from "./icu-common-ruleiter.ts";
import { setOfValueAlias } from "./icu-common-uniset-props-2.ts";
import { setOfAlias } from "./icu-common-uniset-props-3.ts";
import { uCharFromName } from "./icu-common-unames-2.ts";

/** `source` is the text of the escape. */
export function separationRuleAfterEscape(c: u32, source: Lasting<u16[]>): SeparationRule {
  const x: u32 | null = fromU32(1 < source.length ? source[1] : 0xffff);
  const radix = x !== null && x === 120 && source.length <= 3 ? 16 : x !== null && x >= 48 && x <= 55 && source.length <= 3 ? 8 : 0;
  return { kind: SeparationRuleKind.AfterEscape, isLead: (c & 0xfffffc00) >>> 0 === 55296, radix };
}

export function separationRuleAppliesTo(separationRule: SeparationRule, token: UnisetPropsToken): boolean {
  if (
    separationRule.kind === SeparationRuleKind.AfterOpenBracket &&
    token.kind === UnisetPropsTokenKind.CodePoint &&
    token.second === UnisetPropsNotation.Literal
  ) {
    const c = token.first;
    return c === 58;
  }
  if (
    separationRule.kind === SeparationRuleKind.AfterEscape &&
    token.kind === UnisetPropsTokenKind.CodePoint &&
    token.second === UnisetPropsNotation.Escaped
  ) {
    const isLead2 = separationRule.isLead;
    const c = token.first;
    return isLead2 && (c & 0xfffffc00) >>> 0 === 56320;
  }
  if (
    separationRule.kind === SeparationRuleKind.AfterEscape &&
    token.kind === UnisetPropsTokenKind.CodePoint &&
    token.second === UnisetPropsNotation.Literal
  ) {
    const radix = separationRule.radix;
    const c = token.first;
    const x: u32 | null = fromU32(c);
    const x2: u32 | null = x !== null ? toDigit(x, 16) : null;
    return x2 !== null && x2 < radix;
  }
  return false;
}

/** `separation` is the rule set by the preceding token. ICU4C: uniset_props.cpp, Lexer::nextToken */
export function nextToken(chars2: RuleCharacterIterator, separation: SeparationRule): LexResult {
  const start = chars2.pos;
  chars2 = chars2.withPos(skipWhiteSpace(chars2.text, start));
  let x: Lasting<u16[]>;
  if (start <= chars2.pos && chars2.pos <= chars2.text.length) {
    const value: Lasting<u16[]> = subarray(chars2.text, start, chars2.pos);
    x = value;
  } else {
    x = [];
  }
  const isSeparated = x.some(x2 => !(x2 === 8206 || x2 === 8207));
  const start2 = chars2.pos;
  const lent = new Ref<RuleCharacterIterator>(chars2);
  const result = scanToken(lent);
  chars2 = lent.value;
  const token: UnisetPropsToken | null = result !== null && (isSeparated || !separationRuleAppliesTo(separation, result)) ? result : null;
  let separation2: SeparationRule;
  if (token !== null && token.kind === UnisetPropsTokenKind.Operator && token.value === 91) {
    separation2 = { kind: SeparationRuleKind.AfterOpenBracket };
  } else if (token !== null && token.kind === UnisetPropsTokenKind.CodePoint && token.second === UnisetPropsNotation.Escaped) {
    const c = token.first;
    let x2: Lasting<u16[]>;
    if (start2 <= chars2.pos && chars2.pos <= chars2.text.length) {
      const value: Lasting<u16[]> = subarray(chars2.text, start2, chars2.pos);
      x2 = value;
    } else {
      x2 = [];
    }
    separation2 = separationRuleAfterEscape(c, x2);
  } else {
    separation2 = { kind: SeparationRuleKind.Unconstrained };
  }
  return new LexResult(token, chars2.pos, separation2);
}

export function lexerLookahead2(lexer: Pinned<Lexer>): LexResult {
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x = lexer.ahead!;
  const after = x.after;
  const separation = x.separation;
  const chars2 = new RuleCharacterIterator(lexer.chars.text, after);
  if (lexer.ahead2 === null) lexer.ahead2 = nextToken(chars2, separation);
  return lexer.ahead2!;
}

export function lexerAdvance(lexer: Pinned<Lexer>): void {
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x = lexer.ahead!;
  const after = x.after;
  const separation = x.separation;
  lexer.chars = lexer.chars.withPos(after);
  lexer.separation = separation;
  const old = lexer.ahead2;
  lexer.ahead2 = null as LexResult | null;
  lexer.ahead = old;
}

export function scanToken(chars2: Ref<RuleCharacterIterator>): UnisetPropsToken | null {
  let x: u32 | null;
  if (chars2.value.pos < chars2.value.text.length) {
    const at = chars2.value.pos;
    let c: u32 = at < chars2.value.text.length ? chars2.value.text[at] : 0;
    chars2.value = chars2.value.withPos(chars2.value.pos + 1);
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = chars2.value.pos;
      if (at6 < chars2.value.text.length) {
        const c2 = chars2.value.text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          chars2.value = chars2.value.withPos(chars2.value.pos + 1);
          c = getSupplementary(c, c2);
        }
      }
    }
    x = c;
  } else {
    x = null;
  }
  if (x === null) return null;
  const first = x;
  let afterSecond: RuleCharacterIterator = chars2.value;
  const x3: u32 | null = fromU32(first);
  let x2: u32 | null;
  if (afterSecond.pos < afterSecond.text.length) {
    const at = afterSecond.pos;
    let c: u32 = at < afterSecond.text.length ? afterSecond.text[at] : 0;
    afterSecond = afterSecond.withPos(afterSecond.pos + 1);
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = afterSecond.pos;
      if (at6 < afterSecond.text.length) {
        const c2 = afterSecond.text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          afterSecond = afterSecond.withPos(afterSecond.pos + 1);
          c = getSupplementary(c, c2);
        }
      }
    }
    x2 = c;
  } else {
    x2 = null;
  }
  const second: u32 | null = x2 !== null ? fromU32(x2) : null;
  if (
    (x3 !== null && x3 === ch("[") && second !== null && second === ch(":")) ||
    (x3 !== null && x3 === ch("\\") && second !== null && (second === ch("p") || second === ch("P")))
  ) {
    const second2 = second!;
    chars2.value = afterSecond;
    const x4: Pinned<UnicodeSet> | null = scanPropertyQuery(chars2, second2);
    return x4 !== null ? { kind: UnisetPropsTokenKind.Set, value: x4 } : null;
  }
  if (x3 !== null && x3 === ch("\\") && second !== null && second === ch("N")) {
    chars2.value = afterSecond;
    const x4: u32 | null = scanNamedElementBrackets(chars2);
    return x4 !== null ? { kind: UnisetPropsTokenKind.CodePoint, first: x4, second: UnisetPropsNotation.InBraces } : null;
  }
  if (x3 !== null && x3 === ch("\\")) {
    const to = chars2.value.pos + MAX_U_NOTATION_LEN;
    const window: Lasting<u16[]> | null = to <= chars2.value.text.length ? subarray(chars2.value.text, 0, to) : null;
    const lent = new Ref<usize>(chars2.value.pos);
    const result = unescapeAt(window !== null ? window : chars2.value.text, lent);
    chars2.value = chars2.value.withPos(lent.value);
    if (result === null) return null;
    return { kind: UnisetPropsTokenKind.CodePoint, first: result, second: UnisetPropsNotation.Escaped };
  }
  if (x3 !== null && (x3 === ch("[") || x3 === ch("&") || x3 === ch("-") || x3 === ch("]") || x3 === ch("^") || x3 === ch("$"))) {
    return { kind: UnisetPropsTokenKind.Operator, value: x3 };
  }
  if (x3 !== null && x3 === ch("{")) return scanStringLiteral(chars2);
  return { kind: UnisetPropsTokenKind.CodePoint, first, second: UnisetPropsNotation.Literal };
}

/** Scans the rest of `{...}` after the opening brace. */
export function scanStringLiteral(chars2: Ref<RuleCharacterIterator>): UnisetPropsToken | null {
  let count: i32 = 0 as i32;
  let beforeLast: u32 = 0 as u32;
  let last: u32 = 0 as u32;
  for (;;) {
    let x: u32 | null;
    if (chars2.value.pos < chars2.value.text.length) {
      const at = chars2.value.pos;
      let c: u32 = at < chars2.value.text.length ? chars2.value.text[at] : 0;
      chars2.value = chars2.value.withPos(chars2.value.pos + 1);
      if ((c & 0xfffffc00) >>> 0 === 55296) {
        const at6 = chars2.value.pos;
        if (at6 < chars2.value.text.length) {
          const c2 = chars2.value.text[at6];
          if ((c2 & 0xfffffc00) >>> 0 === 56320) {
            chars2.value = chars2.value.withPos(chars2.value.pos + 1);
            c = getSupplementary(c, c2);
          }
        }
      }
      x = c;
    } else {
      x = null;
    }
    if (x === null) return null;
    const c = x;
    const after = chars2.value.pos;
    const x2: u32 | null = fromU32(c);
    if (x2 !== null && x2 === ch("}") && count === 1) {
      return { kind: UnisetPropsTokenKind.CodePoint, first: last, second: UnisetPropsNotation.InBraces };
    }
    if (x2 !== null && x2 === ch("}")) {
      const isPair = count === 2 && (beforeLast & 0xfffffc00) >>> 0 === 55296 && (last & 0xfffffc00) >>> 0 === 56320;
      const pair: u32 | null = isPair ? getSupplementary(beforeLast, last) : null;
      return { kind: UnisetPropsTokenKind.String, value: pair };
    }
    let element: u32;
    if (x2 !== null && x2 === ch("\\")) {
      let x3: u32 | null;
      if (chars2.value.pos < chars2.value.text.length) {
        const at = chars2.value.pos;
        let c2: u32 = at < chars2.value.text.length ? chars2.value.text[at] : 0;
        chars2.value = chars2.value.withPos(chars2.value.pos + 1);
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          const at6 = chars2.value.pos;
          if (at6 < chars2.value.text.length) {
            const c22 = chars2.value.text[at6];
            if ((c22 & 0xfffffc00) >>> 0 === 56320) {
              chars2.value = chars2.value.withPos(chars2.value.pos + 1);
              c2 = getSupplementary(c2, c22);
            }
          }
        }
        x3 = c2;
      } else {
        x3 = null;
      }
      const x4: u32 | null = x3 !== null ? fromU32(x3) : null;
      if (x4 !== null && x4 === ch("N")) {
        const x5: u32 | null = scanNamedElementBrackets(chars2);
        if (x5 === null) return null;
        element = x5;
      } else {
        if (x4 !== null && (x4 === ch("p") || x4 === ch("P"))) return null;
        chars2.value = chars2.value.withPos(after);
        const to = chars2.value.pos + MAX_U_NOTATION_LEN;
        const window: Lasting<u16[]> | null = to <= chars2.value.text.length ? subarray(chars2.value.text, 0, to) : null;
        const lent = new Ref<usize>(chars2.value.pos);
        const result = unescapeAt(window !== null ? window : chars2.value.text, lent);
        chars2.value = chars2.value.withPos(lent.value);
        if (result === null) return null;
        element = result;
      }
    } else {
      let x3: boolean;
      switch (c) {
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
          x3 = true;
          break;
        }
        default: {
          x3 = false;
        }
      }
      if (x3) return null;
      element = c;
    }
    const old = last;
    last = element;
    beforeLast = old;
    count = (count + 1) | 0;
  }
}

/** Scans `{name}`, `{41:name}` or `{41:A:name}` after `\N`. */
export function scanNamedElementBrackets(chars2: Ref<RuleCharacterIterator>): u32 | null {
  let x: u32 | null;
  if (chars2.value.pos < chars2.value.text.length) {
    const at = chars2.value.pos;
    let c: u32 = at < chars2.value.text.length ? chars2.value.text[at] : 0;
    chars2.value = chars2.value.withPos(chars2.value.pos + 1);
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = chars2.value.pos;
      if (at6 < chars2.value.text.length) {
        const c2 = chars2.value.text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          chars2.value = chars2.value.withPos(chars2.value.pos + 1);
          c = getSupplementary(c, c2);
        }
      }
    }
    x = c;
  } else {
    x = null;
  }
  const x2: u32 | null = x !== null ? fromU32(x) : null;
  if (x2 === null) return null;
  if (x2 !== ch("{")) return null;
  let number: u32 | null = null as u32 | null;
  let literal: u32 | null = null as u32 | null;
  let start: usize = chars2.value.pos;
  for (;;) {
    let x3: Lasting<u16[]>;
    if (start <= chars2.value.pos && chars2.value.pos <= chars2.value.text.length) {
      const value: Lasting<u16[]> = subarray(chars2.value.text, start, chars2.value.pos);
      x3 = value;
    } else {
      x3 = [];
    }
    const field: Lasting<u16[]> = x3;
    let x4: u32 | null;
    if (chars2.value.pos < chars2.value.text.length) {
      const at = chars2.value.pos;
      let c: u32 = at < chars2.value.text.length ? chars2.value.text[at] : 0;
      chars2.value = chars2.value.withPos(chars2.value.pos + 1);
      if ((c & 0xfffffc00) >>> 0 === 55296) {
        const at6 = chars2.value.pos;
        if (at6 < chars2.value.text.length) {
          const c2 = chars2.value.text[at6];
          if ((c2 & 0xfffffc00) >>> 0 === 56320) {
            chars2.value = chars2.value.withPos(chars2.value.pos + 1);
            c = getSupplementary(c, c2);
          }
        }
      }
      x4 = c;
    } else {
      x4 = null;
    }
    if (x4 === null) return null;
    const x5: u32 | null = fromU32(x4);
    if (x5 !== null && x5 === 58 && number === null && field.length !== 0) {
      let sum: u32 | null = 0;
      for (const item of field) {
        if (sum === null) break;
        const soFar: u32 = sum;
        const f = (number2: u32, given: u16): u32 | null => {
          const x6: u32 | null = fromU32(given);
          if (x6 === null) return null;
          const x7: u32 | null = toDigit(x6, 16);
          if (x7 === null) return null;
          const c = ((number2 << 4) | x7) >>> 0;
          return c <= UNISET_MAX_VALUE ? ((number2 << 4) | x7) >>> 0 : null;
        };
        sum = f(soFar, item);
      }
      if (sum === null) return null;
      number = sum;
    } else {
      done2: {
        if (x5 !== null && x5 === 58) {
          let holds: boolean = literal === null;
          if (holds) {
            let iterator: CodePoints = new CodePoints(field);
            let count = 0;
            for (;;) {
              const lent = new Ref<CodePoints>(iterator);
              const result = codePointsNext(lent);
              iterator = lent.value;
              if (result === null) break;
              count++;
            }
            holds = count === 1;
          }
          if (holds) {
            const x6: u32 | null = fromU32(0 < field.length ? utf16Get(field, 0) : 0xffff);
            if (x6 === null) return null;
            literal = x6;
            break done2;
          }
        }
        if (x5 !== null && x5 === 58) return null;
        if (x5 !== null && x5 === 125) {
          let result: Pinned<SmallChars> | null;
          try {
            const chars3 = pinned(smallCharsDefault());
            if (
              !field.every(x7 => {
                const at = x7 >>> 5;
                return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (x7 & 31))) !== 0;
              })
            ) {
              throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
            }
            if (smallCharsDeref(chars3).length + field.length >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
            const x7 = smallCharsReserveAppend(chars3, field.length);
            for (const item of field) {
              const item2 = item & 255;
              smallCharsAdd(chars3, item2);
            }
            result = chars3;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = null;
          }
          if (result === null) return null;
          const result2: Bytes = smallCharsDeref(result);
          let count = 0;
          for (const item of result2) {
            if (item === 0) break;
            count++;
          }
          let x6: Bytes;
          if (count <= result2.length) {
            const value: Bytes = cut(result2, 0, count);
            x6 = value;
          } else {
            x6 = NOTHING;
          }
          const x7: u32 | null = uCharFromName(x6);
          let x8: u32 | null;
          if (x7 !== null) {
            const x9: u32 | null = number;
            let holds: boolean = x9 === null || x9 === x7;
            if (holds) {
              const x10: u32 | null = literal;
              holds = x10 === null || x10 === x7;
            }
            x8 = holds ? x7 : null;
          } else {
            x8 = null;
          }
          return x8;
        }
        continue;
      }
    }
    start = chars2.value.pos;
  }
}

/** Scans the rest of a query that starts with `[:`, `\p` or `\P`. */
export function scanPropertyQuery(chars2: Ref<RuleCharacterIterator>, second: u32): Pinned<UnicodeSet> | null {
  const at = chars2.value.pos;
  const third = at < chars2.value.text.length ? chars2.value.text[at] : 0xffff;
  let isNegatedOutside: boolean;
  let close: Lasting<u16[]>;
  if (second === ch(":")) {
    const parts: [u16, u16] = fromLatin1_2(BYTES_3A_5D);
    isNegatedOutside = third === 94;
    close = [parts[0], parts[1]];
  } else if (third === 123) {
    const parts: [u16] = fromLatin1_1(BYTES_7D);
    isNegatedOutside = second === ch("P");
    close = [parts[0]];
  } else {
    return null;
  }
  const start = chars2.value.pos + bitOf(second !== ch(":") || isNegatedOutside);
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([start, chars2.value.text.length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= chars2.value.text.length) {
      const value: Lasting<u16[]> = subarray(chars2.value.text, item);
      x = value;
    } else {
      x = [];
    }
    if (x.length >= close.length && isSameList<u16>(subarray(x, 0, close.length), close, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  if (result === null) return null;
  chars2.value = chars2.value.withPos(result + close.length);
  let x: Lasting<u16[]>;
  if (start <= result && result <= chars2.value.text.length) {
    const value: Lasting<u16[]> = subarray(chars2.value.text, start, result);
    x = value;
  } else {
    x = [];
  }
  const expression: Lasting<u16[]> = x;
  let count = 0;
  for (const item of expression) {
    if (!(item !== 61 && item !== NOT_EQUAL)) break;
    count++;
  }
  const x2: [Lasting<u16[]>, Lasting<u16[]>] =
    count <= expression.length ? [subarray(expression, 0, count), subarray(expression, count)] : [[], []];
  const name: Lasting<u16[]> = x2[0];
  const rest: Lasting<u16[]> = x2[1];
  let result2: Pinned<SmallChars> | null;
  try {
    const chars3 = pinned(smallCharsDefault());
    if (
      !name.every(x4 => {
        const at6 = x4 >>> 5;
        return at6 < 4 && (UCURR_GET_NAME_TABLE[at6] & (1 << (x4 & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(chars3).length + name.length >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x4 = smallCharsReserveAppend(chars3, name.length);
    for (const item of name) {
      const item2 = item & 255;
      smallCharsAdd(chars3, item2);
    }
    result2 = chars3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  if (result2 === null) return null;
  const name2 = result2;
  let set: Pinned<UnicodeSet>;
  let isNegatedInside: boolean;
  if (rest.length === 0) {
    const result3: Bytes = smallCharsDeref(name2);
    let count2 = 0;
    for (const item of result3) {
      if (item === 0) break;
      count2++;
    }
    let x3: Bytes;
    if (count2 <= result3.length) {
      const value: Bytes = cut(result3, 0, count2);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    const x4: Pinned<UnicodeSet> | null = setOfAlias(x3);
    if (x4 === null) return null;
    set = x4;
    isNegatedInside = false;
  } else {
    if (rest.length === 1) return null;
    if (rest.length >= 1 && rest[0] === NOT_EQUAL && isNegatedOutside) return null;
    if (!(rest.length >= 1)) unreachable();
    const operator = rest[0];
    const value: Lasting<u16[]> = subarray(rest, 1);
    let result3: Pinned<SmallChars> | null;
    try {
      const chars3 = pinned(smallCharsDefault());
      if (
        !value.every(x4 => {
          const at6 = x4 >>> 5;
          return at6 < 4 && (UCURR_GET_NAME_TABLE[at6] & (1 << (x4 & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (smallCharsDeref(chars3).length + value.length >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x4 = smallCharsReserveAppend(chars3, value.length);
      for (const item of value) {
        const item2 = item & 255;
        smallCharsAdd(chars3, item2);
      }
      result3 = chars3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = null;
    }
    if (result3 === null) return null;
    const value2 = result3;
    const result4: Bytes = smallCharsDeref(name2);
    let count2 = 0;
    for (const item of result4) {
      if (item === 0) break;
      count2++;
    }
    let x3: Bytes;
    if (count2 <= result4.length) {
      const value3: Bytes = cut(result4, 0, count2);
      x3 = value3;
    } else {
      x3 = NOTHING;
    }
    const result5: Bytes = smallCharsDeref(value2);
    let count3 = 0;
    for (const item of result5) {
      if (item === 0) break;
      count3++;
    }
    let x4: Bytes;
    if (count3 <= result5.length) {
      const value3: Bytes = cut(result5, 0, count3);
      x4 = value3;
    } else {
      x4 = NOTHING;
    }
    const x5: Pinned<UnicodeSet> | null = setOfValueAlias(x3, x4);
    if (x5 === null) return null;
    set = x5;
    isNegatedInside = operator === NOT_EQUAL;
  }
  if (isNegatedOutside || isNegatedInside)
    unicodeSetCombine(set, pinned(new UnicodeSet(new Vec<u32>(), null)), (a: boolean, given: boolean): boolean => !a);
  return set;
}

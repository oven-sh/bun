// Made by tools/from-rust/bun.sh.
import { bitOf, latin1, subarray } from "dough";
import { unreachable } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { isUtf8 } from "../simd/utf8.ts";
import { encodeUtf16, zeros } from "../rust/buf.ts";
import { Vec, isSameList } from "../rust/vec.ts";
import { floatIn } from "../rust/rare.ts";
import { INFINITY, LEFT_CURLY_BRACE } from "./constants.ts";
import {
  MESSAGEPATTERN_APOS,
  MESSAGEPATTERN_MAX_LENGTH,
  MESSAGEPATTERN_MAX_VALUE,
  MESSAGEPATTERN_ZERO,
  RIGHT_CURLY_BRACE,
} from "./constants-2.ts";
import { U_PATTERN_SYNTAX_ERROR } from "./constants-3.ts";
import { MessagepatternParser, MessagepatternPart, MessagepatternStyle } from "./records-7.ts";
import { PartTypeKind } from "./records-8.ts";
import { StyleStepKind, StyleType } from "./records-10.ts";
import type { StyleStep } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { MESSAGEPATTERN_OTHER } from "./tables-6.ts";
import { skipWhiteSpace } from "./icu-common-patternprops.ts";

/** Parses up to the next message. `index` is the start of the style, or follows the '}' of a message. */
export function messagepatternParserParsePluralOrSelect(
  messagepatternParser: Pinned<MessagepatternParser>,
  style: Pinned<MessagepatternStyle>,
  index: usize,
): StyleStep {
  const isPlural = style.styleType === StyleType.Plural;
  for (;;) {
    const selectorIndex = skipWhiteSpace(messagepatternParser.text, index);
    let x: Lasting<u16[]>;
    if (selectorIndex <= messagepatternParser.text.length) {
      const value: Lasting<u16[]> = subarray(messagepatternParser.text, selectorIndex);
      x = value;
    } else {
      x = [];
    }
    const rest: Lasting<u16[]> = x;
    if (rest.length === 0 || (rest.length >= 1 && rest[0] === RIGHT_CURLY_BRACE)) {
      if (!((rest.length === 0) === (style.arg === null) && style.hasOther)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
      return { kind: StyleStepKind.End, value: selectorIndex };
    }
    let holds: boolean = isPlural;
    if (holds) {
      let rest2: Lasting<u16[]> = rest as Lasting<u16[]>;
      const all: Lasting<u16[]> = encodeUtf16("offset:");
      let found: boolean = true;
      for (const item of all) {
        const left: Lasting<u16[]> = rest2;
        if (left.length > 0) rest2 = subarray(left, 1);
        if (!(left.length > 0 && left[0] === item)) {
          found = false;
          break;
        }
      }
      holds = found;
    }
    if (holds) {
      const valueIndex = skipWhiteSpace(messagepatternParser.text, selectorIndex + 7);
      index = messagepatternParserSkipDouble(messagepatternParser, valueIndex);
      if (!(style.isEmpty && index - valueIndex <= MESSAGEPATTERN_MAX_LENGTH)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
      messagepatternParserParseDouble(messagepatternParser, valueIndex, index, false);
      style.isEmpty = false as boolean;
      continue;
    }
    let holds2: boolean = isPlural;
    if (holds2) {
      let x2: u16;
      if (0 < rest.length) {
        const value = rest[0];
        x2 = value;
      } else {
        x2 = 0;
      }
      holds2 = x2 === 61;
    }
    const isExplicit = holds2;
    const start = selectorIndex + bitOf(isExplicit);
    let x2: usize;
    if (isExplicit) {
      x2 = messagepatternParserSkipDouble(messagepatternParser, start);
    } else {
      let x3: Lasting<u16[]>;
      if (start <= messagepatternParser.text.length) {
        const value: Lasting<u16[]> = subarray(messagepatternParser.text, start);
        x3 = value;
      } else {
        x3 = [];
      }
      const isPart = (given: u16): boolean => {
        let holds3: boolean = !(
          (given >= 33 && given <= 47) ||
          (given >= 58 && given <= 64) ||
          (given >= 91 && given <= 94) ||
          given === 96 ||
          (given >= 123 && given <= 126) ||
          (given >= 161 && given <= 167) ||
          given === 169 ||
          (given >= 171 && given <= 172) ||
          given === 174 ||
          (given >= 176 && given <= 177) ||
          given === 182 ||
          given === 187 ||
          given === 191 ||
          given === 215 ||
          given === 247 ||
          (given >= 0x2010 && given <= 8231) ||
          (given >= 8240 && given <= 8254) ||
          (given >= 8257 && given <= 8275) ||
          (given >= 8277 && given <= 8286) ||
          (given >= 8592 && given <= 9311) ||
          (given >= 9472 && given <= 10101) ||
          (given >= 10132 && given <= 11263) ||
          (given >= 11776 && given <= 11903) ||
          (given >= 12289 && given <= 12291) ||
          (given >= 12296 && given <= 12320) ||
          given === 12336 ||
          (given >= 64830 && given <= 64831) ||
          (given >= 65093 && given <= 65094)
        );
        if (holds3) {
          let x4: boolean;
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
              x4 = true;
              break;
            }
            default: {
              x4 = false;
            }
          }
          const x42: boolean = x4;
          holds3 = !x42;
        }
        return holds3;
      };
      let count = 0;
      for (const item of x3) {
        if (!isPart(item)) break;
        count++;
      }
      x2 = start + count;
    }
    index = x2;
    if (!(index !== start && index - selectorIndex <= MESSAGEPATTERN_MAX_LENGTH)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
    messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.ArgSelector }, selectorIndex >>> 0, index >>> 0));
    if (isExplicit) messagepatternParserParseDouble(messagepatternParser, start, index, false);
    let x3: Lasting<u16[]>;
    if (selectorIndex <= index && index <= messagepatternParser.text.length) {
      const value: Lasting<u16[]> = subarray(messagepatternParser.text, selectorIndex, index);
      x3 = value;
    } else {
      x3 = [];
    }
    style.hasOther ||= isSameList<u16>(x3, MESSAGEPATTERN_OTHER, (x, y) => x === y);
    index = skipWhiteSpace(messagepatternParser.text, index);
    const at = index;
    if (!((at < messagepatternParser.text.length ? messagepatternParser.text[at] : 0xffff) === LEFT_CURLY_BRACE))
      throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
    return { kind: StyleStepKind.Message, value: index + 1 };
  }
}

export function messagepatternParserParseDouble(
  messagepatternParser: Pinned<MessagepatternParser>,
  start: usize,
  limit: usize,
  allowInfinity: boolean,
): void {
  let x: Lasting<u16[]>;
  if (start <= limit && limit <= messagepatternParser.text.length) {
    const value: Lasting<u16[]> = subarray(messagepatternParser.text, start, limit);
    x = value;
  } else {
    x = [];
  }
  const text: Lasting<u16[]> = x;
  let isNegative: boolean;
  let digits: Lasting<u16[]>;
  if (text.length >= 1 && text[0] === 45) {
    const digits2: Lasting<u16[]> = subarray(text, 1);
    isNegative = true;
    digits = digits2;
  } else {
    const digits2: Lasting<u16[]> = text.length >= 1 && text[0] === 43 ? subarray(text, 1) : true ? text : unreachable();
    isNegative = false;
    digits = digits2;
  }
  const isNegative2: boolean = isNegative;
  let sum: i32 | null = 0;
  for (const item of digits) {
    if (sum === null) break;
    const soFar: i32 = sum;
    const f = (value: i32, given: u16): i32 | null => {
      if (!(given >= MESSAGEPATTERN_ZERO && given <= 57)) return null;
      const value2 = ((Math.imul(value, 10) | 0) + ((given - MESSAGEPATTERN_ZERO) & 0xffff)) | 0;
      return value2 <= MESSAGEPATTERN_MAX_VALUE + bitOf(isNegative2) ? value2 : null;
    };
    sum = f(soFar, item);
  }
  let value: number;
  if (sum !== null && digits.length !== 0) {
    value = (isNegative2 ? 0 - sum : sum) as number;
  } else {
    if (!(messagepatternParser.doubleCount <= MESSAGEPATTERN_MAX_VALUE)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
    messagepatternParser.doubleCount = (messagepatternParser.doubleCount + 1) | 0;
    if (allowInfinity && isSameList<u16>(digits, [INFINITY], (x, y) => x === y)) return;
    const x2: number | null = messagepatternStrtod(text);
    if (x2 === null) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
    value = x2;
  }
  messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.Number, value }, start >>> 0, limit >>> 0));
}

export function messagepatternParserSkipDouble(messagepatternParser: Pinned<MessagepatternParser>, index: usize): usize {
  const isPart = (given: u16): boolean =>
    (given >= MESSAGEPATTERN_ZERO && given <= 57) ||
    given === 43 ||
    given === 45 ||
    given === 46 ||
    given === 101 ||
    given === 69 ||
    given === INFINITY;
  let x: Lasting<u16[]>;
  if (index <= messagepatternParser.text.length) {
    const value: Lasting<u16[]> = subarray(messagepatternParser.text, index);
    x = value;
  } else {
    x = [];
  }
  let count = 0;
  for (const item of x) {
    if (!isPart(item)) break;
    count++;
  }
  return index + count;
}

export function isNameOrNumber(name: Lasting<u16[]>): boolean {
  if (!name.every(x => x >= MESSAGEPATTERN_ZERO && x <= 57)) return name.length <= MESSAGEPATTERN_MAX_LENGTH;
  let sum: i32 | null = 0;
  for (const item of name) {
    if (sum === null) break;
    const soFar: i32 = sum;
    const number = ((Math.imul(soFar, 10) | 0) + ((item - MESSAGEPATTERN_ZERO) & 0xffff)) | 0;
    sum = number <= MESSAGEPATTERN_MAX_VALUE ? ((Math.imul(soFar, 10) | 0) + ((item - MESSAGEPATTERN_ZERO) & 0xffff)) | 0 : null;
  }
  return sum !== null && !(name.length === 0 || (name.length >= 2 && name[0] === MESSAGEPATTERN_ZERO));
}

/** Parses all of `text`, which consists of units that `skip_double` skips. */
export function messagepatternStrtod(text: Lasting<u16[]>): number | null {
  const bytes: Bytes = zeros(127);
  if (!(text.length <= 127)) return null;
  const bytes2: Bytes = cut(bytes, 0, text.length);
  const count = Math.min(bytes2.length, text.length);
  for (let i = 0; i < count; i++) {
    const unit = text[i];
    bytes2[i] = unit & 255;
  }
  return isUtf8(bytes2) ? floatIn(latin1(bytes2)) : null;
}

/** Appends `text`, replacing each pair of apostrophes by one and dropping single apostrophes. */
export function appendReducedApostrophes(text: Lasting<u16[]>, to: Pinned<Vec<u16>>): void {
  "use inline";
  let skippedPrevious: boolean = false as boolean;
  for (const unit of text) {
    if (unit !== MESSAGEPATTERN_APOS || skippedPrevious) to.push(unit);
    skippedPrevious = unit === MESSAGEPATTERN_APOS && !skippedPrevious;
  }
}

// Made by tools/from-rust/bun.sh.
import { bitOf, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned, vecCopied } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { Records } from "../rust/records.ts";
import { LEFT_CURLY_BRACE, MAX_NESTED_LEVELS } from "./constants.ts";
import {
  MESSAGEPATTERN_APOS,
  MESSAGEPATTERN_COMMA,
  MESSAGEPATTERN_MAX_LENGTH,
  MESSAGEPATTERN_POUND,
  PIPE,
  RIGHT_CURLY_BRACE,
} from "./constants-2.ts";
import { U_INTERNAL_PROGRAM_ERROR, U_PATTERN_SYNTAX_ERROR } from "./constants-3.ts";
import { Case, Cases } from "./records-2.ts";
import { Message, MessagePattern, MessagepatternParser, MessagepatternPart, MessagepatternStyle } from "./records-7.ts";
import { PartTypeKind, PieceKind } from "./records-8.ts";
import type { PartType, Piece } from "./records-8.ts";
import { StyleStepKind, StyleType } from "./records-10.ts";
import type { StyleStep } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { TYPES } from "./tables-6.ts";
import { skipWhiteSpace } from "./icu-common-patternprops.ts";
import {
  isNameOrNumber,
  messagepatternParserParseDouble,
  messagepatternParserParsePluralOrSelect,
  messagepatternParserSkipDouble,
} from "./icu-common-messagepattern-2.ts";

export function partTypeDefault(): PartType {
  "use inline";
  return { kind: PartTypeKind.MsgLimit };
}

export function messagepatternPartDefault(): MessagepatternPart {
  return new MessagepatternPart(partTypeDefault(), 0, 0);
}

export function splitNested(
  parts: Lasting<MessagepatternPart[]>,
  nested: u32,
): [Lasting<MessagepatternPart[]>, Lasting<MessagepatternPart[]>] {
  let x: Lasting<MessagepatternPart[]>;
  if (nested <= parts.length) {
    const value: Lasting<MessagepatternPart[]> = subarray(parts, 0, nested);
    x = value;
  } else {
    x = [];
  }
  let x2: Lasting<MessagepatternPart[]>;
  if (nested <= parts.length) {
    const value: Lasting<MessagepatternPart[]> = subarray(parts, nested);
    x2 = value;
  } else {
    x2 = [];
  }
  return [x, x2];
}

export function messageDefault(): Message {
  return new Message([], 0, []);
}

export function messageNext(message: Ref<Message>): [Lasting<u16[]>, Piece] | null {
  if (!(message.value.parts.length > 0)) return null;
  const part = message.value.parts[0];
  const rest: Lasting<MessagepatternPart[]> = subarray(message.value.parts, 1);
  let x: Lasting<u16[]>;
  if (message.value.index <= part.index && part.index <= message.value.text.length) {
    const value: Lasting<u16[]> = subarray(message.value.text, message.value.index, part.index);
    x = value;
  } else {
    x = [];
  }
  const literal: Lasting<u16[]> = x;
  message.value = message.value.withIndex(part.limit);
  message.value = message.value.withParts(rest);
  const x2 = part.partType;
  let piece: Piece;
  switch (x2.kind) {
    case PartTypeKind.SkipSyntax: {
      piece = { kind: PieceKind.SkipSyntax };
      break;
    }
    case PartTypeKind.ReplaceNumber: {
      piece = { kind: PieceKind.ReplaceNumber };
      break;
    }
    case PartTypeKind.Arg: {
      const nested = x2.nested;
      let x3: Lasting<MessagepatternPart[]>;
      if (nested <= rest.length) {
        const value: Lasting<MessagepatternPart[]> = subarray(rest, nested);
        x3 = value;
      } else {
        x3 = [];
      }
      message.value = message.value.withParts(x3);
      let x4: Lasting<u16[]>;
      if (part.index <= part.limit && part.limit <= message.value.text.length) {
        const value: Lasting<u16[]> = subarray(message.value.text, part.index, part.limit);
        x4 = value;
      } else {
        x4 = [];
      }
      piece = { kind: PieceKind.Arg, value: x4 };
      break;
    }
    default: {
      piece = { kind: PieceKind.InsertCharOrLimit };
    }
  }
  return [literal, piece];
}

/** Removes and returns the value of "offset:", or returns 0. Call before iterating. */
export function casesTakeOffset(cases: Pinned<Cases>): number {
  let x: MessagepatternPart;
  if (0 < cases.parts.length) {
    const value = cases.parts[0];
    x = value;
  } else {
    x = messagepatternPartDefault();
  }
  const x3: PartType = x.partType;
  let x2: number | null;
  if (x3.kind === PartTypeKind.Number) {
    const number: number = x3.value;
    x2 = number;
  } else {
    x2 = null;
  }
  const from = bitOf(x2 !== null);
  let x4: Lasting<MessagepatternPart[]>;
  if (from <= cases.parts.length) {
    const value: Lasting<MessagepatternPart[]> = subarray(cases.parts, from);
    x4 = value;
  } else {
    x4 = [];
  }
  cases.parts = x4;
  return x2 !== null ? x2 : 0;
}

export function casesNext(cases: Pinned<Cases>): Case | null {
  const selector: Lasting<u16[]> = [];
  let selector2: Lasting<u16[]> = selector as Lasting<u16[]>;
  let value: number | null = null as number | null;
  for (;;) {
    if (!(cases.parts.length > 0)) return null;
    const part = cases.parts[0];
    const rest: Lasting<MessagepatternPart[]> = subarray(cases.parts, 1);
    cases.parts = rest;
    const x = part.partType;
    if (x.kind === PartTypeKind.ArgSelector) {
      let x2: Lasting<u16[]>;
      if (part.index <= part.limit && part.limit <= cases.text.length) {
        const value2: Lasting<u16[]> = subarray(cases.text, part.index, part.limit);
        x2 = value2;
      } else {
        x2 = [];
      }
      selector2 = x2;
    } else {
      if (x.kind === PartTypeKind.MsgStart) {
        const nested = x.nested;
        let parts: Lasting<MessagepatternPart[]>;
        const x2: [Lasting<MessagepatternPart[]>, Lasting<MessagepatternPart[]>] = splitNested(rest, nested);
        const lhs: Lasting<MessagepatternPart[]> = x2[0];
        const lhs2: Lasting<MessagepatternPart[]> = x2[1];
        parts = lhs;
        cases.parts = lhs2;
        const message: Message = new Message(cases.text, part.limit, parts);
        return new Case(selector2, value, message);
      }
      const x3 = part.partType as PartType;
      let x2: number | null;
      if (x3.kind === PartTypeKind.Number) {
        const number = x3.value;
        x2 = number;
      } else {
        x2 = null;
      }
      value = x2 as number | null;
    }
  }
}

export function messagePatternFromPluralStyle(pattern: Lasting<u16[]>): MessagePattern {
  "use inline";
  const parser = pinned(new MessagepatternParser(pattern, new Vec<MessagepatternPart>(), 0));
  messagepatternParserParse(parser);
  return new MessagePattern(pinned(vecCopied<u16>(pattern)), parser.parts);
}

/** The unfinished styles are in a `Vec`, so that nesting takes no stack. */
export function messagepatternParserParse(messagepatternParser: Pinned<MessagepatternParser>): void {
  const styles = pinned(new Records<MessagepatternStyle>());
  let index: usize = 0 as usize;
  styles.push(new MessagepatternStyle(StyleType.Plural, null, 0, true, false));
  for (;;) {
    const nestingLevel = styles.length;
    const last = styles.length - 1;
    if (!(styles.length > 0)) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    const style = styles.room[last];
    const x = style.styleType;
    const next: StyleStep =
      x === StyleType.Choice
        ? messagepatternParserParseChoice(messagepatternParser, style, index)
        : messagepatternParserParsePluralOrSelect(messagepatternParser, style, index);
    const x2 = next as StyleStep;
    if (x2.kind === StyleStepKind.Message) {
      const start = x2.value;
      if (!(nestingLevel <= MAX_NESTED_LEVELS)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
      style.msgStart = messagepatternParser.parts.length;
      style.isEmpty = false as boolean;
      messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.MsgStart, nested: 0 }, start >>> 0, start >>> 0));
      index = start;
    } else {
      const end = x2.value;
      const arg = style.arg;
      if (arg === null) return;
      index = end + 1;
      messagepatternParserFinishArg(messagepatternParser, arg, index);
      styles.length > 0 ? pinned(styles.pop()) : null;
    }
    index = messagepatternParserParseMessage(messagepatternParser, index, styles);
  }
}

/** Continues the message of the innermost style until it ends or a style begins. */
export function messagepatternParserParseMessage(
  messagepatternParser: Pinned<MessagepatternParser>,
  index: usize,
  styles: Pinned<Records<MessagepatternStyle>>,
): usize {
  if (!(styles.length > 0)) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  const parent = styles.room[styles.length - 1];
  const msgStart = parent.msgStart;
  const inChoice = parent.styleType === StyleType.Choice;
  const inPlural = (parent.styleType as StyleType) === StyleType.Plural;
  for (;;) {
    const at = index;
    if (!(at < messagepatternParser.text.length)) break;
    const unit = messagepatternParser.text[at];
    index++;
    if (unit === MESSAGEPATTERN_APOS) {
      const at6 = index;
      const next = at6 < messagepatternParser.text.length ? messagepatternParser.text[at6] : 0xffff;
      if (next === MESSAGEPATTERN_APOS) {
        messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.SkipSyntax }, index >>> 0, (index + 1) >>> 0));
        index++;
      } else if (
        next === LEFT_CURLY_BRACE ||
        next === RIGHT_CURLY_BRACE ||
        (inChoice && next === PIPE) ||
        (inPlural && next === MESSAGEPATTERN_POUND)
      ) {
        index = messagepatternParserParseQuotation(messagepatternParser, index);
      } else {
        messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.InsertChar }, index >>> 0, index >>> 0));
      }
    } else if (inPlural && unit === MESSAGEPATTERN_POUND) {
      messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.ReplaceNumber }, (index - 1) >>> 0, index >>> 0));
    } else if (unit === LEFT_CURLY_BRACE) {
      let style: Pinned<MessagepatternStyle> | null;
      const x: [usize, Pinned<MessagepatternStyle> | null] = messagepatternParserParseArg(messagepatternParser, index - 1);
      const lhs = x[0];
      const lhs2: Pinned<MessagepatternStyle> | null = x[1];
      index = lhs;
      style = lhs2;
      const style2: Pinned<MessagepatternStyle> | null = style;
      if (style2 !== null) {
        styles.push(style2);
        return index;
      }
    } else if (unit === RIGHT_CURLY_BRACE || (inChoice && unit === PIPE)) {
      messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.MsgLimit }, (index - 1) >>> 0, index >>> 0));
      const count = messagepatternParser.parts.length;
      const self: One<MessagepatternPart> | null =
        msgStart < messagepatternParser.parts.length ? oneOf<MessagepatternPart>(messagepatternParser.parts.room, msgStart) : null;
      if (self !== null) {
        self[0] = self[0].withPartType({ kind: PartTypeKind.MsgStart, nested: count - msgStart - 1 });
      }
      return index - bitOf(inChoice);
    }
  }
  throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
}

/** Parses quoted text. `index` follows the opening apostrophe. The closing apostrophe may be missing. */
export function messagepatternParserParseQuotation(messagepatternParser: Pinned<MessagepatternParser>, index: usize): usize {
  messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.SkipSyntax }, (index - 1) >>> 0, index >>> 0));
  for (;;) {
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([index + 1, messagepatternParser.text.length]);
    const from = lent.value[0];
    const end = lent.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      let x: Lasting<u16[]>;
      if (item <= messagepatternParser.text.length) {
        const value: Lasting<u16[]> = subarray(messagepatternParser.text, item);
        x = value;
      } else {
        x = [];
      }
      const all: Lasting<u16[]> = [MESSAGEPATTERN_APOS];
      if (x.length >= 1 && isSameList<u16>(subarray(x, 0, 1), all, (x, y) => x === y)) {
        found = item;
        break;
      }
    }
    const result: usize | null = found;
    if (result === null) break;
    index = result + 1;
    const at = index;
    if ((at < messagepatternParser.text.length ? messagepatternParser.text[at] : 0xffff) !== MESSAGEPATTERN_APOS) {
      messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.SkipSyntax }, result >>> 0, index >>> 0));
      return index;
    }
    messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.SkipSyntax }, index >>> 0, (index + 1) >>> 0));
  }
  return messagepatternParser.text.length;
}

/** Parses the argument whose '{' is at `index`. Stops at the start of a choice, plural or select style. */
export function messagepatternParserParseArg(
  messagepatternParser: Pinned<MessagepatternParser>,
  index: usize,
): [usize, Pinned<MessagepatternStyle> | null] {
  const arg = messagepatternParser.parts.length;
  messagepatternParser.parts.push(new MessagepatternPart({ kind: PartTypeKind.Arg, nested: 0 }, index >>> 0, index >>> 0));
  const nameIndex2 = skipWhiteSpace(messagepatternParser.text, index + 1);
  let x: Lasting<u16[]>;
  if (nameIndex2 <= messagepatternParser.text.length) {
    const value: Lasting<u16[]> = subarray(messagepatternParser.text, nameIndex2);
    x = value;
  } else {
    x = [];
  }
  const isPart = (given: u16): boolean => {
    let holds: boolean = !(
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
    if (holds) {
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
      holds = !x22;
    }
    return holds;
  };
  let count = 0;
  for (const item of x) {
    if (!isPart(item)) break;
    count++;
  }
  let index2: usize = nameIndex2 + count;
  let x2: Lasting<u16[]>;
  if (nameIndex2 <= index2 && index2 <= messagepatternParser.text.length) {
    const value: Lasting<u16[]> = subarray(messagepatternParser.text, nameIndex2, index2);
    x2 = value;
  } else {
    x2 = [];
  }
  const x22: Lasting<u16[]> = x2;
  if (!isNameOrNumber(x22)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
  index2 = skipWhiteSpace(messagepatternParser.text, index2);
  const at = index2;
  if ((at < messagepatternParser.text.length ? messagepatternParser.text[at] : 0xffff) === MESSAGEPATTERN_COMMA) {
    const typeIndex = skipWhiteSpace(messagepatternParser.text, index2 + 1);
    const isLetter = (given: u16): boolean => {
      const x3 = given | 32;
      return x3 >= 97 && x3 <= 122;
    };
    let x3: Lasting<u16[]>;
    if (typeIndex <= messagepatternParser.text.length) {
      const value: Lasting<u16[]> = subarray(messagepatternParser.text, typeIndex);
      x3 = value;
    } else {
      x3 = [];
    }
    let count2 = 0;
    for (const item of x3) {
      if (!isLetter(item)) break;
      count2++;
    }
    const x4: [Lasting<u16[]>, Lasting<u16[]>] = count2 <= x3.length ? [subarray(x3, 0, count2), subarray(x3, count2)] : [[], []];
    const name: Lasting<u16[]> = x4[0];
    if (!(name.length >= 1 && name.length <= MESSAGEPATTERN_MAX_LENGTH)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
    index2 = skipWhiteSpace(messagepatternParser.text, typeIndex + name.length);
    const at6 = index2;
    const hasStyle = (at6 < messagepatternParser.text.length ? messagepatternParser.text[at6] : 0xffff) === MESSAGEPATTERN_COMMA;
    const isName = (letters2: Bytes): boolean => {
      const count3 = name.length;
      return count3 === letters2.length && allFrom(0, count3, i => (name[i] | 32) === letters2[i]);
    };
    let found: [Bytes, StyleType] | null = null;
    for (const item of [TYPES[0], TYPES[1], TYPES[2], TYPES[3]] as const) {
      const letters2 = item[0];
      if (isName(letters2)) {
        found = item;
        break;
      }
    }
    const result: [Bytes, StyleType] | null = found;
    if (result !== null) {
      const styleType = result[1];
      if (!hasStyle) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
      return [index2 + 1, pinned(new MessagepatternStyle(styleType, arg, 0, true, false))];
    }
    if (hasStyle) index2 = messagepatternParserSkipSimpleStyle(messagepatternParser, index2 + 1);
  }
  const at6 = index2;
  if (!((at6 < messagepatternParser.text.length ? messagepatternParser.text[at6] : 0xffff) === RIGHT_CURLY_BRACE))
    throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
  messagepatternParserFinishArg(messagepatternParser, arg, index2 + 1);
  return [index2 + 1, null];
}

export function messagepatternParserFinishArg(messagepatternParser: Pinned<MessagepatternParser>, arg: usize, limit: usize): void {
  let x: Lasting<MessagepatternPart[]>;
  if (arg <= messagepatternParser.parts.length) {
    const value: Lasting<MessagepatternPart[]> = subarray(messagepatternParser.parts.room, arg, messagepatternParser.parts.length);
    x = value;
  } else {
    x = [];
  }
  if (x.length >= 1) {
    const nested: Lasting<MessagepatternPart[]> = subarray(x, 1);
    const nested2 = nested.length;
    x[0] = x[0].withPartType({ kind: PartTypeKind.Arg, nested: nested2 });
    x[0] = x[0].withLimit(limit >>> 0);
    return;
  }
}

export function messagepatternParserSkipSimpleStyle(messagepatternParser: Pinned<MessagepatternParser>, start: usize): usize {
  let index: usize = start;
  let nestedBraces: usize = 0 as usize;
  for (;;) {
    const at = index;
    if (!(at < messagepatternParser.text.length)) break;
    const unit = messagepatternParser.text[at];
    switch (unit) {
      case MESSAGEPATTERN_APOS: {
        const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([index + 1, messagepatternParser.text.length]);
        const from = lent.value[0];
        const end = lent.value[1];
        let found: usize | null = null;
        for (let item = from; item < end; item++) {
          let x: Lasting<u16[]>;
          if (item <= messagepatternParser.text.length) {
            const value: Lasting<u16[]> = subarray(messagepatternParser.text, item);
            x = value;
          } else {
            x = [];
          }
          const all: Lasting<u16[]> = [MESSAGEPATTERN_APOS];
          if (x.length >= 1 && isSameList<u16>(subarray(x, 0, 1), all, (x, y) => x === y)) {
            found = item;
            break;
          }
        }
        const result: usize | null = found;
        if (result === null) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
        index = result;
        break;
      }
      case LEFT_CURLY_BRACE: {
        nestedBraces++;
        break;
      }
      case RIGHT_CURLY_BRACE: {
        if (nestedBraces > 0) {
          nestedBraces--;
          break;
        }
        if (!(index - start <= MESSAGEPATTERN_MAX_LENGTH)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
        return index;
      }
    }
    index++;
  }
  throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
}

/** Parses up to the next message. `index` is the start of the style, or the '|' or '}' after a message. */
export function messagepatternParserParseChoice(
  messagepatternParser: Pinned<MessagepatternParser>,
  style: Pinned<MessagepatternStyle>,
  index: usize,
): StyleStep {
  if (!style.isEmpty && (index < messagepatternParser.text.length ? messagepatternParser.text[index] : 0xffff) === RIGHT_CURLY_BRACE) {
    return { kind: StyleStepKind.End, value: index };
  }
  const numberIndex = skipWhiteSpace(messagepatternParser.text, index + bitOf(!style.isEmpty));
  const index2 = messagepatternParserSkipDouble(messagepatternParser, numberIndex);
  if (!(index2 - numberIndex <= MESSAGEPATTERN_MAX_LENGTH)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
  messagepatternParserParseDouble(messagepatternParser, numberIndex, index2, true);
  const index3 = skipWhiteSpace(messagepatternParser.text, index2);
  const x = index3 < messagepatternParser.text.length ? messagepatternParser.text[index3] : 0xffff;
  if (!(x === MESSAGEPATTERN_POUND || x === 60 || x === 8804)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
  return { kind: StyleStepKind.Message, value: index3 + 1 };
}

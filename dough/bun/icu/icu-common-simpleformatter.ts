// Made by tools/from-rust/bun.sh.
import { bitOf, subarray } from "dough";
import { Vec, pinned, roomy } from "../rust/vec.ts";
import { orderOfOptions, saturatingAddUsize } from "../rust/formatting.ts";
import { ARG_NUM_LIMIT, CLOSE_BRACE, DIGIT_NINE, DIGIT_ZERO, MAX_SEGMENT_LENGTH, MAX_STRING_CAPACITY } from "./constants.ts";
import { OPEN_BRACE, SIMPLEFORMATTER_APOS, TOO_LONG } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { DynTextBuf } from "./abstract.ts";
import { PatternParts } from "./records-8.ts";
import { SimpleFormatter, SimpleformatterPartKind } from "./records-9.ts";
import type { SimpleformatterPart } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { VecU16AsTextBuf } from "./behind-2.ts";
import { u16sTempSubString } from "./icu-common-unistr.ts";

/** Stops at a length that no text can have, which bounds a result that repeats its input. */
export function formatParts(rest: Lasting<u16[]>, values: Lasting<Lasting<u16[]>[]>, appendTo: DynTextBuf): void {
  let rest2: Lasting<u16[]> = rest;
  const next = (): SimpleformatterPart | null => {
    if (!(rest2.length > 0)) return null;
    const n = rest2[0];
    const after: Lasting<u16[]> = subarray(rest2, 1);
    const length = Math.max(n - ARG_NUM_LIMIT, 0);
    let x: Lasting<u16[]>;
    if (length <= after.length) {
      const value: Lasting<u16[]> = subarray(after, length);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    rest2 = x2;
    let x3: SimpleformatterPart;
    if (length === 0) {
      x3 = { kind: SimpleformatterPartKind.Argument, value: n };
    } else {
      let x4: Lasting<u16[]>;
      if (length <= after.length) {
        const value: Lasting<u16[]> = subarray(after, 0, length);
        x4 = value;
      } else {
        x4 = [];
      }
      const x42: Lasting<u16[]> = x4;
      x3 = { kind: SimpleformatterPartKind.Text, value: x42 };
    }
    const x32: SimpleformatterPart = x3;
    return x32;
  };
  for (;;) {
    const text = next();
    if (text === null) break;
    const x2 = text as SimpleformatterPart;
    let x: Lasting<u16[]> | null;
    if (x2.kind === SimpleformatterPartKind.Argument) {
      const n = x2.value;
      x = n < values.length ? values[n] : null;
    } else {
      const text2: Lasting<u16[]> = x2.value;
      x = text2;
    }
    const x3: Lasting<u16[]> | null = x;
    if (x3 === null) break;
    const text2: Lasting<u16[]> = x3 as Lasting<u16[]>;
    const room = Math.max(TOO_LONG - appendTo.len(), 0);
    const to = Math.min(text2.length, room);
    let x4: Lasting<u16[]>;
    if (to <= text2.length) {
      const value: Lasting<u16[]> = subarray(text2, 0, to);
      x4 = value;
    } else {
      x4 = [];
    }
    const x42: Lasting<u16[]> = x4;
    appendTo.addAll(x42);
  }
}

/** Parses "12}". Returns the number and the text after the brace. */
export function parseArgument(text: Lasting<u16[]>): [usize, Lasting<u16[]>] | null {
  const count = Math.min(text.length, 3);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const item = text[i];
    if (!(item >= DIGIT_ZERO && item <= DIGIT_NINE)) break;
    count2++;
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>] = count2 <= text.length ? [subarray(text, 0, count2), subarray(text, count2)] : [[], []];
  if (!(x[1].length >= 1 && x[1][0] === CLOSE_BRACE)) return null;
  const digits: Lasting<u16[]> = x[0];
  const rest: Lasting<u16[]> = subarray(x[1], 1);
  let sum: usize = 0;
  for (const item of digits) {
    sum = sum * 10 + ((item - DIGIT_ZERO) & 0xffff);
  }
  return sum < ARG_NUM_LIMIT && !(digits.length === 0 || (digits.length >= 2 && digits[0] === DIGIT_ZERO)) ? [sum, rest] : null;
}

/** Keeps the parts compiled so far after a failure, with an argument limit of 0. */
export function simpleFormatterApplyPatternMinMaxArguments(
  simpleFormatter: Pinned<SimpleFormatter>,
  pattern: Lasting<u16[]>,
  min: usize,
  max: usize,
): void {
  simpleFormatter.compiledPattern.become(roomy<u16>(pattern.length + (0 + Math.trunc(pattern.length / MAX_SEGMENT_LENGTH)) + 2));
  const compiled = simpleFormatter.compiledPattern;
  compiled.push(0);
  let rest: Lasting<u16[]> = pattern;
  let limit: usize = 0 as usize;
  let textLength: usize = 0 as usize;
  let inQuote: boolean = false as boolean;
  while (rest.length >= 1) {
    let c: u16 = rest[0];
    const after: Lasting<u16[]> = subarray(rest, 1);
    rest = after;
    if (c === SIMPLEFORMATTER_APOS && after.length >= 1 && after[0] === SIMPLEFORMATTER_APOS) {
      const after2: Lasting<u16[]> = subarray(after, 1);
      rest = after2;
    } else {
      if (c === SIMPLEFORMATTER_APOS && inQuote) {
        inQuote = false as boolean;
        continue;
      }
      if (c === SIMPLEFORMATTER_APOS && after.length >= 1 && (after[0] === OPEN_BRACE || after[0] === CLOSE_BRACE)) {
        const brace = after[0];
        const after2: Lasting<u16[]> = subarray(after, 1);
        c = brace;
        rest = after2;
        inQuote = true as boolean;
      } else if (c === OPEN_BRACE && !inQuote) {
        let number: usize;
        const x: [usize, Lasting<u16[]>] | null = parseArgument(after);
        if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        const lhs = x[0];
        const lhs2: Lasting<u16[]> = x[1];
        number = lhs;
        rest = lhs2;
        compiled.push(number & 0xffff);
        limit = Math.max(limit, number + 1);
        textLength = 0 as usize;
        continue;
      }
    }
    textLength = (textLength % MAX_SEGMENT_LENGTH) + 1;
    if (textLength === 1) compiled.push(0);
    const lengthIndex = compiled.length - textLength;
    const value = (ARG_NUM_LIMIT + textLength) & 0xffff;
    if (lengthIndex < compiled.length) compiled.room[lengthIndex] = value;
    compiled.push(c);
  }
  if (limit < min || max < limit) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const value = limit & 0xffff;
  if (0 < compiled.length) compiled.room[0] = value;
}

/** Returns `None` if the result exceeds `MAX_STRING_CAPACITY`. */
export function simpleFormatterFormatUnlessTooLong(
  simpleFormatter: Pinned<SimpleFormatter>,
  values: Lasting<Lasting<u16[]>[]>,
): Pinned<Vec<u16>> | null {
  const all: Lasting<u16[]> = simpleFormatter.compiledPattern.length === 0 ? [0] : simpleFormatter.compiledPattern.all();
  let x: Lasting<u16[]>;
  if (1 <= all.length) {
    const value: Lasting<u16[]> = subarray(all, 1);
    x = value;
  } else {
    x = [];
  }
  const rest: Lasting<u16[]> = x;
  let rest2: Lasting<u16[]> = rest;
  const next = (): SimpleformatterPart | null => {
    if (!(rest2.length > 0)) return null;
    const n = rest2[0];
    const after: Lasting<u16[]> = subarray(rest2, 1);
    const length = Math.max(n - ARG_NUM_LIMIT, 0);
    let x2: Lasting<u16[]>;
    if (length <= after.length) {
      const value: Lasting<u16[]> = subarray(after, length);
      x2 = value;
    } else {
      x2 = [];
    }
    const x22: Lasting<u16[]> = x2;
    rest2 = x22;
    let x3: SimpleformatterPart;
    if (length === 0) {
      x3 = { kind: SimpleformatterPartKind.Argument, value: n };
    } else {
      let x4: Lasting<u16[]>;
      if (length <= after.length) {
        const value: Lasting<u16[]> = subarray(after, 0, length);
        x4 = value;
      } else {
        x4 = [];
      }
      const x42: Lasting<u16[]> = x4;
      x3 = { kind: SimpleformatterPartKind.Text, value: x42 };
    }
    const x32: SimpleformatterPart = x3;
    return x32;
  };
  let sum: usize = 0;
  for (;;) {
    const item = next();
    if (item === null) break;
    const x3 = item as SimpleformatterPart;
    let x2: Lasting<u16[]> | null;
    if (x3.kind === SimpleformatterPartKind.Argument) {
      const n = x3.value;
      x2 = n < values.length ? values[n] : null;
    } else {
      const text: Lasting<u16[]> = x3.value;
      x2 = text;
    }
    const x22: Lasting<u16[]> | null = x2;
    if (x22 === null) break;
    sum = saturatingAddUsize(sum, x22.length);
  }
  let x2: Pinned<Vec<u16>> | null;
  if (sum <= MAX_STRING_CAPACITY) {
    let result: Pinned<Vec<u16>>;
    try {
      result = pinned(roomy<u16>(sum));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = pinned(new Vec<u16>());
    }
    formatParts(rest, values, new VecU16AsTextBuf(result));
    x2 = result;
  } else {
    x2 = null;
  }
  const x22: Pinned<Vec<u16>> | null = x2;
  return x22;
}

export function newPatternParts(pattern: Lasting<u16[]>): PatternParts {
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern, 2, 2);
  const text = pinned(roomy<u16>(pattern.length));
  const offsets: Lasting<(usize | null)[]> = [null, null];
  let x: Lasting<u16[]>;
  if (1 <= formatter.compiledPattern.length) {
    const value: Lasting<u16[]> = subarray(formatter.compiledPattern.room, 1, formatter.compiledPattern.length);
    x = value;
  } else {
    x = [];
  }
  let rest: Lasting<u16[]> = x;
  const next = (): SimpleformatterPart | null => {
    if (!(rest.length > 0)) return null;
    const n = rest[0];
    const after: Lasting<u16[]> = subarray(rest, 1);
    const length = Math.max(n - ARG_NUM_LIMIT, 0);
    let x3: Lasting<u16[]>;
    if (length <= after.length) {
      const value: Lasting<u16[]> = subarray(after, length);
      x3 = value;
    } else {
      x3 = [];
    }
    const x32: Lasting<u16[]> = x3;
    rest = x32;
    let x4: SimpleformatterPart;
    if (length === 0) {
      x4 = { kind: SimpleformatterPartKind.Argument, value: n };
    } else {
      let x5: Lasting<u16[]>;
      if (length <= after.length) {
        const value: Lasting<u16[]> = subarray(after, 0, length);
        x5 = value;
      } else {
        x5 = [];
      }
      const x52: Lasting<u16[]> = x5;
      x4 = { kind: SimpleformatterPartKind.Text, value: x52 };
    }
    const x42: SimpleformatterPart = x4;
    return x42;
  };
  for (;;) {
    const part = next();
    if (part === null) break;
    const x3 = part as SimpleformatterPart;
    if (x3.kind === SimpleformatterPartKind.Argument) {
      const n = x3.value;
      const value = text.length;
      if (n < 2) {
        offsets[n] = value;
      }
    } else {
      const part2: Lasting<u16[]> = x3.value;
      text.add(part2);
    }
  }
  const zero = offsets[0];
  const one = offsets[1];
  const value: usize | null = orderOfOptions(one, zero, (x, y) => (x < y ? -1 : bitOf(x > y))) < 0 ? zero : one;
  const first: usize | null = orderOfOptions(one, zero, (x, y) => (x < y ? -1 : bitOf(x > y))) < 0 ? one : zero;
  const suffixStart = value !== null ? value : 0;
  const x3: [usize, usize] = first !== null ? [first, suffixStart - first] : [0, suffixStart + 1];
  const prefixEnd = x3[0];
  const infixLength = x3[1];
  return new PatternParts(
    text,
    prefixEnd,
    infixLength,
    suffixStart,
    orderOfOptions(zero, one, (x, y) => (x < y ? -1 : bitOf(x > y))),
  );
}

/** Returns the text before, between and after the arguments. */
export function patternPartsPieces(patternParts: PatternParts): [Lasting<u16[]>, Lasting<u16[]>, Lasting<u16[]>] {
  let x: Lasting<u16[]>;
  if (patternParts.prefixEnd <= patternParts.text.length) {
    const value: Lasting<u16[]> = subarray(patternParts.text.room, 0, patternParts.prefixEnd);
    x = value;
  } else {
    x = [];
  }
  const all: Lasting<u16[]> = u16sTempSubString(patternParts.text.all(), patternParts.prefixEnd, patternParts.infixLength);
  let x2: Lasting<u16[]>;
  if (patternParts.suffixStart <= patternParts.text.length) {
    const value: Lasting<u16[]> = subarray(patternParts.text.room, patternParts.suffixStart, patternParts.text.length);
    x2 = value;
  } else {
    x2 = [];
  }
  return [x, all, x2];
}

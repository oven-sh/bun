"use on demand";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { Vec } from "../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { decodeSurrogatePair, u16IsLead } from "../../../bun-core/index.ts";
import { isIdContinue, isIdStart } from "../../../bun-core/string/immutable/icu-properties.ts";
import { encodedSliceCharAt } from "../../../bun-core/string/index.ts";
import { type EncodedSlice, maxLength } from "../../../model/core/string.ts";
import { type PatternError, PatternErrorKind, ThrownPatternError } from "../urlpattern.ts";

export const enum TokenType {
  Open,
  Close,
  Regexp,
  Name,
  Char,
  EscapedChar,
  OtherModifier,
  Asterisk,
  End,
  InvalidChar,
}

export const enum Policy {
  Strict,
  Lenient,
}

/** Positions are in code units of a string, which has fewer than 2^31. */
export class TokenizerToken implements Value {
  constructor(
    readonly kind: TokenType,
    readonly index: u32,
    readonly valueStart: u32,
    readonly valueEnd: u32,
  ) {}

  withIndex(value: u32): TokenizerToken {
    "use inline";
    return new TokenizerToken(this.kind, /* index */ value, this.valueStart, this.valueEnd);
  }

  static new(kind: TokenType, index: usize, value: [usize, usize]): TokenizerToken {
    return new TokenizerToken(kind, index >>> 0, value[0] >>> 0, value[1] >>> 0);
  }

  getValue(): [usize, usize] {
    return [this.valueStart, this.valueEnd];
  }
}

/** WebKit's list holds as many bytes as a string has characters, which bounds what the URL parser is then given. */
const WEBKIT_TOKEN_SIZE: usize = 40;

const NOTHING_TO_ESCAPE: PatternError = { kind: PatternErrorKind.Type, value: "No character is provided after escape." };
const NOT_ASCII: PatternError = { kind: PatternErrorKind.Type, value: "Current codepoint is not ascii" };

/** <https://urlpattern.spec.whatwg.org/#is-a-valid-name-code-point> */
export function isValidNameCodePoint(codePoint: u32, isFirst: boolean): boolean {
  if (codePoint === 95 || codePoint === 36) return true;
  if (isFirst) return isIdStart(codePoint);
  return isIdContinue(codePoint) || codePoint === 8204 || codePoint === 8205;
}

/** The code point at `position`, and the position after it. */
function codePointAt(input: EncodedSlice, position: usize): [u32, usize] {
  const unit = encodedSliceCharAt(input, position);
  const next = position + 1;
  if (u16IsLead(unit) && next < input.len) {
    const codePoint = decodeSurrogatePair(unit, encodedSliceCharAt(input, next));
    if (codePoint !== null) return [codePoint, next + 1];
  }
  return [unit, next];
}

function asciiAt(input: EncodedSlice, position: usize): u8 | null {
  const char = encodedSliceCharAt(input, position);
  return char <= 255 && isAsciiCode(char) ? char : null;
}

function nameEnd(input: EncodedSlice, start: usize): usize {
  let position: usize = start;
  while (position < input.len) {
    const [codePoint, next]: [u32, usize] = codePointAt(input, position);
    if (!isValidNameCodePoint(codePoint, position === start)) break;
    position = next;
  }
  if (position === start) throw new ThrownPatternError({ kind: PatternErrorKind.EmptyName, value: start });
  return position;
}

/** The position of the `)` that closes the group whose contents begin at `start`. */
function regexpEnd(input: EncodedSlice, start: usize): usize {
  let depth: usize = 1;
  let position: usize = start;
  while (position < input.len) {
    const isLast = position === input.len - 1;
    const ascii = asciiAt(input, position);
    if (ascii === null) throw new ThrownPatternError(NOT_ASCII);
    switch (ascii) {
      case ch("?"):
        if (position === start) throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Regex cannot start with modifier." });
        break;
      case ch("\\"):
        if (isLast) throw new ThrownPatternError(NOTHING_TO_ESCAPE);
        position++;
        if (asciiAt(input, position) === null) throw new ThrownPatternError(NOT_ASCII);
        break;
      case ch(")"):
        if (depth === 1) return position;
        depth--;
        break;
      case ch("("):
        if (isLast) throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "No closing token is provided by end of string." });
        if (asciiAt(input, position + 1) !== ch("?")) {
          throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Required OtherModifier token is not provided in regex." });
        }
        depth++;
        break;
    }
    position++;
  }
  throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Current open token does not have a corresponding close token." });
}

function tokenAt(input: EncodedSlice, index: usize): TokenizerToken {
  const [codePoint, next]: [u32, usize] = codePointAt(input, index);
  let kind: TokenType;
  let value: [usize, usize];
  if (codePoint <= 255 && codePoint === ch("*")) {
    kind = TokenType.Asterisk;
    value = [index, next];
  } else if (codePoint <= 255 && (codePoint === ch("+") || codePoint === ch("?"))) {
    kind = TokenType.OtherModifier;
    value = [index, next];
  } else if (codePoint <= 255 && codePoint === ch("{")) {
    kind = TokenType.Open;
    value = [index, next];
  } else if (codePoint <= 255 && codePoint === ch("}")) {
    kind = TokenType.Close;
    value = [index, next];
  } else {
    if (codePoint <= 255 && codePoint === ch("\\") && next === input.len) throw new ThrownPatternError(NOTHING_TO_ESCAPE);
    if (codePoint <= 255 && codePoint === ch("\\")) {
      kind = TokenType.EscapedChar;
      value = [next, codePointAt(input, next)[1]];
    } else if (codePoint <= 255 && codePoint === ch(":")) {
      kind = TokenType.Name;
      value = [next, nameEnd(input, next)];
    } else if (codePoint <= 255 && codePoint === ch("(")) {
      kind = TokenType.Regexp;
      value = [next, regexpEnd(input, next)];
    } else {
      kind = TokenType.Char;
      value = [index, next];
    }
  }
  return TokenizerToken.new(kind, index, value);
}

/** <https://urlpattern.spec.whatwg.org/#tokenize>. It fills `tokens`, which ends with the one of `TokenType.End`. */
export function tokenize(input: EncodedSlice, policy: Policy, tokens: Pinned<Vec<TokenizerToken>>): void {
  const maxTokens = Math.trunc(maxLength() / WEBKIT_TOKEN_SIZE);
  const add = (token: TokenizerToken): void => {
    let holds = tokens.length >= maxTokens;
    if (!holds) {
      tokens.reserve(1);
      holds = false;
    }
    if (holds) {
      throw new ThrownPatternError({
        kind: PatternErrorKind.Type,
        value: "URLPattern constructor: Failed to create URLPattern (from input string)",
      });
    }
    tokens.push(token);
  };
  let index: usize = 0;
  while (index < input.len) {
    const invalid = TokenizerToken.new(TokenType.InvalidChar, index, [index, index + 1]);
    let result: TokenizerToken | ThrownPatternError;
    try {
      result = tokenAt(input, index);
    } catch (e) {
      if (!(e instanceof ThrownPatternError)) throw e;
      result = e;
    }
    let token2: TokenizerToken;
    if (!(result instanceof ThrownPatternError)) {
      token2 = result;
    } else {
      if (result instanceof ThrownPatternError) {
        const error = result.error;
        if (policy === Policy.Strict) throw new ThrownPatternError(error);
      }
      token2 = invalid;
    }
    let token = token2;
    const isRegexp = token.kind === TokenType.Regexp;
    // Unlike the spec, an empty group becomes a token too, and is accepted at the end of a pattern.
    let isEmptyRegexp = isRegexp;
    if (isEmptyRegexp) {
      const pair = token.getValue();
      isEmptyRegexp = pair[0] >= pair[1];
    }
    if (isEmptyRegexp && policy === Policy.Lenient) {
      add(invalid);
      token = token.withIndex((token.index + 1) >>> 0);
    }
    add(token);
    index = token.getValue()[1] + bitOf(isRegexp);
    if (isEmptyRegexp && policy === Policy.Strict && index < input.len) {
      throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Regex length is zero." });
    }
  }
  add(TokenizerToken.new(TokenType.End, index, [index, index]));
}

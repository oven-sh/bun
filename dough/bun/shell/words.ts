import { ch } from "dough";
import { Vec8, bytesOf, display, isSame, isText, storeWtf8 } from "../rust/bytes.ts";
import { parseUsize } from "../rust/numbers.ts";
import { Redirects } from "./ast.ts";
import { TextRange, TokenTag } from "./tokens.ts";
import type { Token } from "./tokens.ts";
import {
  AddDelimiter,
  LEX_JS_OBJREF_PREFIX,
  LEX_JS_REF_TERMINATOR,
  LEX_JS_STRING_PREFIX,
  Lexer,
  LexerError,
  MAX_SUBSHELL_DEPTH,
  RedirectDirection,
  StringEncoding,
  SubShellKind,
  continueFromSublexer,
  lex,
  lexerAddError,
  makeSublexer,
} from "./lexer.ts";
import { CharState, InputChar, srcSetAsciiI, srcSetUnicodeCursor } from "./chars.ts";
import { ThrownLexerError } from "./lexer.ts";

const BYTES_SUBSHELL_SPACE_NESTING_SPACE_DEPTH_SPACE_EXCEEDED = bytesOf("Subshell nesting depth exceeded");
const BYTES_INVALID_SPACE_JS_SPACE_STRING_SPACE_REF_SPACE_28_OUT_SPACE_OF_SPACE_BOUNDS_29 = bytesOf(
  "Invalid JS string ref (out of bounds)",
);
const BYTES_INVALID_SPACE_JS_SPACE_OBJECT_SPACE_REF_SPACE_28_OUT_SPACE_OF_SPACE_BOUNDS_29 = bytesOf(
  "Invalid JS object ref (out of bounds)",
);

export function appendCharToStrPool<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, lexer: Lexer, char: u32): void {
  if (encoding === StringEncoding.Ascii) {
    // ENCODING==Ascii guarantees char < 256
    lexer.strpool.push(char);
    lexer.j++;
  } else {
    if (char <= 0x7f) {
      // guarded by char <= 0x7F
      lexer.strpool.push(char);
      lexer.j++;
      return;
    }
    appendUnicodeCharToStrPool(lexer, char);
  }
}

function appendUnicodeCharToStrPool(lexer: Lexer, char: u32): void {
  const bytes: Inline<Uint8Array, 4> = new Uint8Array(4);
  const n = storeWtf8(bytes, char);
  lexer.j += n >>> 0;
  lexer.strpool.add(bytes.subarray(0, n));
}

function isImmediatelyEscapedQuote(lexer: Lexer): boolean {
  return (
    (lexer.chars.state === CharState.Double &&
      lexer.chars.current !== null &&
      !lexer.chars.current.escaped &&
      lexer.chars.current.char === ch('"') &&
      lexer.chars.prev !== null &&
      !lexer.chars.prev.escaped &&
      lexer.chars.prev.char === ch('"')) ||
    (lexer.chars.state === CharState.Single &&
      lexer.chars.current !== null &&
      !lexer.chars.current.escaped &&
      lexer.chars.current.char === ch("'") &&
      lexer.chars.prev !== null &&
      !lexer.chars.prev.escaped &&
      lexer.chars.prev.char === ch("'"))
  );
}

export function breakWord(lexer: Lexer, addDelimiter: AddDelimiter): void {
  const { wordStart: start, j: end } = lexer;
  if (start !== end || isImmediatelyEscapedQuote(lexer)) {
    const tok: Token =
      lexer.chars.state === CharState.Normal
        ? { kind: TokenTag.Text, value: new TextRange(start, end) }
        : lexer.chars.state === CharState.Single
          ? { kind: TokenTag.SingleQuotedText, value: new TextRange(start, end) }
          : { kind: TokenTag.DoubleQuotedText, value: new TextRange(start, end) };
    lexer.tokens.push(tok);
    if (addDelimiter !== AddDelimiter.No) lexer.tokens.push({ kind: TokenTag.Delimit });
  } else if (
    addDelimiter === AddDelimiter.AfterWord &&
    lexer.tokens.length !== 0 &&
    (lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.Var ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.VarArgv ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.Text ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.SingleQuotedText ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.DoubleQuotedText ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.BraceBegin ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.Comma ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.BraceEnd ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.CmdSubstEnd ||
      lexer.tokens[lexer.tokens.length - 1].kind === TokenTag.Asterisk)
  ) {
    lexer.tokens.push({ kind: TokenTag.Delimit });
    lexer.delimitQuote = false;
  }
  lexer.wordStart = lexer.j;
}

export function eatSimpleRedirect(lexer: Lexer, dir: RedirectDirection): u8 {
  const isDouble = eatSimpleRedirectOperator(lexer, dir);
  if (isDouble) {
    if (dir === RedirectDirection.Out) return Redirects.APPEND | Redirects.STDOUT;
    return Redirects.STDIN | Redirects.APPEND;
  }
  if (dir === RedirectDirection.Out) return Redirects.STDOUT;
  return Redirects.STDIN;
}

/**
 * Returns true if the operator is "double one": >> or <<
 * Returns false if not doubled or invalid (e.g. <> ><)
 */
export function eatSimpleRedirectOperator(lexer: Lexer, dir: RedirectDirection): boolean {
  const peeked = lexerPeek(lexer);
  if (peeked !== null) {
    if (peeked.escaped) return false;
    const c = peeked.char;
    if (c === ch(">")) {
      if (dir === RedirectDirection.Out) {
        eat(lexer);
        return true;
      }
      return false;
    }
    const c2 = peeked.char;
    if (c2 === ch("<")) {
      if (dir === RedirectDirection.In) {
        eat(lexer);
        return true;
      }
      return false;
    }
    return false;
  }
  return false;
}

export function eatRedirect(lexer: Lexer, first: InputChar): u8 | null {
  let flags: u8 = 0;
  const c = first.char;
  if (c === ch("0")) {
    flags |= Redirects.STDIN;
  } else {
    const c2 = first.char;
    if (c2 === ch("1")) {
      flags |= Redirects.STDOUT;
    } else {
      const c3 = first.char;
      if (c3 === ch("2")) {
        flags |= Redirects.STDERR;
      } else {
        return null;
      }
    }
  }
  const input = lexerPeek(lexer);
  if (input !== null) {
    if (input.escaped) return null;
    const c2 = input.char;
    if (c2 === ch(">")) {
      eat(lexer);
      const isDouble = eatSimpleRedirectOperator(lexer, RedirectDirection.Out);
      if (isDouble) flags |= Redirects.APPEND;
      const peeked = lexerPeek(lexer);
      if (peeked !== null) {
        if (!peeked.escaped && peeked.char === ch("&")) {
          eat(lexer);
          const peeked2 = lexerPeek(lexer);
          if (peeked2 !== null) {
            const c22 = peeked2.char;
            if (c22 === ch("1")) {
              eat(lexer);
              if ((flags & Redirects.STDOUT) === 0 && (flags & Redirects.STDERR) !== 0) {
                flags |= Redirects.DUPLICATE_OUT;
                flags |= Redirects.STDOUT;
                flags &= ~Redirects.STDERR;
              } else {
                return null;
              }
            } else {
              const c23 = peeked2.char;
              if (c23 === ch("2")) {
                eat(lexer);
                if ((flags & Redirects.STDERR) === 0 && (flags & Redirects.STDOUT) !== 0) {
                  flags |= Redirects.DUPLICATE_OUT;
                  flags |= Redirects.STDERR;
                  flags &= ~Redirects.STDOUT;
                } else {
                  return null;
                }
              } else {
                return null;
              }
            }
          }
        }
      }
      return flags;
    }
    const c3 = input.char;
    if (c3 === ch("<")) {
      const isDouble = eatSimpleRedirectOperator(lexer, RedirectDirection.In);
      if (isDouble) flags |= Redirects.APPEND;
      return flags;
    }
    return null;
  }
  return null;
}

export function eatSubshell<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, lexer: Lexer, kind: SubShellKind): void {
  if (lexer.subshellDepth >= MAX_SUBSHELL_DEPTH) {
    lexerAddError(lexer, BYTES_SUBSHELL_SPACE_NESTING_SPACE_DEPTH_SPACE_EXCEEDED);
    throw new ThrownLexerError(LexerError.SubshellDepthExceeded);
  }
  if (kind === SubShellKind.Dollar) {
    // Eat the open paren
    eat(lexer);
  }
  if (kind === SubShellKind.Dollar || kind === SubShellKind.Backtick) {
    lexer.tokens.push({ kind: TokenTag.CmdSubstBegin });
    if (lexer.chars.state === CharState.Double) lexer.tokens.push({ kind: TokenTag.CmdSubstQuoted });
  } else {
    lexer.tokens.push({ kind: TokenTag.OpenParen });
  }
  const prevQuoteState: CharState = lexer.chars.state;
  const sublexer = makeSublexer(lexer, kind);
  lex(encoding, sublexer);
  continueFromSublexer(lexer, sublexer);
  lexer.chars.state = prevQuoteState;
}

function appendStringToStrPool(lexer: Lexer, bunstr: string): void {
  const start = lexer.strpool.length;
  lexer.strpool.addUtf8(bunstr);
  const end = lexer.strpool.length;
  lexer.j += end - start;
}

export function handleJsStringRef(lexer: Lexer, bunstr: string): void {
  if (bunstr.length === 0) {
    // Empty JS string ref: emit a zero-length DoubleQuotedText token directly.
    // The parser converts this to a quoted_empty atom, preserving the empty arg.
    // This works regardless of the lexer's current quote state (Normal/Single/Double)
    // because the \x08 marker is processed before quote-state handling.
    const pos = lexer.j;
    lexer.tokens.push({ kind: TokenTag.DoubleQuotedText, value: new TextRange(pos, pos) });
    return;
  }
  const start = lexer.j;
  appendStringToStrPool(lexer, bunstr);
  lexer.jsStringRanges.push(new TextRange(start, lexer.j));
  // Interpolated values are data, not shell syntax. If the value would
  // begin its Text token with `~`, flush it as a quoted-text token so the
  // parser does not re-interpret it as tilde expansion. Values that
  // cannot be misread stay coalesced with the surrounding word so that
  // literal source text after the interpolation (e.g. `${name}~bak`)
  // keeps its meaning.
  if (lexer.chars.state === CharState.Normal) {
    const part = lexer.strpool.view();
    if (start < part.length && part[start] === ch("~")) {
      lexer.tokens.push({ kind: TokenTag.DoubleQuotedText, value: new TextRange(start, lexer.j) });
      lexer.wordStart = lexer.j;
    }
  }
}

export function looksLikeJsObjRef(lexer: Lexer): boolean {
  const bytes = lexer.chars.srcBytesAtCursor();
  if (LEX_JS_OBJREF_PREFIX.length > bytes.length) return false;
  return isText(bytes.subarray(0, LEX_JS_OBJREF_PREFIX.length - 1), LEX_JS_OBJREF_PREFIX.slice(1));
}

export function looksLikeJsStringRef(lexer: Lexer): boolean {
  const bytes = lexer.chars.srcBytesAtCursor();
  if (LEX_JS_STRING_PREFIX.length > bytes.length) return false;
  return isText(bytes.subarray(0, LEX_JS_STRING_PREFIX.length - 1), LEX_JS_STRING_PREFIX.slice(1));
}

function bumpCursorAscii<ENCODING extends Exact<StringEncoding>>(
  encoding: ENCODING,
  lexer: Lexer,
  newIdx: usize,
  prevAsciiChar: u8 | null,
  curAsciiChar: u8,
): void {
  if (encoding === StringEncoding.Ascii) {
    srcSetAsciiI(lexer.chars.src, newIdx);
    if (prevAsciiChar !== null) lexer.chars.prev = new InputChar(prevAsciiChar, false);
    lexer.chars.current = new InputChar(curAsciiChar, false);
    return;
  }
  // Set the cursor to decode the codepoint at new_idx.
  // Use width=0 so that nextCursor (which computes pos = width + i)
  // starts reading from exactly new_idx.
  srcSetUnicodeCursor(lexer.chars.src, newIdx);
  if (prevAsciiChar !== null) lexer.chars.prev = new InputChar(prevAsciiChar, false);
  lexer.chars.current = new InputChar(curAsciiChar, false);
}

function matchesAsciiLiteral(lexer: Lexer, literal: Uint8Array): boolean {
  const bytes = lexer.chars.srcBytesAtCursor();
  if (literal.length >= bytes.length) return false;
  return isSame(bytes.subarray(0, literal.length), literal);
}

function eatJsSubstitutionIdx<ENCODING extends Exact<StringEncoding>>(
  encoding: ENCODING,
  lexer: Lexer,
  literal: string,
  name: string,
  validate: (a: Lexer, b: usize) => boolean,
): usize | null {
  if (matchesAsciiLiteral(lexer, bytesOf(literal.slice(1)))) {
    const bytes = lexer.chars.srcBytesAtCursor();
    let i: usize = 0;
    const digitBuf: Inline<Uint8Array, 32> = new Uint8Array(32);
    let digitBufCount: u8 = 0;
    i += literal.length - 1;
    while (i < bytes.length) {
      if (bytes[i] >= ch("0") && bytes[i] <= ch("9")) {
        if (digitBufCount >= digitBuf.length) {
          const errorBuf = new Vec8();
          const it = errorBuf.addUtf8(
            `Invalid ${name} (number too high):  ${display(digitBuf.subarray(0, digitBufCount))}${String.fromCodePoint(bytes[i])}`,
          );
          lexerAddError(lexer, errorBuf.view());
          return null;
        }
        digitBuf[digitBufCount] = bytes[i];
        digitBufCount++;
      } else {
        break;
      }
      i++;
    }
    if (digitBufCount === 0) {
      const e = new Vec8();
      const result = e.addUtf8(`Invalid ${name} (no idx)`);
      lexerAddError(lexer, e.view());
      return null;
    }
    if (i >= bytes.length || bytes[i] !== LEX_JS_REF_TERMINATOR) {
      const e = new Vec8();
      const result = e.addUtf8(`Invalid ${name} (unterminated)`);
      lexerAddError(lexer, e.view());
      return null;
    }
    i++;
    let idx: usize;
    const int_ = parseUsize(digitBuf.subarray(0, digitBufCount));
    if (int_ !== null) {
      idx = int_;
    } else {
      const e = new Vec8();
      const result = e.addUtf8(`Invalid ${name} ref `);
      lexerAddError(lexer, e.view());
      return null;
    }
    if (!validate(lexer, idx)) return null;
    // Bump the cursor
    const newIdx = lexer.chars.cursorPos() + i;
    const prevAsciiChar = digitBuf[digitBufCount - 1] & 0x7f;
    const curAsciiChar = LEX_JS_REF_TERMINATOR;
    bumpCursorAscii(encoding, lexer, newIdx, prevAsciiChar, curAsciiChar);
    return idx;
  }
  return null;
}

export function eatJsStringRef<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, lexer: Lexer): string | null {
  const idx = eatJsSubstitutionIdx(encoding, lexer, LEX_JS_STRING_PREFIX, "JS string ref", validateJsStringRefIdx);
  if (idx !== null) return lexer.stringRefs[idx];
  return null;
}

function validateJsStringRefIdx(lexer: Lexer, idx: usize): boolean {
  if (idx >= lexer.stringRefs.length) {
    lexerAddError(lexer, BYTES_INVALID_SPACE_JS_SPACE_STRING_SPACE_REF_SPACE_28_OUT_SPACE_OF_SPACE_BOUNDS_29);
    return false;
  }
  return true;
}

export function eatJsObjRef<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, lexer: Lexer): Token | null {
  const idx = eatJsSubstitutionIdx(encoding, lexer, LEX_JS_OBJREF_PREFIX, "JS object ref", validateJsObjRefIdx);
  if (idx !== null) return { kind: TokenTag.JSObjRef, value: idx };
  return null;
}

function validateJsObjRefIdx(lexer: Lexer, idx: usize): boolean {
  if (idx >= lexer.jsobjsLen) {
    lexerAddError(lexer, BYTES_INVALID_SPACE_JS_SPACE_OBJECT_SPACE_REF_SPACE_28_OUT_SPACE_OF_SPACE_BOUNDS_29);
    return false;
  }
  return true;
}

export function eatVar<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, lexer: Lexer): TextRange {
  const start = lexer.j;
  let i: usize = 0;
  let isInt: boolean = false;
  // Eat until special character
  for (;;) {
    const result = lexerPeek(lexer);
    if (result === null) break;
    const { char, escaped } = result;
    if (i === 0) {
      if (char === ch("=")) return new TextRange(start, lexer.j);
      if (char >= ch("0") && char <= ch("9")) {
        isInt = true;
        eat(lexer)!;
        appendCharToStrPool(encoding, lexer, char);
        i++;
        continue;
      }
      if ((char < ch("a") || char > ch("z")) && (char < ch("A") || char > ch("Z")) && char !== ch("_"))
        return new TextRange(start, lexer.j);
    }
    i++;
    if (isInt) return new TextRange(start, lexer.j);
    if (
      (char & 0xff) === ch("{") ||
      (char & 0xff) === ch("}") ||
      (char & 0xff) === ch(";") ||
      (char & 0xff) === ch("'") ||
      (char & 0xff) === ch('"') ||
      (char & 0xff) === ch(" ") ||
      (char & 0xff) === ch("|") ||
      (char & 0xff) === ch("&") ||
      (char & 0xff) === ch(">") ||
      (char & 0xff) === ch(",") ||
      (char & 0xff) === ch("$")
    )
      return new TextRange(start, lexer.j);
    let found2: SubShellKind | null;
    let found3: SubShellKind | null;
    if (!escaped) {
      const found = lexer.inSubshell;
      if (
        (found !== null && found === SubShellKind.Dollar && char === ch(")")) ||
        ((found2 = lexer.inSubshell) !== null && found2 === SubShellKind.Backtick && char === ch("`")) ||
        ((found3 = lexer.inSubshell) !== null && found3 === SubShellKind.Normal && char === ch(")"))
      )
        return new TextRange(start, lexer.j);
    }
    if (
      (char >= ch("0") && char <= ch("9")) ||
      (char >= ch("a") && char <= ch("z")) ||
      (char >= ch("A") && char <= ch("Z")) ||
      char === ch("_")
    ) {
      eat(lexer)!;
      appendCharToStrPool(encoding, lexer, char);
    } else {
      return new TextRange(start, lexer.j);
    }
  }
  return new TextRange(start, lexer.j);
}

export function eat(lexer: Lexer): InputChar | null {
  return lexer.chars.eat();
}

export function lexerPeek(lexer: Lexer): InputChar | null {
  return lexer.chars.peek();
}

export function eatComment(lexer: Lexer): void {
  for (;;) {
    const peeked = eat(lexer);
    if (peeked === null) break;
    if (peeked.escaped) continue;
    if (peeked.char === ch("\n")) break;
  }
}

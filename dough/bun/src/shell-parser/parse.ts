"use on demand";
import { Buf, listed, twoBytes } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { ch } from "dough";

/**
 * A special char used to denote the beginning of a special token
 * used for substituting JS variables into the script string.
 *
 * \b (decimal value of 8) is deliberately chosen so that it is not
 * easy for the user to accidentally use this char in their script.
 */
const SPECIAL_JS_CHAR: u8 = 8;

const ESCAPE_8BIT_TABLE: Bytes = listed([SPECIAL_JS_CHAR, ch('"'), ch('"')]);

export function strFromParseError(parseError: ParseError): string {
  "use inline";
  switch (parseError) {
    case ParseError.Unsupported:
      return "Unsupported";
    case ParseError.Expected:
      return "Expected";
    case ParseError.Unexpected:
      return "Unexpected";
    case ParseError.Unknown:
      return "Unknown";
    case ParseError.Lex:
      return "Lex";
    default:
      return "NestingTooDeep";
  }
}

export const enum ParseError {
  Unsupported,
  Expected,
  Unexpected,
  Unknown,
  Lex,
  NestingTooDeep,
}

export function strFromLexerError(): string {
  return "SubshellDepthExceeded";
}

function byteTableIsSet(self: Lasting<boolean[]>, idx: usize): boolean {
  return self[idx];
}

const SPECIAL_CHARS_TABLE: Lasting<boolean[]> = [
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  true,
  true,
  false,
  false,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  false,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  false,
  true,
  false,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  true,
  true,
  false,
  false,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
];

/** Characters that need to be backslashed inside double quotes */
const BACKSLASHABLE_CHARS: Bytes = bytesOf('$`"\\');

/**
 * Escapes an 8-bit byte string into UTF-8 output. `LATIN1` selects how bytes
 * >= 0x80 are interpreted: Latin-1 code units (re-encoded as 2-byte UTF-8) or
 * bytes of an already-UTF-8 string (copied verbatim).
 */
export function escape8bit(str: Bytes, outbuf: Pinned<Buf>): void {
  outbuf.reserve(str.length);
  outbuf.push(ch('"'));
  outer: for (const c of str) {
    for (const spc of BACKSLASHABLE_CHARS) {
      if (spc === c) {
        outbuf.add(twoBytes(ch("\\"), c));
        continue outer;
      }
    }
    if (c === SPECIAL_JS_CHAR) {
      outbuf.add(ESCAPE_8BIT_TABLE);
      continue;
    }
    outbuf.push(c);
  }
  outbuf.push(ch('"'));
}

/**
 * Checks for the presence of any char from `SPECIAL_CHARS` in `str`. This
 * indicates the *possibility* that the string must be escaped, so it can have
 * false positives, but it is faster than running the shell lexer through the
 * input string for a more correct implementation. An empty string always
 * needs escaping: quoting is the only way it becomes a shell word at all.
 */
export function needsEscapeUtf8AsciiLatin1(str: Bytes): boolean {
  "use inline";
  if (str.length === 0) return true;
  for (const c of str) {
    if (byteTableIsSet(SPECIAL_CHARS_TABLE, c)) return true;
  }
  return false;
}

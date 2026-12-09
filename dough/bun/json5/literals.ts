import { ch } from "dough";
import { Vec8, decodeSurrogatePair, decodeWtf8Rune, isAsciiDigit, isAsciiHexDigit, storeWtf8, wtf8SequenceLength } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { countWhile } from "../rust/core.ts";
import { parseDouble, parseHexPrefix, parseUnsigned } from "../rust/numbers.ts";
import { isIdContinue, isIdStart } from "../../compiler/unicode.ts";
import { JSON5Parser, ParseError } from "./tokens.ts";
import { peek } from "./scanner.ts";
import { ThrownParseError } from "./tokens.ts";

export function parseEscapeSequence(p: JSON5Parser, buf: Vec8): void {
  if (p.pos >= p.source.length) throw new ThrownParseError(ParseError.UnterminatedEscape);
  const c = p.source[p.pos];
  p.pos++;
  switch (c) {
    case ch("'"):
      buf.push(ch("'"));
      break;
    case ch('"'):
      buf.push(ch('"'));
      break;
    case ch("\\"):
      buf.push(ch("\\"));
      break;
    case ch("b"):
      buf.push(0x08);
      break;
    case ch("f"):
      buf.push(0x0c);
      break;
    case ch("n"):
      buf.push(ch("\n"));
      break;
    case ch("r"):
      buf.push(ch("\r"));
      break;
    case ch("t"):
      buf.push(ch("\t"));
      break;
    case ch("v"):
      buf.push(0x0b);
      break;
    case ch("0"):
      // \0 null escape - must NOT be followed by a digit
      if (p.pos < p.source.length) {
        const next = p.source[p.pos];
        if (next >= ch("0") && next <= ch("9")) throw new ThrownParseError(ParseError.OctalEscape);
      }
      buf.push(0);
      break;
    case ch("x"): {
      // \xHH hex escape (2 hex digits fit in 8 bits, cast is lossless)
      const value = readHexDigits(p, 2, ParseError.InvalidHexEscape);
      appendCodepointToUtf8(buf, value | 0);
      break;
    }
    case ch("u"): {
      // \uHHHH unicode escape
      const cp = readHex4(p);
      // Check for surrogate pair (read_hex4 returns 0..=0xFFFF, cast is lossless)
      if ((cp & 0xffff & 0xfc00) === 0xd800) {
        if (p.pos + 1 < p.source.length && p.source[p.pos] === ch("\\") && p.source[p.pos + 1] === ch("u")) {
          p.pos += 2;
          const low = readHex4(p);
          const full = decodeSurrogatePair(cp & 0xffff, low & 0xffff);
          if (full !== null) {
            appendCodepointToUtf8(buf, full | 0);
          } else {
            // Invalid low surrogate - just encode both independently
            appendCodepointToUtf8(buf, cp);
            appendCodepointToUtf8(buf, low);
          }
        } else {
          appendCodepointToUtf8(buf, cp);
        }
      } else {
        appendCodepointToUtf8(buf, cp);
      }
      break;
    }
    case ch("\r"):
      if (p.pos < p.source.length && p.source[p.pos] === ch("\n")) p.pos++;
      break;
    case ch("\n"):
      break;
    default:
      if (c >= ch("1") && c <= ch("9")) throw new ThrownParseError(ParseError.OctalEscape);
      if (c === 0xe2) {
        if (p.pos + 1 < p.source.length && p.source[p.pos] === 0x80 && (p.source[p.pos + 1] === 0xa8 || p.source[p.pos + 1] === 0xa9)) {
          // Line continuation with U+2028 or U+2029
          p.pos += 2;
        } else {
          // Identity escape for the byte 0xE2
          buf.push(0xe2);
        }
      } else {
        // Identity escape
        buf.push(c);
      }
  }
}

export function scanNumber(p: JSON5Parser): number {
  const start = p.pos;
  // Leading zero: check for hex prefix or invalid leading zeros
  if (peek(p) === ch("0") && p.pos + 1 < p.source.length) {
    const it = p.source[p.pos + 1];
    if (it === ch("x") || it === ch("X")) return scanHexNumber(p);
    if (it >= ch("0") && it <= ch("9")) throw new ThrownParseError(ParseError.LeadingZeros);
  }
  // Integer part
  let hasDigits: boolean = false;
  while (p.pos < p.source.length) {
    if (p.source[p.pos] >= ch("0") && p.source[p.pos] <= ch("9")) {
      p.pos++;
      hasDigits = true;
    } else {
      break;
    }
  }
  // Fractional part
  if (peek(p) === ch(".")) {
    p.pos++;
    let hasFracDigits: boolean = false;
    while (p.pos < p.source.length) {
      if (p.source[p.pos] >= ch("0") && p.source[p.pos] <= ch("9")) {
        p.pos++;
        hasFracDigits = true;
      } else {
        break;
      }
    }
    if (!hasDigits && !hasFracDigits) throw new ThrownParseError(ParseError.InvalidNumber);
    hasDigits = true;
  }
  if (!hasDigits) throw new ThrownParseError(ParseError.InvalidNumber);
  // Exponent part
  const c = peek(p);
  if (c === ch("e") || c === ch("E")) {
    p.pos++;
    const c2 = peek(p);
    if (c2 === ch("+") || c2 === ch("-")) p.pos++;
    const c3 = peek(p);
    if (c3 >= ch("0") && c3 <= ch("9")) {
      p.pos++;
    } else {
      throw new ThrownParseError(ParseError.InvalidNumber);
    }
    while (p.pos < p.source.length) {
      if (p.source[p.pos] >= ch("0") && p.source[p.pos] <= ch("9")) {
        p.pos++;
      } else {
        break;
      }
    }
  }
  // Nothing reads the numeric value of a `SourceToken`.
  if (p.asWritten) return 0;
  const result = parseDouble(p.source.subarray(start, p.pos));
  if (result === null) throw new ThrownParseError(ParseError.InvalidNumber);
  return result;
}

function scanHexNumber(p: JSON5Parser): number {
  p.pos += 2;
  const hexStart = p.pos;
  while (p.pos < p.source.length && isAsciiHexDigit(p.source[p.pos])) p.pos++;
  if (p.pos === hexStart) throw new ThrownParseError(ParseError.InvalidHexNumber);
  // Nothing reads the numeric value of a `SourceToken`.
  if (p.asWritten) return 0;
  // scanner pre-filters to is_ascii_hexdigit → `_`/sign unreachable
  const value = parseUnsigned(p.source.subarray(hexStart, p.pos), 16);
  if (value === null) throw new ThrownParseError(ParseError.InvalidHexNumber);
  return Number(value);
}

export function scanIdentifier(p: JSON5Parser): Bytes {
  const buf = new Vec8();
  // Fast path: nearly every identifier is all ASCII and has no escapes.
  const source = p.source;
  const rest = source.subarray(p.pos);
  const plain = countWhile(rest, c => isIdentContinueAscii(c));
  if (plain > 0 && !isAsciiDigit(rest[0]) && (plain >= rest.length || (rest[plain] !== ch("\\") && rest[plain] < 0x80))) {
    p.pos += plain;
    if (p.asWritten) return rest.subarray(0, plain);
    buf.add(rest.subarray(0, plain));
    return buf.finish();
  }
  // First character must be IdentifierStart
  const startCp = readCodepoint(p);
  if (startCp === null) throw new ThrownParseError(ParseError.InvalidIdentifier);
  if (startCp.cp === ch("\\")) {
    // Unicode escape in identifier
    const escapedCp = parseIdentifierUnicodeEscape(p);
    if (!isIdStart(escapedCp >>> 0)) throw new ThrownParseError(ParseError.InvalidIdentifier);
    appendCodepointToUtf8(buf, escapedCp);
  } else if (isIdStart(startCp.cp >>> 0)) {
    p.pos += startCp.len;
    appendCodepointToUtf8(buf, startCp.cp);
  } else {
    throw new ThrownParseError(ParseError.InvalidIdentifier);
  }
  // Continue characters
  while (p.pos < p.source.length) {
    const contCp = readCodepoint(p);
    if (contCp === null) break;
    if (contCp.cp === ch("\\")) {
      const escapedCp = parseIdentifierUnicodeEscape(p);
      if (!isIdContinue(escapedCp >>> 0)) throw new ThrownParseError(ParseError.InvalidIdentifier);
      appendCodepointToUtf8(buf, escapedCp);
    } else if (isIdContinue(contCp.cp >>> 0)) {
      p.pos += contCp.len;
      appendCodepointToUtf8(buf, contCp.cp);
    } else {
      break;
    }
  }
  return buf.finish();
}

function parseIdentifierUnicodeEscape(p: JSON5Parser): i32 {
  // We already consumed the '\', now expect 'u' + 4 hex digits
  p.pos++;
  if (p.pos >= p.source.length || p.source[p.pos] !== ch("u")) throw new ThrownParseError(ParseError.InvalidUnicodeEscape);
  p.pos++;
  return readHex4(p);
}

export function skipToEndOfLine(p: JSON5Parser): void {
  while (p.pos < p.source.length) {
    const cc = p.source[p.pos];
    if (cc === ch("\n") || cc === ch("\r")) break;
    // Check for U+2028/U+2029 line terminators
    if (
      cc === 0xe2 &&
      !p.isJsonc &&
      p.pos + 2 < p.source.length &&
      p.source[p.pos + 1] === 0x80 &&
      (p.source[p.pos + 2] === 0xa8 || p.source[p.pos + 2] === 0xa9)
    )
      break;
    p.pos++;
  }
}

export function skipBlockComment(p: JSON5Parser): void {
  while (p.pos < p.source.length) {
    if (p.source[p.pos] === ch("*") && p.pos + 1 < p.source.length && p.source[p.pos + 1] === ch("/")) {
      p.pos += 2;
      return;
    }
    p.pos++;
  }
  throw new ThrownParseError(ParseError.UnterminatedComment);
}

/**
 * Check if the current position has a multi-byte whitespace character.
 * Returns the number of bytes consumed, or 0 if not whitespace.
 */
export function multiByteWhitespace(p: JSON5Parser): u8 {
  if (p.pos + 1 >= p.source.length) return 0;
  const b0 = p.source[p.pos];
  const b1 = p.source[p.pos + 1];
  // U+00A0 NBSP: C2 A0
  if (b0 === 0xc2 && b1 === 0xa0) return 2;
  if (p.pos + 2 >= p.source.length) return 0;
  const b2 = p.source[p.pos + 2];
  // U+FEFF BOM: EF BB BF
  if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) return 3;
  // U+2028 LS: E2 80 A8
  // U+2029 PS: E2 80 A9
  if (b0 === 0xe2 && b1 === 0x80 && (b2 === 0xa8 || b2 === 0xa9)) return 3;
  // U+1680: E1 9A 80
  if (b0 === 0xe1 && b1 === 0x9a && b2 === 0x80) return 3;
  // U+2000-U+200A: E2 80 80-8A
  if (b0 === 0xe2 && b1 === 0x80 && b2 >= 0x80 && b2 <= 0x8a) return 3;
  // U+202F: E2 80 AF
  if (b0 === 0xe2 && b1 === 0x80 && b2 === 0xaf) return 3;
  // U+205F: E2 81 9F
  if (b0 === 0xe2 && b1 === 0x81 && b2 === 0x9f) return 3;
  // U+3000: E3 80 80
  if (b0 === 0xe3 && b1 === 0x80 && b2 === 0x80) return 3;
  return 0;
}

function readHex4(p: JSON5Parser): i32 {
  // 4 hex digits fit in 16 bits, cast is lossless
  const v = readHexDigits(p, 4, ParseError.InvalidUnicodeEscape);
  return v | 0;
}

/**
 * Reads exactly `count` hex digits at `pos`. On failure `pos` is left on
 * the first byte that is not a hex digit (or at EOF), so the reported
 * error location points at the offending character.
 */
function readHexDigits(p: JSON5Parser, count: usize, err: ParseError): u32 {
  const [value, consumed] = parseHexPrefix(p.source.subarray(p.pos), count);
  p.pos += consumed;
  if (consumed < count) throw new ThrownParseError(err);
  return value;
}

export function readCodepoint(p: JSON5Parser): Codepoint | null {
  if (p.pos >= p.source.length) return null;
  const first = p.source[p.pos];
  if (first < 0x80) return new Codepoint(first, 1);
  const seqLen = wtf8SequenceLength(first);
  if (p.pos + seqLen > p.source.length) return new Codepoint(first, 1);
  const seqLenUsize = seqLen;
  const bytes: Inline<Uint8Array, 4> = new Uint8Array(4);
  bytes.subarray(0, seqLenUsize).set(p.source.subarray(p.pos, p.pos + seqLenUsize));
  const decoded = decodeWtf8Rune(bytes, seqLen);
  if (decoded < 0) return new Codepoint(first, 1);
  return new Codepoint(decoded, seqLen);
}

class Codepoint implements Value {
  constructor(
    readonly cp: i32,
    readonly len: u8,
  ) {}
}

function appendCodepointToUtf8(buf: Vec8, cp: i32): void {
  if (cp < 0 || cp > 0x10ffff) throw new ThrownParseError(ParseError.InvalidUnicodeEscape);
  const encoded: Inline<Uint8Array, 4> = new Uint8Array(4);
  const len = storeWtf8(encoded, cp >>> 0);
  buf.add(encoded.subarray(0, len));
}

export function isIdentContinueAscii(c: u8): boolean {
  if ((c >= ch("a") && c <= ch("z")) || (c >= ch("A") && c <= ch("Z")) || (c >= ch("0") && c <= ch("9")) || c === ch("_") || c === ch("$"))
    return true;
  return false;
}

import { ch } from "dough";
import { isText } from "../rust/bytes.ts";
import { isIdStart } from "../../compiler/unicode.ts";
import { JSON5Parser, ParseError, TokenDataKind } from "./tokens.ts";
import { scanString } from "./parser.ts";
import {
  isIdentContinueAscii,
  multiByteWhitespace,
  readCodepoint,
  scanIdentifier,
  scanNumber,
  skipBlockComment,
  skipToEndOfLine,
} from "./literals.ts";
import { ThrownParseError } from "./tokens.ts";

/**
 * Returns the byte at the current position, or 0 if at EOF.
 * All source access in scan() goes through this to avoid bounds checks.
 */
export function peek(p: JSON5Parser): u8 {
  if (p.pos < p.source.length) return p.source[p.pos];
  return 0;
}

export function scan(p: JSON5Parser): void {
  next: for (;;) {
    const c = peek(p);
    switch (c) {
      case 0:
        if (p.pos < p.source.length) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        p.token.loc = p.pos;
        p.token.data = { kind: TokenDataKind.Eof };
        break next;
      case 11:
      case 12:
        p.notInJson = p.notInJson ?? p.pos;
        p.pos++;
        continue;
      case ch("\t"):
      case ch("\n"):
      case ch("\r"):
      case ch(" "):
        p.pos++;
        while (
          p.pos < p.source.length &&
          (p.source[p.pos] === ch(" ") || p.source[p.pos] === ch("\n") || p.source[p.pos] === ch("\t") || p.source[p.pos] === ch("\r"))
        )
          p.pos++;
        continue;
      case ch("{"):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.LeftBrace };
        break next;
      case ch("}"):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.RightBrace };
        break next;
      case ch("["):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.LeftBracket };
        break next;
      case ch("]"):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.RightBracket };
        break next;
      case ch(":"):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.Colon };
        break next;
      case ch(","):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.Comma };
        break next;
      case ch("+"):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.Number, value: scanSignedValue(p, false) };
        break next;
      case ch("-"):
        p.token.loc = p.pos;
        p.pos++;
        p.token.data = { kind: TokenDataKind.Number, value: scanSignedValue(p, true) };
        break next;
      case ch('"'):
      case ch("'"):
        p.token.loc = p.pos;
        p.token.data = { kind: TokenDataKind.String, value: scanString(p) };
        break next;
      default:
        if ((c >= ch("0") && c <= ch("9")) || c === ch(".")) {
          p.token.loc = p.pos;
          p.token.data = { kind: TokenDataKind.Number, value: scanNumber(p) };
          break next;
        }
        if (c === ch("/")) {
          const n = p.pos + 1 < p.source.length ? p.source[p.pos + 1] : 0;
          if (p.asWritten) p.token.loc = p.pos;
          if (n === ch("/")) {
            p.pos += 2;
            skipToEndOfLine(p);
            if (p.asWritten) {
              p.token.data = { kind: TokenDataKind.LineComment };
              break next;
            }
            continue;
          }
          if (n === ch("*")) {
            p.pos += 2;
            skipBlockComment(p);
            if (p.asWritten) {
              p.token.data = { kind: TokenDataKind.BlockComment };
              break next;
            }
            continue;
          }
          throw new ThrownParseError(ParseError.UnexpectedCharacter);
        }
        if (c === ch("t")) {
          p.token.loc = p.pos;
          if (scanKeyword(p, "true")) {
            p.token.data = { kind: TokenDataKind.Boolean, value: true };
          } else {
            p.token.data = { kind: TokenDataKind.Identifier, value: scanIdentifier(p) };
          }
          break next;
        }
        if (c === ch("f")) {
          p.token.loc = p.pos;
          if (scanKeyword(p, "false")) {
            p.token.data = { kind: TokenDataKind.Boolean, value: false };
          } else {
            p.token.data = { kind: TokenDataKind.Identifier, value: scanIdentifier(p) };
          }
          break next;
        }
        if (c === ch("n")) {
          p.token.loc = p.pos;
          if (scanKeyword(p, "null")) {
            p.token.data = { kind: TokenDataKind.Null };
          } else {
            p.token.data = { kind: TokenDataKind.Identifier, value: scanIdentifier(p) };
          }
          break next;
        }
        if ((c >= ch("a") && c <= ch("z")) || (c >= ch("A") && c <= ch("Z")) || c === ch("_") || c === ch("$") || c === ch("\\")) {
          p.token.loc = p.pos;
          p.token.data = { kind: TokenDataKind.Identifier, value: scanIdentifier(p) };
          break next;
        }
        if (c >= 0x80) {
          // Multi-byte: check whitespace first, then identifier
          const mb = multiByteWhitespace(p);
          if (mb > 0) {
            p.notInJson = p.notInJson ?? p.pos;
            p.pos += mb;
            continue;
          }
          p.token.loc = p.pos;
          const cp = readCodepoint(p);
          if (cp === null) throw new ThrownParseError(ParseError.UnexpectedCharacter);
          if (isIdStart(cp.cp >>> 0)) {
            p.token.data = { kind: TokenDataKind.Identifier, value: scanIdentifier(p) };
            break next;
          }
          throw new ThrownParseError(ParseError.UnexpectedCharacter);
        }
        throw new ThrownParseError(ParseError.UnexpectedCharacter);
    }
  }
}

function scanKeyword(p: JSON5Parser, keyword: string): boolean {
  if (p.pos + keyword.length > p.source.length) return false;
  if (!isText(p.source.subarray(p.pos, p.pos + keyword.length), keyword)) return false;
  // Check word boundary
  if (p.pos + keyword.length < p.source.length) {
    const next = p.source[p.pos + keyword.length];
    if (isIdentContinueAscii(next) || next === ch("\\") || next >= 0x80) return false;
  }
  p.pos += keyword.length;
  return true;
}

function scanSignedValue(p: JSON5Parser, isNegative: boolean): number {
  const c = peek(p);
  if ((c >= ch("0") && c <= ch("9")) || c === ch(".")) {
    const n = scanNumber(p);
    if (isNegative) return -n;
    return n;
  }
  if (c === ch("I")) {
    if (scanKeyword(p, "Infinity")) {
      if (isNegative) return -Infinity;
      return Infinity;
    }
    throw new ThrownParseError(ParseError.UnexpectedCharacter);
  }
  if (c === ch("N")) {
    if (scanKeyword(p, "NaN")) {
      const nan = NaN;
      if (isNegative) return -nan;
      return nan;
    }
    throw new ThrownParseError(ParseError.UnexpectedCharacter);
  }
  if (c === 0) throw new ThrownParseError(ParseError.UnexpectedEof);
  throw new ThrownParseError(ParseError.UnexpectedCharacter);
}

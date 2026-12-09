"use on demand";
import { ch, latin1 } from "dough";
import { Vec8, encodeUtf8, hexDigitValue, isScalar } from "../rust/bytes.ts";
import { ParseError, YamlStringKind } from "./strings.ts";
import { NodeScalarKind, ScalarInit, ScalarStyleKind, Token, TokenScalar } from "./nodes.ts";
import { Parser, inc, newline, peek, remainStartsWith, slice } from "./documents.ts";
import { Escape } from "./anchors.ts";
import { foldLines, next } from "./plain.ts";
import { isAtLineStart, isSWhiteOrBCharAt, parserIsBChar, skipSWhite } from "./skip.ts";
import { ThrownParseError } from "./strings.ts";

export function scanSingleQuotedScalar(p: Parser): Token {
  const { pos: start, line: scalarLine, lineIndent: scalarIndent } = p;
  const text = new Vec8();
  // labeled-switch loop
  for (;;) {
    const c = next(p);
    switch (c) {
      case 0:
        throw new ThrownParseError(ParseError.UnexpectedCharacter);
      case ch("."):
        if (isAtLineStart(p) && remainStartsWith(p, "...") && isSWhiteOrBCharAt(p, 3))
          throw new ThrownParseError(ParseError.UnexpectedDocumentEnd);
        text.push(ch("."));
        inc(p, 1);
        break;
      case ch("-"):
        if (isAtLineStart(p) && remainStartsWith(p, "---") && isSWhiteOrBCharAt(p, 3))
          throw new ThrownParseError(ParseError.UnexpectedDocumentStart);
        text.push(ch("-"));
        inc(p, 1);
        break;
      case ch("\r"):
      case ch("\n"): {
        newline(p);
        inc(p, 1);
        const lines = foldLines(p);
        if (lines === 0) {
          text.push(ch(" "));
        } else {
          for (let i = 0; i < lines; i++) text.push(ch("\n"));
        }
        const blockIndent = p.blockIndent;
        if (blockIndent !== null) if (p.lineIndent <= blockIndent) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        break;
      }
      case ch(" "):
      case ch("\t"): {
        const off = p.pos;
        inc(p, 1);
        skipSWhite(p);
        if (!parserIsBChar(p)) text.add(slice(p, off, p.pos));
        break;
      }
      case ch("'"):
        inc(p, 1);
        if (next(p) === 0x27) {
          text.push(ch("'"));
          inc(p, 1);
          continue;
        }
        return Token.scalar(
          new ScalarInit(
            start,
            scalarIndent,
            scalarLine,
            new TokenScalar(
              { kind: NodeScalarKind.String, value: { kind: YamlStringKind.List, value: text } },
              { kind: ScalarStyleKind.Quoted },
            ),
          ),
        );
      default:
        text.push(next(p));
        inc(p, 1);
    }
  }
}

export function scanDoubleQuotedScalar(p: Parser): Token {
  const { pos: start, line: scalarLine, lineIndent: scalarIndent } = p;
  const text = new Vec8();
  // labeled-switch loop
  for (;;) {
    const c = next(p);
    switch (c) {
      case 0:
        throw new ThrownParseError(ParseError.UnexpectedCharacter);
      case ch("."):
        if (isAtLineStart(p) && remainStartsWith(p, "...") && isSWhiteOrBCharAt(p, 3))
          throw new ThrownParseError(ParseError.UnexpectedDocumentEnd);
        text.push(ch("."));
        inc(p, 1);
        break;
      case ch("-"):
        if (isAtLineStart(p) && remainStartsWith(p, "---") && isSWhiteOrBCharAt(p, 3))
          throw new ThrownParseError(ParseError.UnexpectedDocumentStart);
        text.push(ch("-"));
        inc(p, 1);
        break;
      case ch("\r"):
      case ch("\n"): {
        newline(p);
        inc(p, 1);
        const lines = foldLines(p);
        if (lines === 0) {
          text.push(ch(" "));
        } else {
          for (let i = 0; i < lines; i++) text.push(ch("\n"));
        }
        const blockIndent = p.blockIndent;
        if (blockIndent !== null) if (p.lineIndent <= blockIndent) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        break;
      }
      case ch(" "):
      case ch("\t"): {
        const off = p.pos;
        inc(p, 1);
        skipSWhite(p);
        if (!parserIsBChar(p)) text.add(slice(p, off, p.pos));
        break;
      }
      case ch('"'):
        inc(p, 1);
        return Token.scalar(
          new ScalarInit(
            start,
            scalarIndent,
            scalarLine,
            new TokenScalar(
              { kind: NodeScalarKind.String, value: { kind: YamlStringKind.List, value: text } },
              { kind: ScalarStyleKind.Quoted },
            ),
          ),
        );
      case ch("\\"): {
        inc(p, 1);
        const wide = next(p);
        switch (wide) {
          case ch("\r"):
          case ch("\n"): {
            newline(p);
            inc(p, 1);
            const lines = foldLines(p);
            const blockIndent = p.blockIndent;
            if (blockIndent !== null) if (p.lineIndent <= blockIndent) throw new ThrownParseError(ParseError.UnexpectedCharacter);
            for (let i = 0; i < lines; i++) text.push(ch("\n"));
            skipSWhite(p);
            continue;
          }
          case ch(" "):
            text.push(ch(" "));
            break;
          case ch("\t"):
            text.push(ch("\t"));
            break;
          case ch("0"):
            text.push(0);
            break;
          case ch("a"):
            text.push(0x07);
            break;
          case ch("b"):
            text.push(0x08);
            break;
          case ch("t"):
            text.push(ch("\t"));
            break;
          case ch("n"):
            text.push(ch("\n"));
            break;
          case ch("v"):
            text.push(0x0b);
            break;
          case ch("f"):
            text.push(0x0c);
            break;
          case ch("r"):
            text.push(0x0d);
            break;
          case ch("e"):
            text.push(0x1b);
            break;
          case ch('"'):
            text.push(ch('"'));
            break;
          case ch("/"):
            text.push(ch("/"));
            break;
          case ch("\\"):
            text.push(ch("\\"));
            break;
          case ch("N"):
            text.addText(latin1(new Uint8Array([0xc2, 0x85])));
            break;
          case ch("_"):
            text.addText(latin1(new Uint8Array([0xc2, 0xa0])));
            break;
          case ch("L"):
            text.addText(latin1(new Uint8Array([0xe2, 0x80, 0xa8])));
            break;
          case ch("P"):
            text.addText(latin1(new Uint8Array([0xe2, 0x80, 0xa9])));
            break;
          case ch("x"):
            decodeHexCodePoint(p, Escape.X, text);
            break;
          case ch("u"):
            decodeHexCodePoint(p, Escape.LowerU, text);
            break;
          case ch("U"):
            decodeHexCodePoint(p, Escape.UpperU, text);
            break;
          default:
            throw new ThrownParseError(ParseError.UnexpectedCharacter);
        }
        inc(p, 1);
        break;
      }
      default:
        text.push(next(p));
        inc(p, 1);
    }
  }
}

function readHexDigits(p: Parser, count: u8): u32 {
  let value: u32 = 0;
  for (let i = 0; i < count; i++) {
    inc(p, 1);
    const digit = next(p);
    const num = hexDigitValue(digit);
    if (num === null) throw new ThrownParseError(ParseError.UnexpectedCharacter);
    value = value * 16 + num;
  }
  return value;
}

function decodeHexCodePoint(p: Parser, escape: Escape, text: Vec8): void {
  let cp: u32 = readHexDigits(p, escape);
  if (cp > 0x10ffff) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  if (p.written !== null) return;
  // JSON encodes supplementary code points as a `\uD8xx\uDCxx` surrogate
  // pair; YAML 1.2 is a JSON superset. Lone surrogates remain an error.
  if (cp >= 0xd800 && cp <= 0xdfff) {
    if (escape !== Escape.LowerU || (cp & 0xffff & 0xfc00) !== 0xd800 || peek(p, 1) !== 0x5c || peek(p, 2) !== 0x75)
      throw new ThrownParseError(ParseError.UnexpectedCharacter);
    inc(p, 2);
    const low = readHexDigits(p, 4 + 0);
    if ((low & 0xffff & 0xfc00) !== 0xdc00) throw new ThrownParseError(ParseError.UnexpectedCharacter);
    cp = 0x10000 + ((cp & 0xffff & 0x3ff) << 10) + (low & 0xffff & 0x3ff);
  }
  if (!isScalar(cp)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
  const ch_ = cp;
  const buf: Inline<Uint8Array, 4> = new Uint8Array(4);
  const s = encodeUtf8(ch_, buf);
  for (const b of s) text.push(b);
}

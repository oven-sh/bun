import { ch, stackGuard } from "dough";
import { EArray, EObject, EString, Expr, Property } from "../ast/expr.ts";
import { Log } from "../ast/log.ts";
import { Vec8, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfInterestingInString } from "../rust/search.ts";
import { JSON5Parser, ParseError, Token, TokenDataKind, errorDescribe, toError, tokenDataCanStartValue } from "./tokens.ts";
import { scan } from "./scanner.ts";
import { parseEscapeSequence } from "./literals.ts";
import { ThrownParseError, attemptParseError } from "./tokens.ts";

export function parseRoot(p: JSON5Parser): Expr {
  scan(p);
  const result = parseValue(p);
  const data = p.token.data;
  if (data.kind !== TokenDataKind.Eof) throw new ThrownParseError(ParseError.TrailingData);
  return result;
}

function parseValue(p: JSON5Parser): Expr {
  stackGuard();
  const { loc, data } = p.token;
  switch (data.kind) {
    case TokenDataKind.LeftBrace:
      return parseObject(p);
    case TokenDataKind.LeftBracket:
      return parseArray(p);
    case TokenDataKind.String: {
      const s = data.value;
      scan(p);
      return new Expr(new EString(s), loc);
    }
    case TokenDataKind.Number: {
      const n = data.value;
      scan(p);
      return new Expr(n, loc);
    }
    case TokenDataKind.Boolean: {
      const b = data.value;
      scan(p);
      return new Expr(b, loc);
    }
    case TokenDataKind.Null:
      scan(p);
      return new Expr(null, loc);
    case TokenDataKind.Identifier: {
      const s = data.value;
      if (isText(s, "NaN")) {
        scan(p);
        return new Expr(NaN, loc);
      }
      if (isText(s, "Infinity")) {
        scan(p);
        return new Expr(Infinity, loc);
      }
      throw new ThrownParseError(ParseError.UnexpectedToken);
    }
    case TokenDataKind.Eof:
      throw new ThrownParseError(ParseError.UnexpectedEof);
    default:
      throw new ThrownParseError(ParseError.UnexpectedToken);
  }
}

function parseObject(p: JSON5Parser): Expr {
  const loc = p.token.loc;
  scan(p);
  const properties: Property[] = [];
  for (;;) {
    const data = p.token.data;
    if (data.kind === TokenDataKind.RightBrace) break;
    const key = parseObjectKey(p);
    const data2 = p.token.data;
    if (data2.kind !== TokenDataKind.Colon) throw new ThrownParseError(ParseError.ExpectedColon);
    scan(p);
    const value = parseValue(p);
    properties.push(new Property(key, value));
    const data3 = p.token.data;
    switch (data3.kind) {
      case TokenDataKind.Comma:
        scan(p);
        break;
      case TokenDataKind.RightBrace:
        break;
      case TokenDataKind.Eof:
        throw new ThrownParseError(ParseError.UnterminatedObject);
      default:
        if (tokenDataCanStartValue(p.token.data)) throw new ThrownParseError(ParseError.ExpectedComma);
        throw new ThrownParseError(ParseError.ExpectedClosingBrace);
    }
  }
  scan(p);
  return new Expr(new EObject(properties), loc);
}

function parseObjectKey(p: JSON5Parser): Expr {
  const { loc, data } = p.token;
  switch (data.kind) {
    case TokenDataKind.String: {
      const s = data.value;
      scan(p);
      return new Expr(new EString(s), loc);
    }
    case TokenDataKind.Identifier: {
      const s = data.value;
      scan(p);
      return new Expr(new EString(s), loc);
    }
    case TokenDataKind.Number:
      throw new ThrownParseError(ParseError.InvalidIdentifier);
    case TokenDataKind.Boolean: {
      const b = data.value;
      scan(p);
      return new Expr(b, loc);
    }
    case TokenDataKind.Null:
      scan(p);
      return new Expr(null, loc);
    case TokenDataKind.Eof:
      throw new ThrownParseError(ParseError.UnexpectedEof);
    default:
      throw new ThrownParseError(ParseError.InvalidIdentifier);
  }
}

function parseArray(p: JSON5Parser): Expr {
  const loc = p.token.loc;
  scan(p);
  const items: Expr[] = [];
  for (;;) {
    const data = p.token.data;
    if (data.kind === TokenDataKind.RightBracket) break;
    const value = parseValue(p);
    items.push(value);
    const data2 = p.token.data;
    switch (data2.kind) {
      case TokenDataKind.Comma:
        scan(p);
        break;
      case TokenDataKind.RightBracket:
        break;
      case TokenDataKind.Eof:
        throw new ThrownParseError(ParseError.UnterminatedArray);
      default:
        if (tokenDataCanStartValue(p.token.data)) throw new ThrownParseError(ParseError.ExpectedComma);
        throw new ThrownParseError(ParseError.ExpectedClosingBracket);
    }
  }
  scan(p);
  return new Expr(new EArray(items), loc);
}

export function scanString(p: JSON5Parser): Bytes {
  const source = p.source;
  const quote = source[p.pos];
  p.pos++;
  const start = p.pos;
  const buf = new Vec8();
  // Everything except escape sequences is copied verbatim, a run at a time. This is the start of the run that
  // hasn't been copied yet.
  let uncopied: usize = start;
  while (p.pos < source.length) {
    const c = source[p.pos];
    if (c === quote) {
      const rest = source.subarray(uncopied, p.pos);
      p.pos++;
      if (p.asWritten && uncopied === start) return rest;
      buf.add(rest);
      return buf.finish();
    }
    if (c === ch("\\")) {
      buf.add(source.subarray(uncopied, p.pos));
      p.pos++;
      parseEscapeSequence(p, buf);
      uncopied = p.pos;
    } else {
      if (c === ch("\n") || c === ch("\r")) throw new ThrownParseError(ParseError.UnterminatedString);
      if (c >= ch(" ") && c <= ch("~")) {
        const rest = source.subarray(p.pos + 1);
        const it = indexOfInterestingInString(rest, quote);
        p.pos += 1 + (it >= 0 ? it : rest.length);
      } else {
        if (c < 0x20) p.notInJson = p.notInJson ?? p.pos;
        p.pos++;
      }
    }
  }
  throw new ThrownParseError(ParseError.UnterminatedString);
}

export function parseJson5(source: Bytes, log: Log): Expr | null {
  const p = new JSON5Parser(source, 0, new Token(0, { kind: TokenDataKind.Eof }), false, false, null);
  const root = attemptParseError(() => parseRoot(p));
  if (!(root instanceof ThrownParseError)) return root;
  const [pos, message] = errorDescribe(toError(root.error, p))!;
  log.addError(pos, message);
  return null;
}

import { ch, validUtf8 } from "dough";
import { Expr } from "../ast/expr.ts";
import { SourceRange } from "../ast/log.ts";
import { Cursor, Vec8, display, hexDigitValue, isAsciiDigit, isAsciiHexDigit, isText, startsWithText, storeWtf8 } from "../rust/bytes.ts";
import { USIZE_MAX, countWhile, unreachable } from "../rust/core.ts";
import { RadixInteger, ctz32, parseF64 } from "../rust/numbers.ts";
import { skipWsAndComments } from "./document.ts";
import {
  Parser,
  addError,
  expected,
  fail,
  failHere,
  isIdentifierContinue,
  isIdentifierStart,
  junkByteError,
  posAt,
  run,
  skipUnicodeWs,
  unexpected,
} from "./tokens.ts";
import { decodeEscapes, parseValue, restIsWsCold } from "./values.ts";
import { Error } from "./errors.ts";
import { ThrownError, attemptError } from "./errors.ts";

export function parseNumber(p: Parser, loc: i32): Expr {
  const cursor = p.cursor;
  const fullRun = run(p, cursor);
  const start = posAt(p, cursor);
  if (fullRun[0] === ch("-")) return parseNegativeNumberAt(p, start, loc);
  const [value, used] = parseNumberText(p, fullRun, start);
  if (!restIsWsCold(p, fullRun.subarray(used))) throw new ThrownError(numberTrailingJunk(p, start + used));
  p.cursor++;
  return new Expr(value, loc);
}

function parseNegativeNumberAt(p: Parser, minusPos: usize, loc: i32): Expr {
  p.tokenStart = minusPos;
  const contents = p.contents;
  const q = skipWsAndComments(contents, minusPos + 1);
  if (q === null) {
    while (posAt(p, p.cursor) < contents.length) p.cursor++;
    expected(p, p.cursor, "number");
    throw new ThrownError(unexpected(p, p.cursor));
  }
  while (posAt(p, p.cursor) < q && posAt(p, p.cursor + 1) <= q) p.cursor++;
  if ((contents[q] < ch("0") || contents[q] > ch("9")) && contents[q] !== ch(".")) {
    expected(p, p.cursor, "number");
    throw new ThrownError(unexpected(p, p.cursor));
  }
  p.tokenStart = q;
  const run = contents.subarray(q, posAt(p, p.cursor + 1));
  const [value, used] = parseNumberText(p, run, q);
  if (!restIsWsCold(p, run.subarray(used))) throw new ThrownError(numberTrailingJunk(p, q + used));
  p.cursor++;
  return new Expr(-value, loc);
}

function numberTrailingJunk(p: Parser, pos: usize): Error {
  const c = p.contents[pos];
  if (isIdentifierStart(c) || c === ch("\\")) {
    p.tokenStart = pos;
    const syntaxError = attemptError(() => failHere(p));
    if (syntaxError instanceof ThrownError) {
      const e = syntaxError.error;
      return e;
    }
    unreachable();
  }
  return junkByteError(p, p.cursor, pos, c);
}

function parseNumberText(p: Parser, t: Uint8Array, pos: usize): [number, usize] {
  p.tokenStart = pos;
  const n = t.length;
  const first = t[0];
  let i: usize = 1;
  if (first === ch(".") && (n < 2 || !isAsciiDigit(t[1]))) throw new ThrownError(syntaxErrAt(p, pos));
  if (first === ch("0") && n > 1) {
    let it: [u32, usize, boolean];
    switch (t[1]) {
      case ch("b"):
      case ch("B"):
        it = [2, 2, false];
        break;
      case ch("o"):
      case ch("O"):
        it = [8, 2, false];
        break;
      case ch("x"):
      case ch("X"):
        it = [16, 2, false];
        break;
      default:
        if ((t[1] >= ch("0") && t[1] <= ch("7")) || t[1] === ch("_")) {
          it = [8, 1, true];
        } else if (t[1] === ch("8") || t[1] === ch("9")) {
          it = [10, 1, true];
        } else {
          it = [0, 0, false];
        }
    }
    const [radix, prefixLen, legacyOctal] = it;
    if (radix !== 0) return parseRadixNumber(p, t, pos, radix, prefixLen, legacyOctal);
  }
  let hasDotOrExp: boolean = first === ch(".");
  let underscores: boolean = false;
  let lastUnderscoreEnd: usize = USIZE_MAX;
  if (first !== ch(".")) {
    while (i < n) {
      if (t[i] >= ch("0") && t[i] <= ch("9")) {
        i++;
      } else if (t[i] === ch("_")) {
        if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
        if (i === 0) throw new ThrownError(syntaxErrAt(p, pos));
        lastUnderscoreEnd = i;
        underscores = true;
        i++;
      } else {
        break;
      }
    }
  }
  if (i < n && t[i] === ch(".") && first !== ch(".")) {
    if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
    hasDotOrExp = true;
    i++;
    if (i < n && t[i] === ch("_")) throw new ThrownError(syntaxErrAt(p, pos));
    while (i < n) {
      if (t[i] >= ch("0") && t[i] <= ch("9")) {
        i++;
      } else if (t[i] === ch("_")) {
        if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
        if (i === 0) throw new ThrownError(syntaxErrAt(p, pos));
        lastUnderscoreEnd = i;
        underscores = true;
        i++;
      } else {
        break;
      }
    }
  } else if (first === ch(".")) {
    while (i < n) {
      if (t[i] >= ch("0") && t[i] <= ch("9")) {
        i++;
      } else if (t[i] === ch("_")) {
        if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
        if (i === 0) throw new ThrownError(syntaxErrAt(p, pos));
        lastUnderscoreEnd = i;
        underscores = true;
        i++;
      } else {
        break;
      }
    }
  }
  if (i < n && (t[i] === ch("e") || t[i] === ch("E"))) {
    if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
    hasDotOrExp = true;
    i++;
    if (i < n && (t[i] === ch("+") || t[i] === ch("-"))) i++;
    if (i >= n || !isAsciiDigit(t[i])) throw new ThrownError(syntaxErrAt(p, pos));
    while (i < n) {
      if (t[i] >= ch("0") && t[i] <= ch("9")) {
        i++;
      } else if (t[i] === ch("_")) {
        if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
        if (i === 0) throw new ThrownError(syntaxErrAt(p, pos));
        lastUnderscoreEnd = i;
        underscores = true;
        i++;
      } else {
        break;
      }
    }
  }
  if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
  const text = t.subarray(0, i);
  let value: number;
  if (!hasDotOrExp && !underscores && text.length < 10) {
    let v: u32 = 0;
    for (const c of text) v = v * 10 + (c - ch("0"));
    value = v;
  } else {
    let owned: Vec8;
    let digits: View<Uint8Array>;
    if (underscores) {
      const items: Vec8 = new Vec8();
      for (const x of text) if (x !== ch("_")) items.push(x);
      owned = items;
      digits = owned.view();
    } else {
      digits = text;
    }
    const it = validUtf8(digits);
    let found: number | null;
    if (it !== null && (found = parseF64(it)) !== null) {
      value = found;
    } else {
      addError(p, pos, "Invalid number");
      throw new ThrownError(Error.SyntaxError);
    }
  }
  return [value, i];
}

function parseRadixNumber(p: Parser, t: Uint8Array, pos: usize, radix: u32, prefixLen: usize, legacyOctal: boolean): [number, usize] {
  const n = t.length;
  let i: usize = prefixLen;
  const integer = new RadixInteger();
  let isFirst: boolean = true;
  let isInvalidLegacyOctal: boolean = false;
  let lastUnderscoreEnd: usize = USIZE_MAX;
  const bitsPerDigit = ctz32(radix);
  while (i < n) {
    const c = t[i];
    let digit: u32;
    if (c === ch("_")) {
      if ((lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) || isFirst || legacyOctal)
        throw new ThrownError(syntaxErrAt(p, pos));
      lastUnderscoreEnd = i;
      i++;
      continue;
    }
    if (c === ch("0") || c === ch("1")) {
      digit = c - ch("0");
    } else if (c >= ch("2") && c <= ch("7")) {
      if (radix === 2) throw new ThrownError(syntaxErrAt(p, pos));
      digit = c - ch("0");
    } else if (c === ch("8") || c === ch("9")) {
      if (legacyOctal) {
        isInvalidLegacyOctal = true;
      } else if (radix < 10) {
        throw new ThrownError(syntaxErrAt(p, pos));
      }
      digit = c - ch("0");
    } else if (c >= ch("A") && c <= ch("F")) {
      if (radix !== 16) throw new ThrownError(syntaxErrAt(p, pos));
      digit = c - ch("A") + 10;
    } else if (c >= ch("a") && c <= ch("f")) {
      if (radix !== 16) throw new ThrownError(syntaxErrAt(p, pos));
      digit = c - ch("a") + 10;
    } else {
      break;
    }
    integer.pushDigit(bitsPerDigit, digit);
    i++;
    isFirst = false;
  }
  if (isFirst) throw new ThrownError(syntaxErrAt(p, pos));
  if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) throw new ThrownError(syntaxErrAt(p, pos));
  let value: number = integer.toNumber();
  if (isInvalidLegacyOctal) {
    const text = t.subarray(0, i);
    const s = validUtf8(text);
    if (s === null) unreachable();
    const parse = parseF64(s);
    if (parse !== null) {
      value = parse;
    } else {
      addError(p, pos, `Invalid number ${display(text)}`);
      throw new ThrownError(Error.SyntaxError);
    }
  }
  return [value, i];
}

function syntaxErrAt(p: Parser, pos: usize): Error {
  p.tokenStart = pos;
  const syntaxError = attemptError(() => failHere(p));
  if (syntaxError instanceof ThrownError) {
    const e = syntaxError.error;
    return e;
  }
  unreachable();
}

export function parseScalarCold(p: Parser, loc: i32): Expr {
  const cursor = p.cursor;
  const run2 = run(p, cursor);
  const start = posAt(p, cursor);
  if (run2[0] >= 0x80 || run2[0] === 0x0b || run2[0] === 0x0c) {
    const p2 = skipUnicodeWs(p);
    if (p2 === null) {
      p.tokenStart = p.contents.length;
      throw new ThrownError(unexpected(p, p.cursor));
    }
    if (p2 !== start) {
      if (p2 === posAt(p, p.cursor)) return parseValue(p);
      return parseScalarTail(p, p2);
    }
  }
  if (run2[0] === ch("\\")) return parseEscapedIdentifier(p, start, loc);
  if (isIdentifierStart(run2[0])) throw new ThrownError(unexpected(p, cursor));
  if (run2[0] >= 0x80) throw new ThrownError(unexpected(p, cursor));
  throw new ThrownError(junkByteError(p, cursor, start, run2[0]));
}

function parseScalarTail(p: Parser, pos: usize): Expr {
  const end = posAt(p, p.cursor + 1);
  const tail = p.contents.subarray(pos, end);
  const locTail = pos;
  p.tokenStart = pos;
  if (tail[0] === ch("t") && startsWithText(tail, "true") && restIsWsCold(p, tail.subarray(4))) {
    p.cursor++;
    return new Expr(true, locTail);
  }
  if (tail[0] === ch("f") && startsWithText(tail, "false") && restIsWsCold(p, tail.subarray(5))) {
    p.cursor++;
    return new Expr(false, locTail);
  }
  if (tail[0] === ch("n") && startsWithText(tail, "null") && restIsWsCold(p, tail.subarray(4))) {
    p.cursor++;
    return new Expr(null, locTail);
  }
  if (tail[0] === ch("-")) return parseNegativeNumberAt(p, pos, locTail);
  if ((tail[0] >= ch("0") && tail[0] <= ch("9")) || tail[0] === ch(".")) {
    const [value, used] = parseNumberText(p, tail, pos);
    if (!restIsWsCold(p, tail.subarray(used))) throw new ThrownError(numberTrailingJunk(p, pos + used));
    p.cursor++;
    return new Expr(value, locTail);
  }
  const c = tail[0];
  if (isIdentifierStart(c)) {
    const r = new SourceRange(pos, identLen(tail) | 0);
    const raw = tail.subarray(0, identLen(tail));
    attemptError(() => addError(p, r.loc, `Unexpected ${display(raw)}`, r.len));
    throw new ThrownError(Error.ParserError);
  }
  if (tail[0] === ch("\\")) return parseEscapedIdentifier(p, pos, locTail);
  const c2 = tail[0];
  throw new ThrownError(junkByteError(p, p.cursor, pos, c2));
}

function parseEscapedIdentifier(p: Parser, start: usize, loc: i32): Expr {
  const cursor = p.cursor;
  const run = p.contents.subarray(start, posAt(p, cursor + 1));
  p.tokenStart = start;
  let i: usize = 0;
  while (i < run.length) {
    const c = run[i];
    if (c === ch("\\")) {
      if (i + 1 >= run.length || run[i + 1] !== ch("u")) {
        const it = failHere(p);
        let it2: Expr;
        unreachable();
      }
      i += 2;
      for (let i2 = 0; i2 < 4; i2++) {
        if (i >= run.length || !isAsciiHexDigit(run[i])) {
          const it = failHere(p);
          let it2: Expr;
          unreachable();
        }
        i++;
      }
      continue;
    }
    if (!isIdentifierContinue(c)) break;
    i++;
  }
  const text = run.subarray(0, i);
  if (!restIsWsCold(p, run.subarray(i))) {
    const pos = start + i;
    throw new ThrownError(junkByteError(p, p.cursor, pos, p.contents[pos]));
  }
  const buf = new Vec8(text.length);
  decodeEscapes(p, text, buf);
  p.cursor++;
  const slice = buf.view();
  if (isText(slice, "true")) return new Expr(true, loc);
  if (isText(slice, "false")) return new Expr(false, loc);
  if (isText(slice, "null")) return new Expr(null, loc);
  p.cursor--;
  throw new ThrownError(unexpected(p, p.cursor));
}

function identLen(t: Uint8Array): usize {
  return Math.max(
    countWhile(t, cOf => isIdentifierContinue(cOf)),
    1,
  );
}

function pushCodepoint(buf: Vec8, cp: i32): void {
  if (cp < 0) return;
  const tmp: Inline<Uint8Array, 4> = new Uint8Array(4);
  const n = storeWtf8(tmp, cp >>> 0);
  buf.add(tmp.subarray(0, n));
}

function readTrailSurrogateEscape(iterator: View<Uint8Array>, iter: Cursor): u16 | null {
  const probe = iter.copy();
  if (!probe.advance(iterator) || probe.c !== ch("\\")) return null;
  if (!probe.advance(iterator) || probe.c !== ch("u")) return null;
  let value: u32 = 0;
  for (let i = 0; i < 4; i++) {
    if (!probe.advance(iterator)) return null;
    const it = value * 16;
    const found = hexDigitValue(probe.c >>> 0);
    if (found === null) return null;
    value = it + found;
  }
  if ((value & 0xffff & 0xfc00) !== 0xdc00) return null;
  iter.become(probe);
  return value & 0xffff;
}

export function decodeStringEscapes<ALLOW_RAW_CONTROL extends Exact<boolean>>(
  allowRawControl: ALLOW_RAW_CONTROL,
  l: Parser,
  body: Uint8Array,
  buf: Vec8,
): void {
  const iterator = body;
  const iter = new Cursor();
  while (iter.advance(iterator)) {
    const c = iter.c;
    if (c !== ch("\\")) {
      if (!allowRawControl && c < 0x20) {
        if (c === 0x0a || c === 0x0d) {
          fail(l, "Unterminated string literal");
        } else {
          failHere(l);
        }
        unreachable();
      }
      pushCodepoint(buf, c);
      continue;
    }
    if (!iter.advance(iterator)) return;
    const c2 = iter.c;
    const it = c2 >>> 0;
    switch (it) {
      case 98:
        buf.push(0x08);
        break;
      case 102:
        buf.push(0x0c);
        break;
      case 110:
        buf.push(0x0a);
        break;
      case 114:
        buf.push(0x0d);
        break;
      case 116:
        buf.push(0x09);
        break;
      case 118:
        buf.push(0x0b);
        break;
      case 56:
      case 57:
        pushCodepoint(buf, c2);
        break;
      case 120: {
        let value: i32 = 0;
        for (let i = 0; i < 2; i++) {
          if (!iter.advance(iterator)) {
            failHere(l);
            return;
          }
          const d = hexDigitValue(iter.c >>> 0);
          if (d !== null) {
            value = (value * 16) | d;
          } else {
            failHere(l);
            return;
          }
        }
        pushCodepoint(buf, value);
        break;
      }
      case 34:
      case 92:
      case 47:
        buf.push(c2 & 0xff);
        break;
      case 117: {
        let value: u32 = 0;
        for (let i = 0; i < 4; i++) {
          if (!iter.advance(iterator)) {
            failHere(l);
            return;
          }
          const d = hexDigitValue(iter.c >>> 0);
          if (d !== null) {
            value = value * 16 + d;
          } else {
            failHere(l);
            return;
          }
        }
        if ((value & 0xffff & 0xfc00) === 0xd800) {
          const lo = readTrailSurrogateEscape(iterator, iter);
          if (lo !== null) value = 0x10000 + ((value & 0xffff & 0x3ff) << 10) + (lo & 0x3ff);
        }
        pushCodepoint(buf, value | 0);
        break;
      }
      default:
        failHere(l);
        return;
    }
  }
}

import { ch, u64 } from "dough";
import type { Data } from "../ast/expr.ts";
import { Log, SourceRange } from "../ast/log.ts";
import { Cursor, Vec8, escapeControlChars, indexOfText, isAsciiBlank, isAsciiDigit, isSpaceSeparator } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfAny } from "../rust/search.ts";
import { Vec64 } from "../rust/vectors.ts";
import { JsonTape, PropertyJSON } from "../ast/tape.ts";
import { FLAG_HAS_BACKSLASH_IN_STRING, FLAG_HAS_CTRL_IN_STRING, LOOKBEHIND, StructuralIndex, isLsPs } from "./index.ts";
import { JSONOptions } from "./document.ts";
import { restIsWsCold } from "./values.ts";
import { Error } from "./errors.ts";
import { ThrownError, attemptError } from "./errors.ts";

export class Parser {
  constructor(
    readonly contents: Bytes,
    readonly log: Log,
    readonly idx: StructuralIndex,
    public cursor: usize,
    readonly opts: JSONOptions,
    public tokenStart: usize,
    public prevErrorLoc: i32,
    readonly scratchProps: PropertyJSON[],
    readonly scratchJsonItems: Data[],
    readonly scratchPropValueLocs: i32[],
    readonly scratchItemLocs: i32[],
    public scratchStr: Vec8,
    readonly tape: JsonTape,
    readonly dupHashes: Vec64,
    readonly dupMaps: Set<u64>[],
    public spillDepth: usize,
  ) {}
}

export function isIdentifierStart(c: u8): boolean {
  if (c === ch("$") || c === ch("_") || (c >= ch("a") && c <= ch("z")) || (c >= ch("A") && c <= ch("Z"))) return true;
  return false;
}

export function isIdentifierContinue(c: u8): boolean {
  return isIdentifierStart(c) || isAsciiDigit(c);
}

export function isExoticWhitespace(cp: i32): boolean {
  return cp === 11 || cp === 12 || cp === 0x2028 || cp === 0x2029 || cp === 0xfeff || isSpaceSeparator(cp >>> 0);
}

export function anyStringNeedsScan(p: Parser): boolean {
  return (p.idx.flags & ((FLAG_HAS_BACKSLASH_IN_STRING | FLAG_HAS_CTRL_IN_STRING) >>> 0)) >>> 0 !== 0;
}

export function posAt(p: Parser, cursor: usize): usize {
  return p.idx.at(cursor);
}

export function run(p: Parser, cursor: usize): Bytes {
  const a = posAt(p, cursor);
  const b = posAt(p, cursor + 1);
  return p.contents.subarray(a, b);
}

export function tokenRange(p: Parser, cursor: usize): SourceRange {
  const p2 = posAt(p, cursor);
  if (p2 >= p.contents.length) return new SourceRange(p.contents.length, 0);
  let len: usize;
  if (
    p.contents[p2] === ch("{") ||
    p.contents[p2] === ch("}") ||
    p.contents[p2] === ch("[") ||
    p.contents[p2] === ch("]") ||
    p.contents[p2] === ch(":") ||
    p.contents[p2] === ch(",")
  ) {
    len = 1;
  } else if (p.contents[p2] === ch('"') || p.contents[p2] === ch("'")) {
    const close = posAt(p, cursor + 1);
    if (close < p.contents.length && p.contents[close] === p.contents[p2]) {
      len = close + 1 - p2;
    } else {
      len = 1;
    }
  } else {
    const run2 = run(p, cursor);
    let e: usize = run2.length;
    while (e > 0 && (run2[e - 1] === ch(" ") || isAsciiBlank(run2[e - 1]))) e--;
    len = Math.max(e, 1);
  }
  return new SourceRange(p2, len | 0);
}

export function unexpected(p: Parser, cursor: usize): Error {
  const r = tokenRange(p, cursor);
  const p2 = posAt(p, cursor);
  if (p2 >= p.contents.length) {
    attemptError(() => addError(p, r.loc, "Unexpected end of file", r.len));
  } else {
    const raw = p.contents.subarray(p2, p2 + Math.max(r.len, 1));
    const raw2 = escapeControlChars(raw);
    attemptError(() => addError(p, r.loc, `Unexpected ${raw2}`, r.len));
  }
  return Error.ParserError;
}

export function expected(p: Parser, cursor: usize, what: string): void {
  const r = tokenRange(p, cursor);
  const p2 = posAt(p, cursor);
  if (p2 >= p.contents.length) {
    attemptError(() => addError(p, r.loc, `Expected ${what} but found end of file`, r.len));
    return;
  }
  const raw = p.contents.subarray(p2, p2 + Math.max(r.len, 1));
  const raw2 = escapeControlChars(raw);
  attemptError(() => addError(p, r.loc, `Expected ${what} but found "${raw2}"`, r.len));
}

export function jsPunctMessage(c: u8): string | null {
  let it: string;
  switch (c) {
    case ch("#"):
      it = "Private identifiers are not allowed in JSON";
      break;
    case ch(";"):
      it = "Semicolons are not allowed in JSON";
      break;
    case ch("@"):
      it = "Decorators are not allowed in JSON";
      break;
    case ch("~"):
      it = "~ is not allowed in JSON";
      break;
    case ch("%"):
    case ch("&"):
    case ch("|"):
    case ch("^"):
    case ch("+"):
    case ch("="):
    case ch("<"):
    case ch(">"):
    case ch("!"):
    case ch("`"):
      it = "Operators are not allowed in JSON";
      break;
    default:
      return null;
  }
  return it;
}

export function junkByteError(p: Parser, cursor: usize, pos: usize, c: u8): Error {
  const msg = jsPunctMessage(c);
  if (msg !== null) {
    addError(p, pos + 1, `Unsupported syntax: ${msg}`);
    return Error.SyntaxError;
  }
  return unexpected(p, cursor);
}

export function skipUnicodeWs(p: Parser): usize | null {
  const start = posAt(p, p.cursor);
  let p2: usize = start;
  for (;;) {
    const from = p2;
    const iterator = p.contents.subarray(from);
    const iter = new Cursor();
    while (iter.advance(iterator)) {
      const isWs = iter.c === 9 || iter.c === 10 || iter.c === 13 || iter.c === 32 || isExoticWhitespace(iter.c);
      if (!isWs) break;
      p2 = from + iter.i + iter.width;
    }
    if (p2 >= p.contents.length || p.contents[p2] !== ch("/")) break;
    if (p2 + 1 < p.contents.length && p.contents[p2 + 1] === ch("/")) {
      p2 += 2;
      while (p2 < p.contents.length && p.contents[p2] !== ch("\n") && p.contents[p2] !== ch("\r") && !isLsPs(p.contents, p2)) p2++;
    } else if (p2 + 1 < p.contents.length && p.contents[p2 + 1] === ch("*")) {
      const close = indexOfText(p.contents.subarray(p2 + 2), "*/");
      if (close < 0) {
        p2 = p.contents.length;
        break;
      }
      p2 += 2 + close + 2;
    } else {
      break;
    }
  }
  if (p2 >= p.contents.length) {
    while (posAt(p, p.cursor) < p.contents.length) p.cursor++;
    return null;
  }
  while (posAt(p, p.cursor) < p2 && posAt(p, p.cursor + 1) <= p2) p.cursor++;
  return p2;
}

export function peekByte(p: Parser): u8 {
  return peek(p)[0];
}

export function peek(p: Parser): [u8, usize] {
  const p2 = posAt(p, p.cursor);
  if (p2 >= p.contents.length) return [0xff, p2];
  const b = p.contents[p2];
  if (b >= 0x80 || b === 0x0b || b === 0x0c) {
    const np = skipUnicodeWs(p);
    const b2 = np !== null ? p.contents[np] : 0xff;
    return [b2, posAt(p, p.cursor)];
  }
  return [b, p2];
}

export function newlineBefore(p: Parser, p2: usize): boolean {
  if (p2 === 0) return true;
  const it = p.contents[p2 - 1];
  if (it === ch("\n") || it === ch("\r")) return true;
  return newlineInGapBefore(p, p2);
}

function newlineInGapBefore(p: Parser, p2: usize): boolean {
  let hi: usize = p2;
  for (let step = 1; step <= LOOKBEHIND - 2; step++) {
    if (p.cursor < step) return true;
    const j = p.cursor - step;
    const q = posAt(p, j);
    const b = p.contents[q];
    const run2 = run(p, j);
    if ((b >= 0x80 || b === 0x0b || b === 0x0c) && restIsWsCold(p, run2)) {
      if (indexOfAny(p.contents.subarray(q, hi), "\n\r") >= 0) return true;
      hi = q;
      continue;
    }
    return indexOfAny(p.contents.subarray(q + 1, hi), "\n\r") >= 0;
  }
  return false;
}

export function atTrailingEnd(p: Parser): boolean {
  for (;;) {
    const p2 = posAt(p, p.cursor);
    if (p2 >= p.contents.length) return true;
    const run2 = run(p, p.cursor);
    const b = run2[0];
    if ((b >= 0x80 || b === 0x0b || b === 0x0c) && restIsWsCold(p, run2)) {
      p.cursor++;
      continue;
    }
    return false;
  }
}

export function unexpectedHere(p: Parser): Error {
  return unexpected(p, p.cursor);
}

export function addError(p: Parser, at: i32, text: string, length: i32 = 0): void {
  if (at === p.prevErrorLoc) return;
  p.log.addError(at, text, length);
  p.prevErrorLoc = at;
}

export function fail(p: Parser, text: string): never {
  addError(p, p.tokenStart, text);
  throw new ThrownError(Error.SyntaxError);
}

export function failHere(p: Parser): never {
  if (p.log.messages.length === 0) addError(p, p.tokenStart, "Syntax Error");
  throw new ThrownError(Error.SyntaxError);
}

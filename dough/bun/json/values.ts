import { ch, stackGuard, u64 } from "dough";
import { EString, Expr } from "../ast/expr.ts";
import type { Data } from "../ast/expr.ts";
import { SourceRange } from "../ast/log.ts";
import { Cursor, Vec8, escapeControlChars, indexOfText, isSame, isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { truncate, unreachable, wasIn } from "../rust/core.ts";
import { wyhash } from "../hash/wyhash.ts";
import { indexOfAny } from "../rust/search.ts";
import { ArrayJSON, ObjectJSON, PropertyJSON, moveRows } from "../ast/tape.ts";
import {
  Parser,
  addError,
  anyStringNeedsScan,
  expected,
  fail,
  failHere,
  isExoticWhitespace,
  jsPunctMessage,
  newlineBefore,
  peek,
  peekByte,
  posAt,
  run,
  tokenRange,
  unexpected,
} from "./tokens.ts";
import { decodeStringEscapes, parseNumber, parseScalarCold } from "./numbers.ts";
import { Error } from "./errors.ts";
import { ThrownError, attemptError } from "./errors.ts";

export function parseValue(p: Parser): Expr {
  const cursor = p.cursor;
  const start = posAt(p, cursor);
  if (start >= p.contents.length) {
    p.tokenStart = p.contents.length;
    throw new ThrownError(unexpected(p, cursor));
  }
  const loc = start;
  p.tokenStart = start;
  switch (p.contents[start]) {
    case ch("{"):
      return parseObject(p, loc);
    case ch("["):
      return parseArray(p, loc);
    case ch('"'):
    case ch("'"): {
      const s = parseString(p);
      return new Expr(s, loc);
    }
    default:
      return parseScalar(p, loc);
  }
}

function pushPropsBlock(p: Parser, mark: usize): [u32, u32] {
  moveRows(p.scratchPropValueLocs, mark, p.tape.propValueLocs);
  return moveRows(p.scratchProps, mark, p.tape.props);
}

function pushItemsBlock(p: Parser, mark: usize): [u32, u32] {
  moveRows(p.scratchItemLocs, mark, p.tape.itemLocs);
  return moveRows(p.scratchJsonItems, mark, p.tape.items);
}

function parseJsonValue(p: Parser): [Data, i32] {
  const cursor = p.cursor;
  const start = posAt(p, cursor);
  if (start >= p.contents.length) {
    p.tokenStart = p.contents.length;
    throw new ThrownError(unexpected(p, cursor));
  }
  const loc = start;
  p.tokenStart = start;
  switch (p.contents[start]) {
    case ch("{"): {
      const e = parseObject(p, loc);
      const data = e.data;
      if (!(data instanceof ObjectJSON)) unreachable();
      return [data, e.loc];
    }
    case ch("["): {
      const e = parseArray(p, loc);
      const data = e.data;
      if (!(data instanceof ArrayJSON)) unreachable();
      return [data, e.loc];
    }
    case ch('"'):
    case ch("'"):
      return [new EString(parseStringUtf8At(p, start)), loc];
    default: {
      const e = parseScalar(p, loc);
      const valueLoc = e.loc;
      let it: Data;
      const data = e.data;
      if (typeof data === "number") {
        it = data;
      } else if (typeof data === "boolean") {
        it = data;
      } else if (data === null) {
        it = null;
      } else if (data instanceof EString) {
        it = new EString(data.data);
      } else if (data instanceof ObjectJSON) {
        it = data;
      } else if (data instanceof ArrayJSON) {
        it = data;
      } else {
        unreachable();
      }
      return [it, valueLoc];
    }
  }
}

function stringBodyAt(p: Parser, open: usize): [Bytes, boolean] {
  const i = p.cursor;
  const close = posAt(p, i + 1);
  const quote = p.contents[open];
  p.tokenStart = open;
  if (close >= p.contents.length || p.contents[close] !== quote) {
    fail(p, "Unterminated string literal");
    unreachable();
  }
  p.cursor = i + 2;
  const body = p.contents.subarray(open + 1, close);
  const dirty = anyStringNeedsScan(p) && p.idx.isDirty(open + 1, Math.max(close, open + 1));
  return [body, dirty];
}

function parseString(p: Parser): EString {
  const open = posAt(p, p.cursor);
  return new EString(parseStringUtf8At(p, open));
}

function parseStringUtf8At(p: Parser, open: usize): Bytes {
  const [body, dirty] = stringBodyAt(p, open);
  if (dirty) return parseStringSlow(p, body).data;
  return body;
}

function parseStringSlow(p: Parser, body: Bytes): EString {
  let firstSpecial: usize | null = null;
  for (let k = 0; k < body.length; k++) {
    const b = body[k];
    if (b === ch("\\") || b < 0x20) {
      firstSpecial = k;
      break;
    }
  }
  if (firstSpecial === null) return new EString(body);
  const k: usize = firstSpecial;
  if (body[k] !== ch("\\")) throw new ThrownError(stringControlCharError(p, body[k]));
  const buf = p.scratchStr;
  p.scratchStr = new Vec8();
  buf.truncate(0);
  decodeEscapes(p, body, buf);
  const owned = kept(buf.view());
  p.scratchStr = buf;
  return new EString(owned);
}

function stringControlCharError(p: Parser, c: u8): Error {
  if (c === ch("\r") || c === ch("\n")) {
    const addDefaultError = attemptError(() => fail(p, "Unterminated string literal"));
    if (addDefaultError instanceof ThrownError) {
      const e = addDefaultError.error;
      return e;
    }
    unreachable();
  }
  const syntaxError = attemptError(() => failHere(p));
  if (syntaxError instanceof ThrownError) {
    const e = syntaxError.error;
    return e;
  }
  unreachable();
}

export function decodeEscapes(p: Parser, body: Uint8Array, buf: Vec8): void {
  decodeStringEscapes(false, p, body, buf);
}

function parseScalar(p: Parser, loc: i32): Expr {
  const cursor = p.cursor;
  const run2 = run(p, cursor);
  if (run2[0] === ch("t") && run2.length >= 4 && isText(run2.subarray(0, 4), "true") && runRestIsWs(p, cursor, 4)) {
    p.cursor++;
    return new Expr(true, loc);
  }
  if (run2[0] === ch("f") && run2.length >= 5 && isText(run2.subarray(0, 5), "false") && runRestIsWs(p, cursor, 5)) {
    p.cursor++;
    return new Expr(false, loc);
  }
  if (run2[0] === ch("n") && run2.length >= 4 && isText(run2.subarray(0, 4), "null") && runRestIsWs(p, cursor, 4)) {
    p.cursor++;
    return new Expr(null, loc);
  }
  if ((run2[0] >= ch("0") && run2[0] <= ch("9")) || run2[0] === ch(".") || run2[0] === ch("-")) return parseNumber(p, loc);
  return parseScalarCold(p, loc);
}

function runRestIsWs(p: Parser, cursor: usize, n: usize): boolean {
  const run2 = run(p, cursor);
  return run2.length === n || restIsWsCold(p, run2.subarray(n));
}

export function restIsWsCold(p: Parser, rest: Uint8Array): boolean {
  if (
    rest.every(b => {
      if (b === ch(" ") || b === ch("\t") || b === ch("\n") || b === ch("\r")) return true;
      return false;
    })
  )
    return true;
  let i: usize = 0;
  while (i < rest.length) {
    if (rest[i] === ch(" ") || rest[i] === ch("\t") || rest[i] === ch("\n") || rest[i] === ch("\r")) {
      i++;
    } else if (rest[i] === ch("/")) {
      if (i + 1 < rest.length && rest[i + 1] === ch("/")) {
        i += 2;
        const it = indexOfAny(rest.subarray(i), "\n\r");
        i += it >= 0 ? it : rest.length - i;
      } else if (i + 1 < rest.length && rest[i + 1] === ch("*")) {
        const close = indexOfText(rest.subarray(i + 2), "*/");
        if (close < 0) return false;
        i += 2 + close + 2;
      } else {
        return false;
      }
    } else {
      const iterator = rest.subarray(i);
      const iter = new Cursor();
      if (!iter.advance(iterator) || !isExoticWhitespace(iter.c)) return false;
      i += Math.max(iter.width, 1);
    }
  }
  return true;
}

function parseArray(p: Parser, loc: i32): Expr {
  stackGuard();
  p.cursor++;
  const mark = p.scratchJsonItems.length;
  const [, here] = peek(p);
  let isSingleLine: boolean = !newlineBefore(p, here);
  let closeLoc: i32 = -1;
  let result: undefined | ThrownError;
  for (;;) {
    const [b, p2] = peek(p);
    const cursor = p.cursor;
    if (p2 >= p.contents.length) {
      p.tokenStart = p.contents.length;
      expected(p, cursor, '"]"');
      result = new ThrownError(Error.ParserError);
      break;
    }
    if (b === ch("]")) {
      if (isSingleLine && newlineBefore(p, p2)) isSingleLine = false;
      closeLoc = p2;
      p.cursor++;
      result = undefined;
      break;
    }
    if (p.scratchJsonItems.length !== mark) {
      if (b !== ch(",")) {
        const msg = jsPunctMessage(b);
        if (msg !== null) {
          addError(p, p2 + 1, `Unsupported syntax: ${msg}`);
          result = new ThrownError(Error.SyntaxError);
          break;
        }
        expected(p, cursor, '","');
        result = new ThrownError(Error.ParserError);
        break;
      }
      if (isSingleLine && newlineBefore(p, p2)) isSingleLine = false;
      p.cursor++;
      const [afterB, after] = peek(p);
      if (afterB === ch("]")) {
        if (!p.opts.allowTrailingCommas) {
          const r = new SourceRange(p2, 1);
          attemptError(() => addError(p, r.loc, "JSON does not support trailing commas", r.len));
        }
        if (isSingleLine && newlineBefore(p, after)) isSingleLine = false;
        closeLoc = after;
        p.cursor++;
        result = undefined;
        break;
      }
      if (isSingleLine && newlineBefore(p, after)) isSingleLine = false;
    }
    const jsonValue = attemptError(() => parseJsonValue(p));
    if (!(jsonValue instanceof ThrownError)) {
      const [item, itemLoc] = jsonValue;
      if (p.opts.recordValueLocs) p.scratchItemLocs.push(itemLoc);
      p.scratchJsonItems.push(item);
    } else {
      const e = jsonValue.error;
      result = new ThrownError(e);
      break;
    }
  }
  if (result instanceof ThrownError) {
    const e = result.error;
    truncate(p.scratchJsonItems, mark);
    truncate(p.scratchItemLocs, Math.min(mark, p.scratchItemLocs.length));
    throw new ThrownError(e);
  }
  const [first, count] = pushItemsBlock(p, mark);
  return new Expr(new ArrayJSON(p.tape, first, count, isSingleLine, closeLoc), loc);
}

function parseObject(p: Parser, loc: i32): Expr {
  stackGuard();
  p.cursor++;
  const mark = p.scratchProps.length;
  const hmark = p.dupHashes.length;
  const [, here] = peek(p);
  let isSingleLine: boolean = !newlineBefore(p, here);
  let closeLoc: i32 = -1;
  const warnDup = p.opts.jsonWarnDuplicateKeys;
  let result: undefined | ThrownError;
  for (;;) {
    const it = peek(p);
    let b: u8 = it[0];
    let p2: usize = it[1];
    const cursor = p.cursor;
    if (p2 >= p.contents.length) {
      p.tokenStart = p.contents.length;
      expected(p, cursor, '"}"');
      result = new ThrownError(Error.ParserError);
      break;
    }
    if (b === ch("}")) {
      if (isSingleLine && newlineBefore(p, p2)) isSingleLine = false;
      closeLoc = p2;
      p.cursor++;
      result = undefined;
      break;
    }
    if (p.scratchProps.length !== mark) {
      if (b !== ch(",")) {
        const msg = jsPunctMessage(b);
        if (msg !== null) {
          addError(p, p2 + 1, `Unsupported syntax: ${msg}`);
          result = new ThrownError(Error.SyntaxError);
          break;
        }
        expected(p, cursor, '","');
        result = new ThrownError(Error.ParserError);
        break;
      }
      if (isSingleLine && newlineBefore(p, p2)) isSingleLine = false;
      p.cursor++;
      const [afterB, after] = peek(p);
      if (afterB === ch("}")) {
        if (!p.opts.allowTrailingCommas) {
          const r = new SourceRange(p2, 1);
          attemptError(() => addError(p, r.loc, "JSON does not support trailing commas", r.len));
        }
        if (isSingleLine && newlineBefore(p, after)) isSingleLine = false;
        closeLoc = after;
        p.cursor++;
        result = undefined;
        break;
      }
      if (isSingleLine && newlineBefore(p, after)) isSingleLine = false;
      b = afterB;
      p2 = after;
    }
    const keyCursor = p.cursor;
    const keyStart = p2;
    p.tokenStart = keyStart;
    let key: Bytes;
    if (b === ch('"') || b === ch("'")) {
      const stringUtf8At = attemptError(() => parseStringUtf8At(p, keyStart));
      if (!(stringUtf8At instanceof ThrownError)) {
        key = stringUtf8At;
      } else {
        const e = stringUtf8At.error;
        result = new ThrownError(e);
        break;
      }
    } else {
      expected(p, keyCursor, "string");
      result = new ThrownError(unexpected(p, keyCursor));
      break;
    }
    const keyLoc = keyStart;
    if (warnDup && checkDuplicateKey(p, mark, hmark, key)) {
      const keyRange = tokenRange(p, keyCursor);
      warnDuplicateKey(p, key, keyRange);
    }
    const colonB = peekByte(p);
    const colonCursor = p.cursor;
    if (colonB === ch(":")) {
      p.cursor++;
    } else {
      expected(p, colonCursor, '":"');
      result = new ThrownError(Error.ParserError);
      break;
    }
    let it2: [Data, i32];
    const jsonValue = attemptError(() => parseJsonValue(p));
    if (!(jsonValue instanceof ThrownError)) {
      it2 = jsonValue;
    } else {
      const e = jsonValue.error;
      result = new ThrownError(e);
      break;
    }
    const [value, valueLoc] = it2;
    if (p.opts.recordValueLocs) p.scratchPropValueLocs.push(valueLoc);
    p.scratchProps.push(new PropertyJSON(key, keyLoc, value));
  }
  if (p.dupHashes.length - hmark > PARSER_DUP_LINEAR_MAX) {
    p.spillDepth--;
    p.dupMaps[p.spillDepth].clear();
  }
  p.dupHashes.truncate(hmark);
  if (result instanceof ThrownError) {
    const e = result.error;
    truncate(p.scratchProps, mark);
    truncate(p.scratchPropValueLocs, Math.min(mark, p.scratchPropValueLocs.length));
    throw new ThrownError(e);
  }
  const [first, count] = pushPropsBlock(p, mark);
  return new Expr(new ObjectJSON(p.tape, first, count, isSingleLine, closeLoc), loc);
}

const PARSER_DUP_LINEAR_MAX = 32;

function checkDuplicateKey(p: Parser, mark: usize, hmark: usize, key: Uint8Array): boolean {
  const h: u64 = wyhash(0n, key);
  const nPrior = p.dupHashes.length - hmark;
  let dup: boolean;
  if (nPrior <= PARSER_DUP_LINEAR_MAX) {
    if (nPrior === PARSER_DUP_LINEAR_MAX) {
      if (p.dupMaps.length === p.spillDepth) p.dupMaps.push(new Set<u64>());
      const map = p.dupMaps[p.spillDepth];
      p.spillDepth++;
      const items = p.dupHashes.view().subarray(hmark);
      for (const ph of items) map.add(ph);
      map.add(h);
    }
    const i = p.dupHashes
      .view()
      .subarray(hmark)
      .findIndex(phOf => phOf === h);
    if (i >= 0) {
      dup = isSame(p.scratchProps[mark + i].key, key);
    } else {
      dup = false;
    }
  } else {
    dup = wasIn(p.dupMaps[p.spillDepth - 1], h);
  }
  p.dupHashes.push(h);
  return dup;
}

function warnDuplicateKey(p: Parser, keyText: Uint8Array, keyRange: SourceRange): void {
  p.log.addWarning(keyRange, `Duplicate key "${escapeControlChars(keyText)}" in object literal`);
}

"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, cut, isAsciiBlank, isAsciiDigit, isAsciiHexDigit, isSame, isText, startsWithText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { ctz32 } from "../../rust/numbers.ts";
import { type Aim, Ptr } from "../../rust/pointers.ts";
import { floatIn } from "../../rust/rare.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { ch, latin1, letters, subarray, u64 } from "dough";
import {
  ArrayJSON,
  type ENumber,
  EString,
  JsonTape,
  type JsonValue,
  JsonValueKind,
  Null,
  ObjectJSON,
  PropertyJSON,
  type TapeAlloc,
  TapeAllocKind,
  newNumber,
} from "../ast/e.ts";
import { DataKind, Expr, booleanIntoDataStore, numberIntoDataStore } from "../ast/expr.ts";
import {
  LOC_EMPTY,
  type LexerLog,
  type Loc,
  type Log,
  Range,
  type Source,
  addDefaultError,
  addError,
  addRangeError_JsonStage2Parser,
  syntaxError,
  usize2loc,
} from "../ast/index.ts";
import { storeRefGet } from "../ast/nodes.ts";
import { RadixInteger, escapeControlCharsFmt_BStr, hexDigitValueU32 } from "../bun-core/fmt.ts";
import { encodeWtf8Rune, u16GetSupplementary, u16IsLead, u16IsTrail } from "../bun-core/index.ts";
import { Cursor, NewCodePointIterator, containsAny, indexOf, indexOfAny, isUnicodeSpaceSeparator } from "../bun-core/string/immutable.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { type IdentityContext, OfIdentityContextU64, identityContextCtxEql_U64 } from "../collections/identity-context.ts";
import { HashMap } from "../collections/zig-hash-map.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { newlineBefore } from "../model/parsers/json-stage2.ts";
import { ErrorKind, type ParsersErrorError, ThrownParsersErrorError } from "./error.ts";
import { type JSONOptions, skipWsAndComments } from "./json.ts";
import { FLAG_HAS_BACKSLASH_IN_STRING, FLAG_HAS_CTRL_IN_STRING, LOOKBEHIND, type StructuralIndex, isLsPs } from "./json-index.ts";
import { aliasableBoxIntoBox, newAliasableBox } from "../ptr/index.ts";
import { hash } from "../wyhash/index.ts";

class ToPrevErrorLocOfParser extends Ptr<i32> {
  constructor(private readonly it: Pinned<Parser>) {
    super();
  }

  get(): i32 {
    return this.it.prevErrorLoc;
  }

  set(x: i32): void {
    this.it.prevErrorLoc = x;
  }
}

class ToPrevErrorLocOfMiniLog extends Ptr<i32> {
  constructor(private readonly it: Pinned<MiniLog>) {
    super();
  }

  get(): i32 {
    return this.it.prevErrorLoc;
  }

  set(x: i32): void {
    this.it.prevErrorLoc = x;
  }
}

export class Parser implements Value {
  constructor(
    readonly contents: Bytes,
    readonly source: Pinned<Source>,
    readonly log: Log,
    readonly idx: Pinned<StructuralIndex>,
    public cursor: usize,
    readonly opts: JSONOptions,
    public tokenStart: usize,
    public prevErrorLoc: Loc,
    readonly stackCheck: StackCheck,
    readonly scratchProps: Inline<Pinned<Records<PropertyJSON>>>,
    readonly scratchJsonItems: Inline<Pinned<Vec<JsonValue>>>,
    readonly scratchPropValueLocs: Inline<Pinned<Vec<Loc>>>,
    readonly scratchItemLocs: Inline<Pinned<Vec<Loc>>>,
    readonly scratchStr: Inline<Pinned<Buf>>,
    readonly tape: Tape,
    readonly dupHashes: Inline<Pinned<Vec<u64>>>,
    readonly dupMaps: Inline<Pinned<Vec<Pinned<HashMap<u64, true, IdentityContext<u64>, typeof OfIdentityContextU64>>>>>,
    public spillDepth: usize,
  ) {}

  moved(): Parser {
    return new Parser(
      this.contents,
      this.source,
      this.log,
      this.idx,
      this.cursor,
      this.opts,
      this.tokenStart,
      this.prevErrorLoc,
      this.stackCheck,
      this.scratchProps.moved(),
      this.scratchJsonItems.moved(),
      this.scratchPropValueLocs.moved(),
      this.scratchItemLocs.moved(),
      this.scratchStr.moved(),
      this.tape,
      this.dupHashes.moved(),
      this.dupMaps.moved(),
      this.spillDepth,
    );
  }

  logMut(this: Pinned<Parser>): Log {
    return this.log;
  }

  prevErrorLocMut(this: Pinned<Parser>): Aim<Loc> {
    return new ToPrevErrorLocOfParser(this);
  }

  lexerLogSource(this: Pinned<Parser>): Pinned<Source> {
    return this.source;
  }

  start(this: Pinned<Parser>): usize {
    return this.tokenStart;
  }

  isLogDisabled(this: Pinned<Parser>): boolean {
    return false;
  }

  static syntaxErr(): ParsersErrorError {
    return { kind: ErrorKind.SyntaxError };
  }

  static new(source: Pinned<Source>, log: Log, idx: Pinned<StructuralIndex>, opts: JSONOptions, tapeAlloc: TapeAlloc): Parser {
    const tape: Tape =
      tapeAlloc.kind === TapeAllocKind.Global
        ? { kind: TapeKind.Owned, value: newAliasableBox<Pinned<JsonTape>>(JsonTape.empty()) }
        : { kind: TapeKind.InArena, value: alloc<Pinned<JsonTape>>(JsonTape.emptyIn(tapeAlloc)).rootPtr() };
    return new Parser(
      cowDeref_U8s(source.contents),
      source,
      log,
      idx,
      /* cursor */ 0,
      opts,
      /* tokenStart */ 0,
      /* prevErrorLoc */ LOC_EMPTY,
      init(),
      /* scratchProps */ new Records<PropertyJSON>(),
      /* scratchJsonItems */ new Vec<JsonValue>(),
      /* scratchPropValueLocs */ new Vec<i32>(),
      /* scratchItemLocs */ new Vec<i32>(),
      /* scratchStr */ new Buf(),
      tape,
      /* dupHashes */ new Vec<u64>(),
      /* dupMaps */ new Vec<Pinned<HashMap<u64, true, IdentityContext<u64>, typeof OfIdentityContextU64>>>(),
      /* spillDepth */ 0,
    );
  }

  intoTape(this: Pinned<Parser>): Pinned<JsonTape> | null {
    "use inline";
    const tape = this.tape;
    if (tape.kind === TapeKind.Owned) {
      const tape2 = tape.value;
      return aliasableBoxIntoBox(tape2);
    }
    return null;
  }

  anyStringNeedsScan(this: Pinned<Parser>): boolean {
    "use inline";
    return (this.idx.flags & (FLAG_HAS_BACKSLASH_IN_STRING | FLAG_HAS_CTRL_IN_STRING)) !== 0;
  }

  posAt(this: Pinned<Parser>, cursor: usize): usize {
    return this.idx.at(cursor);
  }

  run(this: Pinned<Parser>, cursor: usize): Bytes {
    "use inline";
    const a = this.posAt(cursor);
    const b = this.posAt(cursor + 1);
    return cut(this.contents, a, b);
  }

  tokenRange(this: Pinned<Parser>, cursor: usize): Range {
    const p = this.posAt(cursor);
    if (p >= this.contents.length) return new Range(usize2loc(this.contents.length), 0);
    const c = this.contents[p];
    let len: usize;
    switch (c) {
      case ch("{"):
      case ch("}"):
      case ch("["):
      case ch("]"):
      case ch(":"):
      case ch(","):
        len = 1;
        break;
      case ch('"'):
      case ch("'"): {
        const close = this.posAt(cursor + 1);
        if (close < this.contents.length && this.contents[close] === this.contents[p]) len = close + 1 - p;
        else len = 1;
        break;
      }
      default: {
        const run = this.run(cursor);
        let e: usize = run.length;
        while (e > 0 && (run[e - 1] === ch(" ") || isAsciiBlank(run[e - 1]))) e--;
        len = Math.max(e, 1);
      }
    }
    return new Range(usize2loc(p), len | 0);
  }

  unexpected(this: Pinned<Parser>, cursor: usize): ParsersErrorError {
    "use cold";
    const r = this.tokenRange(cursor);
    const p = this.posAt(cursor);
    if (p >= this.contents.length) {
      addRangeError_JsonStage2Parser(this, r, "Unexpected end of file");
    } else {
      const raw = cut(this.contents, p, p + Math.max(usizeOfInt(r.len), 1));
      const raw2 = raw;
      addRangeError_JsonStage2Parser(this, r, `Unexpected ${formatted(f => escapeControlCharsFmt_BStr(raw2, f))}`);
    }
    return { kind: ErrorKind.ParserError };
  }

  expected(this: Pinned<Parser>, cursor: usize, what: string): void {
    "use cold";
    const r = this.tokenRange(cursor);
    const p = this.posAt(cursor);
    if (p >= this.contents.length) {
      addRangeError_JsonStage2Parser(this, r, `Expected ${what} but found end of file`);
      return;
    }
    const raw = cut(this.contents, p, p + Math.max(usizeOfInt(r.len), 1));
    const raw2 = raw;
    addRangeError_JsonStage2Parser(this, r, `Expected ${what} but found "${formatted(f => escapeControlCharsFmt_BStr(raw2, f))}"`);
  }

  static jsPunctMessage(c: u8): string | null {
    switch (c) {
      case ch("#"):
        return "Private identifiers are not allowed in JSON";
      case ch(";"):
        return "Semicolons are not allowed in JSON";
      case ch("@"):
        return "Decorators are not allowed in JSON";
      case ch("~"):
        return "~ is not allowed in JSON";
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
        return "Operators are not allowed in JSON";
      default:
        return null;
    }
  }

  junkByteError(this: Pinned<Parser>, cursor: usize, pos: usize, c: u8): ParsersErrorError {
    "use cold";
    const msg = Parser.jsPunctMessage(c);
    if (msg !== null) {
      addError(this, pos + 1, `Unsupported syntax: ${msg}`);
      return { kind: ErrorKind.SyntaxError };
    }
    return this.unexpected(cursor);
  }

  skipUnicodeWs(this: Pinned<Parser>): usize | null {
    "use cold";
    const start = this.posAt(this.cursor);
    let p: usize = start;
    for (;;) {
      const from = p;
      const iterator = NewCodePointIterator.init(cut(this.contents, from));
      let iter: Cursor = Cursor.default();
      for (;;) {
        const ref = new Ref<Cursor>(iter);
        const result = iterator.next(ref);
        iter = ref.value;
        if (!result) break;
        const isWs = iter.c === 9 || iter.c === 10 || iter.c === 13 || iter.c === 32 || isExoticWhitespace(iter.c);
        if (!isWs) break;
        p = from + iter.i + iter.width;
      }
      if (p >= this.contents.length || this.contents[p] !== ch("/")) break;
      const at = p + 1;
      if (at < this.contents.length && this.contents[at] === ch("/")) {
        p += 2;
        while (p < this.contents.length && holdsFor(this.contents[p], c => !(c === 10 || c === 13)) && !isLsPs(this.contents, p)) {
          p++;
        }
      } else if (at < this.contents.length && this.contents[at] === ch("*")) {
        const close = indexOf(cut(this.contents, p + 2), letters("*/"));
        if (close === null) {
          p = this.contents.length;
          break;
        }
        p += 2 + close + 2;
      } else {
        break;
      }
    }
    if (p >= this.contents.length) {
      while (this.posAt(this.cursor) < this.contents.length) {
        this.cursor++;
      }
      return null;
    }
    while (this.posAt(this.cursor) < p && this.posAt(this.cursor + 1) <= p) {
      this.cursor++;
    }
    return p;
  }

  peekByte(this: Pinned<Parser>): u8 {
    "use inline";
    return this.peek()[0];
  }

  peek(this: Pinned<Parser>): [u8, usize] {
    "use inline";
    const p = this.posAt(this.cursor);
    if (p >= this.contents.length) return [255, p];
    const b = this.contents[p];
    if (b >= 128 || b === 11 || b === 12) {
      const np = this.skipUnicodeWs();
      const b2 = np === null ? 255 : this.contents[np];
      return [b2, this.posAt(this.cursor)];
    }
    return [b, p];
  }

  newlineInGapBefore(this: Pinned<Parser>, p: usize): boolean {
    let hi: usize = p;
    const end = LOOKBEHIND - 2 + 1;
    for (let step = 1; step < end; step++) {
      if (this.cursor < step) return true;
      const j = this.cursor - step;
      const q = this.posAt(j);
      const b = this.contents[q];
      const run = this.run(j);
      if ((b >= 128 || b === 11 || b === 12) && this.restIsWsCold(run)) {
        if (containsAny(cut(this.contents, q, hi), letters("\n\r"))) return true;
        hi = q;
        continue;
      }
      return containsAny(cut(this.contents, q + 1, hi), letters("\n\r"));
    }
    return false;
  }

  atTrailingEnd(this: Pinned<Parser>): boolean {
    for (;;) {
      const p = this.posAt(this.cursor);
      if (p >= this.contents.length) return true;
      const run = this.run(this.cursor);
      const b = run[0];
      if ((b >= 128 || b === 11 || b === 12) && this.restIsWsCold(run)) {
        this.cursor++;
        continue;
      }
      return false;
    }
  }

  parseValue(this: Pinned<Parser>): Expr | ThrownParsersErrorError {
    const cursor = this.cursor;
    const start = this.posAt(cursor);
    if (start >= this.contents.length) {
      this.tokenStart = this.contents.length;
      return new ThrownParsersErrorError(this.unexpected(cursor));
    }
    const loc = usize2loc(start);
    this.tokenStart = start;
    switch (this.contents[start]) {
      case ch("{"): {
        const result = this.parseObject(loc);
        if (result instanceof ThrownParsersErrorError) return result;
        return result;
      }
      case ch("["): {
        const result = this.parseArray(loc);
        if (result instanceof ThrownParsersErrorError) return result;
        return result;
      }
      case ch('"'):
      case ch("'"): {
        const s = this.parseString();
        if (s instanceof ThrownParsersErrorError) return s;
        return Expr.init(s, loc, ownIntoDataStore);
      }
      default: {
        const result = this.parseScalar(loc);
        if (result instanceof ThrownParsersErrorError) return result;
        return result;
      }
    }
  }

  /**
   * The tape allocation's own pointer, for the nodes that store it.
   *
   * Not a `&JsonTape`: parsing keeps appending to the tape after a node is
   * built, and every such write invalidates a pointer derived from a shared
   * reborrow (see [`E::ObjectJSON::new`]).
   */
  tapePtr(this: Pinned<Parser>): Pinned<JsonTape> {
    "use inline";
    const tape = this.tape;
    if (tape.kind === TapeKind.Owned) {
      return tape.value;
    }
    return tape.value;
  }

  tapeMut(this: Pinned<Parser>): Pinned<JsonTape> {
    "use inline";
    return this.tapePtr();
  }

  pushPropsBlock(this: Pinned<Parser>, mark: usize): [u32, u32] {
    const tape = this.tapePtr();
    const locs: Lasting<Loc[]> = this.opts.recordValueLocs
      ? subarray(this.scratchPropValueLocs.room, mark, this.scratchPropValueLocs.length)
      : [];
    const span: [u32, u32] = tape.appendProps(subarray(this.scratchProps.room, mark, this.scratchProps.length), locs);
    this.scratchProps.truncate(mark);
    this.scratchPropValueLocs.truncate(Math.min(mark, this.scratchPropValueLocs.length));
    return span;
  }

  pushItemsBlock(this: Pinned<Parser>, mark: usize): [u32, u32] {
    const tape = this.tapePtr();
    const locs: Lasting<Loc[]> = this.opts.recordValueLocs ? subarray(this.scratchItemLocs.room, mark, this.scratchItemLocs.length) : [];
    const span = tape.appendItems(subarray(this.scratchJsonItems.room, mark, this.scratchJsonItems.length), locs);
    this.scratchJsonItems.truncate(mark);
    this.scratchItemLocs.truncate(Math.min(mark, this.scratchItemLocs.length));
    return span;
  }

  parseJsonValue(this: Pinned<Parser>): [JsonValue, Loc] | ThrownParsersErrorError {
    "use inline";
    const cursor = this.cursor;
    const start = this.posAt(cursor);
    if (start >= this.contents.length) {
      this.tokenStart = this.contents.length;
      return new ThrownParsersErrorError(this.unexpected(cursor));
    }
    const loc = usize2loc(start);
    this.tokenStart = start;
    switch (this.contents[start]) {
      case ch("{"): {
        const result = this.parseObject(loc);
        if (result instanceof ThrownParsersErrorError) return result;
        const data = result.data;
        if (data.kind !== DataKind.EObjectJSON) unreachable();
        return [{ kind: JsonValueKind.Object, value: data.value }, result.loc];
      }
      case ch("["): {
        const result = this.parseArray(loc);
        if (result instanceof ThrownParsersErrorError) return result;
        const data = result.data;
        if (data.kind !== DataKind.EArrayJSON) unreachable();
        return [{ kind: JsonValueKind.Array, value: data.value }, result.loc];
      }
      case ch('"'):
      case ch("'"): {
        const result = this.parseStringUtf8At(start);
        if (result instanceof ThrownParsersErrorError) return result;
        return [{ kind: JsonValueKind.String, value: result }, loc];
      }
      default: {
        const result = this.parseScalar(loc);
        if (result instanceof ThrownParsersErrorError) return result;
        const valueLoc = result.loc;
        const data = result.data;
        let jsonValue: JsonValue;
        switch (data.kind) {
          case DataKind.ENumber:
            jsonValue = { kind: JsonValueKind.Number, value: data.value };
            break;
          case DataKind.EBoolean:
            jsonValue = { kind: JsonValueKind.Boolean, value: data.value };
            break;
          case DataKind.ENull:
            jsonValue = { kind: JsonValueKind.Null };
            break;
          case DataKind.EString:
            jsonValue = { kind: JsonValueKind.String, value: storeRefGet<Pinned<EString>>(data.value).data };
            break;
          case DataKind.EObjectJSON:
            jsonValue = { kind: JsonValueKind.Object, value: data.value };
            break;
          case DataKind.EArrayJSON:
            jsonValue = { kind: JsonValueKind.Array, value: data.value };
            break;
          default:
            unreachable();
        }
        return [jsonValue, valueLoc];
      }
    }
  }

  stringBodyAt(this: Pinned<Parser>, open: usize): [Bytes, boolean] | ThrownParsersErrorError {
    "use inline";
    const i = this.cursor;
    const close = this.posAt(i + 1);
    const quote = this.contents[open];
    this.tokenStart = open;
    if (close >= this.contents.length || this.contents[close] !== quote) {
      const result = addDefaultError(this, letters("Unterminated string literal"), Parser);
      if (result instanceof ThrownParsersErrorError) return result;
      unreachable();
    }
    this.cursor = i + 2;
    const body = cut(this.contents, open + 1, close);
    const dirty = this.anyStringNeedsScan() && this.idx.isDirty(open + 1, Math.max(close, open + 1));
    return [body, dirty];
  }

  parseString(this: Pinned<Parser>): Pinned<EString> | ThrownParsersErrorError {
    const open = this.posAt(this.cursor);
    const result = this.parseStringUtf8At(open);
    if (result instanceof ThrownParsersErrorError) return result;
    return EString.init(result);
  }

  parseStringUtf8At(this: Pinned<Parser>, open: usize): Bytes | ThrownParsersErrorError {
    "use inline";
    const result = this.stringBodyAt(open);
    if (result instanceof ThrownParsersErrorError) return result;
    const [body, dirty] = result;
    if (dirty) {
      const stringSlow = this.parseStringSlow(body);
      if (stringSlow instanceof ThrownParsersErrorError) return stringSlow;
      return stringSlow.data;
    }
    return body;
  }

  allocOwnedStr(this: Pinned<Parser>, bytes: Bytes): Bytes {
    return this.tapeMut().allocStr(bytes);
  }

  parseStringSlow(this: Pinned<Parser>, body: Bytes): Pinned<EString> | ThrownParsersErrorError {
    "use cold";
    let firstSpecial: usize | null = null;
    for (let k = 0; k < body.length; k++) {
      const b = body[k];
      if (b === ch("\\") || b < 32) {
        firstSpecial = k as usize | null;
        break;
      }
    }
    if (firstSpecial === null) return EString.init(body);
    if (body[firstSpecial] !== ch("\\")) return new ThrownParsersErrorError(this.stringControlCharError(body[firstSpecial]));
    const buf = pinned(this.scratchStr.taken());
    buf.length = 0;
    const result = this.decodeEscapes(body, buf);
    if (result instanceof ThrownParsersErrorError) return result;
    const owned = this.allocOwnedStr(buf.bytes());
    this.scratchStr.become(buf);
    return EString.init(owned);
  }

  stringControlCharError(this: Pinned<Parser>, c: u8): ParsersErrorError {
    "use cold";
    if (c === 13 || c === 10) {
      const result = addDefaultError(this, letters("Unterminated string literal"), Parser);
      if (result instanceof ThrownParsersErrorError) {
        return result.error;
      }
      unreachable();
    }
    const result = syntaxError(this, Parser);
    if (result instanceof ThrownParsersErrorError) {
      return result.error;
    }
    unreachable();
  }

  decodeEscapes(this: Pinned<Parser>, body: Bytes, buf: Pinned<Buf>): true | ThrownParsersErrorError {
    "use inline";
    return decodeStringEscapes(this, body, buf, false, Parser);
  }

  parseScalar(this: Pinned<Parser>, loc: Loc): Expr | ThrownParsersErrorError {
    const cursor = this.cursor;
    const run = this.run(cursor);
    const x = run[0];
    switch (x) {
      case ch("t"):
        if (run.length >= 4 && isText(cut(run, 0, 4), "true") && this.runRestIsWs(cursor, 4)) {
          this.cursor++;
          return Expr.init<boolean>(true, loc, booleanIntoDataStore);
        }
        break;
      case ch("f"):
        if (run.length >= 5 && isText(cut(run, 0, 5), "false") && this.runRestIsWs(cursor, 5)) {
          this.cursor++;
          return Expr.init<boolean>(false, loc, booleanIntoDataStore);
        }
        break;
      case ch("n"):
        if (run.length >= 4 && isText(cut(run, 0, 4), "null") && this.runRestIsWs(cursor, 4)) {
          this.cursor++;
          return Expr.init(new Null(), loc, ownIntoDataStore);
        }
        break;
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("."):
      case ch("-"): {
        const result = this.parseNumber(loc);
        if (result instanceof ThrownParsersErrorError) return result;
        return result;
      }
    }
    const result = this.parseScalarCold(loc);
    if (result instanceof ThrownParsersErrorError) return result;
    return result;
  }

  runRestIsWs(this: Pinned<Parser>, cursor: usize, n: usize): boolean {
    const run = this.run(cursor);
    return run.length === n || this.restIsWsCold(cut(run, n));
  }

  restIsWsCold(this: Pinned<Parser>, rest: Bytes): boolean {
    "use cold";
    if (rest.every(x => x === 32 || x === 9 || x === 10 || x === 13)) return true;
    let i: usize = 0;
    while (i < rest.length) {
      switch (rest[i]) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
          i++;
          break;
        case ch("/"): {
          const at = i + 1;
          if (at < rest.length && rest[at] === ch("/")) {
            i += 2;
            const more = indexOfAny(cut(rest, i), letters("\n\r")) ?? rest.length - i;
            i += more;
          } else if (at < rest.length && rest[at] === ch("*")) {
            const close = indexOf(cut(rest, i + 2), letters("*/"));
            if (close === null) return false;
            i += 2 + close + 2;
          } else {
            return false;
          }
          break;
        }
        default: {
          const iterator = NewCodePointIterator.init(cut(rest, i));
          let iter = Cursor.default();
          const ref = new Ref<Cursor>(iter);
          const result = iterator.next(ref);
          iter = ref.value;
          if (!result || !isExoticWhitespace(iter.c)) return false;
          i += Math.max(iter.width, 1);
        }
      }
    }
    return true;
  }

  parseArray(this: Pinned<Parser>, loc: Loc): Expr | ThrownParsersErrorError {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownParsersErrorError(this.tooDeeplyNested(loc));
    this.cursor++;
    const mark = this.scratchJsonItems.length;
    const here = this.peek()[1];
    let isSingleLine = !newlineBefore(this, here);
    let closeLoc: Loc = LOC_EMPTY;
    let result: true | ThrownParsersErrorError;
    for (;;) {
      const [b, p]: [u8, usize] = this.peek();
      const cursor = this.cursor;
      if (p >= this.contents.length) {
        this.tokenStart = this.contents.length;
        this.expected(cursor, '"]"');
        result = new ThrownParsersErrorError({ kind: ErrorKind.ParserError });
        break;
      }
      if (b === ch("]")) {
        if (isSingleLine && newlineBefore(this, p)) isSingleLine = false;
        closeLoc = usize2loc(p);
        this.cursor++;
        result = true;
        break;
      }
      if (this.scratchJsonItems.length !== mark) {
        if (b !== ch(",")) {
          const msg = Parser.jsPunctMessage(b);
          if (msg !== null) {
            addError(this, p + 1, `Unsupported syntax: ${msg}`);
            result = new ThrownParsersErrorError({ kind: ErrorKind.SyntaxError });
            break;
          }
          this.expected(cursor, '","');
          result = new ThrownParsersErrorError({ kind: ErrorKind.ParserError });
          break;
        }
        if (isSingleLine && newlineBefore(this, p)) isSingleLine = false;
        this.cursor++;
        const [afterB, after]: [u8, usize] = this.peek();
        if (afterB === ch("]")) {
          if (!this.opts.allowTrailingCommas) {
            const r: Range = new Range(usize2loc(p), 1);
            addRangeError_JsonStage2Parser(this, r, "JSON does not support trailing commas");
          }
          if (isSingleLine && newlineBefore(this, after)) isSingleLine = false;
          closeLoc = usize2loc(after);
          this.cursor++;
          result = true;
          break;
        }
        if (isSingleLine && newlineBefore(this, after)) isSingleLine = false;
      }
      const jsonValue = this.parseJsonValue();
      if (!(jsonValue instanceof ThrownParsersErrorError)) {
        const [jsonValue2, itemLoc] = jsonValue;
        if (this.opts.recordValueLocs) this.scratchItemLocs.push(itemLoc);
        this.scratchJsonItems.push(jsonValue2);
      } else {
        result = new ThrownParsersErrorError(jsonValue.error);
        break;
      }
    }
    if (result instanceof ThrownParsersErrorError) {
      const e = result.error;
      this.scratchJsonItems.truncate(mark);
      this.scratchItemLocs.truncate(Math.min(mark, this.scratchItemLocs.length));
      return new ThrownParsersErrorError(e);
    }
    const [first, count]: [u32, u32] = this.pushItemsBlock(mark);
    return Expr.init(ArrayJSON.new(this.tapePtr(), first, count, isSingleLine, closeLoc), loc, ownIntoDataStore);
  }

  parseObject(this: Pinned<Parser>, loc: Loc): Expr | ThrownParsersErrorError {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownParsersErrorError(this.tooDeeplyNested(loc));
    this.cursor++;
    const mark = this.scratchProps.length;
    const hmark = this.dupHashes.length;
    const here = this.peek()[1];
    let isSingleLine = !newlineBefore(this, here);
    let closeLoc: Loc = LOC_EMPTY;
    const warnDup = this.opts.jsonWarnDuplicateKeys;
    let result: true | ThrownParsersErrorError;
    for (;;) {
      const peek = this.peek();
      let b: u8 = peek[0];
      let keyStart: usize = peek[1];
      const cursor = this.cursor;
      if (keyStart >= this.contents.length) {
        this.tokenStart = this.contents.length;
        this.expected(cursor, '"}"');
        result = new ThrownParsersErrorError({ kind: ErrorKind.ParserError });
        break;
      }
      if (b === ch("}")) {
        if (isSingleLine && newlineBefore(this, keyStart)) isSingleLine = false;
        closeLoc = usize2loc(keyStart);
        this.cursor++;
        result = true;
        break;
      }
      if (this.scratchProps.length !== mark) {
        if (b !== ch(",")) {
          const msg = Parser.jsPunctMessage(b);
          if (msg !== null) {
            addError(this, keyStart + 1, `Unsupported syntax: ${msg}`);
            result = new ThrownParsersErrorError({ kind: ErrorKind.SyntaxError });
            break;
          }
          this.expected(cursor, '","');
          result = new ThrownParsersErrorError({ kind: ErrorKind.ParserError });
          break;
        }
        if (isSingleLine && newlineBefore(this, keyStart)) isSingleLine = false;
        this.cursor++;
        const [afterB, after]: [u8, usize] = this.peek();
        if (afterB === ch("}")) {
          if (!this.opts.allowTrailingCommas) {
            const r: Range = new Range(usize2loc(keyStart), 1);
            addRangeError_JsonStage2Parser(this, r, "JSON does not support trailing commas");
          }
          if (isSingleLine && newlineBefore(this, after)) isSingleLine = false;
          closeLoc = usize2loc(after);
          this.cursor++;
          result = true;
          break;
        }
        if (isSingleLine && newlineBefore(this, after)) isSingleLine = false;
        b = afterB;
        keyStart = after;
      }
      const keyCursor = this.cursor;
      this.tokenStart = keyStart;
      let key: Bytes;
      if (b === ch('"') || b === ch("'")) {
        const stringUtf8At = this.parseStringUtf8At(keyStart);
        if (!(stringUtf8At instanceof ThrownParsersErrorError)) {
          key = stringUtf8At;
        } else {
          result = new ThrownParsersErrorError(stringUtf8At.error);
          break;
        }
      } else {
        this.expected(keyCursor, "string");
        result = new ThrownParsersErrorError(this.unexpected(keyCursor));
        break;
      }
      const keyLoc = usize2loc(keyStart);
      if (warnDup && this.checkDuplicateKey(mark, hmark, key)) {
        const keyRange = this.tokenRange(keyCursor);
        this.warnDuplicateKey(key, keyRange);
      }
      const colonB = this.peekByte();
      const colonCursor = this.cursor;
      if (colonB === ch(":")) {
        this.cursor++;
      } else {
        this.expected(colonCursor, '":"');
        result = new ThrownParsersErrorError({ kind: ErrorKind.ParserError });
        break;
      }
      const jsonValue = this.parseJsonValue();
      if (jsonValue instanceof ThrownParsersErrorError) {
        result = new ThrownParsersErrorError(jsonValue.error);
        break;
      }
      const [value, valueLoc] = jsonValue;
      if (this.opts.recordValueLocs) this.scratchPropValueLocs.push(valueLoc);
      this.scratchProps.push(new PropertyJSON(key, keyLoc, value));
    }
    if (this.dupHashes.length - hmark > PARSER_DUP_LINEAR_MAX) {
      this.spillDepth--;
      this.dupMaps.room[this.spillDepth].clear();
    }
    this.dupHashes.truncate(hmark);
    if (result instanceof ThrownParsersErrorError) {
      const e = result.error;
      this.scratchProps.truncate(mark);
      this.scratchPropValueLocs.truncate(Math.min(mark, this.scratchPropValueLocs.length));
      return new ThrownParsersErrorError(e);
    }
    const [first, count]: [u32, u32] = this.pushPropsBlock(mark);
    return Expr.init(ObjectJSON.new(this.tapePtr(), first, count, isSingleLine, closeLoc), loc, ownIntoDataStore);
  }

  checkDuplicateKey(this: Pinned<Parser>, mark: usize, hmark: usize, key: Bytes): boolean {
    const h = hash(key);
    const nPrior = this.dupHashes.length - hmark;
    let dup: boolean;
    if (nPrior <= PARSER_DUP_LINEAR_MAX) {
      if (nPrior === PARSER_DUP_LINEAR_MAX) {
        if (this.dupMaps.length === this.spillDepth) this.dupMaps.push(HashMap.default2(OfIdentityContextU64));
        const at = this.spillDepth;
        const map = this.dupMaps.room[at];
        this.spillDepth++;
        for (let i = hmark; i < this.dupHashes.length; i++) {
          const ph = this.dupHashes.room[i];
          map.insertTrue(ph, true, identityContextCtxEql_U64);
        }
        map.insertTrue(h, true, identityContextCtxEql_U64);
      }
      const i = positionFrom(hmark, this.dupHashes.length, i => this.dupHashes.room[i] === h);
      if (i === null) {
        dup = false;
      } else {
        dup = isSame(this.scratchProps.room[mark + i].key, key);
      }
    } else {
      dup = this.dupMaps.room[this.spillDepth - 1].insertTrue(h, true, identityContextCtxEql_U64) !== null;
    }
    this.dupHashes.push(h);
    return dup;
  }

  tooDeeplyNested(this: Pinned<Parser>, loc: Loc): ParsersErrorError {
    "use cold";
    addRangeError_JsonStage2Parser(this, new Range(loc, 1), "JSON document is too deeply nested");
    return { kind: ErrorKind.StackOverflow };
  }

  warnDuplicateKey(this: Pinned<Parser>, keyText: Bytes, keyRange: Range): void {
    "use cold";
    const source = this.source;
    this.log.addRangeWarningFmt(
      source,
      keyRange,
      `Duplicate key "${formatted(f => escapeControlCharsFmt_BStr(keyText, f))}" in object literal`,
    );
  }

  parseNumber(this: Pinned<Parser>, loc: Loc): Expr | ThrownParsersErrorError {
    const cursor = this.cursor;
    const fullRun = this.run(cursor);
    const start = this.posAt(cursor);
    if (fullRun[0] === ch("-")) {
      const result = this.parseNegativeNumberAt(start, loc);
      if (result instanceof ThrownParsersErrorError) return result;
      return result;
    }
    const result = this.parseNumberText(fullRun, start);
    if (result instanceof ThrownParsersErrorError) return result;
    const [value, used] = result;
    if (!this.restIsWsCold(cut(fullRun, used))) return new ThrownParsersErrorError(this.numberTrailingJunk(start + used));
    this.cursor++;
    return Expr.init<ENumber>(newNumber(value), loc, numberIntoDataStore);
  }

  parseNegativeNumberAt(this: Pinned<Parser>, minusPos: usize, loc: Loc): Expr | ThrownParsersErrorError {
    "use cold";
    this.tokenStart = minusPos;
    const contents = this.contents;
    const q = skipWsAndComments(contents, minusPos + 1);
    if (q === null) {
      while (this.posAt(this.cursor) < contents.length) {
        this.cursor++;
      }
      this.expected(this.cursor, "number");
      return new ThrownParsersErrorError(this.unexpected(this.cursor));
    }
    while (this.posAt(this.cursor) < q && this.posAt(this.cursor + 1) <= q) {
      this.cursor++;
    }
    switch (contents[q]) {
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 46:
        break;
      default:
        this.expected(this.cursor, "number");
        return new ThrownParsersErrorError(this.unexpected(this.cursor));
    }
    this.tokenStart = q;
    const run = cut(contents, q, this.posAt(this.cursor + 1));
    const result = this.parseNumberText(run, q);
    if (result instanceof ThrownParsersErrorError) return result;
    const [value, used] = result;
    if (!this.restIsWsCold(cut(run, used))) return new ThrownParsersErrorError(this.numberTrailingJunk(q + used));
    this.cursor++;
    return Expr.init<ENumber>(newNumber(-value), loc, numberIntoDataStore);
  }

  numberTrailingJunk(this: Pinned<Parser>, pos: usize): ParsersErrorError {
    "use cold";
    const c = this.contents[pos];
    if (isIdentifierStart(c) || c === ch("\\")) {
      this.tokenStart = pos;
      const result = syntaxError(this, Parser);
      if (result instanceof ThrownParsersErrorError) {
        return result.error;
      }
      unreachable();
    }
    return this.junkByteError(this.cursor, pos, c);
  }

  parseNumberText(this: Pinned<Parser>, t: Bytes, pos: usize): [number, usize] | ThrownParsersErrorError {
    this.tokenStart = pos;
    const n = t.length;
    const first = t[0];
    let i: usize = 1;
    if (first === ch(".") && (n < 2 || !isAsciiDigit(t[1]))) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
    if (first === ch("0") && n > 1) {
      let radix: u32;
      let prefixLen: usize;
      let legacyOctal: boolean;
      switch (t[1]) {
        case ch("b"):
        case ch("B"):
          radix = 2;
          prefixLen = 2;
          legacyOctal = false;
          break;
        case ch("o"):
        case ch("O"):
          radix = 8;
          prefixLen = 2;
          legacyOctal = false;
          break;
        case ch("x"):
        case ch("X"):
          radix = 16;
          prefixLen = 2;
          legacyOctal = false;
          break;
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("_"):
          radix = 8;
          prefixLen = 1;
          legacyOctal = true;
          break;
        case ch("8"):
        case ch("9"):
          radix = 10;
          prefixLen = 1;
          legacyOctal = true;
          break;
        default:
          radix = 0;
          prefixLen = 0;
          legacyOctal = false;
      }
      if (radix !== 0) {
        const result = this.parseRadixNumber(t, pos, radix, prefixLen, legacyOctal);
        if (result instanceof ThrownParsersErrorError) return result;
        return result;
      }
    }
    let hasDotOrExp = first === ch(".");
    let underscores: boolean = false;
    let lastUnderscoreEnd: usize = USIZE_MAX;
    if (first !== ch(".")) {
      outer: while (i < n) {
        switch (t[i]) {
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"):
          case ch("8"):
          case ch("9"):
            i++;
            break;
          case ch("_"):
            if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            if (i === 0) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            lastUnderscoreEnd = i;
            underscores = true;
            i++;
            break;
          default:
            break outer;
        }
      }
    }
    if (i < n && t[i] === ch(".") && first !== ch(".")) {
      if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
      hasDotOrExp = true;
      i++;
      if (i < n && t[i] === ch("_")) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
      outer: while (i < n) {
        switch (t[i]) {
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"):
          case ch("8"):
          case ch("9"):
            i++;
            break;
          case ch("_"):
            if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            if (i === 0) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            lastUnderscoreEnd = i;
            underscores = true;
            i++;
            break;
          default:
            break outer;
        }
      }
    } else if (first === ch(".")) {
      outer: while (i < n) {
        switch (t[i]) {
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"):
          case ch("8"):
          case ch("9"):
            i++;
            break;
          case ch("_"):
            if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            if (i === 0) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            lastUnderscoreEnd = i;
            underscores = true;
            i++;
            break;
          default:
            break outer;
        }
      }
    }
    if (i < n && (t[i] === ch("e") || t[i] === ch("E"))) {
      if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
      hasDotOrExp = true;
      i++;
      if (i < n && (t[i] === ch("+") || t[i] === ch("-"))) i++;
      if (i >= n || !isAsciiDigit(t[i])) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
      outer: while (i < n) {
        switch (t[i]) {
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"):
          case ch("8"):
          case ch("9"):
            i++;
            break;
          case ch("_"):
            if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            if (i === 0) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
            lastUnderscoreEnd = i;
            underscores = true;
            i++;
            break;
          default:
            break outer;
        }
      }
    }
    if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
    const text = cut(t, 0, i);
    let value: number;
    if (!hasDotOrExp && !underscores && text.length < 10) {
      let v: u32 = 0;
      for (const c of text) {
        v = ((Math.imul(v, 10) >>> 0) + ((c - ch("0")) & 255)) >>> 0;
      }
      value = v;
    } else {
      let owned: Pinned<Buf>;
      let digits: Bytes;
      if (underscores) {
        const all = pinned(new Buf());
        for (const item of text) {
          if (item === ch("_")) continue;
          all.push(item);
        }
        owned = all;
        digits = owned.bytes();
      } else {
        digits = text;
      }
      const v = isUtf8(digits) ? floatIn(latin1(digits)) : null;
      if (v !== null) {
        value = v;
      } else {
        addError(this, pos, "Invalid number");
        return new ThrownParsersErrorError({ kind: ErrorKind.SyntaxError });
      }
    }
    return [value, i];
  }

  parseRadixNumber(
    this: Pinned<Parser>,
    t: Bytes,
    pos: usize,
    radix: u32,
    prefixLen: usize,
    legacyOctal: boolean,
  ): [number, usize] | ThrownParsersErrorError {
    "use cold";
    const n = t.length;
    let i: usize = prefixLen;
    let integer = RadixInteger.default();
    let isFirst: boolean = true;
    let isInvalidLegacyOctal: boolean = false;
    let lastUnderscoreEnd: usize = USIZE_MAX;
    const bitsPerDigit = ctz32(radix);
    outer: while (i < n) {
      const c = t[i];
      let digit: u32;
      switch (c) {
        case ch("_"):
          if ((lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) || isFirst || legacyOctal)
            return new ThrownParsersErrorError(this.syntaxErrAt(pos));
          lastUnderscoreEnd = i;
          i++;
          continue;
        case ch("0"):
        case ch("1"):
          digit = (c - ch("0")) & 255;
          break;
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
          if (radix === 2) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
          digit = (c - ch("0")) & 255;
          break;
        case ch("8"):
        case ch("9"):
          if (legacyOctal) {
            isInvalidLegacyOctal = true;
          } else if (radix < 10) {
            return new ThrownParsersErrorError(this.syntaxErrAt(pos));
          }
          digit = (c - ch("0")) & 255;
          break;
        case ch("A"):
        case ch("B"):
        case ch("C"):
        case ch("D"):
        case ch("E"):
        case ch("F"):
          if (radix !== 16) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
          digit = (((c - ch("A")) & 255) + 10) & 255;
          break;
        case ch("a"):
        case ch("b"):
        case ch("c"):
        case ch("d"):
        case ch("e"):
        case ch("f"):
          if (radix !== 16) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
          digit = (((c - ch("a")) & 255) + 10) & 255;
          break;
        default:
          break outer;
      }
      integer = integer.pushDigit(bitsPerDigit, digit);
      i++;
      isFirst = false;
    }
    if (isFirst) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
    if (lastUnderscoreEnd !== USIZE_MAX && i === lastUnderscoreEnd + 1) return new ThrownParsersErrorError(this.syntaxErrAt(pos));
    let value: number = integer.toF64();
    if (isInvalidLegacyOctal) {
      const text = cut(t, 0, i);
      const s = latin1(text);
      const v = floatIn(s);
      if (v !== null) {
        value = v;
      } else {
        addError(this, pos, `Invalid number ${asUtf8(text)}`);
        return new ThrownParsersErrorError({ kind: ErrorKind.SyntaxError });
      }
    }
    return [value, i];
  }

  syntaxErrAt(this: Pinned<Parser>, pos: usize): ParsersErrorError {
    "use cold";
    this.tokenStart = pos;
    const result = syntaxError(this, Parser);
    if (result instanceof ThrownParsersErrorError) {
      return result.error;
    }
    unreachable();
  }

  parseScalarCold(this: Pinned<Parser>, loc: Loc): Expr | ThrownParsersErrorError {
    "use cold";
    const cursor = this.cursor;
    const run = this.run(cursor);
    const start = this.posAt(cursor);
    if (run[0] >= 128 || run[0] === 11 || run[0] === 12) {
      const p = this.skipUnicodeWs();
      if (p === null) {
        this.tokenStart = this.contents.length;
        return new ThrownParsersErrorError(this.unexpected(this.cursor));
      }
      if (p !== start) {
        if (p === this.posAt(this.cursor)) {
          const result = this.parseValue();
          if (result instanceof ThrownParsersErrorError) return result;
          return result;
        }
        const result = this.parseScalarTail(p);
        if (result instanceof ThrownParsersErrorError) return result;
        return result;
      }
    }
    if (run[0] === ch("\\")) {
      const result = this.parseEscapedIdentifier(start, loc);
      if (result instanceof ThrownParsersErrorError) return result;
      return result;
    }
    if (isIdentifierStart(run[0])) return new ThrownParsersErrorError(this.unexpected(cursor));
    if (run[0] >= 128) return new ThrownParsersErrorError(this.unexpected(cursor));
    return new ThrownParsersErrorError(this.junkByteError(cursor, start, run[0]));
  }

  parseScalarTail(this: Pinned<Parser>, pos: usize): Expr | ThrownParsersErrorError {
    "use cold";
    const end = this.posAt(this.cursor + 1);
    const tail = cut(this.contents, pos, end);
    const locTail = usize2loc(pos);
    this.tokenStart = pos;
    const c = tail[0];
    switch (c) {
      case ch("t"):
        if (startsWithText(tail, "true") && this.restIsWsCold(cut(tail, 4))) {
          this.cursor++;
          return Expr.init<boolean>(true, locTail, booleanIntoDataStore);
        }
        break;
      case ch("f"):
        if (startsWithText(tail, "false") && this.restIsWsCold(cut(tail, 5))) {
          this.cursor++;
          return Expr.init<boolean>(false, locTail, booleanIntoDataStore);
        }
        break;
      case ch("n"):
        if (startsWithText(tail, "null") && this.restIsWsCold(cut(tail, 4))) {
          this.cursor++;
          return Expr.init(new Null(), locTail, ownIntoDataStore);
        }
        break;
      case ch("-"): {
        const result = this.parseNegativeNumberAt(pos, locTail);
        if (result instanceof ThrownParsersErrorError) return result;
        return result;
      }
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("."): {
        const result = this.parseNumberText(tail, pos);
        if (result instanceof ThrownParsersErrorError) return result;
        const [value, used] = result;
        if (!this.restIsWsCold(cut(tail, used))) return new ThrownParsersErrorError(this.numberTrailingJunk(pos + used));
        this.cursor++;
        return Expr.init<ENumber>(newNumber(value), locTail, numberIntoDataStore);
      }
    }
    if (isIdentifierStart(c)) {
      const r = new Range(usize2loc(pos), identLen(tail) | 0);
      const raw = cut(tail, 0, identLen(tail));
      addRangeError_JsonStage2Parser(this, r, `Unexpected ${asUtf8(raw)}`);
      return new ThrownParsersErrorError({ kind: ErrorKind.ParserError });
    }
    switch (c) {
      case ch("\\"): {
        const escapedIdentifier = this.parseEscapedIdentifier(pos, locTail);
        if (escapedIdentifier instanceof ThrownParsersErrorError) return escapedIdentifier;
        return escapedIdentifier;
      }
    }
    return new ThrownParsersErrorError(this.junkByteError(this.cursor, pos, c));
  }

  parseEscapedIdentifier(this: Pinned<Parser>, start: usize, loc: Loc): Expr | ThrownParsersErrorError {
    "use cold";
    const cursor = this.cursor;
    const run = cut(this.contents, start, this.posAt(cursor + 1));
    this.tokenStart = start;
    let i: usize = 0;
    while (i < run.length) {
      const c = run[i];
      if (c === ch("\\")) {
        const at = i + 1;
        if (!(at < run.length && run[at] === ch("u"))) {
          const result = syntaxError(this, Parser);
          if (result instanceof ThrownParsersErrorError) return result;
          unreachable();
        }
        i += 2;
        for (let i2 = 0; i2 < 4; i2++) {
          if (!(i < run.length && isAsciiHexDigit(run[i]))) {
            const result = syntaxError(this, Parser);
            if (result instanceof ThrownParsersErrorError) return result;
            unreachable();
          }
          i++;
        }
        continue;
      }
      if (!isIdentifierContinue(c)) break;
      i++;
    }
    const text = cut(run, 0, i);
    if (!this.restIsWsCold(cut(run, i))) {
      const pos = start + i;
      return new ThrownParsersErrorError(this.junkByteError(this.cursor, pos, this.contents[pos]));
    }
    const buf = pinned(new Buf(text.length));
    const result = this.decodeEscapes(text, buf);
    if (result instanceof ThrownParsersErrorError) return result;
    this.cursor++;
    if (isText(buf.bytes(), "true")) return Expr.init<boolean>(true, loc, booleanIntoDataStore);
    if (isText(buf.bytes(), "false")) return Expr.init<boolean>(false, loc, booleanIntoDataStore);
    if (isText(buf.bytes(), "null")) return Expr.init(new Null(), loc, ownIntoDataStore);
    this.cursor--;
    return new ThrownParsersErrorError(this.unexpected(this.cursor));
  }
}

const enum TapeKind {
  Owned,
  InArena,
}
type Tape =
  | { readonly kind: TapeKind.Owned; readonly value: Pinned<JsonTape> }
  | { readonly kind: TapeKind.InArena; readonly value: Pinned<JsonTape> };

function isIdentifierStart(c: u8): boolean {
  switch (c) {
    case 36:
    case 95:
    case 97:
    case 98:
    case 99:
    case 100:
    case 101:
    case 102:
    case 103:
    case 104:
    case 105:
    case 106:
    case 107:
    case 108:
    case 109:
    case 110:
    case 111:
    case 112:
    case 113:
    case 114:
    case 115:
    case 116:
    case 117:
    case 118:
    case 119:
    case 120:
    case 121:
    case 122:
    case 65:
    case 66:
    case 67:
    case 68:
    case 69:
    case 70:
    case 71:
    case 72:
    case 73:
    case 74:
    case 75:
    case 76:
    case 77:
    case 78:
    case 79:
    case 80:
    case 81:
    case 82:
    case 83:
    case 84:
    case 85:
    case 86:
    case 87:
    case 88:
    case 89:
    case 90:
      return true;
    default:
      return false;
  }
}

function isIdentifierContinue(c: u8): boolean {
  "use inline";
  return isIdentifierStart(c) || isAsciiDigit(c);
}

export function isExoticWhitespace(cp: i32): boolean {
  let holds: boolean;
  switch (cp) {
    case 11:
    case 12:
    case 8232:
    case 8233:
    case 65279:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || isUnicodeSpaceSeparator(cp >>> 0);
}

export function parserUnexpectedHere(self: Pinned<Parser>): ParsersErrorError {
  "use alone";
  "use among threads";
  return self.unexpected(self.cursor);
}

const PARSER_DUP_LINEAR_MAX: usize = 32;

function identLen(t: Bytes): usize {
  "use inline";
  let count = 0;
  for (const item of t) {
    if (!isIdentifierContinue(item)) break;
    count++;
  }
  return Math.max(count, 1);
}

function pushCodepoint(buf: Pinned<Buf>, cp: i32): void {
  "use inline";
  if (cp < 0) return;
  const tmp = zeros(4);
  const n = encodeWtf8Rune(tmp, cp >>> 0);
  buf.add(cut(tmp, 0, n));
}

function readTrailSurrogateEscape(iterator: NewCodePointIterator, iter: Ref<Cursor>): u16 | null {
  let probe = iter.value;
  const ref = new Ref<Cursor>(probe);
  const result = iterator.next(ref);
  probe = ref.value;
  if (!result || probe.c !== 92) return null;
  const ref2 = new Ref<Cursor>(probe);
  const iteratorResult = iterator.next(ref2);
  probe = ref2.value;
  if (!iteratorResult || probe.c !== 117) return null;
  let value: u32 = 0;
  for (let i = 0; i < 4; i++) {
    const ref = new Ref<Cursor>(probe);
    const result = iterator.next(ref);
    probe = ref.value;
    if (!result) return null;
    const hexDigitValueU322 = hexDigitValueU32(probe.c >>> 0);
    if (hexDigitValueU322 === null) return null;
    value = ((Math.imul(value, 16) >>> 0) + hexDigitValueU322) >>> 0;
  }
  if (!u16IsTrail(value & 0xffff)) return null;
  iter.value = probe;
  return value & 0xffff;
}

function decodeStringEscapes<
  ALLOW_RAW_CONTROL extends Exact<boolean>,
  L extends { start(): usize; prevErrorLocMut(): Aim<Loc>; lexerLogSource(): Pinned<Source>; logMut(): Log } & LexerLog,
  SelfClass extends { syntaxErr(): ParsersErrorError },
>(l: L, body: Bytes, buf: Pinned<Buf>, allowRawControl: ALLOW_RAW_CONTROL, classOfSelf: SelfClass): true | ThrownParsersErrorError {
  const iterator = NewCodePointIterator.init(body);
  let iter = Cursor.default();
  for (;;) {
    const ref = new Ref<Cursor>(iter);
    const result = iterator.next(ref);
    iter = ref.value;
    if (!result) break;
    const c = iter.c;
    if (c !== 92) {
      if (!allowRawControl && c >= 0 && c < 32) {
        if (c === 10 || c === 13) {
          const defaultError = addDefaultError(l, letters("Unterminated string literal"), classOfSelf);
          if (defaultError instanceof ThrownParsersErrorError) {
            return defaultError;
          }
        } else {
          const error = syntaxError(l, classOfSelf);
          if (error instanceof ThrownParsersErrorError) return error;
        }
        unreachable();
      }
      pushCodepoint(buf, c);
      continue;
    }
    const ref2 = new Ref<Cursor>(iter);
    const iteratorResult = iterator.next(ref2);
    iter = ref2.value;
    if (!iteratorResult) return true;
    const iterC = iter.c;
    switch (iterC >>> 0) {
      case 98:
        buf.push(8);
        break;
      case 102:
        buf.push(12);
        break;
      case 110:
        buf.push(10);
        break;
      case 114:
        buf.push(13);
        break;
      case 116:
        buf.push(9);
        break;
      case 118:
        buf.push(11);
        break;
      case 56:
      case 57:
        pushCodepoint(buf, iterC);
        break;
      case 120: {
        let cp: i32 = 0;
        for (let i = 0; i < 2; i++) {
          const ref = new Ref<Cursor>(iter);
          const result = iterator.next(ref);
          iter = ref.value;
          if (!result) {
            return syntaxError(l, classOfSelf);
          }
          const d = hexDigitValueU32(iter.c >>> 0);
          if (d !== null) {
            cp = Math.imul(cp, 16) | 0 | d;
          } else {
            return syntaxError(l, classOfSelf);
          }
        }
        pushCodepoint(buf, cp);
        break;
      }
      case 34:
      case 92:
      case 47:
        buf.push(iterC & 255);
        break;
      case 117: {
        let value: u32 = 0;
        for (let i = 0; i < 4; i++) {
          const ref = new Ref<Cursor>(iter);
          const result = iterator.next(ref);
          iter = ref.value;
          if (!result) {
            return syntaxError(l, classOfSelf);
          }
          const d = hexDigitValueU32(iter.c >>> 0);
          if (d !== null) {
            value = ((Math.imul(value, 16) >>> 0) + d) >>> 0;
          } else {
            return syntaxError(l, classOfSelf);
          }
        }
        if (u16IsLead(value & 0xffff)) {
          const ref = new Ref<Cursor>(iter);
          const lo = readTrailSurrogateEscape(iterator, ref);
          iter = ref.value;
          if (lo !== null) value = u16GetSupplementary(value & 0xffff, lo);
        }
        pushCodepoint(buf, value | 0);
        break;
      }
      default: {
        return syntaxError(l, classOfSelf);
      }
    }
  }
  return true;
}

export class MiniLog implements Value {
  constructor(
    readonly log: Log,
    public source: Pinned<Source>,
    public prevErrorLoc: Loc,
  ) {}

  logMut(this: Pinned<MiniLog>): Log {
    return this.log;
  }

  prevErrorLocMut(this: Pinned<MiniLog>): Aim<Loc> {
    return new ToPrevErrorLocOfMiniLog(this);
  }

  lexerLogSource(this: Pinned<MiniLog>): Pinned<Source> {
    return this.source;
  }

  start(this: Pinned<MiniLog>): usize {
    return 0;
  }

  static syntaxErr(): ParsersErrorError {
    return { kind: ErrorKind.SyntaxError };
  }
}

export function decodeAutoQuoted(
  source: Pinned<Source>,
  log: Log,
  body: Bytes,
  opts: JSONOptions,
): Pinned<EString> | ThrownParsersErrorError {
  const l = pinned(new MiniLog(log, source, LOC_EMPTY));
  let body2 = body;
  if (opts.ignoreLeadingEscapeSequences && body2.length > 0 && body2[0] === ch("\\")) body2 = cut(body2, 1);
  const buf = pinned(new Buf(body2.length));
  const result = decodeStringEscapes(l, body2, buf, true, MiniLog);
  if (result instanceof ThrownParsersErrorError) return result;
  return EString.init(allocSliceCopy2(buf.bytes()));
}

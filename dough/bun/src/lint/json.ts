"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isAsciiDigit, isAsciiHexDigit, isText } from "../../rust/bytes.ts";
import { orNull, unreachable } from "../../rust/core.ts";
import { parseU16 } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { pinned, roomy } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, rawEquals } from "dough";
import { type ArrayJSON, type EArray, type EObject, type EString, type JsonValue, JsonValueKind, type ObjectJSON } from "../ast/e.ts";
import { DataKind, type Expr } from "../ast/expr.ts";
import { Log, Source } from "../ast/index.ts";
import { storeRefAsPtr, storeRefGet, storeRefGet2 } from "../ast/nodes.ts";
import { indexOf, indexOfCharUsize, withoutUtf8Bom } from "../bun-core/string/immutable.ts";
import { pushCodepointWtf8Joined } from "../bun-core/string/immutable/wtf8-text.ts";
import { ThrownVecU8 } from "../common/records.ts";
import { writeJson } from "./linter/message.ts";
import { numberToString } from "./utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { slice16 } from "../model/ast/e.ts";
import { init, isSafeToRecurse, withAtMost } from "../model/core/util.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { ParsedJson } from "../parsers/json.ts";
import { JSON5Parser, ThrownExternalError } from "../parsers/json5.ts";
import { tomlParse } from "../parsers/toml.ts";
import { CyclicAliases, ThrownYamlParseError, yamlParse } from "../parsers/yaml.ts";
import { type Json, JsonKind, jsonObject } from "../sema/json.ts";
import { DEFAULT_THREAD_STACK_SIZE } from "../threading/thread-pool.ts";

/**
 * Limits how deeply a value from a config file can be nested. Most code that walks a config recurses without checking
 * the stack, with different frame sizes and possibly on another thread. So the code that builds the value only gets a
 * quarter of the smallest stack.
 */
export type NestingLimit = usize;

export function newNestingLimit(): NestingLimit {
  "use inline";
  const smallest = DEFAULT_THREAD_STACK_SIZE;
  return withAtMost(init(), 0 + Math.trunc(smallest / 4));
}

export function nestingLimitHasMore(self: NestingLimit): boolean {
  return isSafeToRecurse(self);
}

/** Returns `null` if `text` isn't JSON. */
export function parse(text: Bytes): Json | null {
  // The parser treats empty input as `{}`.
  if (text.length === 0) return null;
  const source = pinned(Source.initPathString(NOTHING, text));
  const log = Log.init();
  const jsoncDocument = ParsedJson.parseJsoncDocument(source, log);
  const parsed = jsoncDocument instanceof ThrownParsersErrorError ? null : jsoncDocument;
  if (parsed === null) return null;
  const data = parsed.root.data;
  let root: JsonValue;
  switch (data.kind) {
    case DataKind.ENull:
      root = { kind: JsonValueKind.Null };
      break;
    case DataKind.EBoolean:
      root = { kind: JsonValueKind.Boolean, value: data.value };
      break;
    case DataKind.ENumber:
      root = { kind: JsonValueKind.Number, value: data.value };
      break;
    case DataKind.EString:
      root = { kind: JsonValueKind.String, value: storeRefGet<Pinned<EString>>(data.value).data };
      break;
    case DataKind.EArrayJSON:
      root = { kind: JsonValueKind.Array, value: data.value };
      break;
    case DataKind.EObjectJSON:
      root = { kind: JsonValueKind.Object, value: data.value };
      break;
    default:
      return null;
  }
  // The parser warns about a duplicate key.
  return convert(root, newNestingLimit(), log.warnings > 0);
}

/** Returns `null` if the value is nested too deeply. */
function convert(value: JsonValue, room: NestingLimit, hasDuplicateKeys: boolean): Json | null {
  if (!nestingLimitHasMore(room)) return null;
  let json: Json;
  switch (value.kind) {
    case JsonValueKind.Null:
      json = { kind: JsonKind.Null };
      break;
    case JsonValueKind.Boolean:
      json = { kind: JsonKind.Bool, value: value.value };
      break;
    case JsonValueKind.Number:
      json = { kind: JsonKind.Number, value: value.value };
      break;
    case JsonValueKind.String:
      json = { kind: JsonKind.String, value: pinned(Buf.of(value.value)) };
      break;
    case JsonValueKind.Array: {
      const it = value.value;
      const items = pinned(roomy<Json>(storeRefGet2(it).items().length));
      for (const item of storeRefGet2<ArrayJSON>(it).items()) {
        const json = convert(item, room, hasDuplicateKeys);
        if (json === null) return null;
        items.push(json);
      }
      json = { kind: JsonKind.Array, value: items };
      break;
    }
    case JsonValueKind.Object: {
      const it = value.value;
      const entries = pinned(roomy<[Pinned<Buf>, Json]>(storeRefGet2(it).properties().length));
      for (const item of storeRefGet2<ObjectJSON>(it).properties()) {
        const value = convert(item.value, room, hasDuplicateKeys);
        if (value === null) return null;
        entries.push([Buf.of(item.key), value]);
      }
      if (hasDuplicateKeys) json = jsonObject(entries);
      else json = { kind: JsonKind.Object, value: entries };
      break;
    }
  }
  return json;
}

/** Returns the end of the string that starts at `start`, if serde_json accepts it. */
function endOfStrictString(text: Bytes, start: usize): usize | null {
  let at: usize = start + 1;
  for (;;) {
    const at2 = at;
    if (at2 >= text.length) return null;
    const at3 = at + 1;
    const c = text[at2];
    if (c === ch('"')) return at + 1;
    if (
      c === ch("\\") &&
      at3 < text.length &&
      (text[at3] === ch('"') ||
        text[at3] === ch("\\") ||
        text[at3] === ch("/") ||
        text[at3] === ch("b") ||
        text[at3] === ch("f") ||
        text[at3] === ch("n") ||
        text[at3] === ch("r") ||
        text[at3] === ch("t"))
    ) {
      at += 2;
    } else if (c === ch("\\") && at3 < text.length && text[at3] === ch("u")) {
      const f = (at: usize): u16 | null => {
        const to = at + 4;
        if (!(at <= to && to <= text.length)) return null;
        const bytes = cut(text, at, to);
        if (!isUtf8(bytes)) return null;
        const digits = latin1(bytes);
        const isHex = allFrom(0, digits.length, i => isAsciiHexDigit(digits.charCodeAt(i)));
        const u162 = parseU16(digits, 16);
        return u162 !== null && isHex ? u162 : null;
      };
      const x = f(at + 2);
      if (x === null) return null;
      if (x >= 55296 && x <= 56319) {
        const from = at + 6;
        const to = at + 8;
        let isPair: boolean = from <= to && to <= text.length && isText(cut(text, from, to), "\\u");
        if (isPair) {
          const f2 = (at: usize): u16 | null => {
            const to = at + 4;
            if (!(at <= to && to <= text.length)) return null;
            const bytes = cut(text, at, to);
            if (!isUtf8(bytes)) return null;
            const digits = latin1(bytes);
            const isHex = allFrom(0, digits.length, i => isAsciiHexDigit(digits.charCodeAt(i)));
            const u162 = parseU16(digits, 16);
            return u162 !== null && isHex ? u162 : null;
          };
          const x = f2(at + 8);
          if (x === null) return null;
          isPair = x >= 56320 && x <= 57343;
        }
        if (!isPair) return null;
        at += 12;
      } else {
        if (x >= 56320 && x <= 57343) return null;
        at += 6;
      }
    } else {
      if (c === ch("\\") || c <= 31) return null;
      at++;
    }
  }
}

/** Returns the end of the number that starts at `start`, if it's valid JSON. `01`, `1.`, `.5` and `0x10` aren't. */
function endOfStrictNumber(text: Bytes, start: usize): usize | null {
  const first = start + bitOf(text[start] === ch("-"));
  if (first >= text.length) return null;
  const c = text[first];
  let x: usize;
  if (c === ch("0")) {
    x = first + 1;
  } else {
    let count = 0;
    for (let i = first; i < text.length; i++) {
      if (!isAsciiDigit(text[i])) break;
      count++;
    }
    if (count <= 0) return null;
    x = first + count;
  }
  let at: usize = x;
  const at2 = at;
  if (at2 < text.length && text[at2] === ch(".")) {
    const at3 = at + 1;
    let count = 0;
    for (let i = at3; i < text.length; i++) {
      if (!isAsciiDigit(text[i])) break;
      count++;
    }
    if (count <= 0) return null;
    at = at3 + count;
  }
  if (at < text.length && (text[at] === 101 || text[at] === 69)) {
    const at2 = at + 1;
    const at4 = at + 1 + bitOf(at2 < text.length && (text[at2] === 43 || text[at2] === 45));
    let count = 0;
    for (let i = at4; i < text.length; i++) {
      if (!isAsciiDigit(text[i])) break;
      count++;
    }
    if (count <= 0) return null;
    at = at4 + count;
  }
  return !(at < text.length && isAsciiAlphanumeric(text[at])) ? at : null;
}

/**
 * `parse` for an `.oxlintrc.json`. oxlint strips the comments, including ones that start with `#`, and passes the
 * rest to serde_json. serde_json rejects the JavaScript syntax that Bun's parser accepts: `'a'`, `0x10`, `"\x61"`, a
 * byte order mark.
 */
export function parseLikeOxlint(text: Bytes): Json | null {
  let cleaned: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: text };
  let from: usize = 0;
  for (;;) {
    if (from >= text.length) break;
    const byte = text[from];
    const at3 = from + 1;
    let x: usize;
    switch (byte) {
      case ch('"'): {
        const end = endOfStrictString(text, from);
        if (end === null) return null;
        x = end;
        break;
      }
      case ch("-"):
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"): {
        const end = endOfStrictNumber(text, from);
        if (end === null) return null;
        x = end;
        break;
      }
      case ch("#"): {
        const index = indexOfCharUsize(cut(text, from), 10);
        const end = index !== null ? from + index : text.length;
        if (cleaned.kind === CowKind.Borrowed) {
          cleaned = { kind: CowKind.Owned, value: pinned(Buf.of(cleaned.value)) } as Cow<Bytes, Pinned<Buf>>;
        }
        if (cleaned.kind === CowKind.Borrowed) unreachable();
        const it = cleaned.value;
        it.room.fill(ch(" "), from, end);
        x = end;
        break;
      }
      case ch("/"):
        if (at3 < text.length && text[at3] === ch("/")) {
          const index = indexOfCharUsize(cut(text, from), 10);
          x = index !== null ? from + index : text.length;
          break;
        }
        if (at3 < text.length && text[at3] === ch("*")) {
          const x2 = from + 4;
          const x3 = indexOf(cut(text, from + 2), letters("*/"));
          if (x3 === null) return null;
          x = x2 + x3;
          break;
        }
        return null;
      case ch(" "):
      case 9:
      case 10:
      case 13:
      case ch("{"):
      case ch("}"):
      case ch("["):
      case ch("]"):
      case ch(":"):
      case ch(","):
        // `true`, `false`, `null`
        x = from + 1;
        break;
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
        x = from + 1;
        break;
      default:
        return null;
    }
    from = x;
  }
  return parse(cowDeref_U8s(cleaned));
}

export const enum Notation {
  Json5,
  Toml,
  Yaml,
}

/**
 * Parses `text` as `notation` and returns the value as `JSON.stringify` would write it. A non-finite number is `null`,
 * and a TOML date is a string with its source text. A YAML file with no document is `null`, and one with several is an
 * array. A repeated key appears once, at its first position, with its last value. `Err` holds the syntax error's
 * message.
 */
export function parseAs(notation: Notation, text: Bytes): Json {
  let result: Json | null;
  try {
    result = withParsed(notation, text, fromParsed);
  } catch (e) {
    if (!(e instanceof ThrownJsonSyntaxError)) throw e;
    throw new ThrownVecU8(e.error.message);
  }
  if (result === null) throw new ThrownVecU8(Buf.ofText("This file is nested too deeply"));
  return result;
}

/** A syntax error and its position. Lines and columns start at 1. */
class SyntaxError implements Value {
  constructor(
    readonly message: Pinned<Buf>,
    readonly line: i32,
    readonly column: i32,
  ) {}
}

/**
 * Parses `text` as `notation` with Bun's parser and calls `read` with the value, whose nodes carry their positions in
 * `text`. The value doesn't outlive the call. `Err` describes the syntax error.
 */
export function withParsed<T>(notation: Notation, text: Bytes, read: (a: Expr) => T): T {
  const text2 = withoutUtf8Bom(text);
  const source = pinned(Source.initPathString(NOTHING, text2));
  const log = Log.init();
  let root: Expr | null;
  switch (notation) {
    case Notation.Json5: {
      const parse2 = JSON5Parser.parse(source, log);
      if (parse2 instanceof ThrownExternalError) root = null;
      else root = parse2;
      break;
    }
    case Notation.Toml: {
      const sourceParse = tomlParse(source, log, false);
      if (sourceParse instanceof ThrownParsersErrorError) root = null;
      else root = sourceParse;
      break;
    }
    default:
      root = orNull(() => yamlParse(source, log, CyclicAliases.Reject), ThrownYamlParseError);
      break;
  }
  if (root === null) {
    const first = log.msgs.length > 0 ? log.msgs.room[0].data : null;
    const errorLocation = first !== null ? first.location : null;
    throw new ThrownJsonSyntaxError(
      new SyntaxError(
        first !== null ? Buf.of(cowDeref_U8s(first.text)) : Buf.ofText("Syntax error"),
        errorLocation !== null ? errorLocation.line : 1,
        errorLocation !== null ? errorLocation.column : 1,
      ),
    );
  }
  return read(root);
}

/**
 * Converts a value from one of Bun's parsers, or part of one, the way `parseAs` does. Returns `null` if it's nested
 * too deeply.
 */
export function fromParsed(expr: Expr): Json | null {
  return fromExpr(expr, newNestingLimit());
}

function fromExpr(expr: Expr, room: NestingLimit): Json | null {
  if (!nestingLimitHasMore(room)) return null;
  const data = expr.data;
  switch (data.kind) {
    case DataKind.EBoolean:
      return { kind: JsonKind.Bool, value: data.value };
    case DataKind.ENumber: {
      const it = data.value;
      if (rawEquals(it, it)) {
        // Infinity stays a number: YAML's `.inf`, TOML's `inf`, JSON5's `Infinity`. NaN becomes `null`, as in
        // `JSON.stringify`.
        return { kind: JsonKind.Number, value: it };
      }
      break;
    }
    case DataKind.EString: {
      const it = data.value;
      if (storeRefAsPtr<Pinned<EString>>(it)!.isUtf16) {
        const all = slice16(storeRefAsPtr<Pinned<EString>>(it)!);
        const text = pinned(new Buf());
        for (const item of all) pushCodepointWtf8Joined(text, item);
        return { kind: JsonKind.String, value: text };
      }
      return { kind: JsonKind.String, value: pinned(Buf.of(storeRefAsPtr<Pinned<EString>>(data.value)!.slice8())) };
    }
    case DataKind.EArray: {
      const it = data.value;
      const items = pinned(roomy<Json>(storeRefAsPtr<EArray>(it)!.slice().length));
      for (const item of storeRefAsPtr<EArray>(it)!.slice()) {
        const expr = fromExpr(item, room);
        if (expr === null) return null;
        items.push(expr);
      }
      return { kind: JsonKind.Array, value: items };
    }
    case DataKind.EObject: {
      const it = data.value;
      const entries = pinned(roomy<[Pinned<Buf>, Json]>(storeRefAsPtr<EObject>(it)!.properties.length));
      for (const property of storeRefAsPtr<EObject>(it)!.properties.all()) {
        const { key, value } = property;
        if (!(key !== null && value !== null)) continue;
        // `String(key)`, except that a key that's an array or an object is written as JSON.
        const expr = fromExpr(key, room);
        if (expr === null) return null;
        let key2: Pinned<Buf>;
        if (expr.kind === JsonKind.String) {
          const key = expr.value;
          key2 = pinned(key.taken());
        } else if (expr.kind === JsonKind.Number) {
          key2 = numberToString(expr.value);
        } else {
          const text = pinned(new Buf());
          writeJson(text, expr);
          key2 = text;
        }
        const json = fromExpr(value, room);
        if (json === null) return null;
        entries.push([key2, json]);
      }
      return jsonObject(entries);
    }
  }
  return { kind: JsonKind.Null };
}

export class ThrownJsonSyntaxError {
  constructor(readonly error: SyntaxError) {}
}

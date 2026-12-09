"use on demand";
"use among threads";
import { Buf, stripSuffix, twoBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, kept, lower, storeWtf8 } from "../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { fromU32, toDigit } from "../../rust/integers.ts";
import { allFrom, anyFrom } from "../../rust/lists.ts";
import { type Aim, ToPlace, ToRef, aim, aimed, oneOf } from "../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../rust/records.ts";
import { Vec, isSameList, mappedList, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { ch, latin1, letters, rawEquals } from "dough";
import { FormatDouble } from "../bun-core/fmt.ts";
import { charAndSize, peekUnicodeEscape } from "../bun-core/string/index.ts";
import { OfBuf, OfBytes2, OfBytes4 } from "../common/manuals.ts";
import { INIT_TABLE } from "../common/tables.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import "../model/rustc-hash.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry, entryOrInsertWith } from "../model/std/collections/hash/map.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import { Interner } from "./atom.ts";
import { Spans, skipTrivia, skipTriviaBack } from "./check/spans.ts";
import { type Declaration, declarationElement, declarationName, declarationValueTypeName } from "./config-options.ts";
import {
  DIAGNOSTIC_NO_LENGTH,
  Diagnostic,
  DiagnosticKind,
  type ExprId,
  ExprKindTag,
  IdList,
  OfExprId,
  type PropId,
  PropKind,
  Span,
  StmtKindTag,
  UnOp,
  exprIdFrom,
  isBigintLiteralAt,
  isParenthesized,
  isPrivateNameAt,
  propIdFrom,
  propKeyName,
  startOf,
  stmtIdFrom,
} from "./hir.ts";
import type { FileInInArena } from "./node.ts";
import { type DynHost, ParseOptions } from "./resolve.ts";
import { type Session } from "./session.ts";

export function equalsJson(json: Json, json2: Json): boolean {
  switch (json.kind) {
    case JsonKind.Null:
      return json2.kind === JsonKind.Null;
    case JsonKind.Bool:
      return json2.kind === JsonKind.Bool && json.value === json2.value;
    case JsonKind.Number:
      return json2.kind === JsonKind.Number && json.value === json2.value;
    case JsonKind.String:
      return json2.kind === JsonKind.String && isSame(json.value.bytes(), json2.value.bytes());
    case JsonKind.Array:
      return json2.kind === JsonKind.Array && isSameList(json.value.all(), json2.value.all(), (x, y) => jsonEq(x, y));
    case JsonKind.Object:
      return (
        json2.kind === JsonKind.Object &&
        isSameList(json.value.all(), json2.value.all(), (x, y) => {
          const buffer = x[0];
          const buffer2 = y[0];
          return isSame(buffer.bytes(), buffer2.bytes()) && jsonEq(x[1], y[1]);
        })
      );
  }
}

export function getValueOfJson(json: Json): Pinned<Buf> {
  switch (json.kind) {
    case JsonKind.String:
      return json.value;
    default:
      unreachable();
  }
}

export function getValueOfJson_2(jsons: Json): Pinned<Vec<[Pinned<Buf>, Json]>> {
  switch (jsons.kind) {
    case JsonKind.Object:
      return jsons.value;
    default:
      unreachable();
  }
}

export function getValueOfJson_4(jsons: Json): Pinned<Vec<Json>> {
  switch (jsons.kind) {
    case JsonKind.Array:
      return jsons.value;
    default:
      unreachable();
  }
}

/**
 * A value can be nested as deep as memory allows, because `JSON.parse` has no depth limit and rules read files with
 * it. `drop`, `clone` and `==` can't report a stack overflow, so they use an explicit work list instead of recursing.
 */
export const enum JsonKind {
  Null,
  Bool,
  Number,
  String,
  Array,
  /** In source order: the order of `exports` conditions matters. */
  Object,
}
export type Json =
  | { readonly kind: JsonKind.Null }
  | { readonly kind: JsonKind.Bool; readonly value: boolean }
  | { readonly kind: JsonKind.Number; readonly value: number }
  | { readonly kind: JsonKind.String; readonly value: Pinned<Buf> }
  | { readonly kind: JsonKind.Array; readonly value: Pinned<Vec<Json>> }
  | { readonly kind: JsonKind.Object; readonly value: Pinned<Vec<[Pinned<Buf>, Json]>> };

function jsonHasChildren(self: Json): boolean {
  "use inline";
  if (self.kind === JsonKind.Array) return self.value.length !== 0;
  if (self.kind === JsonKind.Object) {
    const entries = self.value;
    return entries.length !== 0;
  }
  return false;
}

/** Copies `self` one level deep. An array's elements and an object's values are `null` in the copy. */
function jsonCloneOneLevel(self: Json): Json {
  switch (self.kind) {
    case JsonKind.Null:
      return { kind: JsonKind.Null };
    case JsonKind.Bool:
      return { kind: JsonKind.Bool, value: self.value };
    case JsonKind.Number:
      return { kind: JsonKind.Number, value: self.value };
    case JsonKind.String:
      return { kind: JsonKind.String, value: pinned(self.value.clone()) };
    case JsonKind.Array:
      return { kind: JsonKind.Array, value: mappedList<Json, Json>(self.value.all(), item => ({ kind: JsonKind.Null })) };
    case JsonKind.Object: {
      const entries = self.value;
      const all = entries.all();
      const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
      vec.reserve(all.length);
      for (const item of all) vec.push([item[0].clone(), { kind: JsonKind.Null }]);
      return { kind: JsonKind.Object, value: vec };
    }
  }
}

/** True if `self` and `other` are equal, assuming their array elements and object values are. */
function jsonEqOneLevel(self: Json, other: Json): boolean {
  switch (self.kind) {
    case JsonKind.Null:
      return other.kind === JsonKind.Null;
    case JsonKind.Bool:
      return other.kind === JsonKind.Bool && self.value === other.value;
    case JsonKind.Number:
      return other.kind === JsonKind.Number && self.value === other.value;
    case JsonKind.String:
      if (other.kind === JsonKind.String) {
        const a = self.value;
        const b = other.value;
        return isSame(a.bytes(), b.bytes());
      }
      break;
    case JsonKind.Array:
      if (other.kind === JsonKind.Array) {
        const a = self.value;
        const b = other.value;
        return a.length === b.length;
      }
      break;
    case JsonKind.Object:
      if (other.kind === JsonKind.Object) {
        const a = self.value;
        const b = other.value;
        if (a.length !== b.length) return false;
        const all = a.all();
        const bufs = b.all();
        const count = Math.min(all.length, bufs.length);
        return allFrom(0, count, i => isSame(all[i][0].bytes(), bufs[i][0].bytes()));
      }
      break;
  }
  return false;
}

export function jsonClone(self: Json): Json {
  const copy_: Gc<Ref<Json>> = new Ref<Json>(jsonCloneOneLevel(self));
  if (!jsonHasChildren(self)) return copy_.value;
  const unfinished = pinned(vecOf<[Json, Aim<Json>]>([[self, new ToRef<Json>(copy_)]]));
  while (unfinished.length > 0) {
    const json = unfinished.pop();
    const [from, to] = json;
    const array = jsonAsArray(from);
    const items: Lasting<Json[]> = array !== null ? array : [];
    const bufs = jsonAsObject(from);
    const entries: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const toAimed = aimed<Json>(to);
    let items2: Lasting<Json[]>;
    let entries2: Lasting<[Pinned<Buf>, Json][]>;
    if (toAimed.kind === JsonKind.Array) {
      items2 = toAimed.value.all();
      entries2 = [];
    } else if (toAimed.kind === JsonKind.Object) {
      const entries = toAimed.value;
      items2 = [];
      entries2 = entries.all();
    } else {
      items2 = [];
      entries2 = [];
    }
    const entries22 = entries2;
    const count = items.length;
    const count2 = count + entries.length;
    const all = pinned(new Vec<Aim<Json>>());
    for (let i = 0; i < items2.length; i++) all.push(oneOf(items2, i));
    for (let i = 0; i < entries22.length; i++) {
      all.push(
        new ToPlace<Json>(
          () => entries22[i][1],
          json => {
            entries22[i] = [entries22[i][0], json];
          },
        ),
      );
    }
    const jsons = all.all();
    const count3 = Math.min(count2, jsons.length);
    for (let i = 0; i < count3; i++) {
      const from2: Json = i < count ? items[i] : entries[i - count][1];
      const to = jsons[i];
      aim<Json>(to, jsonCloneOneLevel(from2));
      if (jsonHasChildren(from2)) unfinished.push([from2, to]);
    }
  }
  return copy_.value;
}

export function jsonEq(self: Json, other: Json): boolean {
  if (!jsonEqOneLevel(self, other)) return false;
  if (!jsonHasChildren(self)) return true;
  const unfinished = pinned(vecOf<[Json, Json]>([[self, other]]));
  while (unfinished.length > 0) {
    const [a, b] = unfinished.pop();
    const array = jsonAsArray(a);
    const items: Lasting<Json[]> = array !== null ? array : [];
    const bufs = jsonAsObject(a);
    const entries: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const jsons = jsonAsArray(b);
    const items2: Lasting<Json[]> = jsons !== null ? jsons : [];
    const object2 = jsonAsObject(b);
    const entries2: Lasting<[Pinned<Buf>, Json][]> = object2 !== null ? object2 : [];
    const count = items.length;
    const count2 = count + entries.length;
    const count3 = items2.length;
    const count4 = count3 + entries2.length;
    const count5 = Math.min(count2, count4);
    for (let i = 0; i < count5; i++) {
      const a: Json = i < count ? items[i] : entries[i - count][1];
      const b: Json = i < count3 ? items2[i] : entries2[i - count3][1];
      if (!jsonEqOneLevel(a, b)) return false;
      if (jsonHasChildren(a)) unfinished.push([a, b]);
    }
  }
  return true;
}

/** `jsonwire.AppendQuote` under `AllowInvalidUTF8`, without `EscapeForHTML` and `EscapeForJS`. */
function appendQuote(out: Pinned<Buf>, text: Bytes): void {
  out.push(ch('"'));
  let at: usize = 0;
  for (;;) {
    if (at >= text.length) break;
    const byte = text[at];
    const size = charAndSize(text, at)[1];
    matched: {
      switch (byte) {
        case ch('"'):
        case ch("\\"):
          out.add(twoBytes(ch("\\"), byte));
          break matched;
        case 8:
          out.addShort(0x625cn, 2);
          break matched;
        case 12:
          out.addShort(0x665cn, 2);
          break matched;
        case 10:
          out.addShort(0x6e5cn, 2);
          break matched;
        case 13:
          out.addShort(0x725cn, 2);
          break matched;
        case 9:
          out.addShort(0x745cn, 2);
          break matched;
      }
      if (byte < 32) {
        const how = Formatter.with(1761607712, 4, null);
        out.addShort(0x755cn, 2);
        out.addText(how.number(byte.toString(16), "0x"));
        break matched;
      }
      if (byte >= 128 && size === 1) {
        // `isInvalidUTF8`
        out.addShort(0xbdbfefn, 3);
        break matched;
      }
      out.add(cut(text, at, at + size));
    }
    at += size;
  }
  out.push(ch('"'));
}

/** `Boolean(value)` */
export function jsonIsTruthy(self: Json): boolean {
  switch (self.kind) {
    case JsonKind.Null:
      return false;
    case JsonKind.Bool:
      return self.value;
    case JsonKind.Number: {
      const value = self.value;
      return value !== 0 && rawEquals(value, value);
    }
    case JsonKind.String:
      return self.value.length !== 0;
    case JsonKind.Array:
    case JsonKind.Object:
      return true;
  }
}

/** `core.StringifyJson` without indentation. */
export function jsonStringify(self: Json, out: Pinned<Buf>): void {
  switch (self.kind) {
    case JsonKind.Null:
      out.addShort(0x6c6c756en, 4);
      return;
    case JsonKind.Bool:
      out.add(self.value ? letters("true") : letters("false"));
      return;
    case JsonKind.Number: {
      const value = self.value;
      // `jsonwire.AppendFloat`
      out.add(FormatDouble.dtoaWithNegativeZero(zeros(124), value));
      return;
    }
    case JsonKind.String:
      appendQuote(out, self.value.bytes());
      return;
    case JsonKind.Array: {
      const items = self.value;
      out.push(ch("["));
      // `convertArrayLiteralExpressionToJson` skips `null` elements.
      const all = items.all();
      let count = 0;
      for (const index of all) {
        if (index.kind === JsonKind.Null) continue;
        const i = count++;
        if (i > 0) out.push(ch(","));
        jsonStringify(index, out);
      }
      out.push(ch("]"));
      return;
    }
    case JsonKind.Object: {
      const properties = self.value;
      out.push(ch("{"));
      const all = properties.all();
      for (let index = 0; index < all.length; index++) {
        const [name, value] = all[index];
        if (index > 0) out.push(ch(","));
        appendQuote(out, name.bytes());
        out.push(ch(":"));
        jsonStringify(value, out);
      }
      out.push(ch("}"));
      return;
    }
  }
}

/**
 * Builds an object from `entries` in source order. A repeated key appears once, at its first position and with its
 * last value, the same as with `JSON.parse` or when assigning each entry to an object in turn. Every parser builds
 * its objects with this, so iterating the entries agrees with `Json.get`.
 */
export function jsonObject(entries: Pinned<Vec<[Pinned<Buf>, Json]>>): Json {
  // Comparing all pairs is faster than hashing for the few keys that most objects have.
  const len = entries.length;
  let hasRepeats: boolean;
  switch (len) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
    case 16: {
      const all = entries.all();
      hasRepeats = anyFrom(0, all.length, i => {
        const entry = all[i];
        return anyFrom(0, i, i2 => isSame(entries.room[i2][0].bytes(), entry[0].bytes()));
      });
      break;
    }
    default: {
      const all = entries.all();
      const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      for (const item of all) set.insert(item[0].bytes());
      hasRepeats = set.all.length < len;
    }
  }
  if (!hasRepeats) return { kind: JsonKind.Object, value: entries };
  const indexByKey = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
  const deduped = pinned(roomy<[Pinned<Buf>, Json]>(entries.length));
  const all = entries.all();
  for (const [key, value] of all) {
    const entry = indexByKey.entry(key);
    if (entry.kind === EntryKind.Occupied) {
      const mapEntry = entry.value;
      const at = mapEntry.rows.values.room[mapEntry.at];
      deduped.room[at] = [deduped.room[at][0], value];
    } else {
      const mapEntry = entry.value;
      deduped.push([mapEntry.key.clone(), value]);
      mapEntry.rows.add(mapEntry.hash, mapEntry.key, deduped.length - 1);
    }
  }
  return { kind: JsonKind.Object, value: deduped };
}

/** If a key is repeated the last entry wins, as with `JSON.parse`. */
export function jsonGet(self: Json, key: Bytes): Json | null {
  if (self.kind === JsonKind.Object) {
    const entries = self.value;
    const all = entries.all();
    let found: [Pinned<Buf>, Json] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item[0].bytes(), key)) {
        found = item;
        break;
      }
    }
    return found !== null ? found[1] : null;
  }
  return null;
}

export function jsonAsStr(self: Json): Bytes | null {
  "use inline";
  if (self.kind === JsonKind.String) return self.value.bytes();
  return null;
}

export function jsonAsBool(self: Json): boolean | null {
  "use inline";
  if (self.kind === JsonKind.Bool) return self.value;
  return null;
}

export function jsonAsArray(self: Json): Lasting<Json[]> | null {
  "use inline";
  if (self.kind === JsonKind.Array) return self.value.all();
  return null;
}

export function jsonAsObject(self: Json): Lasting<[Pinned<Buf>, Json][]> | null {
  "use inline";
  if (self.kind === JsonKind.Object) return self.value.all();
  return null;
}

/** A type that implements `Drop` can't be destructured by value, so these three move the contents out instead. */
export function jsonIntoString(self: Json): Pinned<Buf> | null {
  "use inline";
  if (self.kind === JsonKind.String) return pinned(self.value.taken());
  return null;
}

export function jsonIntoArray(self: Json): Pinned<Vec<Json>> | null {
  "use inline";
  if (self.kind === JsonKind.Array) return pinned(self.value.taken());
  return null;
}

export function jsonIntoObject(self: Json): Pinned<Vec<[Pinned<Buf>, Json]>> | null {
  "use inline";
  if (self.kind === JsonKind.Object) return pinned(self.value.taken());
  return null;
}

/** Returns the expression of a JSON file's single statement. */
function rootExpression(hir: Pinned<FileInInArena>): ExprId | null {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let found: u32 | null = null;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    const kind = hir.stmts[s].kind;
    const exprId = kind.kind === StmtKindTag.ExportAssign ? kind.value : null;
    if (exprId !== null) {
      found = exprId;
      break;
    }
  }
  return found;
}

/** If `e` is `-n` and `n` is a `NumericLiteral`, returns the index of `n` in `File.numbers`. */
function negatedNumericLiteral(hir: Pinned<FileInInArena>, e: ExprId): u32 | null {
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
    const operand = kind.operand;
    if (!isParenthesized(hir, operand)) {
      const kind = hir.exprs[operand].kind;
      if (kind.kind === ExprKindTag.Number) return kind.value;
      return null;
    }
  }
  return null;
}

/**
 * A work item of a function that visits a JSON text's values in source order. Items sit on an explicit stack, next one
 * last. The original recurses instead, on Go's growable stack.
 */
const enum PendingKind {
  Value,
  /** A property of an object literal. */
  Property,
}
type Pending =
  { readonly kind: PendingKind.Value; readonly value: ExprId } | { readonly kind: PendingKind.Property; readonly value: PropId };

/**
 * The last step of `parseJSONText` for the file `hir` with source `text`: adds `validateJsonValue`'s errors as parse
 * diagnostics.
 */
export function validateJson(hir: Pinned<FileInInArena>, text: Bytes): void {
  const jsonErrors = pinned(new Vec<[u32, u32, u32]>());
  const root = rootExpression(hir);
  if (root !== null && !hir.hasErrors) validateJsonValue(new Spans(hir, text), root, jsonErrors);
  hir.hasParseDiagnostics ||= jsonErrors.length !== 0;
  const diagnostics = hir.diagnostics;
  if (diagnostics.kind === CowKind.Borrowed) {
    const it = diagnostics.value;
    hir.diagnostics = {
      kind: CowKind.Owned,
      value: pinned(recordsOver(recordsMade(it.length, i => pinned(it[i].clone())))),
    } as Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>;
  }
  const x = hir.diagnostics;
  if (x.kind === CowKind.Borrowed) unreachable();
  const it = x.value;
  const all = jsonErrors.all();
  for (const [start, code, end] of all) {
    // Only a missing node ends at offset 0.
    const end2 = end === 0 ? DIAGNOSTIC_NO_LENGTH : end;
    it.push(Diagnostic.new(DiagnosticKind.Parse, [start, end2], code, []));
  }
}

/** `validateJsonValue`, `validateJsonObjectLiteral` */
function validateJsonValue(spans: Spans, root: ExprId, jsonErrors: Pinned<Vec<[u32, u32, u32]>>): void {
  const hir = spans.hir;
  const pending = pinned(vecOf<Pending>([{ kind: PendingKind.Value, value: root }]));
  while (pending.length > 0) {
    const next = pending.pop();
    let e: ExprId;
    if (next.kind === PendingKind.Value) {
      e = next.value;
    } else {
      const p = next.value;
      const prop = hir.props[p];
      if (prop.kind !== PropKind.Init) {
        jsonErrors.push([prop.start, 1136, spans.prop(p) >>> 0]);
        continue;
      }
      const at = prop.pos;
      if (!(at < spans.text.length && spans.text[at] === ch('"'))) {
        // `getErrorSpanForNode`: a missing name's position is before the trivia.
        const start = skipTrivia(spans.text, prop.pos) >>> 0;
        jsonErrors.push([start, 1327, spans.propName(p) >>> 0]);
      }
      e = prop.value;
    }
    const start = startOf(hir, e);
    const kind = hir.exprs[e].kind;
    let code: u32;
    matched: {
      if (isParenthesized(hir, e)) {
        code = 1328;
        break matched;
      }
      switch (kind.kind) {
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Null:
        case ExprKindTag.Number:
          continue;
        case ExprKindTag.String:
          if (start < spans.text.length && spans.text[start] === ch('"')) continue;
          if (!(start < spans.text.length && spans.text[start] === ch("`"))) {
            code = 1327;
            break matched;
          }
          break;
        case ExprKindTag.Unary:
          if (negatedNumericLiteral(hir, e) !== null) continue;
          break;
        case ExprKindTag.Array: {
          const range: [usize, usize] = kind.value.range();
          const all: Lasting<u32[]> = hir.ids;
          const [from, to] = range;
          for (let i = to - 1; i >= from; i--) {
            pending.push({ kind: PendingKind.Value, value: exprIdFrom(all[i]) });
          }
          continue;
        }
        case ExprKindTag.Object: {
          const props = kind.value;
          const from = props.start;
          const end = (props.start + props.len) >>> 0;
          for (let i = end - 1; i >= from; i--) {
            pending.push({ kind: PendingKind.Property, value: propIdFrom(i) });
          }
          continue;
        }
      }
      code = 1328;
    }
    jsonErrors.push([start, code, spans.expr(e) >>> 0]);
  }
}

/** `tokenValue` of the private identifier `text`: `scanIdentifierParts` decodes the escapes. */
function privateIdentifierTokenValue(text: Bytes): Buf {
  const value = pinned(new Buf(text.length));
  let at: usize = 0;
  for (;;) {
    if (at >= text.length) break;
    const byte = text[at];
    const escape = byte === ch("\\") ? peekUnicodeEscape(text, at) : null;
    let x: [u32, usize] | null;
    if (escape !== null) {
      const f = ([ch_, size]: [i32, usize]): [u32, usize] | null => {
        const fromU322 = fromU32(ch_ >>> 0);
        if (fromU322 === null) return null;
        return [fromU322, size];
      };
      x = f(escape);
    } else {
      x = null;
    }
    if (x !== null) {
      const [ch_, size] = x;
      const room = zeros(4);
      const length = storeWtf8(room, ch_);
      value.addText(latin1(room.subarray(0, length)));
      at += size;
    } else {
      value.push(byte);
      at++;
    }
  }
  return value.moved();
}

/** `jsnum.ParsePseudoBigInt`: returns the base-10 digits of the bigint literal `text`. */
function parsePseudoBigInt(text: Bytes): Buf {
  const text2 = stripSuffix(text, "n") ?? text;
  let radix: u32;
  let digits: Bytes;
  if (1 < text2.length && (text2[1] === ch("b") || text2[1] === ch("B"))) {
    radix = 2;
    digits = cut(text2, 2);
  } else if (1 < text2.length && (text2[1] === ch("o") || text2[1] === ch("O"))) {
    radix = 8;
    digits = cut(text2, 2);
  } else if (1 < text2.length && (text2[1] === ch("x") || text2[1] === ch("X"))) {
    radix = 16;
    digits = cut(text2, 2);
  } else {
    radix = 10;
    digits = text2;
  }
  const decimal = pinned(Buf.of(INIT_TABLE));
  // Least significant digit first.
  for (const digit of digits) {
    let carry: u32 = toDigit(digit, radix) ?? 0;
    for (let i = 0; i < decimal.length; i++) {
      const value = ((Math.imul(decimal.room[i], radix) >>> 0) + carry) >>> 0;
      decimal.room[i] = value % 10;
      carry = Math.trunc(value / 10);
    }
    while (carry > 0) {
      decimal.push(carry % 10);
      carry = Math.trunc(carry / 10);
    }
  }
  const all = pinned(new Buf());
  all.reserve(decimal.length);
  for (let i = decimal.length - 1; i >= 0; i--) {
    all.push((decimal.room[i] + ch("0")) & 255);
  }
  return all.moved();
}

/** `tokenValue` of the bigint literal `text`: `scanHexDigits`, `scanBigIntSuffix`. */
export function bigintTokenValue(text: Bytes): Buf {
  const value = pinned(new Buf());
  for (const item of text) {
    if (item === ch("_")) continue;
    value.push(lower(item));
  }
  // `Scan`: for a radix prefix without digits, the digit is 0.
  if (
    value.length === 3 &&
    value.room[0] === ch("0") &&
    (value.room[1] === ch("x") || value.room[1] === ch("b") || value.room[1] === ch("o")) &&
    value.room[2] === ch("n")
  )
    value.insert(2, ch("0"));
  if (!(1 < value.length && (value.room[1] === 98 || value.room[1] === 111))) return value.moved();
  const decimal = pinned(parsePseudoBigInt(value.bytes()));
  decimal.push(ch("n"));
  return decimal.moved();
}

/** `TsConfigSourceFile` */
export class TsConfigSourceFile implements Value {
  constructor(
    readonly hir: Inline<Pinned<FileInInArena>>,
    readonly atoms: Pinned<Interner>,
    /**
     * `convertConfigFileToObject`: the object that gets converted. `None` if the root is neither an object nor an
     * array that contains one.
     */
    readonly root: ExprId | null,
    /**
     * Caches the first property with each name, for every large object that `property` has searched. `property` is
     * called once per entry of `paths`, and there can be thousands.
     */
    readonly firstWithName: Inline<Pinned<HashMap<ExprId, Pinned<HashMap<Bytes, PropId, typeof OfBytes2>>, typeof OfExprId>>>,
  ) {}

  /** `NewTsconfigSourceFileFromFilePath`. Returns `None` if the parser failed. */
  static parse(host: DynHost, session: Pinned<Session>, text: Cow<Bytes, Pinned<Buf>>): Pinned<TsConfigSourceFile> | null {
    const atoms = Interner.newIn(session);
    const hir = host.parse(letters("/tsconfig.json"), cowDeref_U8s(text), atoms, ParseOptions.default());
    hir.text = text;
    const root2 = rootExpression(hir);
    if (!(root2 !== null && !hir.hasErrors)) return null;
    const kind = hir.exprs[root2].kind;
    let root: ExprId | null;
    if (kind.kind === ExprKindTag.Array) {
      const range = kind.value.range();
      const all = hir.ids;
      const [from, to] = range;
      let found: u32 | null = null;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        if (hir.exprs[item].kind.kind === ExprKindTag.Object && !isParenthesized(hir, item)) {
          found = item;
          break;
        }
      }
      root = found;
    } else {
      root = hir.exprs[root2].kind.kind === ExprKindTag.Object && !isParenthesized(hir, root2) ? root2 : null;
    }
    return new TsConfigSourceFile(hir.moved(), atoms, root, /* firstWithName */ HashMap.default2(OfExprId));
  }

  /** `Loc` of one of `diagnostics`, or of its related information. */
  diagnosticSpan(this: Pinned<TsConfigSourceFile>, d: Pinned<Diagnostic>): [u32, u32] {
    const end = Spans.of(this.hir).diagnosticEnd(d.start, d.end);
    return [d.start, end];
  }

  /** `TryGetTextOfPropertyName` for the name of `p`. */
  tryGetTextOfPropertyName(this: Pinned<TsConfigSourceFile>, p: PropId): Bytes | null {
    const hir = this.hir;
    const prop = this.hir.props[p];
    const name = propKeyName(prop.key);
    if (name !== null) return this.atoms.bytes(name);
    // A private identifier or a bigint literal doesn't declare anything, so the key doesn't have its text.
    const all = cowDeref_U8s(hir.text);
    const to = Spans.of(hir).propName(p);
    if (!(prop.pos <= to && to <= all.length)) return null;
    const sourceText = cut(all, prop.pos, to);
    let tokenValue: Pinned<Buf>;
    if (isPrivateNameAt(hir, prop.pos)) {
      tokenValue = privateIdentifierTokenValue(sourceText);
    } else if (isBigintLiteralAt(hir, prop.pos)) {
      tokenValue = bigintTokenValue(sourceText);
    } else {
      return null;
    }
    return this.atoms.bytes(this.atoms.intern(tokenValue.bytes()));
  }

  /**
   * `getTsConfigObjectLiteralExpression`: returns `root` if it's the first statement's expression itself. Errors
   * reported after the conversion look up their nodes from here.
   */
  objectLiteralExpression(this: Pinned<TsConfigSourceFile>): ExprId | null {
    "use inline";
    const root = this.root;
    return root !== null && rootExpression(this.hir) === root ? root : null;
  }

  /**
   * `ForEachPropertyAssignment`: returns the first property of `object` named `key` or `key2`. An empty `key2` is
   * matched like any other name.
   */
  property(this: Pinned<TsConfigSourceFile>, object: ExprId, key: Bytes, key2: Bytes | null): PropId | null {
    const kind = this.hir.exprs[object].kind;
    if (!(kind.kind === ExprKindTag.Object && !isParenthesized(this.hir, object))) {
      return null;
    }
    const props = kind.value;
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    if (props.len > 32) {
      const firstWithName = this.firstWithName;
      const entry: Entry<
        ExprId,
        Pinned<HashMap<Bytes, PropId, typeof OfBytes2>>,
        VacantEntry<ExprId, Pinned<HashMap<Bytes, PropId, typeof OfBytes2>>>
      > = firstWithName.entry(object);
      let hashMap: Pinned<HashMap<Bytes, PropId, typeof OfBytes2>>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        hashMap = it.rows.values.room[it.at];
      } else {
        const it = entry.value;
        const byName = pinned(HashMap.default2<Bytes, PropId, typeof OfBytes2>(OfBytes2));
        for (let i = from; i < end; i++) {
          const p = propIdFrom(i);
          if (this.hir.props[p].kind !== PropKind.Init) continue;
          const propName = this.tryGetTextOfPropertyName(p);
          if (propName !== null) {
            entryOrInsertWith<Bytes, PropId>(byName.entry(kept(propName)), () => p);
          }
        }
        hashMap = it.insert(byName);
      }
      const byName = hashMap;
      const all: Lasting<(Bytes | null)[]> = [key, key2];
      let best: u32 | null = null;
      let top: usize | null = null;
      for (const item of all) {
        if (item === null) continue;
        const value = byName.lookUp(item);
        if (value === undefined) continue;
        if (top === null || orderOf(value, top) < 0) {
          best = value;
          top = value;
        }
      }
      return best;
    }
    let found: u32 | null = null;
    for (let i = from; i < end; i++) {
      const p = propIdFrom(i);
      if (this.hir.props[p].kind !== PropKind.Init) continue;
      const propName = this.tryGetTextOfPropertyName(p);
      if (propName !== null && (isSame(propName, key) || (key2 !== null && isSame(key2, propName)))) {
        found = p;
        break;
      }
    }
    return found;
  }

  initializer(this: Pinned<TsConfigSourceFile>, p: PropId): ExprId {
    return this.hir.props[p].value;
  }

  /** The span of `p`'s name. */
  nameSpan(this: Pinned<TsConfigSourceFile>, p: PropId): [u32, u32] {
    return [this.hir.props[p].pos, Spans.of(this.hir).propName(p) >>> 0];
  }

  span(this: Pinned<TsConfigSourceFile>, e: ExprId): [u32, u32] {
    return [startOf(this.hir, e), Spans.of(this.hir).expr(e) >>> 0];
  }

  /** `Loc`: starts at the end of the previous token. */
  loc(this: Pinned<TsConfigSourceFile>, start: u32, end: usize): [u32, u32] {
    "use inline";
    const pos = skipTriviaBack(cowDeref_U8s(this.hir.text), start);
    return [pos >>> 0, end >>> 0];
  }

  /** `KindNoSubstitutionTemplateLiteral` */
  isTemplate(this: Pinned<TsConfigSourceFile>, e: ExprId): boolean {
    const all = cowDeref_U8s(this.hir.text);
    const at = startOf(this.hir, e);
    return at < all.length && all[at] === ch("`");
  }

  /**
   * Collects the errors that `convertPropertyValueToJson` reports when it converts `e` for `option`. Each has a
   * code, arguments and a span.
   */
  conversionErrors(
    this: Pinned<TsConfigSourceFile>,
    e: ExprId,
    option: Declaration | null,
    errors: Pinned<Vec<[u32, Pinned<Vec<Pinned<Buf>>>, [u32, u32]]>>,
  ): void {
    const spans = Spans.of(this.hir);
    const hir = this.hir;
    const pending = pinned(vecOf<[Pending, Declaration | null]>([[{ kind: PendingKind.Value, value: e }, option]]));
    // Each item is paired with the option that it, or the object literal containing it, is converted for.
    while (pending.length > 0) {
      const [next, option] = pending.pop();
      let e: u32;
      let option2: Declaration | null;
      if (next.kind === PendingKind.Value) {
        e = next.value;
        option2 = option;
      } else {
        const p = next.value;
        // `convertObjectLiteralExpressionToJson`
        const prop = hir.props[p];
        if (prop.kind !== PropKind.Init) {
          errors.push([1136, new Vec<Pinned<Buf>>(), this.loc(prop.start, spans.prop(p))]);
          continue;
        }
        // `QuestionToken`
        const token = prop.postfixToken;
        if (token !== 0) {
          const all = cowDeref_U8s(hir.text);
          if (token < all.length && all[token] === ch("?")) {
            const loc = this.loc(token, token + 1);
            errors.push([8009, vecOf([Buf.ofText("?")]), loc]);
          }
        }
        const keyText = this.tryGetTextOfPropertyName(p) ?? NOTHING;
        e = prop.value;
        option2 = option !== null ? declarationElement(option, keyText) : null;
      }
      const kind = hir.exprs[e].kind;
      if (!isParenthesized(hir, e)) {
        switch (kind.kind) {
          case ExprKindTag.True:
          case ExprKindTag.False:
          case ExprKindTag.Null:
          case ExprKindTag.Number:
            continue;
          case ExprKindTag.String:
            if (!this.isTemplate(e)) continue;
            break;
          case ExprKindTag.Unary:
            if (negatedNumericLiteral(hir, e) !== null) continue;
            break;
          case ExprKindTag.Array: {
            // `convertArrayLiteralExpressionToJson`
            const range = kind.value.range();
            const all = hir.ids;
            const [from, to] = range;
            for (let i = to - 1; i >= from; i--) pending.push([{ kind: PendingKind.Value, value: exprIdFrom(all[i]) }, option2]);
            continue;
          }
          case ExprKindTag.Object: {
            const props = kind.value;
            const from = props.start;
            const end = (props.start + props.len) >>> 0;
            for (let i = end - 1; i >= from; i--) pending.push([{ kind: PendingKind.Property, value: propIdFrom(i) }, option2]);
            continue;
          }
        }
      }
      let code: u32;
      let args: Pinned<Vec<Pinned<Buf>>>;
      if (option2 !== null) {
        code = 5024;
        args = vecOf([Buf.of(declarationName(option2)), Buf.of(declarationValueTypeName(option2))]);
      } else {
        code = 1328;
        args = new Vec<Pinned<Buf>>();
      }
      const end = spans.expr(e);
      // `createMissingNode`: an empty node at the end of the previous token.
      const loc: [u32, u32] =
        hir.exprs[e].kind.kind === ExprKindTag.Missing && !isParenthesized(hir, e)
          ? [end >>> 0, end >>> 0]
          : this.loc(startOf(hir, e), end);
      errors.push([code, args, loc]);
    }
  }

  /**
   * `convertPropertyValueToJson`. A value that isn't in the expected format becomes `null`. The `null` stays in an
   * array, because `[null]` is a nil slice and `[]` isn't, and readers skip it. A value nested too deep for the
   * stack also becomes `null`, where Go's stack would grow. Only `StringifyJson` reads values nested that deep, and
   * it panics beyond `maxNestingDepth`.
   */
  convertPropertyValueToJson(this: Pinned<TsConfigSourceFile>, e: ExprId): Json {
    const hir = this.hir;
    const kind = hir.exprs[e].kind;
    if (isParenthesized(hir, e) || this.isTemplate(e)) return { kind: JsonKind.Null };
    switch (kind.kind) {
      case ExprKindTag.Array: {
        if (!isSafeToRecurse(init())) return { kind: JsonKind.Null };
        const kind = this.hir.exprs[e].kind;
        const items = kind.kind === ExprKindTag.Array && !isParenthesized(this.hir, e) ? kind.value : IdList.default();
        const range = items.range();
        const all = this.hir.ids;
        const [from, to] = range;
        const vec = pinned(new Vec<Json>());
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(this.convertPropertyValueToJson(exprIdFrom(all[i])));
        return { kind: JsonKind.Array, value: vec };
      }
      case ExprKindTag.Object: {
        if (!isSafeToRecurse(init())) return { kind: JsonKind.Null };
        // `convertObjectLiteralExpressionToJson`
        const kind = this.hir.exprs[e].kind;
        const props = kind.kind === ExprKindTag.Object && !isParenthesized(this.hir, e) ? kind.value : Span.defaultPropId();
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        const entries = pinned(new Vec<[Pinned<Buf>, Json]>());
        for (let i = from; i < end; i++) {
          const item = propIdFrom(i);
          if (this.hir.props[item].kind !== PropKind.Init) continue;
          const f = (p: PropId): [PropId, Bytes] | null => {
            const getTextOfPropertyName = this.tryGetTextOfPropertyName(p);
            if (getTextOfPropertyName === null) return null;
            return [p, getTextOfPropertyName];
          };
          const propId = f(item);
          if (propId === null) continue;
          if (propId[1].length === 0) continue;
          const value = this.convertPropertyValueToJson(hir.props[propId[0]].value);
          entries.push([Buf.of(propId[1]), value]);
        }
        return jsonObject(entries);
      }
      case ExprKindTag.True:
        return { kind: JsonKind.Bool, value: true };
      case ExprKindTag.False:
        return { kind: JsonKind.Bool, value: false };
      case ExprKindTag.String: {
        const text = kind.value;
        return { kind: JsonKind.String, value: pinned(Buf.of(this.atoms.bytes(text))) };
      }
      case ExprKindTag.Number: {
        const n = kind.value;
        return { kind: JsonKind.Number, value: hir.numbers[n] };
      }
      case ExprKindTag.Unary: {
        const numericLiteral = negatedNumericLiteral(hir, e);
        return numericLiteral !== null ? { kind: JsonKind.Number, value: -hir.numbers[numericLiteral] } : { kind: JsonKind.Null };
      }
    }
    return { kind: JsonKind.Null };
  }
}

"use dough";
// Bun.TOML, Bun.JSON5, Bun.JSONC and Bun.YAML
import { fixed, getenv, hasLatin1, identityHash, makeRoom, stackGuard, utf8Length } from "dough";
import { DateTimeKind, EArray, EObject, EString, Expr, nextId } from "../../bun/ast/expr.ts";
import type { Data } from "../../bun/ast/expr.ts";
import { Log } from "../../bun/ast/log.ts";
import { ArrayJSON, JSONRows, ObjectJSON } from "../../bun/ast/tape.ts";
import { parseToRows, TSCONFIG_OPTS } from "../../bun/json/document.ts";
import { parseJson5 } from "../../bun/json5/parser.ts";
import { stringifyJson5 } from "../../bun/json5/stringify.ts";
import { decodeWtf8, display } from "../../bun/rust/bytes.ts";
import type { Bytes } from "../../bun/rust/bytes.ts";
import { isFunction, isSymbol } from "../../bun/rust/jsc.ts";
import { parseToml } from "../../bun/toml/parser.ts";
import { stringifyToml } from "../../bun/toml/stringify.ts";
import { parseYaml } from "../../bun/yaml/documents.ts";
import { CyclicAliases } from "../../bun/yaml/positions.ts";
import { stringifyYaml } from "../../bun/yaml/stringify.ts";
import { toDate, toDateTime, toInstant, toTime } from "../builtins/temporal/convert.ts";
import { temporalIn } from "../builtins/temporal/install.ts";
import { newInstant, newTime } from "../builtins/temporal/objects.ts";
import * as E from "../index.ts";
import { JSObject, P } from "../index.ts";
import type { JS } from "../index.ts";
import { bytesOf, errorWithCode, expose, newError, typeError } from "./system.ts";
import { withGlobal } from "./renewal.ts";

function dateTimeToJs(text: string, kind: DateTimeKind): JS {
  if (getenv("BUN_JSC_useTemporal") === "0") E.throwType("Date/time values require Temporal, which is disabled in this process");
  temporalIn(E.realm);
  if (kind === DateTimeKind.OffsetDateTime) return newInstant(toInstant(text));
  if (kind === DateTimeKind.LocalDateTime) return toDateTime(text);
  return kind === DateTimeKind.LocalDate ? toDate(text) : newTime(toTime(text));
}

export function stringToJs(s: EString): string {
  return s.utf16 ?? decodeWtf8(s.data);
}

/** What the last object had that was the value of a key like this one, if all its keys are ASCII */
const shapes = fixed<E.Shape>(256, E.NO_SHAPE);
E.asCache(() => void shapes.fill(E.NO_SHAPE));
withGlobal(() => void shapes.fill(E.NO_SHAPE));
const placeUnder = (key: E.Key): u8 => identityHash(key) & 255;

/** Null if other keys are expected */
function objectAsExpected(under: u8, count: usize, isKey: (i: usize, key: string) => boolean): E.PlainObject | null {
  "use inline";
  const shape = shapes[under];
  if (shape.count !== count || shape.proto !== E.realm.objectProto) return null;
  for (let i = 0; i < count; i++) if (!isKey(i, shape.table.keys[i] as Atom)) return null;
  return new E.PlainObject(shape, count);
}

function expectMoreLike(o: JSObject, under: u8, count: usize): void {
  const shape = o.shape;
  if (shape.isDict || shape.count !== count) return;
  for (let i = 0; i < count; i++) {
    const key = shape.table.keys[i];
    if (typeof key !== "string" || utf8Length(key) !== key.length) return;
  }
  shapes[under] = shape;
}

const spells = (bytes: Uint8Array, key: string): boolean => bytes.length === key.length && hasLatin1(bytes, 0, key);

function listOf(count: usize): (JS | Empty)[] {
  const items: (JS | Empty)[] = [];
  makeRoom(items, count);
  return items;
}

function rowsToJs(data: Data, under: u8): JS {
  if (data instanceof EString) return decodeWtf8(data.data);
  if (!(data instanceof JSONRows)) return data as number | boolean | null;
  stackGuard();
  const { first, count, tape } = data;
  if (data instanceof ArrayJSON) {
    const items = listOf(count);
    for (let i = 0; i < count; i++) items.push(rowsToJs(tape.items[first + i], under));
    return E.newArray(items);
  }
  const quick = objectAsExpected(under, count, (i, key) => spells(tape.props[first + i].key, key));
  if (quick !== null) {
    const keys = quick.shape.table;
    for (let i = 0; i < count; i++) quick.setSlot(i, rowsToJs(tape.props[first + i].value, placeUnder(keys.keys[i] as Atom)));
    return quick;
  }
  const o = E.newObject();
  for (let i = first; i < first + count; i++) {
    const key = E.keyOfString(decodeWtf8(tape.props[i].key));
    o.create(key, rowsToJs(tape.props[i].value, placeUnder(key)));
  }
  expectMoreLike(o, under, count);
  return o;
}

function asExpected(data: EObject, under: u8): E.PlainObject | null {
  return objectAsExpected(under, data.properties.length, (i, key) => {
    const given = data.properties[i].key.data;
    return given instanceof EString && given.utf16 === null && given.dateTime === null && spells(given.data, key);
  });
}

export function exprToJs(expr: Expr, under: u8 = 0): JS {
  const data = expr.data;
  if (data instanceof EString) return data.dateTime !== null ? dateTimeToJs(stringToJs(data), data.dateTime) : stringToJs(data);
  if (data instanceof JSONRows) return rowsToJs(data, under);
  if (!(data instanceof EArray || data instanceof EObject)) return data;
  stackGuard();
  if (data instanceof EArray) {
    const items = listOf(data.items.length);
    for (let i = 0; i < data.items.length; i++) items.push(exprToJs(data.items[i], under));
    return E.newArray(items);
  }
  const count = data.properties.length;
  const quick = asExpected(data, under);
  if (quick !== null) {
    const keys = quick.shape.table;
    for (let i = 0; i < count; i++) quick.setSlot(i, exprToJs(data.properties[i].value, placeUnder(keys.keys[i] as Atom)));
    return quick;
  }
  const o = E.newObject();
  for (let i = 0; i < count; i++) {
    const key = E.toKey(exprToJs(data.properties[i].key));
    o.create(key, exprToJs(data.properties[i].value, placeUnder(key)));
  }
  expectMoreLike(o, under, count);
  return o;
}

class PendingProperty implements Value {
  constructor(
    readonly mapping: JSObject,
    readonly key: JS,
    readonly value: JS,
  ) {}
}

/** A collection can be in several places, and in itself. A key that is a collection is made a string when all is there. */
class YamlValues implements Value {
  private readonly seen: Fixed<JSObject | null>;
  readonly pending: PendingProperty[] = [];

  constructor(private readonly firstId: usize) {
    this.seen = fixed<JSObject | null>(nextId() - firstId, null);
  }

  toJs(expr: Expr, under: u8): JS {
    const data = expr.data;
    if (data instanceof EString) return stringToJs(data);
    if (data instanceof JSONRows) return rowsToJs(data, under);
    if (!(data instanceof EArray || data instanceof EObject)) return data;
    stackGuard();
    const known = this.seen[data.id - this.firstId];
    if (known !== null) return known;
    if (data instanceof EArray) {
      const array = E.newArray(listOf(data.items.length));
      this.seen[data.id - this.firstId] = array;
      for (let i = 0; i < data.items.length; i++) {
        const item = this.toJs(data.items[i], under);
        array.elems.push(item);
      }
      return array;
    }
    const count = data.properties.length;
    const quick = asExpected(data, under);
    const mapping = quick ?? E.newObject();
    this.seen[data.id - this.firstId] = mapping;
    if (quick !== null) {
      const keys = quick.shape.table;
      for (let i = 0; i < count; i++) quick.setSlot(i, this.toJs(data.properties[i].value, placeUnder(keys.keys[i] as Atom)));
      return quick;
    }
    let isPending = false;
    for (let i = 0; i < count; i++) {
      const key = this.toJs(data.properties[i].key, 0);
      isPending ||= key instanceof JSObject;
      if (isPending) {
        this.pending.push(new PendingProperty(mapping, key, this.toJs(data.properties[i].value, 0)));
        continue;
      }
      const name = E.toKey(key);
      mapping.create(name, this.toJs(data.properties[i].value, placeUnder(name)));
    }
    if (!isPending) expectMoreLike(mapping, under, count);
    return mapping;
  }
}

function yamlToJs(root: Expr, firstId: usize): JS {
  const values = new YamlValues(firstId);
  const result = values.toJs(root, 0);
  for (const p of values.pending) p.mapping.create(E.keyOfString(E.toStr(p.key)), p.value);
  return result;
}

function inputOf(binding: JSObject, v: JS): Bytes {
  const data = v instanceof JSObject && !(v instanceof E.BufferView) ? E.call1(binding.getProp("bytesIfBlob"), undefined, v) : v;
  if (!(data instanceof E.BufferView || data instanceof E.BufferObject)) return new TextEncoder().encode(E.toStr(data));
  const bytes = bytesOf(data, "input");
  if (bytes.length <= 0x7fffffff) return bytes.slice();
  const message = `The value of "input.byteLength" is out of range. It must be <= 2147483647. Received ${bytes.length}`;
  throw errorWithCode(E.realm.rangeErrorProto, "ERR_OUT_OF_RANGE", message);
}

/** For the loader. `failed` is told where, in code units. */
export function parseData(format: string, text: string, failed: (message: string, at: int) => never): JS {
  const log = new Log();
  const input: Bytes = new TextEncoder().encode(text);
  const isJson = format === "json5" || format === "jsonc";
  const json = !isJson ? null : format === "json5" ? parseJson5(input, log) : parseJsonc(input, log);
  const root = isJson ? json : format === "toml" ? parseToml(input, log) : parseYaml(input, log, CyclicAliases.Reject);
  if (root !== null) return exprToJs(root);
  const { text: message, at } = log.messages[0];
  return failed(message, display(input.subarray(0, Math.max(at, 0))).length);
}

/** With comments and trailing commas. Undefined if it is wrong. */
export function relaxedJSON(text: string): JS {
  "use gate";
  const root = parseToRows(new TextEncoder().encode(text), new Log(), TSCONFIG_OPTS, false);
  return root === null ? undefined : exprToJs(root);
}

/** What an object has under these keys, or "" if that is no string. Nothing else of it is made. */
export function textsUnder(text: string, keys: string[]): Gc<string[]> | null {
  "use gate";
  const data = parseToRows(new TextEncoder().encode(text), new Log(), TSCONFIG_OPTS, false)?.data;
  if (!(data instanceof ObjectJSON)) return null;
  const found: Gc<string[]> = keys.map(() => "");
  for (let i = data.first; i < data.first + data.count; i++) {
    const { key, value } = data.tape.props[i], at = keys.findIndex(it => spells(key, it));
    if (at >= 0) found[at] = value instanceof EString ? decodeWtf8(value.data) : "";
  }
  return found;
}

function parseJsonc(input: Bytes, log: Log): Expr | null {
  if (input.length > 0) return parseToRows(input, log, TSCONFIG_OPTS, false);
  log.addError(0, "Unexpected end of input");
  return null;
}

function newFormat(
  binding: JSObject,
  name: Atom,
  parse: Own<(input: Bytes, log: Log) => Expr | null>,
  toJs: Own<(root: Expr, firstId: usize) => JS>,
  stringify: Own<((value: JS, space: JS) => string) | null>,
): void {
  const format = E.newObject();
  expose(format, "parse", 1, (self, args) => {
    const orElse = name === "JSONC" ? "" : ", ArrayBuffer, ArrayBufferView or Blob";
    if (args.at(0) == null && name !== "YAML") throw typeError("input must be a string" + orElse);
    const log = new Log();
    const input = inputOf(binding, name === "JSONC" ? E.toStr(args.at(0)) : args.at(0));
    const firstId = nextId();
    const root = parse(input, log);
    if (root === null) E.throwSyntax(name + " Parse error: " + log.messages[0].text);
    return toJs(root, firstId);
  });
  binding.append(name, format, P.All);
  if (stringify === null) return;
  expose(format, "stringify", 3, (self, args) => {
    const value = args.at(0);
    if (value === undefined || isSymbol(value) || isFunction(value)) return undefined;
    if (args.at(1) != null) throw newError(name + ".stringify does not support the replacer argument");
    return stringify(value, args.at(2));
  });
}

export function exposeFormats(binding: JSObject): void {
  "use gates for arrows";
  newFormat(
    binding,
    "TOML",
    parseToml,
    root => exprToJs(root),
    value => stringifyToml(value),
  );
  newFormat(binding, "JSONC", parseJsonc, root => exprToJs(root), null);
  newFormat(binding, "JSON5", parseJson5, root => exprToJs(root), stringifyJson5);
  newFormat(binding, "YAML", (input, log) => parseYaml(input, log, CyclicAliases.Allow), yamlToJs, stringifyYaml);
}

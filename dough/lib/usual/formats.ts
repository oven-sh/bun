// What the parsers of Bun's formats give, as values
import { EArray, EObject, EString, Expr } from "../../bun/ast/expr.ts";
import type { Data } from "../../bun/ast/expr.ts";
import { Log } from "../../bun/ast/log.ts";
import { ArrayJSON, JSONRows } from "../../bun/ast/tape.ts";
import { decodeWtf8 } from "../../bun/rust/bytes.ts";
import type { Bytes } from "../../bun/rust/bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { $areBytes, $bytesFrom } from "./digests.ts";

type List = $Shared<unknown[]>;
type Members = $Shared<$Record<unknown>>;

/** A collection can be in several places, and in itself. */
class Values {
  private readonly seen = new Map<usize, unknown>();

  of(data: Data): unknown {
    if (data instanceof EString) return check(data.dateTime === null), data.utf16 ?? decodeWtf8(data.data);
    if (!(data instanceof JSONRows || data instanceof EArray || data instanceof EObject)) return data;
    stackGuard();
    if (data instanceof JSONRows) return this.ofRows(data);
    if (this.seen.has(data.id)) return this.seen.get(data.id);
    if (data instanceof EArray) {
      const list: List = [];
      this.seen.set(data.id, list);
      for (let i = 0; i < data.items.length; i++) list.push(this.of(data.items[i].data));
      return list;
    }
    const all: Members = new $Record<unknown>();
    this.seen.set(data.id, all);
    for (let i = 0; i < data.properties.length; i++) {
      const key = data.properties[i].key.data;
      check(!(key instanceof EArray || key instanceof EObject || key instanceof JSONRows));
      all.$define($textOf(this.of(key)), this.of(data.properties[i].value.data));
    }
    return all;
  }

  private ofRows(data: JSONRows): unknown {
    const { first, count, tape } = data;
    if (data instanceof ArrayJSON) {
      const list: List = [];
      for (let i = first; i < first + count; i++) list.push(this.of(tape.items[i]));
      return list;
    }
    const all: Members = new $Record<unknown>();
    for (let i = first; i < first + count; i++) all.$define(decodeWtf8(tape.props[i].key), this.of(tape.props[i].value));
    return all;
  }
}

export function $parsedAs<T>(name: string, input: T, parse: (bytes: Bytes, log: Log) => Expr | null): unknown {
  if ((input === undefined || input === null) && name !== "YAML") throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "input must be a string" + (name === "JSONC" ? "" : ", ArrayBuffer, ArrayBufferView or Blob"));
  const log = new Log(), bytes: Bytes = typeof input !== "string" && name !== "JSONC" && $areBytes(input) ? $bytesFrom(input) : $bytesFrom($textOf(input)), root = parse(bytes, log);
  if (root === null) throw new SyntaxError(name + " Parse error: " + log.messages[0].text);
  return new Values().of(root.data);
}

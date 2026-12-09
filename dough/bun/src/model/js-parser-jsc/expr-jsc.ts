"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { callInternal, defineProperty, newObject } from "../../../rust/script.ts";
import { textOfUnits } from "../../../rust/units.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { latin1, load16 } from "dough";
import { type JsonTape, type JsonValue, JsonValueKind, StrEncoding } from "../../ast/e.ts";
import { wtf8DecodedUnits } from "../../bun-core/string/immutable/wtf8-text.ts";
import { JSVALUE_NULL, type JSValue, jsValueAny, jsValueOf } from "../jsc/js-value.ts";

function text(bytes: Bytes, encoding: StrEncoding): string {
  switch (encoding) {
    case StrEncoding.Utf8: {
      const iterator = wtf8DecodedUnits(bytes);
      const all = pinned(new Vec<u16>());
      for (let next: u16 | null = iterator.next(); next !== null; next = iterator.next()) all.push(next);
      return textOfUnits(all.all());
    }
    case StrEncoding.Latin1:
      return latin1(bytes);
    default: {
      const count = Math.trunc(bytes.length / 2);
      const all = pinned(new Vec<u16>());
      all.reserve(count);
      for (let i = 0; i < count; i++) all.push(load16(bytes.subarray(i * 2, (i + 1) * 2), 0));
      return textOfUnits(all.all());
    }
  }
}

function made(it: JsonValue, encoding: StrEncoding): Any {
  switch (it.kind) {
    case JsonValueKind.Null:
      return jsValueAny(JSVALUE_NULL);
    case JsonValueKind.Boolean:
      return it.value;
    case JsonValueKind.Number:
      return it.value;
    case JsonValueKind.String:
      return text(it.value, encoding);
    case JsonValueKind.Object: {
      const it2 = it.value;
      const object = newObject();
      for (const item of it2.value.properties()) defineProperty(object, text(item.key, encoding), made(item.value, encoding));
      return object;
    }
    case JsonValueKind.Array: {
      const it2 = it.value;
      const list = callInternal("JSC__JSValue__createEmptyArray", [0]);
      for (const item of it2.value.items()) callInternal("JSC__JSValue__push", [list, made(item, encoding)]);
      return list;
    }
  }
}

export function jsonRowsToJs(root: JsonValue, tape: Pinned<JsonTape>): JSValue {
  return jsValueOf(made(root, tape.encoding));
}

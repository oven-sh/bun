"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { callInternal, listOf } from "../../../../rust/script.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import type { CoreString } from "../../../bun-core/string/index.ts";
import { type JSValue, jsValueAny, jsValueOf } from "../../jsc/js-value.ts";
import { markedArgumentBufferConstructArray, newMarkedArgumentBuffer } from "../../jsc/marked-argument-buffer.ts";
import { stringGiven, u32Given, u8sGiven } from "../../outside.ts";

export function describeStatement(
  query: CoreString,
  types: Lasting<u32[]>,
  keys: [Bytes, Bytes, Bytes, Bytes],
  appendColumns: (a: Pinned<Vec<JSValue>>) => void,
): JSValue {
  const values = newMarkedArgumentBuffer(all => {
    appendColumns(all);
    return markedArgumentBufferConstructArray(all);
  });
  const types2 = mappedList<u32, Any>(types, item => u32Given(item));
  const keys2 = pinned(new Vec<Any>());
  keys2.reserve(4);
  for (const item of [keys[0], keys[1], keys[2], keys[3]] as const) keys2.push(u8sGiven(item));
  return jsValueOf(callInternal("statement", [stringGiven(query), listOf(types2.all()), listOf(keys2.all()), jsValueAny(values)]));
}

export function describeStatement_5Fn(
  query: CoreString,
  types: Lasting<u32[]>,
  keys: [Bytes, Bytes, Bytes, Bytes, Bytes],
  appendColumns: (a: Pinned<Vec<JSValue>>) => void,
): JSValue {
  const values = newMarkedArgumentBuffer(all => {
    appendColumns(all);
    return markedArgumentBufferConstructArray(all);
  });
  const types2 = mappedList<u32, Any>(types, item => u32Given(item));
  const keys2 = pinned(new Vec<Any>());
  keys2.reserve(5);
  for (const item of [keys[0], keys[1], keys[2], keys[3], keys[4]] as const) keys2.push(u8sGiven(item));
  return jsValueOf(callInternal("statement", [stringGiven(query), listOf(types2.all()), listOf(keys2.all()), jsValueAny(values)]));
}

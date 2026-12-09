"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { JSC__JSObject__getIndex } from "../../rust/script.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { Pojo } from "../install-jsc/ini-jsc.ts";
import { jsValueCreateEmptyObject, jsValuePut } from "./jsvalue.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { topExceptionScopeReturnIfException } from "../model/jsc/top-exception-scope.ts";
import { u32Given } from "../model/outside.ts";

/**
 * Marshall a struct instance into a JSObject, copying its properties.
 *
 * Each field will be encoded with `jsc::toJs`. Fields whose types have a
 * `toJs` method will have it called to encode.
 *
 * This method is equivalent to `Object.create(...)` + setting properties,
 * and is only intended for creating POJOs.
 */
export function jsObjectCreate(pojo: Pinned<Pojo>): JSValue {
  "use inline";
  return jsObjectCreateFromStructWithPrototype(pojo);
}

/**
 * Marshall a struct instance into a JSObject. `pojo` is borrowed.
 *
 * Each field will be encoded with `jsc::toJs`. Fields whose types have a
 * `toJs` method will have it called to encode.
 *
 * This method is equivalent to `Object.create(...)` + setting properties,
 * and is only intended for creating POJOs.
 *
 * The object's prototype with either be `null` or `ObjectPrototype`
 * depending on whether `null_prototype` is set. Prefer using the object
 * prototype (`null_prototype = false`) unless you have a good reason not
 * to.
 */
function jsObjectCreateFromStructWithPrototype(pojo: Pinned<Pojo>): JSValue {
  "use inline";
  // Rust has no field reflection; `PojoFields` impls are hand-written
  // (see trait docs) and emit an inline
  // `put(b"name", JSValue::from_any(global, &self.name)?)?;` per field.
  const cell = jsValueCreateEmptyObject(Pojo.FIELD_COUNT);
  // Each `fromAny` result is `put()` immediately before the next field
  // is encoded. The callback shape preserves that ordering and keeps
  // every intermediate JSValue on the stack (never collected into a Vec).
  pojo.putFields((name, value) => {
    jsValuePut<Bytes>(cell, name, value);
  });
  return cell;
}

export function jsObjectGetIndex(this_: JSValue, i: u32): JSValue {
  // we don't use `callZeroIsThrow`, because it would assert that if there is an
  // exception then the JSValue is zero. the function this ends up calling can return
  // undefined with an exception:
  // https://github.com/oven-sh/WebKit/blob/397dafc9721b8f8046f9448abb6dbc14efe096d3/Source/JavaScriptCore/runtime/JSObjectInlines.h#L112
  const value = JSValue.taken(JSC__JSObject__getIndex(this_.given(), u32Given(i)));
  topExceptionScopeReturnIfException();
  return value;
}

/** `ExternColumnIdentifier` in SQLClient.cpp. */
export const enum ExternColumnIdentifierKind {
  Index = 1,
  Name,
}
export type ExternColumnIdentifier =
  { readonly kind: ExternColumnIdentifierKind.Index } | { readonly kind: ExternColumnIdentifierKind.Name; readonly value: CoreString };

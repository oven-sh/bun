"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { callInternal } from "../../rust/script.ts";
import { JSC__JSMap__get, JSC__JSMap__set } from "../codegen/cpp.ts";
import { JSValue } from "../model/jsc/js-value.ts";

export function jsMapCreate(): JSValue {
  "use inline";
  // `create` is `nothrow` in the codegen (raw `extern fn`, no error wrapper).
  return JSValue.taken(callInternal("JSC__JSMap__create", []));
}

export function jsMapSet(self: JSObject, key: JSValue, value: JSValue): void {
  JSC__JSMap__set(self, key, value);
}

/**
 * Retrieve a value from this JS Map object.
 *
 * Note this shares semantics with the JS `Map.prototype.get` method, and
 * will return `JSValue.UNDEFINED` if a value is not found.
 */
export function jsMapGet(self: JSObject, key: JSValue): JSValue {
  return JSC__JSMap__get(self, key);
}

/**
 * Attempt to convert a `JSValue` to a `JSMap`.
 *
 * Returns `null` if the value is not a Map.
 */
export function jsMapFromJs(value: JSValue): JSObject | null {
  return value.asMap();
}

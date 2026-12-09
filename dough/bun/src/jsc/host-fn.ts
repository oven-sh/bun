"use on demand";
import { JsError } from "../bun-core/global.ts";
import { jsGlobalObjectThrowOutOfMemoryValue } from "./jsglobal-object.ts";
import { terminatedBeneathScript } from "../model/jsc/host-fn.ts";
import { JSVALUE_ZERO, type JSValue } from "../model/jsc/js-value.ts";
import { callCheckSlow, callCheckSlow_UnitFn, callZeroIsThrow } from "../model/jsc/top-exception-scope.ts";

/**
 * The `Err` arm of every host-fn trampoline, kept out of line: leaves the matching exception
 * pending and returns what the trampoline hands back to JSC.
 */
export function hostCallErrorValue(err: JsError): JSValue {
  "use cold";
  switch (err) {
    case JsError.Thrown:
      return JSVALUE_ZERO;
    case JsError.OutOfMemory:
      return jsGlobalObjectThrowOutOfMemoryValue();
    default:
      return terminatedBeneathScript();
  }
}

/**
 * Convert the return value of a function returning a maybe-empty `JSValue` into an error union.
 * The wrapped function must return an empty `JSValue` if and only if it has thrown an exception.
 * If your function does not follow this pattern (if it can return empty without an exception, or
 * throw an exception and return non-empty), either fix the function or write a custom wrapper with
 * `TopExceptionScope`.
 *
 * `#[track_caller]` propagates the caller's `Location` through to
 * `ExceptionValidationScope::init_guard`.
 */
export function fromJsHostCall(f: () => JSValue): JSValue {
  "use inline";
  // The JSValue-only constraint is enforced by the closure return type here.
  // Body is the `[[ZIG_EXPORT(zero_is_throw)]]` shape.
  return callZeroIsThrow(f);
}

/**
 * Generic variant for wrapped FFI calls whose return value tells you nothing about
 * whether an exception was thrown.
 *
 * `#[track_caller]` propagates the caller's `Location` through to
 * `TopExceptionScope::init_guard_at`.
 */
export function fromJsHostCallGeneric<R>(f: () => R): R {
  "use inline";
  // supporting JSValue would make it too easy to mix up this function with from_js_host_call
  // from_js_host_call has the benefit of checking that the function is correctly returning an
  // empty value if and only if it has thrown.
  // from_js_host_call_generic is only for functions where the return value tells you nothing
  // about whether an exception was thrown.
  //
  // Statically rejecting `R == JSValue` would need a
  // negative trait bound or specialization (neither stable), so this is enforced
  // by convention only.
  return callCheckSlow<R>(f);
}

/**
 * Generic variant for wrapped FFI calls whose return value tells you nothing about
 * whether an exception was thrown.
 *
 * `#[track_caller]` propagates the caller's `Location` through to
 * `TopExceptionScope::init_guard_at`.
 */
export function fromJsHostCallGeneric_UnitFn(f: () => void): void {
  "use inline";
  // supporting JSValue would make it too easy to mix up this function with from_js_host_call
  // from_js_host_call has the benefit of checking that the function is correctly returning an
  // empty value if and only if it has thrown.
  // from_js_host_call_generic is only for functions where the return value tells you nothing
  // about whether an exception was thrown.
  //
  // Statically rejecting `R == JSValue` would need a
  // negative trait bound or specialization (neither stable), so this is enforced
  // by convention only.
  callCheckSlow_UnitFn(f);
}

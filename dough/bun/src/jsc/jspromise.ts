"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { unreachable } from "../../rust/core.ts";
import { callInternal } from "../../rust/script.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import {
  JSCJSPromiseResult,
  JSCJSPromiseSetHandled,
  JSCJSPromiseStatus,
  JSC__JSPromise__pipeFrom,
  JSC__JSPromise__reject,
  JSC__JSPromise__rejectAsHandled,
  JSC__JSPromise__resolve,
} from "../codegen/cpp.ts";
import { jsGlobalObjectCreateOutOfMemoryError, jsGlobalObjectTakeException } from "./jsglobal-object.ts";
import { jsValueAttachAsyncStackFromPromise, jsValueIsTerminationException, jsValueToError } from "./jsvalue.ts";
import { Optional } from "./strong.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { jsPromiseTaken } from "../model/outside.ts";
import { detachLifetimeRef } from "../ptr/index.ts";

export const enum Status {
  /** Making this 0 so that we can change the status from Pending to others without masking. */
  Pending,
  Fulfilled,
  Rejected,
}

export class Strong implements Value {
  constructor(readonly strong: Inline<Pinned<Optional>>) {}

  moved(): Strong {
    return new Strong(this.strong.moved());
  }

  static default(): Pinned<Strong> {
    "use inline";
    return new Strong(Optional.default2().moved());
  }

  static empty(): Pinned<Strong> {
    "use inline";
    return new Strong(Optional.empty().moved());
  }

  reject(this: Pinned<Strong>, val: JSValue | ThrownJsError): void {
    jsPromiseReject(this.swap(), val);
  }

  /**
   * The one way native code hands a conversion outcome to script: `Ok`
   * resolves, `Err` rejects with the exception the failed conversion left
   * pending (see `JSPromise::resolve`). Prefer this over
   * `resolve(v.unwrap_or(..))`.
   */
  settle(this: Pinned<Strong>, val: JSValue | ThrownJsError): void {
    "use inline";
    jsPromiseSettle(this.swap(), val);
  }

  /**
   * Like `reject` but first attaches async stack frames from this promise's
   * await chain to the error. Use when rejecting from native code at the top
   * of the event loop (threadpool callback).
   */
  rejectWithAsyncStack(this: Pinned<Strong>, val: JSValue | ThrownJsError): void {
    if (val instanceof ThrownJsError) {
      this.reject(val);
      return;
    }
    jsValueAttachAsyncStackFromPromise(val, this.get());
    jsPromiseReject(this.swap(), val);
  }

  static init(): Pinned<Strong> {
    return new Strong(Optional.create(jsPromiseToJs(jsPromiseCreate())).moved());
  }

  /**
   * `JSPromise.Strong.strong.set` — re-seat the underlying handle slot to a
   * new promise value (used when a pending load returns a promise that
   * should replace the placeholder created by `init`).
   */
  set(this: Pinned<Strong>, value: JSValue): void {
    "use inline";
    this.strong.set(value);
  }

  /**
   * Borrow the GC-rooted `JSPromise` cell. Panics if the strong slot is
   * empty (use `hasValue` to check first).
   */
  get(this: Pinned<Strong>): JSObject {
    "use inline";
    const ref = this.strong.asRef();
    return (ref !== null ? ref.asPromise() : null)!;
  }

  value(this: Pinned<Strong>): JSValue {
    return this.strong.get()!;
  }

  swap(this: Pinned<Strong>): JSObject {
    const prom = detachLifetimeRef(this.strong.swap().asPromise()!);
    // Release the handle slot now.
    this.strong.become(Optional.empty());
    return prom;
  }
}

export function jsPromiseToJs(self: JSObject): JSValue {
  return JSValue.fromCell<JSObject | null>(self);
}

export function jsPromiseStatus(self: JSObject): Status {
  const n = JSCJSPromiseStatus(self);
  switch (n) {
    case 0:
      return Status.Pending;
    case 1:
      return Status.Fulfilled;
    case 2:
      return Status.Rejected;
    default:
      unreachable();
  }
}

export function jsPromiseResult(self: JSObject): JSValue {
  return JSCJSPromiseResult(self);
}

export function jsPromiseSetHandled(self: JSObject): void {
  JSCJSPromiseSetHandled(self);
}

/** Settles like `from`, without looking up its `then`. */
export function jsPromisePipeFrom(self: JSObject, from: JSObject): void {
  JSC__JSPromise__pipeFrom(self, from);
}

/**
 * Create a new resolved promise resolving to a given value.
 *
 * Note: If you want the result as a `JSValue`, use `resolved_promise_value` instead.
 */
export function jsPromiseResolvedPromise(value: JSValue): JSObject {
  "use inline";
  return jsPromiseTaken(callInternal("JSC__JSPromise__resolvedPromise", [value.given()]));
}

/**
 * Create a new promise with an already fulfilled value.
 * This is the faster function for doing that.
 */
export function jsPromiseResolvedPromiseValue(value: JSValue): JSValue {
  "use inline";
  return JSValue.taken(callInternal("JSC__JSPromise__resolvedPromiseValue", [value.given()]));
}

/**
 * Create a new rejected promise rejecting to a given value.
 *
 * Note: If you want the result as a `JSValue`, use `rejected_promise().toJs()` instead.
 */
export function jsPromiseRejectedPromise(value: JSValue): JSObject {
  "use inline";
  return jsPromiseTaken(callInternal("JSC__JSPromise__rejectedPromise", [value.given()]));
}

/**
 * Create a new promise rejected with the exception `err` proves is pending,
 * taking it off the VM. The reason is converted like `reject`
 * does; a termination is propagated instead of becoming a reason.
 */
export function jsPromiseRejectedPromiseWithCaughtException(err: JsError): JSObject {
  "use inline";
  const promise = jsPromiseCreate();
  jsPromiseReject(promise, new ThrownJsError(err));
  return promise;
}

/**
 * Fulfill an existing promise with the value.
 * The value can be another Promise.
 * If you want to create a new Promise that is already resolved, see `resolved_promise_value`.
 */
export function jsPromiseResolve(self: JSObject, value: JSValue): void {
  if (value.isEmpty()) {
    jsPromiseReject(self, new ThrownJsError(JsError.Thrown));
    return;
  }
  bunVm();
  // `[[ZIG_EXPORT(check_slow)]]`
  JSC__JSPromise__resolve(self, value);
}

/** See `Strong.settle`. */
export function jsPromiseSettle(self: JSObject, value: JSValue | ThrownJsError): void {
  "use inline";
  if (!(value instanceof ThrownJsError)) {
    jsPromiseResolve(self, value);
    return;
  }
  jsPromiseReject(self, new ThrownJsError(value.error));
}

export function jsPromiseReject(self: JSObject, value: JSValue | ThrownJsError): void {
  if (!(value instanceof ThrownJsError) && value.isEmpty()) {
    jsPromiseReject(self, new ThrownJsError(JsError.Thrown));
    return;
  }
  let err: JSValue;
  if (!(value instanceof ThrownJsError)) {
    err = value;
  } else if (value instanceof ThrownJsError && value.error === JsError.OutOfMemory) {
    // We can't use `global.takeException()` because it throws an
    // out-of-memory error when we instead need to take the exception.
    // A termination is nothing to settle a promise with: already taken outside script…
    err = jsGlobalObjectCreateOutOfMemoryError();
  } else {
    if (value instanceof ThrownJsError && value.error === JsError.Terminated) throw new ThrownJsError(JsError.Terminated);
    const exception = jsGlobalObjectTakeException(JsError.Thrown);
    // …or still pending beneath script, where it keeps unwinding.
    if (jsValueIsTerminationException(exception)) throw new ThrownJsError(JsError.Thrown);
    err = jsValueToError(exception) ?? exception;
  }
  bunVm();
  // `[[ZIG_EXPORT(check_slow)]]`
  JSC__JSPromise__reject(self, err);
}

export function jsPromiseRejectAsHandled(self: JSObject, value: JSValue): void {
  if (value.isEmpty()) {
    jsPromiseSetHandled(self);
    jsPromiseReject(self, value);
    return;
  }
  bunVm();
  // `[[ZIG_EXPORT(check_slow)]]`
  JSC__JSPromise__rejectAsHandled(self, value);
}

/**
 * Like `reject` but first attaches async stack frames from this promise's
 * await chain to the error. Use when rejecting from native code at the top
 * of the event loop (threadpool callback) where the error would otherwise
 * have an empty stack trace.
 */
export function jsPromiseRejectWithAsyncStack(self: JSObject, value: JSValue | ThrownJsError): void {
  if (value instanceof ThrownJsError) {
    jsPromiseReject(self, value);
    return;
  }
  jsValueAttachAsyncStackFromPromise(value, self);
  jsPromiseReject(self, value);
}

/**
 * Create a new pending promise.
 *
 * Note: You should use `resolved_promise` or `rejected_promise` if you want
 * to create a promise that is already resolved or rejected.
 */
export function jsPromiseCreate(): JSObject {
  return jsPromiseTaken(callInternal("JSC__JSPromise__create", []));
}

/** **DEPRECATED** use `toJs` instead. */
export function jsPromiseAsValue(self: JSObject): JSValue {
  return jsPromiseToJs(self);
}

export function jsPromiseUnwrap(self: JSObject, mode: UnwrapMode): Unwrapped {
  switch (jsPromiseStatus(self)) {
    case Status.Pending:
      return { kind: UnwrappedKind.Pending };
    case Status.Fulfilled:
      return { kind: UnwrappedKind.Fulfilled, value: jsPromiseResult(self) };
    default:
      if (mode === UnwrapMode.MarkHandled) jsPromiseSetHandled(self);
      return { kind: UnwrappedKind.Rejected, value: jsPromiseResult(self) };
  }
}

export const enum UnwrappedKind {
  Pending,
  Fulfilled,
  Rejected,
}
export type Unwrapped =
  | { readonly kind: UnwrappedKind.Pending }
  | { readonly kind: UnwrappedKind.Fulfilled; readonly value: JSValue }
  | { readonly kind: UnwrappedKind.Rejected; readonly value: JSValue };

export const enum UnwrapMode {
  MarkHandled,
  LeaveUnhandled,
}

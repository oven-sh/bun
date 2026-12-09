"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import {
  type Status,
  type UnwrapMode,
  type Unwrapped,
  jsPromiseResult,
  jsPromiseSetHandled,
  jsPromiseStatus,
  jsPromiseToJs,
  jsPromiseUnwrap,
} from "./jspromise.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

export function anyPromiseUnwrap(self: JSObject, mode: UnwrapMode): Unwrapped {
  return jsPromiseUnwrap(self, mode);
}

export function anyPromiseStatus(self: JSObject): Status {
  return jsPromiseStatus(self);
}

export function anyPromiseResult(self: JSObject): JSValue {
  return jsPromiseResult(self);
}

export function anyPromiseSetHandled(self: JSObject): void {
  jsPromiseSetHandled(self);
}

export function anyPromiseAsValue(self: JSObject): JSValue {
  return jsPromiseToJs(self);
}

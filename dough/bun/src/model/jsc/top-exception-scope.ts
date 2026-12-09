"use on demand";
import { hasException } from "../../../rust/script.ts";
import { JsError, ThrownJsError } from "../../ahead.ts";
import type { JSValue } from "./js-value.ts";

export function topExceptionScopeReturnIfException(): void {
  "use inline";
  if (hasException()) throw new ThrownJsError(JsError.Thrown);
}

export function callCheckSlow<R>(f: () => R): R {
  "use inline";
  const result = f();
  if (hasException()) throw new ThrownJsError(JsError.Thrown);
  return result;
}

export function callCheckSlow_UnitFn(f: () => void): void {
  "use inline";
  f();
  if (hasException()) throw new ThrownJsError(JsError.Thrown);
}

export function callZeroIsThrow(f: () => JSValue): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(f);
}

export function callFalseIsThrow(f: () => boolean): void {
  "use inline";
  callCheckSlow<boolean>(f);
}

export function callNullIsThrow<T>(f: () => T | null): T {
  "use inline";
  const checkSlow = callCheckSlow<T | null>(f);
  if (checkSlow === null) throw new ThrownJsError(JsError.Thrown);
  return checkSlow;
}

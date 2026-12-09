"use on demand";
import { setException } from "../../../rust/script.ts";
import { jsValueToError } from "../../ahead.ts";
import { JsError } from "../../bun-core/global.ts";
import { type JSValue, jsValueAny } from "./js-value.ts";

export function throwError(value: JSValue): JsError {
  setException(jsValueAny(jsValueToError(value) ?? value));
  return JsError.Thrown;
}

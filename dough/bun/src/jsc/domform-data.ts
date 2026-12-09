"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { callInternal } from "../../rust/script.ts";
import { WrapperGuard } from "./index.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { ptrDOMFormDataTaken } from "../model/outside.ts";

export function domFormDataFromJs(value: JSValue): WrapperGuard<JSObject> | null {
  return WrapperGuard.new<JSObject>(value, ptrDOMFormDataTaken(callInternal("WebCore__DOMFormData__fromJS", [value.given()])));
}

"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { jsValueGet } from "../../../../jsc/jsvalue.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../../jsc/js-value.ts";

export function bakeGetOnModuleNamespace(module: JSValue, property: Bytes): JSValue {
  return jsValueGet(module, property) ?? JSVALUE_UNDEFINED;
}

"use on demand";
import { callInternal } from "../../rust/script.ts";
import { fromJsHostCall } from "./host-fn.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { usizeGiven } from "../model/outside.ts";

export function jsArrayCreateEmpty(len: usize): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("JSArray__constructEmptyArray", [usizeGiven(len)])));
}

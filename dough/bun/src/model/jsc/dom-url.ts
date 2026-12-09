"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { callInternal, isTrue } from "../../../rust/script.ts";
import { type JSValue, jsValueAny } from "./js-value.ts";
import { cellOrNull } from "../outside.ts";

export function WebCoreDOMURLCast(value: JSValue): JSObject | null {
  "use inline";
  if (isTrue(callInternal("isURL", [jsValueAny(value)]))) return cellOrNull(jsValueAny(value));
  return null;
}

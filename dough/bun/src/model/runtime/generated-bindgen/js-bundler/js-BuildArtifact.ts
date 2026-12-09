"use on demand";
import { callInternal } from "../../../../../rust/script.ts";
import { type JSValue, jsValueAny } from "../../../jsc/js-value.ts";

export function sourcemapSetCached(this_: JSValue, value: JSValue): void {
  "use inline";
  callInternal("setSourceMap", [jsValueAny(this_), jsValueAny(value)]);
}

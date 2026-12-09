"use on demand";
import { ServeSwitches } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { jsValueGetTruthy } from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../jsc/js-value.ts";

export function fromJs(from: JSValue): ServeSwitches {
  "use inline";
  const http = jsValueGetTruthy(from, "http2") !== null;
  const http2 = jsValueGetTruthy(from, "http3") !== null;
  return new ServeSwitches(/* reusePort */ null, /* ipv6Only */ false, http2, http, /* http1 */ true);
}

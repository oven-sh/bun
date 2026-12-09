"use on demand";
import { ThrownJsError } from "../../bun-core/global.ts";
import { hostCallErrorValue } from "../../jsc/host-fn.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "./js-value.ts";

export function toJsHostCall(f: () => JSValue): JSValue {
  "use inline";
  try {
    return f();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    return hostCallErrorValue(e.error);
  }
}

export function terminatedBeneathScript(): JSValue {
  return JSVALUE_UNDEFINED;
}

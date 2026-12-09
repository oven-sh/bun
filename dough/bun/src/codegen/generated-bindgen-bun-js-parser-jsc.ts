"use on demand";
import { type Invocation, onSettled } from "../js-parser-jsc/macro.ts";
import { hostFnReturn_UnitNeverFn, toJsUndefined } from "../jsc/bindgen.ts";
import { JsScopeWith } from "../model/jsc/bindgen.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

export function Bun__Bindgen__Macros__onSettled(global: true | null, value: JSValue, context: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const context2 = context as Invocation | null;
    onSettled(value2, context2);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

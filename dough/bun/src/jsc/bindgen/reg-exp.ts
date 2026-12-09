"use on demand";
import { callInternal } from "../../../rust/script.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { via_bindgenErrorPending_ThrownJsError } from "../bindgen.ts";
import type { EncodedSlice } from "../../model/core/string.ts";
import { JSValue } from "../../model/jsc/js-value.ts";
import { callCheckSlow } from "../../model/jsc/top-exception-scope.ts";
import { boolTaken, encodedSliceGiven, modelOutsideStringGiven, u8Given } from "../../model/outside.ts";
import type { Flags } from "../../yarr/index.ts";

/** `null` if `pattern` is not valid. */
export function jsHeapCreateRegExp(pattern: CoreString, flags: Lasting<Flags[]>): JSValue | null {
  "use inline";
  let sum: u8 = 0;
  for (const flag of flags) sum |= flag;
  const regExp = JSValue.taken(callInternal("JSC__RegExp__create", [modelOutsideStringGiven(pattern), u8Given(sum)]));
  return !regExp.isEmpty() ? regExp : null;
}

/** Whether it matches, with code that records no groups. */
export function jsRegExpTest(self: JSValue, input: EncodedSlice): boolean {
  "use inline";
  return via_bindgenErrorPending_ThrownJsError(() =>
    callCheckSlow<boolean>(() => boolTaken(callInternal("JSC__RegExp__test", [self.given(), encodedSliceGiven(input)]))),
  );
}

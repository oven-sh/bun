"use on demand";
import { askTesters } from "../../../../../rust/testing.ts";
import { ExpectRunEqualityTesters } from "../../../../ahead.ts";
import { setInternalFieldAt } from "../../../jsc/bindgen.ts";
import { type JSValue, jsValueOf } from "../../../jsc/js-value.ts";

export function equalityTestersSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
  askTesters(!value.isEmpty(), (a, b) => ExpectRunEqualityTesters(jsValueOf(a), jsValueOf(b)));
}

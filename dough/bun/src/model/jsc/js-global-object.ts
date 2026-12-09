"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { i64OfFloat } from "../../../rust/integers.ts";
import { callInternal, hasException, listOf, offsetOfLocalTime, setTimeZone, takeException } from "../../../rust/script.ts";
import { mappedList } from "../../../rust/vec.ts";
import { i64 } from "dough";
import { virtualMachineGet } from "../../ahead.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { jsGlobalObjectCreateOutOfMemoryError, jsGlobalObjectThrowValue } from "../../jsc/jsglobal-object.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { type EncodedSlice, textOfSlice } from "../core/string.ts";
import { JSVALUE_ZERO, type JSValue, jsValueAny, jsValueOf } from "./js-value.ts";
import { modelOutsideStringGiven } from "../outside.ts";

export function createAggregateError(errors: Lasting<JSValue[]>, message: string): JSValue {
  const all = mappedList<JSValue, Any>(errors, item => jsValueAny(item));
  const message2 = modelOutsideStringGiven(CoreString.createFormat(message));
  return jsValueOf(callInternal("aggregateError", [listOf(all.all()), message2]));
}

export function JSGlobalObjectSetTimeZone(name: EncodedSlice): boolean {
  "use inline";
  setTimeZone(textOfSlice(name));
  return true;
}

export function utcOffsetSecondsInZone(ms: i64, given: u32): i64 {
  "use inline";
  return i64OfFloat(offsetOfLocalTime(Number(ms)));
}

export function toJsValue(): JSValue {
  return jsValueOf(callInternal("globalObject", []));
}

export function bunVm(): VirtualMachine {
  "use inline";
  return virtualMachineGet();
}

export function JSGlobalObject__throwOutOfMemoryError(): void {
  jsGlobalObjectThrowValue(jsGlobalObjectCreateOutOfMemoryError());
}

export function JSGlobalObject__hasException(): boolean {
  return hasException();
}

export function JSGlobalObject__clearException(): void {
  takeException();
}

export function JSGlobalObject__clearExceptionExceptTermination(): boolean {
  "use inline";
  takeException();
  return true;
}

export function JSGlobalObject__tryTakeException(): JSValue {
  "use inline";
  if (hasException()) return jsValueOf(callInternal("exception", [takeException()]));
  return JSVALUE_ZERO;
}

"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { callInternal } from "../../rust/script.ts";
import { Relaxed } from "dough";
import { ABORT_SIGNAL } from "../bun-core/global.ts";
import type { CommonAbortReason } from "../http-types/mime-type.ts";
import { WrapperGuard } from "./index.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { abortSignalGiven, commonAbortReasonGiven, ptrAbortSignalTaken, unitTaken } from "../model/outside.ts";

export function abortSignalSignal(self: JSObject, reason: CommonAbortReason): void {
  let was: usize = ABORT_SIGNAL[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(ABORT_SIGNAL, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  unitTaken(callInternal("WebCore__AbortSignal__signal", [abortSignalGiven(self), commonAbortReasonGiven(reason)]));
}

export function abortSignalFromJs(value: JSValue): WrapperGuard<JSObject> | null {
  return WrapperGuard.new<JSObject>(value, ptrAbortSignalTaken(callInternal("WebCore__AbortSignal__fromJS", [value.given()])));
}

export function abortSignalCreate(): JSValue {
  return JSValue.taken(callInternal("WebCore__AbortSignal__create", []));
}

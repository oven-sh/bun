"use on demand";
import { type JsError, ThrownJsError } from "../../../bun-core/global.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";

export const enum StopKind {
  /** Thrown by a faked `process.nextTick()` or `queueMicrotask()` callback, or the loop limit error. */
  Ticks,
  Vm,
}
export type Stop = { readonly kind: StopKind.Ticks; readonly value: JSValue } | { readonly kind: StopKind.Vm; readonly value: JsError };

function stopFrom(err: JsError): Stop {
  return { kind: StopKind.Vm, value: err };
}

export class ThrownFakeTimersStop {
  constructor(readonly error: Stop) {}
}

export function viaJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownFakeTimersStop(stopFrom(e.error));
  }
}

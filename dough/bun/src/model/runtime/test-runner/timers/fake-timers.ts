"use on demand";
import { bytesOf } from "../../../../../rust/bytes.ts";
import { callInternal, isTrue, item } from "../../../../../rust/script.ts";
import { latin1 } from "dough";
import { type JSValue, jsValueAny, jsValueOf } from "../../../jsc/js-value.ts";
import { callCheckSlow } from "../../../jsc/top-exception-scope.ts";
import { StopKind, ThrownFakeTimersStop, viaJsError } from "../../../../runtime/test-runner/timers/fake-timers.ts";

function put(to: JSValue, flavor: string): void {
  "use inline";
  callInternal("timerFunctions", [jsValueAny(to), latin1(bytesOf(flavor))]);
}

export function putTimersFns(jest: JSValue, vi: JSValue): void {
  "use inline";
  put(jest, "jest");
  put(vi, "vi");
}

export function putVitestFns(vi: JSValue): void {
  put(vi, "vitest");
}

export function onTestFileEnd(): void {
  callInternal("endFakeTimers", []);
}

export function advanceByMs(ms: number): JSValue {
  const both = jsValueAny(viaJsError(() => callCheckSlow<JSValue>(() => jsValueOf(callInternal("advanceIfFake", [ms])))));
  const thrown = jsValueOf(item(both, 1));
  if (isTrue(item(both, 0))) throw new ThrownFakeTimersStop({ kind: StopKind.Ticks, value: thrown });
  return thrown;
}

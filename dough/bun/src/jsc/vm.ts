"use on demand";
import { callInternal } from "../../rust/script.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { boolTaken } from "../model/outside.ts";
import { JSC__VM__drainMicrotasks, JSC__VM__enableControlFlowProfiler } from "../model/runtime/test-runner.ts";

export function vmEnableControlFlowProfiler(): void {
  JSC__VM__enableControlFlowProfiler();
}

export function vmReportExtraMemory(size: usize): void {
  "use inline";
}

/** A script frame is on this VM's stack (JSC::VM::isEntered — a VMEntryScope is live). */
export function vmIsEntered(): boolean {
  return boolTaken(callInternal("JSC__VM__isEntered", []));
}

/**
 * The VM's TerminationException cell (created on demand) — what a pending one reads as; inert
 * until thrown.
 */
export function vmTerminationException(): JSValue {
  return JSValue.taken(callInternal("JSC__VM__terminationException", []));
}

export function vmDrainMicrotasks(): void {
  JSC__VM__drainMicrotasks();
}

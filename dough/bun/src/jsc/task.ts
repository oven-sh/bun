"use on demand";
import { virtualMachineUncaughtException } from "../ahead.ts";
import type { JsError } from "../bun-core/global.ts";
import { ThrownStopped } from "../common/records.ts";
import { jsGlobalObjectTakeException } from "./jsglobal-object.ts";
import { jsValueIsTerminationException } from "./jsvalue.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";

/**
 * The fold: what a dispatcher does with the `Err` a callback it invoked came back with — report the
 * exception as uncaught, or, if it is the VM's termination, stand down (WebCore:
 * `isTerminationException(returned)`) — then run the microtask checkpoint the scopes beneath skipped
 * over the pending exception. A termination that got here still pending (read through a proof-less
 * `hasException()`, or this fold runs beneath script) is taken now if no script is left to unwind.
 */
export function reportErrorOrTerminate(proof: JsError): void {
  "use cold";
  const ex = jsGlobalObjectTakeException(proof);
  if (jsValueIsTerminationException(ex)) throw new ThrownStopped(true);
  const vm = bunVm();
  virtualMachineUncaughtException(vm, ex, false);
  vm.eventLoop.maybeDrainMicrotasks();
}

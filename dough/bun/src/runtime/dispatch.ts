"use on demand";
import { failureOf } from "../../rust/core.ts";
import { type JsError, ThrownJsError } from "../bun-core/global.ts";
import { ThrownStopped } from "../common/records.ts";
import { reportErrorOrTerminate } from "../jsc/task.ts";
import { virtualMachineGet } from "../model/jsc/virtual-machine.ts";

/**
 * The fold for a foreign dispatcher's landing frame — a uSockets / uWS /
 * lsquic / pipe-reader callback that returns `void`, so what its JS left
 * pending has nowhere to go but here: reported as uncaught (or, for the VM's
 * termination, left for the loop to stand down on), on the JS thread this
 * dispatch runs on, rather than left pending for whatever enters JS next.
 */
export function fold(result: true | ThrownJsError): void {
  "use inline";
  if (result instanceof ThrownJsError) {
    const err = result.error;
    report(err);
  }
}

function report(err: JsError): void {
  "use cold";
  virtualMachineGet();
  failureOf(() => reportErrorOrTerminate(err), ThrownStopped);
}

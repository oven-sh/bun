"use on demand";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../rust/bytes.ts";
import { systemDieOf, systemStart } from "../../../rust/calls.ts";
import { unreachable } from "../../../rust/core.ts";
import { systemEnvironment, systemOpen } from "../../../rust/system.ts";
import { mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { BUN_CRASH_REPORT_URL, PATH } from "../../bun-core/env-var.ts";
import { PATH_BUFFER_ZEROED, which } from "../../bun-core/util.ts";
import { type CrashReason, SUPPRESS_REPORTING, crashReasonTerminalSignal } from "../../crash-handler/index.ts";

export type SignalContext = u8;

export function gnuGetLibcVersion(): Bytes | null {
  return bytesOf("2.39");
}

export function isReportingEnabled(): boolean {
  "use inline";
  const isSuppressed = SUPPRESS_REPORTING[0];
  if (isSuppressed) return false;
  const bytes = BUN_CRASH_REPORT_URL.get();
  return bytes !== null && bytes.length !== 0;
}

export function report(url: Bytes): void {
  const buf = PATH_BUFFER_ZEROED();
  if (isReportingEnabled()) {
    const curl = which(buf, PATH.get() ?? NOTHING, letters("."), letters("curl"));
    if (curl !== null) {
      const variables = mappedList<Bytes, Bytes>(systemEnvironment().all(), item => item.subarray(0, item.length - 1));
      const urlConcat = pinned(concat(url, letters("/ack")));
      const nothing = systemOpen(-100, letters("/dev/null"), 2 | 0x80000, 0);
      systemStart(curl, [curl, letters("-fsSL"), urlConcat.bytes()], variables.all(), NOTHING, vecOf<i32>([nothing, nothing, 2]).all(), [
        false,
        -1,
        -1,
        false,
        0,
      ]);
    }
  }
}

export function crash(reason: CrashReason): never {
  "use inline";
  systemDieOf(crashReasonTerminalSignal(reason));
  unreachable();
}

export function abort(): never {
  "use inline";
  systemDieOf(6);
  unreachable();
}

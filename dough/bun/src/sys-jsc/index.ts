"use on demand";
import { SystemError as JscSystemErrorSystemError } from "../jsc/system-error.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import type { SystemError as SysSystemError } from "../sys/index.ts";

/** `SystemError.toErrorInstance(global)`. */
export function systemErrorToErrorInstance(self: Pinned<SysSystemError>): JSValue {
  "use cold";
  return JscSystemErrorSystemError.from(self).toErrorInstance();
}

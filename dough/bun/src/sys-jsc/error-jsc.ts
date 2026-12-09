"use on demand";
import type { JSValue } from "../model/jsc/js-value.ts";
import { systemErrorToErrorInstance } from "./index.ts";
import type { SysErrorError } from "../sys/error.ts";

export function errorToJs(self: Pinned<SysErrorError>): JSValue {
  "use cold";
  return systemErrorToErrorInstance(self.toSystemError());
}

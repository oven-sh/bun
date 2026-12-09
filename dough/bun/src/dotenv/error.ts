"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import { systemErrnoFmt } from "../errno/index.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import type { SysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";

export function equalsError(error: DotenvErrorError, error2: DotenvErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.Sys:
      return error2.kind === ErrorKind.Sys && error.value === error2.value;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
  }
}

export function errorFmt(self: DotenvErrorError, formatter: Formatter): true | null {
  "use inline";
  if (self.kind === ErrorKind.Sys) return systemErrnoFmt(self.value, formatter);
  return allocErrorFmt(formatter);
}

export const enum ErrorKind {
  Sys,
  Alloc,
}
export type DotenvErrorError = { readonly kind: ErrorKind.Sys; readonly value: SystemErrno } | { readonly kind: ErrorKind.Alloc };

export function errorFrom(e: Pinned<SysErrorError>): DotenvErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export function errorName(self: DotenvErrorError): string {
  "use inline";
  if (self.kind === ErrorKind.Sys) return errnoLinuxErrnoStrFromSystemErrno(self.value);
  return "OutOfMemory";
}

export class ThrownDotenvErrorError implements Value {
  constructor(readonly error: DotenvErrorError) {}
}

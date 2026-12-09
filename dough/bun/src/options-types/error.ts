"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { systemErrnoFmt } from "../errno/index.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";

export function errorFmt(self: OptionsTypesErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.UnsupportedTarget:
      formatter.add("UnsupportedTarget");
      return true;
    case ErrorKind.BufferTooSmall:
      formatter.add("BufferTooSmall");
      return true;
    case ErrorKind.Sys:
      return systemErrnoFmt(self.value, formatter);
  }
}

export const enum ErrorKind {
  UnsupportedTarget,
  BufferTooSmall,
  Sys,
}
export type OptionsTypesErrorError =
  | { readonly kind: ErrorKind.UnsupportedTarget }
  | { readonly kind: ErrorKind.BufferTooSmall }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno };

export function errorName(self: OptionsTypesErrorError): string {
  "use inline";
  switch (self.kind) {
    case ErrorKind.UnsupportedTarget:
      return "UnsupportedTarget";
    case ErrorKind.BufferTooSmall:
      return "BufferTooSmall";
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
  }
}

export class ThrownOptionsTypesErrorError {
  constructor(readonly error: OptionsTypesErrorError) {}
}

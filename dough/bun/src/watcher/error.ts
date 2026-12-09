"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";

export const enum ErrorKind {
  KQueueError,
  Sys,
}
export type WatcherErrorError = { readonly kind: ErrorKind.KQueueError } | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno };

export function errorName(self: WatcherErrorError): string {
  "use inline";
  if (self.kind === ErrorKind.KQueueError) return "KQueueError";
  return errnoLinuxErrnoStrFromSystemErrno(self.value);
}

export function errorErrNameName(self: WatcherErrorError): Bytes {
  "use inline";
  return bytesOf(errorName(self));
}

function errorFrom(e: Pinned<SysErrorError>): WatcherErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export class ThrownWatcherErrorError {
  constructor(readonly error: WatcherErrorError) {}
}

export function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownWatcherErrorError(errorFrom(e.error));
  }
}

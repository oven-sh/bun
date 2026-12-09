"use on demand";
import { type CoreError, ThrownErrorError } from "../bun-core/error.ts";

export function errorFrom(source: CoreError): CrashHandlerErrorError {
  return { kind: ErrorKind.Core };
}

export const enum ErrorKind {
  MissingDebugInfo,
  UnsupportedOperatingSystem,
  Unexpected,
  EndOfFile,
  Sys,
  Alloc,
  Core,
}
export type CrashHandlerErrorError =
  | { readonly kind: ErrorKind.MissingDebugInfo }
  | { readonly kind: ErrorKind.UnsupportedOperatingSystem }
  | { readonly kind: ErrorKind.Unexpected }
  | { readonly kind: ErrorKind.EndOfFile }
  | { readonly kind: ErrorKind.Sys }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core };

export class ThrownCrashHandlerErrorError {
  constructor(readonly error: CrashHandlerErrorError) {}
}

export function viaError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownCrashHandlerErrorError(errorFrom(e.error));
  }
}

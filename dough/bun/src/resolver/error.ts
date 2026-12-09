"use on demand";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import { overflowErrorFmt } from "../bun-core/bounded-array.ts";
import {
  type CoreError,
  ErrorTag,
  ThrownErrorError,
  equalsError as errorEqualsError,
  errorFmt as errorErrorFmt,
  errorName as bunCoreErrorErrorName,
} from "../bun-core/error.ts";
import "../bun-core/output.ts";
import { systemErrnoFmt } from "../errno/index.ts";
import { SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";

export function equalsError(error: ResolverErrorError, error2: ResolverErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.Unusable:
      return error2.kind === ErrorKind.Unusable;
    case ErrorKind.InvalidDataURL:
      return error2.kind === ErrorKind.InvalidDataURL;
    case ErrorKind.MissingResolveDir:
      return error2.kind === ErrorKind.MissingResolveDir;
    case ErrorKind.InvalidResolveDir:
      return error2.kind === ErrorKind.InvalidResolveDir;
    case ErrorKind.ModuleNotFound:
      return error2.kind === ErrorKind.ModuleNotFound;
    case ErrorKind.ParseErrorAlreadyLogged:
      return error2.kind === ErrorKind.ParseErrorAlreadyLogged;
    case ErrorKind.SecurityScannerConfigured:
      return error2.kind === ErrorKind.SecurityScannerConfigured;
    case ErrorKind.UnreadableConfig:
      return error2.kind === ErrorKind.UnreadableConfig;
    case ErrorKind.Sys:
      return error2.kind === ErrorKind.Sys && error.value === error2.value;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
    case ErrorKind.Core:
      return error2.kind === ErrorKind.Core && errorEqualsError(error.value, error2.value);
    case ErrorKind.Overflow:
      return error2.kind === ErrorKind.Overflow;
  }
}

export function errorFmt(self: ResolverErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.Unusable:
      formatter.add("Unusable");
      return true;
    case ErrorKind.InvalidDataURL:
      formatter.add("InvalidDataURL");
      return true;
    case ErrorKind.MissingResolveDir:
      formatter.add("MissingResolveDir");
      return true;
    case ErrorKind.InvalidResolveDir:
      formatter.add("InvalidResolveDir");
      return true;
    case ErrorKind.ModuleNotFound:
      formatter.add("ModuleNotFound");
      return true;
    case ErrorKind.ParseErrorAlreadyLogged:
      formatter.add("ParseErrorAlreadyLogged");
      return true;
    case ErrorKind.SecurityScannerConfigured:
      formatter.add("SecurityScannerConfigured");
      return true;
    case ErrorKind.UnreadableConfig:
      formatter.add("UnreadableConfig");
      return true;
    case ErrorKind.Sys:
      return systemErrnoFmt(self.value, formatter);
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
    case ErrorKind.Core:
      return errorErrorFmt(self.value, formatter);
    case ErrorKind.Overflow:
      return overflowErrorFmt(formatter);
  }
}

function errorFromErrorError(source: CoreError): ResolverErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export function errorFrom(): ResolverErrorError {
  return { kind: ErrorKind.Overflow };
}

export const enum ErrorKind {
  Unusable,
  InvalidDataURL,
  MissingResolveDir,
  InvalidResolveDir,
  ModuleNotFound,
  ParseErrorAlreadyLogged,
  SecurityScannerConfigured,
  UnreadableConfig,
  Sys,
  Alloc,
  Core,
  Overflow,
}
export type ResolverErrorError =
  | { readonly kind: ErrorKind.Unusable }
  | { readonly kind: ErrorKind.InvalidDataURL }
  | { readonly kind: ErrorKind.MissingResolveDir }
  | { readonly kind: ErrorKind.InvalidResolveDir }
  | { readonly kind: ErrorKind.ModuleNotFound }
  | { readonly kind: ErrorKind.ParseErrorAlreadyLogged }
  | { readonly kind: ErrorKind.SecurityScannerConfigured }
  | { readonly kind: ErrorKind.UnreadableConfig }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.Overflow };

export function errorName(self: ResolverErrorError): string {
  switch (self.kind) {
    case ErrorKind.Unusable:
      return "Unusable";
    case ErrorKind.InvalidDataURL:
      return "InvalidDataURL";
    case ErrorKind.MissingResolveDir:
      return "MissingResolveDir";
    case ErrorKind.InvalidResolveDir:
      return "InvalidResolveDir";
    case ErrorKind.ModuleNotFound:
      return "ModuleNotFound";
    case ErrorKind.ParseErrorAlreadyLogged:
      return "ParseErrorAlreadyLogged";
    case ErrorKind.SecurityScannerConfigured:
      return "SecurityScannerConfigured";
    case ErrorKind.UnreadableConfig:
      return "UnreadableConfig";
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.Overflow:
      return "Overflow";
  }
}

export function errorIntoCore(self: ResolverErrorError): CoreError {
  switch (self.kind) {
    case ErrorKind.Alloc:
      return { kind: ErrorTag.Alloc };
    case ErrorKind.Core:
      return self.value;
    case ErrorKind.Sys:
      switch (self.value) {
        case SystemErrno.ENOENT:
          return { kind: ErrorTag.FileNotFound };
        case SystemErrno.EACCES:
          return { kind: ErrorTag.AccessDenied };
        case SystemErrno.ENAMETOOLONG:
          return { kind: ErrorTag.NameTooLong };
        case SystemErrno.ENOSPC:
          return { kind: ErrorTag.NoSpaceLeft };
      }
      break;
  }
  return { kind: ErrorTag.Unexpected };
}

export function errorErrNameName(self: ResolverErrorError): Bytes {
  return bytesNear(errorName(self));
}

export function errorFromSysErrorError(e: Pinned<SysErrorError>): ResolverErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export class ThrownResolverErrorError {
  constructor(readonly error: ResolverErrorError) {}
}

export function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownResolverErrorError(errorFromSysErrorError(e.error));
  }
}

export function viaError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownResolverErrorError(errorFromErrorError(e.error));
  }
}

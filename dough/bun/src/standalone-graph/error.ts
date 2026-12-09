"use on demand";
import { httpErrorErrorName } from "../ahead.ts";
import { type SystemErrno, ThrownSystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import type { HttpErrorError } from "../http/error.ts";
import { type OptionsTypesErrorError, errorName as optionsTypesErrorErrorName } from "../options-types/error.ts";
import type { SysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";

export function errorFromHttpErrorError(source: HttpErrorError): StandaloneGraphErrorError {
  return { kind: ErrorKind.Http, value: source };
}

export function errorFromOptionsTypesErrorError(source: OptionsTypesErrorError): StandaloneGraphErrorError {
  return { kind: ErrorKind.Options, value: source };
}

function errorFromSystemErrno(source: SystemErrno): StandaloneGraphErrorError {
  return { kind: ErrorKind.Sys, value: source };
}

export const enum ErrorKind {
  CorruptedModuleGraphEntryPointIDIsGreaterThanModuleListCount,
  TargetNotFound,
  NetworkError,
  InvalidResponse,
  ExtractionFailed,
  InvalidSourceMap,
  SourceMapTooLarge,
  ModuleGraphTooLarge,
  ImageMisaligned,
  CorruptedCompiledProgram,
  Sys,
  Alloc,
  Http,
  Options,
}
export type StandaloneGraphErrorError =
  | { readonly kind: ErrorKind.CorruptedModuleGraphEntryPointIDIsGreaterThanModuleListCount }
  | { readonly kind: ErrorKind.TargetNotFound }
  | { readonly kind: ErrorKind.NetworkError }
  | { readonly kind: ErrorKind.InvalidResponse }
  | { readonly kind: ErrorKind.ExtractionFailed }
  | { readonly kind: ErrorKind.InvalidSourceMap }
  | { readonly kind: ErrorKind.SourceMapTooLarge }
  | { readonly kind: ErrorKind.ModuleGraphTooLarge }
  | { readonly kind: ErrorKind.ImageMisaligned }
  | { readonly kind: ErrorKind.CorruptedCompiledProgram }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Http; readonly value: HttpErrorError }
  | { readonly kind: ErrorKind.Options; readonly value: OptionsTypesErrorError };

export function errorFromSysErrorError(e: Pinned<SysErrorError>): StandaloneGraphErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export function errorName(self: StandaloneGraphErrorError): string {
  switch (self.kind) {
    case ErrorKind.CorruptedModuleGraphEntryPointIDIsGreaterThanModuleListCount:
      return "Corrupted module graph: entry point ID is greater than module list count";
    case ErrorKind.TargetNotFound:
      return "TargetNotFound";
    case ErrorKind.NetworkError:
      return "NetworkError";
    case ErrorKind.InvalidResponse:
      return "InvalidResponse";
    case ErrorKind.ExtractionFailed:
      return "ExtractionFailed";
    case ErrorKind.InvalidSourceMap:
      return "InvalidSourceMap";
    case ErrorKind.SourceMapTooLarge:
      return "SourceMapTooLarge";
    case ErrorKind.ModuleGraphTooLarge:
      return "embedded module graph would exceed 4 GiB (its offsets are 32-bit)";
    case ErrorKind.ImageMisaligned:
      return "ImageMisaligned";
    case ErrorKind.CorruptedCompiledProgram:
      return "CorruptedCompiledProgram";
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Http:
      return httpErrorErrorName(self.value);
    case ErrorKind.Options:
      return optionsTypesErrorErrorName(self.value);
  }
}

export class ThrownStandaloneGraphErrorError {
  constructor(readonly error: StandaloneGraphErrorError) {}
}

export function viaSystemErrno<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSystemErrno)) throw e;
    throw new ThrownStandaloneGraphErrorError(errorFromSystemErrno(e.error));
  }
}

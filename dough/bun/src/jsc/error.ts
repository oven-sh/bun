"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { ThrownResolverErrorError, bundlerErrorErrorName, installErrorErrorName, resolverErrorErrorName } from "../ahead.ts";
import { type AstErrorError, errorName as astErrorErrorName } from "../ast/error.ts";
import { FromFrom as NodesFromFrom, type ToJSError } from "../ast/nodes.ts";
import { type CoreError, ThrownErrorError, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import type { BundlerErrorError } from "../bundler/error.ts";
import { type ErrorCode, FromFrom as ErrorCodeGeneratedFromFrom } from "../codegen/error-code.generated.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import type { InstallErrorError } from "../install/error.ts";
import { type PatchErrorError, errorName as patchErrorErrorName } from "../patch/error.ts";
import type { ResolverErrorError } from "../resolver/error.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";
import { type UrlErrorError, errorName as urlErrorErrorName } from "../url/error.ts";
import { type WatcherErrorError, errorName as watcherErrorErrorName } from "../watcher/error.ts";

export function errorFrom(): JscErrorError {
  return { kind: ErrorKind.Alloc };
}

export function errorFromBundlerErrorError(source: BundlerErrorError): JscErrorError {
  return { kind: ErrorKind.Bundler, value: source };
}

export function errorFromErrorError(source: CoreError): JscErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export function errorFromInstallErrorError(source: InstallErrorError): JscErrorError {
  return { kind: ErrorKind.Install, value: source };
}

export function errorFromResolverErrorError(source: ResolverErrorError): JscErrorError {
  return { kind: ErrorKind.Resolver, value: source };
}

export function errorFromSystemErrno(source: SystemErrno): JscErrorError {
  return { kind: ErrorKind.Sys, value: source };
}

export function errorFromToJSError(source: ToJSError): JscErrorError {
  return { kind: ErrorKind.ToJS, value: source };
}

export const enum ErrorKind {
  ModuleNotFound,
  InvalidDataURL,
  InvalidURL,
  ParserError,
  StaleCache,
  InvalidModuleType,
  UnknownEncoding,
  WriteFailed,
  MaxPathExceeded,
  MissingData,
  InvalidHash,
  InvalidSourceMap,
  NotARegularFile,
  CacheDisabled,
  InvalidInputHash,
  MismatchedFeatureHash,
  WriteError,
  TranspilerJobGenerationMismatch,
  ParseError,
  JSError,
  TarballFailedToExtract,
  ServerEntryPointGenerate,
  WorkerTerminated,
  ThreadSpawnFailed,
  MissingDebugInfo,
  EndOfFile,
  Sys,
  Alloc,
  Core,
  Resolver,
  Bundler,
  Watcher,
  Install,
  Ast,
  Patch,
  ToJS,
  Url,
  ErrorCode,
}
export type JscErrorError =
  | { readonly kind: ErrorKind.ModuleNotFound }
  | { readonly kind: ErrorKind.InvalidDataURL }
  | { readonly kind: ErrorKind.InvalidURL }
  | { readonly kind: ErrorKind.ParserError }
  | { readonly kind: ErrorKind.StaleCache }
  | { readonly kind: ErrorKind.InvalidModuleType }
  | { readonly kind: ErrorKind.UnknownEncoding }
  | { readonly kind: ErrorKind.WriteFailed }
  | { readonly kind: ErrorKind.MaxPathExceeded }
  | { readonly kind: ErrorKind.MissingData }
  | { readonly kind: ErrorKind.InvalidHash }
  | { readonly kind: ErrorKind.InvalidSourceMap }
  | { readonly kind: ErrorKind.NotARegularFile }
  | { readonly kind: ErrorKind.CacheDisabled }
  | { readonly kind: ErrorKind.InvalidInputHash }
  | { readonly kind: ErrorKind.MismatchedFeatureHash }
  | { readonly kind: ErrorKind.WriteError }
  | { readonly kind: ErrorKind.TranspilerJobGenerationMismatch }
  | { readonly kind: ErrorKind.ParseError }
  | { readonly kind: ErrorKind.JSError }
  | { readonly kind: ErrorKind.TarballFailedToExtract }
  | { readonly kind: ErrorKind.ServerEntryPointGenerate }
  | { readonly kind: ErrorKind.WorkerTerminated }
  | { readonly kind: ErrorKind.ThreadSpawnFailed }
  | { readonly kind: ErrorKind.MissingDebugInfo }
  | { readonly kind: ErrorKind.EndOfFile }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.Resolver; readonly value: ResolverErrorError }
  | { readonly kind: ErrorKind.Bundler; readonly value: BundlerErrorError }
  | { readonly kind: ErrorKind.Watcher; readonly value: WatcherErrorError }
  | { readonly kind: ErrorKind.Install; readonly value: InstallErrorError }
  | { readonly kind: ErrorKind.Ast; readonly value: AstErrorError }
  | { readonly kind: ErrorKind.Patch; readonly value: PatchErrorError }
  | { readonly kind: ErrorKind.ToJS; readonly value: ToJSError }
  | { readonly kind: ErrorKind.Url; readonly value: UrlErrorError }
  | { readonly kind: ErrorKind.ErrorCode; readonly value: ErrorCode };

export function errorName(self: JscErrorError): string {
  switch (self.kind) {
    case ErrorKind.ModuleNotFound:
      return "ModuleNotFound";
    case ErrorKind.InvalidDataURL:
      return "InvalidDataURL";
    case ErrorKind.InvalidURL:
      return "InvalidURL";
    case ErrorKind.ParserError:
      return "ParserError";
    case ErrorKind.StaleCache:
      return "StaleCache";
    case ErrorKind.InvalidModuleType:
      return "InvalidModuleType";
    case ErrorKind.UnknownEncoding:
      return "UnknownEncoding";
    case ErrorKind.WriteFailed:
      return "WriteFailed";
    case ErrorKind.MaxPathExceeded:
      return "MaxPathExceeded";
    case ErrorKind.MissingData:
      return "MissingData";
    case ErrorKind.InvalidHash:
      return "InvalidHash";
    case ErrorKind.InvalidSourceMap:
      return "InvalidSourceMap";
    case ErrorKind.NotARegularFile:
      return "NotARegularFile";
    case ErrorKind.CacheDisabled:
      return "CacheDisabled";
    case ErrorKind.InvalidInputHash:
      return "InvalidInputHash";
    case ErrorKind.MismatchedFeatureHash:
      return "MismatchedFeatureHash";
    case ErrorKind.WriteError:
      return "WriteError";
    case ErrorKind.TranspilerJobGenerationMismatch:
      return "TranspilerJobGenerationMismatch";
    case ErrorKind.ParseError:
      return "ParseError";
    case ErrorKind.JSError:
      return "JSError";
    case ErrorKind.TarballFailedToExtract:
      return "TarballFailedToExtract";
    case ErrorKind.ServerEntryPointGenerate:
      return "ServerEntryPointGenerate";
    case ErrorKind.WorkerTerminated:
      return "WorkerTerminated";
    case ErrorKind.ThreadSpawnFailed:
      return "ThreadSpawnFailed";
    case ErrorKind.MissingDebugInfo:
      return "MissingDebugInfo";
    case ErrorKind.EndOfFile:
      return "EndOfFile";
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.Resolver:
      return resolverErrorErrorName(self.value);
    case ErrorKind.Bundler:
      return bundlerErrorErrorName(self.value);
    case ErrorKind.Watcher:
      return watcherErrorErrorName(self.value);
    case ErrorKind.Install:
      return installErrorErrorName(self.value);
    case ErrorKind.Ast:
      return astErrorErrorName(self.value);
    case ErrorKind.Patch:
      return patchErrorErrorName(self.value);
    case ErrorKind.ToJS:
      return NodesFromFrom(self.value);
    case ErrorKind.Url:
      return urlErrorErrorName(self.value);
    case ErrorKind.ErrorCode:
      return ErrorCodeGeneratedFromFrom(self.value);
  }
}

export function errorErrNameName(self: JscErrorError): Bytes {
  return bytesOf(errorName(self));
}

export function errorFromSysErrorError(e: Pinned<SysErrorError>): JscErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export class ThrownJscErrorError {
  constructor(readonly error: JscErrorError) {}
}

export function viaError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownJscErrorError(errorFromErrorError(e.error));
  }
}

export function viaResolverError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    throw new ThrownJscErrorError(errorFromResolverErrorError(e.error));
  }
}

export function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownJscErrorError(errorFromSysErrorError(e.error));
  }
}

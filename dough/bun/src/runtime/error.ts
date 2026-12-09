"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { type ArchiveErrorError, ErrorKind as ArchiveErrorErrorKind, ThrownArchiveErrorError } from "../archive/error.ts";
import { type CoreError, ErrorTag, ThrownErrorError, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import "../bun-core/output.ts";
import {
  type BundlerErrorError,
  ErrorKind as BundlerErrorErrorKind,
  ThrownBundlerErrorError,
  errorName as bundlerErrorErrorName,
} from "../bundler/error.ts";
import { type BunfigErrorError, errorName as bunfigErrorErrorName } from "../bunfig/error.ts";
import { type ClapErrorError, errorName as clapErrorErrorName } from "../clap/error.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import { type HttpErrorError, errorName as httpErrorErrorName } from "../http/error.ts";
import { type InstallErrorError, errorName as installErrorErrorName } from "../install/error.ts";
import { type JsParserErrorError, ThrownJsParserErrorError, errorName as jsParserErrorErrorName } from "../js-parser/error.ts";
import { FromFrom, type JsParserLexerError, ThrownJsParserLexerError } from "../js-parser/lexer.ts";
import { type JsPrinterErrorError, errorName as jsPrinterErrorErrorName } from "../js-printer/error.ts";
import { type JscErrorError, ThrownJscErrorError, errorName as jscErrorErrorName } from "../jsc/error.ts";
import { jsErrorFrom as jscJsErrorFrom } from "../jsc/index.ts";
import { type ParsersErrorError, errorName as parsersErrorErrorName } from "../parsers/error.ts";
import { type ResolverErrorError, ThrownResolverErrorError, errorName as resolverErrorErrorName } from "../resolver/error.ts";
import { type ShellParserErrorError, errorName as shellParserErrorErrorName } from "../shell-parser/error.ts";
import { type ParseError, strFromLexerError, strFromParseError } from "../shell-parser/parse.ts";
import { type SourcemapErrorError, errorName as sourcemapErrorErrorName } from "../sourcemap/error.ts";
import { type SpawnErrorError, ThrownSpawnErrorError, errorName as spawnErrorErrorName } from "../spawn/error.ts";
import {
  type StandaloneGraphErrorError,
  ThrownStandaloneGraphErrorError,
  errorName as standaloneGraphErrorErrorName,
} from "../standalone-graph/error.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";
import { ErrorKind as UwsSysErrorErrorKind, ThrownUwsSysErrorError, type UwsSysErrorError } from "../uws-sys/error.ts";

export function runtimeErrorErrorFromAllocError(): RuntimeErrorError {
  return { kind: ErrorKind.Alloc };
}

export function errorFromBundlerErrorError(source: BundlerErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Bundler, value: source };
}

export function errorFromBunfigErrorError(source: BunfigErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Bunfig, value: source };
}

export function errorFromClapErrorError(source: ClapErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Clap, value: source };
}

export function errorFromErrorError(source: CoreError): RuntimeErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export function errorFromHttpErrorError(source: HttpErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Http, value: source };
}

export function errorFromInstallErrorError(source: InstallErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Install, value: source };
}

function errorFromJsParserErrorError(source: JsParserErrorError): RuntimeErrorError {
  return { kind: ErrorKind.JsParser, value: source };
}

function errorFromJsParserLexerError(source: JsParserLexerError): RuntimeErrorError {
  return { kind: ErrorKind.JsLexer, value: source };
}

export function errorFromJsPrinterErrorError(source: JsPrinterErrorError): RuntimeErrorError {
  return { kind: ErrorKind.JsPrinter, value: source };
}

export function errorFromJscErrorError(source: JscErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Jsc, value: source };
}

export function errorFromParsersErrorError(source: ParsersErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Parsers, value: source };
}

export function errorFromResolverErrorError(source: ResolverErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Resolver, value: source };
}

export function errorFromSourcemapErrorError(source: SourcemapErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Sourcemap, value: source };
}

export function errorFromSpawnErrorError(source: SpawnErrorError): RuntimeErrorError {
  return { kind: ErrorKind.Spawn, value: source };
}

export function errorFromStandaloneGraphErrorError(source: StandaloneGraphErrorError): RuntimeErrorError {
  return { kind: ErrorKind.StandaloneGraph, value: source };
}

export function fromError(): RuntimeErrorError {
  return { kind: ErrorKind.StdFmt };
}

export const enum ErrorKind {
  SnapshotFailed,
  FailedToMakeSnapshotDirectory,
  FailedToOpenSnapshotFile,
  SnapshotCreationNotAllowedInCI,
  WriteError,
  ParseError,
  FailedToWriteSnapshotFile,
  NoTest,
  TestNotActive,
  SnapshotInConcurrentGroup,
  SyntaxError,
  JSError,
  InvalidPath,
  FailedToParseMultipartData,
  BoundaryIsTooLong,
  MissingFinalBoundary,
  IsMissingHeaderEnd,
  IsMissingHeaderLineEnd,
  IsMissingHeaderColonSeparator,
  TooSmall,
  InvalidValue,
  ConnectionFailed,
  HTTPForbidden,
  ExampleNotFound,
  GitHubRepositoryNotFound,
  HTTPTooManyRequests,
  NPMIsDown,
  HTTPError,
  UnrecognizedCommand,
  MissingShell,
  NotFound,
  EmptyKey,
  SelfExePathFailed,
  SpawnFailed,
  PipeStartFailed,
  ChannelAdoptFailed,
  ProcessWatchFailed,
  JUnitReportFailed,
  HTTP404,
  GitHubIsDown,
  UpgradeFailedMissingExecutable,
  UpgradeFailedBecauseOfMissingExecutableDir,
  NoBinFound,
  PathTooLong,
  AssertionError,
  ModuleNotFound,
  InvalidLoader,
  ThreadSpawnFailed,
  CouldntReadCurrentDirectory,
  FailedToGetTempPath,
  InvalidHeaderName,
  FormatError,
  BlobNotFound,
  InvalidRoutePattern,
  InvalidRequest,
  FailedToCreateCoreFoudationSourceLoop,
  eol,
  fmt,
  InvalidCharacter,
  FailedToSpawnFSEventsThread,
  CompilationError,
  DeferredErrors,
  TCCMissing,
  ChromeNotFound,
  WatchFailed,
  UnsupportedAlgorithm,
  PasswordVerificationFailed,
  InvalidEncoding,
  WeakParameters,
  Unexpected,
  BoringSSLError,
  WriteFailed,
  FileNotFound,
  AccessDenied,
  PermissionDenied,
  SymLinkLoop,
  NameTooLong,
  SystemResources,
  ReadOnlyFileSystem,
  FileSystem,
  FileBusy,
  NotDir,
  IsDir,
  DirNotEmpty,
  SystemFdQuotaExceeded,
  ProcessFdQuotaExceeded,
  BadPathName,
  FileTooBig,
  NoDevice,
  Core,
  Sys,
  Alloc,
  ShellLexer,
  ShellParse,
  Shell,
  Jsc,
  Bundler,
  Spawn,
  Install,
  Resolver,
  Parsers,
  Bunfig,
  JsParser,
  JsLexer,
  StdFmt,
  Clap,
  Http,
  JsPrinter,
  Sourcemap,
  StandaloneGraph,
  Js,
}
export type RuntimeErrorError =
  | { readonly kind: ErrorKind.SnapshotFailed }
  | { readonly kind: ErrorKind.FailedToMakeSnapshotDirectory }
  | { readonly kind: ErrorKind.FailedToOpenSnapshotFile }
  | { readonly kind: ErrorKind.SnapshotCreationNotAllowedInCI }
  | { readonly kind: ErrorKind.WriteError }
  | { readonly kind: ErrorKind.ParseError }
  | { readonly kind: ErrorKind.FailedToWriteSnapshotFile }
  | { readonly kind: ErrorKind.NoTest }
  | { readonly kind: ErrorKind.TestNotActive }
  | { readonly kind: ErrorKind.SnapshotInConcurrentGroup }
  | { readonly kind: ErrorKind.SyntaxError }
  | { readonly kind: ErrorKind.JSError }
  | { readonly kind: ErrorKind.InvalidPath }
  | { readonly kind: ErrorKind.FailedToParseMultipartData }
  | { readonly kind: ErrorKind.BoundaryIsTooLong }
  | { readonly kind: ErrorKind.MissingFinalBoundary }
  | { readonly kind: ErrorKind.IsMissingHeaderEnd }
  | { readonly kind: ErrorKind.IsMissingHeaderLineEnd }
  | { readonly kind: ErrorKind.IsMissingHeaderColonSeparator }
  | { readonly kind: ErrorKind.TooSmall }
  | { readonly kind: ErrorKind.InvalidValue }
  | { readonly kind: ErrorKind.ConnectionFailed }
  | { readonly kind: ErrorKind.HTTPForbidden }
  | { readonly kind: ErrorKind.ExampleNotFound }
  | { readonly kind: ErrorKind.GitHubRepositoryNotFound }
  | { readonly kind: ErrorKind.HTTPTooManyRequests }
  | { readonly kind: ErrorKind.NPMIsDown }
  | { readonly kind: ErrorKind.HTTPError }
  | { readonly kind: ErrorKind.UnrecognizedCommand }
  | { readonly kind: ErrorKind.MissingShell }
  | { readonly kind: ErrorKind.NotFound }
  | { readonly kind: ErrorKind.EmptyKey }
  | { readonly kind: ErrorKind.SelfExePathFailed }
  | { readonly kind: ErrorKind.SpawnFailed }
  | { readonly kind: ErrorKind.PipeStartFailed }
  | { readonly kind: ErrorKind.ChannelAdoptFailed }
  | { readonly kind: ErrorKind.ProcessWatchFailed }
  | { readonly kind: ErrorKind.JUnitReportFailed }
  | { readonly kind: ErrorKind.HTTP404 }
  | { readonly kind: ErrorKind.GitHubIsDown }
  | { readonly kind: ErrorKind.UpgradeFailedMissingExecutable }
  | { readonly kind: ErrorKind.UpgradeFailedBecauseOfMissingExecutableDir }
  | { readonly kind: ErrorKind.NoBinFound }
  | { readonly kind: ErrorKind.PathTooLong }
  | { readonly kind: ErrorKind.AssertionError }
  | { readonly kind: ErrorKind.ModuleNotFound }
  | { readonly kind: ErrorKind.InvalidLoader }
  | { readonly kind: ErrorKind.ThreadSpawnFailed }
  | { readonly kind: ErrorKind.CouldntReadCurrentDirectory }
  | { readonly kind: ErrorKind.FailedToGetTempPath }
  | { readonly kind: ErrorKind.InvalidHeaderName }
  | { readonly kind: ErrorKind.FormatError }
  | { readonly kind: ErrorKind.BlobNotFound }
  | { readonly kind: ErrorKind.InvalidRoutePattern }
  | { readonly kind: ErrorKind.InvalidRequest }
  | { readonly kind: ErrorKind.FailedToCreateCoreFoudationSourceLoop }
  | { readonly kind: ErrorKind.eol }
  | { readonly kind: ErrorKind.fmt }
  | { readonly kind: ErrorKind.InvalidCharacter }
  | { readonly kind: ErrorKind.FailedToSpawnFSEventsThread }
  | { readonly kind: ErrorKind.CompilationError }
  | { readonly kind: ErrorKind.DeferredErrors }
  | { readonly kind: ErrorKind.TCCMissing }
  | { readonly kind: ErrorKind.ChromeNotFound }
  | { readonly kind: ErrorKind.WatchFailed }
  | { readonly kind: ErrorKind.UnsupportedAlgorithm }
  | { readonly kind: ErrorKind.PasswordVerificationFailed }
  | { readonly kind: ErrorKind.InvalidEncoding }
  | { readonly kind: ErrorKind.WeakParameters }
  | { readonly kind: ErrorKind.Unexpected }
  | { readonly kind: ErrorKind.BoringSSLError }
  | { readonly kind: ErrorKind.WriteFailed }
  | { readonly kind: ErrorKind.FileNotFound }
  | { readonly kind: ErrorKind.AccessDenied }
  | { readonly kind: ErrorKind.PermissionDenied }
  | { readonly kind: ErrorKind.SymLinkLoop }
  | { readonly kind: ErrorKind.NameTooLong }
  | { readonly kind: ErrorKind.SystemResources }
  | { readonly kind: ErrorKind.ReadOnlyFileSystem }
  | { readonly kind: ErrorKind.FileSystem }
  | { readonly kind: ErrorKind.FileBusy }
  | { readonly kind: ErrorKind.NotDir }
  | { readonly kind: ErrorKind.IsDir }
  | { readonly kind: ErrorKind.DirNotEmpty }
  | { readonly kind: ErrorKind.SystemFdQuotaExceeded }
  | { readonly kind: ErrorKind.ProcessFdQuotaExceeded }
  | { readonly kind: ErrorKind.BadPathName }
  | { readonly kind: ErrorKind.FileTooBig }
  | { readonly kind: ErrorKind.NoDevice }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.ShellLexer }
  | { readonly kind: ErrorKind.ShellParse; readonly value: ParseError }
  | { readonly kind: ErrorKind.Shell; readonly value: ShellParserErrorError }
  | { readonly kind: ErrorKind.Jsc; readonly value: JscErrorError }
  | { readonly kind: ErrorKind.Bundler; readonly value: BundlerErrorError }
  | { readonly kind: ErrorKind.Spawn; readonly value: SpawnErrorError }
  | { readonly kind: ErrorKind.Install; readonly value: InstallErrorError }
  | { readonly kind: ErrorKind.Resolver; readonly value: ResolverErrorError }
  | { readonly kind: ErrorKind.Parsers; readonly value: ParsersErrorError }
  | { readonly kind: ErrorKind.Bunfig; readonly value: BunfigErrorError }
  | { readonly kind: ErrorKind.JsParser; readonly value: JsParserErrorError }
  | { readonly kind: ErrorKind.JsLexer; readonly value: JsParserLexerError }
  | { readonly kind: ErrorKind.StdFmt }
  | { readonly kind: ErrorKind.Clap; readonly value: ClapErrorError }
  | { readonly kind: ErrorKind.Http; readonly value: HttpErrorError }
  | { readonly kind: ErrorKind.JsPrinter; readonly value: JsPrinterErrorError }
  | { readonly kind: ErrorKind.Sourcemap; readonly value: SourcemapErrorError }
  | { readonly kind: ErrorKind.StandaloneGraph; readonly value: StandaloneGraphErrorError }
  | { readonly kind: ErrorKind.Js; readonly value: JsError };

export function errorFromSysErrorError(e: Pinned<SysErrorError>): RuntimeErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export function errorFromArchiveErrorError(e: ArchiveErrorError): RuntimeErrorError {
  "use inline";
  if (e.kind === ArchiveErrorErrorKind.Sys) return { kind: ErrorKind.Sys, value: e.value };
  if (e.kind === ArchiveErrorErrorKind.Alloc) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.Unexpected };
}

export function errorFrom_245(e: RuntimeErrorError): BundlerErrorError {
  switch (e.kind) {
    case ErrorKind.Bundler:
      return e.value;
    case ErrorKind.Sys:
      return { kind: BundlerErrorErrorKind.Sys, value: e.value };
    case ErrorKind.Alloc:
      return { kind: BundlerErrorErrorKind.Alloc };
    case ErrorKind.Core:
      return { kind: BundlerErrorErrorKind.Core, value: e.value };
    case ErrorKind.Resolver:
      return { kind: BundlerErrorErrorKind.Resolver, value: e.value };
    default:
      return { kind: BundlerErrorErrorKind.Core, value: { kind: ErrorTag.Unexpected } };
  }
}

export function errorFromJsError(e: JsError): RuntimeErrorError {
  return { kind: ErrorKind.Js, value: e };
}

export function jsErrorFrom(e: RuntimeErrorError): JsError {
  "use inline";
  switch (e.kind) {
    case ErrorKind.Alloc:
      return JsError.OutOfMemory;
    case ErrorKind.Js:
      return e.value;
    case ErrorKind.Jsc: {
      const jsc = e.value;
      return jscJsErrorFrom(jsc);
    }
    default:
      return JsError.Thrown;
  }
}

function errorFrom_284(e: RuntimeErrorError): UwsSysErrorError {
  "use inline";
  if (e.kind === ErrorKind.Alloc) return { kind: UwsSysErrorErrorKind.Alloc };
  if (e.kind === ErrorKind.Sys) return { kind: UwsSysErrorErrorKind.Sys };
  return { kind: UwsSysErrorErrorKind.RequestBodyTooLarge };
}

export function errorName(self: RuntimeErrorError): string {
  switch (self.kind) {
    case ErrorKind.SnapshotFailed:
      return "SnapshotFailed";
    case ErrorKind.FailedToMakeSnapshotDirectory:
      return "FailedToMakeSnapshotDirectory";
    case ErrorKind.FailedToOpenSnapshotFile:
      return "FailedToOpenSnapshotFile";
    case ErrorKind.SnapshotCreationNotAllowedInCI:
      return "SnapshotCreationNotAllowedInCI";
    case ErrorKind.WriteError:
      return "WriteError";
    case ErrorKind.ParseError:
      return "ParseError";
    case ErrorKind.FailedToWriteSnapshotFile:
      return "FailedToWriteSnapshotFile";
    case ErrorKind.NoTest:
      return "NoTest";
    case ErrorKind.TestNotActive:
      return "TestNotActive";
    case ErrorKind.SnapshotInConcurrentGroup:
      return "SnapshotInConcurrentGroup";
    case ErrorKind.SyntaxError:
      return "SyntaxError";
    case ErrorKind.JSError:
      return "JSError";
    case ErrorKind.InvalidPath:
      return "InvalidPath";
    case ErrorKind.FailedToParseMultipartData:
      return "failed to parse multipart data";
    case ErrorKind.BoundaryIsTooLong:
      return "boundary is too long";
    case ErrorKind.MissingFinalBoundary:
      return "missing final boundary";
    case ErrorKind.IsMissingHeaderEnd:
      return "is missing header end";
    case ErrorKind.IsMissingHeaderLineEnd:
      return "is missing header line end";
    case ErrorKind.IsMissingHeaderColonSeparator:
      return "is missing header colon separator";
    case ErrorKind.TooSmall:
      return "TooSmall";
    case ErrorKind.InvalidValue:
      return "InvalidValue";
    case ErrorKind.ConnectionFailed:
      return "ConnectionFailed";
    case ErrorKind.HTTPForbidden:
      return "HTTPForbidden";
    case ErrorKind.ExampleNotFound:
      return "ExampleNotFound";
    case ErrorKind.GitHubRepositoryNotFound:
      return "GitHubRepositoryNotFound";
    case ErrorKind.HTTPTooManyRequests:
      return "HTTPTooManyRequests";
    case ErrorKind.NPMIsDown:
      return "NPMIsDown";
    case ErrorKind.HTTPError:
      return "HTTPError";
    case ErrorKind.UnrecognizedCommand:
      return "UnrecognizedCommand";
    case ErrorKind.MissingShell:
      return "MissingShell";
    case ErrorKind.NotFound:
      return "NotFound";
    case ErrorKind.EmptyKey:
      return "EmptyKey";
    case ErrorKind.SelfExePathFailed:
      return "SelfExePathFailed";
    case ErrorKind.SpawnFailed:
      return "SpawnFailed";
    case ErrorKind.PipeStartFailed:
      return "PipeStartFailed";
    case ErrorKind.ChannelAdoptFailed:
      return "ChannelAdoptFailed";
    case ErrorKind.ProcessWatchFailed:
      return "ProcessWatchFailed";
    case ErrorKind.JUnitReportFailed:
      return "JUnitReportFailed";
    case ErrorKind.HTTP404:
      return "HTTP404";
    case ErrorKind.GitHubIsDown:
      return "GitHubIsDown";
    case ErrorKind.UpgradeFailedMissingExecutable:
      return "UpgradeFailedMissingExecutable";
    case ErrorKind.UpgradeFailedBecauseOfMissingExecutableDir:
      return "UpgradeFailedBecauseOfMissingExecutableDir";
    case ErrorKind.NoBinFound:
      return "NoBinFound";
    case ErrorKind.PathTooLong:
      return "PathTooLong";
    case ErrorKind.AssertionError:
      return "AssertionError";
    case ErrorKind.ModuleNotFound:
      return "ModuleNotFound";
    case ErrorKind.InvalidLoader:
      return "InvalidLoader";
    case ErrorKind.ThreadSpawnFailed:
      return "ThreadSpawnFailed";
    case ErrorKind.CouldntReadCurrentDirectory:
      return "CouldntReadCurrentDirectory";
    case ErrorKind.FailedToGetTempPath:
      return "FailedToGetTempPath";
    case ErrorKind.InvalidHeaderName:
      return "InvalidHeaderName";
    case ErrorKind.FormatError:
      return "FormatError";
    case ErrorKind.BlobNotFound:
      return "BlobNotFound";
    case ErrorKind.InvalidRoutePattern:
      return "InvalidRoutePattern";
    case ErrorKind.InvalidRequest:
      return "InvalidRequest";
    case ErrorKind.FailedToCreateCoreFoudationSourceLoop:
      return "FailedToCreateCoreFoudationSourceLoop";
    case ErrorKind.eol:
      return "eol";
    case ErrorKind.fmt:
      return "fmt";
    case ErrorKind.InvalidCharacter:
      return "InvalidCharacter";
    case ErrorKind.FailedToSpawnFSEventsThread:
      return "FailedToSpawnFSEventsThread";
    case ErrorKind.CompilationError:
      return "CompilationError";
    case ErrorKind.DeferredErrors:
      return "DeferredErrors";
    case ErrorKind.TCCMissing:
      return "TCCMissing";
    case ErrorKind.ChromeNotFound:
      return "ChromeNotFound";
    case ErrorKind.WatchFailed:
      return "WatchFailed";
    case ErrorKind.UnsupportedAlgorithm:
      return "UnsupportedAlgorithm";
    case ErrorKind.PasswordVerificationFailed:
      return "PasswordVerificationFailed";
    case ErrorKind.InvalidEncoding:
      return "InvalidEncoding";
    case ErrorKind.WeakParameters:
      return "WeakParameters";
    case ErrorKind.Unexpected:
      return "Unexpected";
    case ErrorKind.BoringSSLError:
      return "BoringSSLError";
    case ErrorKind.WriteFailed:
      return "WriteFailed";
    case ErrorKind.FileNotFound:
      return "FileNotFound";
    case ErrorKind.AccessDenied:
      return "AccessDenied";
    case ErrorKind.PermissionDenied:
      return "PermissionDenied";
    case ErrorKind.SymLinkLoop:
      return "SymLinkLoop";
    case ErrorKind.NameTooLong:
      return "NameTooLong";
    case ErrorKind.SystemResources:
      return "SystemResources";
    case ErrorKind.ReadOnlyFileSystem:
      return "ReadOnlyFileSystem";
    case ErrorKind.FileSystem:
      return "FileSystem";
    case ErrorKind.FileBusy:
      return "FileBusy";
    case ErrorKind.NotDir:
      return "NotDir";
    case ErrorKind.IsDir:
      return "IsDir";
    case ErrorKind.DirNotEmpty:
      return "DirNotEmpty";
    case ErrorKind.SystemFdQuotaExceeded:
      return "SystemFdQuotaExceeded";
    case ErrorKind.ProcessFdQuotaExceeded:
      return "ProcessFdQuotaExceeded";
    case ErrorKind.BadPathName:
      return "BadPathName";
    case ErrorKind.FileTooBig:
      return "FileTooBig";
    case ErrorKind.NoDevice:
      return "NoDevice";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.ShellLexer:
      return strFromLexerError();
    case ErrorKind.ShellParse:
      return strFromParseError(self.value);
    case ErrorKind.Shell:
      return shellParserErrorErrorName(self.value);
    case ErrorKind.Jsc:
      return jscErrorErrorName(self.value);
    case ErrorKind.Bundler:
      return bundlerErrorErrorName(self.value);
    case ErrorKind.Spawn:
      return spawnErrorErrorName(self.value);
    case ErrorKind.Install:
      return installErrorErrorName(self.value);
    case ErrorKind.Resolver:
      return resolverErrorErrorName(self.value);
    case ErrorKind.Parsers:
      return parsersErrorErrorName(self.value);
    case ErrorKind.Bunfig:
      return bunfigErrorErrorName(self.value);
    case ErrorKind.JsParser:
      return jsParserErrorErrorName(self.value);
    case ErrorKind.JsLexer:
      return FromFrom(self.value);
    case ErrorKind.StdFmt:
      return "FmtError";
    case ErrorKind.Clap:
      return clapErrorErrorName(self.value);
    case ErrorKind.Http:
      return httpErrorErrorName(self.value);
    case ErrorKind.JsPrinter:
      return jsPrinterErrorErrorName(self.value);
    case ErrorKind.Sourcemap:
      return sourcemapErrorErrorName(self.value);
    case ErrorKind.StandaloneGraph:
      return standaloneGraphErrorErrorName(self.value);
    case ErrorKind.Js:
      if (self.value === JsError.OutOfMemory) return "OutOfMemory";
      return "JSError";
  }
}

export function errorFromTrue(given: true): RuntimeErrorError {
  return { kind: ErrorKind.WriteFailed };
}

export function errorErrNameName(self: RuntimeErrorError): Bytes {
  return bytesOf(errorName(self));
}

export class ThrownRuntimeErrorError {
  constructor(readonly error: RuntimeErrorError) {}
}

export function via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    throw new ThrownJsError(jsErrorFrom(e.error));
  }
}

export function viaBundlerError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromBundlerErrorError(e.error));
  }
}

export function viaError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
  }
}

export function viaJscError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJscErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromJscErrorError(e.error));
  }
}

export function via_uwsSysErrorErrorFrom_ThrownRuntimeErrorError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    throw new ThrownUwsSysErrorError(errorFrom_284(e.error));
  }
}

export function via_bundlerErrorErrorFromRuntimeErrorError_ThrownRuntimeErrorError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    throw new ThrownBundlerErrorError(errorFrom_245(e.error));
  }
}

export function viaSpawnError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSpawnErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromSpawnErrorError(e.error));
  }
}

export function viaResolverError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromResolverErrorError(e.error));
  }
}

export function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
  }
}

export function viaJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromJsError(e.error));
  }
}

export function viaArchiveError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownArchiveErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromArchiveErrorError(e.error));
  }
}

export function viaJsParserError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromJsParserErrorError(e.error));
  }
}

export function viaJsParserLexerError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsParserLexerError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromJsParserLexerError(e.error));
  }
}

export function viaStandaloneGraphError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromStandaloneGraphErrorError(e.error));
  }
}

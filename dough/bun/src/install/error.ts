"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import { bunfigErrorErrorName, equalsError as bunfigErrorEqualsError } from "../ahead.ts";
import { type ArchiveErrorError, ErrorKind as ArchiveErrorErrorKind } from "../archive/error.ts";
import { type CoreError, ErrorTag, equalsError as bunCoreErrorEqualsError, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import "../bun-core/output.ts";
import type { BunfigErrorError } from "../bunfig/error.ts";
import { type DotenvErrorError, equalsError as dotenvErrorEqualsError, errorName as dotenvErrorErrorName } from "../dotenv/error.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import { type HttpErrorError, equalsError as httpErrorEqualsError, errorName as httpErrorErrorName } from "../http/error.ts";
import { ParseError } from "./lockfile/bun.lock.ts";
import { MigratePnpmLockfileError } from "./pnpm.ts";
import {
  type JsPrinterErrorError,
  equalsError as jsPrinterErrorEqualsError,
  errorName as jsPrinterErrorErrorName,
} from "../js-printer/error.ts";
import { type ParsersErrorError, equalsError as parsersErrorEqualsError, errorName as parsersErrorErrorName } from "../parsers/error.ts";
import { systemErrnoFrom as errorSystemErrnoFrom } from "../paths/error.ts";
import {
  type ResolverErrorError,
  equalsError as resolverErrorEqualsError,
  errorName as resolverErrorErrorName,
} from "../resolver/error.ts";
import { type SpawnErrorError, equalsError as spawnErrorEqualsError, errorName as spawnErrorErrorName } from "../spawn/error.ts";
import type { SysErrorError } from "../sys/error.ts";
import { systemErrnoFrom as sysSystemErrnoFrom } from "../sys/index.ts";

export function equalsError(error: InstallErrorError, error2: InstallErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.FileNotFound:
      return error2.kind === ErrorKind.FileNotFound;
    case ErrorKind.AccessDenied:
      return error2.kind === ErrorKind.AccessDenied;
    case ErrorKind.NotDir:
      return error2.kind === ErrorKind.NotDir;
    case ErrorKind.NameTooLong:
      return error2.kind === ErrorKind.NameTooLong;
    case ErrorKind.SymLinkLoop:
      return error2.kind === ErrorKind.SymLinkLoop;
    case ErrorKind.SystemFdQuotaExceeded:
      return error2.kind === ErrorKind.SystemFdQuotaExceeded;
    case ErrorKind.SystemResources:
      return error2.kind === ErrorKind.SystemResources;
    case ErrorKind.TarballHTTP400:
      return error2.kind === ErrorKind.TarballHTTP400;
    case ErrorKind.TarballHTTP401:
      return error2.kind === ErrorKind.TarballHTTP401;
    case ErrorKind.TarballHTTP402:
      return error2.kind === ErrorKind.TarballHTTP402;
    case ErrorKind.TarballHTTP403:
      return error2.kind === ErrorKind.TarballHTTP403;
    case ErrorKind.TarballHTTP404:
      return error2.kind === ErrorKind.TarballHTTP404;
    case ErrorKind.TarballHTTP4xx:
      return error2.kind === ErrorKind.TarballHTTP4xx;
    case ErrorKind.TarballHTTP5xx:
      return error2.kind === ErrorKind.TarballHTTP5xx;
    case ErrorKind.TarballFailedToExtract:
      return error2.kind === ErrorKind.TarballFailedToExtract;
    case ErrorKind.TarballFailedToDownload:
      return error2.kind === ErrorKind.TarballFailedToDownload;
    case ErrorKind.BadRequest:
      return error2.kind === ErrorKind.BadRequest;
    case ErrorKind.TooManyRequests:
      return error2.kind === ErrorKind.TooManyRequests;
    case ErrorKind.HTTPInternalServerError:
      return error2.kind === ErrorKind.HTTPInternalServerError;
    case ErrorKind.UnexpectedNotModified:
      return error2.kind === ErrorKind.UnexpectedNotModified;
    case ErrorKind.PackageFailedToParse:
      return error2.kind === ErrorKind.PackageFailedToParse;
    case ErrorKind.BufferTooSmall:
      return error2.kind === ErrorKind.BufferTooSmall;
    case ErrorKind.DanglingSymlink:
      return error2.kind === ErrorKind.DanglingSymlink;
    case ErrorKind.UnsupportedYarnLockfileVersion:
      return error2.kind === ErrorKind.UnsupportedYarnLockfileVersion;
    case ErrorKind.InvalidYarnBerryLockfile:
      return error2.kind === ErrorKind.InvalidYarnBerryLockfile;
    case ErrorKind.InvalidPackageJSON:
      return error2.kind === ErrorKind.InvalidPackageJSON;
    case ErrorKind.LockfileResolveFailed:
      return error2.kind === ErrorKind.LockfileResolveFailed;
    case ErrorKind.DistTagNotFound:
      return error2.kind === ErrorKind.DistTagNotFound;
    case ErrorKind.NoMatchingVersion:
      return error2.kind === ErrorKind.NoMatchingVersion;
    case ErrorKind.TooRecentVersion:
      return error2.kind === ErrorKind.TooRecentVersion;
    case ErrorKind.MissingPackageJSON:
      return error2.kind === ErrorKind.MissingPackageJSON;
    case ErrorKind.InstallFailed:
      return error2.kind === ErrorKind.InstallFailed;
    case ErrorKind.HTTPError:
      return error2.kind === ErrorKind.HTTPError;
    case ErrorKind.Failed:
      return error2.kind === ErrorKind.Failed;
    case ErrorKind.UnrecognizedDependencyFormat:
      return error2.kind === ErrorKind.UnrecognizedDependencyFormat;
    case ErrorKind.InvalidDependencyName:
      return error2.kind === ErrorKind.InvalidDependencyName;
    case ErrorKind.NoGlobalDirectoryFound:
      return error2.kind === ErrorKind.NoGlobalDirectoryFound;
    case ErrorKind.RelativeBunInstall:
      return error2.kind === ErrorKind.RelativeBunInstall;
    case ErrorKind.InvalidPackageID:
      return error2.kind === ErrorKind.InvalidPackageID;
    case ErrorKind.PartialInstallFailed:
      return error2.kind === ErrorKind.PartialInstallFailed;
    case ErrorKind.NoPackagesInstalled:
      return error2.kind === ErrorKind.NoPackagesInstalled;
    case ErrorKind.SecurityScannerInWorkspace:
      return error2.kind === ErrorKind.SecurityScannerInWorkspace;
    case ErrorKind.SecurityScannerRetryFailed:
      return error2.kind === ErrorKind.SecurityScannerRetryFailed;
    case ErrorKind.IPCPipeFailed:
      return error2.kind === ErrorKind.IPCPipeFailed;
    case ErrorKind.JSONPipeWriterFailed:
      return error2.kind === ErrorKind.JSONPipeWriterFailed;
    case ErrorKind.ProcessWatchFailed:
      return error2.kind === ErrorKind.ProcessWatchFailed;
    case ErrorKind.SecurityScannerProcessFailedWithoutExitStatus:
      return error2.kind === ErrorKind.SecurityScannerProcessFailedWithoutExitStatus;
    case ErrorKind.NoSecurityScanData:
      return error2.kind === ErrorKind.NoSecurityScanData;
    case ErrorKind.InvalidIPCMessage:
      return error2.kind === ErrorKind.InvalidIPCMessage;
    case ErrorKind.InvalidIPCFormat:
      return error2.kind === ErrorKind.InvalidIPCFormat;
    case ErrorKind.MissingIPCType:
      return error2.kind === ErrorKind.MissingIPCType;
    case ErrorKind.InvalidIPCType:
      return error2.kind === ErrorKind.InvalidIPCType;
    case ErrorKind.MissingErrorCode:
      return error2.kind === ErrorKind.MissingErrorCode;
    case ErrorKind.InvalidErrorCode:
      return error2.kind === ErrorKind.InvalidErrorCode;
    case ErrorKind.UnknownErrorCode:
      return error2.kind === ErrorKind.UnknownErrorCode;
    case ErrorKind.SecurityScannerNotFound:
      return error2.kind === ErrorKind.SecurityScannerNotFound;
    case ErrorKind.SecurityScannerNotInDependencies:
      return error2.kind === ErrorKind.SecurityScannerNotInDependencies;
    case ErrorKind.InvalidScannerVersion:
      return error2.kind === ErrorKind.InvalidScannerVersion;
    case ErrorKind.ScannerFailed:
      return error2.kind === ErrorKind.ScannerFailed;
    case ErrorKind.UnknownMessageType:
      return error2.kind === ErrorKind.UnknownMessageType;
    case ErrorKind.MissingAdvisoriesField:
      return error2.kind === ErrorKind.MissingAdvisoriesField;
    case ErrorKind.SecurityScannerFailed:
      return error2.kind === ErrorKind.SecurityScannerFailed;
    case ErrorKind.SecurityScannerTerminated:
      return error2.kind === ErrorKind.SecurityScannerTerminated;
    case ErrorKind.InvalidAdvisoriesFormat:
      return error2.kind === ErrorKind.InvalidAdvisoriesFormat;
    case ErrorKind.InvalidAdvisoryFormat:
      return error2.kind === ErrorKind.InvalidAdvisoryFormat;
    case ErrorKind.MissingPackageField:
      return error2.kind === ErrorKind.MissingPackageField;
    case ErrorKind.InvalidPackageField:
      return error2.kind === ErrorKind.InvalidPackageField;
    case ErrorKind.EmptyPackageField:
      return error2.kind === ErrorKind.EmptyPackageField;
    case ErrorKind.InvalidDescriptionField:
      return error2.kind === ErrorKind.InvalidDescriptionField;
    case ErrorKind.InvalidUrlField:
      return error2.kind === ErrorKind.InvalidUrlField;
    case ErrorKind.MissingLevelField:
      return error2.kind === ErrorKind.MissingLevelField;
    case ErrorKind.InvalidLevelField:
      return error2.kind === ErrorKind.InvalidLevelField;
    case ErrorKind.InvalidLevelValue:
      return error2.kind === ErrorKind.InvalidLevelValue;
    case ErrorKind.MissingGlobalBinDirectoryTrySettingBUNINSTALL:
      return error2.kind === ErrorKind.MissingGlobalBinDirectoryTrySettingBUNINSTALL;
    case ErrorKind.InvalidURL:
      return error2.kind === ErrorKind.InvalidURL;
    case ErrorKind.Fail:
      return error2.kind === ErrorKind.Fail;
    case ErrorKind.IntegrityCheckFailed:
      return error2.kind === ErrorKind.IntegrityCheckFailed;
    case ErrorKind.RepositoryNotFound:
      return error2.kind === ErrorKind.RepositoryNotFound;
    case ErrorKind.NoPackage:
      return error2.kind === ErrorKind.NoPackage;
    case ErrorKind.WriteFailed:
      return error2.kind === ErrorKind.WriteFailed;
    case ErrorKind.InvalidCharacter:
      return error2.kind === ErrorKind.InvalidCharacter;
    case ErrorKind.InvalidLockfile:
      return error2.kind === ErrorKind.InvalidLockfile;
    case ErrorKind.UnexpectedLockfileVersion:
      return error2.kind === ErrorKind.UnexpectedLockfileVersion;
    case ErrorKind.OutdatedLockfileVersion:
      return error2.kind === ErrorKind.OutdatedLockfileVersion;
    case ErrorKind.LockfileIsMissingData:
      return error2.kind === ErrorKind.LockfileIsMissingData;
    case ErrorKind.LockfileIsMalformedExpected0AtTheEnd:
      return error2.kind === ErrorKind.LockfileIsMalformedExpected0AtTheEnd;
    case ErrorKind.CorruptLockfile:
      return error2.kind === ErrorKind.CorruptLockfile;
    case ErrorKind.LockfileIsMissingResolutionData:
      return error2.kind === ErrorKind.LockfileIsMissingResolutionData;
    case ErrorKind.LockfileValidationFailedListIsImpossiblyLong:
      return error2.kind === ErrorKind.LockfileValidationFailedListIsImpossiblyLong;
    case ErrorKind.LockfileValidationFailedAlignmentMismatch:
      return error2.kind === ErrorKind.LockfileValidationFailedAlignmentMismatch;
    case ErrorKind.LockfileValidationFailedUnexpectedNumberOfPackageFields:
      return error2.kind === ErrorKind.LockfileValidationFailedUnexpectedNumberOfPackageFields;
    case ErrorKind.LockfileValidationFailedInvalidPackageListRange:
      return error2.kind === ErrorKind.LockfileValidationFailedInvalidPackageListRange;
    case ErrorKind.LockfileValidationFailedInvalidResolutionTag:
      return error2.kind === ErrorKind.LockfileValidationFailedInvalidResolutionTag;
    case ErrorKind.LockfileValidationFailedInvalidPackageMeta:
      return error2.kind === ErrorKind.LockfileValidationFailedInvalidPackageMeta;
    case ErrorKind.LockfileValidationFailedInvalidBinTag:
      return error2.kind === ErrorKind.LockfileValidationFailedInvalidBinTag;
    case ErrorKind.LockfileValidationFailedInvalidPackageScripts:
      return error2.kind === ErrorKind.LockfileValidationFailedInvalidPackageScripts;
    case ErrorKind.InvalidNPMLockfile:
      return error2.kind === ErrorKind.InvalidNPMLockfile;
    case ErrorKind.NotSupported:
      return error2.kind === ErrorKind.NotSupported;
    case ErrorKind.Unexpected:
      return error2.kind === ErrorKind.Unexpected;
    case ErrorKind.NotSameFileSystem:
      return error2.kind === ErrorKind.NotSameFileSystem;
    case ErrorKind.FailedToCopyFile:
      return error2.kind === ErrorKind.FailedToCopyFile;
    case ErrorKind.InvalidBinCount:
      return error2.kind === ErrorKind.InvalidBinCount;
    case ErrorKind.InvalidBinContent:
      return error2.kind === ErrorKind.InvalidBinContent;
    case ErrorKind.Sys:
      return error2.kind === ErrorKind.Sys && error.value === error2.value;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
    case ErrorKind.Core:
      return error2.kind === ErrorKind.Core && bunCoreErrorEqualsError(error.value, error2.value);
    case ErrorKind.Resolver:
      return error2.kind === ErrorKind.Resolver && resolverErrorEqualsError(error.value, error2.value);
    case ErrorKind.Spawn:
      return error2.kind === ErrorKind.Spawn && spawnErrorEqualsError(error.value, error2.value);
    case ErrorKind.Http:
      return error2.kind === ErrorKind.Http && httpErrorEqualsError(error.value, error2.value);
    case ErrorKind.Dotenv:
      return error2.kind === ErrorKind.Dotenv && dotenvErrorEqualsError(error.value, error2.value);
    case ErrorKind.Parsers:
      return error2.kind === ErrorKind.Parsers && parsersErrorEqualsError(error.value, error2.value);
    case ErrorKind.JsPrinter:
      return error2.kind === ErrorKind.JsPrinter && jsPrinterErrorEqualsError(error.value, error2.value);
    case ErrorKind.Bunfig:
      return error2.kind === ErrorKind.Bunfig && bunfigErrorEqualsError(error.value, error2.value);
    case ErrorKind.Fmt:
      return error2.kind === ErrorKind.Fmt;
  }
}

export function installErrorErrorFromAllocError(): InstallErrorError {
  return { kind: ErrorKind.Alloc };
}

export function errorFromBunfigErrorError(source: BunfigErrorError): InstallErrorError {
  return { kind: ErrorKind.Bunfig, value: source };
}

export function errorFromDotenvErrorError(source: DotenvErrorError): InstallErrorError {
  return { kind: ErrorKind.Dotenv, value: source };
}

export function errorFromErrorError(source: CoreError): InstallErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export function errorFromHttpErrorError(source: HttpErrorError): InstallErrorError {
  return { kind: ErrorKind.Http, value: source };
}

export function errorFromJsPrinterErrorError(source: JsPrinterErrorError): InstallErrorError {
  return { kind: ErrorKind.JsPrinter, value: source };
}

export function errorFromParsersErrorError(source: ParsersErrorError): InstallErrorError {
  return { kind: ErrorKind.Parsers, value: source };
}

export function errorFromResolverErrorError(source: ResolverErrorError): InstallErrorError {
  return { kind: ErrorKind.Resolver, value: source };
}

export function errorFromSpawnErrorError(source: SpawnErrorError): InstallErrorError {
  return { kind: ErrorKind.Spawn, value: source };
}

export function errorFromSystemErrno(source: SystemErrno): InstallErrorError {
  return { kind: ErrorKind.Sys, value: source };
}

export function fromError(): InstallErrorError {
  return { kind: ErrorKind.Fmt };
}

export const enum ErrorKind {
  FileNotFound,
  AccessDenied,
  NotDir,
  NameTooLong,
  SymLinkLoop,
  SystemFdQuotaExceeded,
  SystemResources,
  TarballHTTP400,
  TarballHTTP401,
  TarballHTTP402,
  TarballHTTP403,
  TarballHTTP404,
  TarballHTTP4xx,
  TarballHTTP5xx,
  TarballFailedToExtract,
  TarballFailedToDownload,
  BadRequest,
  TooManyRequests,
  HTTPInternalServerError,
  UnexpectedNotModified,
  PackageFailedToParse,
  BufferTooSmall,
  DanglingSymlink,
  UnsupportedYarnLockfileVersion,
  InvalidYarnBerryLockfile,
  InvalidPackageJSON,
  LockfileResolveFailed,
  DistTagNotFound,
  NoMatchingVersion,
  TooRecentVersion,
  MissingPackageJSON,
  InstallFailed,
  HTTPError,
  Failed,
  UnrecognizedDependencyFormat,
  InvalidDependencyName,
  NoGlobalDirectoryFound,
  RelativeBunInstall,
  InvalidPackageID,
  PartialInstallFailed,
  NoPackagesInstalled,
  SecurityScannerInWorkspace,
  SecurityScannerRetryFailed,
  IPCPipeFailed,
  JSONPipeWriterFailed,
  ProcessWatchFailed,
  SecurityScannerProcessFailedWithoutExitStatus,
  NoSecurityScanData,
  InvalidIPCMessage,
  InvalidIPCFormat,
  MissingIPCType,
  InvalidIPCType,
  MissingErrorCode,
  InvalidErrorCode,
  UnknownErrorCode,
  SecurityScannerNotFound,
  SecurityScannerNotInDependencies,
  InvalidScannerVersion,
  ScannerFailed,
  UnknownMessageType,
  MissingAdvisoriesField,
  SecurityScannerFailed,
  SecurityScannerTerminated,
  InvalidAdvisoriesFormat,
  InvalidAdvisoryFormat,
  MissingPackageField,
  InvalidPackageField,
  EmptyPackageField,
  InvalidDescriptionField,
  InvalidUrlField,
  MissingLevelField,
  InvalidLevelField,
  InvalidLevelValue,
  MissingGlobalBinDirectoryTrySettingBUNINSTALL,
  InvalidURL,
  Fail,
  IntegrityCheckFailed,
  RepositoryNotFound,
  NoPackage,
  WriteFailed,
  InvalidCharacter,
  InvalidLockfile,
  UnexpectedLockfileVersion,
  OutdatedLockfileVersion,
  LockfileIsMissingData,
  LockfileIsMalformedExpected0AtTheEnd,
  CorruptLockfile,
  LockfileIsMissingResolutionData,
  LockfileValidationFailedListIsImpossiblyLong,
  LockfileValidationFailedAlignmentMismatch,
  LockfileValidationFailedUnexpectedNumberOfPackageFields,
  LockfileValidationFailedInvalidPackageListRange,
  LockfileValidationFailedInvalidResolutionTag,
  LockfileValidationFailedInvalidPackageMeta,
  LockfileValidationFailedInvalidBinTag,
  LockfileValidationFailedInvalidPackageScripts,
  InvalidNPMLockfile,
  NotSupported,
  Unexpected,
  NotSameFileSystem,
  FailedToCopyFile,
  InvalidBinCount,
  InvalidBinContent,
  Sys,
  Alloc,
  Core,
  Resolver,
  Spawn,
  Http,
  Dotenv,
  Parsers,
  JsPrinter,
  Bunfig,
  Fmt,
}
export type InstallErrorError =
  | { readonly kind: ErrorKind.FileNotFound }
  | { readonly kind: ErrorKind.AccessDenied }
  | { readonly kind: ErrorKind.NotDir }
  | { readonly kind: ErrorKind.NameTooLong }
  | { readonly kind: ErrorKind.SymLinkLoop }
  | { readonly kind: ErrorKind.SystemFdQuotaExceeded }
  | { readonly kind: ErrorKind.SystemResources }
  | { readonly kind: ErrorKind.TarballHTTP400 }
  | { readonly kind: ErrorKind.TarballHTTP401 }
  | { readonly kind: ErrorKind.TarballHTTP402 }
  | { readonly kind: ErrorKind.TarballHTTP403 }
  | { readonly kind: ErrorKind.TarballHTTP404 }
  | { readonly kind: ErrorKind.TarballHTTP4xx }
  | { readonly kind: ErrorKind.TarballHTTP5xx }
  | { readonly kind: ErrorKind.TarballFailedToExtract }
  | { readonly kind: ErrorKind.TarballFailedToDownload }
  | { readonly kind: ErrorKind.BadRequest }
  | { readonly kind: ErrorKind.TooManyRequests }
  | { readonly kind: ErrorKind.HTTPInternalServerError }
  | { readonly kind: ErrorKind.UnexpectedNotModified }
  | { readonly kind: ErrorKind.PackageFailedToParse }
  | { readonly kind: ErrorKind.BufferTooSmall }
  | { readonly kind: ErrorKind.DanglingSymlink }
  | { readonly kind: ErrorKind.UnsupportedYarnLockfileVersion }
  | { readonly kind: ErrorKind.InvalidYarnBerryLockfile }
  | { readonly kind: ErrorKind.InvalidPackageJSON }
  | { readonly kind: ErrorKind.LockfileResolveFailed }
  | { readonly kind: ErrorKind.DistTagNotFound }
  | { readonly kind: ErrorKind.NoMatchingVersion }
  | { readonly kind: ErrorKind.TooRecentVersion }
  | { readonly kind: ErrorKind.MissingPackageJSON }
  | { readonly kind: ErrorKind.InstallFailed }
  | { readonly kind: ErrorKind.HTTPError }
  | { readonly kind: ErrorKind.Failed }
  | { readonly kind: ErrorKind.UnrecognizedDependencyFormat }
  | { readonly kind: ErrorKind.InvalidDependencyName }
  | { readonly kind: ErrorKind.NoGlobalDirectoryFound }
  | { readonly kind: ErrorKind.RelativeBunInstall }
  | { readonly kind: ErrorKind.InvalidPackageID }
  | { readonly kind: ErrorKind.PartialInstallFailed }
  | { readonly kind: ErrorKind.NoPackagesInstalled }
  | { readonly kind: ErrorKind.SecurityScannerInWorkspace }
  | { readonly kind: ErrorKind.SecurityScannerRetryFailed }
  | { readonly kind: ErrorKind.IPCPipeFailed }
  | { readonly kind: ErrorKind.JSONPipeWriterFailed }
  | { readonly kind: ErrorKind.ProcessWatchFailed }
  | { readonly kind: ErrorKind.SecurityScannerProcessFailedWithoutExitStatus }
  | { readonly kind: ErrorKind.NoSecurityScanData }
  | { readonly kind: ErrorKind.InvalidIPCMessage }
  | { readonly kind: ErrorKind.InvalidIPCFormat }
  | { readonly kind: ErrorKind.MissingIPCType }
  | { readonly kind: ErrorKind.InvalidIPCType }
  | { readonly kind: ErrorKind.MissingErrorCode }
  | { readonly kind: ErrorKind.InvalidErrorCode }
  | { readonly kind: ErrorKind.UnknownErrorCode }
  | { readonly kind: ErrorKind.SecurityScannerNotFound }
  | { readonly kind: ErrorKind.SecurityScannerNotInDependencies }
  | { readonly kind: ErrorKind.InvalidScannerVersion }
  | { readonly kind: ErrorKind.ScannerFailed }
  | { readonly kind: ErrorKind.UnknownMessageType }
  | { readonly kind: ErrorKind.MissingAdvisoriesField }
  | { readonly kind: ErrorKind.SecurityScannerFailed }
  | { readonly kind: ErrorKind.SecurityScannerTerminated }
  | { readonly kind: ErrorKind.InvalidAdvisoriesFormat }
  | { readonly kind: ErrorKind.InvalidAdvisoryFormat }
  | { readonly kind: ErrorKind.MissingPackageField }
  | { readonly kind: ErrorKind.InvalidPackageField }
  | { readonly kind: ErrorKind.EmptyPackageField }
  | { readonly kind: ErrorKind.InvalidDescriptionField }
  | { readonly kind: ErrorKind.InvalidUrlField }
  | { readonly kind: ErrorKind.MissingLevelField }
  | { readonly kind: ErrorKind.InvalidLevelField }
  | { readonly kind: ErrorKind.InvalidLevelValue }
  | { readonly kind: ErrorKind.MissingGlobalBinDirectoryTrySettingBUNINSTALL }
  | { readonly kind: ErrorKind.InvalidURL }
  | { readonly kind: ErrorKind.Fail }
  | { readonly kind: ErrorKind.IntegrityCheckFailed }
  | { readonly kind: ErrorKind.RepositoryNotFound }
  | { readonly kind: ErrorKind.NoPackage }
  | { readonly kind: ErrorKind.WriteFailed }
  | { readonly kind: ErrorKind.InvalidCharacter }
  | { readonly kind: ErrorKind.InvalidLockfile }
  | { readonly kind: ErrorKind.UnexpectedLockfileVersion }
  | { readonly kind: ErrorKind.OutdatedLockfileVersion }
  | { readonly kind: ErrorKind.LockfileIsMissingData }
  | { readonly kind: ErrorKind.LockfileIsMalformedExpected0AtTheEnd }
  | { readonly kind: ErrorKind.CorruptLockfile }
  | { readonly kind: ErrorKind.LockfileIsMissingResolutionData }
  | { readonly kind: ErrorKind.LockfileValidationFailedListIsImpossiblyLong }
  | { readonly kind: ErrorKind.LockfileValidationFailedAlignmentMismatch }
  | { readonly kind: ErrorKind.LockfileValidationFailedUnexpectedNumberOfPackageFields }
  | { readonly kind: ErrorKind.LockfileValidationFailedInvalidPackageListRange }
  | { readonly kind: ErrorKind.LockfileValidationFailedInvalidResolutionTag }
  | { readonly kind: ErrorKind.LockfileValidationFailedInvalidPackageMeta }
  | { readonly kind: ErrorKind.LockfileValidationFailedInvalidBinTag }
  | { readonly kind: ErrorKind.LockfileValidationFailedInvalidPackageScripts }
  | { readonly kind: ErrorKind.InvalidNPMLockfile }
  | { readonly kind: ErrorKind.NotSupported }
  | { readonly kind: ErrorKind.Unexpected }
  | { readonly kind: ErrorKind.NotSameFileSystem }
  | { readonly kind: ErrorKind.FailedToCopyFile }
  | { readonly kind: ErrorKind.InvalidBinCount }
  | { readonly kind: ErrorKind.InvalidBinContent }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.Resolver; readonly value: ResolverErrorError }
  | { readonly kind: ErrorKind.Spawn; readonly value: SpawnErrorError }
  | { readonly kind: ErrorKind.Http; readonly value: HttpErrorError }
  | { readonly kind: ErrorKind.Dotenv; readonly value: DotenvErrorError }
  | { readonly kind: ErrorKind.Parsers; readonly value: ParsersErrorError }
  | { readonly kind: ErrorKind.JsPrinter; readonly value: JsPrinterErrorError }
  | { readonly kind: ErrorKind.Bunfig; readonly value: BunfigErrorError }
  | { readonly kind: ErrorKind.Fmt };

export function errorName(self: InstallErrorError): string {
  switch (self.kind) {
    case ErrorKind.FileNotFound:
      return "FileNotFound";
    case ErrorKind.AccessDenied:
      return "AccessDenied";
    case ErrorKind.NotDir:
      return "NotDir";
    case ErrorKind.NameTooLong:
      return "NameTooLong";
    case ErrorKind.SymLinkLoop:
      return "SymLinkLoop";
    case ErrorKind.SystemFdQuotaExceeded:
      return "SystemFdQuotaExceeded";
    case ErrorKind.SystemResources:
      return "SystemResources";
    case ErrorKind.TarballHTTP400:
      return "TarballHTTP400";
    case ErrorKind.TarballHTTP401:
      return "TarballHTTP401";
    case ErrorKind.TarballHTTP402:
      return "TarballHTTP402";
    case ErrorKind.TarballHTTP403:
      return "TarballHTTP403";
    case ErrorKind.TarballHTTP404:
      return "TarballHTTP404";
    case ErrorKind.TarballHTTP4xx:
      return "TarballHTTP4xx";
    case ErrorKind.TarballHTTP5xx:
      return "TarballHTTP5xx";
    case ErrorKind.TarballFailedToExtract:
      return "TarballFailedToExtract";
    case ErrorKind.TarballFailedToDownload:
      return "TarballFailedToDownload";
    case ErrorKind.BadRequest:
      return "BadRequest";
    case ErrorKind.TooManyRequests:
      return "TooManyRequests";
    case ErrorKind.HTTPInternalServerError:
      return "HTTPInternalServerError";
    case ErrorKind.UnexpectedNotModified:
      return "UnexpectedNotModified";
    case ErrorKind.PackageFailedToParse:
      return "PackageFailedToParse";
    case ErrorKind.BufferTooSmall:
      return "BufferTooSmall";
    case ErrorKind.DanglingSymlink:
      return "DanglingSymlink";
    case ErrorKind.UnsupportedYarnLockfileVersion:
      return "UnsupportedYarnLockfileVersion";
    case ErrorKind.InvalidYarnBerryLockfile:
      return "InvalidYarnBerryLockfile";
    case ErrorKind.InvalidPackageJSON:
      return "InvalidPackageJSON";
    case ErrorKind.LockfileResolveFailed:
      return "LockfileResolveFailed";
    case ErrorKind.DistTagNotFound:
      return "DistTagNotFound";
    case ErrorKind.NoMatchingVersion:
      return "NoMatchingVersion";
    case ErrorKind.TooRecentVersion:
      return "TooRecentVersion";
    case ErrorKind.MissingPackageJSON:
      return "MissingPackageJSON";
    case ErrorKind.InstallFailed:
      return "InstallFailed";
    case ErrorKind.HTTPError:
      return "HTTPError";
    case ErrorKind.Failed:
      return "Failed";
    case ErrorKind.UnrecognizedDependencyFormat:
      return "UnrecognizedDependencyFormat";
    case ErrorKind.InvalidDependencyName:
      return "InvalidDependencyName";
    case ErrorKind.NoGlobalDirectoryFound:
      return "No global directory found";
    case ErrorKind.RelativeBunInstall:
      return "$BUN_INSTALL is not an absolute path";
    case ErrorKind.InvalidPackageID:
      return "InvalidPackageID";
    case ErrorKind.PartialInstallFailed:
      return "PartialInstallFailed";
    case ErrorKind.NoPackagesInstalled:
      return "NoPackagesInstalled";
    case ErrorKind.SecurityScannerInWorkspace:
      return "SecurityScannerInWorkspace";
    case ErrorKind.SecurityScannerRetryFailed:
      return "SecurityScannerRetryFailed";
    case ErrorKind.IPCPipeFailed:
      return "IPCPipeFailed";
    case ErrorKind.JSONPipeWriterFailed:
      return "JSONPipeWriterFailed";
    case ErrorKind.ProcessWatchFailed:
      return "ProcessWatchFailed";
    case ErrorKind.SecurityScannerProcessFailedWithoutExitStatus:
      return "SecurityScannerProcessFailedWithoutExitStatus";
    case ErrorKind.NoSecurityScanData:
      return "NoSecurityScanData";
    case ErrorKind.InvalidIPCMessage:
      return "InvalidIPCMessage";
    case ErrorKind.InvalidIPCFormat:
      return "InvalidIPCFormat";
    case ErrorKind.MissingIPCType:
      return "MissingIPCType";
    case ErrorKind.InvalidIPCType:
      return "InvalidIPCType";
    case ErrorKind.MissingErrorCode:
      return "MissingErrorCode";
    case ErrorKind.InvalidErrorCode:
      return "InvalidErrorCode";
    case ErrorKind.UnknownErrorCode:
      return "UnknownErrorCode";
    case ErrorKind.SecurityScannerNotFound:
      return "SecurityScannerNotFound";
    case ErrorKind.SecurityScannerNotInDependencies:
      return "SecurityScannerNotInDependencies";
    case ErrorKind.InvalidScannerVersion:
      return "InvalidScannerVersion";
    case ErrorKind.ScannerFailed:
      return "ScannerFailed";
    case ErrorKind.UnknownMessageType:
      return "UnknownMessageType";
    case ErrorKind.MissingAdvisoriesField:
      return "MissingAdvisoriesField";
    case ErrorKind.SecurityScannerFailed:
      return "SecurityScannerFailed";
    case ErrorKind.SecurityScannerTerminated:
      return "SecurityScannerTerminated";
    case ErrorKind.InvalidAdvisoriesFormat:
      return "InvalidAdvisoriesFormat";
    case ErrorKind.InvalidAdvisoryFormat:
      return "InvalidAdvisoryFormat";
    case ErrorKind.MissingPackageField:
      return "MissingPackageField";
    case ErrorKind.InvalidPackageField:
      return "InvalidPackageField";
    case ErrorKind.EmptyPackageField:
      return "EmptyPackageField";
    case ErrorKind.InvalidDescriptionField:
      return "InvalidDescriptionField";
    case ErrorKind.InvalidUrlField:
      return "InvalidUrlField";
    case ErrorKind.MissingLevelField:
      return "MissingLevelField";
    case ErrorKind.InvalidLevelField:
      return "InvalidLevelField";
    case ErrorKind.InvalidLevelValue:
      return "InvalidLevelValue";
    case ErrorKind.MissingGlobalBinDirectoryTrySettingBUNINSTALL:
      return "Missing global bin directory: try setting $BUN_INSTALL";
    case ErrorKind.InvalidURL:
      return "InvalidURL";
    case ErrorKind.Fail:
      return "Fail";
    case ErrorKind.IntegrityCheckFailed:
      return "IntegrityCheckFailed";
    case ErrorKind.RepositoryNotFound:
      return "RepositoryNotFound";
    case ErrorKind.NoPackage:
      return "NoPackage";
    case ErrorKind.WriteFailed:
      return "WriteFailed";
    case ErrorKind.InvalidCharacter:
      return "InvalidCharacter";
    case ErrorKind.InvalidLockfile:
      return "InvalidLockfile";
    case ErrorKind.UnexpectedLockfileVersion:
      return "Unexpected lockfile version";
    case ErrorKind.OutdatedLockfileVersion:
      return "Outdated lockfile version";
    case ErrorKind.LockfileIsMissingData:
      return "Lockfile is missing data";
    case ErrorKind.LockfileIsMalformedExpected0AtTheEnd:
      return "Lockfile is malformed (expected 0 at the end)";
    case ErrorKind.CorruptLockfile:
      return "CorruptLockfile";
    case ErrorKind.LockfileIsMissingResolutionData:
      return "Lockfile is missing resolution data";
    case ErrorKind.LockfileValidationFailedListIsImpossiblyLong:
      return "Lockfile validation failed: list is impossibly long";
    case ErrorKind.LockfileValidationFailedAlignmentMismatch:
      return "Lockfile validation failed: alignment mismatch";
    case ErrorKind.LockfileValidationFailedUnexpectedNumberOfPackageFields:
      return "Lockfile validation failed: unexpected number of package fields";
    case ErrorKind.LockfileValidationFailedInvalidPackageListRange:
      return "Lockfile validation failed: invalid package list range";
    case ErrorKind.LockfileValidationFailedInvalidResolutionTag:
      return "Lockfile validation failed: invalid resolution tag";
    case ErrorKind.LockfileValidationFailedInvalidPackageMeta:
      return "Lockfile validation failed: invalid package meta";
    case ErrorKind.LockfileValidationFailedInvalidBinTag:
      return "Lockfile validation failed: invalid bin tag";
    case ErrorKind.LockfileValidationFailedInvalidPackageScripts:
      return "Lockfile validation failed: invalid package scripts";
    case ErrorKind.InvalidNPMLockfile:
      return "InvalidNPMLockfile";
    case ErrorKind.NotSupported:
      return "NotSupported";
    case ErrorKind.Unexpected:
      return "Unexpected";
    case ErrorKind.NotSameFileSystem:
      return "NotSameFileSystem";
    case ErrorKind.FailedToCopyFile:
      return "FailedToCopyFile";
    case ErrorKind.InvalidBinCount:
      return "InvalidBinCount";
    case ErrorKind.InvalidBinContent:
      return "InvalidBinContent";
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.Resolver:
      return resolverErrorErrorName(self.value);
    case ErrorKind.Spawn:
      return spawnErrorErrorName(self.value);
    case ErrorKind.Http:
      return httpErrorErrorName(self.value);
    case ErrorKind.Dotenv:
      return dotenvErrorErrorName(self.value);
    case ErrorKind.Parsers:
      return parsersErrorErrorName(self.value);
    case ErrorKind.JsPrinter:
      return jsPrinterErrorErrorName(self.value);
    case ErrorKind.Bunfig:
      return bunfigErrorErrorName(self.value);
    case ErrorKind.Fmt:
      return "FmtError";
  }
}

export function errorErrNameName(self: InstallErrorError): Bytes {
  return bytesNear(errorName(self));
}

export function errorFromSysErrorError(e: Pinned<SysErrorError>): InstallErrorError {
  return { kind: ErrorKind.Sys, value: sysSystemErrnoFrom(e) };
}

export function errorFrom_391(): InstallErrorError {
  return { kind: ErrorKind.Sys, value: errorSystemErrnoFrom() };
}

export function errorFromArchiveErrorError(e: ArchiveErrorError): InstallErrorError {
  switch (e.kind) {
    case ArchiveErrorErrorKind.Fail:
      return { kind: ErrorKind.Fail };
    case ArchiveErrorErrorKind.Sys:
      return { kind: ErrorKind.Sys, value: e.value };
    case ArchiveErrorErrorKind.Alloc:
      return { kind: ErrorKind.Alloc };
  }
}

export function errorFrom_413(): InstallErrorError {
  return { kind: ErrorKind.Alloc };
}

export function errorFromLockParseError(e: ParseError): InstallErrorError {
  "use inline";
  if (e === ParseError.OutOfMemory) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.InvalidLockfile };
}

export function errorFromMigratePnpmLockfileError(e: MigratePnpmLockfileError): InstallErrorError {
  "use inline";
  if (e === MigratePnpmLockfileError.OutOfMemory) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.InvalidLockfile };
}

export function errorFromInstallErrorError(e: InstallErrorError): CoreError {
  switch (e.kind) {
    case ErrorKind.Core:
      return e.value;
    case ErrorKind.Alloc:
      return { kind: ErrorTag.Alloc };
    case ErrorKind.WriteFailed:
      return { kind: ErrorTag.WriteFailed };
    case ErrorKind.InvalidCharacter:
      return { kind: ErrorTag.InvalidCharacter };
    case ErrorKind.FileNotFound:
      return { kind: ErrorTag.FileNotFound };
    default:
      return { kind: ErrorTag.Unexpected };
  }
}

export class ThrownInstallErrorError implements Value {
  constructor(readonly error: InstallErrorError) {}
}

"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Formatter, displayed } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import { quote } from "../bun-core/fmt.ts";
import { type SystemErrno, ThrownSystemErrno } from "../errno/linux-errno.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";
import { ErrorKind as TarErrorErrorKind, type TarErrorError, errorFmt } from "../tar/error.ts";
import { type Problem, ProblemKind, ThrownErrorProblem, ThrownZipErrorError, ZipErrorError } from "../zip/error.ts";
import type { T } from "../ast/lexer-tables.ts";

export function errorFailureFrom<T extends FromFrom>(self: T): Failure {
  "use inline";
  if (self instanceof ZipErrorError) return failureFromZipErrorError(self);
  return failureFromErrorProblem(self);
}

export type FromFrom = ZipErrorError | Problem;

function errorFromSystemErrno(source: SystemErrno): ArchiveErrorError {
  return { kind: ErrorKind.Sys, value: source };
}

export const enum ErrorKind {
  Fail,
  Sys,
  Alloc,
}
export type ArchiveErrorError =
  { readonly kind: ErrorKind.Fail } | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno } | { readonly kind: ErrorKind.Alloc };

export function readDataErrorFmt(self: ReadDataError, formatter: Formatter): true | null {
  "use inline";
  if (self.kind === ReadDataErrorKind.Archive) return errorFmt(self.value, formatter);
  formatter.add(displayed(self.value));
  return true;
}

export function readDataErrorFromTarErrorError(source: TarErrorError): ReadDataError {
  return { kind: ReadDataErrorKind.Archive, value: source };
}

/** Why the contents of an entry did not reach the file. */
export const enum ReadDataErrorKind {
  Archive,
  Sys,
}
export type ReadDataError =
  | { readonly kind: ReadDataErrorKind.Archive; readonly value: TarErrorError }
  | { readonly kind: ReadDataErrorKind.Sys; readonly value: Pinned<SysErrorError> };

function readDataErrorFromSysErrorError(e: Pinned<SysErrorError>): ReadDataError {
  return { kind: ReadDataErrorKind.Sys, value: e };
}

export function failureFmt(self: Failure, formatter: Formatter): true | null {
  switch (self.kind) {
    case FailureKind.Tar:
      return errorFmt(self.value, formatter);
    case FailureKind.Zip:
      return self.value.fmt(formatter);
    case FailureKind.Read:
      formatter.add(displayed(self.value));
      return true;
    case FailureKind.Write:
      formatter.add(displayed(self.value));
      return true;
    case FailureKind.Shrank:
      formatter.add(`The file for ${displayed(quote(self.value))} became shorter while it was being read`);
      return true;
    case FailureKind.ArchiveShrank:
      formatter.add("The archive became shorter while it was being read");
      return true;
    case FailureKind.TarOrZip:
      formatter.add("The archive can be read as a tarball and as a zip archive");
      return true;
    case FailureKind.OptionForZip:
      formatter.add(`The ${self.value} option is for zip archives, and this is a tarball`);
      return true;
    case FailureKind.TooManySymlinks:
      formatter.add("The archive has too many symlinks");
      return true;
    case FailureKind.TooManyDirectories:
      formatter.add("The archive has too many directories");
      return true;
    case FailureKind.Alloc:
      return allocErrorFmt(formatter);
  }
}

export function failureFrom(): Failure {
  return { kind: FailureKind.Alloc };
}

/** What `extract`, `input`, `pack` and `zip` have to tell. */
export const enum FailureKind {
  Tar,
  Zip,
  /** Of the archive, or of what goes into it. */
  Read,
  /** Of the archive, or of what comes out of it. Only `beneath` answers `EXDEV`: a symlink is absolute or leads out of the destination. */
  Write,
  /** With the name of the entry. */
  Shrank,
  ArchiveShrank,
  TarOrZip,
  OptionForZip,
  TooManySymlinks,
  TooManyDirectories,
  Alloc,
}
export type Failure =
  | { readonly kind: FailureKind.Tar; readonly value: TarErrorError }
  | { readonly kind: FailureKind.Zip; readonly value: Pinned<ZipErrorError> }
  | { readonly kind: FailureKind.Read; readonly value: Pinned<SysErrorError> }
  | { readonly kind: FailureKind.Write; readonly value: Pinned<SysErrorError> }
  | { readonly kind: FailureKind.Shrank; readonly value: Bytes }
  | { readonly kind: FailureKind.ArchiveShrank }
  | { readonly kind: FailureKind.TarOrZip }
  | { readonly kind: FailureKind.OptionForZip; readonly value: string }
  | { readonly kind: FailureKind.TooManySymlinks }
  | { readonly kind: FailureKind.TooManyDirectories }
  | { readonly kind: FailureKind.Alloc };

export function failureFromTarErrorError(e: TarErrorError): Failure {
  "use inline";
  if (e.kind === TarErrorErrorKind.Alloc) return { kind: FailureKind.Alloc };
  return { kind: FailureKind.Tar, value: e };
}

export function failureFromZipErrorError(e: Pinned<ZipErrorError>): Failure {
  "use cold";
  if (e.problem.kind === ProblemKind.Alloc) return { kind: FailureKind.Alloc };
  return { kind: FailureKind.Zip, value: e };
}

export function failureFromErrorProblem(problem: Problem): Failure {
  "use cold";
  return failureFromZipErrorError(ZipErrorError.from(problem));
}

export function errorFromTarErrorError(e: TarErrorError): ArchiveErrorError {
  "use inline";
  if (e.kind === TarErrorErrorKind.Alloc) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.Fail };
}

export function errorFromSysErrorError(e: Pinned<SysErrorError>): ArchiveErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export class ThrownArchiveErrorError {
  constructor(readonly error: ArchiveErrorError) {}
}

export class ThrownErrorFailure {
  constructor(readonly error: Failure) {}
}

export class ThrownReadDataError {
  constructor(readonly error: ReadDataError) {}
}

export function viaErrorProblem<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownErrorFailure(failureFromErrorProblem(e.error));
  }
}

export function via_readDataErrorFromSysErrorError_ThrownSysErrorError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownReadDataError(readDataErrorFromSysErrorError(e.error));
  }
}

export function viaZipError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
  }
}

export function via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownArchiveErrorError(errorFromSysErrorError(e.error));
  }
}

export function viaSystemErrno<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSystemErrno)) throw e;
    throw new ThrownArchiveErrorError(errorFromSystemErrno(e.error));
  }
}

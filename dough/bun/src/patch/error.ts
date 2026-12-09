"use on demand";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { spawnErrorErrorName } from "../ahead.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import { FromFrom, type ParseErr } from "./index.ts";
import type { SpawnErrorError } from "../spawn/error.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";

export function errorFromParseErr(source: ParseErr): PatchErrorError {
  return { kind: ErrorKind.Parse, value: source };
}

export function errorFromSpawnErrorError(source: SpawnErrorError): PatchErrorError {
  return { kind: ErrorKind.Spawn, value: source };
}

export const enum ErrorKind {
  Sys,
  Parse,
  Spawn,
}
export type PatchErrorError =
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Parse; readonly value: ParseErr }
  | { readonly kind: ErrorKind.Spawn; readonly value: SpawnErrorError };

export function errorName(self: PatchErrorError): string {
  switch (self.kind) {
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Parse:
      return FromFrom(self.value);
    case ErrorKind.Spawn:
      return spawnErrorErrorName(self.value);
  }
}

export function errorErrNameName(self: PatchErrorError): Bytes {
  return bytesNear(errorName(self));
}

export function errorFromSysErrorError(e: Pinned<SysErrorError>): PatchErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export const enum ApplyErrorKind {
  Sys,
  /** The hunk's context and deleted lines match nowhere in the target file. */
  HunkDoesNotApply,
}
export type ApplyError =
  | { readonly kind: ApplyErrorKind.Sys; readonly value: Pinned<SysErrorError> }
  | { readonly kind: ApplyErrorKind.HunkDoesNotApply; readonly path: Bytes; readonly hunk: usize; readonly line: u32 };

export function applyErrorFrom(e: Pinned<SysErrorError>): ApplyError {
  return { kind: ApplyErrorKind.Sys, value: e };
}

export function applyErrorFmt(self: ApplyError, f: Formatter): true | null {
  if (self.kind === ApplyErrorKind.Sys) return self.value.fmt(f);
  const { path, hunk, line } = self;
  f.add(`hunk #${hunk} does not apply to ${asUtf8(path)} (expected at line ${line})`);
  return true;
}

export class ThrownApplyError {
  constructor(readonly error: ApplyError) {}
}

export class ThrownPatchErrorError implements Value {
  constructor(readonly error: PatchErrorError) {}
}

export function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownApplyError(applyErrorFrom(e.error));
  }
}

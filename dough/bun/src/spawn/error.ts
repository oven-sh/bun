"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { type CoreError, equalsError as errorEqualsError, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import "../bun-core/output.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import { errorName as spawnSysErrorErrorName } from "../spawn-sys/error.ts";

export function equalsError(error: SpawnErrorError, error2: SpawnErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.Sys:
      return error2.kind === ErrorKind.Sys && error.value === error2.value;
    case ErrorKind.Core:
      return error2.kind === ErrorKind.Core && errorEqualsError(error.value, error2.value);
    case ErrorKind.SpawnSys:
      return error2.kind === ErrorKind.SpawnSys;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
  }
}

export function errorFrom(): SpawnErrorError {
  return { kind: ErrorKind.SpawnSys };
}

export const enum ErrorKind {
  Sys,
  Core,
  SpawnSys,
  Alloc,
}
export type SpawnErrorError =
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.SpawnSys }
  | { readonly kind: ErrorKind.Alloc };

export function errorName(self: SpawnErrorError): string {
  switch (self.kind) {
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.SpawnSys:
      return spawnSysErrorErrorName();
    case ErrorKind.Alloc:
      return "OutOfMemory";
  }
}

export function errorErrNameName(self: SpawnErrorError): Bytes {
  return bytesOf(errorName(self));
}

export class ThrownSpawnErrorError {
  constructor(readonly error: SpawnErrorError) {}
}

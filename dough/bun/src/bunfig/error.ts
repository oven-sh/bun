"use on demand";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import "../bun-core/output.ts";
import { type ParsersErrorError, equalsError as errorEqualsError, errorName as parsersErrorErrorName } from "../parsers/error.ts";

export function equalsError(error: BunfigErrorError, error2: BunfigErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.InvalidBunfig:
      return error2.kind === ErrorKind.InvalidBunfig;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
    case ErrorKind.Parse:
      return error2.kind === ErrorKind.Parse && errorEqualsError(error.value, error2.value);
  }
}

export function errorFrom(source: ParsersErrorError): BunfigErrorError {
  return { kind: ErrorKind.Parse, value: source };
}

export const enum ErrorKind {
  InvalidBunfig,
  Alloc,
  Parse,
}
export type BunfigErrorError =
  | { readonly kind: ErrorKind.InvalidBunfig }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Parse; readonly value: ParsersErrorError };

export function errorName(self: BunfigErrorError): string {
  "use inline";
  switch (self.kind) {
    case ErrorKind.InvalidBunfig:
      return "Invalid Bunfig";
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Parse:
      return parsersErrorErrorName(self.value);
  }
}

export function errorErrNameName(self: BunfigErrorError): Bytes {
  "use inline";
  return bytesNear(errorName(self));
}

export class ThrownBunfigErrorError implements Value {
  constructor(readonly error: BunfigErrorError) {}
}

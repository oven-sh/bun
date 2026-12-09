"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import {
  type CoreError,
  equalsError as errorEqualsError,
  errorFmt as errorErrorFmt,
  errorName as bunCoreErrorErrorName,
} from "../bun-core/error.ts";

export function equalsError(error: JsPrinterErrorError, error2: JsPrinterErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.WriteFailed:
      return error2.kind === ErrorKind.WriteFailed;
    case ErrorKind.StackOverflow:
      return error2.kind === ErrorKind.StackOverflow;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
    case ErrorKind.Core:
      return error2.kind === ErrorKind.Core && errorEqualsError(error.value, error2.value);
  }
}

export function errorFmt(self: JsPrinterErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.WriteFailed:
      formatter.add("WriteFailed");
      return true;
    case ErrorKind.StackOverflow:
      formatter.add("StackOverflow");
      return true;
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
    case ErrorKind.Core:
      return errorErrorFmt(self.value, formatter);
  }
}

export function errorFrom(source: CoreError): JsPrinterErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export const enum ErrorKind {
  WriteFailed,
  StackOverflow,
  Alloc,
  Core,
}
export type JsPrinterErrorError =
  | { readonly kind: ErrorKind.WriteFailed }
  | { readonly kind: ErrorKind.StackOverflow }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError };

export function errorName(self: JsPrinterErrorError): string {
  "use inline";
  switch (self.kind) {
    case ErrorKind.WriteFailed:
      return "WriteFailed";
    case ErrorKind.StackOverflow:
      return "StackOverflow";
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
  }
}

export class ThrownJsPrinterErrorError implements Value {
  constructor(readonly error: JsPrinterErrorError) {}
}

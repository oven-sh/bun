"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { type CoreError, errorFmt as errorErrorFmt, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";

export function errorFmt(self: UrlErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.InvalidURL:
      formatter.add("InvalidURL");
      return true;
    case ErrorKind.DecodingError:
      formatter.add("DecodingError");
      return true;
    case ErrorKind.Core:
      return errorErrorFmt(self.value, formatter);
  }
}

export function errorFrom(source: CoreError): UrlErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export const enum ErrorKind {
  InvalidURL,
  DecodingError,
  Core,
}
export type UrlErrorError =
  | { readonly kind: ErrorKind.InvalidURL }
  | { readonly kind: ErrorKind.DecodingError }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError };

export function errorName(self: UrlErrorError): string {
  "use inline";
  switch (self.kind) {
    case ErrorKind.InvalidURL:
      return "InvalidURL";
    case ErrorKind.DecodingError:
      return "DecodingError";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
  }
}

export class ThrownUrlErrorError implements Value {
  constructor(readonly error: UrlErrorError) {}
}

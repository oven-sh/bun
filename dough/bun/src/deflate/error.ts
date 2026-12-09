"use on demand";

export function equalsError(error: DeflateErrorError, error2: DeflateErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.InsufficientSpace:
      return error2.kind === ErrorKind.InsufficientSpace;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
  }
}

export const enum ErrorKind {
  InsufficientSpace,
  Alloc,
}
export type DeflateErrorError = { readonly kind: ErrorKind.InsufficientSpace } | { readonly kind: ErrorKind.Alloc };

export class ThrownDeflateErrorError {
  constructor(readonly error: DeflateErrorError) {}
}

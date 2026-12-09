"use on demand";

export const enum ErrorKind {
  RequestBodyTooLarge,
  Alloc,
  Sys,
}
export type UwsSysErrorError =
  { readonly kind: ErrorKind.RequestBodyTooLarge } | { readonly kind: ErrorKind.Alloc } | { readonly kind: ErrorKind.Sys };

export class ThrownUwsSysErrorError {
  constructor(readonly error: UwsSysErrorError) {}
}

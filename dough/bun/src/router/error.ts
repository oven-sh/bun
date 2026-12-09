"use on demand";

const enum ErrorKind {
  Sys,
  Alloc,
}
type RouterErrorError = { readonly kind: ErrorKind.Sys } | { readonly kind: ErrorKind.Alloc };

export class ThrownRouterErrorError {
  constructor(readonly error: RouterErrorError) {}
}

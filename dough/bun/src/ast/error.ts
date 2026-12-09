"use on demand";

export const enum ErrorKind {
  StackOverflow,
  SyntaxError,
  ModuleNotFound,
  Alloc,
}
export type AstErrorError =
  | { readonly kind: ErrorKind.StackOverflow }
  | { readonly kind: ErrorKind.SyntaxError }
  | { readonly kind: ErrorKind.ModuleNotFound }
  | { readonly kind: ErrorKind.Alloc };

export function errorName(self: AstErrorError): string {
  "use inline";
  switch (self.kind) {
    case ErrorKind.StackOverflow:
      return "StackOverflow";
    case ErrorKind.SyntaxError:
      return "SyntaxError";
    case ErrorKind.ModuleNotFound:
      return "ModuleNotFound";
    case ErrorKind.Alloc:
      return "OutOfMemory";
  }
}

export class ThrownAstErrorError {
  constructor(readonly error: AstErrorError) {}
}

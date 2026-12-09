"use on demand";

export const enum ErrorKind {
  UnexpectedToken,
  TooManyBraces,
  Unsupported,
  Expected,
  Unexpected,
  Unknown,
  Lex,
  NestingTooDeep,
  Alloc,
}
export type ShellParserErrorError =
  | { readonly kind: ErrorKind.UnexpectedToken }
  | { readonly kind: ErrorKind.TooManyBraces }
  | { readonly kind: ErrorKind.Unsupported }
  | { readonly kind: ErrorKind.Expected }
  | { readonly kind: ErrorKind.Unexpected }
  | { readonly kind: ErrorKind.Unknown }
  | { readonly kind: ErrorKind.Lex }
  | { readonly kind: ErrorKind.NestingTooDeep }
  | { readonly kind: ErrorKind.Alloc };

export function errorName(self: ShellParserErrorError): string {
  switch (self.kind) {
    case ErrorKind.UnexpectedToken:
      return "UnexpectedToken";
    case ErrorKind.TooManyBraces:
      return "TooManyBraces";
    case ErrorKind.Unsupported:
      return "Unsupported";
    case ErrorKind.Expected:
      return "Expected";
    case ErrorKind.Unexpected:
      return "Unexpected";
    case ErrorKind.Unknown:
      return "Unknown";
    case ErrorKind.Lex:
      return "Lex";
    case ErrorKind.NestingTooDeep:
      return "NestingTooDeep";
    case ErrorKind.Alloc:
      return "OutOfMemory";
  }
}

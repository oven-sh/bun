"use on demand";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import "../bun-core/output.ts";

export function equalsError(error: ParsersErrorError, error2: ParsersErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.StackOverflow:
      return error2.kind === ErrorKind.StackOverflow;
    case ErrorKind.SyntaxError:
      return error2.kind === ErrorKind.SyntaxError;
    case ErrorKind.ParserError:
      return error2.kind === ErrorKind.ParserError;
    case ErrorKind.UTF8Fail:
      return error2.kind === ErrorKind.UTF8Fail;
    case ErrorKind.NeedsWiderEncoding:
      return error2.kind === ErrorKind.NeedsWiderEncoding;
    case ErrorKind.UnexpectedSyntax:
      return error2.kind === ErrorKind.UnexpectedSyntax;
    case ErrorKind.JSONStringsMustUseDoubleQuotes:
      return error2.kind === ErrorKind.JSONStringsMustUseDoubleQuotes;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
  }
}

export function errorFmt(self: ParsersErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.StackOverflow:
      formatter.add("StackOverflow");
      return true;
    case ErrorKind.SyntaxError:
      formatter.add("SyntaxError");
      return true;
    case ErrorKind.ParserError:
      formatter.add("ParserError");
      return true;
    case ErrorKind.UTF8Fail:
      formatter.add("UTF8Fail");
      return true;
    case ErrorKind.NeedsWiderEncoding:
      formatter.add("NeedsWiderEncoding");
      return true;
    case ErrorKind.UnexpectedSyntax:
      formatter.add("UnexpectedSyntax");
      return true;
    case ErrorKind.JSONStringsMustUseDoubleQuotes:
      formatter.add("JSONStringsMustUseDoubleQuotes");
      return true;
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
  }
}

export function errorFrom_1(): ParsersErrorError {
  return { kind: ErrorKind.Alloc };
}

export const enum ErrorKind {
  StackOverflow,
  SyntaxError,
  ParserError,
  UTF8Fail,
  /**
   * The input's narrow encoding cannot hold the result (a Latin-1 XML
   * document with a character reference above U+00FF); parse it again
   * as UTF-8.
   */
  NeedsWiderEncoding,
  UnexpectedSyntax,
  JSONStringsMustUseDoubleQuotes,
  Alloc,
}
export type ParsersErrorError =
  | { readonly kind: ErrorKind.StackOverflow }
  | { readonly kind: ErrorKind.SyntaxError }
  | { readonly kind: ErrorKind.ParserError }
  | { readonly kind: ErrorKind.UTF8Fail }
  | { readonly kind: ErrorKind.NeedsWiderEncoding }
  | { readonly kind: ErrorKind.UnexpectedSyntax }
  | { readonly kind: ErrorKind.JSONStringsMustUseDoubleQuotes }
  | { readonly kind: ErrorKind.Alloc };

export function errorName(self: ParsersErrorError): string {
  switch (self.kind) {
    case ErrorKind.StackOverflow:
      return "StackOverflow";
    case ErrorKind.SyntaxError:
      return "SyntaxError";
    case ErrorKind.ParserError:
      return "ParserError";
    case ErrorKind.UTF8Fail:
      return "UTF8Fail";
    case ErrorKind.NeedsWiderEncoding:
      return "NeedsWiderEncoding";
    case ErrorKind.UnexpectedSyntax:
      return "UnexpectedSyntax";
    case ErrorKind.JSONStringsMustUseDoubleQuotes:
      return "JSONStringsMustUseDoubleQuotes";
    case ErrorKind.Alloc:
      return "OutOfMemory";
  }
}

export function errorFrom_42(): ParsersErrorError {
  return { kind: ErrorKind.SyntaxError };
}

export function errorErrNameName(self: ParsersErrorError): Bytes {
  return bytesNear(errorName(self));
}

export class ThrownParsersErrorError implements Value {
  constructor(readonly error: ParsersErrorError) {}
}

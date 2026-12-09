"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import { type CoreError, errorFmt as errorErrorFmt, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import { FromFrom, type JsParserLexerError, ThrownJsParserLexerError, errorFmt as lexerErrorFmt } from "./lexer.ts";

export function errorFmt(self: JsParserErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.SyntaxError:
      formatter.add("SyntaxError");
      return true;
    case ErrorKind.StackOverflow:
      formatter.add("StackOverflow");
      return true;
    case ErrorKind.Backtrack:
      formatter.add("Backtrack");
      return true;
    case ErrorKind.MacroFailed:
      formatter.add("MacroFailed");
      return true;
    case ErrorKind.Lexer:
      return lexerErrorFmt(self.value, formatter);
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
    case ErrorKind.Core:
      return errorErrorFmt(self.value, formatter);
  }
}

export function errorFromJsParserLexerError(source: JsParserLexerError): JsParserErrorError {
  return { kind: ErrorKind.Lexer, value: source };
}

export const enum ErrorKind {
  SyntaxError,
  StackOverflow,
  Backtrack,
  MacroFailed,
  Lexer,
  Alloc,
  Core,
}
export type JsParserErrorError =
  | { readonly kind: ErrorKind.SyntaxError }
  | { readonly kind: ErrorKind.StackOverflow }
  | { readonly kind: ErrorKind.Backtrack }
  | { readonly kind: ErrorKind.MacroFailed }
  | { readonly kind: ErrorKind.Lexer; readonly value: JsParserLexerError }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError };

export function errorName(self: JsParserErrorError): string {
  switch (self.kind) {
    case ErrorKind.SyntaxError:
      return "SyntaxError";
    case ErrorKind.StackOverflow:
      return "StackOverflow";
    case ErrorKind.Backtrack:
      return "Backtrack";
    case ErrorKind.MacroFailed:
      return "MacroFailed";
    case ErrorKind.Lexer:
      return FromFrom(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
  }
}

export function errorFrom(): JsParserErrorError {
  return { kind: ErrorKind.SyntaxError };
}

export class ThrownJsParserErrorError {
  constructor(readonly error: JsParserErrorError) {}
}

export function viaJsParserLexerError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsParserLexerError)) throw e;
    throw new ThrownJsParserErrorError(errorFromJsParserLexerError(e.error));
  }
}

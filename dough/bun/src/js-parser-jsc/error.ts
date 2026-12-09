"use on demand";
import { bundlerErrorErrorName, resolverErrorErrorName } from "../ahead.ts";
import { FromFrom, type ToJSError } from "../ast/nodes.ts";
import { type CoreError, ThrownErrorError, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import type { BundlerErrorError } from "../bundler/error.ts";
import { type JscErrorError, errorName as jscErrorErrorName } from "../jsc/error.ts";
import type { ResolverErrorError } from "../resolver/error.ts";

function errorFromErrorError(source: CoreError): JsParserJscErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export function errorFromResolverErrorError(source: ResolverErrorError): JsParserJscErrorError {
  return { kind: ErrorKind.Resolver, value: source };
}

export function errorFromToJSError(source: ToJSError): JsParserJscErrorError {
  return { kind: ErrorKind.ToJs, value: source };
}

export const enum ErrorKind {
  ModuleNotFound,
  MacroNotFound,
  MacroLoadError,
  MacroFailed,
  Alloc,
  Core,
  Jsc,
  Bundler,
  Resolver,
  ToJs,
}
export type JsParserJscErrorError =
  | { readonly kind: ErrorKind.ModuleNotFound }
  | { readonly kind: ErrorKind.MacroNotFound }
  | { readonly kind: ErrorKind.MacroLoadError }
  | { readonly kind: ErrorKind.MacroFailed }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.Jsc; readonly value: JscErrorError }
  | { readonly kind: ErrorKind.Bundler; readonly value: BundlerErrorError }
  | { readonly kind: ErrorKind.Resolver; readonly value: ResolverErrorError }
  | { readonly kind: ErrorKind.ToJs; readonly value: ToJSError };

export function errorName(self: JsParserJscErrorError): string {
  switch (self.kind) {
    case ErrorKind.ModuleNotFound:
      return "ModuleNotFound";
    case ErrorKind.MacroNotFound:
      return "MacroNotFound";
    case ErrorKind.MacroLoadError:
      return "MacroLoadError";
    case ErrorKind.MacroFailed:
      return "MacroFailed";
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.Jsc:
      return jscErrorErrorName(self.value);
    case ErrorKind.Bundler:
      return bundlerErrorErrorName(self.value);
    case ErrorKind.Resolver:
      return resolverErrorErrorName(self.value);
    case ErrorKind.ToJs:
      return FromFrom(self.value);
  }
}

export class ThrownJsParserJscErrorError {
  constructor(readonly error: JsParserJscErrorError) {}
}

export function viaError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownJsParserJscErrorError(errorFromErrorError(e.error));
  }
}

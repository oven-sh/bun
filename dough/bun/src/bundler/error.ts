"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import {
  type CoreError,
  ErrorTag,
  ThrownErrorError,
  errorFmt as bunCoreErrorErrorFmt,
  errorName as bunCoreErrorErrorName,
} from "../bun-core/error.ts";
import { JsError } from "../bun-core/global.ts";
import "../bun-core/output.ts";
import { LinkError, ThrownLinkError } from "./linker-context.ts";
import { FromFrom, outputFileListErrorFmt } from "./linker-context/output-file-list-builder.ts";
import { type DotenvErrorError, errorFmt as dotenvErrorErrorFmt, errorName as dotenvErrorErrorName } from "../dotenv/error.ts";
import { systemErrnoFmt } from "../errno/index.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import {
  type JsParserErrorError,
  ThrownJsParserErrorError,
  errorFmt as jsParserErrorErrorFmt,
  errorName as jsParserErrorErrorName,
} from "../js-parser/error.ts";
import {
  ErrorKind as JsPrinterErrorErrorKind,
  type JsPrinterErrorError,
  errorFmt as jsPrinterErrorErrorFmt,
  errorName as jsPrinterErrorErrorName,
} from "../js-printer/error.ts";
import {
  type OptionsTypesErrorError,
  errorFmt as optionsTypesErrorErrorFmt,
  errorName as optionsTypesErrorErrorName,
} from "../options-types/error.ts";
import { type ParsersErrorError, errorFmt as parsersErrorErrorFmt, errorName as parsersErrorErrorName } from "../parsers/error.ts";
import { type ExternalError, errorFrom as json5ErrorFrom } from "../parsers/json5.ts";
import { ThrownYamlParseError, type YamlParseError, errorFrom as yamlErrorFrom } from "../parsers/yaml.ts";
import {
  type ResolverErrorError,
  ThrownResolverErrorError,
  errorFmt as resolverErrorErrorFmt,
  errorName as resolverErrorErrorName,
} from "../resolver/error.ts";
import { type SourcemapErrorError, errorFmt as sourcemapErrorErrorFmt, errorName as sourcemapErrorErrorName } from "../sourcemap/error.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { systemErrnoFrom } from "../sys/index.ts";
import { type UrlErrorError, errorFmt as urlErrorErrorFmt, errorName as urlErrorErrorName } from "../url/error.ts";

export function errorFmt(self: BundlerErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.ModuleNotFound:
      formatter.add("ModuleNotFound");
      return true;
    case ErrorKind.BuildFailed:
      formatter.add("BuildFailed");
      return true;
    case ErrorKind.CompilationFailed:
      formatter.add("CompilationFailed");
      return true;
    case ErrorKind.Plugin:
      formatter.add("Plugin");
      return true;
    case ErrorKind.InvalidCssImport:
      formatter.add("InvalidCssImport");
      return true;
    case ErrorKind.PrintError:
      formatter.add("PrintError");
      return true;
    case ErrorKind.WriteFailed:
      formatter.add("WriteFailed");
      return true;
    case ErrorKind.DuplicateOutputPath:
      formatter.add("DuplicateOutputPath");
      return true;
    case ErrorKind.MultipleOutputFilesWithoutOutputDir:
      formatter.add("MultipleOutputFilesWithoutOutputDir");
      return true;
    case ErrorKind.InvalidJSON:
      formatter.add("InvalidJSON");
      return true;
    case ErrorKind.Fail:
      formatter.add("Fail");
      return true;
    case ErrorKind.ParserError:
      formatter.add("ParserError");
      return true;
    case ErrorKind.SyntaxError:
      formatter.add("SyntaxError");
      return true;
    case ErrorKind.MinifyError:
      formatter.add("MinifyError");
      return true;
    case ErrorKind.InvalidNativePlugin:
      formatter.add("InvalidNativePlugin");
      return true;
    case ErrorKind.EmptyAST:
      formatter.add("EmptyAST");
      return true;
    case ErrorKind.FormatError:
      formatter.add("FormatError");
      return true;
    case ErrorKind.ResolveMessage:
      formatter.add("ResolveMessage");
      return true;
    case ErrorKind.Js:
      formatter.add("JSError");
      return true;
    case ErrorKind.Sys:
      return systemErrnoFmt(self.value, formatter);
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
    case ErrorKind.Core:
      return bunCoreErrorErrorFmt(self.value, formatter);
    case ErrorKind.JsPrinter:
      return jsPrinterErrorErrorFmt(self.value, formatter);
    case ErrorKind.Resolver:
      return resolverErrorErrorFmt(self.value, formatter);
    case ErrorKind.Dotenv:
      return dotenvErrorErrorFmt(self.value, formatter);
    case ErrorKind.JsParser:
      return jsParserErrorErrorFmt(self.value, formatter);
    case ErrorKind.Parsers:
      return parsersErrorErrorFmt(self.value, formatter);
    case ErrorKind.Sourcemap:
      return sourcemapErrorErrorFmt(self.value, formatter);
    case ErrorKind.Url:
      return urlErrorErrorFmt(self.value, formatter);
    case ErrorKind.OptionsTypes:
      return optionsTypesErrorErrorFmt(self.value, formatter);
    case ErrorKind.OutputFileList:
      return outputFileListErrorFmt(formatter);
  }
}

export function errorFromDotenvErrorError(source: DotenvErrorError): BundlerErrorError {
  return { kind: ErrorKind.Dotenv, value: source };
}

function errorFromErrorError(source: CoreError): BundlerErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export function errorFromJsParserErrorError(source: JsParserErrorError): BundlerErrorError {
  return { kind: ErrorKind.JsParser, value: source };
}

export function errorFromJsPrinterErrorError(source: JsPrinterErrorError): BundlerErrorError {
  return { kind: ErrorKind.JsPrinter, value: source };
}

export function errorFrom(): BundlerErrorError {
  return { kind: ErrorKind.OutputFileList };
}

export function errorFromParsersErrorError(source: ParsersErrorError): BundlerErrorError {
  return { kind: ErrorKind.Parsers, value: source };
}

export function errorFromResolverErrorError(source: ResolverErrorError): BundlerErrorError {
  return { kind: ErrorKind.Resolver, value: source };
}

export function errorFromSourcemapErrorError(source: SourcemapErrorError): BundlerErrorError {
  return { kind: ErrorKind.Sourcemap, value: source };
}

export const enum ErrorKind {
  ModuleNotFound,
  BuildFailed,
  CompilationFailed,
  Plugin,
  InvalidCssImport,
  PrintError,
  WriteFailed,
  DuplicateOutputPath,
  MultipleOutputFilesWithoutOutputDir,
  InvalidJSON,
  Fail,
  ParserError,
  SyntaxError,
  MinifyError,
  InvalidNativePlugin,
  EmptyAST,
  FormatError,
  ResolveMessage,
  Js,
  Sys,
  Alloc,
  Core,
  JsPrinter,
  Resolver,
  Dotenv,
  JsParser,
  Parsers,
  Sourcemap,
  Url,
  OptionsTypes,
  OutputFileList,
}
export type BundlerErrorError =
  | { readonly kind: ErrorKind.ModuleNotFound }
  | { readonly kind: ErrorKind.BuildFailed }
  | { readonly kind: ErrorKind.CompilationFailed }
  | { readonly kind: ErrorKind.Plugin }
  | { readonly kind: ErrorKind.InvalidCssImport }
  | { readonly kind: ErrorKind.PrintError }
  | { readonly kind: ErrorKind.WriteFailed }
  | { readonly kind: ErrorKind.DuplicateOutputPath }
  | { readonly kind: ErrorKind.MultipleOutputFilesWithoutOutputDir }
  | { readonly kind: ErrorKind.InvalidJSON }
  | { readonly kind: ErrorKind.Fail }
  | { readonly kind: ErrorKind.ParserError }
  | { readonly kind: ErrorKind.SyntaxError }
  | { readonly kind: ErrorKind.MinifyError }
  | { readonly kind: ErrorKind.InvalidNativePlugin }
  | { readonly kind: ErrorKind.EmptyAST }
  | { readonly kind: ErrorKind.FormatError }
  | { readonly kind: ErrorKind.ResolveMessage }
  | { readonly kind: ErrorKind.Js; readonly value: JsError }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.JsPrinter; readonly value: JsPrinterErrorError }
  | { readonly kind: ErrorKind.Resolver; readonly value: ResolverErrorError }
  | { readonly kind: ErrorKind.Dotenv; readonly value: DotenvErrorError }
  | { readonly kind: ErrorKind.JsParser; readonly value: JsParserErrorError }
  | { readonly kind: ErrorKind.Parsers; readonly value: ParsersErrorError }
  | { readonly kind: ErrorKind.Sourcemap; readonly value: SourcemapErrorError }
  | { readonly kind: ErrorKind.Url; readonly value: UrlErrorError }
  | { readonly kind: ErrorKind.OptionsTypes; readonly value: OptionsTypesErrorError }
  | { readonly kind: ErrorKind.OutputFileList };

export function errorFromTrue(given: true): BundlerErrorError {
  return { kind: ErrorKind.WriteFailed };
}

export function errorFromSysErrorError(e: Pinned<SysErrorError>): BundlerErrorError {
  return { kind: ErrorKind.Sys, value: systemErrnoFrom(e) };
}

export function errorFromBundlerErrorError(e: BundlerErrorError): JsPrinterErrorError {
  switch (e.kind) {
    case ErrorKind.JsPrinter:
      return e.value;
    case ErrorKind.Core: {
      const inner = e.value;
      return { kind: JsPrinterErrorErrorKind.Core, value: inner };
    }
    case ErrorKind.Alloc:
      return { kind: JsPrinterErrorErrorKind.Alloc };
    case ErrorKind.WriteFailed:
      return { kind: JsPrinterErrorErrorKind.WriteFailed };
    default:
      return { kind: JsPrinterErrorErrorKind.Core, value: { kind: ErrorTag.Unexpected } };
  }
}

function errorFromLinkError(e: LinkError): BundlerErrorError {
  "use inline";
  if (e === LinkError.OutOfMemory) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.BuildFailed };
}

export function errorName(self: BundlerErrorError): string {
  switch (self.kind) {
    case ErrorKind.ModuleNotFound:
      return "ModuleNotFound";
    case ErrorKind.BuildFailed:
      return "BuildFailed";
    case ErrorKind.CompilationFailed:
      return "CompilationFailed";
    case ErrorKind.Plugin:
      return "Plugin";
    case ErrorKind.InvalidCssImport:
      return "InvalidCssImport";
    case ErrorKind.PrintError:
      return "PrintError";
    case ErrorKind.WriteFailed:
      return "WriteFailed";
    case ErrorKind.DuplicateOutputPath:
      return "DuplicateOutputPath";
    case ErrorKind.MultipleOutputFilesWithoutOutputDir:
      return "MultipleOutputFilesWithoutOutputDir";
    case ErrorKind.InvalidJSON:
      return "InvalidJSON";
    case ErrorKind.Fail:
      return "Fail";
    case ErrorKind.ParserError:
      return "ParserError";
    case ErrorKind.SyntaxError:
      return "SyntaxError";
    case ErrorKind.MinifyError:
      return "MinifyError";
    case ErrorKind.InvalidNativePlugin:
      return "InvalidNativePlugin";
    case ErrorKind.EmptyAST:
      return "EmptyAST";
    case ErrorKind.FormatError:
      return "FormatError";
    case ErrorKind.ResolveMessage:
      return "ResolveMessage";
    case ErrorKind.Js:
      if (self.value === JsError.OutOfMemory) return "OutOfMemory";
      return "JSError";
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.JsPrinter:
      return jsPrinterErrorErrorName(self.value);
    case ErrorKind.Resolver:
      return resolverErrorErrorName(self.value);
    case ErrorKind.Dotenv:
      return dotenvErrorErrorName(self.value);
    case ErrorKind.JsParser:
      return jsParserErrorErrorName(self.value);
    case ErrorKind.Parsers:
      return parsersErrorErrorName(self.value);
    case ErrorKind.Sourcemap:
      return sourcemapErrorErrorName(self.value);
    case ErrorKind.Url:
      return urlErrorErrorName(self.value);
    case ErrorKind.OptionsTypes:
      return optionsTypesErrorErrorName(self.value);
    case ErrorKind.OutputFileList:
      return FromFrom();
  }
}

export function errorErrNameName(self: BundlerErrorError): Bytes {
  return bytesNear(errorName(self));
}

function errorFromYamlParseError(e: YamlParseError): BundlerErrorError {
  "use inline";
  return { kind: ErrorKind.Parsers, value: yamlErrorFrom(e) };
}

export function errorFromExternalError(e: ExternalError): BundlerErrorError {
  "use inline";
  return { kind: ErrorKind.Parsers, value: json5ErrorFrom(e) };
}

export class ThrownBundlerErrorError {
  constructor(readonly error: BundlerErrorError) {}
}

export function viaError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownBundlerErrorError(errorFromErrorError(e.error));
  }
}

export function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownBundlerErrorError(errorFromSysErrorError(e.error));
  }
}

export function viaResolverError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    throw new ThrownBundlerErrorError(errorFromResolverErrorError(e.error));
  }
}

export function viaLinkError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownLinkError)) throw e;
    throw new ThrownBundlerErrorError(errorFromLinkError(e.error));
  }
}

export function viaJsParserError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    throw new ThrownBundlerErrorError(errorFromJsParserErrorError(e.error));
  }
}

export function viaYamlParseError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownYamlParseError)) throw e;
    throw new ThrownBundlerErrorError(errorFromYamlParseError(e.error));
  }
}

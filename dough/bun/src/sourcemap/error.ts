"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import { type CoreError, errorFmt as errorErrorFmt, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";

export function errorFmt(self: SourcemapErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.MissingGeneratedColumnValue:
      formatter.add("MissingGeneratedColumnValue");
      return true;
    case ErrorKind.InvalidGeneratedColumnValue:
      formatter.add("InvalidGeneratedColumnValue");
      return true;
    case ErrorKind.InvalidSourceIndexDelta:
      formatter.add("InvalidSourceIndexDelta");
      return true;
    case ErrorKind.InvalidSourceIndexValue:
      formatter.add("InvalidSourceIndexValue");
      return true;
    case ErrorKind.MissingOriginalLine:
      formatter.add("MissingOriginalLine");
      return true;
    case ErrorKind.InvalidOriginalLineValue:
      formatter.add("InvalidOriginalLineValue");
      return true;
    case ErrorKind.MissingOriginalColumnValue:
      formatter.add("MissingOriginalColumnValue");
      return true;
    case ErrorKind.InvalidOriginalColumnValue:
      formatter.add("InvalidOriginalColumnValue");
      return true;
    case ErrorKind.InvalidNameIndexDelta:
      formatter.add("InvalidNameIndexDelta");
      return true;
    case ErrorKind.InvalidBase64:
      formatter.add("InvalidBase64");
      return true;
    case ErrorKind.UnsupportedFormat:
      formatter.add("UnsupportedFormat");
      return true;
    case ErrorKind.InvalidJSON:
      formatter.add("InvalidJSON");
      return true;
    case ErrorKind.UnsupportedVersion:
      formatter.add("UnsupportedVersion");
      return true;
    case ErrorKind.InvalidSourceMap:
      formatter.add("InvalidSourceMap");
      return true;
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
    case ErrorKind.Core:
      return errorErrorFmt(self.value, formatter);
  }
}

export function errorFrom(source: CoreError): SourcemapErrorError {
  return { kind: ErrorKind.Core, value: source };
}

export const enum ErrorKind {
  MissingGeneratedColumnValue,
  InvalidGeneratedColumnValue,
  InvalidSourceIndexDelta,
  InvalidSourceIndexValue,
  MissingOriginalLine,
  InvalidOriginalLineValue,
  MissingOriginalColumnValue,
  InvalidOriginalColumnValue,
  InvalidNameIndexDelta,
  InvalidBase64,
  UnsupportedFormat,
  InvalidJSON,
  UnsupportedVersion,
  InvalidSourceMap,
  Alloc,
  Core,
}
export type SourcemapErrorError =
  | { readonly kind: ErrorKind.MissingGeneratedColumnValue }
  | { readonly kind: ErrorKind.InvalidGeneratedColumnValue }
  | { readonly kind: ErrorKind.InvalidSourceIndexDelta }
  | { readonly kind: ErrorKind.InvalidSourceIndexValue }
  | { readonly kind: ErrorKind.MissingOriginalLine }
  | { readonly kind: ErrorKind.InvalidOriginalLineValue }
  | { readonly kind: ErrorKind.MissingOriginalColumnValue }
  | { readonly kind: ErrorKind.InvalidOriginalColumnValue }
  | { readonly kind: ErrorKind.InvalidNameIndexDelta }
  | { readonly kind: ErrorKind.InvalidBase64 }
  | { readonly kind: ErrorKind.UnsupportedFormat }
  | { readonly kind: ErrorKind.InvalidJSON }
  | { readonly kind: ErrorKind.UnsupportedVersion }
  | { readonly kind: ErrorKind.InvalidSourceMap }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError };

/** What a `ParseFail` reports to the user. */
export function errorMessage(self: SourcemapErrorError): string {
  switch (self.kind) {
    case ErrorKind.MissingGeneratedColumnValue:
      return "Missing generated column value";
    case ErrorKind.InvalidGeneratedColumnValue:
      return "Invalid generated column value";
    case ErrorKind.InvalidSourceIndexDelta:
      return "Invalid source index delta";
    case ErrorKind.InvalidSourceIndexValue:
      return "Invalid source index value";
    case ErrorKind.MissingOriginalLine:
      return "Missing original line";
    case ErrorKind.InvalidOriginalLineValue:
      return "Invalid original line value";
    case ErrorKind.MissingOriginalColumnValue:
      return "Missing original column value";
    case ErrorKind.InvalidOriginalColumnValue:
      return "Invalid original column value";
    case ErrorKind.InvalidNameIndexDelta:
      return "Invalid name index delta";
    case ErrorKind.InvalidBase64:
      return "Invalid base64";
    case ErrorKind.UnsupportedFormat:
      return "Unsupported source map format";
    case ErrorKind.InvalidJSON:
      return "Invalid source map JSON";
    case ErrorKind.UnsupportedVersion:
      return "Unsupported source map version";
    case ErrorKind.InvalidSourceMap:
      return "Invalid source map";
    case ErrorKind.Alloc:
      return "Out of memory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
  }
}

export function errorName(self: SourcemapErrorError): string {
  switch (self.kind) {
    case ErrorKind.MissingGeneratedColumnValue:
      return "MissingGeneratedColumnValue";
    case ErrorKind.InvalidGeneratedColumnValue:
      return "InvalidGeneratedColumnValue";
    case ErrorKind.InvalidSourceIndexDelta:
      return "InvalidSourceIndexDelta";
    case ErrorKind.InvalidSourceIndexValue:
      return "InvalidSourceIndexValue";
    case ErrorKind.MissingOriginalLine:
      return "MissingOriginalLine";
    case ErrorKind.InvalidOriginalLineValue:
      return "InvalidOriginalLineValue";
    case ErrorKind.MissingOriginalColumnValue:
      return "MissingOriginalColumnValue";
    case ErrorKind.InvalidOriginalColumnValue:
      return "InvalidOriginalColumnValue";
    case ErrorKind.InvalidNameIndexDelta:
      return "InvalidNameIndexDelta";
    case ErrorKind.InvalidBase64:
      return "InvalidBase64";
    case ErrorKind.UnsupportedFormat:
      return "UnsupportedFormat";
    case ErrorKind.InvalidJSON:
      return "InvalidJSON";
    case ErrorKind.UnsupportedVersion:
      return "UnsupportedVersion";
    case ErrorKind.InvalidSourceMap:
      return "InvalidSourceMap";
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
  }
}

export class ThrownSourcemapErrorError implements Value {
  constructor(readonly error: SourcemapErrorError) {}
}

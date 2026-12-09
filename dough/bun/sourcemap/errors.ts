export const enum Error {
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

/** What a `ParseFail` reports to the user. */
export function errorMessage(error: Error): string {
  switch (error) {
    case Error.MissingGeneratedColumnValue:
      return "Missing generated column value";
    case Error.InvalidGeneratedColumnValue:
      return "Invalid generated column value";
    case Error.InvalidSourceIndexDelta:
      return "Invalid source index delta";
    case Error.InvalidSourceIndexValue:
      return "Invalid source index value";
    case Error.MissingOriginalLine:
      return "Missing original line";
    case Error.InvalidOriginalLineValue:
      return "Invalid original line value";
    case Error.MissingOriginalColumnValue:
      return "Missing original column value";
    case Error.InvalidOriginalColumnValue:
      return "Invalid original column value";
    case Error.InvalidNameIndexDelta:
      return "Invalid name index delta";
    case Error.InvalidBase64:
      return "Invalid base64";
    case Error.UnsupportedFormat:
      return "Unsupported source map format";
    case Error.InvalidJSON:
      return "Invalid source map JSON";
    case Error.UnsupportedVersion:
      return "Unsupported source map version";
    case Error.InvalidSourceMap:
      return "Invalid source map";
    case Error.Alloc:
      return "Out of memory";
    case Error.Core:
      return "";
  }
}

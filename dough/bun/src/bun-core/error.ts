"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";

export function equalsError(error: CoreError, error2: CoreError): boolean {
  switch (error.kind) {
    case ErrorTag.EndOfStream:
      return error2.kind === ErrorTag.EndOfStream;
    case ErrorTag.StreamTooLong:
      return error2.kind === ErrorTag.StreamTooLong;
    case ErrorTag.FmtError:
      return error2.kind === ErrorTag.FmtError;
    case ErrorTag.Unexpected:
      return error2.kind === ErrorTag.Unexpected;
    case ErrorTag.InvalidByteSequence:
      return error2.kind === ErrorTag.InvalidByteSequence;
    case ErrorTag.InvalidCharacter:
      return error2.kind === ErrorTag.InvalidCharacter;
    case ErrorTag.NoSpaceLeft:
      return error2.kind === ErrorTag.NoSpaceLeft;
    case ErrorTag.NameTooLong:
      return error2.kind === ErrorTag.NameTooLong;
    case ErrorTag.FileNotFound:
      return error2.kind === ErrorTag.FileNotFound;
    case ErrorTag.AccessDenied:
      return error2.kind === ErrorTag.AccessDenied;
    case ErrorTag.WriteFailed:
      return error2.kind === ErrorTag.WriteFailed;
    case ErrorTag.CurrentWorkingDirectoryUnlinked:
      return error2.kind === ErrorTag.CurrentWorkingDirectoryUnlinked;
    case ErrorTag.Alloc:
      return error2.kind === ErrorTag.Alloc;
  }
}

export function errorFmt(self: CoreError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorTag.EndOfStream:
      formatter.add("EndOfStream");
      return true;
    case ErrorTag.StreamTooLong:
      formatter.add("StreamTooLong");
      return true;
    case ErrorTag.FmtError:
      formatter.add("FmtError");
      return true;
    case ErrorTag.Unexpected:
      formatter.add("Unexpected");
      return true;
    case ErrorTag.InvalidByteSequence:
      formatter.add("InvalidByteSequence");
      return true;
    case ErrorTag.InvalidCharacter:
      formatter.add("InvalidCharacter");
      return true;
    case ErrorTag.NoSpaceLeft:
      formatter.add("NoSpaceLeft");
      return true;
    case ErrorTag.NameTooLong:
      formatter.add("NameTooLong");
      return true;
    case ErrorTag.FileNotFound:
      formatter.add("FileNotFound");
      return true;
    case ErrorTag.AccessDenied:
      formatter.add("AccessDenied");
      return true;
    case ErrorTag.WriteFailed:
      formatter.add("WriteFailed");
      return true;
    case ErrorTag.CurrentWorkingDirectoryUnlinked:
      formatter.add("CurrentWorkingDirectoryUnlinked");
      return true;
    case ErrorTag.Alloc:
      return allocErrorFmt(formatter);
  }
}

export const enum ErrorTag {
  EndOfStream,
  StreamTooLong,
  FmtError,
  Unexpected,
  InvalidByteSequence,
  InvalidCharacter,
  NoSpaceLeft,
  NameTooLong,
  FileNotFound,
  AccessDenied,
  WriteFailed,
  CurrentWorkingDirectoryUnlinked,
  Alloc,
}
export type CoreError =
  | { readonly kind: ErrorTag.EndOfStream }
  | { readonly kind: ErrorTag.StreamTooLong }
  | { readonly kind: ErrorTag.FmtError }
  | { readonly kind: ErrorTag.Unexpected }
  | { readonly kind: ErrorTag.InvalidByteSequence }
  | { readonly kind: ErrorTag.InvalidCharacter }
  | { readonly kind: ErrorTag.NoSpaceLeft }
  | { readonly kind: ErrorTag.NameTooLong }
  | { readonly kind: ErrorTag.FileNotFound }
  | { readonly kind: ErrorTag.AccessDenied }
  | { readonly kind: ErrorTag.WriteFailed }
  | { readonly kind: ErrorTag.CurrentWorkingDirectoryUnlinked }
  | { readonly kind: ErrorTag.Alloc };

export function errorName(self: CoreError): string {
  switch (self.kind) {
    case ErrorTag.EndOfStream:
      return "EndOfStream";
    case ErrorTag.StreamTooLong:
      return "StreamTooLong";
    case ErrorTag.FmtError:
      return "FmtError";
    case ErrorTag.Unexpected:
      return "Unexpected";
    case ErrorTag.InvalidByteSequence:
      return "InvalidByteSequence";
    case ErrorTag.InvalidCharacter:
      return "InvalidCharacter";
    case ErrorTag.NoSpaceLeft:
      return "NoSpaceLeft";
    case ErrorTag.NameTooLong:
      return "NameTooLong";
    case ErrorTag.FileNotFound:
      return "FileNotFound";
    case ErrorTag.AccessDenied:
      return "AccessDenied";
    case ErrorTag.WriteFailed:
      return "WriteFailed";
    case ErrorTag.CurrentWorkingDirectoryUnlinked:
      return "CurrentWorkingDirectoryUnlinked";
    case ErrorTag.Alloc:
      return "OutOfMemory";
  }
}

export class ThrownErrorError {
  constructor(readonly error: CoreError) {}
}

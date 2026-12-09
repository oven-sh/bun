"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { allocErrorFmt } from "../bun-alloc/index.ts";

export function equalsError(error: ZlibErrorError, error2: ZlibErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.Damaged:
      return error2.kind === ErrorKind.Damaged && error.value === error2.value;
    case ErrorKind.WrongDictionary:
      return error2.kind === ErrorKind.WrongDictionary;
    case ErrorKind.InvalidParameter:
      return error2.kind === ErrorKind.InvalidParameter;
    case ErrorKind.InvalidState:
      return error2.kind === ErrorKind.InvalidState;
    case ErrorKind.InputAfterFinish:
      return error2.kind === ErrorKind.InputAfterFinish;
    case ErrorKind.Internal:
      return error2.kind === ErrorKind.Internal;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
  }
}

export function errorFmt(self: ZlibErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.Damaged:
      formatter.add(damageMessage(self.value));
      return true;
    case ErrorKind.WrongDictionary:
      formatter.add("wrong dictionary");
      return true;
    case ErrorKind.InvalidParameter:
      formatter.add("invalid parameter");
      return true;
    case ErrorKind.InvalidState:
      formatter.add("invalid state");
      return true;
    case ErrorKind.InputAfterFinish:
      formatter.add("input after the end of the stream");
      return true;
    case ErrorKind.Internal:
      formatter.add("internal error");
      return true;
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
  }
}

export const enum ErrorKind {
  Damaged,
  /** Not the one that the stream asks for. */
  WrongDictionary,
  InvalidParameter,
  /** The stream is not at a point where the call makes sense. */
  InvalidState,
  InputAfterFinish,
  /** For what the types allow and the code rules out. */
  Internal,
  Alloc,
}
export type ZlibErrorError =
  | { readonly kind: ErrorKind.Damaged; readonly value: Damage }
  | { readonly kind: ErrorKind.WrongDictionary }
  | { readonly kind: ErrorKind.InvalidParameter }
  | { readonly kind: ErrorKind.InvalidState }
  | { readonly kind: ErrorKind.InputAfterFinish }
  | { readonly kind: ErrorKind.Internal }
  | { readonly kind: ErrorKind.Alloc };

/** What is wrong with compressed data. */
export const enum Damage {
  HeaderCheck,
  UnknownMethod,
  WindowSize,
  UnknownHeaderFlags,
  HeaderCrc,
  BlockType,
  StoredLengths,
  TooManySymbols,
  CodeLengthsSet,
  BitLengthRepeat,
  MissingEndOfBlock,
  LiteralLengthsSet,
  DistancesSet,
  LiteralLengthCode,
  DistanceCode,
  DistanceTooFarBack,
  DataCheck,
  LengthCheck,
}

/** zlib's, which scripts get to see. */
function damageMessage(self: Damage): string {
  switch (self) {
    case Damage.HeaderCheck:
      return "incorrect header check";
    case Damage.UnknownMethod:
      return "unknown compression method";
    case Damage.WindowSize:
      return "invalid window size";
    case Damage.UnknownHeaderFlags:
      return "unknown header flags set";
    case Damage.HeaderCrc:
      return "header crc mismatch";
    case Damage.BlockType:
      return "invalid block type";
    case Damage.StoredLengths:
      return "invalid stored block lengths";
    case Damage.TooManySymbols:
      return "too many length or distance symbols";
    case Damage.CodeLengthsSet:
      return "invalid code lengths set";
    case Damage.BitLengthRepeat:
      return "invalid bit length repeat";
    case Damage.MissingEndOfBlock:
      return "invalid code -- missing end-of-block";
    case Damage.LiteralLengthsSet:
      return "invalid literal/lengths set";
    case Damage.DistancesSet:
      return "invalid distances set";
    case Damage.LiteralLengthCode:
      return "invalid literal/length code";
    case Damage.DistanceCode:
      return "invalid distance code";
    case Damage.DistanceTooFarBack:
      return "invalid distance too far back";
    case Damage.DataCheck:
      return "incorrect data check";
    default:
      return "incorrect length check";
  }
}

export class ThrownDamage {
  constructor(readonly error: Damage) {}
}

export class ThrownZlibErrorError {
  constructor(readonly error: ZlibErrorError) {}
}

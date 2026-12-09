"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { ANY_POSTGRES_ERROR_SHORT_READ } from "../../ahead.ts";

export function anyPostgresErrorSHORTREAD(): AnyPostgresError {
  return ANY_POSTGRES_ERROR_SHORT_READ;
}

export function FromFrom(anyPostgresError: AnyPostgresError): string {
  switch (anyPostgresError) {
    case AnyPostgresError.ChannelBindingFailed:
      return "ChannelBindingFailed";
    case AnyPostgresError.ChannelBindingRequired:
      return "ChannelBindingRequired";
    case AnyPostgresError.ConnectionClosed:
      return "ConnectionClosed";
    case AnyPostgresError.ConnectionFailed:
      return "ConnectionFailed";
    case AnyPostgresError.ConnectionRefused:
      return "ConnectionRefused";
    case AnyPostgresError.CopyNotSupported:
      return "CopyNotSupported";
    case AnyPostgresError.ExpectedRequest:
      return "ExpectedRequest";
    case AnyPostgresError.InvalidBackendKeyData:
      return "InvalidBackendKeyData";
    case AnyPostgresError.InvalidBinaryData:
      return "InvalidBinaryData";
    case AnyPostgresError.InvalidByteSequence:
      return "InvalidByteSequence";
    case AnyPostgresError.InvalidCharacter:
      return "InvalidCharacter";
    case AnyPostgresError.InvalidMessage:
      return "InvalidMessage";
    case AnyPostgresError.InvalidMessageLength:
      return "InvalidMessageLength";
    case AnyPostgresError.InvalidServerKey:
      return "InvalidServerKey";
    case AnyPostgresError.InvalidServerSignature:
      return "InvalidServerSignature";
    case AnyPostgresError.JSError:
      return "JSError";
    case AnyPostgresError.OutOfMemory:
      return "OutOfMemory";
    case AnyPostgresError.PBKDFD2:
      return "PBKDFD2";
    case AnyPostgresError.SASL_SIGNATURE_MISMATCH:
      return "SASL_SIGNATURE_MISMATCH";
    case AnyPostgresError.SASL_SIGNATURE_INVALID_BASE64:
      return "SASL_SIGNATURE_INVALID_BASE64";
    case AnyPostgresError.SASLIterationCountOutOfRange:
      return "SASLIterationCountOutOfRange";
    case AnyPostgresError.SASLNoKnownMechanism:
      return "SASLNoKnownMechanism";
    case AnyPostgresError.ShortRead:
      return "ShortRead";
    case AnyPostgresError.TLSNotAvailable:
      return "TLSNotAvailable";
    case AnyPostgresError.TLSUpgradeFailed:
      return "TLSUpgradeFailed";
    case AnyPostgresError.TooManyParameters:
      return "TooManyParameters";
    case AnyPostgresError.UnexpectedMessage:
      return "UnexpectedMessage";
    case AnyPostgresError.UNKNOWN_AUTHENTICATION_METHOD:
      return "UNKNOWN_AUTHENTICATION_METHOD";
    case AnyPostgresError.UNSUPPORTED_AUTHENTICATION_METHOD:
      return "UNSUPPORTED_AUTHENTICATION_METHOD";
    case AnyPostgresError.UnsupportedByteaFormat:
      return "UnsupportedByteaFormat";
    case AnyPostgresError.UnsupportedIntegerSize:
      return "UnsupportedIntegerSize";
    case AnyPostgresError.UnsupportedArrayFormat:
      return "UnsupportedArrayFormat";
    default:
      return "UnknownFormatCode";
  }
}

export const enum AnyPostgresError {
  ChannelBindingFailed,
  ChannelBindingRequired,
  ConnectionClosed,
  ConnectionFailed,
  ConnectionRefused,
  CopyNotSupported,
  ExpectedRequest,
  InvalidBackendKeyData,
  InvalidBinaryData,
  InvalidByteSequence,
  InvalidCharacter,
  InvalidMessage,
  InvalidMessageLength,
  InvalidServerKey,
  InvalidServerSignature,
  JSError,
  OutOfMemory,
  PBKDFD2,
  SASL_SIGNATURE_MISMATCH,
  SASL_SIGNATURE_INVALID_BASE64,
  SASLIterationCountOutOfRange,
  SASLNoKnownMechanism,
  ShortRead,
  TLSNotAvailable,
  TLSUpgradeFailed,
  TooManyParameters,
  UnexpectedMessage,
  UNKNOWN_AUTHENTICATION_METHOD,
  UNSUPPORTED_AUTHENTICATION_METHOD,
  UnsupportedByteaFormat,
  UnsupportedIntegerSize,
  UnsupportedArrayFormat,
  UnknownFormatCode,
}

/** Options for creating a PostgresError */
export class PostgresErrorOptions implements Value {
  constructor(
    public code: Bytes,
    readonly errno: Bytes | null,
    readonly detail: Bytes | null,
    readonly hint: Bytes | null,
    readonly severity: Bytes | null,
    readonly position: Bytes | null,
    readonly internalPosition: Bytes | null,
    readonly internalQuery: Bytes | null,
    readonly where: Bytes | null,
    readonly schema: Bytes | null,
    readonly table: Bytes | null,
    readonly column: Bytes | null,
    readonly dataType: Bytes | null,
    readonly constraint: Bytes | null,
    readonly file: Bytes | null,
    readonly line: Bytes | null,
    readonly routine: Bytes | null,
  ) {}
}

export class ThrownAnyPostgresError {
  constructor(readonly error: AnyPostgresError) {}
}

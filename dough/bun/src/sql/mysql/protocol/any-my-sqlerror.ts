"use on demand";
import { Formatter } from "../../../../rust/formatting.ts";
import { ERROR_SHORT_READ } from "../../../ahead.ts";

export function errorSHORTREAD(): AnyMysqlErrorError {
  return ERROR_SHORT_READ;
}

export function errorFmt(self: AnyMysqlErrorError, formatter: Formatter): true | null {
  switch (self) {
    case AnyMysqlErrorError.ConnectionClosed:
      formatter.add("Connection closed");
      return true;
    case AnyMysqlErrorError.ConnectionFailed:
      formatter.add("Failed to connect");
      return true;
    case AnyMysqlErrorError.ConnectionRefused:
      formatter.add("Connection refused");
      return true;
    case AnyMysqlErrorError.ConnectionTimedOut:
      formatter.add("Connection timed out");
      return true;
    case AnyMysqlErrorError.LifetimeTimeout:
      formatter.add("Connection closed after exceeding its maximum lifetime");
      return true;
    case AnyMysqlErrorError.IdleTimeout:
      formatter.add("Connection closed due to idle timeout");
      return true;
    case AnyMysqlErrorError.MissingAuthData:
      formatter.add("Server did not send authentication data during the handshake");
      return true;
    case AnyMysqlErrorError.AuthenticationFailed:
      formatter.add("Authentication failed");
      return true;
    case AnyMysqlErrorError.FailedToEncryptPassword:
      formatter.add("Failed to encrypt password with the server's RSA public key");
      return true;
    case AnyMysqlErrorError.InvalidPublicKey:
      formatter.add("Server sent an invalid RSA public key");
      return true;
    case AnyMysqlErrorError.PublicKeyRetrievalNotAllowed:
      formatter.add(
        "The server requested RSA public key retrieval to complete authentication, which is not allowed over an insecure connection. Enable TLS or set allowPublicKeyRetrieval: true",
      );
      return true;
    case AnyMysqlErrorError.UnsupportedAuthPlugin:
      formatter.add("Server requested an unsupported authentication plugin");
      return true;
    case AnyMysqlErrorError.UnsupportedProtocolVersion:
      formatter.add("Server is using an unsupported protocol version");
      return true;
    case AnyMysqlErrorError.JSError:
      formatter.add("JavaScript exception");
      return true;
    case AnyMysqlErrorError.OutOfMemory:
      formatter.add("Out of memory");
      return true;
    case AnyMysqlErrorError.Overflow:
      formatter.add("Packet exceeds the maximum payload length");
      return true;
    case AnyMysqlErrorError.QueryCancelled:
      formatter.add("Query cancelled");
      return true;
    case AnyMysqlErrorError.WrongNumberOfParametersProvided:
      formatter.add("Wrong number of parameters provided");
      return true;
    case AnyMysqlErrorError.UnsupportedColumnType:
      formatter.add("Unsupported column type");
      return true;
    case AnyMysqlErrorError.InvalidAuthSwitchRequest:
      formatter.add("Invalid AuthSwitchRequest packet received from the server");
      return true;
    case AnyMysqlErrorError.InvalidResultRow:
      formatter.add("Invalid result row received from the server");
      return true;
    case AnyMysqlErrorError.InvalidBinaryValue:
      formatter.add("Invalid binary value received from the server");
      return true;
    case AnyMysqlErrorError.InvalidEncodedInteger:
      formatter.add("Invalid length-encoded integer received from the server");
      return true;
    case AnyMysqlErrorError.InvalidEncodedLength:
      formatter.add("Invalid length-encoded value received from the server");
      return true;
    case AnyMysqlErrorError.InvalidPrepareOKPacket:
      formatter.add("Invalid prepared statement OK packet received from the server");
      return true;
    case AnyMysqlErrorError.InvalidOKPacket:
      formatter.add("Invalid OK packet received from the server");
      return true;
    case AnyMysqlErrorError.InvalidEOFPacket:
      formatter.add("Invalid EOF packet received from the server");
      return true;
    case AnyMysqlErrorError.InvalidErrorPacket:
      formatter.add("Invalid error packet received from the server");
      return true;
    case AnyMysqlErrorError.UnexpectedPacket:
      formatter.add("Unexpected packet received from the server");
      return true;
    case AnyMysqlErrorError.MalformedPacket:
      formatter.add("Malformed packet from the server");
      return true;
    default:
      formatter.add("Unknown error");
      return true;
  }
}

/** `Display` is the default `message` of the JS `MySQLError`. */
export const enum AnyMysqlErrorError {
  ConnectionClosed,
  ConnectionFailed,
  ConnectionRefused,
  ConnectionTimedOut,
  LifetimeTimeout,
  IdleTimeout,
  MissingAuthData,
  AuthenticationFailed,
  FailedToEncryptPassword,
  InvalidPublicKey,
  PublicKeyRetrievalNotAllowed,
  UnsupportedAuthPlugin,
  UnsupportedProtocolVersion,
  JSError,
  OutOfMemory,
  Overflow,
  QueryCancelled,
  WrongNumberOfParametersProvided,
  UnsupportedColumnType,
  InvalidAuthSwitchRequest,
  InvalidResultRow,
  InvalidBinaryValue,
  InvalidEncodedInteger,
  InvalidEncodedLength,
  InvalidPrepareOKPacket,
  InvalidOKPacket,
  InvalidEOFPacket,
  InvalidErrorPacket,
  UnexpectedPacket,
  MalformedPacket,
  UnknownError,
}

export class ThrownAnyMysqlErrorError {
  constructor(readonly error: AnyMysqlErrorError) {}
}

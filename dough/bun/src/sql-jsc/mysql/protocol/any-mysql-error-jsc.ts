"use on demand";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { letters } from "dough";
import { JsError, ThrownJsError } from "../../../bun-core/global.ts";
import { jsGlobalObjectCreateOutOfMemoryError, jsGlobalObjectTakeException } from "../../../jsc/jsglobal-object.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { createMysqlError } from "./error-packet-jsc.ts";
import { AnyMysqlErrorError, errorFmt } from "../../../sql/mysql/protocol/any-my-sqlerror.ts";
import { MySQLErrorOptions } from "../../../sql/mysql/protocol/error-packet.ts";

export function mysqlErrorToJs(message: Bytes | null, err: AnyMysqlErrorError): JSValue {
  let code: Bytes;
  switch (err) {
    case AnyMysqlErrorError.ConnectionClosed:
      code = letters("ERR_MYSQL_CONNECTION_CLOSED");
      break;
    case AnyMysqlErrorError.ConnectionFailed:
      code = letters("ERR_MYSQL_CONNECTION_FAILED");
      break;
    case AnyMysqlErrorError.ConnectionRefused:
      code = letters("ERR_MYSQL_CONNECTION_REFUSED");
      break;
    case AnyMysqlErrorError.ConnectionTimedOut:
      code = letters("ERR_MYSQL_CONNECTION_TIMEOUT");
      break;
    case AnyMysqlErrorError.LifetimeTimeout:
      code = letters("ERR_MYSQL_LIFETIME_TIMEOUT");
      break;
    case AnyMysqlErrorError.IdleTimeout:
      code = letters("ERR_MYSQL_IDLE_TIMEOUT");
      break;
    case AnyMysqlErrorError.MissingAuthData:
      code = letters("ERR_MYSQL_MISSING_AUTH_DATA");
      break;
    case AnyMysqlErrorError.AuthenticationFailed:
      code = letters("ERR_MYSQL_AUTHENTICATION_FAILED");
      break;
    case AnyMysqlErrorError.FailedToEncryptPassword:
      code = letters("ERR_MYSQL_FAILED_TO_ENCRYPT_PASSWORD");
      break;
    case AnyMysqlErrorError.InvalidPublicKey:
      code = letters("ERR_MYSQL_INVALID_PUBLIC_KEY");
      break;
    case AnyMysqlErrorError.PublicKeyRetrievalNotAllowed:
      code = letters("ERR_MYSQL_PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED");
      break;
    case AnyMysqlErrorError.UnsupportedAuthPlugin:
      code = letters("ERR_MYSQL_UNSUPPORTED_AUTH_PLUGIN");
      break;
    case AnyMysqlErrorError.UnsupportedProtocolVersion:
      code = letters("ERR_MYSQL_UNSUPPORTED_PROTOCOL_VERSION");
      break;
    case AnyMysqlErrorError.Overflow:
      code = letters("ERR_MYSQL_OVERFLOW");
      break;
    case AnyMysqlErrorError.QueryCancelled:
      code = letters("ERR_MYSQL_QUERY_CANCELLED");
      break;
    case AnyMysqlErrorError.WrongNumberOfParametersProvided:
      code = letters("ERR_MYSQL_WRONG_NUMBER_OF_PARAMETERS_PROVIDED");
      break;
    case AnyMysqlErrorError.UnsupportedColumnType:
      code = letters("ERR_MYSQL_UNSUPPORTED_COLUMN_TYPE");
      break;
    case AnyMysqlErrorError.InvalidAuthSwitchRequest:
      code = letters("ERR_MYSQL_INVALID_AUTH_SWITCH_REQUEST");
      break;
    case AnyMysqlErrorError.InvalidResultRow:
      code = letters("ERR_MYSQL_INVALID_RESULT_ROW");
      break;
    case AnyMysqlErrorError.InvalidBinaryValue:
      code = letters("ERR_MYSQL_INVALID_BINARY_VALUE");
      break;
    case AnyMysqlErrorError.InvalidEncodedInteger:
      code = letters("ERR_MYSQL_INVALID_ENCODED_INTEGER");
      break;
    case AnyMysqlErrorError.InvalidEncodedLength:
      code = letters("ERR_MYSQL_INVALID_ENCODED_LENGTH");
      break;
    case AnyMysqlErrorError.InvalidPrepareOKPacket:
      code = letters("ERR_MYSQL_INVALID_PREPARE_OK_PACKET");
      break;
    case AnyMysqlErrorError.InvalidOKPacket:
      code = letters("ERR_MYSQL_INVALID_OK_PACKET");
      break;
    case AnyMysqlErrorError.InvalidEOFPacket:
      code = letters("ERR_MYSQL_INVALID_EOF_PACKET");
      break;
    case AnyMysqlErrorError.InvalidErrorPacket:
      code = letters("ERR_MYSQL_INVALID_ERROR_PACKET");
      break;
    case AnyMysqlErrorError.UnexpectedPacket:
      code = letters("ERR_MYSQL_UNEXPECTED_PACKET");
      break;
    case AnyMysqlErrorError.MalformedPacket:
      code = letters("ERR_MYSQL_MALFORMED_PACKET");
      break;
    case AnyMysqlErrorError.UnknownError:
      code = letters("ERR_MYSQL_UNKNOWN_ERROR");
      break;
    case AnyMysqlErrorError.JSError:
      return jsGlobalObjectTakeException(JsError.Thrown);
    default:
      return jsGlobalObjectCreateOutOfMemoryError();
  }
  let defaultMessage: string;
  let message2: Bytes;
  if (message !== null) {
    message2 = message;
  } else {
    defaultMessage = formatted(f => errorFmt(err, f));
    message2 = bytesOf(defaultMessage);
  }
  try {
    return createMysqlError(message2, new MySQLErrorOptions(code, null, null));
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    return jsGlobalObjectTakeException(e.error);
  }
}

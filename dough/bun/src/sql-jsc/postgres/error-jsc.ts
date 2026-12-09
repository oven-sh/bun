"use on demand";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { letters } from "dough";
import { createSqlError } from "../../ahead.ts";
import { JsError, ThrownJsError } from "../../bun-core/global.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { jsGlobalObjectCreateOutOfMemoryError, jsGlobalObjectTakeError, jsGlobalObjectTakeException } from "../../jsc/jsglobal-object.ts";
import { jsValuePut, jsValuePutOptionalUtf8 } from "../../jsc/jsvalue.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { SQLErrorClass } from "../jsc.ts";
import { AnyPostgresError, FromFrom, PostgresErrorOptions } from "../../sql/postgres/any-postgres-error.ts";

const QUERY_HAS_TOO: Bytes = letters(
  "query has too many parameters - the PostgreSQL wire protocol supports a maximum of 65535 parameters per query. Try reducing your batch size.",
);

const REDUCE_THE_NUMBER: Bytes = letters(
  "Reduce the number of rows in your batch insert so that total_rows * columns_per_row does not exceed 65535.",
);

export function createPostgresError(message: Bytes, options: Pinned<PostgresErrorOptions>): JSValue {
  // The fields and their order are those of the `PostgresError` constructor (src/js/internal/sql/errors.ts).
  const error = createSqlError(SQLErrorClass.Postgres, message);
  jsValuePut<Bytes>(error, letters("code"), createUtf8ForJs(options.code));
  const optionalFields: Lasting<[Bytes, Bytes | null][]> = [
    [letters("errno"), options.errno],
    [letters("detail"), options.detail],
    [letters("hint"), options.hint],
    [letters("severity"), options.severity],
    [letters("position"), options.position],
    [letters("internalPosition"), options.internalPosition],
    [letters("internalQuery"), options.internalQuery],
    [letters("where"), options.where],
    [letters("schema"), options.schema],
    [letters("table"), options.table],
    [letters("column"), options.column],
    [letters("dataType"), options.dataType],
    [letters("constraint"), options.constraint],
    [letters("file"), options.file],
    [letters("line"), options.line],
    [letters("routine"), options.routine],
  ];
  for (const optionalField of optionalFields) {
    const name = optionalField[0];
    jsValuePutOptionalUtf8(error, name, optionalField[1]);
  }
  return error;
}

export function postgresErrorToJs(message: Bytes | null, err: AnyPostgresError): JSValue {
  return postgresErrorToJsWithHint(message, null, err);
}

export function postgresErrorToJsWithHint(message: Bytes | null, hint: Bytes | null, err: AnyPostgresError): JSValue {
  let code: Bytes;
  switch (err) {
    case AnyPostgresError.ChannelBindingFailed:
      code = letters("ERR_POSTGRES_CHANNEL_BINDING_FAILED");
      break;
    case AnyPostgresError.ChannelBindingRequired:
      code = letters("ERR_POSTGRES_CHANNEL_BINDING_REQUIRED");
      break;
    case AnyPostgresError.ConnectionClosed:
      code = letters("ERR_POSTGRES_CONNECTION_CLOSED");
      break;
    case AnyPostgresError.ConnectionFailed:
      code = letters("ERR_POSTGRES_CONNECTION_FAILED");
      break;
    case AnyPostgresError.ConnectionRefused:
      code = letters("ERR_POSTGRES_CONNECTION_REFUSED");
      break;
    case AnyPostgresError.CopyNotSupported:
      code = letters("ERR_POSTGRES_COPY_NOT_SUPPORTED");
      break;
    case AnyPostgresError.ExpectedRequest:
      code = letters("ERR_POSTGRES_EXPECTED_REQUEST");
      break;
    case AnyPostgresError.InvalidBackendKeyData:
      code = letters("ERR_POSTGRES_INVALID_BACKEND_KEY_DATA");
      break;
    case AnyPostgresError.InvalidBinaryData:
      code = letters("ERR_POSTGRES_INVALID_BINARY_DATA");
      break;
    case AnyPostgresError.InvalidByteSequence:
      code = letters("ERR_POSTGRES_INVALID_BYTE_SEQUENCE");
      break;
    case AnyPostgresError.InvalidCharacter:
      code = letters("ERR_POSTGRES_INVALID_CHARACTER");
      break;
    case AnyPostgresError.InvalidMessage:
      code = letters("ERR_POSTGRES_INVALID_MESSAGE");
      break;
    case AnyPostgresError.InvalidMessageLength:
      code = letters("ERR_POSTGRES_INVALID_MESSAGE_LENGTH");
      break;
    case AnyPostgresError.InvalidServerKey:
      code = letters("ERR_POSTGRES_INVALID_SERVER_KEY");
      break;
    case AnyPostgresError.InvalidServerSignature:
      code = letters("ERR_POSTGRES_INVALID_SERVER_SIGNATURE");
      break;
    case AnyPostgresError.PBKDFD2:
      code = letters("ERR_POSTGRES_AUTHENTICATION_FAILED_PBKDF2");
      break;
    case AnyPostgresError.SASL_SIGNATURE_MISMATCH:
      code = letters("ERR_POSTGRES_SASL_SIGNATURE_MISMATCH");
      break;
    case AnyPostgresError.SASL_SIGNATURE_INVALID_BASE64:
      code = letters("ERR_POSTGRES_SASL_SIGNATURE_INVALID_BASE64");
      break;
    case AnyPostgresError.SASLIterationCountOutOfRange:
      code = letters("ERR_POSTGRES_SASL_ITERATION_COUNT_OUT_OF_RANGE");
      break;
    case AnyPostgresError.SASLNoKnownMechanism:
      code = letters("ERR_POSTGRES_SASL_NO_KNOWN_MECHANISM");
      break;
    case AnyPostgresError.TLSNotAvailable:
      code = letters("ERR_POSTGRES_TLS_NOT_AVAILABLE");
      break;
    case AnyPostgresError.TLSUpgradeFailed:
      code = letters("ERR_POSTGRES_TLS_UPGRADE_FAILED");
      break;
    case AnyPostgresError.TooManyParameters: {
      const result = caught(
        () =>
          createPostgresError(
            QUERY_HAS_TOO,
            new PostgresErrorOptions(
              /* code */ letters("ERR_POSTGRES_TOO_MANY_PARAMETERS"),
              /* errno */ null,
              /* detail */ null,
              /* hint */ REDUCE_THE_NUMBER,
              /* severity */ null,
              /* position */ null,
              /* internalPosition */ null,
              /* internalQuery */ null,
              /* where */ null,
              /* schema */ null,
              /* table */ null,
              /* column */ null,
              /* dataType */ null,
              /* constraint */ null,
              /* file */ null,
              /* line */ null,
              /* routine */ null,
            ),
          ),
        ThrownJsError,
      );
      if (!(result instanceof ThrownJsError)) return result;
      return jsGlobalObjectTakeError(result.error);
    }
    case AnyPostgresError.UnexpectedMessage:
      code = letters("ERR_POSTGRES_UNEXPECTED_MESSAGE");
      break;
    case AnyPostgresError.UNKNOWN_AUTHENTICATION_METHOD:
      code = letters("ERR_POSTGRES_UNKNOWN_AUTHENTICATION_METHOD");
      break;
    case AnyPostgresError.UNSUPPORTED_AUTHENTICATION_METHOD:
      code = letters("ERR_POSTGRES_UNSUPPORTED_AUTHENTICATION_METHOD");
      break;
    case AnyPostgresError.UnsupportedByteaFormat:
      code = letters("ERR_POSTGRES_UNSUPPORTED_BYTEA_FORMAT");
      break;
    case AnyPostgresError.UnsupportedArrayFormat:
      code = letters("ERR_POSTGRES_UNSUPPORTED_ARRAY_FORMAT");
      break;
    case AnyPostgresError.UnsupportedIntegerSize:
      code = letters("ERR_POSTGRES_UNSUPPORTED_INTEGER_SIZE");
      break;
    case AnyPostgresError.UnknownFormatCode:
      code = letters("ERR_POSTGRES_UNKNOWN_FORMAT_CODE");
      break;
    case AnyPostgresError.JSError:
      return jsGlobalObjectTakeException(JsError.Thrown);
    case AnyPostgresError.OutOfMemory:
      return jsGlobalObjectCreateOutOfMemoryError();
    default:
      unreachable();
  }
  const bufferMessage = zeros(256);
  let msg: Bytes;
  if (message !== null) {
    msg = message;
  } else {
    const name = FromFrom(err);
    let cursor = bufferMessage;
    const bytes = bytesOf(`Failed to bind query: ${name}`);
    const fits = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits));
    cursor = cursor.subarray(fits);
    if (fits === bytes.length) {
      const remaining = cursor.length;
      const written = 0x100 - remaining;
      msg = bufferMessage.subarray(0, written);
    } else {
      msg = letters("Failed to bind query");
    }
  }
  let result: JSValue | ThrownJsError;
  try {
    result = createPostgresError(
      msg,
      new PostgresErrorOptions(
        code,
        /* errno */ null,
        /* detail */ null,
        hint,
        /* severity */ null,
        /* position */ null,
        /* internalPosition */ null,
        /* internalQuery */ null,
        /* where */ null,
        /* schema */ null,
        /* table */ null,
        /* column */ null,
        /* dataType */ null,
        /* constraint */ null,
        /* file */ null,
        /* line */ null,
        /* routine */ null,
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownJsError)) return result;
  return jsGlobalObjectTakeError(result.error);
}

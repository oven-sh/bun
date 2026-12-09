"use on demand";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import { createSqlError } from "../../../ahead.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { createUtf8ForJs } from "../../../jsc/bun-string-jsc.ts";
import { jsGlobalObjectTakeException } from "../../../jsc/jsglobal-object.ts";
import { jsValuePut, jsValuePutOptional, jsValuePutOptionalUtf8 } from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { SQLErrorClass } from "../../jsc.ts";
import { type ErrorPacket, MySQLErrorOptions } from "../../../sql/mysql/protocol/error-packet.ts";

export function createMysqlError(message: Bytes, options: Pinned<MySQLErrorOptions>): JSValue {
  // The fields and their order are those of the `MySQLError` constructor (src/js/internal/sql/errors.ts).
  const error = createSqlError(SQLErrorClass.MySQL, message);
  jsValuePut<Bytes>(error, letters("code"), createUtf8ForJs(options.code));
  const errno = options.errno;
  jsValuePutOptional(error, letters("errno"), errno !== null ? (errno as number) : null);
  const sqlState = options.sqlState;
  jsValuePutOptionalUtf8(error, letters("sqlState"), sqlState);
  return error;
}

export function errorPacketToJs(self: Pinned<ErrorPacket>): JSValue {
  let msg = self.errorMessage;
  if (msg.length === 0) msg = letters("MySQL error occurred");
  try {
    return createMysqlError(
      msg,
      new MySQLErrorOptions(
        self.errorCode === 1064 ? letters("ERR_MYSQL_SYNTAX_ERROR") : letters("ERR_MYSQL_SERVER_ERROR"),
        self.errorCode,
        self.sqlState === null ? null : kept(self.sqlState),
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    return jsGlobalObjectTakeException(e.error);
  }
}

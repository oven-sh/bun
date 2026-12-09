"use on demand";
import { letters } from "dough";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { CoreString, type Utf8Bytes, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { StringBuilder } from "../../../bun-core/string/string-builder.ts";
import { jsGlobalObjectTakeError } from "../../../jsc/jsglobal-object.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { createPostgresError } from "../error-jsc.ts";
import { PostgresErrorOptions } from "../../../sql/postgres/any-postgres-error.ts";
import type { ErrorResponse } from "../../../sql/postgres/protocol/error-response.ts";
import { FieldMessageKind, fieldMessagePayload } from "../../../sql/postgres/protocol/field-message.ts";

export function toJs(this_: ErrorResponse): JSValue {
  const b = StringBuilder.default();
  for (const msg of this_.messages.all()) {
    const more = fieldMessagePayload(msg).utf8ByteLength() + 1;
    b.cap += more;
  }
  b.allocate();
  let severity = CoreString.DEAD();
  let code = CoreString.DEAD();
  let message = CoreString.DEAD();
  let detail = CoreString.DEAD();
  let hint = CoreString.DEAD();
  let position = CoreString.DEAD();
  let internalPosition = CoreString.DEAD();
  let internal = CoreString.DEAD();
  let where_ = CoreString.DEAD();
  let schema = CoreString.DEAD();
  let table = CoreString.DEAD();
  let column = CoreString.DEAD();
  let datatype = CoreString.DEAD();
  let constraint = CoreString.DEAD();
  let file = CoreString.DEAD();
  let line = CoreString.DEAD();
  let routine = CoreString.DEAD();
  for (const msg of this_.messages.all()) {
    switch (msg.kind) {
      case FieldMessageKind.Severity:
        severity = msg.value;
        break;
      case FieldMessageKind.Code:
        code = msg.value;
        break;
      case FieldMessageKind.Message:
        message = msg.value;
        break;
      case FieldMessageKind.Detail:
        detail = msg.value;
        break;
      case FieldMessageKind.Hint:
        hint = msg.value;
        break;
      case FieldMessageKind.Position:
        position = msg.value;
        break;
      case FieldMessageKind.InternalPosition:
        internalPosition = msg.value;
        break;
      case FieldMessageKind.Internal:
        internal = msg.value;
        break;
      case FieldMessageKind.Where:
        where_ = msg.value;
        break;
      case FieldMessageKind.Schema:
        schema = msg.value;
        break;
      case FieldMessageKind.Table:
        table = msg.value;
        break;
      case FieldMessageKind.Column:
        column = msg.value;
        break;
      case FieldMessageKind.Datatype:
        datatype = msg.value;
        break;
      case FieldMessageKind.Constraint:
        constraint = msg.value;
        break;
      case FieldMessageKind.File:
        file = msg.value;
        break;
      case FieldMessageKind.Line:
        line = msg.value;
        break;
      case FieldMessageKind.Routine:
        routine = msg.value;
        break;
    }
  }
  let needsNewline: boolean = false;
  if (!message.isEmpty()) {
    const utf82 = message.toUtf8();
    b.append(utf8BytesSlice(utf82));
    needsNewline = true;
  } else {
    if (!detail.isEmpty()) {
      if (needsNewline) b.append(letters("\n"));
      else b.append(letters(" "));
      needsNewline = true;
      const utf82 = detail.toUtf8();
      b.append(utf8BytesSlice(utf82));
    }
    if (!hint.isEmpty()) {
      if (needsNewline) b.append(letters("\n"));
      else b.append(letters(" "));
      needsNewline = true;
      const utf82 = hint.toUtf8();
      b.append(utf8BytesSlice(utf82));
    }
  }
  // syntax error - https://www.postgresql.org/docs/8.1/errcodes-appendix.html
  const errorCode = code.eqAscii(letters("42601")) ? letters("ERR_POSTGRES_SYNTAX_ERROR") : letters("ERR_POSTGRES_SERVER_ERROR");
  try {
    const message = b.writtenSlice();
    const utf8Bytes = toJsUtf8(code);
    const errno = utf8Bytes !== null ? utf8BytesSlice(utf8Bytes) : null;
    const utf82 = toJsUtf8(detail);
    const bytes = utf82 !== null ? utf8BytesSlice(utf82) : null;
    const utf83 = toJsUtf8(hint);
    const bytes2 = utf83 !== null ? utf8BytesSlice(utf83) : null;
    const utf84 = toJsUtf8(severity);
    const bytes3 = utf84 !== null ? utf8BytesSlice(utf84) : null;
    const utf85 = toJsUtf8(position);
    const bytes4 = utf85 !== null ? utf8BytesSlice(utf85) : null;
    const utf86 = toJsUtf8(internalPosition);
    const bytes5 = utf86 !== null ? utf8BytesSlice(utf86) : null;
    const utf87 = toJsUtf8(internal);
    const internalQuery = utf87 !== null ? utf8BytesSlice(utf87) : null;
    const utf88 = toJsUtf8(where_);
    const where = utf88 !== null ? utf8BytesSlice(utf88) : null;
    const utf89 = toJsUtf8(schema);
    const bytes6 = utf89 !== null ? utf8BytesSlice(utf89) : null;
    const utf810 = toJsUtf8(table);
    const bytes7 = utf810 !== null ? utf8BytesSlice(utf810) : null;
    const utf811 = toJsUtf8(column);
    const bytes8 = utf811 !== null ? utf8BytesSlice(utf811) : null;
    const utf812 = toJsUtf8(datatype);
    const dataType = utf812 !== null ? utf8BytesSlice(utf812) : null;
    const utf813 = toJsUtf8(constraint);
    const bytes9 = utf813 !== null ? utf8BytesSlice(utf813) : null;
    const utf814 = toJsUtf8(file);
    const bytes10 = utf814 !== null ? utf8BytesSlice(utf814) : null;
    const utf815 = toJsUtf8(line);
    const bytes11 = utf815 !== null ? utf8BytesSlice(utf815) : null;
    const utf816 = toJsUtf8(routine);
    return createPostgresError(
      message,
      new PostgresErrorOptions(
        errorCode,
        errno,
        /* detail */ bytes,
        /* hint */ bytes2,
        /* severity */ bytes3,
        /* position */ bytes4,
        /* internalPosition */ bytes5,
        internalQuery,
        where,
        /* schema */ bytes6,
        /* table */ bytes7,
        /* column */ bytes8,
        dataType,
        /* constraint */ bytes9,
        /* file */ bytes10,
        /* line */ bytes11,
        /* routine */ utf816 !== null ? utf8BytesSlice(utf816) : null,
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    return jsGlobalObjectTakeError(e.error);
  }
}

function toJsUtf8(s: CoreString): Utf8Bytes | null {
  return !s.isEmpty() ? s.toUtf8() : null;
}

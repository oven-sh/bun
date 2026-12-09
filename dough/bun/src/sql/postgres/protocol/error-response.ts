"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ErrorKind } from "../pipeline.ts";
import { type FieldMessage, FieldMessageKind, fieldMessageDecodeList } from "./field-message.ts";
import type { NewReader } from "./new-reader.ts";

export class ErrorResponse implements Value {
  constructor(readonly messages: Pinned<Vec<FieldMessage>>) {}

  static default(): ErrorResponse {
    return new ErrorResponse(new Vec<FieldMessage>());
  }

  static decodeInternal(reader: NewReader): ErrorResponse {
    "use inline";
    const remainingBytes = reader.bodyLength();
    if (remainingBytes > 0) return new ErrorResponse(fieldMessageDecodeList(reader, remainingBytes));
    return ErrorResponse.default();
  }

  hasCode(sqlstate: Bytes): boolean {
    return this.messages.all().some(item => item.kind === FieldMessageKind.Code && item.value.eqAscii(sqlstate));
  }

  isFatal(): boolean {
    return this.messages
      .all()
      .some(
        item => item.kind === FieldMessageKind.Severity && (item.value.eqAscii(letters("FATAL")) || item.value.eqAscii(letters("PANIC"))),
      );
  }

  kind(): ErrorKind {
    "use inline";
    if (this.hasCode(letters("57014"))) return ErrorKind.Canceled;
    if (this.invalidatesPreparedStatement()) return ErrorKind.StaleStatement;
    return ErrorKind.Other;
  }

  /** 26000: the server lost the statement. 0A000 from this routine: its result columns changed. */
  invalidatesPreparedStatement(): boolean {
    const holds =
      this.hasCode(letters("26000")) ||
      (this.hasCode(letters("0A000")) &&
        this.messages.all().some(item => item.kind === FieldMessageKind.Routine && item.value.eqAscii(letters("RevalidateCachedQuery"))));
    return holds;
  }
}

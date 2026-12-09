"use on demand";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import { type NewReader, u8FromBeSlice, u8SIZE } from "./new-reader.ts";

export class ReadyForQuery implements Value {
  constructor(
    /** `I`: idle. `T`: in a transaction block. `E`: in a failed transaction block. */
    readonly transactionStatus: u8,
  ) {}

  static decodeInternal(reader: NewReader): ReadyForQuery {
    "use inline";
    if (reader.bodyLength() === 0) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    return new ReadyForQuery(reader.int<u8, 1>(u8SIZE, u8FromBeSlice));
  }
}

"use on demand";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import type { NewReader } from "./new-reader.ts";

export function decode(context: true, reader: NewReader, forEach: (a: true, b: u32, c: Bytes | null) => boolean): void {
  // The Int32 message length bounds every read below; a field count or cell
  // length that overruns it is a malformed DataRow (libpq: "insufficient
  // data left in message"), not a ShortRead to wait on.
  let remainingBytes: u32 = Math.max(reader.getLength() - 4, 0);
  if (remainingBytes < 2) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
  const remainingFields = reader.short();
  remainingBytes = (remainingBytes - 2) >>> 0;
  for (let index = 0; index < remainingFields; index++) {
    if (remainingBytes < 4) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    const byteLength = reader.int4();
    remainingBytes = (remainingBytes - 4) >>> 0;
    let more: boolean | ThrownAnyPostgresError;
    if (byteLength === 0) {
      try {
        more = forEach(true, index, NOTHING);
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        more = e;
      }
    } else if (byteLength === NULL_INT4) {
      try {
        more = forEach(true, index, null);
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        more = e;
      }
    } else {
      if (byteLength > remainingBytes) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
      remainingBytes = (remainingBytes - byteLength) >>> 0;
      const bytes = reader.bytes(byteLength);
      try {
        more = forEach(true, index, bytes);
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        more = e;
      }
    }
    if (!(!(more instanceof ThrownAnyPostgresError) && more)) {
      if (!(more instanceof ThrownAnyPostgresError) && !more) break;
      if (!(more instanceof ThrownAnyPostgresError)) unreachable();
      const err = more.error;
      // The rest of the row is skipped first, so the caller can fail this row alone.
      reader.skip(remainingBytes);
      throw new ThrownAnyPostgresError(err);
    }
  }
}

const NULL_INT4: u32 = 0xffffffff;

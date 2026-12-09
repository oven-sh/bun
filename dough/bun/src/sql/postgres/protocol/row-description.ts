"use on demand";
import { caught, unreachable } from "../../../../rust/core.ts";
import { pinned, roomy } from "../../../../rust/vec.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import { FieldDescription } from "./field-description.ts";
import type { NewReader } from "./new-reader.ts";

export class RowDescription implements Value {
  constructor(readonly fields: Lasting<Pinned<FieldDescription>[]>) {}

  static decodeInternal(reader: NewReader): RowDescription {
    // The Int32 message length bounds the field-count and every per-field
    // read; an overrun is a malformed RowDescription, not a ShortRead.
    let remainingBytes: usize = Math.max(reader.getLength() - 4, 0);
    if (remainingBytes < 2) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    const fieldCount = reader.short();
    remainingBytes -= 2;
    // `Vec.push` so `?` drops already-decoded elements automatically.
    const fields = pinned(roomy<Pinned<FieldDescription>>(fieldCount));
    for (let i = 0; i < fieldCount; i++) {
      const before = reader.peek().length;
      const field = caught(() => FieldDescription.decodeInternal(reader), ThrownAnyPostgresError);
      if (field instanceof ThrownAnyPostgresError) {
        if (field instanceof ThrownAnyPostgresError && field.error === AnyPostgresError.ShortRead)
          throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
        if (!(field instanceof ThrownAnyPostgresError)) unreachable();
        throw new ThrownAnyPostgresError(field.error);
      }
      const consumed = Math.max(before - reader.peek().length, 0);
      if (consumed > remainingBytes) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
      remainingBytes -= consumed;
      fields.push(field);
    }
    return new RowDescription(fields.all());
  }
}

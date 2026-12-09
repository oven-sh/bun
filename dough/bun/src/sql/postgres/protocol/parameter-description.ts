"use on demand";
import { swapped32 } from "../../../../rust/rare.ts";
import { filled, vecOf } from "../../../../rust/vec.ts";
import { load32 } from "dough";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import type { NewReader } from "./new-reader.ts";

export class ParameterDescription implements Value {
  constructor(readonly parameters: Lasting<u32[]>) {}

  static decodeInternal(reader: NewReader): ParameterDescription {
    // The Int32 message length bounds the Int16 count and the Int32[n]
    // body; an overrun is a malformed message, not a ShortRead.
    const remainingBytes = Math.max(reader.getLength() - 4, 0);
    if (remainingBytes < 2) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    const count = reader.short();
    if (count * 4 > remainingBytes - 2) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    const parameters = vecOf(filled<u32>(count, 0)).all();
    const data = reader.read(count * 4);
    const count2 = Math.trunc(data.length / 4);
    const count3 = Math.min(count2, parameters.length);
    for (let i = 0; i < count3; i++) {
      const src = data.subarray(i * 4, (i + 1) * 4);
      parameters[i] = swapped32(load32(src, 0));
    }
    return new ParameterDescription(parameters);
  }
}

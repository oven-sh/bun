"use on demand";
import type { NewReader } from "./new-reader.ts";

export class ParameterStatus implements Value {
  static decodeInternal(reader: NewReader): ParameterStatus {
    let remaining: usize = reader.bodyLength();
    const consumed = reader.stringWithin(remaining)[1];
    remaining -= consumed;
    reader.stringWithin(remaining);
    return new ParameterStatus();
  }
}

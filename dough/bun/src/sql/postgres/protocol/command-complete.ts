"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import type { NewReader } from "./new-reader.ts";

export class CommandComplete implements Value {
  constructor(readonly commandTag: Bytes) {}

  static decodeInternal(reader: NewReader): CommandComplete {
    "use inline";
    const remaining = reader.bodyLength();
    const commandTag = reader.stringWithin(remaining)[0];
    return new CommandComplete(commandTag);
  }
}

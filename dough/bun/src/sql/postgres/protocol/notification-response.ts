"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import type { NewReader } from "./new-reader.ts";

export class NotificationResponse implements Value {
  constructor(
    readonly channel: Bytes,
    readonly payload: Bytes,
  ) {}

  static decodeInternal(reader: NewReader): NotificationResponse {
    let remaining: usize = reader.bodyLength();
    if (remaining < 4) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    reader.int4();
    remaining -= 4;
    const [channel, consumed] = reader.stringWithin(remaining);
    remaining -= consumed;
    const payload = reader.stringWithin(remaining)[0];
    return new NotificationResponse(channel, payload);
  }
}

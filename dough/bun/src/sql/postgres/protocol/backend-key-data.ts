"use on demand";
import { bytesOf32, zeros } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { reversed } from "../../../../rust/formatting.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../any-postgres-error.ts";
import type { NewReader } from "./new-reader.ts";

export class BackendKeyData implements Value {
  constructor(
    readonly processId: u32,
    readonly secretKey: u32,
  ) {}

  /** No type byte, and `(1234 << 16) | 5678` where a StartupMessage has the protocol version. */
  cancelRequest(): Bytes {
    const packet = zeros(16);
    packet.set(reversed(bytesOf32(16)));
    packet.set(reversed(bytesOf32(0x4d2162e)), 4);
    packet.set(reversed(bytesOf32(this.processId)), 8);
    packet.set(reversed(bytesOf32(this.secretKey)), 12);
    return kept(packet);
  }

  static decodeInternal(reader: NewReader): BackendKeyData {
    if (!reader.expectInt(12)) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidBackendKeyData);
    return new BackendKeyData(reader.int4(), reader.int4());
  }
}

"use on demand";
import { fourBytes } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";

export class PacketHeader implements Value {
  constructor(
    readonly length: u32,
    readonly sequenceId: u8,
  ) {}

  /** With the bytes behind it. */
  static decode(bytes: Bytes): [PacketHeader, Bytes] | null {
    if (bytes.length < 4) return null;
    const x = bytes.subarray(0, 4);
    const rest = bytes.subarray(4);
    const a = x[0];
    const b = x[1];
    const c = x[2];
    const sequenceId = x[3];
    const header = new PacketHeader((a | (b << 8) | (c << 16) | (0 << 24)) >>> 0, sequenceId);
    return [header, rest];
  }

  encode(): Bytes {
    "use inline";
    return fourBytes(this.length & 255, (this.length >>> 8) & 255, (this.length >>> 16) & 255, this.sequenceId);
  }
}

export const PACKET_HEADER_SIZE: usize = 4;

/**
 * The header's length field is 24 bits. A single packet's payload must be
 * strictly smaller than this; a length of exactly 0xFFFFFF signals a
 * multi-packet continuation.
 */
export const PACKET_HEADER_MAX_PAYLOAD_LENGTH: usize = 0xffffff;

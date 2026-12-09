"use on demand";
import { Buf, bytesOf32, zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { u64 } from "dough";
import { encodeLengthInt } from "./encode-int.ts";
import { PACKET_HEADER_MAX_PAYLOAD_LENGTH, PACKET_HEADER_SIZE, PacketHeader } from "./packet-header.ts";

/** Appends one packet to a buffer. It has no header until `end`. */
export class PacketWriter implements Value {
  constructor(
    public buffer: Pinned<Buf>,
    readonly start: usize,
    readonly sequenceId: u8,
  ) {}

  static withStart(buffer: Pinned<Buf>, sequenceId: u8): Pinned<PacketWriter> {
    "use inline";
    const start = buffer.length;
    buffer.add(zeros(4));
    return new PacketWriter(buffer, start, sequenceId);
  }

  /** A payload of `MAX` bytes or more goes on in further packets, the last one shorter, empty if need be. */
  end(this: Pinned<PacketWriter>): void {
    const payload = this.start + PACKET_HEADER_SIZE;
    const length = this.buffer.length - payload;
    const extraPackets = Math.trunc(length / MAX);
    this.buffer.resize(this.buffer.length + extraPackets * PACKET_HEADER_SIZE, 0);
    const end = extraPackets + 1;
    for (let index = end - 1; index >= 0; index--) {
      const from = index * MAX;
      const to = Math.min(length, (index + 1) * MAX);
      const header: PacketHeader = new PacketHeader(Math.max(to - from, 0) >>> 0, (this.sequenceId + (index & 255)) & 255);
      const headerOffset = this.start + index * (PACKET_HEADER_SIZE + MAX);
      if (index > 0) this.buffer.room.copyWithin(headerOffset + PACKET_HEADER_SIZE, payload + from, payload + to);
      this.buffer.room.set(header.encode(), headerOffset);
    }
  }

  write(this: Pinned<PacketWriter>, data: Bytes): void {
    this.buffer.add(data);
  }

  writeLengthEncodedInt(this: Pinned<PacketWriter>, data: u64): void {
    "use inline";
    this.write(encodeLengthInt(data).sliceU8());
  }

  writeLengthEncodedString(this: Pinned<PacketWriter>, data: Bytes): void {
    "use inline";
    this.writeLengthEncodedInt(u64(data.length));
    this.write(data);
  }

  int4(this: Pinned<PacketWriter>, value: u32): void {
    this.write(bytesOf32(value));
  }

  int1(this: Pinned<PacketWriter>, value: u8): void {
    this.buffer.push(value);
  }

  writeZ(this: Pinned<PacketWriter>, value: Bytes): void {
    "use inline";
    this.write(value);
    if (!(value.length > 0 && value[value.length - 1] === 0)) this.int1(0);
  }
}

const MAX: usize = PACKET_HEADER_MAX_PAYLOAD_LENGTH;

"use on demand";
import { u16FromNeSlice, u16SIZE, u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { packetReaderInt } from "./packet-reader.ts";
import { type StatusFlags, statusFlagsFromInt } from "../status-flags.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export class EOFPacket implements Value {
  constructor(
    public header: u8,
    public statusFlags: StatusFlags,
  ) {}

  static default(): Pinned<EOFPacket> {
    return new EOFPacket(254, 0);
  }

  decodeInternal(this: Pinned<EOFPacket>, reader: StackReader): void {
    this.header = packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    if (this.header !== 254) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidEOFPacket);
    // warnings
    packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
    this.statusFlags = statusFlagsFromInt(packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice));
  }
}

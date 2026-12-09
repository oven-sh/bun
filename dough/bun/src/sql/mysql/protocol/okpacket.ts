"use on demand";
import { u64 } from "dough";
import { u16FromNeSlice, u16SIZE, u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { packetReaderEncodedLenInt, packetReaderInt, packetReaderPeek, packetReaderRead } from "./packet-reader.ts";
import { type StatusFlags, statusFlagsFromInt } from "../status-flags.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export class OKPacket implements Value {
  constructor(
    public header: u8,
    public affectedRows: u64,
    public lastInsertId: u64,
    public statusFlags: StatusFlags,
  ) {}

  static default(): Pinned<OKPacket> {
    return new OKPacket(/* header */ 0, /* affectedRows */ 0n, /* lastInsertId */ 0n, /* statusFlags */ 0);
  }

  decodeInternal(this: Pinned<OKPacket>, reader: StackReader): void {
    this.header = packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    if (this.header !== 0 && this.header !== 254) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidOKPacket);
    // Affected rows (length encoded integer)
    this.affectedRows = packetReaderEncodedLenInt(reader);
    // Last insert ID (length encoded integer)
    this.lastInsertId = packetReaderEncodedLenInt(reader);
    // Status flags
    this.statusFlags = statusFlagsFromInt(packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice));
    // Warnings
    packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
    // Info (EOF-terminated string)
    packetReaderRead(reader, packetReaderPeek(reader).length);
  }
}

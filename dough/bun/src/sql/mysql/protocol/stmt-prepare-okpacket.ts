"use on demand";
import { u16FromNeSlice, u16SIZE, u32FromNeSlice, u32SIZE, u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { packetReaderInt, packetReaderPeek } from "./packet-reader.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export class StmtPrepareOKPacket implements Value {
  constructor(
    public status: u8,
    public statementId: u32,
    public numColumns: u16,
    public numParams: u16,
  ) {}

  static default(): Pinned<StmtPrepareOKPacket> {
    return new StmtPrepareOKPacket(/* status */ 0, /* statementId */ 0, /* numColumns */ 0, /* numParams */ 0);
  }

  decode(this: Pinned<StmtPrepareOKPacket>, reader: StackReader): void {
    this.status = packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    if (this.status !== 0) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidPrepareOKPacket);
    this.statementId = packetReaderInt<u32, 4>(reader, u32SIZE, u32FromNeSlice);
    // No server issues it.
    if (this.statementId === 0) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidPrepareOKPacket);
    this.numColumns = packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
    this.numParams = packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
    // reserved_1
    packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    // warning_count
    if (packetReaderPeek(reader).length >= 2) packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
  }
}

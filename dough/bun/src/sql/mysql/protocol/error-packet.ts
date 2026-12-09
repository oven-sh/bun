"use on demand";
import { type Bytes, NOTHING, kept } from "../../../../rust/bytes.ts";
import { ch } from "dough";
import { u16FromNeSlice, u16SIZE, u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { packetReaderInt, packetReaderPeek, packetReaderRead, packetReaderSkip } from "./packet-reader.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export class ErrorPacket implements Value {
  constructor(
    public header: u8,
    public errorCode: u16,
    public sqlState: Bytes | null,
    public errorMessage: Bytes,
  ) {}

  static default(): Pinned<ErrorPacket> {
    return new ErrorPacket(/* header */ 255, /* errorCode */ 0, /* sqlState */ null, /* errorMessage */ NOTHING);
  }

  decodeInternal(this: Pinned<ErrorPacket>, reader: StackReader): void {
    this.header = packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    if (this.header !== 255) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidErrorPacket);
    this.errorCode = packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
    // Check if we have a SQL state marker
    const nextByte = packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    if (nextByte === ch("#")) {
      const sqlStateData = packetReaderRead(reader, 5);
      this.sqlState = kept(sqlStateData.subarray(0, 5));
    } else {
      // No SQL state, rewind one byte
      packetReaderSkip<i32>(reader, -1);
    }
    this.errorMessage = packetReaderRead(reader, packetReaderPeek(reader).length);
  }

  /** ER_NET_PACKET_TOO_LARGE: the server hangs up behind it. */
  endsSession(this: Pinned<ErrorPacket>): boolean {
    return this.errorCode === 1153;
  }
}

export class MySQLErrorOptions implements Value {
  constructor(
    public code: Bytes,
    readonly errno: u16 | null,
    readonly sqlState: Bytes | null,
  ) {}
}

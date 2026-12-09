"use on demand";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { immutableIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { packetReaderInt, packetReaderPeek, packetReaderRead } from "./packet-reader.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export class AuthSwitchRequest implements Value {
  constructor(
    public header: u8,
    public pluginName: Bytes,
    public pluginData: Bytes,
  ) {}

  static default(): Pinned<AuthSwitchRequest> {
    return new AuthSwitchRequest(254, NOTHING, NOTHING);
  }

  decodeInternal(this: Pinned<AuthSwitchRequest>, reader: StackReader): void {
    this.header = packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    if (this.header !== 254) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidAuthSwitchRequest);
    const remaining = packetReaderRead(reader, packetReaderPeek(reader).length);
    const zero = immutableIndexOfChar(remaining, 0);
    if (zero !== null) {
      // EOF String
      this.pluginName = remaining.subarray(0, zero);
      // End Of The Packet String
      this.pluginData = remaining.subarray(zero + 1);
      return;
    }
    throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidAuthSwitchRequest);
  }
}

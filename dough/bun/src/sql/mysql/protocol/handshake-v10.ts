"use on demand";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { u16FromNeSlice, u16SIZE, u32FromNeSlice, u32SIZE, u8FromNeSlice, u8SIZE } from "../../../bun-core/util.ts";
import { Capabilities, MariaDBCapabilities } from "../capabilities.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { NONCE_LENGTH } from "./auth.ts";
import { packetReaderInt, packetReaderRead, packetReaderReadZ, packetReaderSkip } from "./packet-reader.ts";
import { type StatusFlags, statusFlagsFromInt } from "../status-flags.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export class HandshakeV10 implements Value {
  constructor(
    public protocolVersion: u8,
    readonly authPluginData: Inline<Bytes, 20>,
    readonly capabilityFlags: Inline<Pinned<Capabilities>>,
    public mariadbCapabilityFlags: MariaDBCapabilities,
    public statusFlags: StatusFlags,
    public authPluginName: Bytes,
  ) {}

  static default(): Pinned<HandshakeV10> {
    return new HandshakeV10(
      /* protocolVersion */ 10,
      /* authPluginData */ new Uint8Array(20),
      /* capabilityFlags */ Capabilities.default().moved(),
      /* mariadbCapabilityFlags */ MariaDBCapabilities.default(),
      /* statusFlags */ 0,
      /* authPluginName */ NOTHING,
    );
  }

  decodeInternal(this: Pinned<HandshakeV10>, reader: StackReader): void {
    // Protocol version
    this.protocolVersion = packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    if (this.protocolVersion !== 10) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.UnsupportedProtocolVersion);
    // Server version (null-terminated string)
    packetReaderReadZ(reader);
    // Connection ID (4 bytes)
    packetReaderInt<u32, 4>(reader, u32SIZE, u32FromNeSlice);
    // Auth plugin data part 1 (8 bytes)
    const authData = packetReaderRead(reader, 8);
    this.authPluginData.set(authData);
    // Skip filler byte
    packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    // Capability flags (lower 2 bytes)
    const capabilitiesLower = packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
    // Character set
    packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice);
    // Status flags
    this.statusFlags = statusFlagsFromInt(packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice));
    // Capability flags (upper 2 bytes)
    const capabilitiesUpper = packetReaderInt<u16, 2>(reader, u16SIZE, u16FromNeSlice);
    this.capabilityFlags.become(Capabilities.fromInt(((capabilitiesUpper << 16) | capabilitiesLower) >>> 0));
    // Length of auth plugin data
    const authPluginDataLen = Math.max(packetReaderInt<u8, 1>(reader, u8SIZE, u8FromNeSlice), 21);
    // Reserved bytes: 6 filler, then 4 a MariaDB 10.2+ server uses for
    // its extended capability flags. MariaDB marks itself by leaving
    // CLIENT_LONG_PASSWORD (its CLIENT_MYSQL) unset; MySQL zero-fills all 10.
    // https://mariadb.com/kb/en/connection/#initial-handshake-packet
    packetReaderSkip<i32>(reader, 6);
    const mariadbFlags = packetReaderInt<u32, 4>(reader, u32SIZE, u32FromNeSlice);
    this.mariadbCapabilityFlags = this.capabilityFlags.CLIENTLONGPASSWORD
      ? MariaDBCapabilities.default()
      : MariaDBCapabilities.fromInt(mariadbFlags);
    // Auth plugin data part 2: the rest of the nonce, then its terminating NUL
    const remainingAuthLen = authPluginDataLen - 8;
    const authData2 = packetReaderRead(reader, remainingAuthLen);
    this.authPluginData.set(authData2.subarray(0, NONCE_LENGTH - 8), 8);
    // Auth plugin name
    if (this.capabilityFlags.CLIENTPLUGINAUTH) this.authPluginName = packetReaderReadZ(reader);
  }
}

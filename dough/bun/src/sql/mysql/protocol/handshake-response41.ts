"use on demand";
import { Buf, zeros } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { letters, u64 } from "dough";
import { package_json_version_with_revision } from "../../../bun-core/global.ts";
import { type AuthResponse, authResponseLen, authResponseWrite } from "../auth-method.ts";
import type { Capabilities, MariaDBCapabilities } from "../capabilities.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { encodeLengthInt } from "./encode-int.ts";
import { PacketWriter } from "./packet-writer.ts";

const UTF8MB4_GENERAL_CI: u8 = 45;

const CONNECT_ATTRIBUTES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("_client_version"),
  bytesOf(package_json_version_with_revision),
  letters("_client_name"),
  letters("Bun"),
];

/** https://mariadb.com/kb/en/connection/#handshake-response-packet */
function start(
  capabilityFlags: Pinned<Capabilities>,
  mariadbCapabilityFlags: MariaDBCapabilities,
  sequenceId: u8,
  out: Pinned<Buf>,
): Pinned<PacketWriter> {
  const packet = PacketWriter.withStart(out, sequenceId);
  packet.int4(capabilityFlags.toInt());
  // max packet size
  packet.int4(0);
  packet.int1(UTF8MB4_GENERAL_CI);
  // 23 bytes of filler, of which MariaDB reads the last 4.
  packet.write(zeros(19));
  packet.int4(mariadbCapabilityFlags.toInt());
  return packet;
}

/** https://dev.mysql.com/doc/dev/mysql-server/8.4.6/page_protocol_connection_phase_packets_protocol_ssl_request.html */
export function writeSslRequest(
  capabilityFlags: Pinned<Capabilities>,
  mariadbCapabilityFlags: MariaDBCapabilities,
  out: Pinned<Buf>,
): void {
  start(capabilityFlags, mariadbCapabilityFlags, 1, out).end();
}

export class HandshakeResponse41 implements Value {
  constructor(
    readonly capabilityFlags: Inline<Pinned<Capabilities>>,
    readonly mariadbCapabilityFlags: MariaDBCapabilities,
    readonly username: Bytes,
    readonly authResponse: AuthResponse,
    readonly database: Bytes,
    readonly authPluginName: Bytes,
    readonly sequenceId: u8,
  ) {}

  write(this: Pinned<HandshakeResponse41>, out: Pinned<Buf>): void {
    const packet = start(this.capabilityFlags.copy(), this.mariadbCapabilityFlags, this.sequenceId, out);
    packet.writeZ(this.username);
    if (this.capabilityFlags.CLIENTSECURECONNECTION) {
      const len2 = authResponseLen(this.authResponse);
      if (len2 > 255) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.Overflow);
      packet.int1(len2);
      authResponseWrite(this.authResponse, packet);
    } else {
      authResponseWrite(this.authResponse, packet);
      packet.int1(0);
    }
    if (this.capabilityFlags.CLIENTCONNECTWITHDB) packet.writeZ(this.database);
    if (this.capabilityFlags.CLIENTPLUGINAUTH) packet.writeZ(this.authPluginName);
    let sum: usize = 0;
    for (const item of [CONNECT_ATTRIBUTES[0], CONNECT_ATTRIBUTES[1], CONNECT_ATTRIBUTES[2], CONNECT_ATTRIBUTES[3]] as const) {
      sum += encodeLengthInt(u64(item.length)).len() + item.length;
    }
    packet.writeLengthEncodedInt(u64(sum));
    for (const text of [CONNECT_ATTRIBUTES[0], CONNECT_ATTRIBUTES[1], CONNECT_ATTRIBUTES[2], CONNECT_ATTRIBUTES[3]] as const) {
      packet.writeLengthEncodedString(text);
    }
    packet.end();
  }
}

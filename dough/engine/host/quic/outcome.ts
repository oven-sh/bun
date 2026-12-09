"use dough";
import type { Bytes } from "../../../bun/crypto/reader.ts";
import { Address } from "../../../bun/net/address.ts";
import type { Connection } from "../../../bun/quic/connection.ts";
import { Parameters } from "../../../bun/quic/wire.ts";
import * as E from "../../index.ts";
import { JSObject, Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Trouble, WRONG_NAME } from "../net/tls-trouble.ts";

function flawNamed(code: string, name: string): Trouble {
  if (code !== WRONG_NAME) return Trouble.named(code);
  return Address.parse(name, 0) === null ? new Trouble("HOSTNAME_MISMATCH", "Hostname mismatch") : new Trouble("UNSPECIFIED", "IP address mismatch");
}

/** What has come of the handshake */
export class Outcome {
  readonly name: string | undefined;
  readonly protocol: string | undefined;
  readonly cipher: string | undefined;
  readonly flaw: Trouble | null;
  readonly certificate: Bytes | null;
  readonly peerCertificate: Bytes | null;
  readonly triedEarlyData: boolean;
  readonly hasEarlyData: boolean;
  readonly peer: Parameters;
  private readonly group: u16;

  constructor(c: Connection) {
    const tls = c.tls!;
    this.name = tls.serverName || undefined;
    this.protocol = tls.alpnProtocol || undefined;
    this.cipher = tls.suite?.name;
    this.certificate = tls.chosen ?? tls.context.shown.leaf;
    this.peerCertificate = tls.peerCertificates.at(0) ?? null;
    const code = this.peerCertificate === null && c.isServer ? "UNSPECIFIED" : tls.authorizationError;
    this.flaw = code === "" ? null : flawNamed(code, tls.serverName);
    this.triedEarlyData = tls.triedEarlyData;
    this.hasEarlyData = tls.hasEarlyData;
    this.peer = c.told!;
    this.group = tls.group;
  }

  ephemeralKey(): JS {
    const which = [0x1d, 0x17, 0x18, 0x19, 0x11ec].indexOf(this.group);
    if (which < 0) return undefined;
    const o = E.newObject();
    o.create("type", "ECDH");
    o.create("name", ["X25519", "P-256", "P-384", "P-521", "X25519MLKEM768"][which]);
    o.create("size", [253, 256, 384, 521, 0][which]);
    return o;
  }
}

function bare(): JSObject {
  return new Loose(E.rootShape(null));
}

export function usualApplication(): JSObject {
  const o = bare();
  o.create("maxHeaderPairs", E.bigFromInt(128));
  o.create("maxHeaderLength", E.bigFromInt(16384));
  o.create("maxFieldSectionSize", E.bigFromInt(0));
  o.create("qpackMaxDtableCapacity", E.bigFromInt(0));
  o.create("qpackEncoderMaxDtableCapacity", E.bigFromInt(0));
  o.create("qpackBlockedStreams", E.bigFromInt(0));
  o.create("enableConnectProtocol", false);
  o.create("enableDatagrams", true);
  return o;
}

function hexOf(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
  return text;
}

export function parametersValue(given: Parameters | null, isOwn: boolean): JSObject {
  const o = bare(), p = given ?? new Parameters();
  const put = (name: Atom, n: int): void => void o.create(name, E.bigFromInt(given === null ? 0 : n));
  const id = (name: Atom, bytes: Bytes | null): void => void o.create(name, bytes === null || bytes.length === 0 ? undefined : hexOf(bytes));
  put("initialMaxStreamDataBidiLocal", p.bidiLocal);
  put("initialMaxStreamDataBidiRemote", p.bidiRemote);
  put("initialMaxStreamDataUni", p.uni);
  put("initialMaxData", p.data);
  put("initialMaxStreamsBidi", p.streamsBidi);
  put("initialMaxStreamsUni", p.streamsUni);
  put("maxIdleTimeout", Math.trunc(p.idle / 1000));
  put("maxUdpPayloadSize", isOwn && p.payload === 65527 ? 0 : p.payload);
  put("ackDelayExponent", p.ackExponent);
  put("maxAckDelay", p.ackDelay);
  put("activeConnectionIDLimit", p.ids);
  put("maxDatagramFrameSize", p.datagram < 0 ? 1200 : p.datagram);
  o.create("disableActiveMigration", p.forbidsMigration);
  id("initialSCID", p.initialId);
  id("retrySCID", p.retryId);
  id("originalDCID", p.originalId);
  return o;
}

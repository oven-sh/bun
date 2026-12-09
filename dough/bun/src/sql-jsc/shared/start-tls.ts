"use on demand";
import { type Aim, aimed } from "../../../rust/pointers.ts";
import { Secrets } from "../../../rust/sockets.ts";
import type { SSLConfig } from "../../http/ssl-config.ts";
import { virtualMachineGet, virtualMachineUwsLoop } from "../../model/jsc/virtual-machine.ts";
import type { Loop } from "../../model/uws-sys/loop-.ts";
import { initializedGroupAdoptTls } from "../../model/uws-sys/socket-group.ts";
import { sslConfigRejectUnauthorized, sslConfigSni } from "../jsc.ts";
import { SSLMode } from "../../sql/shared/sslmode.ts";
import {
  type AnySocket,
  AnySocketKind,
  internalSocketGet,
  newSocketHandlerFrom,
  newSocketHandlerSetInlineReject,
} from "../../uws-sys/socket.ts";
import type { SocketKind } from "../../uws-sys/socket-kind.ts";

export const enum StartTlsError {
  /** The socket is not a connected plain one. */
  NotPlain,
  Failed,
}

/** https://github.com/porsager/postgres/blob/6ec85a432b17661ccacbdf7f765c651e88969d36/src/connection.js#L272-L279 */
export function verifiesCertificate(tlsConfig: Pinned<SSLConfig> | null, sslMode: SSLMode): boolean {
  "use inline";
  return sslConfigRejectUnauthorized(tlsConfig) !== 0 && (sslMode === SSLMode.VerifyCa || sslMode === SSLMode.VerifyFull);
}

/** Turns the plain socket of `owner` into a TLS client socket and starts the handshake. */
export function startTls<
  T extends { socket2(): Aim<AnySocket>; socket3(): Aim<AnySocket> },
  OClass extends { readonly KIND2: SocketKind; rcDeref(this_: T | null): void },
>(
  owner: T,
  group: (a: Pinned<Loop>) => void,
  secure: Secrets | null,
  tlsConfig: Pinned<SSLConfig> | null,
  sslMode: SSLMode,
  classOfO: OClass,
): void {
  const to = owner.socket2();
  const anySocket = aimed<AnySocket>(to);
  if (anySocket.kind !== AnySocketKind.SocketTcp) throw new ThrownStartTlsError(StartTlsError.NotPlain);
  const tcp = anySocket.value;
  const raw = internalSocketGet(tcp);
  if (raw === null) throw new ThrownStartTlsError(StartTlsError.NotPlain);
  const sslCtx = secure!;
  group(virtualMachineUwsLoop(virtualMachineGet()));
  if (initializedGroupAdoptTls(owner, sslCtx, sslConfigSni(tlsConfig), classOfO) === null)
    throw new ThrownStartTlsError(StartTlsError.Failed);
  if (verifiesCertificate(tlsConfig, sslMode)) newSocketHandlerSetInlineReject(newSocketHandlerFrom(raw), true);
  raw.startTlsHandshake();
}

export class ThrownStartTlsError {
  constructor(readonly error: StartTlsError) {}
}

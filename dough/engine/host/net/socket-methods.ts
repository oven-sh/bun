"use dough";
import { Version } from "../../../bun/crypto/tls-suites.ts";
import { declassify, latin1 } from "dough";
import { Session, Tls } from "../../../bun/crypto/tls.ts";
import { Address, Family } from "../../../bun/net/address.ts";
import { loop, Watched } from "../../../bun/net/poller.ts";
import { Socket } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { Args, JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { bytesOf, expose, integer } from "../system.ts";
import { PipeLine, streamLines } from "./duplex.ts";
import { isInRanges } from "./ranges.ts";
import { withPayload } from "./server-websocket.ts";
import { certificates, copyOf, isBinary, Native, newError, newNodeBuffer, refuse, unwrapped } from "./shared.ts";
import { PRIVATE, SocketOptions } from "./socket-handlers.ts";
import { shapes } from "./socket-state.ts";
import { payloadOf, SocketObject } from "./sockets.ts";

function familyOf(address: Address | null | undefined): JS {
  return address?.family === Family.V4 ? "IPv4" : address?.family === Family.V6 ? "IPv6" : undefined;
}

function portOf(address: Address | null | undefined): JS {
  return familyOf(address) === undefined ? undefined : address?.port;
}

function cipherOf(tls: Tls): JS {
  const o = E.newObject();
  o.create("name", tls.suite?.name ?? null);
  o.create("standardName", tls.suite?.standardName ?? null);
  o.create("version", tls.suite === null ? null : tls.suite.since > 0x301 ? nameOf(tls.suite.since) : tls.suite.isEphemeral ? "TLSv1.0" : "SSLv3");
  return o;
}

function nameOf(version: u16): string {
  return version === 0x301 ? "TLSv1" : "TLSv1." + String(version - 0x301);
}

function ephemeralKeyOf(tls: Tls): JS {
  const o = E.newObject(), which = [0x1d, 0x17, 0x18, 0x19, 0x11ec, 0x202].indexOf(tls.group);
  if (which < 0 || (tls.isResumed && tls.version < 0x304)) return o;
  o.create("type", which < 4 ? "ECDH" : "TLSGroup");
  o.create("name", ["X25519", "prime256v1", "secp384r1", "secp521r1", "X25519MLKEM768", "MLKEM1024"][which]);
  if (which < 4) o.create("size", [253, 256, 384, 521][which]);
  return o;
}

function exported(s: SocketObject, length: JS, label: JS, context: JS): JS {
  if (s.tls === null) return undefined;
  if (typeof length !== "number") throw newError("Expected length to be a number");
  if (length < 0) throw newError("Expected length to be a positive number");
  if (typeof label !== "string") throw newError("Expected label to be a string");
  const more = context === undefined ? null : withPayload(payloadOf(context instanceof E.StringObject ? E.toStr(context) : context, undefined), copyOf);
  if (s.tls === null) return undefined;
  const keys = length > 1 << 24 || label.length > 1 << 16 ? null : s.tls?.exportKeys(latin1(new TextEncoder().encode(label)), more, length | 0);
  if (keys === null) throw newError(length > 255 * 32 ? "OpenSSL OUTPUT_TOO_LARGE via OPENSSL_internal HKDF functions" : "Failed to export keying material");
  return keys === undefined ? undefined : newNodeBuffer(declassify(keys));
}

function unlessEmpty(bytes: Uint8Array | undefined): JS {
  return bytes === undefined || bytes.length === 0 ? undefined : newNodeBuffer(bytes.slice());
}

function numberOf(s: SocketObject): int {
  const line = s.socket?.line;
  return line instanceof PipeLine ? line.number : s.more.stream !== null ? -1 : (s.socket?.descriptor()?.number ?? -1);
}

function defineSocket(name: Atom): E.Shape {
  const c = new Native<SocketObject>(name, v => (v instanceof SocketObject ? v : null));
  const cached = (key: Atom, get: Own<(s: SocketObject) => JS>): void =>
    c.getter(key, s => {
      const known = (s.own.cached ??= new Map<string, JS>());
      if (!known.has(key)) known.set(key, get(s));
      return known.get(key);
    });
  c.getter("alpnProtocol", s => s.tls?.alpnProtocol || false);
  c.getter("authorized", s => s.isAuthorized);
  c.getter("bytesWritten", s => s.bytesWritten);
  c.method("close", 0, s => void s.close());
  c.field("data", s => s.data, (s, v) => void (s.data = v));
  c.method("disableRenegotiation", 0, s => void s.tls?.refuseToRenegotiate());
  c.method("end", 3, (s, args) => s.write(args, true));
  c.method("exportKeyingMaterial", 3, (s, args) => exported(s, args.at(0), args.at(1), args.at(2)));
  c.getter("fd", s => numberOf(s));
  c.method("flush", 0, s => void s.flush());
  c.method("getAuthorizationError", 0, s => s.authorizationError);
  const certificate = (as: Atom, der: Uint8Array | undefined): JS => (der === undefined ? undefined : certificates.call(as, newNodeBuffer(der.slice())));
  c.method("getCertificate", 0, s => certificate("legacyOf", s.tls?.chosen ?? s.more.context?.shown.leaf ?? undefined));
  c.method("getCipher", 0, s => (s.tls === null ? undefined : cipherOf(s.tls!)));
  c.method("getEphemeralKeyInfo", 0, s => (s.tls?.isServer === false ? ephemeralKeyOf(s.tls!) : null));
  c.method("getPeerCertificate", 1, (s, args) => s.peerCertificate(args.at(0)));
  c.method("getPeerX509Certificate", 0, s => certificate("x509Of", s.tls?.peerCertificates.at(0)));
  c.method("getServername", 0, s => s.tls?.serverName || undefined);
  c.method("getSession", 0, s => {
    const session = s.tls?.latestSession() ?? s.more.offered;
    return session === null ? undefined : newNodeBuffer(declassify(session.toBytes()));
  });
  c.method("getSharedSigalgs", 0, s => (s.tls === null ? null : E.arrayOf([])));
  c.method("getTLSFinishedMessage", 0, s => (s.tls?.version === Version.Tls13 ? undefined : unlessEmpty(s.tls?.finished)));
  c.method("getTLSPeerFinishedMessage", 0, s => (s.tls?.version === Version.Tls13 ? undefined : unlessEmpty(s.tls?.peerFinished)));
  c.method("getTLSTicket", 0, s => unlessEmpty(s.tls?.latestSession()?.ticket));
  c.method("getTLSVersion", 0, s => (s.tls === null ? null : nameOf(s.tls!.version || s.tls!.context.options.maxVersion)));
  c.method("getTypeOfService", 0, s => s.socket?.typeOfService() ?? -9);
  c.method("getX509Certificate", 0, s => certificate("x509Of", s.tls?.chosen ?? s.more.context?.shown.leaf ?? undefined));
  c.method("isSessionReused", 0, s => s.tls?.isResumed === true);
  c.getter("listener", s => (s.socket === null || s.more.twin !== null ? undefined : (s.listener ?? undefined)));
  cached("localAddress", s => s.socket?.localAddress()?.ip || undefined);
  cached("localFamily", s => familyOf(s.socket?.localAddress()));
  cached("localPort", s => portOf(s.socket?.localAddress()));
  c.method("pause", 0, s => void s.pause());
  c.getter("readyState", s => s.readyState);
  c.method("ref", 0, s => void s.reference(true));
  c.method("reload", 1, (s, args) => void s.reload(args.at(0)));
  cached("remoteAddress", s => s.socket?.remoteAddress()?.ip || undefined);
  cached("remoteFamily", s => familyOf(s.socket?.remoteAddress()));
  c.getter("remotePort", s => portOf(s.socket?.remoteAddress()));
  c.method("renegotiate", 0, () => undefined);
  c.method("resume", 0, s => void s.resume());
  c.method("resumeSNI", 2, (s, args) => void s.resumeWith(args.at(0), E.toBoolean(args.at(1))));
  c.method("setKeepAlive", 2, (s, args) => s.setKeepAlive(E.toBoolean(args.at(0)), args.at(1)));
  c.method("setKeyCert", 1, (s, args) => void s.setKeyCert(args.at(0)));
  c.method("setMaxSendFragment", 1, (s, args) => {
    const size = args.at(0), tls = s.tls;
    if (s.socket === null || !s.isSecure) return false;
    if (typeof size !== "number") throw newError("Expected size to be a number");
    if (!(size >= 512 && size < 16385)) return false;
    s.own.mostPlain = Math.min(Math.max(size | 0, 512), 16384);
    if (tls !== null) tls.mostPlain = s.more.mostPlain;
    return true;
  });
  c.method("setNoDelay", 1, (s, args) => s.setNoDelay(args.length === 0 || E.toBoolean(args.at(0))));
  c.method("setServername", 1, (s, args) => {
    const name = args.at(0);
    if (!s.isSecure) return undefined;
    if (s.isTlsServer) throw newError("Cannot issue SNI from a TLS server-side socket");
    if (typeof name !== "string") throw newError('Expected "serverName" to be a string');
    if (name !== "" && s.tls?.wasOpen === true) throw newError("Already started.");
    return void s.change(security => void (security.serverName = name));
  });
  c.method("setSession", 1, (s, args) => {
    if (!s.isSecure) return undefined;
    if (typeof unwrapped(args.at(0)) !== "string" && !isBinary(args.at(0))) throw newError("Expected session to be a string, Buffer or TypedArray");
    const bytes: Lasting<Uint8Array> = withPayload(payloadOf(args.at(0), undefined), copyOf);
    if (s.socket !== null && s.socket?.tls === null) s.own.offered = Session.from(bytes);
    return undefined;
  });
  c.method("setTypeOfService", 1, (s, args) => {
    if (typeof args.at(0) === "number" && !Number.isInteger(E.toNumber(args.at(0)))) refuse('The "tos" property must be of type integer. Received number');
    const tos = integer(args.at(0) ?? 0, "tos", 0, 255);
    return s.socket?.setTypeOfService(tos) ?? -9;
  });
  c.method("setVerifyMode", 2, (s, args) => void s.setVerifyMode(args.at(0), args.at(1)));
  c.method("shutdown", 1, (s, args) => void s.shutDown(E.toBoolean(args.at(0))));
  c.method("terminate", 0, s => void s.terminate());
  c.method("timeout", 1, (s, args) => void s.setTimeout(args.at(0)));
  c.method("unref", 0, s => void s.reference(false));
  c.method("upgradeTLS", 1, (s, args) => s.upgradeTLS(args.at(0), false));
  c.method("write", 3, (s, args) => s.write(args, false));
  E.accessor(c.proto, "writeQueueSize", s => (s instanceof SocketObject ? s.queueSize : undefined), null);
  c.disposesLike("end");
  return c.seal();
}

function connect(again: JS, options: JS): JS {
  if (!(options instanceof JSObject)) refuse("Expected options object");
  const read = new SocketOptions(options, false);
  return (again instanceof SocketObject && again.more.above === null ? again : new SocketObject(read.security !== null)).connect(read);
}

export function defineSockets(into: JSObject): void {
  shapes.tcp = defineSocket("TCPSocket");
  shapes.tls = defineSocket("TLSSocket");
  expose(into, "connect", 1, (self, args) => connect(undefined, args.at(0)));
  expose(into, "reconnect", 2, (self, args) => connect(args.at(0), args.at(1)));
  expose(into, "newSocket", 1, (self, args) => {
    const socket = new SocketObject(args.at(0) === true);
    socket.defersName = true;
    return socket;
  });
  const act = (name: Atom, otherwise: JS, body: Own<(s: SocketObject, args: Args) => JS>): void =>
    expose(into, name, 1, (self, args) => {
      const socket = args.at(0);
      return socket instanceof SocketObject ? body(socket, args) : otherwise;
    });
  act("writeAll", -9, (s, args) => s.writeAll(args.at(1), args.at(2)));
  act("getBytesRead", 0, s => s.bytesRead);
  act("hasPendingRead", false, s => s.socket?.hasPendingRead() ?? false);
  act("isNamedPipeSocket", false, s => s.socket !== null && (s.more.stream !== null || s.socket?.line instanceof PipeLine));
  act("upgradeDeferringName", undefined, (s, args) => s.upgradeTLS(args.at(1), true));
  act("checkName", undefined, (s, args) => void (s.defersName = args.at(1) !== true));
  act("releaseHeldFlight", undefined, s => void s.socket?.dropHeldFlight());
  act("firstFlightBeforeFin", undefined, s => {
    const socket = s.socket;
    if (socket !== null) socket.greetsBeforeEnd = true;
    return undefined;
  });
  act("httpConnectionOf", undefined, s => s.http ?? undefined);
  act("closedWithAllDataSent", false, s => s.sentEverything);
  expose(into, "upgradeDuplexToTLS", 3, (self, args) => SocketObject.overStream(args.at(0), args.at(1), args.at(2) === true));
  expose(into, "upgradedDuplexLiveCount", 0, () => streamLines.live);
  expose(into, "countOfSockets", 0, () => Watched.count(w => w instanceof Socket));
  expose(into, "sweptAt", 0, () => loop.sweptAt);
  expose(into, "sweepSocketTimers", 1, (self, args) => {
    const count = integer(args.at(0), "count", 0, 65535);
    if (loop.isSweeping) throw newError("sweepSocketTimers() cannot be called from a socket timeout handler");
    for (let i = 0; i < count; i++) Watched.sweep();
    return undefined;
  });
  into.create("defaultTimeout", PRIVATE.defaultTimeout);
  into.create("fdIsWriteOnly", PRIVATE.fdIsWriteOnly);
  expose(into, "canonicalAddress", 1, (self, args) => Address.parse(E.toStr(args.at(0)), 0)?.ip);
  expose(into, "isInRanges", 3, (self, args) => {
    const address = E.toStr(args.at(1)), family = E.toStr(args.at(2));
    return isInRanges(bytesOf(args.at(0), "ranges"), address, family);
  });
}

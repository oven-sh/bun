"use dough";
// What both sides do (RFC 8446, sections 4.2 and 4.4).
import { declassify, storeLatin1 } from "dough";
import { concat, fromHex, isEqual, isSame } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { flawInChain, isFatal, isFor } from "./chain.ts";
import { Malformed, NOTHING, Reader } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { Identity, TlsError } from "./tls-context.ts";
import { KeyShare, Protection, Schedule } from "./tls-keys.ts";
import { Alert, Handshake, Message, Records, TlsState, fail } from "./tls-records.ts";
import { Session, seconds } from "./tls-session.ts";
import { Suite, Version, schemeFor } from "./tls-suites.ts";
import { Writer } from "./writer.ts";
import { Certificate, Purpose, Usage } from "./x509.ts";

export const enum Extension {
  ServerName = 0,
  Status = 5,
  Groups = 10,
  PointFormats = 11,
  Signatures = 13,
  Alpn = 16,
  Timestamps = 18,
  ExtendedSecret = 23,
  Ticket = 35,
  SharedKey = 41,
  EarlyData = 42,
  Versions = 43,
  Cookie = 44,
  Modes = 45,
  Authorities = 47,
  KeyShare = 51,
  Quic = 57,
  Renegotiation = 0xff01,
}

export const TRY_AGAIN = fromHex("cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c");
export const DOWNGRADE = fromHex("444f574e475244");

export function numbers(list: Reader): u16[] {
  "use total";
  const all: u16[] = [];
  do all.push(list.u16());
  while (!list.isEmpty());
  return all;
}

export class Extensions {
  private readonly all = new Map<int, Bytes>();
  last: int = -1;

  constructor(list: Reader) {
    while (!list.isEmpty()) {
      this.last = list.u16();
      if (this.all.has(this.last)) fail(Alert.Decode, "DUPLICATE_EXTENSION");
      this.all.set(this.last, list.sized(2));
    }
  }

  has(type: u16): boolean {
    return this.all.has(type);
  }

  /** One that has nothing more to say. */
  flag(type: u16): boolean {
    if (this.has(type)) this.get(type).finish();
    return this.has(type);
  }

  /** It has to be there. */
  get(type: u16): Reader {
    return new Reader(this.all.get(type) ?? fail(Alert.MissingExtension, "MISSING_EXTENSION"));
  }

  /** One that consists of a list. */
  list(type: u16, size: 1 | 2): Reader {
    const outer = this.get(type);
    const list = outer.list(size);
    outer.finish();
    return list;
  }

  allow(types: int[]): void {
    for (const type of this.all.keys()) if (!types.includes(type)) fail(Alert.UnsupportedExtension, "UNEXPECTED_EXTENSION");
  }
}

export function writeExtension(w: Writer, type: u16, bytes: Uint8Array): void {
  w.number(2, type);
  w.sized(2, bytes);
}

export function writeNumbers(w: Writer, all: u16[]): void {
  w.list(2, () => all.forEach(n => w.number(2, n)));
}

export function writeList(w: Writer, type: u16, all: u16[]): void {
  w.number(2, type);
  w.list(2, () => writeNumbers(w, all));
}

export function writeProtocols(w: Writer, names: string[]): void {
  w.number(2, Extension.Alpn);
  w.list(2, () => w.list(2, () => names.forEach(name => w.sized(1, new TextEncoder().encode(name)))));
}

/** What is said for a certificate has to be well formed. Nothing more is made of it. */
export function checkStatus(status: Reader): void {
  if (status.u8() !== 1 || status.sized(3).length === 0) fail(Alert.Decode, "DECODE_ERROR");
  status.finish();
}

export function checkTimestamps(extensions: Extensions): void {
  if (!extensions.has(Extension.Timestamps)) return;
  const list = extensions.list(Extension.Timestamps, 2);
  do if (list.isEmpty() || list.sized(2).length === 0) fail(Alert.Decode, "ERROR_PARSING_EXTENSION");
  while (!list.isEmpty());
}

/** Who signs, and how. */
export class Signer {
  constructor(
    readonly identity: Identity,
    readonly code: u16,
  ) {}
}

function closer(flaw: string, alert: Alert): Alert {
  if (alert !== Alert.BadCertificate || flaw.startsWith("ERR_")) return alert;
  if (flaw === "CERT_REVOKED" || flaw === "INVALID_PURPOSE") return flaw === "CERT_REVOKED" ? Alert.Revoked : Alert.UnsupportedCertificate;
  if (flaw.endsWith("SIGNATURE_FAILURE")) return Alert.Decrypt;
  return flaw.endsWith("NOT_YET_VALID") || flaw.endsWith("HAS_EXPIRED") ? Alert.Expired : Alert.UnknownCertificate;
}

export abstract class EitherHandshake extends Handshake {
  protected schedule: Schedule | null = null;
  protected share: KeyShare | null = null;
  protected readonly flight = new Writer();
  protected expected: u8;
  protected peer: Certificate | null = null;

  constructor(protected readonly tls: Records) {
    super();
    this.expected = this.tls.isServer ? Message.ClientHello : Message.ServerHello;
  }

  wipe(): void {
    this.schedule = null;
    this.share = null;
  }

  rest(): void {
    this.flight.shrink();
    this.schedule?.rest();
  }

  protected begin(suite: Suite): void {
    this.schedule = new Schedule(suite);
    this.tls.suite = suite;
    this.tls.version = Version.Tls13;
  }

  /** Where it begins. */
  protected compose(type: u8, body: (w: Writer) => void): int {
    const start = this.flight.length;
    this.flight.number(1, type);
    this.flight.list(3, () => body(this.flight));
    return start;
  }

  protected write(type: u8, body: (w: Writer) => void): void {
    this.written(this.compose(type, body));
  }

  protected written(start: int): void {
    this.schedule?.add(this.flight.from(start));
  }

  protected flush(): void {
    this.tls.sendMessages(this.flight.from(0));
    this.flight.drop(this.flight.length);
  }

  protected derive(label: string, logged: string): Hidden {
    const secret = this.schedule!.derive(label);
    this.tls.log(logged, secret);
    return secret;
  }

  protected protection(label: string, logged: string): Protection {
    return Protection.from(this.schedule!.suite, this.derive(label, logged));
  }

  /** `schedule` has seen the `ClientHello`. */
  protected useEarly(schedule: Schedule): void {
    const secret = schedule.derive("c e traffic");
    this.tls.log("CLIENT_EARLY_TRAFFIC_SECRET", secret);
    this.tls.useEarly(schedule.suite, secret);
  }

  protected takeQuic(extensions: Extensions): void {
    if (this.tls.forQuic === null) return;
    this.tls.ofQuicPeer = extensions.get(Extension.Quic).rest;
    if (this.tls.alpnProtocol === "") fail(Alert.NoProtocol, "NO_APPLICATION_PROTOCOL");
  }

  /** The keys for the rest of the handshake. */
  protected useShared(shared: In): void {
    this.schedule!.mix(shared);
    this.share = null;
    const client = this.protection("c hs traffic", "CLIENT_HANDSHAKE_TRAFFIC_SECRET"), server = this.protection("s hs traffic", "SERVER_HANDSHAKE_TRAFFIC_SECRET");
    if (this.tls.isServer) this.tls.readWith(client), this.tls.writeWith(server);
    else this.tls.readWith(server), this.tls.writeWith(client);
  }

  protected noteExporter(): void {
    const secret = this.schedule!.derive("exp master");
    this.tls.log("EXPORTER_SECRET", secret);
    this.tls.exportFrom(secret);
  }

  protected toSign(byServer: boolean): Uint8Array {
    const start = new Uint8Array(98);
    start.fill(32, 0, 64);
    storeLatin1(start, 64, byServer ? "TLS 1.3, server CertificateVerify" : "TLS 1.3, client CertificateVerify");
    return concat(start, this.schedule!.digest());
  }

  protected signerFor(accepted: u16[], fits: (identity: Identity) => boolean): Signer | null {
    const { preferred } = this.tls.context.signatures;
    for (const identity of this.tls.context.identities().filter(fits)) {
      const code = preferred.find(c => accepted.includes(c) && schemeFor(c, identity.key.publicKey, this.tls.version) !== null);
      if (code !== undefined) return new Signer(identity, code);
    }
    return null;
  }

  protected choose(identity: Identity | null): void {
    if (identity !== null) this.tls.chosen = this.tls.context.shown.areListed ? identity.leaf : null;
  }

  /** A client without one says that it has none. */
  protected sendCertificates(identity: Identity | null): void {
    const isNew = this.tls.version === Version.Tls13;
    this.choose(identity);
    this.write(Message.Certificate, w => {
      if (isNew) w.number(1, 0);
      w.list(3, () => {
        for (const der of identity === null ? [] : this.tls.context.chainOf(identity)) {
          w.sized(3, der);
          if (isNew) w.number(2, 0);
        }
      });
    });
  }

  protected sign(w: Writer, signer: Signer, message: Uint8Array): void {
    const key = signer.identity.key;
    const signature = key.sign(schemeFor(signer.code, key.publicKey, this.tls.version)!, message) ?? fail(Alert.Internal, "INTERNAL_ERROR");
    if (this.tls.version >= Version.Tls12) w.number(2, signer.code);
    w.sized(2, signature);
  }

  protected sendVerify(signer: Signer): void {
    const message = this.toSign(this.tls.isServer);
    this.write(Message.Verify, w => this.sign(w, signer, message));
  }

  protected writeAuthorities(w: Writer): void {
    w.list(2, () => {
      const start = w.length;
      for (const name of this.tls.context.judge.authorities) {
        const bytes = new Uint8Array(name.length);
        storeLatin1(bytes, 0, name);
        if (w.length - start + bytes.length < 0xf000) w.sized(2, bytes);
      }
    });
  }

  protected sendFinished(proof: In): void {
    this.tls.finished = declassify(proof).slice();
    this.write(Message.Finished, w => w.add(this.tls.finished));
    this.flush();
  }

  protected takeFinished(body: Reader, proof: In): void {
    if (!declassify(isSame(proof, body.rest))) fail(Alert.Decrypt, "DIGEST_CHECK_FAILED");
    this.tls.peerFinished = body.rest.slice();
  }

  private distrust(code: string, alert: Alert): void {
    this.tls.authorizationError = code;
    const { rejectUnauthorized, rejectsAfterwards } = this.tls.context.options;
    if (rejectUnauthorized && !(rejectsAfterwards && this.tls.peerCertificates.length > 0)) throw new TlsError(code, code, closer(code, alert));
  }

  private judge(flaw: string, peer: Certificate): void {
    const tls = this.tls;
    tls.flaw = flaw;
    if (flaw !== "") this.distrust(flaw, flaw === "CERT_HAS_EXPIRED" ? Alert.Expired : flaw.includes("UNABLE") || flaw.includes("SELF") ? Alert.UnknownCa : Alert.BadCertificate);
    else if (!tls.isServer && (tls.context.options.ignoresHost ? tls.namer?.isWrong() === true : !isFor(peer, tls.serverName)))
      this.distrust("ERR_TLS_CERT_ALTNAME_INVALID", Alert.BadCertificate);
  }

  private takeProofs(extensions: Extensions): void {
    extensions.allow(this.tls.context.options.asksForProofs && !this.tls.isServer ? [Extension.Status, Extension.Timestamps] : []);
    if (extensions.has(Extension.Status)) checkStatus(extensions.get(Extension.Status));
    checkTimestamps(extensions);
  }

  /** False if there are none, and that is all right. */
  protected takeCertificates(body: Reader, usage: Usage): boolean {
    const tls = this.tls, isNew = tls.version === Version.Tls13;
    const given: Certificate[] = [];
    if (isNew && body.sized(1).length > 0) fail(Alert.IllegalParameter, "DECODE_ERROR");
    for (const list = body.list(3); !list.isEmpty(); ) {
      const der = list.sized(3);
      try {
        given.push(new Certificate(der));
      } catch (e) {
        if (e instanceof Malformed) fail(Alert.BadCertificate, "CANNOT_PARSE_LEAF_CERT");
        throw e;
      }
      if (isNew) this.takeProofs(new Extensions(list.list(2)));
    }
    body.finish();
    if (tls.state === TlsState.Open && !isEqual(given.at(0)?.der ?? NOTHING, tls.peerCertificates.at(0) ?? NOTHING)) fail(Alert.IllegalParameter, "SERVER_CERT_CHANGED");
    tls.peerCertificates = given.map(c => c.der);
    if (given.length === 0) {
      if (!tls.isServer) fail(Alert.Decode, "PEER_DID_NOT_RETURN_A_CERTIFICATE");
      if (tls.forQuic !== null) return false;
      const code = tls.context.options.rejectUnauthorized ? "ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE" : "UNABLE_TO_GET_ISSUER_CERT";
      this.distrust((tls.flaw = code), isNew ? Alert.CertificateRequired : Alert.HandshakeFailure);
      return false;
    }
    this.peer = given[0];
    const isFit = (given[0].usage & usage) !== 0;
    if (isNew && given[0].hasDamagedUsage) fail(Alert.IllegalParameter, "CANNOT_PARSE_LEAF_CERT");
    if (isNew && !isFit) fail(Alert.IllegalParameter, "KEY_USAGE_BIT_INCORRECT");
    const flaw = flawInChain(given, tls.context.judge.trusted(), tls.isServer ? Purpose.Client : Purpose.Server, Date.now() / 1000, tls.context.judge.rules);
    const goesOn = tls.isServer || !tls.context.options.rejectUnauthorized;
    if (isFatal(flaw, goesOn)) fail(flaw === "INVALID_EXTENSION" ? Alert.UnknownCertificate : Alert.Internal, "CERTIFICATE_VERIFY_FAILED");
    this.judge(flaw, given[0]);
    if (isFit) return true;
    if (tls.flaw !== "" && tls.context.options.rejectUnauthorized && !tls.isServer) throw new TlsError(tls.flaw, tls.flaw, Alert.BadCertificate);
    return fail(-1, "KEY_USAGE_BIT_INCORRECT");
  }

  protected takeSignature(body: Reader, message: Uint8Array): void {
    const key = this.peer!.key, version = this.tls.version;
    const code = version < Version.Tls12 ? 0 : body.u16();
    const scheme = version < Version.Tls12 || this.tls.context.shared.accepted.includes(code) ? schemeFor(code, key, version) : null;
    const signature = body.sized(2);
    body.finish();
    if (!key.verify(scheme ?? fail(Alert.IllegalParameter, "WRONG_SIGNATURE_TYPE"), message, signature)) fail(Alert.Decrypt, "BAD_SIGNATURE");
  }

  /** The peer is who it was then. */
  protected recall(session: Session): void {
    const tls = this.tls;
    tls.isResumed = true;
    tls.proved = session.proved;
    tls.peerCertificates = session.certificates.slice();
    if (session.certificates.length > 0) this.judge(session.flaw, new Certificate(session.certificates[0]));
    else tls.authorizationError = tls.flaw = session.flaw;
  }

  protected conclude(): void {
    const tls = this.tls;
    tls.authorized = tls.peerCertificates.length > 0 && tls.authorizationError === "";
    if (!tls.isResumed) tls.proved = seconds();
  }
}

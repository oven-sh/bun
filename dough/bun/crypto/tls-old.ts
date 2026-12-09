"use dough";
// TLS 1.0 to 1.2 from the second message on (RFC 5246, 5077, 5746, 7627 and 8422).
import { fillRandomly, latin1 } from "dough";
import { concat, isEqual } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { Digest, digestOf, sizeOf } from "./hash.ts";
import { KeyKind } from "./keys.ts";
import { randomSecret } from "./random.ts";
import { NOTHING, Reader } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { Identity } from "./tls-context.ts";
import { DOWNGRADE, EitherHandshake, Extension, Extensions, Signer, checkStatus, checkTimestamps, numbers } from "./tls-handshake.ts";
import { writeExtension, writeNumbers, writeProtocols } from "./tls-handshake.ts";
import { KeyShare, Protection, pseudoRandom } from "./tls-keys.ts";
import { Alert, Message, Records, TlsState, fail } from "./tls-records.ts";
import { Session } from "./tls-session.ts";
import { Suite, Version, groupOf, isOnLattice, isOnlyForTls13 } from "./tls-suites.ts";
import { Writer } from "./writer.ts";
import { Usage } from "./x509.ts";

export class Hello {
  readonly version: u16;
  readonly random: Bytes;
  readonly id: Bytes;
  readonly suites: u16[];
  readonly compressions: Bytes;
  readonly extensions: Extensions;

  constructor(readonly message: Bytes) {
    const body = new Reader(message.subarray(4));
    this.version = body.u16();
    this.random = body.take(32);
    this.id = body.sized(1);
    this.suites = numbers(body.list(2));
    this.compressions = body.sized(1);
    this.extensions = new Extensions(body.isEmpty() ? body : body.list(2));
    body.finish();
    if (this.id.length > 32) fail(Alert.Decode, "DECODE_ERROR");
    if (!this.compressions.includes(0)) fail(Alert.IllegalParameter, "INVALID_COMPRESSION_LIST");
  }
}

/** In the order of who has the say. */
function inCommon(tls: Records, own: u16[], offered: u16[]): u16[] {
  return tls.context.options.honorCipherOrder ? own.filter(n => offered.includes(n)) : offered.filter(n => own.includes(n));
}

export function nameIn(extensions: Extensions): string {
  if (!extensions.has(Extension.ServerName)) return "";
  const names = extensions.list(Extension.ServerName, 2);
  if (names.u8() !== 0) fail(Alert.Decode, "DECODE_ERROR");
  const name = names.sized(2);
  names.finish();
  if (name.length === 0 || name.length > 255 || name.includes(0)) fail(Alert.Decode, "ERROR_PARSING_EXTENSION");
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(name);
}

export function chooseNameAndProtocol(tls: Records, extensions: Extensions): void {
  tls.serverName = nameIn(extensions);
  const own = tls.context.options.alpn;
  if (!extensions.has(Extension.Alpn) || own.length === 0) return;
  const offered: string[] = [];
  for (const list = extensions.list(Extension.Alpn, 2); !list.isEmpty(); ) offered.push(latin1(list.sized(1)));
  if (offered.length === 0 || offered.includes("")) fail(Alert.Decode, "PARSE_TLSEXT");
  tls.alpnProtocol = own.find(name => offered.includes(name)) ?? (tls.context.options.needsProtocol ? fail(Alert.NoProtocol, "NO_APPLICATION_PROTOCOL") : "");
}

export function takeProtocol(tls: Records, extensions: Extensions): void {
  if (!extensions.has(Extension.Alpn)) return;
  const list = extensions.list(Extension.Alpn, 2);
  tls.alpnProtocol = latin1(list.sized(1));
  list.finish();
  if (!tls.context.options.alpn.includes(tls.alpnProtocol) || tls.state === TlsState.Open) fail(Alert.IllegalParameter, "INVALID_ALPN_PROTOCOL");
}

const USUAL_LIFETIME = 7200;
const SECRET = 48;

abstract class OldHandshake extends EitherHandshake {
  protected readonly transcript = new Writer();
  private master: Hidden = new Uint8Array(0);
  private reading: Protection | null = null;
  private writing: Protection | null = null;
  protected sendsTicket = false;

  wipe(): void {
    super.wipe();
    this.master = new Uint8Array(0);
    this.reading = null;
    this.writing = null;
  }

  protected written(start: int): void {
    this.transcript.add(this.flight.from(start));
  }

  protected toSign(byServer: boolean): Uint8Array {
    return this.transcript.from(0).slice();
  }

  private digest(): Uint8Array {
    return digestOf(this.tls.version < Version.Tls12 ? Digest.Md5Sha1 : this.tls.suite!.digest, this.transcript.from(0));
  }

  private expand(secret: In, label: string, seed: Uint8Array, length: int): Hidden {
    return pseudoRandom(this.tls.version, this.tls.suite!, secret, label, seed, length);
  }

  protected useShared(shared: In): void {
    this.share = null;
    if (this.tls.hasExtendedSecret) this.useMaster(this.expand(shared, "extended master secret", this.digest(), SECRET));
    else this.useMaster(this.expand(shared, "master secret", this.tls.randoms, SECRET));
  }

  protected useMaster(master: In): void {
    const tls = this.tls, suite = tls.suite!, mac = suite.mac;
    const macSize = mac === null ? 0 : sizeOf(mac), ivSize = mac !== null ? (tls.version === Version.Tls10 ? suite.blockSize : 0) : suite.isChaCha ? 12 : 4;
    const keys = 2 * macSize, ivs = keys + 2 * suite.keySize;
    const all = this.expand(master, "key expansion", concat(tls.randoms.subarray(32), tls.randoms.subarray(0, 32)), ivs + 2 * ivSize);
    const part = (start: int, size: int, ofServer: boolean): View<Hidden> => all.subarray(start + (ofServer ? size : 0), start + (ofServer ? 2 * size : size));
    const of = (server: boolean): Protection => new Protection(suite, part(keys, suite.keySize, server), part(ivs, ivSize, server), part(0, macSize, server), server !== tls.isServer);
    this.reading = of(!tls.isServer);
    this.writing = of(tls.isServer);
    this.master = master.slice();
    tls.log("CLIENT_RANDOM", master);
  }

  protected proofBy(server: boolean): Hidden {
    return this.expand(this.master, server ? "server finished" : "client finished", this.digest(), 12);
  }

  changeCipher(): void {
    if (this.expected !== Message.ChangeCipher) fail(Alert.Unexpected, "UNEXPECTED_RECORD");
    const reading = this.reading;
    this.reading = null;
    this.tls.readWith(reading!);
    this.expected = Message.Finished;
  }

  protected finish(): void {
    const writing = this.writing;
    this.writing = null;
    this.flush();
    this.tls.changeCipher();
    this.tls.writeWith(writing!);
    this.sendFinished(this.proofBy(this.tls.isServer));
  }

  protected conclude(): void {
    super.conclude();
    this.tls.exportFrom(this.master);
  }

  protected takePointFormats(extensions: Extensions): void {
    if (extensions.has(Extension.PointFormats) && !extensions.list(Extension.PointFormats, 1).rest.includes(0)) fail(Alert.IllegalParameter, "ERROR_PARSING_EXTENSION");
  }
}

export class OldClient extends OldHandshake {
  private offered: u16 = 0;
  private id: Bytes = NOTHING;
  private theirs: Bytes = NOTHING;
  private ticket: Bytes = NOTHING;
  private lifetime: u32 = USUAL_LIFETIME;
  private wasAsked = false;
  private mayTellStatus = false;
  private signer: Signer | null = null;

  start(first: Uint8Array, message: Bytes, version: u16, suite: Suite, id: Bytes, extensions: Extensions, session: Session | null): void {
    const tls = this.tls, isAgain = tls.state === TlsState.Open;
    tls.version = version;
    tls.suite = suite;
    this.offered = (first[4] << 8) | first[5];
    this.id = id;
    this.transcript.add(first);
    this.transcript.add(message);
    const usual: int[] = [Extension.ServerName, Extension.PointFormats, Extension.Alpn, Extension.ExtendedSecret, Extension.Ticket, Extension.Renegotiation];
    extensions.allow(tls.context.options.asksForProofs ? usual.concat([Extension.Status, Extension.Timestamps]) : usual);
    this.mayTellStatus = extensions.flag(Extension.Status);
    checkTimestamps(extensions);
    tls.isSafeToRenegotiate = extensions.has(Extension.Renegotiation);
    const before = tls.isSafeToRenegotiate ? extensions.list(Extension.Renegotiation, 1).rest : NOTHING;
    if (!isEqual(before, concat(tls.finished, tls.peerFinished))) fail(Alert.HandshakeFailure, "RENEGOTIATION_MISMATCH");
    if (isAgain && tls.hasExtendedSecret !== extensions.has(Extension.ExtendedSecret)) fail(Alert.IllegalParameter, "RENEGOTIATION_EMS_MISMATCH");
    tls.hasExtendedSecret = extensions.flag(Extension.ExtendedSecret);
    tls.isResumed = false;
    this.sendsTicket = extensions.flag(Extension.Ticket);
    this.takePointFormats(extensions);
    takeProtocol(tls, extensions);
    this.expected = Message.Certificate;
    if (session === null) return;
    if (session.version !== version) fail(Alert.IllegalParameter, "OLD_SESSION_VERSION_NOT_RETURNED");
    if (session.suite !== suite) fail(Alert.IllegalParameter, "OLD_SESSION_CIPHER_NOT_RETURNED");
    if (!tls.hasExtendedSecret) fail(Alert.HandshakeFailure, "RESUMED_EMS_SESSION_WITHOUT_EMS_EXTENSION");
    this.recall(session);
    tls.keep(session, false);
    this.useMaster(session.secret);
    this.expected = this.sendsTicket ? Message.Ticket : Message.ChangeCipher;
  }

  take(message: Bytes): void {
    const type = message[0];
    const body = new Reader(message.subarray(4));
    if (type === Message.AskForHello && message.length === 4) return;
    const isRequest = type === Message.Request && this.expected === Message.Done && !this.wasAsked;
    const isStatus = type === Message.Status && this.mayTellStatus && this.peer !== null;
    if ((type !== this.expected && !isRequest && !isStatus) || type === Message.ChangeCipher) fail(Alert.Unexpected, "UNEXPECTED_MESSAGE");
    this.mayTellStatus &&= type === Message.Certificate;
    if (type === Message.Certificate) this.certificates(body);
    else if (isStatus) checkStatus(body);
    else if (type === Message.ServerKey) this.serverKey(body);
    else if (type === Message.Request) this.request(body);
    else if (type === Message.Ticket) this.takeTicket(body);
    else if (type === Message.Finished) this.takeFinished(body, this.proofBy(true));
    else body.finish();
    this.transcript.add(message);
    if (type === Message.Done) this.respond();
    else if (type === Message.Finished) this.conclude();
  }

  private certificates(body: Reader): void {
    const suite = this.tls.suite!;
    this.takeCertificates(body, suite.isEphemeral ? Usage.Signature : Usage.Encipherment);
    const key = this.peer!.key;
    if ((key.kind === KeyKind.Rsa) !== suite.usesRsa) fail(Alert.IllegalParameter, "WRONG_CERTIFICATE_TYPE");
    if (key.kind === KeyKind.Ec && !this.tls.context.shared.groups.includes(groupOf(key))) fail(Alert.IllegalParameter, "BAD_ECC_CERT");
    this.expected = suite.isEphemeral ? Message.ServerKey : Message.Done;
  }

  private serverKey(body: Reader): void {
    const all = body.rest, kind = body.u8(), group = body.u16();
    if (kind !== 3 || isOnlyForTls13(group) || !this.tls.context.shared.groups.includes(group)) fail(Alert.IllegalParameter, "WRONG_CURVE");
    this.tls.group = group;
    this.theirs = body.sized(1);
    this.takeSignature(body, concat(this.tls.randoms, all.subarray(0, 4 + this.theirs.length)));
    this.expected = Message.Done;
  }

  private request(body: Reader): void {
    const kinds = body.sized(1), accepted = this.tls.version < Version.Tls12 ? this.tls.context.signatures.preferred.slice() : numbers(body.list(2));
    body.sized(2);
    body.finish();
    this.wasAsked = true;
    const fits = (i: Identity): boolean => kinds.includes(i.key.publicKey.kind === KeyKind.Rsa ? 1 : 64) && i.key.dsa === null;
    const all = this.tls.context.identities();
    this.signer = this.signerFor(accepted, fits);
    if (this.signer === null && all.length > 0) fail(Alert.HandshakeFailure, all.some(fits) ? "NO_COMMON_SIGNATURE_ALGORITHMS" : "UNKNOWN_CERTIFICATE_TYPE");
  }

  private respond(): void {
    const signer = this.signer;
    if (this.wasAsked) this.sendCertificates(signer?.identity ?? null);
    if (this.tls.suite!.isEphemeral) {
      const share = new KeyShare(this.tls.group);
      const shared = share.accept(this.theirs), mine = share.answer();
      if (shared === null) fail(Alert.IllegalParameter, "BAD_ECPOINT");
      this.write(Message.ClientKey, w => w.sized(1, mine));
      this.useShared(shared);
    } else {
      const shared = randomSecret(SECRET);
      shared[0] = this.offered >> 8;
      shared[1] = this.offered;
      const sealed = this.peer!.key.rsa()?.encryptPkcs1(shared) ?? fail(Alert.Internal, "INTERNAL_ERROR");
      this.write(Message.ClientKey, w => w.sized(2, sealed));
      this.useShared(shared);
    }
    if (signer !== null) this.sendVerify(signer);
    this.finish();
    this.expected = this.sendsTicket ? Message.Ticket : Message.ChangeCipher;
  }

  private takeTicket(body: Reader): void {
    this.lifetime = Math.min(body.u32() || USUAL_LIFETIME, USUAL_LIFETIME);
    this.ticket = body.sized(2);
    body.finish();
    this.expected = Message.ChangeCipher;
  }

  protected conclude(): void {
    const tls = this.tls;
    super.conclude();
    if (tls.isResumed) this.finish();
    if (tls.hasExtendedSecret && tls.state !== TlsState.Open && (this.ticket.length > 0 || (!tls.isResumed && this.id.length > 0))) {
      const session = tls.sessionFor(NOTHING, this.lifetime);
      session.ticket = this.ticket;
      session.id = this.ticket.length > 0 ? digestOf(Digest.Sha256, this.ticket) : this.id;
      tls.keep(session);
    }
    this.wipe();
    tls.open();
  }
}

export class OldServer extends OldHandshake {
  private offered: u16 = 0;
  private identity: Identity | null = null;

  /** What a client that does not say accepts. */
  private accepted(extensions: Extensions): u16[] {
    if (this.tls.version < Version.Tls12) return this.tls.context.signatures.preferred.slice();
    return extensions.has(Extension.Signatures) ? numbers(extensions.list(Extension.Signatures, 2)) : [0x201, 0x203];
  }

  private known(hello: Hello): Session | null {
    const session = this.sendsTicket ? this.tls.context.shared.tickets.open(hello.extensions.get(Extension.Ticket).rest, this.tls.context.realm()) : null;
    return session?.version === this.tls.version && session.suite === this.tls.suite && hello.id.length > 0 ? session : null;
  }

  start(hello: Hello, version: u16): void {
    const tls = this.tls, { context } = tls, { extensions } = hello;
    tls.version = version;
    this.offered = hello.version;
    this.transcript.add(hello.message);
    if (extensions.has(Extension.Renegotiation) && !extensions.list(Extension.Renegotiation, 1).isEmpty()) fail(Alert.HandshakeFailure, "RENEGOTIATION_MISMATCH");
    tls.isSafeToRenegotiate = extensions.has(Extension.Renegotiation) || hello.suites.includes(0xff);
    tls.hasExtendedSecret = extensions.flag(Extension.ExtendedSecret);
    this.sendsTicket = extensions.has(Extension.Ticket) && tls.hasExtendedSecret && context.options.issuesTickets;
    this.takePointFormats(extensions);
    const groups = extensions.has(Extension.Groups) ? numbers(extensions.list(Extension.Groups, 2)) : [];
    const suites = context.ciphers.choice.among(hello.suites, context.options.honorCipherOrder).filter(s => s.since <= version);
    fillRandomly(tls.randoms.subarray(32));
    if (version < context.options.maxVersion && context.options.maxVersion >= Version.Tls12) tls.randoms.set(concat(DOWNGRADE, new Uint8Array([version === Version.Tls12 ? 1 : 0])), 56);
    chooseNameAndProtocol(tls, extensions);
    const signer = this.settle(suites, groups, this.accepted(extensions)), session = this.known(hello);
    if (session !== null) {
      tls.group = 0;
      this.choose(this.identity);
      this.sendsTicket = false;
      this.recall(session);
      this.hello(hello, hello.id);
      this.useMaster(session.secret);
      this.finish();
      this.expected = Message.ChangeCipher;
      return;
    }
    const id = new Uint8Array(this.sendsTicket ? 0 : 32);
    fillRandomly(id);
    this.hello(hello, id);
    this.prove(signer);
  }

  /** The first identity that can be used, and a suite for it. Who signs, if the suite asks for that */
  private settle(suites: Suite[], groups: u16[], accepted: u16[]): Signer | null {
    const tls = this.tls, all = tls.context.identities();
    tls.group = tls.context.shared.groups.find(g => groups.includes(g) && !isOnlyForTls13(g)) ?? 0;
    for (const identity of all) {
      const key = identity.key.publicKey, signer = tls.group > 0 ? this.signerFor(accepted, i => i === identity) : null;
      if (key.kind === KeyKind.Ec && !groups.includes(groupOf(key))) continue;
      const suite = suites.find(s => s.usesRsa === (key.kind === KeyKind.Rsa) && (signer !== null || !s.isEphemeral));
      if (suite === undefined) continue;
      this.identity = identity;
      tls.suite = suite;
      return suite.isEphemeral ? signer : null;
    }
    const last = all.at(-1)?.key.publicKey;
    fail(Alert.HandshakeFailure, last?.kind === KeyKind.Ec && !groups.includes(groupOf(last)) ? "WRONG_CURVE" : "NO_SHARED_CIPHER");
  }

  private hello(hello: Hello, id: Uint8Array): void {
    const tls = this.tls;
    this.write(Message.ServerHello, w => {
      w.number(2, tls.version);
      w.add(tls.randoms.subarray(32));
      w.sized(1, id);
      w.number(2, tls.suite!.code);
      w.number(1, 0);
      w.list(2, () => {
        if (hello.extensions.has(Extension.ServerName) && !tls.isResumed) writeExtension(w, Extension.ServerName, NOTHING);
        if (tls.hasExtendedSecret) writeExtension(w, Extension.ExtendedSecret, NOTHING);
        if (tls.isSafeToRenegotiate) writeExtension(w, Extension.Renegotiation, new Uint8Array(1));
        if (tls.suite!.isEphemeral && hello.extensions.has(Extension.PointFormats)) writeExtension(w, Extension.PointFormats, new Uint8Array([1, 0]));
        if (this.sendsTicket) writeExtension(w, Extension.Ticket, NOTHING);
        if (tls.alpnProtocol !== "") writeProtocols(w, [tls.alpnProtocol]);
      });
    });
  }

  private prove(signer: Signer | null): void {
    const tls = this.tls;
    this.sendCertificates(this.identity);
    if (signer !== null) {
      this.share = new KeyShare(tls.group);
      const mine = this.share.answer();
      const parameters = concat(new Uint8Array([3, tls.group >> 8, tls.group & 255, mine.length & 255]), mine);
      this.write(Message.ServerKey, w => {
        w.add(parameters);
        this.sign(w, signer, concat(tls.randoms, parameters));
      });
    }
    if (tls.context.options.requestCert) {
      this.write(Message.Request, w => {
        w.sized(1, new Uint8Array([1, 64]));
        if (tls.version >= Version.Tls12) writeNumbers(w, tls.context.shared.accepted.filter(s => !isOnLattice(s)));
        this.writeAuthorities(w);
      });
    }
    this.write(Message.Done, () => {});
    this.flush();
    this.expected = tls.context.options.requestCert ? Message.Certificate : Message.ClientKey;
  }

  take(message: Bytes): void {
    const type = message[0];
    const body = new Reader(message.subarray(4));
    if (type !== this.expected || type === Message.ChangeCipher) fail(Alert.Unexpected, "UNEXPECTED_MESSAGE");
    if (type === Message.Certificate) this.takeCertificates(body, Usage.Signature);
    else if (type === Message.Verify) this.takeSignature(body, this.toSign(false));
    else if (type === Message.Finished) this.takeFinished(body, this.proofBy(false));
    this.transcript.add(message);
    if (type === Message.ClientKey) this.clientKey(body);
    if (type === Message.Finished) return this.conclude();
    this.expected = type === Message.Certificate ? Message.ClientKey : type === Message.ClientKey && this.peer !== null ? Message.Verify : Message.ChangeCipher;
  }

  private clientKey(body: Reader): void {
    const isEphemeral = this.tls.suite!.isEphemeral, theirs = body.sized(isEphemeral ? 1 : 2);
    body.finish();
    if (isEphemeral) {
      const shared = this.share!.accept(theirs);
      return shared === null ? fail(Alert.IllegalParameter, "BAD_ECPOINT") : this.useShared(shared);
    }
    const shared = randomSecret(SECRET);
    shared[0] = this.offered >> 8;
    shared[1] = this.offered;
    this.identity!.key.rsa!.decryptOver(theirs, shared);
    this.useShared(shared);
  }

  protected conclude(): void {
    const tls = this.tls;
    super.conclude();
    if (this.sendsTicket) {
      const session = tls.sessionFor(NOTHING, tls.context.options.sessionTimeout || USUAL_LIFETIME), ticket = tls.context.shared.tickets.seal(session, tls.context.realm());
      this.write(Message.Ticket, w => {
        w.number(4, session.lifetime | 0);
        w.sized(2, ticket);
      });
    }
    if (!tls.isResumed) this.finish();
    this.wipe();
    tls.open();
  }
}

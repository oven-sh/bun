"use dough";
import { declassify, fillRandomly } from "dough";
import { big32, isSame } from "./bytes.ts";
import type { Hidden } from "./bytes.ts";
import { NOTHING, Reader } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { EitherHandshake, Extension, Extensions, Signer, TRY_AGAIN, numbers, writeExtension, writeList, writeProtocols } from "./tls-handshake.ts";
import { KeyShare, Protection } from "./tls-keys.ts";
import { Hello, OldServer, chooseNameAndProtocol, nameIn } from "./tls-old.ts";
import { Alert, Message, Question, fail } from "./tls-records.ts";
import { Session } from "./tls-session.ts";
import { Suite, Version, hasFastAes, suiteOf } from "./tls-suites.ts";
import { Writer } from "./writer.ts";
import { Usage } from "./x509.ts";

const FALLS_BACK = 0x5600;
/** RFC 8701 */
const MEANINGLESS = 0x0a0a;

export class ServerHandshake extends EitherHandshake implements Alone {
  /** What the client has been asked to try again with. */
  private asked: int = -1;
  /** What the keys of the client are going to come from */
  private reading: Hidden = new Uint8Array(0);
  private wantsTickets = false;

  wipe(): void {
    super.wipe();
    this.reading = new Uint8Array(0);
  }

  take(message: Bytes): void {
    const type = message[0];
    const body = new Reader(message.subarray(4));
    if (type !== this.expected) fail(Alert.Unexpected, "UNEXPECTED_MESSAGE");
    if (type === Message.ClientHello) return this.tls.asksFirst ? this.ask(new Hello(message)) : this.clientHello(new Hello(message));
    if (type === Message.Certificate) this.expected = this.takeCertificates(body, Usage.Signature) ? Message.Verify : Message.Finished;
    else if (type === Message.Verify) this.takeSignature(body, this.toSign(false));
    else this.takeFinished(body, this.tls.proofOfPeer(this.schedule!.digest()));
    this.schedule!.add(message);
    if (type === Message.Verify) this.expected = Message.Finished;
    else if (type === Message.Finished) this.conclude();
  }

  private ask({ message, extensions }: Hello): void {
    const tls = this.tls, isNew = extensions.has(Extension.Versions) && numbers(extensions.list(Extension.Versions, 1)).includes(Version.Tls13);
    tls.asksFirst = false;
    tls.hasBegun = true;
    tls.serverName = nameIn(extensions);
    let protocols = extensions.has(Extension.Alpn) ? extensions.list(Extension.Alpn, 2).rest : NOTHING;
    for (const list = new Reader(protocols); !list.isEmpty(); ) if (list.sized(1).length === 0) protocols = NOTHING;
    tls.question = new Question(message, protocols, isNew && tls.context.options.maxVersion >= Version.Tls13);
  }

  protected conclude(): void {
    super.conclude();
    this.tls.readWith(Protection.from(this.schedule!.suite, this.reading));
    this.tls.resumeFrom(this.schedule!.derive("res master"));
    this.wipe();
    if (this.wantsTickets) this.sendTickets();
    this.tls.open();
  }

  private sendTickets(): void {
    const disguises = new Uint8Array(9);
    fillRandomly(disguises);
    for (const i of [0, 1]) {
      const nonce = new Uint8Array([i]), session = this.tls.sessionFor(nonce, this.tls.context.options.sessionTimeout || 172800);
      const ticket = this.tls.context.shared.tickets.seal(session, this.tls.context.realm());
      if (ticket.length === 0) break;
      this.compose(Message.Ticket, w => {
        w.number(4, session.lifetime | 0);
        w.number(4, big32(disguises, 4 * i) | 0);
        w.sized(1, nonce);
        w.sized(2, ticket);
        w.list(2, () => {
          if (session.earlyProtocol !== "") writeExtension(w, Extension.EarlyData, new Uint8Array(4).fill(255));
          writeExtension(w, ((disguises[8] >> 4) * 0x1010 + MEANINGLESS) & 0xffff, NOTHING);
        });
      });
    }
    this.tls.sendLater(this.flight.from(0));
    this.flight.drop(this.flight.length);
  }

  private hello(random: Uint8Array, id: Bytes, suite: Suite, share: (w: Writer) => void): void {
    const isRetry = this.share === null;
    this.write(Message.ServerHello, w => {
      w.number(2, Version.Tls12);
      w.add(random);
      w.sized(1, id);
      w.number(2, suite.code);
      w.number(1, 0);
      w.list(2, () => {
        if (isRetry) writeExtension(w, Extension.Versions, new Uint8Array([3, 4]));
        if (this.tls.isResumed) writeExtension(w, Extension.SharedKey, new Uint8Array(2));
        w.number(2, Extension.KeyShare);
        w.list(2, () => share(w));
        if (!isRetry) writeExtension(w, Extension.Versions, new Uint8Array([3, 4]));
      });
    });
    this.flush();
  }

  protected older(): OldServer {
    return new OldServer(this.tls);
  }

  private versionFor(hello: Hello): u16 {
    const { minVersion, maxVersion } = this.tls.context.options;
    const listed = hello.extensions.has(Extension.Versions) ? numbers(hello.extensions.list(Extension.Versions, 1)) : null;
    for (let version = maxVersion; version >= minVersion; version--) {
      if (!(listed?.includes(version) ?? version <= Math.min(hello.version, Version.Tls12))) continue;
      if (version < maxVersion && hello.suites.includes(FALLS_BACK)) fail(Alert.Fallback, "INAPPROPRIATE_FALLBACK");
      return version;
    }
    if (minVersion > maxVersion) fail(-1, "NO_SUPPORTED_VERSIONS_ENABLED");
    fail(Alert.Version, "UNSUPPORTED_PROTOCOL");
  }

  private clientHello(hello: Hello): void {
    const tls = this.tls, { message, id, extensions } = hello;
    const isFirst = this.asked < 0;
    tls.hasBegun = true;
    tls.randoms.set(hello.random);
    const version = this.versionFor(hello);
    if (tls.context.identities().length === 0) fail(Alert.Internal, "NO_CERTIFICATE_SET");
    if (version < Version.Tls13) {
      if (!isFirst) fail(Alert.IllegalParameter, "SECOND_CLIENTHELLO_VERSION_MISMATCH");
      const older = this.older();
      tls.continueWith(older);
      return older.start(hello, version);
    }
    tls.version = version;
    if (hello.compressions.length !== 1) fail(Alert.IllegalParameter, "INVALID_COMPRESSION_LIST");
    if (extensions.has(Extension.SharedKey) && extensions.last !== Extension.SharedKey) fail(Alert.IllegalParameter, "PRE_SHARED_KEY_MUST_BE_LAST");
    const able = this.signerFor(numbers(extensions.list(Extension.Signatures, 2)), () => true) ?? fail(Alert.HandshakeFailure, "NO_COMMON_SIGNATURE_ALGORITHMS");
    const offered = hello.suites.filter(s => tls.modern.some(own => own.code === s));
    const suite = suiteOf(offered.find(s => hasFastAes() || suiteOf(s)!.isChaCha) ?? offered.at(0) ?? 0) ?? fail(Alert.HandshakeFailure, "NO_SHARED_CIPHER");
    if (suite !== (this.schedule?.suite ?? suite)) fail(Alert.IllegalParameter, "WRONG_CIPHER_RETURNED");
    const groups = numbers(extensions.list(Extension.Groups, 2));
    const shares = new Map<int, Bytes>();
    for (const list = extensions.list(Extension.KeyShare, 2); !list.isEmpty(); ) {
      const group = list.u16();
      if (shares.has(group) || !groups.includes(group)) fail(Alert.IllegalParameter, "DUPLICATE_KEY_SHARE");
      shares.set(group, list.sized(2));
    }
    const group = tls.context.shared.groups.find(g => groups.includes(g)) ?? fail(Alert.HandshakeFailure, "NO_SHARED_GROUP");
    if (!isFirst && (group !== this.asked || shares.size !== 1 || !shares.has(group) || extensions.has(Extension.EarlyData))) fail(Alert.IllegalParameter, "WRONG_CURVE");
    tls.skips = extensions.has(Extension.EarlyData) ? 1 << 15 : 0;
    if (isFirst) this.begin(suite);
    const theirs = shares.get(group);
    if (theirs === undefined) {
      this.asked = group;
      this.schedule!.addDigestOf(message);
      this.hello(TRY_AGAIN, id, suite, w => w.number(2, group));
      return tls.changeCipher();
    }
    this.wantsTickets = tls.context.options.issuesTickets && extensions.has(Extension.Modes) && extensions.list(Extension.Modes, 1).rest.includes(1);
    const session = extensions.has(Extension.SharedKey) ? this.known(hello, suite) : null;
    const signer = session !== null ? null : able;
    chooseNameAndProtocol(tls, extensions);
    if (session !== null) {
      this.schedule!.resume(session.secret);
      this.recall(session);
      this.choose(able.identity);
    }
    this.schedule!.add(message);
    this.takeQuic(extensions);
    tls.triedEarlyData = tls.takesEarlyData && extensions.has(Extension.EarlyData);
    tls.hasEarlyData = tls.triedEarlyData && session?.suite === suite && session.earlyProtocol === tls.alpnProtocol;
    if (tls.hasEarlyData) this.useEarly(this.schedule!);
    this.share = new KeyShare((tls.group = group));
    const shared = this.share.accept(theirs);
    if (shared === null) fail(Alert.IllegalParameter, "BAD_ECPOINT");
    const mine = this.share.answer();
    fillRandomly(tls.randoms.subarray(32));
    this.hello(tls.randoms.slice(32), id, suite, w => {
      w.number(2, group);
      w.sized(2, mine);
    });
    if (isFirst) tls.changeCipher();
    this.useShared(shared);
    this.prove(extensions.has(Extension.ServerName), signer);
  }

  /** Only the first that is offered is looked at. */
  private known(hello: Hello, suite: Suite): Session | null {
    const offer = hello.extensions.get(Extension.SharedKey);
    if (!hello.extensions.has(Extension.Modes)) fail(Alert.MissingExtension, "MISSING_EXTENSION");
    const tickets: Bytes[] = [], binders: Bytes[] = [];
    for (const list = offer.list(2); !list.isEmpty(); list.u32()) tickets.push(list.sized(2));
    const beginning = hello.message.subarray(0, hello.message.length - offer.rest.length);
    for (const list = offer.list(2); !list.isEmpty(); ) binders.push(list.sized(1));
    offer.finish();
    if (tickets.length === 0 || tickets.length !== binders.length) fail(Alert.IllegalParameter, "PSK_IDENTITY_BINDER_COUNT_MISMATCH");
    const session = this.wantsTickets ? this.tls.context.shared.tickets.open(tickets[0], this.tls.context.realm()) : null;
    if (session?.version !== Version.Tls13 || session.suite.digest !== suite.digest) return null;
    if (!declassify(isSame(this.schedule!.binder(session.secret, beginning), binders[0]))) fail(Alert.Decrypt, "DIGEST_CHECK_FAILED");
    return session;
  }

  private prove(wasNamed: boolean, signer: Signer | null): void {
    const asks = this.tls.context.options.requestCert && signer !== null;
    this.write(Message.Extensions, w =>
      w.list(2, () => {
        if (wasNamed && signer !== null) w.add(new Uint8Array(4));
        if (this.tls.alpnProtocol !== "") writeProtocols(w, [this.tls.alpnProtocol]);
        const quic = this.tls.forQuic;
        if (quic !== null) writeExtension(w, Extension.Quic, quic);
        if (this.tls.hasEarlyData) writeExtension(w, Extension.EarlyData, NOTHING);
      }),
    );
    if (asks) {
      this.write(Message.Request, w => {
        w.number(1, 0);
        w.list(2, () => {
          writeList(w, Extension.Signatures, this.tls.context.shared.accepted.slice());
          if (this.tls.context.judge.authorities.length === 0) return;
          w.number(2, Extension.Authorities);
          w.list(2, () => this.writeAuthorities(w));
        });
      });
    }
    if (signer !== null) {
      this.sendCertificates(signer.identity);
      this.sendVerify(signer);
    }
    this.sendFinished(this.tls.proof(this.schedule!.digest()));
    this.schedule!.mixNothing();
    this.reading = this.derive("c ap traffic", "CLIENT_TRAFFIC_SECRET_0");
    this.tls.writeWith(this.protection("s ap traffic", "SERVER_TRAFFIC_SECRET_0"));
    this.noteExporter();
    this.expected = asks ? Message.Certificate : Message.Finished;
  }
}

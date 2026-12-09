"use dough";
import { declassify, fillRandomly } from "dough";
import { isEqual } from "./bytes.ts";
import { addressIn } from "./chain.ts";
import { NOTHING, Reader } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { DOWNGRADE, EitherHandshake, Extension, Extensions, TRY_AGAIN, numbers, writeExtension, writeList, writeNumbers, writeProtocols } from "./tls-handshake.ts";
import { KeyShare, Schedule } from "./tls-keys.ts";
import { OldClient, takeProtocol } from "./tls-old.ts";
import { Alert, Message, Records, TlsState, fail } from "./tls-records.ts";
import { Session, seconds } from "./tls-session.ts";
import { Group, Suite, Version, isOnLattice, isOnlyForTls13 } from "./tls-suites.ts";
import { Writer } from "./writer.ts";
import { Usage } from "./x509.ts";

export class ClientHandshake extends EitherHandshake {
  private id: Uint8Array = new Uint8Array(0);
  private first: Uint8Array = new Uint8Array(0);
  private cookie: Bytes = NOTHING;
  private accepted: u16[] | null = null;
  private shared: u16[] = [];
  /** For the second of them, if it is on another curve */
  private other: KeyShare | null = null;
  private readonly least: u16;
  private readonly most: u16;

  constructor(
    tls: Records,
    private offered: Session | null,
  ) {
    super(tls);
    this.least = tls.version || tls.context.options.minVersion;
    this.most = tls.version || tls.context.options.maxVersion;
  }

  wipe(): void {
    super.wipe();
    this.offered = this.other = null;
  }

  private suites(): Suite[] {
    const old = this.least < Version.Tls13 ? this.tls.context.ciphers.choice.suites.filter(s => s.since <= this.most) : [];
    return this.most >= Version.Tls13 ? this.tls.modern.concat(old) : old;
  }

  private canResume(s: Session): boolean {
    const isKnown = s.version === Version.Tls13 ? s.ticket.length > 0 : s.id.length > 0;
    return isKnown && s.isUsable && s.version >= this.least && s.version <= this.most && s.certificates.length > 0 && this.suites().includes(s.suite);
  }

  start(): void {
    if (this.least > this.most) fail(-1, "NO_SUPPORTED_VERSIONS_ENABLED");
    if (this.suites().length === 0) fail(-1, "NO_CIPHERS_AVAILABLE");
    if (this.offered !== null && !this.canResume(this.offered)) this.offered = null;
    const chance = new Uint8Array(64);
    fillRandomly(chance);
    this.tls.randoms.set(chance.subarray(0, 32));
    this.id = (this.offered?.id.length ?? 0) > 0 ? this.offered!.id.slice() : chance.slice(32, this.most >= Version.Tls13 && this.tls.forQuic === null ? 64 : 32);
    if (this.most >= Version.Tls13) {
      const groups = this.tls.context.shared.groups;
      const first = groups[0], second = groups.find(g => isOnlyForTls13(g) !== isOnlyForTls13(first));
      this.shared = second === undefined ? [first] : [first, second];
      this.share = new KeyShare(first);
      if (second !== undefined && first !== Group.X25519 && second !== Group.X25519) this.other = new KeyShare(second);
    }
    this.hello();
  }

  private aboutSecrets(w: Writer): void {
    writeExtension(w, Extension.ExtendedSecret, NOTHING);
    w.number(2, Extension.Renegotiation);
    w.list(2, () => w.sized(1, this.tls.finished));
  }

  private oldExtensions(w: Writer): void {
    const offered = this.offered;
    writeExtension(w, Extension.PointFormats, new Uint8Array([1, 0]));
    if (this.asksForTicket()) writeExtension(w, Extension.Ticket, offered !== null && offered.version < Version.Tls13 ? offered.ticket : NOTHING);
  }

  private asksForTicket(): boolean {
    return this.tls.state !== TlsState.Open && this.tls.context.options.issuesTickets;
  }

  private newExtensions(w: Writer): void {
    w.number(2, Extension.KeyShare);
    w.list(2, () =>
      w.list(2, () => {
        for (const group of this.shared.slice()) {
          w.number(2, group);
          w.sized(2, this.other?.group === group ? this.other.offer(group) : this.share!.offer(group));
        }
      }),
    );
    writeExtension(w, Extension.Modes, new Uint8Array([1, 1]));
    const offered = this.offered, quic = this.tls.forQuic, early = offered?.version === Version.Tls13 ? offered.earlyProtocol : "";
    if (this.schedule === null && this.tls.takesEarlyData && early !== "" && this.tls.context.options.alpn.includes(early)) {
      this.tls.triedEarlyData = true;
      writeExtension(w, Extension.EarlyData, NOTHING);
    }
    w.number(2, Extension.Versions);
    w.list(2, () =>
      w.list(1, () => {
        for (let version = this.most; version >= this.least; version--) w.number(2, version);
      }),
    );
    if (this.cookie.length > 0) writeExtension(w, Extension.Cookie, this.cookie);
    if (quic !== null) writeExtension(w, Extension.Quic, quic);
    if (offered?.version !== Version.Tls13) return;
    w.number(2, Extension.SharedKey);
    w.list(2, () => {
      w.list(2, () => {
        w.sized(2, offered.ticket);
        w.number(4, (((seconds() - offered.issued) * 1000 + offered.disguise) % 2 ** 32) | 0);
      });
      w.list(2, () => w.sized(1, new Uint8Array(offered.secret.length)));
    });
  }

  private hello(): void {
    const name = this.tls.serverName.endsWith(".") ? this.tls.serverName.slice(0, -1) : this.tls.serverName;
    const { options } = this.tls.context, { groups, accepted } = this.tls.context.shared;
    const start = this.compose(Message.ClientHello, w => {
      w.number(2, Math.min(this.most, Version.Tls12));
      w.add(this.tls.randoms.subarray(0, 32));
      w.sized(1, this.id);
      writeNumbers(w, this.suites().map(s => s.code));
      w.number(2, 0x100);
      w.list(2, () => {
        if (name !== "" && name.length < 256 && (options.namesAddress || addressIn(name) === null)) {
          w.number(2, Extension.ServerName);
          w.list(2, () =>
            w.list(2, () => {
              w.number(1, 0);
              w.sized(2, new TextEncoder().encode(name));
            }),
          );
        }
        if (this.least < Version.Tls13) this.aboutSecrets(w);
        writeList(w, Extension.Groups, groups.filter(g => !isOnlyForTls13(g) || this.most >= Version.Tls13));
        if (this.least < Version.Tls13) this.oldExtensions(w);
        if (options.alpn.length > 0 && this.tls.state !== TlsState.Open) writeProtocols(w, options.alpn.slice());
        if (options.asksForProofs) writeExtension(w, Extension.Status, new Uint8Array([1, 0, 0, 0, 0]));
        if (this.most >= Version.Tls12) writeList(w, Extension.Signatures, accepted.filter(s => !isOnLattice(s) || this.most >= Version.Tls13));
        if (options.asksForProofs) writeExtension(w, Extension.Timestamps, NOTHING);
        if (this.most >= Version.Tls13) this.newExtensions(w);
      });
    });
    const offered = this.offered;
    if (offered?.version === Version.Tls13) {
      const all = this.flight.from(start), size = offered.secret.length, beginning = all.subarray(0, all.length - size - 3);
      const binder = this.schedule !== null ? this.schedule.binder(offered.secret, beginning) : new Schedule(offered.suite).binder(offered.secret, beginning);
      all.set(declassify(binder), all.length - size);
    }
    this.written(start);
    if (this.schedule === null) this.first = this.flight.from(0).slice();
    if (this.schedule === null && this.tls.triedEarlyData) {
      const early = new Schedule(offered!.suite);
      early.resume(offered!.secret);
      early.add(this.first);
      this.useEarly(early);
    }
    this.flush();
    this.tls.hasBegun = true;
  }

  take(message: Bytes): void {
    const type = message[0];
    const body = new Reader(message.subarray(4));
    const isRequest = type === Message.Request && this.expected === Message.Certificate && this.accepted === null;
    if (type === Message.AskForHello && message.length === 4 && this.tls.state === TlsState.Open) return;
    if (type !== this.expected && !isRequest) fail(Alert.Unexpected, "UNEXPECTED_MESSAGE");
    if (type === Message.ServerHello) return this.serverHello(message, body);
    if (type === Message.Extensions) this.extensions(body);
    else if (type === Message.Request) this.request(body);
    else if (type === Message.Certificate) this.takeCertificates(body, Usage.Signature);
    else if (type === Message.Verify) this.takeSignature(body, this.toSign(true));
    else this.takeFinished(body, this.tls.proofOfPeer(this.schedule!.digest()));
    this.schedule!.add(message);
    if (type === Message.Certificate) this.expected = Message.Verify;
    else if (type === Message.Verify) this.expected = Message.Finished;
    else if (type === Message.Finished) this.conclude();
  }

  protected older(): OldClient {
    return new OldClient(this.tls);
  }

  private versionIn(written: u16, extensions: Extensions): u16 {
    if (!extensions.has(Extension.Versions)) return written >= this.least && written <= Math.min(this.most, Version.Tls12) ? written : fail(Alert.Version, "UNSUPPORTED_PROTOCOL");
    const chosen = extensions.get(Extension.Versions);
    if (this.most < Version.Tls13) fail(Alert.UnsupportedExtension, "UNEXPECTED_EXTENSION");
    return written === Version.Tls12 && chosen.u16() === Version.Tls13 && chosen.isEmpty() ? Version.Tls13 : fail(Alert.IllegalParameter, "UNSUPPORTED_PROTOCOL");
  }

  private serverHello(message: Bytes, body: Reader): void {
    const written = body.u16(), random = body.take(32), id = body.sized(1), code = body.u16(), compression = body.u8();
    const extensions = new Extensions(body.isEmpty() ? body : body.list(2));
    body.finish();
    const version = this.versionIn(written, extensions), isFirst = this.schedule === null;
    if (version < Version.Tls13 && !isFirst) fail(Alert.IllegalParameter, "SECOND_SERVERHELLO_VERSION_MISMATCH");
    if (version < this.most && isEqual(random.subarray(24, 31), DOWNGRADE) && random[31] <= (this.most > Version.Tls12 ? 1 : 0)) fail(Alert.IllegalParameter, "TLS13_DOWNGRADE");
    const suite = this.suites().find(s => s.code === code && s.since <= version && (s.since === Version.Tls13) === (version === Version.Tls13));
    if (suite === undefined || suite !== (this.schedule?.suite ?? suite)) fail(Alert.IllegalParameter, "WRONG_CIPHER_RETURNED");
    if (compression !== 0 || id.length > 32) fail(Alert.IllegalParameter, "DECODE_ERROR");
    this.tls.randoms.set(random, 32);
    if (version < Version.Tls13) {
      const isEchoed = id.length > 0 && isEqual(id, this.id), offered = this.offered, older = this.older();
      if (isEchoed && (offered?.id.length ?? 0) === 0) fail(Alert.IllegalParameter, "SERVER_ECHOED_INVALID_SESSION_ID");
      if (!this.asksForTicket() && extensions.has(Extension.Ticket)) fail(Alert.UnsupportedExtension, "UNEXPECTED_EXTENSION");
      this.tls.continueWith(older);
      return older.start(this.first, message, version, suite, id, extensions, isEchoed ? offered : null);
    }
    if (!isEqual(id, this.id)) fail(Alert.IllegalParameter, "DECODE_ERROR");
    const isRetry = isEqual(random, TRY_AGAIN), offered = this.offered?.version === Version.Tls13 ? this.offered : null;
    extensions.allow([Extension.Versions, Extension.KeyShare, isRetry ? Extension.Cookie : offered !== null ? Extension.SharedKey : -1]);
    if (isRetry && !isFirst) fail(Alert.Unexpected, "UNEXPECTED_MESSAGE");
    if (isFirst) {
      this.begin(suite);
      if (isRetry) this.schedule!.addDigestOf(this.first);
      else this.schedule!.add(this.first);
    }
    this.schedule!.add(message);
    if (isRetry) return this.retry(suite, extensions);
    if (offered !== null && extensions.has(Extension.SharedKey)) {
      const which = extensions.get(Extension.SharedKey);
      if (which.u16() !== 0 || !which.isEmpty()) fail(Alert.IllegalParameter, "PSK_IDENTITY_NOT_FOUND");
      if (offered.suite.digest !== suite.digest) fail(Alert.IllegalParameter, "OLD_SESSION_PRF_HASH_MISMATCH");
      this.schedule!.resume(offered.secret);
      this.recall(offered);
    }
    const share = extensions.get(Extension.KeyShare);
    const group = (this.tls.group = share.u16());
    if (!this.shared.includes(group)) fail(Alert.IllegalParameter, "WRONG_CURVE");
    const answer = share.sized(2), shared = this.other?.group === group ? this.other.conclude(group, answer) : this.share!.conclude(group, answer);
    this.other = null;
    share.finish();
    if (shared === null) fail(Alert.IllegalParameter, "BAD_ECPOINT");
    if (isFirst) this.tls.changeCipher();
    this.useShared(shared);
    this.expected = Message.Extensions;
  }

  private retry(suite: Suite, extensions: Extensions): void {
    if (!extensions.has(Extension.Cookie) && !extensions.has(Extension.KeyShare)) fail(Alert.IllegalParameter, "EMPTY_HELLO_RETRY_REQUEST");
    if (extensions.has(Extension.Cookie)) {
      if (extensions.list(Extension.Cookie, 2).isEmpty()) fail(Alert.Decode, "DECODE_ERROR");
      this.cookie = extensions.get(Extension.Cookie).rest;
    }
    if (extensions.has(Extension.KeyShare)) {
      const wanted = extensions.get(Extension.KeyShare);
      const group = wanted.u16();
      wanted.finish();
      if (!this.tls.context.shared.groups.includes(group) || this.shared.includes(group)) fail(Alert.IllegalParameter, "WRONG_CURVE");
      this.share = new KeyShare(group);
      this.other = null;
      this.shared = [group];
    }
    if (this.offered?.version === Version.Tls13 && this.offered.suite.digest !== suite.digest) this.offered = null;
    this.tls.changeCipher();
    this.hello();
  }

  private extensions(body: Reader): void {
    const extensions = new Extensions(body.list(2));
    body.finish();
    const tls = this.tls;
    extensions.allow([Extension.ServerName, Extension.Groups, Extension.Alpn, tls.forQuic !== null ? Extension.Quic : -1, tls.triedEarlyData && tls.isResumed ? Extension.EarlyData : -1]);
    takeProtocol(tls, extensions);
    this.takeQuic(extensions);
    tls.hasEarlyData = extensions.flag(Extension.EarlyData);
    if (tls.hasEarlyData && (tls.alpnProtocol !== this.offered!.earlyProtocol || tls.suite !== this.offered!.suite)) fail(Alert.IllegalParameter, "ALPN_MISMATCH_ON_EARLY_DATA");
    this.expected = this.tls.isResumed ? Message.Finished : Message.Certificate;
  }

  private request(body: Reader): void {
    if (body.sized(1).length > 0) fail(Alert.IllegalParameter, "DECODE_ERROR");
    this.accepted = numbers(new Extensions(body.list(2)).list(Extension.Signatures, 2));
    body.finish();
  }

  protected conclude(): void {
    super.conclude();
    this.schedule!.mixNothing();
    const writing = this.protection("c ap traffic", "CLIENT_TRAFFIC_SECRET_0"), reading = this.protection("s ap traffic", "SERVER_TRAFFIC_SECRET_0");
    this.noteExporter();
    const accepted = this.accepted;
    if (accepted !== null) {
      const signer = this.signerFor(accepted.slice(), () => true);
      if (signer === null && this.tls.context.identities().length > 0) fail(Alert.HandshakeFailure, "NO_COMMON_SIGNATURE_ALGORITHMS");
      this.sendCertificates(signer?.identity ?? null);
      if (signer !== null) this.sendVerify(signer);
    }
    this.sendFinished(this.tls.proof(this.schedule!.digest()));
    this.tls.resumeFrom(this.schedule!.derive("res master"));
    this.tls.readWith(reading);
    this.tls.writeWith(writing);
    this.wipe();
    this.tls.open();
  }
}

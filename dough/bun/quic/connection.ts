"use dough";
// From the first packet to the last
import { declassify, u64 } from "dough";
import { big32, concat, isEqual } from "../crypto/bytes.ts";
import { NOTHING, Reader } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";
import { TlsState } from "../crypto/tls-records.ts";
import { Session } from "../crypto/tls-session.ts";
import { Writer } from "../crypto/writer.ts";
import { Address, Family, format6 } from "../net/address.ts";
import { Hello } from "../net/hello.ts";
import type { Version } from "./keys.ts";
import { End, Id, Path, randomBytes } from "./link.ts";
import type { Application, Outlet, Registry, Settings } from "./link.ts";
import { Frame } from "./recovery.ts";
import { Sending } from "./sending.ts";
import { Handshaker } from "./tls.ts";
import type { Security } from "./tls.ts";
import { Code, complain, Out, Parameters } from "./wire.ts";

const MOST_TRIES = 4;

/** What a client needs to take up where it has left off */
export class Ticket {
  constructor(
    /** Who may use it */
    readonly owner: Bytes,
    readonly parameters: Bytes,
    readonly session: Session,
  ) {}

  /** The version of QUIC, that of the format, and two parts with their lengths */
  static from(bytes: Bytes): Ticket | null {
    if (bytes.length < 16) return null;
    try {
      const size = big32(bytes, 8), r = new Reader(bytes.subarray(12, 12 + size)), parameters = bytes.subarray(16 + size);
      const owner = r.sized(1), session = Session.from(r.rest);
      Parameters.decode(parameters, true);
      return session === null ? null : new Ticket(owner, parameters, session);
    } catch {
      return null;
    }
  }
}

export class Connection extends Sending {
  owner: Bytes = NOTHING;
  private readonly hello = new Writer();
  private readonly began: number = performance.now();
  private lingersUntil: number = Infinity;
  private isLingering = false;
  private pingedAt: number = 0;
  private isRefused = false;

  static client(registry: Registry, settings: Settings, application: Application, version: Version, via: Outlet, to: Address): Connection {
    const first = randomBytes(16);
    const c = new Connection(registry, settings, application, false, version, new Path(via, to, new Id(0, first, NOTHING)));
    c.path.isValid = true;
    c.begin(first);
    return c;
  }

  static server(registry: Registry, settings: Settings, application: Application, version: Version, path: Path, first: Bytes): Connection {
    const c = new Connection(registry, settings, application, true, version, path);
    registry.add(first, c);
    c.begin(first);
    c.own.originalId = first;
    c.own.resetToken = c.ownIds[0].token;
    if (settings.preferred.length === 0) return c;
    const id = c.newId();
    c.own.preferred = concat(settings.preferred, new Uint8Array([id.bytes.length]), id.bytes, id.token);
    return c;
  }

  private begin(first: Bytes): void {
    this.originalId = first;
    this.own.initialId = this.newId().bytes;
    this.spaces[0].writing = this.version.initialKeys(first, !this.isServer);
    this.spaces[0].reading = this.version.initialKeys(first, this.isServer);
  }

  greet(security: Security, name: string, ticket: Ticket | null): void {
    const tls = (this.tls = new Handshaker(security, false, name, this.version, this.spaces, this.own.encode()));
    tls.begin(ticket?.session ?? null);
    if (tls.early !== null) {
      this.peer = Parameters.decode(ticket!.parameters, true);
      this.told = Parameters.decode(ticket!.parameters, true);
      this.knowsPeer = true;
      this.application.start(this);
    }
    this.takeStock();
  }

  // ── the handshake ──

  /** The first message says who is wanted. */
  private answer(): void {
    const { cryptoIn } = this.spaces[0];
    if (this.hello.length === 0) this.hello.add(new Uint8Array([22, 3, 1, 0, 0]));
    while (cryptoIn.isReady) this.hello.add(cryptoIn.take(1 << 16));
    const all = this.hello.from(0);
    if (all.length > 60000) complain(Code.CryptoBuffer, "ClientHello is too long");
    if (all.length < 9 || all.length < 9 + (big32(all, 5) & 0xffffff)) return;
    all[3] = (all.length - 5) >> 8;
    all[4] = all.length - 5;
    const hello = new Hello();
    hello.parse(all);
    const security = this.registry.securityFor(new TextDecoder("utf-8", { ignoreBOM: true }).decode(all.subarray(hello.nameStart, hello.nameEnd)));
    const tls = (this.tls = new Handshaker(security, true, "", this.version, this.spaces, this.own.encode()));
    this.watcher?.sawHello();
    tls.begin(null);
    tls.take(this.hello.from(5));
    this.hello.drop(this.hello.length);
    this.hello.shrink();
  }

  protected handshakeGoesOn(level: u8): void {
    if (this.isRefused) return;
    if (this.tls === null) this.answer();
    const tls = this.tls;
    if (tls === null) return;
    while (tls.state !== TlsState.Failed && this.spaces[tls.readsAt].cryptoIn.isReady) tls.take(this.spaces[tls.readsAt].cryptoIn.take(1 << 16));
    this.takeStock();
  }

  private raise(alert: u8): void {
    this.abort(u64(Code.Crypto + alert), alert === 120 ? "no application protocol" : "TLS alert " + alert, false);
  }

  private takeStock(): void {
    const tls = this.tls!;
    for (const line of tls.keyLog?.splice(0) ?? []) this.watcher?.newKey(line.trimEnd());
    const error = tls.error;
    if (error !== null && !this.isServer && !this.isEstablished) this.watcher?.failed();
    if (error !== null) return this.raise(error.alert < 0 ? 80 : error.alert);
    const told = tls.ofQuicPeer;
    tls.ofQuicPeer = null;
    if (told !== null) this.learn(told);
    if (tls.isOver && !this.isEstablished) this.establish();
    for (const session of tls.newSessions.splice(0)) this.watcher?.newTicket(this.ticketFor(session));
  }

  private asTold: Bytes = NOTHING;

  private learn(told: Bytes): void {
    const peer = Parameters.decode(told, !this.isServer);
    const isSame = (a: Bytes | null, b: Bytes | null): boolean => (a === null ? b === null : b !== null && isEqual(a, b));
    if (!isSame(peer.initialId, this.firstPeerId)) complain(Code.Parameters, "initial_source_connection_id does not match");
    if (!this.isServer && !(isSame(peer.originalId, this.originalId) && isSame(peer.retryId, this.retryId))) {
      complain(Code.Parameters, "connection IDs do not match");
    }
    this.asTold = told;
    this.told = Parameters.decode(told, !this.isServer);
    this.peer = peer;
    if (this.isServer) return;
    this.peerIds.length = 0;
    this.addPeerId((this.path.id = new Id(0, this.firstPeerId, peer.resetToken)));
    const { preferred } = peer;
    if (preferred.length > 0) this.addPeerId(new Id(1, preferred.subarray(25, preferred.length - 16), preferred.subarray(preferred.length - 16)));
  }

  private ticketFor(session: Session): Bytes {
    const kept = declassify(session.toBytes()), size = 1 + this.owner.length + kept.length;
    const out = new Out(new Uint8Array(16 + size + this.asTold.length));
    out.number(4, this.version.number);
    out.number(4, 1);
    out.number(4, size);
    out.id(this.owner);
    out.add(kept);
    out.number(4, this.asTold.length);
    out.add(this.asTold);
    return out.written();
  }

  private startAgain(): void {
    this.watcher?.earlyDataFailed();
    this.recovery.loseAll(this.spaces[2]);
    for (const stream of [...this.streams.values()]) {
      if (stream.isCritical) continue;
      stream.drop();
      this.streams.delete(stream.id);
    }
    this.quotas[0].opened = 0;
    this.quotas[1].opened = this.streams.size;
    this.written = this.sent = 0;
    for (const { out } of this.streams.values()) (this.written += out.end), (this.sent += out.next);
  }

  private establish(): void {
    const tls = this.tls!, wasEarly = this.knowsPeer;
    this.isEstablished = this.knowsPeer = true;
    if (wasEarly && !tls.hasEarlyData) this.startAgain();
    for (const s of this.streams.values()) s.limit = (s.id & 2) !== 0 ? this.peer.uni : this.peer.bidiRemote;
    if (!this.isServer) tls.early = null;
    if (!wasEarly) this.application.start(this);
    this.issueIds();
    if (this.isServer) this.owe(Frame.Done), this.owe(Frame.Token), this.confirm();
    if (this.watcher !== null) this.watcher.established();
    else if (this.registry.isClosing) this.abort(u64(Code.Refused), "", false);
    else this.vanish();
  }

  protected confirm(): void {
    if (this.isConfirmed || !this.isEstablished) return;
    this.isConfirmed = true;
    this.recovery.discard(this.spaces[0]);
    this.recovery.discard(this.spaces[1]);
    this.trial = Math.min(this.path.remote.family === Family.V4 ? 1472 : 1452, this.peer.payload);
    if (this.isServer) return;
    this.watcher?.confirmed();
    if (this.settings.usesPreferred) this.tryPreferred();
  }

  private tryPreferred(): void {
    const all = this.peer.preferred, id = this.peerIds.find(each => each.number === 1);
    if (all.length === 0 || id === undefined) return;
    const isFour = this.path.remote.family === Family.V4, at = isFour ? 4 : 22;
    const port = all[at] * 256 + all[at + 1];
    const to = Address.parse(isFour ? all.subarray(0, 4).join(".") : format6(all.subarray(6, 22)), port);
    if (port === 0 || to === null) return;
    const path = (this.other = new Path(this.path.via, to, id));
    path.isValid = path.isPreferred = true;
    path.test();
  }

  // ── for the application ──

  /** There is no handshake. */
  refuse(code: Code): void {
    this.isRefused = true;
    this.endCode = u64(code);
  }

  /** What has been written gets a chance to arrive. */
  close(patience: number = 3 * this.longPatience): void {
    this.lingersUntil = Math.min(this.lingersUntil, this.isEstablished ? performance.now() + patience : 0);
    this.isLingering = this.isDue = true;
  }

  abort(code: u64, reason: string, isOfApplication: boolean): void {
    this.finish(End.ByError, code, reason, isOfApplication, true);
  }

  /** There is not going to be a socket at the next tick. */
  abortNow(code: u64): void {
    if (this.end !== End.None) return;
    this.abort(code, "", true);
    if (this.tellsOfEnd) this.sendClose(performance.now());
  }

  vanish(): void {
    this.finish(End.ByUser, 0n, "", false, false);
  }

  acknowledgeNow(): void {
    if (this.spaces[2].unanswered > 0) this.spaces[2].answerBy = 0;
    this.isDue = true;
  }

  // ── time ──

  get longPatience(): number {
    return this.recovery.patience + this.peer.ackDelay;
  }

  private get idleAt(): number {
    const mine = this.own.idle || Infinity, theirs = this.peer.idle || Infinity;
    return this.heardAt + Math.max(Math.min(mine, theirs), 3 * this.longPatience);
  }

  private get pingAt(): number {
    return this.isEstablished && this.settings.keepAlive > 0 ? Math.max(this.heardAt, this.pingedAt) + this.settings.keepAlive : Infinity;
  }

  private probeAt(level: int): number {
    const space = this.spaces[level], factor = 2 ** Math.min(this.recovery.timeouts, 16);
    if (level === 2) return space.asking > 0 && this.isConfirmed ? space.lastAskedAt + this.longPatience * factor : Infinity;
    if (space.writing === null || this.path.allowance(1200) < 1200) return Infinity;
    if (space.asking > 0) return space.lastAskedAt + this.recovery.patience * factor;
    const keepsServerGoing = !this.isServer && !this.hasAckOfHandshake && this.spaces[0].asking + this.spaces[1].asking === 0;
    if (!keepsServerGoing || (level === 0 && this.spaces[1].writing !== null)) return Infinity;
    return this.heardAt + this.recovery.patience * factor;
  }

  /** When it has something to do */
  get dueAt(): number {
    if (this.isDue) return 0;
    let at = Math.min(this.idleAt, this.pingAt, this.lingersUntil, this.path.challengeAt, this.other?.challengeAt ?? Infinity);
    if (!this.isEstablished) at = Math.min(at, this.began + this.settings.handshakeTimeout);
    for (const level of [0, 1, 2]) at = Math.min(at, this.spaces[level].lossAt, this.spaces[level].answerBy, this.probeAt(level));
    return at;
  }

  private lookAtClock(now: number): void {
    if (!this.isEstablished && now >= this.began + this.settings.handshakeTimeout) return this.finish(End.TimedOut, 0n, "", false, false);
    if (now >= this.idleAt) return this.finish(End.TimedOut, 0n, "", false, this.isEstablished);
    if (now >= this.pingAt) (this.pingedAt = now), this.owe(Frame.Ping);
    if (this.other !== null && this.other.tries >= MOST_TRIES) this.other = null;
    if (this.path.tries >= MOST_TRIES) this.path.challengeAt = Infinity;
    let hasTimedOut = false;
    for (const level of [0, 1, 2]) {
      const space = this.spaces[level];
      if (space.lossAt <= now) this.recovery.findLosses(space, now);
      if (this.probeAt(level) > now) continue;
      hasTimedOut = true;
      space.probes = 2;
      space.lastAskedAt = now;
      for (const packet of space.sent.filter(p => !p.isSettled).slice(0, 2)) this.repeat(space, packet);
    }
    if (hasTimedOut) this.recovery.timeouts++;
  }

  private tidy(): void {
    for (const stream of this.busy.splice(0)) {
      if (stream.isClosed) stream.tellOfClose();
      if (stream.isOver) this.forget(stream);
      stream.isBusy = stream.wantsToWrite || (stream.wantsToRead && stream.isReadable);
      if (stream.isBusy) this.busy.push(stream);
    }
  }

  private serve(): void {
    this.openWhatIsAsked();
    for (const stream of this.busy.slice()) if (this.end === End.None) stream.offerReading();
    this.tidy();
    this.openWhatIsAsked();
    this.busy.sort((a, b) => a.urgency - b.urgency || a.id - b.id);
    for (const stream of this.busy.slice()) if (this.end === End.None) stream.offerWriting();
    this.tidy();
  }

  private hasLingeredEnough(now: number): boolean {
    if (now >= this.lingersUntil) return true;
    for (const stream of this.streams.values()) if (stream.lingers) return false;
    return true;
  }

  /** False once it is over */
  tick(): boolean {
    const now = performance.now();
    if (this.isRefused) this.finish(End.ByError, this.endCode, "", false, true);
    if (this.end === End.None) this.lookAtClock(now);
    if (this.end === End.None) this.serve();
    this.isDue = false;
    if (this.end === End.None) this.sendAll(now);
    if (this.isLingering && this.hasLingeredEnough(now)) this.finish(End.ByUser, 0n, "", false, true);
    if (this.end === End.None) return (this.isDue ||= this.busy.some(s => s.canTakeMore)), true;
    if (this.tellsOfEnd) this.sendClose(now);
    this.dissolve();
    return false;
  }

  dissolve(): void {
    for (const stream of [...this.streams.values(), ...this.busy]) stream.tellOfClose();
    this.streams.clear();
    for (const id of this.peerIds) this.registry.expectReset(id.token, null);
    this.watcher?.closed();
    this.watcher = null;
    this.tls?.destroy();
  }
}

"use dough";
// RFC 9000, sections 12, 17 and 19: what comes in
import { u64 } from "dough";
import { big32, concat, isEqual } from "../crypto/bytes.ts";
import { NOTHING } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";
import { Address } from "../net/address.ts";
import { Kind } from "./keys.ts";
import type { Keys } from "./keys.ts";
import { End, Id, Link, Path } from "./link.ts";
import type { Outlet } from "./link.ts";
import { Frame } from "./recovery.ts";
import type { Space } from "./recovery.ts";
import { Code, complain, Cursor, ID_SIZE, MOST_STREAMS, Trouble } from "./wire.ts";

class Kept {
  constructor(
    readonly kind: Kind,
    readonly bytes: Bytes,
    readonly at: int,
    readonly path: Path,
  ) {}
}

const MOST_KEPT = 48;
const MOST_RANGES = 64;
const MOST_CRYPTO = 1 << 16;
/** By the number of the frame */
const IN_HANDSHAKE = (1 << Frame.Padding) | (1 << Frame.Ping) | (1 << Frame.Ack) | (1 << Frame.AckEcn) | (1 << Frame.Crypto) | (1 << Frame.Close);
const NOT_EARLY = (1 << Frame.Ack) | (1 << Frame.AckEcn) | (1 << Frame.Crypto) | (1 << Frame.Token) | (1 << Frame.Response) | (1 << Frame.Done);
const NOT_ANSWERED = (1 << Frame.Padding) | (1 << Frame.Ack) | (1 << Frame.AckEcn) | (1 << Frame.Close) | (1 << Frame.CloseApplication);
const PROBING = (1 << Frame.Padding) | (1 << Frame.NewId) | (1 << Frame.Challenge) | (1 << Frame.Response);
const URGENT = (1 << Frame.Ping) | (1 << Frame.Reset) | (1 << Frame.Stop) | (1 << Frame.Done);

export abstract class Receiving extends Link {
  /** What the client has first sent to, and where a Retry has sent it */
  originalId: Bytes = NOTHING;
  protected retryId: Bytes | null = null;
  protected token: Bytes = NOTHING;
  protected hasHeard = false;
  protected hasAckOfHandshake = false;
  protected heardAt: number = performance.now();
  protected hasAskedSince = false;
  private kept: Kept[] = [];
  private phase: int = 0;
  private phaseBegan: int = 0;
  protected writingPhase: int = 0;
  private previous: Keys | null = null;
  private coming: Keys | null = null;
  private retiredBefore: int = 0;

  protected abstract handshakeGoesOn(level: u8): void;
  protected abstract confirm(): void;

  private pathFor(via: Outlet, sender: Uint8Array): Path | null {
    if (this.path.is(via, sender)) return this.path;
    if (this.other?.is(via, sender) === true) return this.other;
    return this.isServer && this.isConfirmed ? new Path(via, new Address(sender.slice()), this.path.id) : null;
  }

  receive(datagram: Bytes, via: Outlet, sender: Uint8Array): void {
    const path = this.pathFor(via, sender);
    if (path === null || this.end !== End.None) return;
    path.received += datagram.length;
    this.bytesReceived += datagram.length;
    this.isDue = true;
    try {
      for (let rest = datagram; rest.length > 0 && this.end === End.None; ) rest = rest.subarray(this.packet(rest, path));
      this.takeUpKept();
    } catch (e) {
      if (e instanceof Trouble) this.finish(End.ByError, u64(e.code), e.message, false, true);
      else this.finish(End.ByError, 1n, "internal error", false, true);
    }
  }

  private takeUpKept(): void {
    for (let i = 0; i < this.kept.length && this.end === End.None; ) {
      const { kind, bytes, at, path } = this.kept[i];
      if (this.keysFor(kind) === null) i++;
      else this.kept.splice(i, 1), this.decipher(kind, bytes, at, path), (i = 0);
    }
  }

  private keysFor(kind: Kind): Keys | null {
    if (kind === Kind.Early) return this.isServer && this.isEstablished ? this.tls!.early : null;
    return this.spaces[kind === Kind.Initial ? 0 : kind === Kind.Handshake ? 1 : 2].reading;
  }

  /** How long it is. What makes no sense is dropped with all that follows. */
  private packet(bytes: Bytes, path: Path): int {
    if (bytes[0] < 128) return this.openOrKeep(Kind.Short, bytes, 1 + ID_SIZE, path), bytes.length;
    if (bytes.length < 7) return bytes.length;
    const c = new Cursor(bytes);
    let kind = Kind.Retry;
    let from = NOTHING;
    try {
      c.take(5);
      c.id();
      from = c.id();
      if (big32(bytes, 1) === 0) return this.otherVersions(c), bytes.length;
      if (big32(bytes, 1) !== this.version.number) return bytes.length;
      kind = (((bytes[0] >> 4) - this.version.shift) & 3) as Kind;
      if (kind === Kind.Retry) return this.retry(bytes, from, c), bytes.length;
      if (kind === Kind.Initial) c.sized();
      const length = c.varint();
      if (length > c.left) return bytes.length;
      bytes = bytes.subarray(0, c.at + length);
    } catch {
      return bytes.length;
    }
    if (this.hasHeard && !isEqual(from, this.firstPeerId)) return bytes.length;
    this.claimedId = from;
    this.openOrKeep(kind, bytes, c.at, path);
    return bytes.length;
  }

  protected firstPeerId: Bytes = NOTHING;
  private claimedId: Bytes = NOTHING;

  private otherVersions(c: Cursor): void {
    if (this.isServer || this.hasHeard || this.retryId !== null) return;
    while (c.left >= 4) if (big32(c.take(4), 0) === this.version.number) return;
    this.finish(End.NoVersion, 0n, "", false, false);
  }

  private retry(bytes: Bytes, from: Bytes, c: Cursor): void {
    if (this.isServer || this.hasHeard || this.retryId !== null || c.left <= 16) return;
    const end = bytes.length - 16;
    if (!isEqual(this.version.retryTag(this.originalId, bytes.subarray(0, end)), bytes.subarray(end))) return;
    this.token = bytes.subarray(c.at, end);
    this.retryId = from;
    this.path.id = new Id(0, from, NOTHING);
    this.spaces[0].writing = this.version.initialKeys(from, true);
    this.spaces[0].reading = this.version.initialKeys(from, false);
    this.recovery.loseAll(this.spaces[0]);
    this.recovery.loseAll(this.spaces[2]);
  }

  private openOrKeep(kind: Kind, bytes: Bytes, at: int, path: Path): void {
    if (bytes.length < at + 20) return;
    if (this.keysFor(kind) !== null) this.decipher(kind, bytes, at, path);
    else if (!this.isEstablished && kind !== Kind.Initial && this.kept.length < MOST_KEPT) this.kept.push(new Kept(kind, bytes, at, path));
  }

  private openShort(space: Space, bytes: Bytes, from: int, number: int): boolean {
    if (((bytes[0] >> 2) & 1) === this.phase) return space.reading!.open(bytes, from, number);
    if (number < this.phaseBegan) return this.previous?.open(bytes, from, number) === true;
    const coming = (this.coming ??= space.reading!.next());
    if (!coming.open(bytes, from, number)) return false;
    this.previous = space.reading;
    space.reading = coming;
    this.coming = null;
    this.phase ^= 1;
    this.phaseBegan = number;
    if (this.writingPhase !== this.phase) this.changeKeys();
    return true;
  }

  protected changeKeys(): void {
    this.spaces[2].writing = this.spaces[2].writing!.next();
    this.writingPhase ^= 1;
  }

  protected get mayChangeKeys(): boolean {
    return this.isConfirmed && this.writingPhase === this.phase;
  }

  private decipher(kind: Kind, bytes: Bytes, at: int, path: Path): void {
    const level = kind === Kind.Initial ? 0 : kind === Kind.Handshake ? 1 : 2;
    const space = this.spaces[level], keys = this.keysFor(kind)!;
    const number = keys.unveil(bytes, at, space.largest, this.peer.lossBits === 1);
    const from = at + (bytes[0] & 3) + 1;
    if (!(kind === Kind.Short ? this.openShort(space, bytes, from, number) : keys.open(bytes, from, number))) return;
    const { received } = space;
    if (received.has(number) || (received.all.length >= 2 * MOST_RANGES && number < received.all[0])) return;
    if ((bytes[0] & (kind !== Kind.Short ? 0x0c : this.peer.lossBits === 1 ? 0 : 0x18)) !== 0) complain(Code.Violation, "reserved bits are set");
    if (!this.hasHeard) this.meet();
    if (level === 1 && this.isServer) this.recovery.discard(this.spaces[0]), (path.isValid = true);
    const now = performance.now(), isNext = number === space.largest + 1, isLatest = number > space.largest;
    received.add(number, number + 1);
    received.forgetOldest(MOST_RANGES);
    if (isLatest) (space.largest = number), (space.largestAt = now);
    this.heardAt = now;
    this.hasAskedSince = false;
    this.packetsReceived++;
    if (path !== this.path && path !== this.other) this.consider(path);
    const seen = this.frames(new Cursor(bytes.subarray(from, bytes.length - 16)), kind, level, path);
    if (path !== this.path && this.isServer && isLatest && (seen & ~PROBING) !== 0) this.moveTo(path);
    if ((seen & ~NOT_ANSWERED) === 0 || (space.writing === null && level < 2)) return;
    space.unanswered++;
    const isUrgent = level < 2 || !isNext || space.unanswered > 1 || (seen & URGENT) !== 0 || this.sawEnd;
    space.answerBy = Math.min(space.answerBy, isUrgent ? 0 : now + this.own.ackDelay - 1);
  }

  private meet(): void {
    this.hasHeard = true;
    this.firstPeerId = this.claimedId;
    this.peerIds.push((this.path.id = new Id(0, this.claimedId, NOTHING)));
  }

  private consider(path: Path): void {
    const left = this.other;
    this.other = path;
    if (left !== null && left.id !== this.path.id) this.retire(left.id);
    path.id = this.spareId();
    path.test();
  }

  protected moveTo(path: Path): void {
    const from = this.path;
    this.path = path;
    this.other = from;
    if (from.remote.ip !== path.remote.ip) this.recovery.startOver();
    this.watcher?.moved(from, path);
  }

  private sawEnd = false;

  /** A bit for each kind that there is. The highest is for datagrams. */
  private frames(c: Cursor, kind: Kind, level: u8, path: Path): i32 {
    let seen = 0;
    this.sawEnd = false;
    if (c.left === 0) complain(Code.Violation, "packet without frames");
    while (c.left > 0 && this.end === End.None) {
      const type = c.varint();
      if (type > Frame.Done && type !== Frame.Datagram && type !== Frame.SizedDatagram) complain(Code.Encoding, "unknown frame type " + type);
      const bit = 1 << Math.min(type, 31);
      if ((level < 2 && (bit & IN_HANDSHAKE) === 0) || (kind === Kind.Early && (bit & NOT_EARLY) !== 0)) {
        complain(Code.Violation, "frame " + type + " is not allowed in this packet");
      }
      seen |= bit;
      if (type === Frame.Padding) while (c.left > 0 && c.bytes[c.at] === 0) c.at++;
      else if (type >= Frame.Stream && type < Frame.MaxData) this.data(c, type, kind === Kind.Early);
      else if (type === Frame.Ack || type === Frame.AckEcn) this.acknowledgement(c, level, type === Frame.AckEcn);
      else if (type === Frame.Crypto) this.crypto(c, level);
      else if (type >= Frame.Datagram) this.datagram(type === Frame.Datagram ? c.take(c.left) : c.sized(), kind === Kind.Early);
      else if (type >= Frame.NewId) this.aboutConnection(c, type, path);
      else this.aboutLimits(c, type);
    }
    return seen | 0;
  }

  private data(c: Cursor, type: int, isEarly: boolean): void {
    const id = c.varint(), at = (type & 4) !== 0 ? c.varint() : 0;
    const bytes = (type & 2) !== 0 ? c.sized() : c.take(c.left);
    if (at > MOST_STREAMS) complain(Code.FlowControl, "flow control violation on stream " + id);
    this.sawEnd ||= (type & 1) !== 0;
    this.withStream(id, false, stream => {
      stream.hasEarlyData ||= isEarly;
      stream.receive(at, bytes, (type & 1) !== 0);
    });
  }

  private acknowledgement(c: Cursor, level: u8, hasCounts: boolean): void {
    const space = this.spaces[level];
    let last: int = c.varint();
    const delay = c.varint(), ranges: int[] = [];
    if (last >= space.next) complain(Code.Violation, "ACK of a packet that has not been sent");
    for (let more: int = c.varint(); ; more--) {
      const first = last - c.varint();
      if (first < 0) complain(Code.Encoding, "invalid ACK range");
      ranges.push(last, first);
      if (more === 0) break;
      last = first - c.varint() - 2;
      if (last < 0) complain(Code.Encoding, "invalid ACK range");
    }
    if (hasCounts) c.varint(), c.varint(), c.varint();
    this.hasAckOfHandshake ||= level === 1;
    const waited = level < 2 ? 0 : Math.min((delay * 2 ** this.peer.ackExponent) / 1000, this.peer.ackDelay);
    this.recovery.acknowledged(space, ranges, waited, performance.now());
  }

  private crypto(c: Cursor, level: u8): void {
    const at = c.varint(), bytes = c.sized(), { cryptoIn } = this.spaces[level];
    if (at > cryptoIn.at + MOST_CRYPTO || cryptoIn.count > 256) complain(Code.CryptoBuffer, "too much of the handshake is missing");
    cryptoIn.add(at, bytes);
    this.handshakeGoesOn(level);
  }

  private datagram(bytes: Bytes, isEarly: boolean): void {
    if (this.own.datagram === 0) complain(Code.Violation, "DATAGRAM frames have not been allowed");
    this.watcher?.datagram(bytes, isEarly);
  }

  private aboutLimits(c: Cursor, type: int): void {
    if (type === Frame.Ping) return void this.pingsReceived++;
    if (type === Frame.Token) return this.newToken(c.sized());
    const first = c.varint();
    if (type === Frame.Reset) {
      const code = c.wide(), size = c.varint();
      this.withStream(first, false, stream => stream.receiveReset(code, size));
    } else if (type === Frame.Stop) {
      const code = c.wide();
      this.withStream(first, true, stream => stream.receiveStop(code));
    } else if (type === Frame.MaxStreamData) {
      const limit = c.varint();
      this.withStream(first, true, stream => stream.raiseLimit(limit));
    } else if (type === Frame.StreamBlocked) {
      c.varint();
      this.withStream(first, false, stream => {});
    } else if (type === Frame.MaxData) {
      this.peer.data = Math.max(this.peer.data, first);
    } else if (type === Frame.MaxBidi) {
      this.peer.streamsBidi = Math.max(this.peer.streamsBidi, Math.min(first, MOST_STREAMS));
    } else if (type === Frame.MaxUni) {
      this.peer.streamsUni = Math.max(this.peer.streamsUni, Math.min(first, MOST_STREAMS));
    }
  }

  private newToken(token: Bytes): void {
    if (this.isServer) complain(Code.Violation, "NEW_TOKEN from a client");
    if (token.length === 0) complain(Code.Encoding, "empty token");
    this.watcher?.newToken(token);
  }

  private aboutConnection(c: Cursor, type: int, path: Path): void {
    if (type === Frame.NewId) return this.takeId(c);
    if (type === Frame.RetireId) return this.giveUpId(c.varint());
    if (type === Frame.Challenge) return void (path.response = c.take(8));
    if (type === Frame.Response) return this.responded(c.take(8));
    if (type === Frame.Done) return this.isServer ? complain(Code.Violation, "HANDSHAKE_DONE from a client") : this.confirm();
    const code = c.wide();
    if (type === Frame.Close) c.wide();
    this.watcher?.peerClosed(type === Frame.CloseApplication, code, c.sized());
    this.finish(End.ByPeer, code, "", false, false);
  }

  protected addPeerId(id: Id): void {
    this.peerIds.push(id);
    if (id.token.length > 0) this.registry.expectReset(id.token, this);
  }

  private takeId(c: Cursor): void {
    const number = c.varint(), before = c.varint(), bytes = c.id(), token = c.take(16);
    if (before > number || bytes.length === 0) complain(Code.Encoding, "invalid NEW_CONNECTION_ID frame");
    if (this.firstPeerId.length === 0) complain(Code.Violation, "NEW_CONNECTION_ID from a peer that has no ID");
    const same = this.peerIds.find(id => id.number === number);
    if (same !== undefined && !isEqual(same.bytes, bytes)) complain(Code.Violation, "another ID with the same number");
    if (number < this.retiredBefore) return this.owe(Frame.RetireId, null, number);
    if (same === undefined) this.addPeerId(new Id(number, concat(bytes), concat(token)));
    this.retiredBefore = Math.max(this.retiredBefore, before);
    for (const id of this.peerIds.filter(each => each.number < before)) this.retire(id);
    if (this.peerIds.length > this.own.ids) complain(Code.IdLimit, "too many connection IDs");
    if (this.path.id.number < before) this.path.id = this.spareId();
    if (this.other !== null && this.other.id.number < before) this.other = null;
  }

  private giveUpId(number: int): void {
    if (number > this.lastOwnId) complain(Code.Violation, "RETIRE_CONNECTION_ID for an ID that has not been issued");
    const at = this.ownIds.findIndex(id => id.number === number);
    if (at < 0) return;
    this.registry.remove(this.ownIds[at].bytes);
    this.ownIds.splice(at, 1);
    this.issueIds();
  }

  private responded(data: Bytes): void {
    const path = [this.path, this.other].find(each => each !== null && isEqual(each.challenge, data)) ?? null;
    if (path === null) return;
    path.isValid = true;
    path.challenge = NOTHING;
    path.challengeAt = Infinity;
    if (path === this.path || this.isServer) return;
    this.moveTo(path);
    this.owe(Frame.Ping);
  }
}

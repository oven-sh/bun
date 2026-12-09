"use dough";
// What a connection knows: its paths, its IDs, its streams and its limits
import { fillRandomly, fixedOf } from "dough";
import { isEqual } from "../crypto/bytes.ts";
import { NOTHING } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";
import { Family } from "../net/address.ts";
import type { Address } from "../net/address.ts";
import type { Version } from "./keys.ts";
import { Frame, Note, Recovery, Settler, Space } from "./recovery.ts";
import type { Sent } from "./recovery.ts";
import { Stream } from "./stream.ts";
import type { Handshaker, Security } from "./tls.ts";
import { Code, complain, ID_SIZE, Parameters, Ranges } from "./wire.ts";

export function randomBytes(count: int): Bytes {
  const bytes = new Uint8Array(count);
  fillRandomly(bytes);
  return bytes;
}

/** A socket */
export abstract class Outlet {
  constructor(readonly address: Address) {}
  /** Where to make a datagram. It is empty if that has to wait. */
  abstract room(size: int): Bytes;
  abstract send(size: int, to: Address): void;

  post(bytes: Uint8Array, to: Address): void {
    const room = this.room(bytes.length);
    if (room.length < bytes.length) return;
    room.set(bytes);
    this.send(bytes.length, to);
  }
}

export class Id {
  constructor(
    readonly number: int,
    readonly bytes: Bytes,
    readonly token: Bytes,
  ) {}
}

export class Path {
  isValid = false;
  isPreferred = false;
  received: int = 0;
  sent: int = 0;
  challenge: Bytes = NOTHING;
  challengeAt: number = Infinity;
  tries: int = 0;
  response: Bytes = NOTHING;

  constructor(
    readonly via: Outlet,
    readonly remote: Address,
    public id: Id,
  ) {}

  is(via: Outlet, remote: Uint8Array): boolean {
    return via === this.via && isEqual(remote, this.remote.bytes);
  }

  /** Who has not proved to be there gets three times what has come from there. */
  allowance(most: int): int {
    return this.isValid ? most : Math.min(most, 3 * this.received - this.sent);
  }

  test(): void {
    this.challenge = randomBytes(8);
    this.challengeAt = 0;
  }
}

export const enum End {
  None,
  ByUser,
  ByError,
  ByPeer,
  TimedOut,
  Reset,
  NoVersion,
}

export const enum Fate {
  Acknowledged,
  Lost,
}

export abstract class Watcher {
  abstract sawHello(): void;
  abstract established(): void;
  /** The handshake of a client has */
  abstract failed(): void;
  abstract confirmed(): void;
  abstract wentAway(): void;
  abstract peerClosed(isOfApplication: boolean, code: u64, reason: Bytes): void;
  abstract closed(): void;
  abstract newToken(token: Bytes): void;
  abstract newTicket(ticket: Bytes): void;
  abstract newKey(line: string): void;
  abstract newStream(stream: Stream): void;
  /** It may set `datagramId`. */
  abstract nextDatagram(room: int): Bytes | null;
  abstract datagram(bytes: Bytes, isEarly: boolean): void;
  abstract fateOfDatagram(id: int, fate: Fate): void;
  abstract earlyDataFailed(): void;
  abstract moved(from: Path, to: Path): void;
  abstract origins(list: Bytes): void;
}

export class Application {
  noError: u64 = 0n;
  /** How many streams that go one way a server may open */
  admitted(wanted: int): int {
    return wanted;
  }
  /** Streams can be opened now. */
  start(link: Link): void {}
  make(link: Link, id: int): Stream {
    return new Stream(link, id);
  }
  /** Whether it keeps a stream of the peer to itself */
  adopts(stream: Stream): boolean {
    return false;
  }
  /** The peer has given up one direction of it. */
  lost(stream: Stream): void {}
  goAway(): void {}
  /** The peer has said that it has not looked at this request. */
  isPastLimit(id: int): boolean {
    return false;
  }

  get allowsRequests(): boolean {
    return true;
  }
  /** Null until it is known */
  get takesDatagrams(): boolean | null {
    return true;
  }
}

export class Settings {
  /** There is no limit for datagrams if it is negative. */
  readonly parameters = new Parameters();
  handshakeTimeout: number = 10000;
  keepAlive: number = 0;
  usesPreferred = false;
  /** The addresses and ports, as they are sent */
  preferred: Bytes = NOTHING;

  prefer(four: Address | null, six: Address | null): void {
    if (four === null && six === null) return;
    const all = new Uint8Array(24);
    if (four?.family === Family.V4) all.set(four.bytes.subarray(4, 8)), all.set(four.bytes.subarray(2, 4), 4);
    if (six?.family === Family.V6) all.set(six.bytes.subarray(8, 24), 6), all.set(six.bytes.subarray(2, 4), 22);
    this.preferred = all;
  }
}

export abstract class Registry {
  abstract add(id: Uint8Array, link: Link): void;
  abstract remove(id: Uint8Array): void;
  abstract expectReset(token: Uint8Array, link: Link | null): void;
  abstract tokenFor(id: Uint8Array): Bytes;
  abstract securityFor(name: string): Security;
  abstract get isClosing(): boolean;
}

/** Of one kind of stream */
class Quota {
  opened: int = 0;
  asked: int = 0;
  blockedAt: int = -1;
  granted: int;
  seen: int = 0;
  readonly over = new Ranges();
  overCount: int = 0;
  constructor(readonly usual: int) {
    this.granted = usual;
  }
}

class Clerk extends Settler {
  link: Link | null = null;
  arrived(space: Space, packet: Sent): void {
    this.link!.arrived(space, packet);
  }
  lost(space: Space, packet: Sent): void {
    this.link!.lost(space, packet);
  }
}

const WIDEST = 15 << 20;
const MOST_IDS = 4;

export abstract class Link {
  watcher: Watcher | null = null;
  tls: Handshaker | null = null;
  readonly own = new Parameters();
  peer = new Parameters();
  /** What `peer` has been at first */
  told: Parameters | null = null;
  knowsPeer = false;
  readonly spaces: Fixed<Space> = fixedOf([new Space(), new Space(), new Space()], 0, 3);
  readonly recovery: Recovery;
  /** One that is tried, or has been left */
  other: Path | null = null;
  readonly ownIds: Id[] = [];
  readonly peerIds: Id[] = [];
  protected lastOwnId: int = -1;
  isEstablished = false;
  isConfirmed = false;
  /** It has something to do at once. */
  isDue = true;
  end: End = End.None;
  endCode: u64 = 0n;
  endReason = "";
  endsApplication = false;
  tellsOfEnd = false;

  readonly streams = new Map<int, Stream>();
  protected busy: Stream[] = [];
  protected senders: Stream[] = [];
  protected owed: Note[] = [];
  readonly quotas: Quota[];
  written: int = 0;
  sent: int = 0;
  protected granted: int;
  private window: int;
  private grantedAt: number = 0;
  private arrivedBytes: int = 0;
  private consumedBytes: int = 0;
  wantsToSendDatagram = false;
  datagramId: int = 0;

  bytesReceived: int = 0;
  bytesSent: int = 0;
  packetsReceived: int = 0;
  packetsSent: int = 0;
  pingsReceived: int = 0;

  constructor(
    readonly registry: Registry,
    readonly settings: Settings,
    readonly application: Application,
    readonly isServer: boolean,
    readonly version: Version,
    public path: Path,
  ) {
    const clerk = new Clerk();
    this.recovery = new Recovery(clerk);
    const { own } = this, given = settings.parameters;
    [own.idle, own.payload, own.data, own.bidiLocal, own.bidiRemote, own.uni] = [given.idle, given.payload, given.data, given.bidiLocal, given.bidiRemote, given.uni];
    [own.streamsBidi, own.streamsUni, own.ids] = [given.streamsBidi, isServer ? given.streamsUni : application.admitted(given.streamsUni), given.ids];
    own.datagram = given.datagram < 0 ? 65527 : given.datagram;
    own.forbidsMigration = given.forbidsMigration;
    own.lossBits = 1;
    this.granted = this.window = own.data;
    this.quotas = [new Quota(own.streamsBidi), new Quota(own.streamsUni)];
    clerk.link = this;
  }

  abstract receive(datagram: Bytes, via: Outlet, sender: Uint8Array): void;
  abstract arrived(space: Space, packet: Sent): void;
  abstract lost(space: Space, packet: Sent): void;

  protected newId(): Id {
    const bytes = randomBytes(ID_SIZE);
    const id = new Id(++this.lastOwnId, bytes, this.registry.tokenFor(bytes));
    this.ownIds.push(id);
    this.registry.add(bytes, this);
    return id;
  }

  protected issueIds(): void {
    while (this.ownIds.length < Math.min(this.peer.ids, MOST_IDS)) this.owe(Frame.NewId, null, this.newId().number);
  }

  protected retire(id: Id): void {
    const at = this.peerIds.indexOf(id);
    if (at < 0) return;
    this.peerIds.splice(at, 1);
    this.registry.expectReset(id.token, null);
    this.owe(Frame.RetireId, null, id.number);
  }

  /** One that no path uses, if there is one */
  protected spareId(): Id {
    return this.peerIds.find(id => id !== this.path.id && id !== this.other?.id) ?? this.path.id;
  }

  finish(how: End, code: u64, reason: string, isOfApplication: boolean, tells: boolean): void {
    if (this.end !== End.None) return;
    this.end = how;
    this.endCode = code;
    this.endReason = reason;
    this.endsApplication = isOfApplication;
    this.tellsOfEnd = tells;
    this.isDue = true;
  }

  owe(frame: Frame, stream: Stream | null = null, about: int = 0): void {
    this.isDue = true;
    if (!this.owed.some(n => n.frame === frame && n.stream === stream && n.from === about)) this.owed.push(new Note(frame, stream, about, 0, false));
  }

  attend(stream: Stream): void {
    this.isDue = true;
    if (stream.isBusy) return;
    stream.isBusy = true;
    this.busy.push(stream);
  }

  sendFrom(stream: Stream): void {
    this.isDue = true;
    if (stream.isSending) return;
    stream.isSending = true;
    let at = this.senders.length;
    while (at > 0 && this.senders[at - 1].urgency > stream.urgency) at--;
    this.senders.splice(at, 0, stream);
  }

  wantToSendDatagram(): void {
    this.wantsToSendDatagram = this.isDue = true;
  }

  /** How much more is kept ready to be sent */
  budget(): int {
    return Math.max((this.recovery.room | 0) - (this.written - this.sent), 0);
  }

  received(count: int): void {
    if ((this.arrivedBytes += count) > this.granted) complain(Code.FlowControl, "connection flow control violation");
  }

  consumed(count: int): void {
    this.consumedBytes += count;
    if (2 * (this.granted - this.consumedBytes) >= this.window) return;
    const now = performance.now();
    if (now - this.grantedAt < 2 * this.recovery.smoothed && this.window < WIDEST) this.window = Math.min(2 * this.window, WIDEST);
    this.grantedAt = now;
    this.granted = this.consumedBytes + this.window;
    this.owe(Frame.MaxData);
  }

  private allowed(kind: int): int {
    return kind === 0 ? this.peer.streamsBidi : this.peer.streamsUni;
  }

  /** Whatever the limit is. The kind is 0 for both ways, and 1 for one. */
  open(kind: int): Stream {
    const id = 4 * this.quotas[kind].opened++ + 2 * kind + (this.isServer ? 1 : 0);
    const stream = this.application.make(this, id);
    this.streams.set(id, stream);
    return stream;
  }

  /** The watcher gets it as soon as the peer allows it. */
  askForStream(kind: int): void {
    this.quotas[kind].asked++;
    this.openWhatIsAsked();
  }

  cancelStream(kind: int): void {
    this.quotas[kind].asked = Math.max(this.quotas[kind].asked - 1, 0);
  }

  protected openWhatIsAsked(): void {
    if (!this.knowsPeer || this.end !== End.None || !this.application.allowsRequests) return;
    for (const kind of [0, 1]) {
      const quota = this.quotas[kind];
      while (quota.asked > 0 && quota.opened < this.allowed(kind)) {
        quota.asked--;
        this.introduce(this.open(kind));
      }
      if (quota.asked === 0 || quota.blockedAt === quota.opened) continue;
      quota.blockedAt = quota.opened;
      this.owe(kind === 0 ? Frame.BidiBlocked : Frame.UniBlocked);
    }
  }

  private introduce(stream: Stream): void {
    this.watcher?.newStream(stream);
    if (stream.watcher === null) stream.detach();
  }

  /** `use` is not called if the stream is over. */
  protected withStream(id: int, needsToSend: boolean, use: (stream: Stream) => void): void {
    const isOwn = (id & 1) === (this.isServer ? 1 : 0), kind = (id >> 1) & 1, place = 0 + Math.trunc(id / 4);
    if (kind === 1 && isOwn !== needsToSend) complain(Code.StreamState, "frame for the wrong end of stream " + id);
    const known = this.streams.get(id), quota = this.quotas[kind];
    if (known !== undefined) return use(known);
    if (isOwn) return place < quota.opened ? undefined : complain(Code.StreamState, "stream " + id + " has not been opened");
    if (place >= quota.granted) complain(Code.StreamLimit, "stream " + id + " is over the limit");
    if (quota.over.has(place)) return;
    const stream = this.application.make(this, id);
    this.streams.set(id, stream);
    quota.seen = Math.max(quota.seen, place + 1);
    use(stream);
    if (!this.application.adopts(stream)) this.introduce(stream);
  }

  protected forget(stream: Stream): void {
    if (this.streams.get(stream.id) !== stream) return;
    this.streams.delete(stream.id);
    if ((stream.id & 1) === (this.isServer ? 1 : 0)) return;
    const kind = (stream.id >> 1) & 1, quota = this.quotas[kind], place = 0 + Math.trunc(stream.id / 4);
    quota.over.add(place, place + 1);
    const more = ++quota.overCount + quota.usual;
    if (2 * (more - quota.granted) < quota.usual) return;
    quota.granted = more;
    this.owe(kind === 0 ? Frame.MaxBidi : Frame.MaxUni);
  }
}

"use dough";
// `fetch` over HTTP/3. To whoever has asked, a response looks like one of HTTP/1.1.
import { u64 } from "dough";
import type { Bytes } from "../crypto/reader.ts";
import { locate } from "../dns/dial.ts";
import type { Call } from "../http/client.ts";
import { Lane } from "../http/lane.ts";
import type { Place, Pool } from "../http/pool.ts";
import { fieldsOf, isStatus } from "../http2/asking.ts";
import { breaksLines, isOfConnection, isToken } from "../http2/fields.ts";
import type { Field } from "../http2/hpack.ts";
import { Address, Family } from "../net/address.ts";
import { DatagramSocket } from "../net/datagram.ts";
import { openFor } from "../net/poller.ts";
import { Queue } from "../net/queue.ts";
import { Connection } from "../quic/connection.ts";
import { VERSIONS } from "../quic/keys.ts";
import type { Version } from "../quic/keys.ts";
import { End, Path } from "../quic/link.ts";
import type { Outlet } from "../quic/link.ts";
import { Stream, StreamWatcher } from "../quic/stream.ts";
import { Security } from "../quic/tls.ts";
import { shun } from "./alternatives.ts";
import { newHttp3, Party, Port, settingsFor, Station, trimmed, Trouble } from "./station.ts";

const LONGEST_SECTION = 262144;
const MOST_BEFORE_HANDSHAKE = 64;
const PIECE = 262144;
const PING_EVERY = 15000;
const NOTHING = new Uint8Array(0);
export const live = { sessions: 0, streams: 0 };

class Ear extends StreamWatcher {
  constructor(private readonly asked: Asked) {
    super();
  }

  readable(): void {
    this.asked.read();
  }

  writable(): void {
    this.asked.pump();
  }

  closed(isFinished: boolean): void {
    this.asked.lost();
  }

  wasReset(code: u64): void {}

  wasStopped(code: u64): void {
    this.asked.stopWriting(code === u64(Trouble.Rejected));
  }
}

class Asked extends Lane {
  stream: Stream | null = null;
  hasSentHead = false;
  private readonly backlog = new Queue();
  /** Of a body that is all there */
  private sent: usize = 0;
  private ends = false;
  private isOut = false;
  private wantsRoom = false;
  private hasStatus = false;
  private hasLength = false;

  constructor(
    private readonly trip: Trip,
    readonly call: Call,
  ) {
    super();
  }

  get version(): 2 | 3 {
    return 3;
  }

  private get isWanted(): boolean {
    return this.call.stream === this;
  }

  // ── the request ──

  private sendHead(stream: Stream): void {
    const all: string[] = [], fields = fieldsOf(this.call.question.head.bytes);
    for (const f of fields) all.push(f.name, f.value);
    this.hasSentHead = true;
    if (!stream.sendHeaders(all, fields.map(f => f.isSensitive))) return this.call.fail("HTTP3HeaderEncodingError", 0);
    this.call.showHead(null, null, 3);
    this.ends = this.call.question.body !== null;
    this.wantsRoom = !this.ends;
  }

  /** How much has been taken. All, if it is no use. */
  private send(stream: Stream, bytes: Uint8Array): usize {
    const count = stream.write(bytes);
    return count < 0 ? bytes.length : count;
  }

  pump(): void {
    const stream = this.stream, body = this.call.question.body;
    if (stream === null) return;
    if (!this.hasSentHead) this.sendHead(stream);
    if (!this.isWanted) return;
    if (this.backlog.hasGap) return this.call.fail("OutOfMemory", 0);
    if (body !== null) this.sent += this.send(stream, body.bytes.subarray(this.sent));
    else this.backlog.drop(this.send(stream, this.backlog.waiting()));
    if (body !== null ? this.sent < body.bytes.length : this.backlog.length > 0) return;
    stream.wantWrite(false);
    if (this.ends) return this.endWriting(stream);
    if (!this.wantsRoom) return;
    this.wantsRoom = false;
    this.call.hasRoom();
  }

  private endWriting(stream: Stream): void {
    this.isOut = true;
    stream.endWriting();
  }

  write(bytes: Uint8Array): boolean {
    const stream = this.stream;
    if (stream === null || this.isOut) return true;
    this.backlog.add(bytes.subarray(this.backlog.length > 0 ? 0 : this.send(stream, bytes)));
    this.wantsRoom = this.backlog.length > 0 || this.backlog.hasGap;
    if (this.wantsRoom) stream.wantWrite(true);
    return !this.wantsRoom;
  }

  askForRoom(): void {
    this.wantsRoom = true;
    this.stream?.wantWrite(true);
  }

  endBody(): void {
    const stream = this.stream;
    this.ends = true;
    if (stream !== null && this.backlog.length === 0 && !this.backlog.hasGap) this.endWriting(stream);
  }

  stopWriting(isForGood: boolean): void {
    this.isOut = true;
    this.backlog.clear();
    if (isForGood) this.stream?.close();
    else this.stream?.endWriting();
  }

  // ── the response ──

  setPaused(yes: boolean): void {
    this.isPaused = yes;
    this.stream?.holdWindow(yes);
  }

  /** What is wrong with them, if anything */
  private takeFields(stream: Stream, fields: Field[]): string {
    const head = new Queue();
    let status = "", hasSeenStatus = false, size = 0;
    for (const f of fields) size += f.size;
    if (size > LONGEST_SECTION) return "ResponseHeadersTooLarge";
    if (this.hasStatus) return "";
    head.addLatin1("HTTP/1.1 000 \r\n");
    for (const { name, value } of fields) {
      if (name === ":status") {
        status = !hasSeenStatus && isStatus(value) ? value : "";
        hasSeenStatus = true;
      } else if (!name.startsWith(":")) {
        if (name === "" || !isToken(name, 0) || isOfConnection(name) || name === "te" || breaksLines(value)) return "HTTP3ProtocolError";
        head.addLatin1(name + ": " + trimmed(value) + "\r\n");
      }
    }
    if (status === "" || status === "101") return "HTTP3ProtocolError";
    if (status < "200") return "";
    head.addLatin1("\r\n");
    if (head.hasGap) return "OutOfMemory";
    const bytes = head.take();
    for (let i = 0; i < 3; i++) bytes[9 + i] = status.charCodeAt(i) & 255;
    this.hasStatus = true;
    this.hasLength = fields.some(f => f.name === "content-length");
    this.call.gotHead(bytes, 0, false);
    return "";
  }

  read(): void {
    const stream = this.stream;
    if (stream === null) return;
    while (this.isWanted && !stream.wasReset) {
      const fields = stream.takeFields(), trouble = fields === null ? "" : this.takeFields(stream, fields);
      if (trouble !== "") return this.call.fail(trouble, 0);
      if (fields !== null) continue;
      const bytes = stream.read(PIECE);
      if (bytes.length === 0) break;
      this.call.gotData(bytes, false);
    }
    if (!this.isWanted || stream.hasHeadersWaiting) return;
    if (stream.wasReset || stream.lacksHeaders) return stream.close();
    if (!stream.isAtEnd && !stream.isCutShort) return;
    if (!this.hasStatus) return stream.close();
    if (stream.link.end !== End.None && !this.hasLength) return this.call.fail("HTTP3ProtocolError", 0);
    this.call.gotData(NOTHING, true);
  }

  drop(isWhole: boolean): void {
    const stream = this.stream;
    this.call.stream = this.stream = null;
    this.backlog.clear();
    this.trip.forget(this, stream === null);
    if (stream === null) return;
    if (!isWhole || !this.isOut) {
      stream.stopSending(u64(Trouble.Cancelled));
      stream.reset(u64(Trouble.Cancelled));
    }
    stream.holdWindow(false);
    stream.detach();
  }

  lost(): void {
    const stream = this.stream;
    if (stream === null || !this.isWanted) return;
    const isRejected = stream.code === u64(Trouble.Rejected) || stream.link.application.isPastLimit(stream.id);
    if (!this.hasStatus) this.trip.retryOrFail(this, "HTTP3StreamReset", isRejected);
    else this.call.fail(stream.wasReset ? "HTTP3StreamReset" : "ConnectionClosed", 0);
  }
}

/** A connection, and the requests that share it */
export class Trip extends Party {
  private readonly pending: Asked[] = [];
  private readonly settings = settingsFor(false, 30);
  private readonly security: Security;
  private connection: Connection | null = null;
  private isEstablished = false;
  private isLeft = false;
  private isEndedByUs = false;

  constructor(
    readonly place: Place,
    private readonly pool: Pool,
  ) {
    super();
    this.security = new Security(place.tls!);
    this.security.takesEarlyData = false;
    live.sessions++;
    pool.trips.push(this);
    locate(place.host, place.port, (found, error) => this.begin(found, error));
  }

  private begin(found: Address[], error: int): void {
    "use alone";
    if (this.pending.length === 0) return this.closed();
    const made = (client ??= new Client(this.security)).connect(found, this);
    if (made !== null) return;
    this.unlist();
    for (const { call } of this.pending.slice()) this.turnBack(call, call.formerFailure || "ConnectionRefused", found.length === 0 ? error : 0);
  }

  setOut(from: Client, via: Outlet, to: Address): Connection {
    const made = Connection.client(from, this.settings, newHttp3(), VERSIONS[0], via, to);
    made.watcher = this;
    this.connection = made;
    try {
      made.greet(this.security, this.place.serverName, null);
    } catch {
      made.vanish();
    }
    return made;
  }

  get hasHeadroom(): boolean {
    const c = this.connection;
    if (this.isLeft) return false;
    if (c === null || !this.isEstablished) return this.pending.length < MOST_BEFORE_HANDSHAKE;
    return c.end === End.None && c.quotas[0].opened + c.quotas[0].asked < c.peer.streamsBidi;
  }

  adopt(call: Call): void {
    const asked = new Asked(this, call);
    live.streams++;
    call.stream = asked;
    this.pending.push(asked);
    this.settings.keepAlive = PING_EVERY;
    if (this.isEstablished) this.connection?.askForStream(0);
  }

  forget(asked: Asked, hasNoStream: boolean): void {
    live.streams--;
    this.pending.splice(this.pending.indexOf(asked), 1);
    if (hasNoStream && this.isEstablished) this.connection?.cancelStream(0);
    if (this.pending.length > 0) return;
    this.settings.keepAlive = 0;
    if (this.isLeft) this.connection?.close();
  }

  endIfIdle(): void {
    if (this.isLeft || this.pending.length > 0 || this.connection === null) return;
    this.isLeft = this.isEndedByUs = true;
    this.connection.close();
  }

  private turnBack(call: Call, failure: string, error: int): void {
    if (this.place.isAlternative) call.fail("HTTP3AlternativeFailed", 0);
    else call.fail(failure, error);
  }

  retryOrFail(asked: Asked, failure: string, isRejected: boolean): void {
    const { call, hasSentHead } = asked;
    if (!this.isEstablished && this.place.isAlternative) return this.turnBack(call, failure, 0);
    if (hasSentHead && (call.question.body === null || !(isRejected || call.isIdempotent))) return call.fail(failure, 0);
    this.isLeft ||= isRejected || this.connection?.end !== End.None;
    call.formerFailure = failure;
    if (!call.tryAgain(1)) call.fail(failure, 0);
  }

  established(): void {
    this.isEstablished = true;
    for (let count = this.pending.length; count > 0; count--) this.connection?.askForStream(0);
  }

  failed(): void {
    this.isLeft = true;
  }

  wentAway(): void {
    this.isLeft = true;
  }

  newStream(stream: Stream): void {
    const asked = (stream.id & 3) === 0 ? this.pending.find(each => each.stream === null) : undefined;
    if (asked === undefined) return stream.reset(u64(Trouble.Cancelled));
    asked.stream = stream;
    stream.watcher = new Ear(asked);
    stream.wantRead(true);
    stream.wantWrite(true);
  }

  private unlist(): void {
    this.isLeft = true;
    live.sessions--;
    this.pool.trips.splice(this.pool.trips.indexOf(this), 1);
  }

  closed(): void {
    this.unlist();
    if (this.connection !== null && !this.isEstablished && !this.isEndedByUs) shun(this.place.host, this.place.port);
    const failure = this.isEstablished ? "ConnectionClosed" : "HTTP3HandshakeFailed";
    for (const asked of this.pending.slice()) if (asked.call.stream === asked) this.retryOrFail(asked, failure, false);
  }
}

/** As it is no server, it is not asked to accept anybody. */
class Client extends Station {
  private readonly four: Port = new Port(this);
  private readonly six: Port = new Port(this);

  constructor(private readonly security: Security) {
    super();
    this.open();
  }

  protected accept(version: Version, path: Path, first: Bytes): Connection {
    return Connection.server(this, settingsFor(true, 1), newHttp3(), version, path, first);
  }

  get isServer(): boolean {
    return false;
  }

  get isClosing(): boolean {
    return false;
  }

  securityFor(name: string): Security {
    return this.security;
  }

  private outletFor(to: Address): Outlet | null {
    const isFour = to.family === Family.V4, port = isFour ? this.four : this.six;
    if (port.socket === null) openFor(null, () => void port.bind(Address.parse(isFour ? "0.0.0.0" : "::", 0)!, 0));
    return port.socket;
  }

  connect(candidates: Address[], trip: Trip): Connection | null {
    for (const to of candidates) {
      const via = candidates.length === 1 || DatagramSocket.canReach(to) ? this.outletFor(to) : null;
      if (via === null) continue;
      const made = trip.setOut(this, via, to);
      this.connections.push(made);
      return made;
    }
    return null;
  }
}
let client: Client | null = null;

export function askOverQuic(call: Call, place: Place, pool: Pool): void {
  const known = pool.trips.find(each => each.place.key === place.key && each.hasHeadroom);
  if (known === undefined) call.question.onlooker?.connecting();
  (known ?? new Trip(place, pool)).adopt(call);
}

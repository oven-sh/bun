"use dough";
"use on demand";
// `Bun.serve` over HTTP/3. To whoever answers it, a request looks like one of HTTP/1.1.
import { u64 } from "dough";
import type { Bytes } from "../crypto/reader.ts";
import { ascii } from "../http/bytes.ts";
import { Channel, Reply, writeLength } from "../http/reply.ts";
import { Fault, heads, METHODS, RequestHead } from "../http/request-head.ts";
import type { App } from "../http/server.ts";
import { statusLine } from "../http/status.ts";
import type { Status } from "../http/status.ts";
import { Plea } from "../http2/fields.ts";
import { Field } from "../http2/hpack.ts";
import { readHead, translate } from "../http2/serving.ts";
import { lookUpNow } from "../dns/at-once.ts";
import { Address, lookUp } from "../net/address.ts";
import { Queue } from "../net/queue.ts";
import { Rest } from "../net/rest.ts";
import { Connection } from "../quic/connection.ts";
import type { Version } from "../quic/keys.ts";
import { End, Path, Settings } from "../quic/link.ts";
import { pack } from "../quic/qpack.ts";
import { Stream, StreamWatcher } from "../quic/stream.ts";
import { Security } from "../quic/tls.ts";
import { newHttp3, Party, Port, settingsFor, Station, trimmed, Trouble } from "./station.ts";

const MOST_FIELDS = 200;
const PIECE = 65536;
const CRLF = ascii("\r\n");
const NOTHING = new Uint8Array(0);

function pleaIn(fields: Field[]): Plea {
  const plea = new Plea();
  for (const f of fields) {
    const value = f.name.startsWith(":") && f.name !== ":authority" ? f.value : trimmed(f.value);
    plea.add(value.length === f.value.length ? f : new Field(f.name, value));
  }
  return plea;
}

class Ear extends StreamWatcher {
  constructor(private readonly served: Served) {
    super();
  }

  readable(): void {
    this.served.read();
  }

  writable(): void {
    this.served.pump();
  }

  closed(isFinished: boolean): void {
    this.served.leave();
  }

  wasReset(code: u64): void {
    this.served.stop(Trouble.Cancelled);
  }

  wasStopped(code: u64): void {
    this.served.stop(Trouble.Cancelled);
  }
}

class Served extends Channel {
  private readonly head = new Queue();
  private readonly backlog = new Queue();
  private rest: Rest | null = null;
  private hasRequest = false;
  private hasStatus = false;
  private isOpen = true;
  private isRefusing = false;
  private ends = false;
  private wasFull = false;
  private isDraining = false;
  /** What is missing of the body, or -1 if that is not known */
  private missing: number = -1;

  constructor(
    private readonly guest: Guest,
    private readonly stream: Stream,
  ) {
    super();
  }

  received(bytes: Uint8Array): void {}
  closed(error: int): void {}

  get version(): 1 | 2 | 3 {
    return 3;
  }

  remoteAddress(): Address | null {
    const { remote } = this.stream.link.path, { ip } = remote;
    return ip.startsWith("::ffff:") && ip.includes(".") ? Address.parse(ip.slice(7), remote.port) : remote;
  }

  // ── the request ──

  private turnAway(status: Status): void {
    this.head.add(statusLine(status).bytes);
    this.endBare();
  }

  private begin(fields: Field[]): void {
    this.hasRequest = true;
    if (this.stream.isCutShort) return;
    let size = 0;
    for (const f of fields) size += f.size;
    if (size > 2 * heads.most) return this.guest.breakOff();
    if (size > heads.most || fields.length > MOST_FIELDS) return this.turnAway(431);
    const plea = pleaIn(fields);
    if (!plea.isRequest) return this.turnAway(400);
    if (!METHODS.includes(plea.method)) return this.turnAway(501);
    if (plea.isConnect) return this.turnAway(404);
    const head = new RequestHead(), bytes = translate(plea);
    head.isAboutAll = plea.path === "*";
    head.takesAnyLength = true;
    if (bytes === null || head.parse(bytes, bytes.length) !== Fault.None) return this.turnAway(400);
    this.missing = plea.length;
    head.isChunked = plea.length <= 0;
    head.expectsContinue = plea.expects;
    this.guest.app.serve(head, bytes, new Reply(this));
  }

  read(): void {
    const stream = this.stream;
    while (this.isOpen) {
      const fields = stream.takeFields();
      if (fields !== null && !this.hasRequest) this.begin(fields);
      else if (fields !== null && !pleaIn(fields).isTrailer) return this.stop(Trouble.Message);
      if (fields !== null) continue;
      const bytes = stream.read(PIECE);
      if (bytes.length === 0) break;
      if (this.missing >= 0 && (this.missing -= bytes.length) < 0) return this.stop(Trouble.Message);
      this.exchange?.received(bytes, false);
    }
    if (!this.isOpen || stream.hasHeadersWaiting) return;
    if (stream.lacksHeaders) return this.stop(Trouble.Message);
    if (!stream.isAtEnd) return;
    if (this.missing > 0 || stream.link.end !== End.None) return this.stop(Trouble.Message);
    stream.endReading();
    this.exchange?.received(NOTHING, true);
  }

  invite(isTooLarge: boolean): void {
    if (!isTooLarge) this.stream.sendHeaders([":status", "100"], [false]);
  }

  refuseBody(): void {
    const exchange = this.exchange;
    this.exchange = null;
    this.isRefusing = true;
    exchange?.aborted();
    this.isRefusing = false;
    if (this.hasStatus) this.reset();
    else this.turnAway(413);
  }

  pause(): void {
    this.stream.holdWindow(true);
  }

  resume(): void {
    this.stream.holdWindow(false);
  }

  setTimeout(seconds: u8): void {}

  // ── the response ──

  draft(): View<Queue> {
    this.hasStatus = true;
    return this.head;
  }

  get isPending(): boolean {
    return this.isOpen;
  }

  flush(mayWait: boolean): void {}

  private sendHead(): void {
    const usual = this.isOpen && !this.head.hasGap ? readHead(this.head.waiting()) : null;
    this.head.clear();
    if (usual?.packed.length === 0) usual.packed = pack(usual.fields.flatMap(f => [f.name, f.value]), usual.fields.map(() => false));
    if (this.isOpen && (usual === null || !this.stream.sendPacked(usual.packed))) this.stop(Trouble.Internal);
  }

  /** How much has been taken. All, if it is no use. */
  private write(bytes: Uint8Array): usize {
    const count = this.isOpen ? this.stream.write(bytes) : -1;
    return count < 0 ? bytes.length : count;
  }

  sendWhole(body: Uint8Array): usize {
    this.mark();
    if (this.hasNoBody || body.length === 0) this.head.add(CRLF);
    else writeLength(this.head, body.length);
    this.sendHead();
    return this.hasNoBody ? body.length : this.write(body);
  }

  conclude(rest: Rest | null): void {
    if (!this.isOpen) return rest?.discard();
    this.rest = rest;
    this.ends = true;
    if (rest === null && this.backlog.length === 0) this.finish();
    else this.stream.wantWrite(true);
  }

  sendRest(rest: Rest): void {
    this.beginChunks();
    this.conclude(rest);
  }

  endBare(): void {
    this.mark();
    this.sendRestOfHead();
    this.conclude(null);
  }

  private sendRestOfHead(): void {
    this.head.add(CRLF);
    this.sendHead();
  }

  beginChunks(): void {
    this.sendRestOfHead();
  }

  addChunk(bytes: Uint8Array, isLast: boolean, sends: boolean): boolean {
    if (!this.isOpen) return true;
    this.backlog.add(bytes.subarray(this.backlog.length > 0 ? 0 : this.write(bytes)));
    this.wasFull = this.backlog.length > 0 || this.backlog.hasGap;
    if (this.wasFull) this.stream.wantWrite(true);
    return !this.wasFull;
  }

  /** False if there is nothing to be had */
  private refill(rest: Rest): boolean {
    const count = rest.copyTo(this.backlog.room(Math.min(rest.left, PIECE)).subarray(0, PIECE));
    if (count > 0) this.backlog.wrote(count);
    return count > 0;
  }

  pump(): void {
    for (let rest = this.rest; this.isOpen; rest = this.rest) {
      if (this.backlog.length === 0 && rest !== null && rest.left > 0 && !this.refill(rest)) return this.reset();
      if (this.backlog.hasGap) return this.reset();
      if (this.backlog.length === 0) break;
      this.backlog.drop(this.write(this.backlog.waiting()));
      if (this.backlog.length > 0) return;
    }
    this.stream.wantWrite(false);
    if (this.ends) return this.finish();
    if (!this.wasFull) return;
    this.wasFull = false;
    this.isDraining = true;
    this.exchange?.drained();
    this.isDraining = false;
    if (this.ends && this.rest === null && this.backlog.length === 0) this.finish();
  }

  private letGo(): void {
    this.isOpen = false;
    this.rest?.discard();
    this.rest = null;
    this.backlog.clear();
  }

  private finish(): void {
    const exchange = this.exchange;
    if (!this.isOpen || this.isDraining) return;
    this.exchange = null;
    this.letGo();
    this.stream.close();
    exchange?.finished();
  }

  /** Whoever answers hears of it when the stream is closed. */
  stop(trouble: Trouble): void {
    if (!this.isOpen) return;
    this.letGo();
    this.stream.stopSending(u64(trouble));
    this.stream.reset(u64(trouble));
  }

  reset(): void {
    const exchange = this.exchange;
    if (!this.isOpen || this.isRefusing) return;
    this.exchange = null;
    this.stop(Trouble.Internal);
    exchange?.finished();
  }

  close(): void {
    this.reset();
  }

  leave(): void {
    const exchange = this.exchange;
    this.exchange = null;
    this.letGo();
    this.guest.lost();
    exchange?.aborted();
  }
}

class Guest extends Party {
  private streams = 0;

  constructor(
    readonly app: App,
    private readonly at: QuicListener,
    private readonly connection: Connection,
  ) {
    super();
  }

  established(): void {
    const tls = this.connection.tls!, { requestCert, rejectUnauthorized } = tls.context.options;
    const isTrusted = !requestCert || !rejectUnauthorized || (tls.peerCertificates.length > 0 && tls.authorizationError === "");
    if (this.at.isClosing || !isTrusted) this.connection.abort(isTrusted ? u64(Trouble.None) : 0n, "", isTrusted);
  }

  breakOff(): void {
    this.connection.abort(u64(Trouble.Message), "", true);
  }

  newStream(stream: Stream): void {
    if (this.connection.end !== End.None) return;
    this.streams++;
    stream.watcher = new Ear(new Served(this, stream));
    stream.wantRead(true);
  }

  lost(): void {
    if (--this.streams === 0 && this.at.isClosing) this.connection.close(Infinity);
  }

  sendAway(): void {
    this.connection.application.goAway();
    if (this.streams === 0) this.connection.close(Infinity);
  }

  closed(): void {
    this.at.guests.delete(this);
  }
}

export abstract class QuicListener extends Station {
  readonly guests = new Set<Guest>();
  private readonly port: Port = new Port(this);
  private readonly settings: Settings;
  private isStopped = false;
  private isDismissed = false;
  isReleased = false;
  address: Address | null = null;

  constructor(private readonly app: App) {
    super();
    this.settings = settingsFor(true, Math.min(app.idleTimeout || 30, 600));
  }

  abstract securityFor(name: string): Security;

  listen(host: string, port: u16, how: u32): boolean {
    const found = host === "" ? lookUp("::", port).concat(lookUp("0.0.0.0", port)) : lookUpNow(host, port);
    for (const address of typeof found === "number" ? [] : found) {
      const udp = this.port.bind(address, how);
      if (typeof udp === "number") continue;
      this.address = udp.local;
      this.open();
      return true;
    }
    return false;
  }

  protected accept(version: Version, path: Path, first: Bytes): Connection {
    const made = Connection.server(this, this.settings, newHttp3(), version, path, first);
    const guest = new Guest(this.app, this, made);
    made.watcher = guest;
    this.guests.add(guest);
    return made;
  }

  get isServer(): boolean {
    return !this.isStopped;
  }

  get isClosing(): boolean {
    return this.isStopped;
  }

  protected tidyUp(): void {
    if (this.isStopped && !this.isDismissed) {
      this.isDismissed = true;
      for (const guest of [...this.guests]) guest.sendAway();
    }
    if (!this.isStopped || this.isReleased || this.connections.length > 0) return;
    this.isReleased = true;
    this.port.close();
    this.shut();
    this.app.left();
  }

  /** What has come by now is served, unless it is `isAbrupt`. */
  stop(isAbrupt: boolean): void {
    this.isStopped = true;
    if (isAbrupt) {
      for (const c of this.connections) c.abortNow(u64(Trouble.None));
      this.port.close();
    }
    this.pass();
  }
}

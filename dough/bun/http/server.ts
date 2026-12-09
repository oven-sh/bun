"use dough";
"use on demand";
import { Tls } from "../crypto/tls.ts";
import { Multiplexed } from "../http2/serving.ts";
import { PREFACE } from "../http2/outbound.ts";
import { Acceptor } from "../net/listener.ts";
import { Queue } from "../net/queue.ts";
import { Rest, RestInSocket } from "../net/rest.ts";
import { Room, Socket } from "../net/socket.ts";
import { ascii, mayBecome, spells, startsWith } from "./bytes.ts";
import { Chunks, writeChunk } from "./chunks.ts";
import { Address } from "../net/address.ts";
import { CONTENT_LENGTH, scanTrailers, TRANSFER_ENCODING } from "./node-head.ts";
import { Channel, Reply, writeLength, patienceAfterStop } from "./reply.ts";
import { Fault, heads, RequestHead } from "./request-head.ts";

const MOST_HELD_BACK = 131072;
const CRLF = ascii("\r\n");
const CONTINUE = ascii("HTTP/1.1 100 Continue\r\n\r\n");
const GREETING = ascii(PREFACE);
const CHUNKED = ascii("Transfer-Encoding: chunked\r\n");
const CLOSE = ascii("Connection: close\r\n");
const KEEP = ascii("Connection: keep-alive\r\n");
const ONLY_TWO = ascii("HTTP/1.1 505 HTTP Version Not Supported\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
const TOO_LARGE = ascii("HTTP/1.1 413 Payload Too Large\r\n");
const NOTHING = new Uint8Array(0);
const REFUSALS = ["", "", "400 Bad Request", "431 Request Header Fields Too Large", "505 HTTP Version Not Supported", "413 Payload Too Large"].map(text =>
  ascii("HTTP/1.1 " + text + "\r\nConnection: close\r\n\r\n"),
);
/** A body that comes in more slowly than so many bytes per second does not count as activity. */
const LEAST_RATE = 16384;
const MOST_PARKED = 524288;
/** So much is on its way before the other side has said a word about it. */
const FIRST_WINDOW = 8192;

export abstract class Connections extends Acceptor {
  abstract connectionCount(): int;
  /** There is one connection less. */
  abstract left(): void;
  /** How many it has closed. */
  abstract closeIdle(alsoLater: boolean): int;
  abstract closeAll(): void;
}

export abstract class App extends Connections implements Alone {
  /** In seconds */
  idleTimeout: u8 = 10;
  speaks1 = true;
  speaks2 = false;
  isStopping = false;
  private readonly connections = new Set<Connection | Multiplexed>();

  /** `bytes` are those of the head. */
  abstract serve(head: RequestHead, bytes: Uint8Array, reply: Own<Reply>): void;

  /** Whether it can be the server that a client asks for */
  isCalled(tls: Tls): boolean {
    return true;
  }

  connectionCount(): int {
    return this.connections.size;
  }

  accepted(socket: Socket): void {
    const connection = new Connection(this, socket);
    connection.timeout = this.idleTimeout;
    socket.peer = connection;
    socket.allowsHalfOpen = true;
    socket.hangUpClosesUnsent = true;
    socket.setTimeout(this.idleTimeout);
    this.connections.add(connection);
  }

  multiplex(connection: Connection, greeted: int): void {
    const next = new Multiplexed(this, connection.socket, greeted);
    connection.socket.peer = next;
    this.connections.add(next);
    this.connections.delete(connection);
  }

  forget(connection: Connection | Multiplexed): void {
    if (this.connections.delete(connection)) this.left();
  }

  closeIdle(alsoLater: boolean): int {
    let count = 0;
    this.isStopping ||= alsoLater;
    for (const c of [...this.connections].reverse()) if (c.closeIfIdle(alsoLater)) count++;
    return count;
  }

  closeAll(): void {
    for (const c of [...this.connections].reverse()) c.closeWithAll();
  }
}

function areHarmless(trailers: Uint8Array): boolean {
  let isFraming = false;
  const count = scanTrailers(trailers, false, (name, colon) => {
    isFraming ||= spells(trailers, name, colon, CONTENT_LENGTH) || spells(trailers, name, colon, TRANSFER_ENCODING);
  });
  return count > 0 && !isFraming;
}

const enum Reading {
  Head,
  Length,
  Chunks,
  Trailers,
  Tunnel,
  Nothing,
}

export class Connection extends Channel implements Alone {
  private isAncient = false;
  private isFirst = true;
  private hasServed = false;
  /** The client wants no other. */
  private isLast = false;
  private isOnly = false;
  /** As far as can be told */
  private hasGotAll = false;
  private hasStatus = false;
  private isStreamed = false;
  private endsByClosing = false;
  /** What has come behind a request that has not been answered yet */
  private parked: Queue | null = null;
  private isBodyHeld = false;
  private isCrowded = false;
  /** What the other side had taken when the kernel was last seen to have no room */
  private delivered: number = Infinity;
  private rest: Rest | null = null;
  private isAnswering = false;
  private isIdle = false;
  private isParsing = false;
  private closesWhenIdle = false;
  private reading: Reading = Reading.Head;
  private remaining: int = 0;
  private recentBytes = 0;
  private readonly partial = new Queue();
  private readonly chunks = new Chunks(true);

  constructor(
    private readonly app: App,
    readonly socket: Socket,
  ) {
    super();
  }

  get isPending(): boolean {
    return this.isAnswering && !this.socket.isClosed;
  }

  private get isMine(): boolean {
    return this.socket.peer === this && this.socket.canSend;
  }

  private get isInBodyOfUpgrade(): boolean {
    return this.socket.canSend && this.reading !== Reading.Head && this.reading < Reading.Tunnel;
  }

  asked(tls: Tls): boolean {
    if (!this.app.isCalled(tls)) this.socket.close();
    return true;
  }

  secured(tls: Tls): void {
    const { requestCert, rejectUnauthorized } = tls.context.options;
    if (requestCert && rejectUnauthorized && !tls.authorized) this.socket.close();
    else if (this.app.speaks2 && tls.alpnProtocol === "h2") this.app.multiplex(this, 0);
    else this.resetTimeout();
  }

  private resetTimeout(): void {
    this.socket.setTimeout(this.timeout);
    if (!this.socket.blocked) return;
    const delivered = this.timeout === 0 ? -1 : this.socket.delivered();
    this.delivered = delivered < 0 ? Infinity : delivered;
  }

  private refuse(fault: Fault): void {
    const socket = this.socket;
    socket.flush();
    const isCut = socket.tls !== null && ((this.isAnswering && this.hasStatus) || this.rest !== null || socket.out.length > 0);
    socket.send(REFUSALS[fault]);
    if (isCut) socket.closeRudely();
    else this.closeAfterLastByte();
  }

  private shutAndClose(): void {
    this.socket.shutDown();
    this.socket.close();
  }

  /** What the other side still sends must not make the kernel drop what it has not delivered. */
  private closeAfterLastByte(): void {
    const socket = this.socket;
    socket.flush();
    this.letGo();
    if (socket.isClosed) return;
    this.closes = true;
    this.isAnswering = false;
    this.reading = Reading.Nothing;
    const isSafe = this.hasGotAll && !this.isStreamed && socket.bytesWritten <= FIRST_WINDOW && !socket.paused;
    if (isSafe && ((socket.tls === null && this.isParsing) || !socket.hasUnread())) this.shutAndClose();
    else socket.linger();
  }

  private get isCutByClosing(): boolean {
    return this.endsByClosing && (this.isAnswering || this.socket.buffered > 0);
  }

  private closeUnfinished(): void {
    if (this.isCutByClosing) this.socket.reset();
    else this.socket.closeCurtly();
  }

  private closeIfDone(): void {
    const isDue = this.closes || (this.socket.sawEnd && this.parked === null) || (this.closesWhenIdle && this.isIdle);
    if (isDue && !this.isAnswering && this.socket.buffered === 0 && this.socket.canSend) this.closeAfterLastByte();
  }

  closeIfIdle(alsoLater: boolean): boolean {
    const socket = this.socket;
    if (this.isIdle) socket.flush();
    if (!this.isIdle || socket.buffered > 0) {
      if (alsoLater) this.closeWhenIdle();
      return false;
    }
    if (socket.tls === null) socket.close();
    else if (alsoLater) socket.closeAfterSending();
    else this.closeAfterLastByte();
    return true;
  }

  /** It gets to serve one more request at most. */
  private closeWhenIdle(): void {
    this.closesWhenIdle = true;
    if (this.parked !== null) return;
    if (this.isAnswering || this.isIdle) return void (this.closes = true);
    this.timeout = patienceAfterStop(this.timeout);
    if (this.socket.tls?.wasOpen !== false) this.resetTimeout();
  }

  isMidway(): boolean {
    return (this.socket.tls !== null && (this.isAnswering || this.socket.buffered > 0)) || this.isCutByClosing;
  }

  closeWithAll(): void {
    if (this.isMidway()) this.socket.reset();
    else this.socket.close();
  }

  private begin(head: RequestHead, bytes: Uint8Array, following: int): void {
    this.isAnswering = true;
    this.isIdle = this.hasDate = this.hasConnection = this.hasStatus = this.isStreamed = false;
    this.isLast = head.closes;
    this.closes = head.closes || head.isTunnel || this.closesWhenIdle;
    this.isOnly = head.closes && !head.isTunnel && !this.hasServed;
    this.hasGotAll = this.isOnly && !head.isChunked && following === head.contentLength;
    this.hasServed = true;
    this.isAncient = head.isAncient;
    this.remaining = head.contentLength;
    this.recentBytes = 0;
    this.reading = head.isTunnel ? Reading.Tunnel : head.isChunked ? Reading.Chunks : head.contentLength > 0 ? Reading.Length : this.afterBody;
    if (head.isChunked) this.chunks.reset();
    this.setTimeout(this.app.idleTimeout);
    this.app.serve(head, bytes, new Reply(this));
  }

  private get afterBody(): Reading {
    return this.isLast ? Reading.Nothing : Reading.Head;
  }

  /** How much of `bytes` it has used, or -1 if this is not HTTP/2 */
  private readGreeting(bytes: Uint8Array): int {
    const known = this.partial.length;
    this.partial.add(bytes.subarray(0, GREETING.length - known));
    if (startsWith(this.partial.waiting(), 0, GREETING)) {
      this.partial.clear();
      this.app.multiplex(this, GREETING.length);
      return GREETING.length - known;
    }
    if (mayBecome(this.partial.waiting(), 0, GREETING)) return bytes.length;
    const early = this.partial.take();
    this.isFirst = false;
    if (this.app.speaks1) return this.partial.add(early.subarray(0, known)), -1;
    this.socket.send(ONLY_TWO);
    this.shutAndClose();
    return bytes.length;
  }

  /** Where the head ends that begins at `at`. */
  private readHead(bytes: Uint8Array, at: usize): usize {
    if (this.isAnswering || this.parked !== null) {
      (this.parked ??= new Queue()).add(bytes.subarray(at));
      return bytes.length;
    }
    const head = new RequestHead();
    const most = heads.most;
    const known = this.partial.length;
    if (known > 0) this.partial.add(bytes.subarray(at, at + most + 1 - known));
    const fault = head.parse(known > 0 ? this.partial.waiting() : bytes.subarray(at), most);
    if (fault === Fault.None) {
      const end = at + head.length - known;
      if (known > 0) this.begin(head, this.partial.take().subarray(0, head.length), bytes.length - end);
      else this.begin(head, bytes.subarray(at, end), bytes.length - end);
      return end;
    }
    if (fault !== Fault.Short || known + bytes.length - at > most) this.refuse(fault === Fault.Short ? Fault.HeadTooLarge : fault);
    else if (known === 0) this.partial.add(bytes.subarray(at));
    return bytes.length;
  }

  private deliver(part: Uint8Array, isLast: boolean): void {
    const exchange = this.exchange;
    if (exchange === null) return;
    this.recentBytes += part.length;
    if (isLast || this.recentBytes >= LEAST_RATE * this.timeout) {
      this.resetTimeout();
      this.recentBytes = 0;
    }
    exchange.received(part, isLast);
  }

  private readChunks(bytes: Uint8Array, at: usize): usize {
    const next = this.chunks.next(bytes, at);
    if (this.chunks.hasFailed) {
      this.refuse(this.chunks.isTooLong ? Fault.ExtensionTooLarge : Fault.BadRequest);
      return bytes.length;
    }
    if (this.chunks.isWhole) this.reading = Reading.Trailers;
    if (this.chunks.dataEnd > 0) this.deliver(bytes.subarray(this.chunks.dataStart, this.chunks.dataEnd), false);
    return next;
  }

  /** They are kept where the beginning of a head is at other times. */
  private readTrailers(bytes: Uint8Array, at: usize): usize {
    const lf = bytes.indexOf(10, at), end = lf < 0 ? bytes.length : lf + 1;
    this.partial.add(bytes.subarray(at, end));
    const all = this.partial.waiting(), length = all.length, cr = all.lastIndexOf(13);
    const isBad = lf < 0 ? cr >= 0 && cr + 1 < length && all[cr + 1] !== 10 : length < 2 || all[length - 2] !== 13;
    const isOver = !isBad && lf >= 0 && (length === 2 || all[length - 3] === 10);
    if (length > heads.most || isBad || (isOver && length > 2 && !areHarmless(all))) {
      this.refuse(length > heads.most ? Fault.HeadTooLarge : Fault.BadRequest);
      return bytes.length;
    }
    if (!isOver) return end;
    this.partial.clear();
    this.reading = this.afterBody;
    this.deliver(NOTHING, true);
    return end;
  }

  private readLength(bytes: Uint8Array, at: usize): usize {
    const part = bytes.subarray(at, at + this.remaining);
    this.remaining -= part.length;
    if (this.remaining === 0) this.reading = this.afterBody;
    this.hasGotAll ||= this.isOnly && this.remaining === 0 && at + part.length === bytes.length;
    this.deliver(part, this.remaining === 0);
    return at + part.length;
  }

  private read(bytes: Uint8Array): usize {
    const wasTunnel = this.reading === Reading.Tunnel;
    let at = this.app.speaks2 && this.isFirst ? Math.max(this.readGreeting(bytes), 0) : 0;
    while (at < bytes.length && this.isMine && (this.isAnswering || !this.closes)) {
      if (this.reading === Reading.Head) at = this.readHead(bytes, at);
      else if (this.reading === Reading.Length) at = this.readLength(bytes, at);
      else if (this.reading === Reading.Chunks) at = this.readChunks(bytes, at);
      else if (this.reading === Reading.Trailers) at = this.readTrailers(bytes, at);
      else break;
    }
    if (wasTunnel && this.isMine) this.deliver(bytes, false);
    return this.isInBodyOfUpgrade ? bytes.length : at;
  }

  received(bytes: Uint8Array): void {
    const wasIdle = this.isIdle;
    this.isIdle = this.hasGotAll = false;
    this.isParsing = true;
    const at = this.read(bytes);
    const socket = this.socket;
    if (socket.out.length > 0) this.sendDraft();
    if (socket.peer !== this) {
      this.isParsing = false;
      if (at < bytes.length && socket.canSend) socket.peer.received(bytes.subarray(at));
      return;
    }
    if (wasIdle && !this.isAnswering && this.reading === Reading.Head && this.partial.length === 0) this.isIdle = true;
    if (this.parked !== null) this.mindParked(this.parked.length);
    this.closeIfDone();
    this.isParsing = false;
  }

  /** It reads on for a while, to hear if the client leaves. */
  private mindParked(size: int): void {
    if (size >= MOST_PARKED && this.isAnswering && this.rest === null) return this.closeUnfinished();
    if (size >= MOST_PARKED) this.hold(this.isBodyHeld, true);
    if (!this.isAnswering) this.socket.askForRoom();
  }

  private hold(isBodyHeld: boolean, isCrowded: boolean): void {
    const wasHeld = this.isBodyHeld || this.isCrowded;
    this.isBodyHeld = isBodyHeld;
    this.isCrowded = isCrowded;
    if (isBodyHeld || isCrowded) return this.socket.pause();
    this.socket.resume();
    if (wasHeld) this.resetTimeout();
  }

  private readParked(parked: Uint8Array): void {
    const socket = this.socket, hasEnded = socket.sawEnd;
    this.parked = null;
    this.hold(this.isBodyHeld, false);
    this.received(parked);
    if (this.isMine && this.closesWhenIdle) this.closeWhenIdle();
    if (hasEnded && !socket.isClosed) socket.peer.ended();
  }

  roomOffered(): Room | null {
    const offered = this.reading === Reading.Length && this.isMine ? (this.exchange?.roomForBody() ?? null) : null;
    return offered !== null && offered.room <= this.remaining ? offered : null;
  }

  filled(count: int): void {
    this.remaining -= count;
    this.recentBytes += count;
    this.isParsing = true;
    this.readLength(NOTHING, 0);
    if (this.socket.out.length > 0) this.socket.flush();
    if (this.socket.peer === this) this.closeIfDone();
    this.isParsing = false;
  }

  sentSome(error: int): void {
    if (error < 0 && this.socket.sawEnd) this.socket.closeCurtly();
    else this.resetTimeout();
  }

  drained(): void {
    if (this.rest !== null) this.pump();
    else if (this.isAnswering) this.exchange?.drained();
    else this.closeIfDone();
    if (!this.isMine) return;
    this.resetTimeout();
    if (this.parked !== null && !this.isAnswering && this.socket.buffered === 0) this.readParked(this.parked.take());
  }

  ended(): void {
    const socket = this.socket;
    if (this.isAnswering ? this.rest !== null : socket.buffered > 0) return;
    if (this.isCutByClosing) socket.reset();
    else if (this.isAnswering) socket.closeRudely();
    else socket.close();
  }

  timedOut(): void {
    const socket = this.socket;
    if (socket.blocked && socket.delivered() - this.delivered >= LEAST_RATE * this.timeout) return this.resetTimeout();
    this.exchange?.timedOut();
    if (!this.isMine) return;
    socket.flush();
    if (this.isAnswering || socket.buffered > 0) this.closeUnfinished();
    else socket.close();
  }

  private abort(): void {
    const exchange = this.exchange;
    this.exchange = null;
    exchange?.aborted();
  }

  private letGo(): void {
    this.app.forget(this);
    if (this.reading === Reading.Tunnel) this.exchange?.received(NOTHING, true);
    this.rest?.discard();
    this.rest = this.parked = null;
    this.partial.clear();
    this.isAnswering = false;
    this.abort();
  }

  closed(error: int): void {
    this.letGo();
  }

  setTimeout(seconds: u8): void {
    this.timeout = seconds;
    this.socket.setTimeout(seconds);
  }

  // ── for the reply ──

  draft(): View<Queue> {
    this.hasStatus = true;
    return this.socket.out;
  }

  pause(): void {
    if (this.isMine) this.hold(true, this.isCrowded);
  }

  resume(): void {
    if (this.isMine) this.hold(false, this.isCrowded);
  }

  get version(): 1 | 2 | 3 {
    return 1;
  }

  remoteAddress(): Address | null {
    return this.socket.remoteAddress();
  }

  sendWhatWaits(): void {
    if (this.socket.out.length > 0) this.socket.flush();
  }

  invite(isTooLarge: boolean): void {
    if (isTooLarge) this.closes = true;
    else this.socket.out.add(CONTINUE);
  }

  refuseBody(): void {
    this.isAnswering = false;
    this.closes = true;
    this.abort();
    if (this.socket.isClosed) return;
    if (this.hasStatus) return this.socket.reset();
    this.socket.out.add(TOO_LARGE);
    this.endBare();
  }

  flush(mayWait: boolean): void {
    if (mayWait) this.socket.flushSoon();
    else this.socket.flush();
  }

  private sendDraft(): void {
    if (this.closes && !this.isAnswering && this.socket.peer === this) this.socket.flushLast();
    else this.socket.flush();
  }

  /** What a script has made is sent at once, because the script may go on for long. The others can wait for the end of what has been read. */
  private finish(): void {
    const exchange = this.exchange;
    this.exchange = null;
    this.isAnswering = false;
    this.isIdle = this.parked === null;
    if (exchange !== null || !this.isParsing) this.sendDraft();
    this.resetTimeout();
    if (!this.isIdle) this.socket.askForRoom();
    if (!this.isParsing) this.closeIfDone();
    exchange?.finished();
  }

  private pump(): void {
    const left = this.rest?.send(this.socket) ?? 0;
    if (left > 0) return this.resetTimeout();
    if (left < 0) return this.reset();
    this.closes ||= this.rest?.isShort === true;
    this.rest?.discard();
    this.rest = null;
    this.finish();
  }

  /** A client that is not told keeps the connection for its next request. */
  private tellIfClosing(): void {
    if (this.closes && !this.hasConnection) this.socket.out.add(CLOSE);
  }

  sendRest(rest: Rest): void {
    const first = new Queue();
    if (rest.left > 0 && rest.left <= first.spare) {
      first.wrote(Math.max(rest.copyTo(first.room(rest.left)), 0));
      this.closes ||= rest.left > 0;
    }
    this.tellIfClosing();
    this.socket.out.add(CRLF);
    this.socket.out.add(first.waiting());
    first.clear();
    this.rest = rest;
    if (this.socket.isClosed) this.reset();
    else this.pump();
  }

  sendWhole(body: Uint8Array): usize {
    const socket = this.socket;
    this.mark();
    this.tellIfClosing();
    if (this.hasNoBody) {
      socket.out.add(CRLF);
      return body.length;
    }
    writeLength(socket.out, body.length);
    if (body.length > socket.out.spare || socket.blocked) return socket.canSend ? Math.max(socket.send(body), 0) : body.length;
    socket.out.add(body);
    return body.length;
  }

  conclude(rest: Rest | null): void {
    if (rest === null && this.rest === null) return this.finish();
    this.rest ??= rest;
    this.resetTimeout();
  }

  endBare(): void {
    this.mark();
    this.tellIfClosing();
    this.socket.out.add(CRLF);
    this.finish();
  }

  endWithoutLength(isOfStream: boolean): void {
    if (!isOfStream && !this.closes && !this.hasConnection) this.socket.out.add(KEEP);
    this.mark();
    if (isOfStream && !this.isAncient) this.socket.out.add(CHUNKED);
    this.closes ||= isOfStream && this.isAncient;
    this.endBare();
  }

  beginChunks(): void {
    this.isStreamed = true;
    this.endsByClosing = this.isAncient;
    if (this.endsByClosing) this.socket.resetIfCutOff(true);
    this.closes ||= this.isAncient;
    if (!this.isAncient) this.socket.out.add(CHUNKED);
    this.tellIfClosing();
    this.socket.out.add(CRLF);
  }

  private writeChunk(bytes: Uint8Array, isLast: boolean, sends: boolean): void {
    using cork = this.socket.cork();
    if (!sends) cork.postpone();
    if (this.isAncient) return cork.add(bytes);
    writeChunk(cork, bytes, isLast);
  }

  addChunk(bytes: Uint8Array, isLast: boolean, sends: boolean): boolean {
    this.writeChunk(bytes, isLast, sends);
    if (isLast && bytes.length > 0 && this.socket.blocked) this.rest = new RestInSocket();
    this.resetTimeout();
    return !this.socket.blocked;
  }

  reset(): void {
    if (!this.isAnswering) return;
    const exchange = this.exchange;
    this.exchange = null;
    this.socket.reset();
    exchange?.finished();
  }

  close(): void {
    if (this.isAnswering) this.socket.close();
  }

  handOver(): Socket | null {
    if (this.socket.out.length > MOST_HELD_BACK && this.socket.flushOrFail() !== 0) return this.reset(), null;
    if (this.parked !== null) this.socket.pause();
    if (this.parked !== null) this.socket.handBack(this.parked.take());
    this.exchange = this.parked = null;
    this.hold(false, false);
    this.app.forget(this);
    return this.socket;
  }
}

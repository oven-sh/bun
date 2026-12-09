"use dough";
"use on demand";
import type { Errno } from "dough";
import { Tls } from "../crypto/tls.ts";
import { Session } from "../http2/asking.ts";
import { askOverQuic } from "../http3/asking.ts";
import { Address } from "../net/address.ts";
import { currentOwner, loop, openFor, Ready, soon, Task } from "../net/poller.ts";
import type { Owner } from "../net/poller.ts";
import { Bytes, Queue } from "../net/queue.ts";
import { LongRequest, Rest } from "../net/rest.ts";
import { Err, Peer, Room, Socket, tunnels } from "../net/socket.ts";
import { unpackingOf } from "./unpacking.ts";
import type { Unpacking } from "./unpacking.ts";
import { Is, startsWith } from "./bytes.ts";
import { Chunks, LAST_CHUNK, writeChunk } from "./chunks.ts";
import { Lane } from "./lane.ts";
import { Family, Offer, Place, Pool } from "./pool.ts";
import { Method, METHODS } from "./request-head.ts";
import { Coding, Flaw, ResponseHead } from "./response-head.ts";

const NOTHING = new Uint8Array(0);
const NO_BODY = new Bytes(new Uint8Array(0));
const MOST_HEAD_BYTES = 1048576;
const MOST_UNPACKED = 1048576;
const MOST_IN_A_TURN = 4 * MOST_UNPACKED;
const MOST_RETRIES = 5;
const MOST_SKIPPED = 262144;
/** Of all long requests together, so that timers do not have to wait for them */
const sentInTurn = { turn: 0 as number, bytes: 0 as number };

/** It is only told, and calls nothing back. */
export abstract class Onlooker {
  abstract connecting(): void;
  abstract sentHead(remote: Address | null, local: Address | null, version: 1 | 2 | 3): void;
  abstract sent(bytes: Uint8Array): void;
  abstract sentAll(isAsDeclared: boolean): void;
  /** Of the body, as it is before it is unpacked */
  abstract received(bytes: Uint8Array): void;
}

export class Question {
  onlooker: Onlooker | null = null;
  /** Null if it is written bit by bit */
  body: Bytes | null = null;
  /** What is sent in the place of `body`, which is empty. It is asked for at every attempt. */
  file: (() => Rest) | null = null;
  follows = false;
  refusesRedirects = false;
  isChunked = false;
  wantsUpgrade = false;
  keepsAlive = true;
  /** A packed body that lacks its end is all right. */
  takesUnfinished = true;
  unpacks = true;
  /** In seconds. 0: never */
  timeout: u32 = 300;
  usualTimeout: u32 = 300;

  constructor(
    readonly method: int,
    readonly head: Bytes,
  ) {}
}

export abstract class Caller {
  /** Whether to go on with this peer */
  trusts(tls: Tls, isProxy: boolean): boolean {
    return true;
  }
  /** More of the body of the request can be written. */
  hasRoom(): void {}
  abstract gotHead(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void;
  abstract gotBody(bytes: Uint8Array, isLast: boolean): void;
  gotUnpacked(bytes: Own<Uint8Array>, isLast: boolean): void {
    this.gotBody(bytes, isLast);
  }
  /** All that is left is to unpack what has come. */
  isThrough(): void {}
  /** If nobody does, other requests do not wait for its end. */
  get readsBody(): boolean {
    return true;
  }
  roomForBody(): Room | null {
    return null;
  }
  /** `message` is empty if the code says it all. */
  abstract failed(code: string, error: int, message: string): void;
  abstract refusedByProxy(head: ResponseHead, bytes: Uint8Array): void;
}

const enum Reading {
  TunnelHead,
  Head,
  Length,
  Chunks,
  UntilEnd,
  Frames,
  Nothing,
}

/** `error` is 0 if it is only to go on. */
class Later extends Task {
  constructor(
    private readonly call: Call,
    private readonly error: int,
  ) {
    super();
  }

  run(): void {
    this.call.later(this.error);
  }
}

class Reconsidering extends Task {
  constructor(private readonly call: Call) {
    super();
  }

  run(): void {
    this.call.reconsider();
  }
}

class Skipping extends Task {
  constructor(private readonly call: Call) {
    super();
  }

  run(): void {
    this.call.endSkipping();
  }

  dropped(): void {
    this.call.abort();
  }
}

class Failing extends Task {
  constructor(
    private readonly call: Call,
    private readonly code: string,
  ) {
    super();
  }

  run(): void {
    this.call.fail(this.code, 0);
  }
}

const QUERY = METHODS.indexOf("QUERY");
let active = 0;
export const limits = { mostActive: 256 };
const waiting: Call[] = [];

/** One request, and the response to it */
export class Call extends Peer implements Alone {
  readonly owner: Owner | null = currentOwner();
  private socket: Socket | null = null;
  /** In place of the socket */
  stream: Lane | null = null;
  parkedAt: Session | null = null;
  private followers: Call[] = [];
  private offer: Offer;
  private retries = 0;
  /** Why it is being tried again over QUIC */
  formerFailure = "";
  private isActive = false;
  private family: Family | null = null;
  private hasAskedWhoReads = false;
  private mayRetry = false;
  private hasSentHead = false;
  private hasSentAll = false;
  private isPaused = false;
  private isUnpacking = false;
  private isDamaged = false;
  private goesOnLater = false;
  private isReading = false;
  private wasCutShort = false;
  /** What is to be sent once the other side has agreed to upgrade */
  private held: Queue | null = null;
  private isEndHeld = false;
  private keepsAlive = true;
  private goodFor: number = Infinity;
  private rest: Rest | null = null;
  private reading: Reading = Reading.Head;
  private remaining: int = 0;
  private head = new ResponseHead();
  private unpacker: Unpacking | null = null;
  private readonly partial = new Queue();
  private readonly chunks = new Chunks(false);

  constructor(
    private caller: Caller | null,
    private readonly place: Place,
    readonly question: Question,
    private readonly pool: Pool,
  ) {
    super();
    this.offer = place.offer;
  }

  /** The caller is not told anything before this returns. */
  start(): void {
    if (active >= limits.mostActive) return void waiting.push(this);
    active++;
    this.isActive = true;
    if (this.place.family !== "") this.family = this.pool.join(this.place.family);
    this.connect();
  }

  private part(): void {
    const family = this.family;
    this.family = null;
    if (family !== null) this.pool.part(family);
  }

  connect(): void {
    const { offer, pool } = this,
      key = this.place.key;
    if (this.place.unusable !== "") return this.failLater(this.place.unusable);
    if (offer === Offer.Three) return askOverQuic(this, this.place, pool);
    if (offer === Offer.One) return this.attempt(this.question.keepsAlive ? pool.take(key) : null);
    const session = pool.sessionFor(key, this.question.keepsAlive);
    if (session !== null) return session.adopt(this);
    if (this.place.tls === null) return this.failLater("HTTP2Unsupported");
    const leader = pool.leaders.get(key);
    if (leader !== undefined) return void leader.followers.push(this);
    const reused = this.question.keepsAlive && offer === Offer.Either ? pool.take(key) : null;
    this.attempt(reused);
    if (reused === null && this.socket !== null) pool.leaders.set(key, this);
  }

  /** Those of its followers that are still there */
  private stepDown(): Call[] {
    if (this.pool.leaders.get(this.place.key) === this) this.pool.leaders.delete(this.place.key);
    return this.followers.splice(0).filter(call => call.caller !== null);
  }

  private agreed(socket: Socket, tls: Tls): void {
    const followers = this.stepDown();
    if (tls.alpnProtocol === "h2") {
      const session = new Session(socket, this.place.key, this.pool, this.question.usualTimeout);
      this.socket = null;
      socket.giveTo(this.pool.owner);
      session.family = this.family;
      this.pool.sessions.push(session);
      for (const call of followers) session.park(call);
      return session.attach(this);
    }
    for (const call of [...followers, this]) if (call.offer === Offer.Two) call.failLater("HTTP2Unsupported");
    for (const call of followers.filter(each => each.offer === Offer.Either)) {
      call.offer = Offer.One;
      call.connect();
    }
    if (this.offer !== Offer.Two) this.startAsking(socket);
  }

  private attempt(reused: Socket | null): void {
    if (reused === null) this.question.onlooker?.connecting();
    const socket = reused ?? openFor<Socket | Errno>(this.owner, () => this.place.connect());
    if (typeof socket === "number") return soon(new Later(this, socket), this.owner);
    socket.giveTo(this.owner);
    this.socket = socket;
    this.mayRetry = reused !== null;
    this.hasSentHead = this.hasSentAll = false;
    this.reading = Reading.Head;
    this.head = new ResponseHead();
    this.partial.clear();
    socket.peer = this;
    socket.setTimeout(this.question.timeout);
    if (reused === null) return;
    this.ask(socket);
    if (this.question.body === null) socket.askForRoom();
  }

  private ask(socket: Socket): void {
    const body = this.question.body;
    this.hasSentHead = true;
    if (this.question.onlooker !== null) this.showHead(socket.remoteAddress(), socket.localAddress(), 1);
    using cork = socket.cork();
    cork.add(this.question.head.bytes);
    if (body === null) return void (this.held = this.question.wantsUpgrade ? new Queue() : null);
    if (body.bytes.length > socket.out.spare || this.question.file !== null) {
      this.rest?.discard();
      this.rest = this.question.file?.() ?? new LongRequest(body, 0);
      return this.pump(socket);
    }
    cork.add(body.bytes);
    this.hasSentAll = true;
    this.question.onlooker?.sentAll(false);
  }

  showHead(remote: Address | null, local: Address | null, version: 1 | 2 | 3): void {
    const { body, onlooker } = this.question;
    onlooker?.sentHead(remote, local, version);
    if (body !== null) onlooker?.sent(body.bytes);
    if (body !== null && version !== 1) onlooker?.sentAll(false);
  }

  private pump(socket: Socket): void {
    if (this.rest === null) return;
    if (sentInTurn.turn !== loop.turns) [sentInTurn.turn, sentInTurn.bytes] = [loop.turns, 0];
    if (sentInTurn.bytes > MOST_UNPACKED) return socket.askForRoom();
    const before = socket.bytesWritten, left = this.rest.send(socket);
    sentInTurn.bytes += socket.bytesWritten - before;
    if (left !== 0) return this.sentSome(left);
    if (this.rest.isShort) return this.failLater("RequestBodyLengthMismatch");
    this.rest.discard();
    this.rest = null;
    this.hasSentAll = true;
    this.question.onlooker?.sentAll(false);
  }

  get speaksFirst(): boolean {
    return true;
  }

  opened(): void {
    const socket = this.socket;
    const tunnel = this.place.tunnel;
    if (socket === null) return;
    socket.setTimeout(this.question.timeout);
    if (this.question.keepsAlive) this.place.watch(socket);
    if (tunnel === null) return this.secureOrAsk(socket, NOTHING);
    this.reading = Reading.TunnelHead;
    this.place.dig(socket, tunnel);
  }

  private secureOrAsk(socket: Socket, early: Uint8Array): void {
    const context = this.place.tls;
    if (context !== null) socket.secure(this.place.greet(context), early);
    else this.startAsking(socket);
  }

  private startAsking(socket: Socket): void {
    this.ask(socket);
    if (this.question.body === null) this.caller?.hasRoom();
  }

  secured(tls: Tls): void {
    const isProxy = this.reading === Reading.TunnelHead;
    if (this.caller?.trusts(tls, isProxy) !== true) return this.abort();
    const socket = this.socket;
    const tunnel = this.place.tunnel;
    if (socket === null) return;
    if (isProxy && tunnel !== null) return this.place.dig(socket, tunnel);
    if (this.place.offer !== Offer.One) this.agreed(socket, tls);
    else this.startAsking(socket);
  }

  sentSome(error: int): void {
    if (error === Err.BrokenPipe && this.socket?.tls === null) this.socket.stopSending();
  }

  drained(): void {
    const socket = this.socket;
    if (socket === null || !this.hasSentHead) return;
    if (!this.hasSentAll || this.reading !== Reading.Head) socket.setTimeout(this.isPaused ? 0 : this.question.timeout);
    if (this.rest !== null) return this.pump(socket);
    if (!this.hasSentAll && this.held === null) this.caller?.hasRoom();
  }

  /** Our end would wait behind what is not read any more. */
  ended(): void {
    if (!this.hasSentAll || this.socket?.buffered !== 0) this.socket?.reset();
  }

  /** Of the body of the request. Whether there is room for more. */
  write(bytes: Uint8Array): boolean {
    "use no js";
    const { socket, stream } = this;
    if (socket === null) return stream?.write(bytes) ?? false;
    if (this.held !== null) return this.held.add(bytes), false;
    using cork = socket.cork();
    if (this.question.isChunked) writeChunk(cork, bytes);
    else cork.add(bytes);
    return socket.canSend && socket.buffered < 65536;
  }

  /** `hasRoom` is called, even though nothing waits. */
  askForRoom(): void {
    this.socket?.askForRoom();
    this.stream?.askForRoom();
  }

  hasRoom(): void {
    this.caller?.hasRoom();
  }

  endBody(): void {
    const { socket, stream } = this;
    this.question.onlooker?.sentAll(false);
    if (socket === null) return stream?.endBody();
    if (this.held !== null) return void (this.isEndHeld = true);
    this.hasSentAll = true;
    if (this.question.wantsUpgrade) return socket.shutDown();
    using cork = socket.cork();
    if (this.question.isChunked) cork.add(LAST_CHUNK);
  }

  private sendHeld(socket: Socket): void {
    const held = this.held?.take();
    if (held === undefined) return;
    this.held = null;
    this.write(held);
    this.hasSentAll = this.isEndHeld;
    if (this.isEndHeld) socket.shutDown();
    else socket.askForRoom();
  }

  // ── the end ──

  private makeWay(): void {
    if (!this.isActive) return;
    this.isActive = false;
    if (--active < limits.mostActive) waiting.shift()?.start();
  }

  /** It does not wait to get its place back: it is under way. */
  reconsider(): void {
    if (this.caller === null || this.reading <= Reading.Head) return;
    if (!this.caller.readsBody) return this.makeWay();
    if (this.isActive) return;
    this.isActive = true;
    active++;
    if (this.reading === Reading.Nothing) this.unpackLater();
  }

  /** When scripts have seen the response */
  private askWhoReads(): void {
    if (this.hasAskedWhoReads || this.reading <= Reading.Head || this.reading === Reading.Nothing) return;
    this.hasAskedWhoReads = true;
    soon(new Reconsidering(this), this.owner);
  }

  private release(): void {
    const socket = this.socket;
    this.rest?.discard();
    this.socket = this.rest = null;
    this.reading = Reading.Nothing;
    if (socket !== null && this.keepsAlive && this.hasSentAll && socket.canSend && socket.buffered === 0) this.pool.put(socket, this.place, this.family, this.goodFor);
    else socket?.close();
    this.stream?.drop(true);
    this.part();
    if (this.unpacker === null) return this.makeWay();
    this.question.body &&= NO_BODY;
    this.unpackLater();
  }

  /** The caller is not told anything any more. */
  abort(): void {
    const { stream, parkedAt } = this;
    this.leave();
    if (stream !== null) stream.wasGivenUp();
    else parkedAt?.gaveUp(this, 0);
  }

  /** Nor is it now. If the rest of the body has come already, the connection is good for another call. */
  skipRest(): void {
    const isShort = this.reading === Reading.Chunks || (this.reading === Reading.Length && this.remaining <= MOST_SKIPPED);
    if (!isShort || !this.keepsAlive || !this.hasSentAll) return this.abort();
    this.caller = this.unpacker = null;
    this.resume();
    if (!this.isReading) this.socket?.ready(Ready.ToRead);
    if (this.socket !== null) soon(new Skipping(this), this.owner);
  }

  endSkipping(): void {
    this.socket?.ready(Ready.ToRead);
    if (this.socket !== null) this.abort();
  }

  private leave(): void {
    const socket = this.socket;
    this.rest?.discard();
    this.caller = this.socket = this.unpacker = this.rest = this.parkedAt = null;
    this.reading = Reading.Nothing;
    socket?.reset();
    this.stream?.drop(false);
    this.part();
    for (const call of this.stepDown()) call.connect();
    if (!this.isActive && waiting.includes(this)) waiting.splice(waiting.indexOf(this), 1);
    this.makeWay();
  }

  fail(code: string, error: int, message: string = ""): void {
    const caller = this.caller;
    this.leave();
    caller?.failed(code, error, message);
  }

  failLater(code: string): void {
    soon(new Failing(this, code), this.owner);
  }

  /** The server has not looked at it. */
  tryAgain(most: int = MOST_RETRIES): boolean {
    if (this.retries++ >= most) return false;
    this.stream?.drop(false);
    this.connect();
    return true;
  }

  get isIdempotent(): boolean {
    const m = this.question.method;
    return (m !== Method.Post && m !== Method.Patch && m !== Method.Connect && m <= Method.Trace) || m === QUERY;
  }

  get canDoWithOne(): boolean {
    return this.offer === Offer.Either && this.question.body !== null;
  }

  private get canRetry(): boolean {
    return this.mayRetry && this.question.body !== null && this.reading === Reading.Head && this.isIdempotent;
  }

  closed(error: int): void {
    const socket = this.socket;
    if (socket === null) return;
    this.socket = null;
    if (!this.hasSentHead && this.reading === Reading.Head && socket.tls === null) return this.fail("ConnectionRefused", error);
    if (this.canRetry) return this.attempt(null);
    if (error === Err.Protocol) return this.fail("TLSHandshakeFailed", 0);
    const isWhole = this.reading === Reading.UntilEnd || (this.reading === Reading.Chunks && this.chunks.isWhole);
    if (!isWhole) return this.fail("ConnectionClosed", 0);
    this.wasCutShort = this.reading === Reading.Chunks || error !== 0 || !this.hasSentAll;
    this.release();
    this.body(NOTHING);
  }

  timedOut(): void {
    this.fail("Timeout", 0);
  }

  // ── the response ──

  pause(): void {
    this.isPaused = true;
    this.socket?.pause();
    this.socket?.setTimeout(0);
    this.stream?.setPaused(true);
  }

  private unpackLater(): void {
    if (!this.goesOnLater) soon(new Later(this, 0), this.owner);
    this.goesOnLater = true;
  }

  resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.socket?.resume();
    this.socket?.setTimeout(this.question.timeout);
    if (this.unpacker !== null) this.unpackLater();
    else this.stream?.setPaused(false);
  }

  later(error: int): void {
    if (error !== 0) return this.fail("FailedToOpenSocket", error);
    this.goesOnLater = false;
    this.unpack();
    if (this.reading !== Reading.Nothing || this.goesOnLater) return;
    this.makeWay();
    this.caller?.isThrough();
  }

  private unpack(): void {
    if (this.isUnpacking) return;
    this.isUnpacking = true;
    let room = MOST_IN_A_TURN;
    for (let unpacker = this.unpacker, hasMore = true; unpacker !== null && hasMore && !this.isPaused; unpacker = this.unpacker) {
      if (room <= 0) {
        this.unpackLater();
        break;
      }
      let out: Uint8Array | null = null;
      let trouble = unpacker.trouble;
      unpacker.hasAll = this.reading === Reading.Nothing;
      try {
        out = unpacker.next(MOST_UNPACKED);
      } catch {
        trouble = "OutOfMemory";
      }
      hasMore = unpacker.hasMore;
      room -= out?.length ?? 0;
      const isLast = !hasMore && this.reading === Reading.Nothing;
      const isUnfinished = isLast && !unpacker.isDone && unpacker.hasBegun;
      if (unpacker.hasGap) this.fail("OutOfMemory", 0);
      else if (out === null || (isUnfinished && !this.question.takesUnfinished)) this.failToUnpack(trouble);
      else if (isUnfinished && this.wasCutShort) this.fail("ConnectionClosed", 0);
      else if (isLast || out.length > 0) this.whoGets(isLast)?.gotUnpacked(out, isLast);
    }
    this.isUnpacking = false;
    if (!this.isPaused && room > 0 && this.stream?.isPaused === true) this.stream.setPaused(false);
  }

  private failToUnpack(trouble: string): void {
    console.error("Decompression error: " + trouble);
    this.isDamaged = true;
    this.fail(trouble, 0);
  }

  private whoGets(isLast: boolean): Caller | null {
    const caller = this.caller;
    if (isLast) this.caller = this.unpacker = null;
    return caller;
  }

  private deliver(bytes: Uint8Array, isLast: boolean): void {
    this.whoGets(isLast)?.gotBody(bytes, isLast);
  }

  private body(part: Uint8Array): void {
    this.question.onlooker?.received(part);
    const unpacker = this.unpacker;
    if (unpacker === null) return this.deliver(part, this.reading === Reading.Nothing);
    unpacker.add(part);
    if (!this.isReading) this.unpack();
  }

  private begin(socket: Socket, bytes: Uint8Array, isAll: boolean): void {
    const head = this.head;
    this.head = new ResponseHead();
    const method = this.question.method;
    const status = head.status;
    const allowsBody = method !== Method.Head;
    const isUpgraded = status === 101;
    if (isUpgraded && !this.question.wantsUpgrade) return this.fail("UnrequestedUpgrade", 0);
    if (head.hasOtherLength && allowsBody) return this.fail("InvalidContentLength", 0);
    const isEmpty = status < 200 || status === 204 || status === 304;
    const isAmbiguous = head.hasTransferEncoding && allowsBody && (isEmpty || head.contentLength >= 0 || head.isAncient);
    const isDelimited = isEmpty || head.contentLength >= 0 || head.isChunked || (!allowsBody && head.keepsAlive);
    this.keepsAlive = this.question.keepsAlive && !head.closes && (head.keepsAlive || !head.isAncient) && isDelimited && !isAmbiguous && !isUpgraded;
    this.keepsAlive &&= !(status === 204 && head.contentLength > 0 && allowsBody) && status !== 407 && method !== Method.Connect && method !== Method.Trace;
    const keepsMethod = status === 307 || status === 308 || ((status === 301 || status === 302) && method !== Method.Post);
    const isRedirect = status === 307 || status === 308 || (status >= 301 && status <= 303), isFollowed = isRedirect && this.question.follows && head.locationStart < head.locationEnd;
    this.keepsAlive &&= head.patience !== 0 && !(isRedirect && this.question.refusesRedirects) && !(isFollowed && (socket.isTunnel || (keepsMethod && !this.isIdempotent)));
    if (head.patience > 0) this.goodFor = Math.max(head.patience * 1000 - 2000, head.patience * 500);
    socket.setTimeout(this.question.timeout);
    if (isUpgraded) this.sendHeld(socket);
    const hasBody = isUpgraded || (allowsBody && !isEmpty && (head.isChunked || head.contentLength !== 0));
    this.remaining = head.contentLength;
    this.reading = isUpgraded ? Reading.UntilEnd : head.isChunked ? Reading.Chunks : head.contentLength < 0 ? Reading.UntilEnd : Reading.Length;
    if (hasBody && this.question.unpacks && head.coding >= Coding.Gzip) this.unpacker = unpackingOf(head.coding);
    const caller = this.caller;
    if (!hasBody) {
      this.keepsAlive &&= isAll;
      this.caller = null;
      this.release();
    }
    caller?.gotHead(head, bytes, hasBody);
  }

  private named(failure: string): string {
    return "HTTP" + (this.stream?.version ?? 2) + failure;
  }

  /** `known` bytes of the body have come with it. */
  gotHead(bytes: Uint8Array, known: int, isLast: boolean): void {
    const head = new ResponseHead();
    head.mostFields = 65535;
    head.content = Is.Relaxed;
    const flaw = head.parse(bytes),
      method = this.question.method;
    const isEmpty = method === Method.Head || head.status === 204 || head.status === 304 || (head.contentLength === 0 && known === 0);
    if (flaw !== Flaw.None || (head.hasOtherLength && !isEmpty)) return this.fail(flaw === Flaw.Malformed ? this.named("ProtocolError") : "InvalidContentLength", 0);
    if (isEmpty ? known > 0 : isLast && head.contentLength >= 0 && head.contentLength !== known) return this.fail(this.named("ContentLengthMismatch"), 0);
    const hasBody = !isEmpty && (known > 0 || !isLast),
      caller = this.caller;
    this.remaining = head.contentLength < 0 ? Number.MAX_SAFE_INTEGER : head.contentLength;
    this.reading = head.contentLength < 0 ? Reading.UntilEnd : Reading.Frames;
    if (hasBody && this.question.unpacks && head.coding >= Coding.Gzip) this.unpacker = unpackingOf(head.coding);
    if (!hasBody) {
      this.caller = null;
      this.release();
    }
    caller?.gotHead(head, bytes, hasBody);
    if (!isLast) this.askWhoReads();
  }

  gotData(bytes: Uint8Array, isLast: boolean): void {
    this.remaining -= bytes.length;
    if (this.remaining < 0 || (isLast && this.remaining > 0 && this.reading === Reading.Frames)) return this.fail(this.named("ContentLengthMismatch"), 0);
    if (isLast || this.remaining === 0) this.release();
    this.body(bytes);
  }

  private tunnelOpened(socket: Socket, bytes: Uint8Array, early: Uint8Array): void {
    const head = this.head;
    this.head = new ResponseHead();
    this.reading = Reading.Head;
    socket.isTunnel = head.status >= 200 && head.status < 300;
    if (socket.isTunnel) return tunnels.live++, this.secureOrAsk(socket, early);
    if (head.hasOtherLength && this.question.method !== Method.Head) return this.fail("InvalidContentLength", 0);
    const caller = this.caller;
    this.abort();
    caller?.refusedByProxy(head, bytes);
  }

  private readHead(socket: Socket, bytes: Uint8Array, from: usize): usize {
    const known = this.partial.length;
    let at = from;
    if (this.mayRetry && known === 0) while (at < bytes.length && (bytes[at] === 48 || bytes[at] === 13 || bytes[at] === 10)) at++;
    if (known > 0) this.partial.add(bytes.subarray(at, at + MOST_HEAD_BYTES - known));
    const flaw = this.head.parse(known > 0 ? this.partial.waiting() : bytes.subarray(at, at + MOST_HEAD_BYTES));
    const size = known + bytes.length - at;
    if (flaw === Flaw.Short || (flaw === Flaw.Malformed && size < 16 && this.canRetry)) {
      if (size > MOST_HEAD_BYTES) this.fail("ResponseHeadersTooLarge", 0);
      else if (known === 0) this.partial.add(bytes.subarray(at));
      return bytes.length;
    }
    if (flaw === Flaw.TooLarge) return this.fail("ResponseHeadersTooLarge", 0), bytes.length;
    const status = this.head.status;
    const end = at + this.head.length - known;
    if (flaw !== Flaw.Malformed && status < 200 && status !== 101) {
      this.partial.clear();
      this.head = new ResponseHead();
      return end;
    }
    const isOfProxy = this.reading === Reading.TunnelHead;
    if (flaw !== Flaw.None && !(isOfProxy && flaw !== Flaw.Malformed && status >= 200 && status < 300)) {
      const ofFraming = flaw === Flaw.BadLength ? "InvalidContentLength" : "UnsupportedTransferEncoding";
      this.fail(flaw === Flaw.Malformed ? "Malformed_HTTP_Response" : status === 101 && !isOfProxy && !this.question.wantsUpgrade ? "UnrequestedUpgrade" : ofFraming, 0);
      return bytes.length;
    }
    const joined = this.partial.take();
    const all = known > 0 ? joined.subarray(0, this.head.length) : bytes.subarray(at, end);
    if (this.reading === Reading.Head) {
      this.begin(socket, all, end === bytes.length);
      return end;
    }
    this.tunnelOpened(socket, all, bytes.subarray(end));
    return this.place.tls === null ? end : bytes.length;
  }

  private readChunks(bytes: Uint8Array, at: usize): usize {
    const next = this.chunks.next(bytes, at);
    const isDone = this.chunks.isDone;
    if (isDone) {
      this.keepsAlive &&= next === bytes.length || (bytes.length - next === LAST_CHUNK.length && startsWith(bytes, next, LAST_CHUNK));
      this.release();
    }
    if (this.chunks.hasFailed) this.fail("InvalidHTTPResponse", 0);
    else if (isDone || this.chunks.dataEnd > 0) this.body(bytes.subarray(this.chunks.dataStart, this.chunks.dataEnd));
    return next;
  }

  private readLength(bytes: Uint8Array, at: usize): usize {
    const part = bytes.subarray(at, at + this.remaining);
    this.remaining -= part.length;
    if (this.remaining === 0) {
      this.keepsAlive &&= at + part.length === bytes.length;
      this.release();
    }
    this.body(part);
    return at + part.length;
  }

  roomOffered(): Room | null {
    const offered = this.reading === Reading.Length && this.unpacker === null ? (this.caller?.roomForBody() ?? null) : null;
    return offered !== null && offered.room <= this.remaining ? offered : null;
  }

  filled(count: int): void {
    this.socket?.setTimeout(this.question.timeout);
    this.remaining -= count;
    this.readLength(NOTHING, 0);
  }

  received(bytes: Uint8Array): void {
    if (!this.isPaused && this.reading > Reading.Head) this.socket?.setTimeout(this.question.timeout);
    const from = this.socket;
    let at = 0;
    this.isReading = true;
    for (let socket = from; socket !== null && at < bytes.length; socket = this.socket) {
      if (this.reading <= Reading.Head) at = this.readHead(socket, bytes, at);
      else if (this.reading === Reading.Length) at = this.readLength(bytes, at);
      else if (this.reading === Reading.Chunks) at = this.readChunks(bytes, at);
      else break;
    }
    if (this.reading === Reading.UntilEnd && at < bytes.length) this.body(bytes.subarray(at));
    this.isReading = false;
    this.unpack();
    if (this.isDamaged) this.pool.drop(from);
    this.askWhoReads();
  }
}

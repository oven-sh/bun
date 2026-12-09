"use dough";
"use on demand";
// `Bun.serve` over HTTP/2. To whoever answers it, a request looks like one of HTTP/1.1.
import { brief, latin1 } from "dough";
import { ascii, sameBytes } from "../http/bytes.ts";
import { scanFields } from "../http/fields.ts";
import { Fault, heads, METHODS, RequestHead } from "../http/request-head.ts";
import { httpDate, statusLine } from "../http/status.ts";
import { Channel, patienceAfterStop, Reply, writeLength } from "../http/reply.ts";
import type { App } from "../http/server.ts";
import { Address } from "../net/address.ts";
import { lowered } from "../net/ascii.ts";
import { Queue } from "../net/queue.ts";
import { Rest } from "../net/rest.ts";
import { Socket } from "../net/socket.ts";
import { isOfConnection, Plea } from "./fields.ts";
import { Field, Usual } from "./hpack.ts";
import { Code, Flag, Kind, PREFACE } from "./outbound.ts";
import { Allowance, LARGEST_WINDOW } from "./stream.ts";
import { Sending, Wire } from "./wire.ts";

const MOST_STREAMS = 256;
const MOST_FIELDS = 200;
const FIRST_WINDOW = 65536;
/** Once somebody reads the body */
const WIDE_WINDOW = 1 << 20;
const REMEMBERED = 512;
const CRLF = ascii("\r\n");
const VERSION_AND_HOST = " HTTP/1.1\r\nhost: ";
const NOTHING = new Uint8Array(0);
const CONTINUE = [new Field(":status", "100")];
const request = new Queue();

/** What has become of a stream */
const enum Past {
  /** Or it has been skipped */
  Ended,
  ResetByThem,
  ResetByUs,
}

class Known extends Usual {
  constructor(
    readonly head: Uint8Array,
    fields: Own<Field[]>,
  ) {
    super(fields);
  }
}

/** Responses tend to begin like others before them. */
const recent: (Known | null)[] = [null, null, null, null, null, null, null, null];

export function readHead(head: Uint8Array): Usual {
  const known = recent[head.length & 7];
  if (known !== null && sameBytes(head, known.head)) return known;
  const text = (from: int, to: int): string => brief(() => latin1(head.subarray(from, to)));
  const fields = [new Field(":status", text(9, 12))];
  scanFields(head, head.indexOf(10) + 1, (from, colon, start, end) => {
    const name = lowered(text(from, colon)), value = text(start, end);
    if (!isOfConnection(name) && (name !== "te" || lowered(value) === "trailers")) fields.push(new Field(name, value));
    return false;
  });
  return head.length > 1024 ? new Usual(fields) : (recent[head.length & 7] = new Known(head.slice(), fields));
}

/** The request in HTTP/1.1. Null if there is no memory for it. */
export function translate(plea: Plea): Uint8Array | null {
  for (const part of [plea.method, " ", plea.path, VERSION_AND_HOST, plea.host]) request.addLatin1(part);
  request.add(CRLF);
  for (const f of plea.fields) request.addLatin1(f.line);
  request.add(CRLF);
  const isLost = request.hasGap, bytes = request.take();
  return isLost ? null : bytes;
}

const LEAST_RATE = 16384;

class Stream extends Channel implements Alone {
  private readonly head = new Queue();
  readonly sending: Sending;
  /** How much of the body the other side may send */
  private allowed: int = FIRST_WINDOW;
  private isWanted = false;
  isPaused = false;
  isOpen = true;
  private wasFull = false;
  private isDraining = false;
  private hasStatus = false;
  private isRefusing = false;

  constructor(
    private readonly wire: Multiplexed,
    readonly id: u32,
    window: int,
    public sawEnd: boolean,
    /** What is missing of the body, or -1 if that is not known */
    private missing: number,
  ) {
    super();
    this.sending = new Sending(id, window);
  }

  received(bytes: Uint8Array): void {}
  closed(error: int): void {}

  private get socket(): Socket {
    return this.wire.socket;
  }

  get version(): 1 | 2 | 3 {
    return 2;
  }

  remoteAddress(): Address | null {
    return this.socket.remoteAddress();
  }

  sendWhatWaits(): void {
    if (this.socket.out.length > 0) this.flush(false);
  }

  // ── the request ──

  private widen(): void {
    if (!this.isWanted || this.isPaused || this.sawEnd || !this.isOpen || this.allowed > WIDE_WINDOW / 2) return;
    this.wire.allow(this.id, WIDE_WINDOW - this.allowed);
    this.allowed = WIDE_WINDOW;
  }

  take(bytes: Uint8Array, isLast: boolean, cost: int): Code {
    if (this.sawEnd) return Code.Closed;
    if ((this.allowed -= cost) < 0) return Code.FlowControl;
    if (this.missing >= 0 && ((this.missing -= bytes.length) < 0 || (isLast && this.missing > 0))) return Code.Protocol;
    this.sawEnd = isLast;
    if (bytes.length > 0 || isLast) this.exchange?.received(bytes, isLast);
    this.widen();
    return Code.None;
  }

  want(): void {
    this.isWanted = true;
    this.widen();
  }

  pause(): void {
    this.isPaused = true;
    this.wire.setTimer();
  }

  resume(): void {
    this.isPaused = false;
    this.wire.setTimer();
    this.want();
  }

  setTimeout(seconds: u8): void {
    this.timeout = seconds;
    this.wire.setTimer();
  }

  // ── the response ──

  draft(): View<Queue> {
    this.hasStatus = true;
    return this.head;
  }

  invite(isTooLarge: boolean): void {
    if (!isTooLarge) this.wire.sendFields(this.id, CONTINUE, false);
  }

  refuseBody(): void {
    const exchange = this.exchange;
    this.exchange = null;
    this.isRefusing = true;
    exchange?.aborted();
    this.isRefusing = false;
    if (this.hasStatus) return this.reset();
    this.head.add(statusLine(413).bytes);
    this.endBare();
  }

  get isPending(): boolean {
    return this.isOpen;
  }

  private sendHead(isLast: boolean): void {
    this.socket.out.hasGap ||= this.head.hasGap;
    if (this.isOpen && !this.head.hasGap) {
      this.wire.sendUsual(this.id, readHead(this.head.waiting()), isLast);
      this.sending.isOut = isLast;
    }
    this.head.clear();
  }

  flush(mayWait: boolean): void {
    this.wire.sendLater();
  }

  sendWhole(body: Uint8Array): usize {
    this.mark();
    writeLength(this.head, this.hasNoBody ? 0 : body.length);
    this.sendHead(this.hasNoBody || body.length === 0);
    return this.sending.isOut ? body.length : this.wire.sendData(this.sending, body, true);
  }

  conclude(rest: Rest | null): void {
    if (!this.isOpen) return rest?.discard();
    this.sending.rest = rest;
    this.sending.ends = true;
    if (!this.sending.isOut) this.wire.enlist(this.sending);
    else if (!this.isDraining) this.wire.retire(this);
    this.wire.send();
  }

  sendRest(rest: Rest): void {
    if (rest.left === 0) return rest.discard(), this.endBare();
    this.head.add(CRLF);
    this.sendHead(false);
    this.conclude(rest);
  }

  endBare(): void {
    this.mark();
    this.head.add(CRLF);
    this.sendHead(true);
    this.conclude(null);
  }

  beginChunks(): void {
    this.head.add(CRLF);
    this.sendHead(false);
  }

  addChunk(bytes: Uint8Array, isLast: boolean, sends: boolean): boolean {
    if (!this.isOpen) return true;
    const s = this.sending;
    s.backlog.add(bytes.subarray(this.wire.sendData(s, bytes, isLast)));
    this.socket.out.hasGap ||= s.backlog.hasGap;
    if (s.backlog.length > 0) this.wire.enlist(s);
    this.wasFull ||= s.backlog.length > 0;
    if (sends && !isLast) this.wire.sendLater();
    return !this.wasFull;
  }

  /** All that it had is out. */
  emptied(): void {
    if (this.sending.isOut) return this.wire.retire(this);
    if (!this.wasFull || this.sending.left > 0) return;
    this.wasFull = false;
    this.isDraining = true;
    this.exchange?.drained();
    this.isDraining = false;
    if (this.isOpen && this.sending.ends && this.sending.isOut) this.wire.retire(this);
  }

  reset(): void {
    if (!this.isOpen || this.isRefusing) return;
    const exchange = this.exchange;
    this.exchange = null;
    this.wire.refuse(this.id, Code.Internal);
    this.wire.send();
    exchange?.finished();
  }

  close(): void {
    this.reset();
  }

  /** It is no longer among the streams of the connection. */
  leave(isComplete: boolean): void {
    const exchange = this.exchange;
    this.exchange = null;
    this.isOpen = false;
    this.sending.discard();
    if (isComplete) exchange?.finished();
    else exchange?.aborted();
  }
}

export class Multiplexed extends Wire {
  private readonly streams = new Map<u32, Stream>();
  private readonly past: Inline<Uint8Array, 512> = new Uint8Array(REMEMBERED);
  private readonly resets = new Allowance(1000, 33);
  private last: u32 = 0;
  private lastServed: u32 = 0;
  private isLeaving = false;
  private isLeft = false;
  private wasActive = false;

  constructor(
    private readonly app: App,
    socket: Socket,
    /** How much of the preface has been read */
    private greeted: int,
  ) {
    super(socket, Math.max(2 * heads.most, 16384), 32);
    this.greet([3, MOST_STREAMS, 4, FIRST_WINDOW, 5, 16384, 6, Math.min(heads.most, 0xffffffff)]);
    this.setTimer();
  }

  received(bytes: Uint8Array): void {
    const count = Math.min(PREFACE.length - this.greeted, bytes.length);
    if (count === 0) return super.received(bytes);
    if (latin1(bytes.subarray(0, count)) !== PREFACE.slice(this.greeted, this.greeted + count)) return this.fail(Code.Protocol);
    this.greeted += count;
    super.received(bytes.subarray(count));
  }

  protected get lastHeard(): u32 {
    return this.lastServed;
  }

  protected get isServer(): boolean {
    return true;
  }

  protected hasBeenOpened(id: u32): boolean {
    return id <= this.last && (id & 1) === 1;
  }

  protected sendingOf(id: u32): Sending | null {
    return this.streams.get(id)?.sending ?? null;
  }

  protected allSending(): Sending[] {
    return [...this.streams.values()].map(s => s.sending);
  }

  protected emptied(s: Sending): void {
    this.wasActive = true;
    this.streams.get(s.id)?.emptied();
  }

  private pastOf(id: u32): Past {
    return this.last - id >= 2 * REMEMBERED ? Past.ResetByUs : (this.past[(id >>> 1) & 511] as Past);
  }

  private note(id: u32, past: Past): void {
    if (this.last - id < 2 * REMEMBERED) this.past[(id >>> 1) & 511] = past;
  }

  private forget(s: Stream, past: Past, isComplete: boolean): void {
    this.streams.delete(s.id);
    this.note(s.id, past);
    this.wasActive = true;
    s.leave(isComplete);
  }

  /** Its response is out. */
  retire(s: Stream): void {
    if (!s.sawEnd) this.sendReset(s.id, Code.None);
    this.forget(s, s.sawEnd ? Past.Ended : Past.ResetByUs, true);
  }

  refuse(id: u32, code: Code): void {
    if (this.isOver) return;
    this.sendReset(id, code);
    const s = this.streams.get(id);
    if (s === undefined) return id > this.last || this.pastOf(id) === Past.ResetByThem ? undefined : this.note(id, Past.ResetByUs);
    this.forget(s, Past.ResetByUs, false);
    if (code !== Code.Internal && !this.resets.spend()) this.fail(Code.Calm);
  }

  allow(id: u32, more: int): void {
    this.word(Kind.Window, id, more);
    this.sendQuietly();
  }

  /** If the other side has got so much by then, it is only slow. */
  private enough: number = Infinity;

  /** The most patient request has its way. */
  setTimer(): void {
    const { idleTimeout, isStopping } = this.app;
    let seconds: u8 = this.streams.size > 0 ? 1 : isStopping ? patienceAfterStop(idleTimeout) : idleTimeout;
    for (const s of this.streams.values()) {
      if (s.timeout === 0 || s.isPaused) return this.socket.setTimeout(0);
      seconds = Math.max(seconds, s.timeout);
    }
    this.socket.setTimeout(seconds);
    const delivered = this.socket.blocked ? this.socket.delivered() : -1;
    this.enough = delivered < 0 ? Infinity : delivered + LEAST_RATE * seconds;
  }

  protected tidyUp(): void {
    if (this.wasActive) this.setTimer();
    this.wasActive = false;
    if (!(this.isLeaving || this.isLeft) || this.streams.size > 0 || this.socket.buffered > 0) return;
    this.isOver = true;
    this.socket.linger();
  }

  drained(): void {
    this.wasActive ||= this.streams.size > 0;
    super.drained();
  }

  // ── frames ──

  protected gotSetting(id: u16, value: u32): Code {
    return id === 2 && value > 1 ? Code.Protocol : Code.None;
  }

  protected gotLateCredit(id: u32, more: u32): void {
    if (more === 0 || this.firstWindow + more > LARGEST_WINDOW) this.refuse(id, more === 0 ? Code.Protocol : Code.FlowControl);
  }

  protected gotGoAway(last: u32, code: u32): void {
    this.isLeft = true;
  }

  protected gotReset(id: u32, code: u32): void {
    const s = this.streams.get(id);
    if (s === undefined) return this.note(id, Past.ResetByThem);
    this.forget(s, Past.ResetByThem, false);
    if (!this.resets.spend()) this.fail(Code.Calm);
  }

  /** Something has come for a stream that is over. */
  private tooLate(id: u32, code: Code): void {
    const past = this.pastOf(id);
    if (past === Past.ResetByThem) this.refuse(id, Code.Closed);
    else if (past !== Past.ResetByUs) this.fail(code);
  }

  protected gotData(id: u32, isLast: boolean, bytes: Uint8Array, cost: int): void {
    const s = this.streams.get(id);
    if (s === undefined) return this.tooLate(id, Code.Closed);
    this.wasActive ||= bytes.length > 0 || isLast;
    const code = s.take(bytes, isLast, cost);
    if (code !== Code.None) this.refuse(id, code);
  }

  protected gotBlock(id: u32, flags: u8, block: Uint8Array): void {
    const plea = new Plea();
    let size = 0,
      count = 0;
    const isRight = this.decoder.read(block, f => {
      size += f.name.length + f.value.length + 4;
      if (++count <= MOST_FIELDS) plea.add(f);
      return size <= this.longestBlock && count <= 2 * MOST_FIELDS;
    });
    if (size > this.longestBlock || count > 2 * MOST_FIELDS || this.decoder.sawTooMuch) return this.fail(Code.Calm);
    if (!isRight) return this.fail(Code.Compression);
    const isLast = (flags & Flag.Last) !== 0,
      isTooLarge = size > heads.most || count > MOST_FIELDS;
    if (id <= this.last) return this.trailers(id, isLast && !isTooLarge && plea.isTrailer);
    for (let n = Math.max(this.last + 2, id - 2 * REMEMBERED); n < id; n += 2) this.past[(n >>> 1) & 511] = Past.Ended;
    this.last = id;
    this.note(id, Past.ResetByUs);
    if (this.isLeaving) return;
    if (this.streams.size >= MOST_STREAMS) return this.refuse(id, Code.Refused);
    this.lastServed = id;
    if (this.app.isStopping) this.leave();
    if (isTooLarge) return this.turnAway(id, "431", isLast);
    if (!plea.isRequest || (isLast && plea.length > 0) || (flags & Flag.Priority) !== 0) return this.refuse(id, Code.Protocol);
    this.open(id, plea, isLast);
  }

  private trailers(id: u32, isRight: boolean): void {
    const s = this.streams.get(id);
    if (s === undefined) return this.tooLate(id, id === this.last ? Code.Closed : Code.Protocol);
    const code = s.sawEnd || isRight ? s.take(NOTHING, true, 0) : Code.Protocol;
    if (code !== Code.None) this.refuse(id, code);
  }

  private turnAway(id: u32, status: string, isLast: boolean): void {
    this.sendFields(id, [new Field(":status", status), new Field("date", httpDate(Date.now())), new Field("content-length", "0")], true);
    if (isLast) this.note(id, Past.Ended);
    else this.refuse(id, Code.None);
  }

  private open(id: u32, plea: Plea, isLast: boolean): void {
    if (!METHODS.includes(plea.method)) return this.turnAway(id, "501", isLast);
    if (plea.isConnect) return this.turnAway(id, "404", isLast);
    const head = new RequestHead(), bytes = translate(plea);
    head.isAboutAll = plea.path === "*";
    head.takesAnyLength = true;
    if (bytes === null || head.parse(bytes, bytes.length) !== Fault.None) return this.refuse(id, Code.Protocol);
    head.isChunked = !isLast && plea.length < 0;
    head.expectsContinue = plea.expects;
    const s = new Stream(this, id, this.firstWindow, isLast, plea.length);
    s.timeout = this.app.idleTimeout;
    this.streams.set(id, s);
    this.wasActive = true;
    this.app.serve(head, bytes, new Reply(s));
  }

  // ── the end ──

  closeIfIdle(alsoLater: boolean): boolean {
    const isIdle = this.streams.size === 0;
    if (isIdle && !alsoLater) this.app.forget(this);
    if (this.isOver || this.isLeaving || !(isIdle || alsoLater)) return false;
    this.leave();
    this.send();
    return isIdle;
  }

  private leave(): void {
    this.isLeaving = true;
    this.goAway(Code.None);
  }

  closeWithAll(): void {
    this.fail(Code.None);
  }

  ended(): void {
    this.socket.close();
  }

  timedOut(): void {
    if (this.socket.blocked && this.socket.delivered() >= this.enough) return this.setTimer();
    for (const s of [...this.streams.values()]) s.exchange?.timedOut();
    this.fail(Code.None);
  }

  closed(error: int): void {
    this.isOver = true;
    const all = [...this.streams.values()];
    this.streams.clear();
    this.app.forget(this);
    for (const s of all) s.leave(false);
  }
}

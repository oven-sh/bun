"use dough";
// From http/h2_client: `fetch` over HTTP/2. To whoever asks, a response looks like one of HTTP/1.1.
import { latin1 } from "dough";
import { Tls } from "../crypto/tls.ts";
import { ascii } from "../http/bytes.ts";
import type { Call } from "../http/client.ts";
import { scanFields } from "../http/fields.ts";
import type { Family, Pool } from "../http/pool.ts";
import { lowered } from "../net/ascii.ts";
import { Queue } from "../net/queue.ts";
import { RestOfBytes } from "../net/rest.ts";
import { Err, Socket } from "../net/socket.ts";
import { breaksLines, isOfConnection, isToken } from "./fields.ts";
import { Lane } from "../http/lane.ts";
import { Field, LONGEST_FIELD } from "./hpack.ts";
import { Code, Flag, Kind, LAST_ID, PREFACE } from "./outbound.ts";
import { CONNECTION_WINDOW, Sending, Wire } from "./wire.ts";

const LONGEST_SECTION = 262144;
const SECRETS = ["authorization", "cookie", "set-cookie"];
const NOTHING = new Uint8Array(0);
/** In milliseconds: after so long, silence is suspicious. */
const NEEDS_ONE = 13;
const GRACE = 1000;
const PING_TIMEOUT = 15;
const response = new Queue();
export const live = { sessions: 0, streams: 0 };

function nameOf(code: Code): string {
  if (code === Code.FrameSize) return "HTTP2FrameSizeError";
  if (code === Code.FlowControl) return "HTTP2FlowControlError";
  if (code === Code.Compression) return "HTTP2CompressionError";
  return code === Code.Calm ? "HTTP2EnhanceYourCalm" : code === Code.Internal ? "OutOfMemory" : "HTTP2ProtocolError";
}

export function isStatus(text: string): boolean {
  return text.length === 3 && text >= "100" && [...text].every(c => c >= "0" && c <= "9");
}

/** Null if they cannot be sent */
export function fieldsOf(head: Uint8Array): Field[] {
  const space = head.indexOf(32),
    end = head.indexOf(13);
  const regular: Field[] = [];
  let authority = "";
  scanFields(head, end + 2, (from, colon, start, stop) => {
    const name = lowered(latin1(head.subarray(from, colon))),
      value = latin1(head.subarray(start, stop));
    if (name === "host") authority = value;
    else if (!isOfConnection(name) && (name !== "te" || lowered(value) === "trailers"))
      regular.push(new Field(name, value, SECRETS.includes(name)));
    return false;
  });
  return [
    new Field(":method", latin1(head.subarray(0, space))),
    new Field(":scheme", "https"),
    new Field(":authority", authority),
    new Field(":path", latin1(head.subarray(space + 1, end - 9))),
    ...regular,
  ];
}

class Stream extends Lane {
  readonly sending: Sending;
  readonly since: number = performance.now();
  hasStatus = false;
  sawEnd = false;
  /** To be told to go on with the body */
  awaits = false;
  wantsRoom = false;
  taken: int = 0;
  /** What its call has yet to be told */
  head: Uint8Array | null = null;
  readonly body = new Queue();
  trouble = "";
  isReset = false;
  /** The server wants it asked in HTTP/1.1. */
  needsOne = false;
  hasNews = false;

  constructor(
    readonly session: Session,
    readonly call: Call,
    id: u32,
    window: int,
  ) {
    super();
    this.sending = new Sending(id, window);
  }

  get version(): 2 | 3 {
    return 2;
  }

  /** Nothing more is to come. */
  get hasEnded(): boolean {
    return this.sawEnd || this.isReset;
  }

  get isClosed(): boolean {
    return this.isReset || (this.sawEnd && this.sending.isOut);
  }

  write(bytes: Uint8Array): boolean {
    return this.session.write(this, bytes);
  }

  askForRoom(): void {
    this.session.askForRoom(this);
  }

  endBody(): void {
    this.session.endBody(this);
  }

  setPaused(yes: boolean): void {
    this.session.setPaused(this, yes);
  }

  drop(isWhole: boolean): void {
    this.session.drop(this);
  }

  wasGivenUp(): void {
    this.session.gaveUp(this.call, this.since);
  }
}

export class Session extends Wire {
  private readonly streams = new Map<u32, Stream>();
  private readonly parked: Call[] = [];
  private readonly news: Stream[] = [];
  private next: u32 = 1;
  private most: u32 = 100;
  private isLeft = false;
  private isRetired = false;
  family: Family | null = null;
  private armedFor: u32 = 0;
  private awaitsPong = false;
  private hasPinged = false;
  private isPongDue = false;
  private wasActive = false;
  private lastRead: number = performance.now();
  private trouble = "";

  constructor(
    socket: Socket,
    readonly key: string,
    private readonly pool: Pool,
    private readonly usualTimeout: u32,
  ) {
    super(socket, LONGEST_SECTION, 8);
    socket.peer = this;
    live.sessions++;
    socket.out.add(ascii(PREFACE));
    this.greet([2, 0, 4, CONNECTION_WINDOW, 6, LONGEST_SECTION]);
  }

  get hasHeadroom(): boolean {
    return !this.isLeft && !this.isOver && !this.awaitsPong && this.streams.size < this.most && !this.isRetired;
  }

  get isIdle(): boolean {
    return this.streams.size === 0 && this.parked.length === 0;
  }

  protected get lastHeard(): u32 {
    return 0;
  }

  protected get isServer(): boolean {
    return false;
  }

  protected hasBeenOpened(id: u32): boolean {
    return id < this.next && (id & 1) === 1;
  }

  protected sendingOf(id: u32): Sending | null {
    this.wasActive = true;
    return this.streams.get(id)?.sending ?? null;
  }

  protected allSending(): Sending[] {
    return [...this.streams.values()].map(s => s.sending);
  }

  /** `mayRunOn`: nothing has been heard or said. */
  private setTimer(mayRunOn: boolean = false): void {
    const all = [
      ...[...this.streams.values()].map(s => (s.isPaused ? 0 : s.call.question.timeout)),
      ...this.parked.map(c => c.question.timeout),
    ];
    let seconds: u32 = all.length === 0 ? this.pool.timeout : 0;
    for (const each of all) seconds = Math.max(seconds, each);
    if (seconds > 0 && all.includes(0)) seconds = this.usualTimeout === 0 ? 0 : Math.max(seconds, this.usualTimeout);
    const cap = Math.min(PING_TIMEOUT, this.usualTimeout || PING_TIMEOUT);
    this.isPongDue = this.awaitsPong && (seconds === 0 || cap < seconds);
    const wanted = this.isPongDue ? cap : seconds;
    if (!mayRunOn || wanted !== this.armedFor) this.socket.setTimeout(wanted);
    this.armedFor = wanted;
  }

  // ── requests ──

  /** It waits until it is known how many the server takes. */
  park(call: Call): void {
    this.parked.push(call);
    call.parkedAt = this;
    this.setTimer();
  }

  adopt(call: Call): void {
    if (this.hasSettings) this.attach(call);
    else this.park(call);
  }

  attach(call: Call): void {
    const { head, body } = call.question;
    const all = fieldsOf(head.bytes), fields = all.some(f => f.name.length + f.value.length > LONGEST_FIELD) ? null : all;
    if (fields === null) {
      this.isRetired ||= this.streams.size === 0;
      this.sendLater();
      return call.failLater("UnableToEncode");
    }
    const s = new Stream(this, call, this.next, this.firstWindow);
    const isBare = body !== null && body.bytes.length === 0;
    const expects = fields.some(f => f.name === "expect" && lowered(f.value) === "100-continue");
    this.next += 2;
    this.isRetired ||= this.next >= LAST_ID;
    this.streams.set(s.sending.id, s);
    live.streams++;
    call.stream = s;
    s.awaits = expects && !isBare;
    this.sendFields(s.sending.id, expects ? fields.filter(f => f.name !== "content-length") : fields, isBare);
    s.sending.isOut = isBare;
    call.showHead(this.socket.remoteAddress(), this.socket.localAddress(), 2);
    if (!isBare && !s.awaits) this.proceed(s);
    this.wasActive = true;
    if (this.streams.size === 1) this.sendQuietly();
    this.sendLater();
  }

  private proceed(s: Stream): void {
    const body = s.call.question.body;
    s.awaits = false;
    if (body === null) return this.askForRoom(s);
    s.sending.rest = new RestOfBytes(body, this.sendData(s.sending, body.bytes, true));
    s.sending.ends = true;
    this.enlist(s.sending);
  }

  /** Whether there is room for more */
  write(s: Stream, bytes: Uint8Array): boolean {
    if (s.sending.isOut) return true;
    s.sending.backlog.add(bytes.subarray(this.sendData(s.sending, bytes, false)));
    this.socket.out.hasGap ||= s.sending.backlog.hasGap;
    s.wantsRoom = s.sending.backlog.length > 0;
    if (s.wantsRoom) this.enlist(s.sending);
    this.sendQuietly();
    return !s.wantsRoom;
  }

  askForRoom(s: Stream): void {
    s.wantsRoom = true;
    this.enlist(s.sending);
    this.socket.askForRoom();
  }

  endBody(s: Stream): void {
    s.sending.ends = true;
    this.enlist(s.sending);
    this.sendQuietly();
  }

  protected emptied(sending: Sending): void {
    const s = this.streams.get(sending.id);
    if (s === undefined || !s.wantsRoom || sending.isOut || sending.left > 0) return;
    s.wantsRoom = false;
    s.call.hasRoom();
  }

  setPaused(s: Stream, yes: boolean): void {
    s.isPaused = yes;
    this.setTimer(true);
    this.replenish(s);
    this.sendQuietly();
  }

  private replenish(s: Stream): void {
    if (s.taken < CONNECTION_WINDOW / 2 || s.sawEnd || s.isPaused || s.call.stream !== s) return;
    this.word(Kind.Window, s.sending.id, s.taken);
    s.taken = 0;
  }

  /** Its call is done with it. */
  drop(s: Stream): void {
    if (!s.isClosed && !this.isOver) this.word(Kind.Reset, s.sending.id, Code.Cancel);
    this.streams.delete(s.sending.id);
    live.streams--;
    s.sending.discard();
    s.body.clear();
    s.call.stream = null;
    this.wasActive = true;
    this.sendLater();
  }

  /** Perhaps because nothing gets through any more */
  gaveUp(call: Call, since: number): void {
    if (this.parked.includes(call)) this.parked.splice(this.parked.indexOf(call), 1);
    this.probe(since);
    this.wasActive = true;
    this.sendLater();
  }

  private probe(since: number): void {
    if (this.isOver || this.awaitsPong || performance.now() - Math.max(since, this.lastRead) < GRACE) return;
    this.isLeft ||= this.hasPinged;
    if (this.hasPinged) return;
    this.hasPinged = this.awaitsPong = true;
    this.frame(Kind.Ping, 0, 0, new Uint8Array(8));
  }

  private note(s: Stream, trouble: string): void {
    s.trouble = trouble;
    if (!s.hasNews) this.news.push(s);
    s.hasNews = true;
  }

  refuse(id: u32, code: Code): void {
    const s = this.streams.get(id);
    if (s === undefined) return;
    this.note(s, nameOf(code));
    if (s.isClosed) return;
    this.sendReset(id, code);
    s.isReset = true;
    s.sending.discard();
  }

  private tell(s: Stream): void {
    const head = s.head;
    s.head = null;
    s.hasNews = false;
    if (s.body.hasGap) s.trouble = "OutOfMemory";
    if (s.trouble !== "" && s.needsOne && !s.hasStatus && s.call.canDoWithOne) return s.call.fail("HTTP11Required", 0);
    if (s.trouble === "HTTP2RefusedStream" && !s.hasStatus && s.call.question.body !== null && s.call.tryAgain()) return;
    if (s.trouble !== "") return s.call.fail(s.trouble, 0);
    if (head !== null) s.call.gotHead(head, s.body.length, s.sawEnd);
    if (s.call.stream === s && (s.body.length > 0 || s.sawEnd)) s.call.gotData(s.body.take(), s.sawEnd);
    this.replenish(s);
  }

  protected deliver(): void {
    for (const s of this.news.splice(0)) if (s.call.stream === s) this.tell(s);
    while (this.hasSettings && this.parked.length > 0) {
      const call = this.parked.shift()!;
      call.parkedAt = null;
      if (this.hasHeadroom) this.attach(call);
      else call.connect();
    }
  }

  protected tidyUp(): void {
    if (this.wasActive) this.setTimer();
    this.wasActive = false;
    if (this.isIdle && (this.isLeft || this.most === 0 || this.isRetired)) this.close();
  }

  // ── frames ──

  received(bytes: Uint8Array): void {
    this.lastRead = performance.now();
    super.received(bytes);
  }

  protected gotSetting(id: u16, value: u32): Code {
    if (id === 3) this.most = value;
    return (id === 2 || id === 8 || id === 9) && value > 1 ? Code.Protocol : Code.None;
  }

  protected gotTooLongBlock(): void {
    this.trouble = "HTTP2HeaderListTooLarge";
  }

  protected gotPong(): void {
    this.wasActive ||= this.awaitsPong;
    this.awaitsPong = false;
  }

  protected gotGoAway(last: u32, code: u32): void {
    this.isLeft = true;
    for (const s of this.streams.values()) {
      if (s.sending.id <= last && (code === 0 || s.hasEnded)) continue;
      s.needsOne ||= code === NEEDS_ONE && (s.sending.id > last || s.call.isIdempotent);
      this.note(s, code === 0 ? "HTTP2RefusedStream" : "HTTP2GoAway");
    }
  }

  protected gotReset(id: u32, code: u32): void {
    const s = this.streams.get(id);
    if (s === undefined || s.isReset) return;
    s.isReset = true;
    s.needsOne = code === NEEDS_ONE;
    s.sending.discard();
    this.note(s, code === Code.None && s.sawEnd && s.hasStatus ? "" : code === Code.Refused ? "HTTP2RefusedStream" : "HTTP2StreamReset");
  }

  private heardOf(id: u32): Stream | undefined {
    const s = this.streams.get(id);
    this.wasActive ||= s !== undefined || this.awaitsPong;
    this.hasPinged = false;
    return s;
  }

  protected gotData(id: u32, isLast: boolean, bytes: Uint8Array, cost: int): void {
    const s = this.heardOf(id);
    if (s === undefined) return;
    if (!s.hasStatus) return this.refuse(id, Code.Protocol);
    if (s.hasEnded) return this.note(s, s.trouble || nameOf(Code.Protocol));
    if ((s.taken += cost) > CONNECTION_WINDOW) return this.refuse(id, Code.FlowControl);
    s.sawEnd = isLast;
    s.body.add(bytes);
    this.note(s, s.trouble);
  }

  protected gotBlock(id: u32, flags: u8, block: Uint8Array): void {
    const s = this.heardOf(id),
      isWanted = s?.hasStatus === false;
    let status = "",
      isWrong = false,
      count = 0,
      size = 0;
    const isRight = this.decoder.read(block, f => {
      const isPseudo = f.name.startsWith(":");
      if (isPseudo) isWrong ||= !isWanted || count > 0 || f.name !== ":status" || !isStatus(f.value) || f.value === "101";
      else if (isWanted)
        isWrong ||= f.name === "" || !isToken(f.name, 0) || isOfConnection(f.name) || f.name === "te" || breaksLines(f.value);
      count++;
      if (isWrong || !isWanted) return true;
      if (isPseudo) status = f.value;
      else size += f.name.length + f.value.length;
      response.addLatin1(isPseudo ? "HTTP/1.1 " + status + " \r\n" : f.line);
      return size <= LONGEST_SECTION;
    });
    response.addLatin1("\r\n");
    const isLost = response.hasGap,
      head = response.take();
    if (size > LONGEST_SECTION) this.trouble = "HTTP2HeaderListTooLarge";
    if (!isRight || isLost) return this.fail(size > LONGEST_SECTION ? Code.Calm : isLost ? Code.Internal : Code.Compression);
    if (s === undefined) return;
    const isLast = (flags & Flag.Last) !== 0;
    s.sawEnd ||= isLast;
    if (isWrong) return this.refuse(id, Code.Protocol);
    if (isWanted ? status === "" || (s.hasEnded && status < "200") : !isLast) return this.note(s, nameOf(Code.Protocol));
    if (status === "100" && s.awaits) this.proceed(s);
    if (isWanted && status < "200") return;
    if (s.awaits && !s.isReset) this.sendData(s.sending, NOTHING, true);
    s.awaits = false;
    s.hasStatus = true;
    if (isWanted) s.head = head;
    this.note(s, s.trouble);
  }

  // ── the end ──

  protected fail(code: Code): void {
    this.trouble ||= nameOf(code);
    super.fail(code);
  }

  /** It takes no more, and goes when it is done. */
  retire(): void {
    this.isLeft = true;
    if (this.isIdle) this.close();
  }

  private close(): void {
    this.isOver = true;
    this.socket.flush();
    this.socket.close();
  }

  timedOut(): void {
    this.trouble = this.isPongDue ? "ConnectionClosed" : "Timeout";
    this.close();
  }

  renegotiated(tls: Tls): void {
    this.fail(Code.Protocol);
  }

  closed(error: int): void {
    if (error === Err.Protocol) this.trouble ||= "TLSHandshakeFailed";
    live.sessions--;
    this.isOver = true;
    this.pool.forgetSession(this);
    for (const call of [...this.parked.splice(0), ...[...this.streams.values()].map(s => s.call)])
      call.fail(this.trouble || "ConnectionClosed", 0);
  }
}

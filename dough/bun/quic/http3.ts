"use dough";
// RFC 9114, with RFC 9218 for priorities, RFC 9297 for datagrams and RFC 9412 for origins
import { latin1, u64 } from "dough";
import { NOTHING } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";
import { Writer } from "../crypto/writer.ts";
import type { Field } from "../http2/hpack.ts";
import { Application, End } from "./link.ts";
import type { Link } from "./link.ts";
import { Answer, answer, Memory, pack } from "./qpack.ts";
import { Stream, StreamWatcher } from "./stream.ts";
import { Cursor, MOST, Out, sizeOfVarint, valueAt, varintAt } from "./wire.ts";

const enum Type {
  Data = 0,
  Headers = 1,
  CancelPush = 3,
  Settings = 4,
  PushPromise = 5,
  GoAway = 7,
  Origin = 12,
  MaxPush = 13,
  Priority = 0xf0700,
}

const enum Wrong {
  None = 0x100,
  Creation = 0x103,
  ClosedCritical,
  Unexpected,
  Frame,
  Load,
  Id,
  Settings,
  MissingSettings,
  Rejected,
  Message = 0x10e,
  Decompression = 0x200,
  Encoder,
}

const LONGEST_CONTROL = 1 << 16;
/** They were for HTTP/2. */
const isReserved = (type: int): boolean => type === 2 || type === 6 || type === 8 || type === 9;

function head(type: int, length: int): Bytes {
  const out = new Out(new Uint8Array(16));
  out.varint(type);
  out.varint(length);
  return out.written();
}

function fail(link: Link, code: Wrong, reason: string): void {
  link.finish(End.ByError, u64(code), reason, true, true);
}

/** Where the bytes of a stream are in their frames */
class Framing implements Value {
  private readonly start = new Uint8Array(16);
  private have: int = 0;
  /** -1 between frames */
  type: int = -1;
  left: int = 0;
  readonly payload = new Writer();

  get isBetween(): boolean {
    return this.type < 0 && this.have === 0;
  }

  /** True if it is the last byte of the type and the length */
  add(byte: u8): boolean {
    this.start[this.have++] = byte;
    const got = this.start.subarray(0, this.have), first = varintAt(got, 0);
    if (first === 0 || varintAt(got, first) === 0) return false;
    this.type = valueAt(got, 0);
    this.left = valueAt(got, first);
    this.have = 0;
    return true;
  }

  finish(): Bytes {
    const all: Bytes = this.payload.from(0).slice();
    this.payload.drop(all.length);
    this.payload.shrink();
    this.type = -1;
    return all;
  }
}

function setPriority(stream: Stream, field: string): void {
  for (const member of field.split(",").map(each => each.trim())) {
    if (member.length === 3 && member.startsWith("u=") && member[2] >= "0" && member[2] <= "7") stream.urgency = member.charCodeAt(2) & 7;
    else if (member === "i" || member === "i=?1" || member === "i=?0") stream.isIncremental = member !== "i=?0";
  }
}

function lengthIn(text: string): u64 | null {
  let n: u64 = 0n;
  for (let i = 0; i < text.length; i++) {
    const digit = text.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9 || n > (0xffffffffffffffffn - u64(digit)) / 10n) return null;
    n = n * 10n + u64(digit);
  }
  return text === "" || text.length > 29 ? null : n;
}

/** A request and its response */
class Message extends Stream {
  private readonly framing = new Framing();
  private readonly blocks: Gc<Field[]>[] = [];
  private hasHeaders = false;
  private hasTrailers = false;
  private hasSentHeaders = false;
  private isBroken = false;
  private isAbandoned = false;
  /** The last that has been said about the length of the content */
  private promised: u64 | null = null;
  private delivered: u64 = 0n;

  constructor(
    link: Link,
    id: int,
    private readonly http: Http3,
  ) {
    super(link, id);
  }

  private break(code: Wrong, reason: string): void {
    this.isBroken = true;
    fail(this.link, code, reason);
  }

  private begin(): void {
    const { type, left } = this.framing;
    const isWrong = type === Type.CancelPush || type === Type.Settings || type === Type.GoAway || type === Type.MaxPush || type === Type.PushPromise;
    const isMisplaced = (type <= Type.Headers && this.hasTrailers) || (type === Type.Data && !this.hasHeaders);
    if (isWrong || isReserved(type) || isMisplaced) return this.break(Wrong.Unexpected, "unexpected HTTP/3 frame on stream " + this.id);
    if (type === Type.Headers && left > this.http.longestBlock) this.break(Wrong.Load, "header block is too large");
    if (type === Type.Data && this.http.keepsAll) this.weigh(u64(left));
  }

  /** Whether that many more are within what has been promised */
  private weigh(more: u64): boolean {
    const { promised, delivered } = this;
    if (promised === null || this.isBroken || (delivered <= promised && more <= promised - delivered)) return true;
    this.break(Wrong.Message, `number of bytes in DATA frames of stream ${this.id} exceeds content-length limit of ${promised}`);
    return false;
  }

  private headers(block: Bytes): void {
    const fields: Field[] = [], { mostFields, mostBytes } = this.http;
    let size = 0, complaint = "";
    let promised: u64 | null = null;
    const needed = this.http.memory.unpack(block, f => {
      const { name, value } = f;
      if (name === "content-length") {
        const length = lengthIn(value);
        if (length === null || length !== (promised ?? length)) complaint ||= "invalid or ambiguous content-length";
        promised = length;
      }
      if ((mostFields > 0 && fields.length >= mostFields) || (mostBytes > 0 && size + name.length + value.length > mostBytes)) return true;
      if (this.http.keepsAll) return fields.push(f) > 0;
      const both = name + value;
      const breaksLine = both.includes("\r") || both.includes("\n");
      if (both.includes("\0") || (breaksLine && name.startsWith(":"))) complaint ||= "error processing headers";
      if (breaksLine || name === "") return name !== "";
      size += both.length;
      fields.push(f);
      if (name === "priority" && this.link.isServer && !this.hasHeaders) setPriority(this, value);
      return true;
    });
    if (complaint !== "") return this.break(Wrong.Message, complaint);
    if (needed < 0) return this.break(Wrong.Decompression, "QPACK decompression error; stream " + this.id);
    this.promised = promised ?? this.promised;
    if (needed > 0) this.http.decoded(this.id, needed);
    const isInterim = fields.length > 0 && fields[0].name === ":status" && fields[0].value.length === 3 && fields[0].value.startsWith("1");
    this.hasTrailers = this.hasHeaders;
    this.hasHeaders ||= !isInterim;
    this.blocks.push(fields);
  }

  /** As far as the next data or headers */
  private advance(): void {
    const { framing, incoming } = this;
    while (!this.isBroken && this.blocks.length === 0) {
      if (framing.type >= 0 && framing.left === 0) {
        const type = framing.type, payload = framing.finish();
        if (type === Type.Headers) this.headers(payload);
      } else if (framing.type === Type.Data || !incoming.isReady) {
        break;
      } else {
        const part = incoming.take(framing.type < 0 ? 1 : framing.left);
        this.consumed(part.length);
        if (framing.type < 0) {
          if (framing.add(part[0])) this.begin();
        } else {
          framing.left -= part.length;
          if (framing.type === Type.Headers) framing.payload.add(part);
        }
      }
    }
    if (!this.hasNoMore || this.isBroken) return;
    const { promised, delivered } = this;
    if (!framing.isBetween) this.break(Wrong.Frame, `last HTTP/3 frame on stream ${this.id} was truncated`);
    else if (promised !== null && promised !== delivered && (delivered > 0n || this.link.isServer)) {
      this.break(Wrong.Message, `number of bytes in DATA frames of stream ${this.id} is ${delivered}, while content-length specified of ${promised}`);
    }
  }

  get isReadable(): boolean {
    return this.blocks.length > 0 || this.hasNews;
  }

  get isAtEnd(): boolean {
    return this.hasNoMore && (this.hasHeaders || this.isBroken);
  }

  get isCutShort(): boolean {
    return this.isBroken;
  }

  get lacksHeaders(): boolean {
    return this.hasNoMore && !this.hasHeaders;
  }

  get hasHeadersWaiting(): boolean {
    return this.blocks.length > 0;
  }

  takeFields(): Field[] | null {
    if (!this.isReadDone && !this.wasReset) this.advance();
    return this.blocks.shift()?.slice() ?? null;
  }

  takeHeaders(): string[] | null {
    return this.takeFields()?.flatMap(f => [f.name, f.value]) ?? null;
  }

  protected abandon(): void {
    if (!this.isAbandoned) this.http.abandoned(this.id);
    this.isAbandoned = true;
  }

  read(most: int): Uint8Array {
    if (this.isReadDone || this.wasReset) return new Uint8Array(0);
    this.advance();
    const bytes = super.read(this.framing.type === Type.Data && !this.isBroken ? Math.min(most, this.framing.left) : 0);
    this.framing.left -= bytes.length;
    this.delivered += u64(bytes.length);
    if (bytes.length === 0) this.advance();
    return this.weigh(0n) ? bytes : new Uint8Array(0);
  }

  get credit(): int {
    const all = this.allowance;
    return all > 2 ? all : 0;
  }

  write(bytes: Uint8Array): int {
    if (!this.isWritable || !this.hasSentHeaders) return -1;
    const budget = this.link.budget(), room = budget === 0 ? 0 : Math.min(this.credit, Math.max(budget, 1024));
    const part = bytes.subarray(0, Math.max(room - 1 - sizeOfVarint(room), 0));
    if (part.length > 0) this.append(head(Type.Data, part.length)), this.append(part);
    return part.length;
  }

  sendHeaders(fields: string[], neverIndexed: boolean[]): boolean {
    return this.isWritable && this.sendPacked(pack(fields, neverIndexed));
  }

  sendPacked(block: Uint8Array): boolean {
    if (!this.isWritable) return false;
    this.append(head(Type.Headers, block.length));
    this.append(block);
    return (this.hasSentHeaders = true);
  }

  prioritize(urgency: u8, isIncremental: boolean): void {
    if (urgency > 7) return;
    this.urgency = urgency;
    this.isIncremental = isIncremental;
    if (!this.link.isServer) this.http.tellPriority(this);
  }

  reject(): void {
    this.giveUp();
  }
}

const enum Role {
  Control,
  Push,
  Encoder,
  Decoder,
  Unknown = -1,
}

/** A stream of the peer that goes one way */
class Listener extends StreamWatcher {
  private role: int = Role.Unknown;
  private readonly start = new Writer();
  private readonly framing = new Framing();

  constructor(
    private readonly http: Http3,
    private readonly stream: Stream,
  ) {
    super();
  }

  private introduce(byte: Uint8Array): void {
    this.start.add(byte);
    if (varintAt(this.start.from(0), 0) === 0) return;
    this.role = valueAt(this.start.from(0), 0);
    if (this.role > Role.Decoder) return this.stream.stopSending(u64(Wrong.Creation));
    if (this.role === Role.Push) return fail(this.stream.link, this.stream.link.isServer ? Wrong.Creation : Wrong.Id, "push stream");
    if (!this.http.claim(this.role)) return fail(this.stream.link, Wrong.Creation, "second stream of type " + this.role);
    this.stream.isCritical = true;
  }

  private control(bytes: Uint8Array): void {
    const { framing } = this, { link } = this.stream;
    for (let at = 0; link.end === End.None; ) {
      if (framing.type >= 0 && framing.left === 0) {
        const type = framing.type;
        this.http.obey(type, framing.finish());
      } else if (at === bytes.length) {
        return;
      } else if (framing.type < 0) {
        if (framing.add(bytes[at++]) && framing.left > LONGEST_CONTROL && framing.type <= Type.GoAway) fail(link, Wrong.Load, "frame is too large");
      } else {
        const part = bytes.subarray(at, at + framing.left);
        framing.payload.add(part.subarray(0, LONGEST_CONTROL - framing.payload.length));
        framing.left -= part.length;
        at += part.length;
      }
    }
  }

  readable(): void {
    const { stream } = this;
    for (let bytes = stream.read(this.role < 0 ? 1 : 4096); bytes.length > 0; bytes = stream.read(this.role < 0 ? 1 : 4096)) {
      if (this.role < 0) this.introduce(bytes);
      else if (this.role === Role.Control) this.control(bytes);
      else if (this.role === Role.Encoder && !this.http.memory.obey(bytes)) return fail(stream.link, Wrong.Encoder, "error interpreting encoder stream");
    }
    if (this.role === Role.Encoder) this.http.confirm();
    if (stream.isAtEnd && stream.isCritical) fail(stream.link, Wrong.ClosedCritical, "critical stream closed");
    if (stream.isAtEnd || stream.wasReset) stream.close();
  }

  writable(): void {}
  closed(isFinished: boolean): void {}
  wasReset(code: u64): void {}
  wasStopped(code: u64): void {}
}

export class Http3 extends Application {
  mostFields: int = 0;
  mostBytes: int = 0;
  /** Whoever gets the fields looks at them. */
  keepsAll = false;
  offersConnect = false;
  offersDatagrams = false;
  origins: Bytes = NOTHING;
  private link: Link | null = null;
  private control: Stream | null = null;
  private answers: Stream | null = null;
  readonly memory: Memory;
  /** How many fields the peer knows to have arrived there */
  private confirmed: int = 0;
  private claimed: int = 0;
  private hasSettings = false;
  private hasDatagrams = false;
  /** Requests from there on are not served. */
  private limitOfPeer: int = MOST;
  private limit: int = MOST;
  private readonly early = new Map<int, string>();

  constructor(private readonly remembers: boolean = false) {
    super();
    this.noError = u64(Wrong.None);
    this.memory = new Memory(remembers ? 4096 : 0);
  }

  private tell(what: Answer, n: int): void {
    const stream = this.answers;
    if (stream === null || stream.link.end !== End.None) return;
    if (stream.out.end - stream.out.base > LONGEST_CONTROL) fail(stream.link, Wrong.Load, "decoder stream is not read");
    else stream.append(answer(what, n));
  }

  confirm(): void {
    if (this.answers === null || this.memory.count === this.confirmed) return;
    this.tell(Answer.Inserted, this.memory.count - this.confirmed);
    this.confirmed = this.memory.count;
  }

  decoded(id: int, needed: int): void {
    this.tell(Answer.Decoded, id);
    this.confirmed = Math.max(this.confirmed, needed);
  }

  abandoned(id: int): void {
    if (this.remembers) this.tell(Answer.Cancelled, id);
  }

  get longestBlock(): int {
    return Math.max(2 * this.mostBytes, 1 << 20);
  }

  private send(type: int, payload: Uint8Array): void {
    this.control?.append(head(type, payload.length));
    this.control?.append(payload);
  }

  admitted(wanted: int): int {
    return 3;
  }

  start(link: Link): void {
    this.link = link;
    for (const role of [Role.Control, Role.Encoder, Role.Decoder]) {
      const stream = link.open(1);
      stream.isCritical = true;
      stream.urgency = 0;
      stream.append(new Uint8Array([role]));
      this.control ??= stream;
      this.answers = stream;
    }
    const settings = (this.remembers ? [1, 0x50, 0, 7, 0] : [1, 0, 7, 0]).concat(this.offersConnect ? [8, 1] : []).concat(this.offersDatagrams ? [0x33, 1] : []);
    this.send(Type.Settings, new Uint8Array(settings));
    if (this.origins.length > 0) this.send(Type.Origin, this.origins);
  }

  make(link: Link, id: int): Stream {
    if ((id & 2) !== 0) return new Stream(link, id);
    if ((id & 1) !== 0 && !link.isServer) fail(link, Wrong.Creation, "server has opened a bidirectional stream");
    const message = new Message(link, id, this);
    setPriority(message, this.early.get(id) ?? "");
    this.early.delete(id);
    return message;
  }

  adopts(stream: Stream): boolean {
    if ((stream.id & 2) === 0) {
      if (stream.id < this.limit) return false;
      stream.refuse(u64(Wrong.Rejected));
      return true;
    }
    stream.watcher = new Listener(this, stream);
    stream.wantRead(true);
    return true;
  }

  lost(stream: Stream): void {
    if (stream.isCritical) fail(stream.link, Wrong.ClosedCritical, "critical stream closed");
  }

  claim(role: int): boolean {
    const isFirst = (this.claimed & (1 << role)) === 0;
    this.claimed |= 1 << role;
    return isFirst;
  }

  /** Some name the last one that they have accepted. */
  isPastLimit(id: int): boolean {
    return id > this.limitOfPeer;
  }

  get allowsRequests(): boolean {
    return this.limitOfPeer === MOST && this.limit === MOST;
  }

  get takesDatagrams(): boolean | null {
    return this.hasSettings ? this.hasDatagrams : null;
  }

  goAway(): void {
    const link = this.link;
    if (link === null || this.limit !== MOST || !link.isServer) return;
    this.limit = 4 * link.quotas[0].seen;
    this.send(Type.GoAway, head(this.limit, 0).subarray(0, sizeOfVarint(this.limit)));
  }

  tellPriority(stream: Stream): void {
    const field = "u=" + stream.urgency + (stream.isIncremental ? ", i" : "");
    const out = new Out(new Uint8Array(24));
    out.varint(stream.id);
    out.add(new TextEncoder().encode(field));
    this.send(Type.Priority, out.written());
  }

  private takeSettings(c: Cursor): void {
    const seen = new Set<int>();
    while (c.left > 0) {
      const id = c.varint(), value = c.varint();
      if (seen.has(id) || (id >= 2 && id <= 5) || ((id === 8 || id === 0x33) && value > 1)) return fail(this.link!, Wrong.Settings, "invalid setting " + id);
      seen.add(id);
      if (id === 0x33) this.hasDatagrams = value === 1;
    }
  }

  private wentAway(id: int): void {
    const link = this.link!;
    if (id > this.limitOfPeer || (!link.isServer && (id & 3) !== 0)) return fail(link, Wrong.Id, "invalid ID in GOAWAY");
    const isFirst = this.limitOfPeer === MOST;
    this.limitOfPeer = id;
    if (isFirst) link.watcher?.wentAway();
    if (!link.isServer) for (const s of [...link.streams.values()]) if (s instanceof Message && s.id > id) s.reject();
  }

  private reprioritize(c: Cursor): void {
    const link = this.link!, id = c.varint(), field = latin1(c.take(c.left));
    if ((id & 3) !== 0 || id >= 4 * link.quotas[0].granted) return fail(link, Wrong.Id, "invalid ID in PRIORITY_UPDATE");
    const stream = link.streams.get(id);
    if (stream !== undefined) (stream.isIncremental = false), (stream.urgency = 3), setPriority(stream, field);
    else if (this.early.size < 128 && !link.quotas[0].over.has(id >> 2)) this.early.set(id, field);
  }

  /** A frame on the control stream */
  obey(type: int, payload: Bytes): void {
    const link = this.link!, c = new Cursor(payload);
    if (!this.hasSettings && type !== Type.Settings) return fail(link, Wrong.MissingSettings, "first frame is not SETTINGS");
    const isWrong = type <= Type.Headers || type === Type.PushPromise || (type === Type.Settings && this.hasSettings) || isReserved(type);
    if (isWrong || ((type === Type.MaxPush || type === Type.Priority) && !link.isServer)) return fail(link, Wrong.Unexpected, "unexpected frame type " + type);
    this.hasSettings = true;
    try {
      if (type === Type.Settings) this.takeSettings(c);
      else if (type === Type.GoAway) this.wentAway(c.varint());
      else if (type === Type.Priority) this.reprioritize(c);
      else if (type === Type.Origin && !link.isServer) link.watcher?.origins(payload);
    } catch {
      fail(link, Wrong.Frame, "malformed frame of type " + type);
    }
  }
}

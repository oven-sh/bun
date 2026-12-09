"use dough";
// RFC 9113. It neither reads nor writes by itself.
import { latin1 } from "dough";
import { Queue } from "../net/queue.ts";
import { Section } from "./fields.ts";
import { Field } from "./hpack.ts";
import { Code, Flag, Kind, LAST_ID, Outbound, PREFACE } from "./outbound.ts";
import { Allowance, LARGEST_WINDOW, ResetBy, Settings, State, Stream } from "./stream.ts";
import { wordAt } from "./wire.ts";

/** As nghttp2 numbers them */
export const enum Fault {
  Protocol = -505,
  Closed = -510,
  FlowControl = -524,
  NoPreface = -903,
  Flooded = -904,
  TooManyContinuations = -905,
}

const enum Fate {
  Delivered,
  TooLate,
  OneTooMany,
  TooCostly,
}

const HEAD = 9;
const MOST_ACKS = 1000;
const MOST_CONTINUATIONS = 8;

function halfAt(bytes: Uint8Array, at: int): u16 {
  return (bytes[at] << 8) | bytes[at + 1];
}

/** A header section that is coming in */
class Block {
  continuations = 0;

  constructor(
    readonly carrier: u32,
    readonly id: u32,
    readonly flags: u8,
    readonly isRequest: boolean,
    readonly fate: Fate,
    readonly isPromise: boolean,
  ) {}
}

export abstract class Connection<S extends Stream> extends Outbound<S> {
  /** The beginning of a frame */
  private readonly partial = new Queue();
  /** What has come while something else was being read */
  private readonly later = new Queue();
  private readonly fragments = new Queue();
  private block: Block | null = null;
  private greeted: int = 0;
  protected isOver = false;
  private isFlooded = false;
  private confirmedFrame: u32 = 16384;
  private acks = 0;
  private invalid = 0;
  private fed: S[] = [];
  /** Of the data frame that is coming in */
  private receiver: u32 = 0;
  private dataLeft: int = 0;
  private paddingLeft: int = 0;
  private dataEnds = false;
  private readonly ourResets = new Allowance(1000, 33);
  private readonly glitches = new Allowance(10000, 330);
  theirResets = new Allowance(1000, 33);
  framesReceived = 0;
  longestSection: u32 = 65535;
  /** As far as the other side knows */
  allowsPush = true;
  mostFields: number = 128;
  mostSettings: number = 32;
  mostInvalid: number = 1000;
  isStrict = true;

  protected abstract gotSection(s: S, fields: Field[], flags: u8, isPromise: boolean): void;
  protected abstract gotData(s: S | undefined, bytes: Uint8Array): void;
  protected abstract canceled(s: S): void;
  protected abstract confirmed(settings: Settings): void;
  protected abstract gotSettings(settings: Settings): void;
  protected abstract gotCustom(id: u16, value: u32): void;
  protected abstract gotPing(payload: Uint8Array, isAck: boolean): void;
  protected abstract pingedUnasked(): void;
  protected abstract gotGoAway(code: u32, lastId: u32, why: Uint8Array): void;
  protected abstract gotAlternative(id: u32, origin: string, value: string): void;
  protected abstract gotOrigins(origins: string[]): void;
  protected abstract gotTooMuchNonsense(): void;

  receive(bytes: Uint8Array): void {
    if (this.isOver) return;
    if (this.isReading) return this.later.add(bytes);
    this.isReading = true;
    if (!this.isBlocked) this.acks = 0;
    this.reads = (this.reads % 4294967295) + 1;
    this.take(bytes);
    while (this.later.length > 0 && !this.isOver) this.take(this.later.take());
    if (this.later.hasGap || this.partial.hasGap || this.fragments.hasGap) this.fault(Code.Internal, "out of memory");
    this.replenish();
    this.isReading = false;
    this.forgetFinished();
    this.flush();
  }

  private missing(): int {
    const held = this.partial.waiting();
    return held.length < HEAD ? HEAD - held.length : HEAD + (wordAt(held, 0) >>> 8) - held.length;
  }

  private take(bytes: Uint8Array): void {
    let at = 0;
    while (this.partial.length > 0 && at < bytes.length && !this.isOver) {
      const missing = this.missing(),
        count = Math.min(missing, bytes.length - at);
      this.partial.add(bytes.subarray(at, at + count));
      at += count;
      if (count < missing) return;
      const all = this.partial.take();
      this.hold(all.subarray(this.frames(all)));
    }
    if (at < bytes.length) this.hold(bytes.subarray(at + this.frames(bytes.subarray(at))));
  }

  /** The start of a frame */
  private hold(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    this.partial.expect(HEAD + (bytes.length < HEAD ? 0 : Math.min(wordAt(bytes, 0) >>> 8, 16384)));
    this.partial.add(bytes);
  }

  /** How much it has used */
  private frames(bytes: Uint8Array): int {
    let at = this.isServer && this.greeted < PREFACE.length ? this.preface(bytes) : 0;
    at += this.moreData(bytes.subarray(at));
    while (bytes.length - at >= HEAD && !this.isOver) {
      const first = wordAt(bytes, at),
        length = first >>> 8,
        kind = first & 255,
        flags = bytes[at + 4],
        id = wordAt(bytes, at + 5) & LAST_ID;
      const start = at + HEAD;
      if (length > Math.max(this.local.longestFrame, this.confirmedFrame)) {
        this.fault(Code.FrameSize, "frame exceeds SETTINGS_MAX_FRAME_SIZE");
      } else if (
        kind === Kind.Data &&
        id !== 0 &&
        this.block === null &&
        (length === 0 || start < bytes.length || (flags & Flag.Padded) === 0)
      ) {
        at = start + this.data(id, flags, length, bytes.subarray(start));
      } else if (length <= bytes.length - start) {
        this.dispatch(kind, flags, id, bytes.subarray(start, (at = start + length)));
      } else {
        break;
      }
      if (this.isFlooded) this.fault(Code.Calm, "too many stream resets", Fault.Flooded);
    }
    return this.isOver ? bytes.length : at;
  }

  private preface(bytes: Uint8Array): int {
    const count = Math.min(PREFACE.length - this.greeted, bytes.length);
    if (latin1(bytes.subarray(0, count)) !== PREFACE.slice(this.greeted, this.greeted + count)) {
      this.fault(Code.Protocol, "invalid connection preface", Fault.NoPreface);
    }
    this.greeted += count;
    return count;
  }

  private fault(code: Code, why: string, fault: Fault = Fault.Protocol): void {
    if (this.isOver) return;
    this.isOver = true;
    this.goAway(code, this.lastPeerId, why);
    this.broke(fault, why);
  }

  private replenish(): void {
    if (this.isOver) return;
    this.sendWindow(0, this.intake.take());
    for (const s of this.fed.splice(0)) {
      s.wasFed = false;
      if (!s.isPaused && !s.isClosed) this.sendWindow(s.id, s.intake.take());
    }
  }

  private noteFed(s: S): void {
    if (s.wasFed || !s.intake.isHalfUsed) return;
    this.fed.push(s);
    s.wasFed = true;
  }

  setPaused(s: S, isPaused: boolean): void {
    s.isPaused = isPaused;
    if (isPaused) return;
    if (this.isReading) this.noteFed(s);
    else if (!s.isClosed) this.sendWindow(s.id, s.intake.take());
    this.flush();
  }

  private continuation(block: Block, flags: u8, payload: Uint8Array): void {
    if (++block.continuations > MOST_CONTINUATIONS) return this.fault(Code.Internal, "too many CONTINUATION frames", Fault.TooManyContinuations);
    if (this.fragments.length + payload.length > Math.max(this.longestSection, 65536)) return this.fault(Code.Compression, "header block too large");
    this.fragment(block, flags, payload);
  }

  private dispatch(kind: u8, flags: u8, id: u32, payload: Uint8Array): void {
    if (kind !== Kind.GoAway) this.framesReceived++;
    const block = this.block;
    if (block === null ? kind === Kind.Continuation : kind !== Kind.Continuation || id !== block.carrier)
      return this.fault(Code.Protocol, "CONTINUATION frame out of sequence");
    if (block !== null) return this.continuation(block, flags, payload);
    const isForAll = kind === Kind.Settings || kind === Kind.Ping || kind === Kind.GoAway;
    if (kind <= Kind.Continuation && kind !== Kind.Window && isForAll !== (id === 0))
      return this.fault(Code.Protocol, "frame on the wrong kind of stream");
    const isAck = (flags & Flag.Ack) !== 0;
    const fixed = kind === Kind.Priority ? 5 : kind === Kind.Reset || kind === Kind.Window ? 4 : kind === Kind.Ping ? 8 : payload.length;
    if (payload.length !== fixed || (kind === Kind.GoAway && fixed < 8) || (kind === Kind.Settings && isAck && fixed > 0))
      return this.fault(Code.FrameSize, "frame has the wrong length for its type");
    switch (kind) {
      case Kind.Headers:
        return this.headers(flags, id, payload);
      case Kind.Reset:
        return this.wasReset(id, wordAt(payload, 0));
      case Kind.Settings:
        return isAck ? this.settingsConfirmed() : this.settings(payload);
      case Kind.Promise:
        return this.promise(flags, id, payload);
      case Kind.Ping:
        return this.pinged(payload, isAck);
      case Kind.GoAway:
        return this.toldToGoAway(payload);
      case Kind.Window:
        return this.widened(id, wordAt(payload, 0) & LAST_ID);
      case Kind.Alternative:
        return this.alternative(id, payload);
      case Kind.Origin:
        return this.origins(flags, id, payload);
      default:
        return this.noteGlitch();
    }
  }

  // ── about the connection ──

  private noteAck(): void {
    if (++this.acks >= MOST_ACKS) this.fault(Code.Calm, "too many outbound control frames queued", Fault.Flooded);
  }

  /** Something has been ignored. */
  private noteGlitch(): void {
    if (!this.glitches.spend()) this.fault(Code.Calm, "too many ignored frames");
  }

  private settingsConfirmed(): void {
    const settings = this.unconfirmed.shift();
    if (settings === undefined) return this.fault(Code.Protocol, "SETTINGS: unexpected ACK");
    const more = settings.window - this.confirmedWindow;
    for (const s of more === 0 ? [] : [...this.streams.values()]) {
      s.intake.size += more;
      this.noteFed(s);
    }
    this.confirmedWindow = settings.window;
    this.confirmedFrame = settings.longestFrame;
    this.longestSection = settings.longestSection;
    this.allowsPush = settings.allowsPush !== 0;
    if ((settings.said & 2) !== 0) {
      this.decoder.limitTo(
        this.unconfirmed.reduce<int>((most, s) => ((s.said & 2) !== 0 ? Math.max(most, s.tableSize) : most), settings.tableSize),
      );
    }
    this.confirmed(settings);
  }

  private settings(payload: Uint8Array): void {
    if (payload.length % 6 !== 0) return this.fault(Code.FrameSize, "SETTINGS length is not a multiple of 6");
    if (payload.length / 6 > this.mostSettings) return this.fault(Code.Calm, "SETTINGS: too many settings entries");
    for (let at = 0; at < payload.length; at += 6) {
      const id = halfAt(payload, at),
        value = wordAt(payload, at + 2);
      if (id === 4 && value > LARGEST_WINDOW) return this.fault(Code.FlowControl, "SETTINGS value out of range");
      const isWrong = id === 5 ? value < 16384 || value > 16777215 : (id === 2 || id === 8 || id === 9) && value > 1;
      if (isWrong) return this.fault(Code.Protocol, "SETTINGS value out of range");
    }
    const settings = this.remote,
      before = settings.window;
    for (let at = 0; at < payload.length; at += 6) {
      const id = halfAt(payload, at),
        value = wordAt(payload, at + 2);
      if (id === 8 && value < settings.allowsProtocol)
        return this.fault(Code.Protocol, "SETTINGS: server attempted to disable enableConnectProtocol");
      if (id === 1) this.encoder.limitTo(value);
      if (id === 0 || id === 7 || id > 9) this.gotCustom(id, value);
      settings.set(id, value);
    }
    const more = settings.window - before;
    for (const s of more === 0 ? [] : [...this.streams.values()]) {
      if (!s.isClosed && !this.widen(s, more))
        return this.fault(Code.FlowControl, "SETTINGS: stream flow-control window overflow", Fault.FlowControl);
    }
    this.acknowledgeSettings();
    this.noteAck();
    if (this.isOver) return;
    if (more > 0) this.flushIfWaiting();
    this.gotSettings(settings);
  }

  private pinged(payload: Uint8Array, isAck: boolean): void {
    if (isAck && this.pings === 0) return this.pingedUnasked();
    if (isAck) this.pings--;
    else this.frame(Kind.Ping, Flag.Ack, 0, payload);
    this.gotPing(payload, isAck);
    if (!isAck) this.noteAck();
  }

  private toldToGoAway(payload: Uint8Array): void {
    const lastId = wordAt(payload, 0) & LAST_ID;
    if (lastId > 0 && (lastId % 2 === 0) !== this.isServer) return this.fault(Code.Protocol, "GOAWAY: invalid last_stream_id");
    this.gotGoAway(wordAt(payload, 4), lastId, payload.subarray(8));
  }

  private widened(id: u32, more: u32): void {
    const s = this.inbound(id);
    const isLive = s !== null && s.resetBy === ResetBy.Nobody;
    if (more === 0 && isLive) return this.turnDown(id, Code.Protocol);
    if (more === 0 && id !== 0 && (s !== null || this.hasExisted(id))) return this.noteGlitch();
    if (more === 0) return this.fault(Code.Protocol, "WINDOW_UPDATE with 0 increment");
    if (id !== 0 && !isLive) return;
    if (this.widen(s, more)) return this.flushIfWaiting();
    if (id === 0) this.fault(Code.FlowControl, "connection flow-control window overflow");
    else this.turnDown(id, Code.FlowControl);
  }

  private alternative(id: u32, payload: Uint8Array): void {
    if (this.isServer) return this.noteGlitch();
    const end = payload.length < 2 ? 2 : 2 + halfAt(payload, 0);
    if (end > payload.length || (id === 0) === (end === 2)) return;
    this.gotAlternative(id, latin1(payload.subarray(2, end)), latin1(payload.subarray(end)));
  }

  private origins(flags: u8, id: u32, payload: Uint8Array): void {
    if (id !== 0 || this.isServer || (flags & 0xf0) !== 0) return this.noteGlitch();
    const origins: string[] = [];
    for (let at = 2; at <= payload.length && halfAt(payload, at - 2) <= payload.length - at; at += 2 + halfAt(payload, at - 2)) {
      origins.push(latin1(payload.subarray(at, at + halfAt(payload, at - 2))));
    }
    if (origins.length > 0) this.gotOrigins(origins);
  }

  // ── about a stream ──

  /** Once the read is over in which it has been closed, only its number is left to go by. */
  private inbound(id: u32): S | null {
    const s = this.streams.get(id);
    return s !== undefined && (!s.isClosed || s.closedInRead === this.reads) ? s : null;
  }

  private hasExisted(id: u32): boolean {
    return id <= this.lastPeerId || id <= this.lastId;
  }

  private spend(allowance: Allowance): void {
    if (this.isServer && !this.isFlooded) this.isFlooded = !allowance.spend();
  }

  private lose(s: S, code: u32): void {
    if (code === Code.Cancel) this.canceled(s);
    else this.failed(s, code);
    s.wasToldClosed = true;
    this.dropWaiting(s);
  }

  /** `counts`: as a request that has been rejected */
  private turnDown(id: u32, code: Code, counts: boolean = false): void {
    const s = this.inbound(id);
    this.sendReset(id, code);
    if (s !== null && s.hasFinalHeaders && s.resetBy === ResetBy.Nobody) this.spend(this.ourResets);
    if (s !== null) s.resetBy ||= ResetBy.Us;
    const isLost = s !== null && this.close(s);
    const isEnough = counts && ++this.rejected >= this.mostRejected;
    if (isEnough) this.goAway(Code.Calm, this.lastPeerId, "ENHANCE_YOUR_CALM");
    if (isLost && s !== null) this.lose(s, code);
    if (isEnough) this.broke(Code.Calm, "ENHANCE_YOUR_CALM");
  }

  private wasReset(id: u32, code: u32): void {
    const s = this.inbound(id);
    if (s === null) return this.hasExisted(id) ? undefined : this.fault(Code.Protocol, "RST_STREAM on idle stream");
    if (s.resetBy === ResetBy.Peer) return;
    s.resetBy = ResetBy.Peer;
    if (id % 2 === 1 && (!this.saidGoAway || s.cameAfterGoAway)) this.spend(this.theirResets);
    if (this.close(s)) this.lose(s, code);
  }

  private noteNonsense(): void {
    if (this.invalid++ <= this.mostInvalid) return;
    this.isOver = true;
    this.gotTooMuchNonsense();
  }

  private endOf(s: S): void {
    if (s.isClosed) return;
    if (s.state === State.Open) s.state = State.HalfClosedRemote;
    else if (s.state === State.HalfClosedLocal) this.close(s);
    const isClosed = s.isClosed;
    this.ended(s);
    if (!isClosed) return;
    s.wasToldClosed = true;
    this.dropWaiting(s);
  }

  /** Where it ends, or -1 */
  private withoutPadding(flags: u8, payload: Uint8Array, length: int): int {
    if ((flags & Flag.Padded) === 0) return length;
    if (length === 0 || payload[0] >= length) this.fault(Code.Protocol, "padding exceeds the frame payload");
    return this.isOver ? -1 : length - payload[0];
  }

  private fateOfRequest(id: u32): Fate {
    this.lastPeerId = id;
    if (this.usesTooMuch) return Fate.TooCostly;
    this.lastId = Math.max(this.lastId, id);
    if (this.openByPeer < this.local.mostStreams) return Fate.Delivered;
    this.sendReset(id, Code.Refused);
    this.noteNonsense();
    return Fate.OneTooMany;
  }

  private headers(flags: u8, id: u32, payload: Uint8Array): void {
    const end = this.withoutPadding(flags, payload, payload.length);
    const start = ((flags & Flag.Padded) !== 0 ? 1 : 0) + ((flags & Flag.Priority) !== 0 ? 5 : 0);
    if (end < 0) return;
    if (start > end) return this.fault(Code.FrameSize, "HEADERS priority fields are truncated");
    if (this.isServer && id % 2 === 0) return this.fault(Code.Protocol, "invalid stream id for HEADERS");
    const s = this.inbound(id);
    const opens = s === null && this.isServer && id > this.lastPeerId;
    if (s === null && !opens && !this.hasExisted(id)) return this.fault(Code.Protocol, "HEADERS on idle stream");
    const fate = opens ? this.fateOfRequest(id) : s === null || s.inbound === State.Closed ? Fate.TooLate : Fate.Delivered;
    if (this.isOver) return;
    if (s?.inbound === State.HalfClosedRemote) return this.fault(Code.Closed, "HEADERS: stream closed", Fault.Closed);
    if (s?.state === State.ReservedLocal) return this.fault(Code.Protocol, "HEADERS in invalid stream state");
    if (s?.state === State.Idle) s.state = State.Open;
    else if (s?.state === State.ReservedRemote) s.state = State.HalfClosedLocal;
    if (opens && fate === Fate.Delivered) {
      const made = this.insert(id, State.Open);
      made.cameAfterGoAway = this.saidGoAway;
      this.started(made);
    }
    this.fragment(new Block(id, id, flags, opens, fate, false), flags, payload.subarray(start, end));
  }

  private promise(flags: u8, id: u32, payload: Uint8Array): void {
    const end = this.withoutPadding(flags, payload, payload.length),
      start = (flags & Flag.Padded) !== 0 ? 5 : 4;
    if (end < 0) return;
    if (start > end) return this.fault(Code.FrameSize, "PUSH_PROMISE has no promised stream id");
    if (this.isServer) return this.fault(Code.Protocol, "server received PUSH_PROMISE");
    const isWanted = this.local.allowsPush !== 0;
    if (!isWanted && !this.allowsPush) return this.fault(Code.Protocol, "PUSH_PROMISE with push disabled");
    const promised = wordAt(payload, start - 4) & LAST_ID;
    if (promised % 2 === 1 || promised <= this.lastPeerId) return this.fault(Code.Protocol, "PUSH_PROMISE invalid promised stream id");
    const fate = isWanted && !this.saidGoAway ? Fate.Delivered : Fate.TooLate;
    if (fate === Fate.Delivered) this.insert(promised, State.ReservedRemote);
    this.lastPeerId = promised;
    if (!isWanted) this.sendReset(promised, Code.Cancel);
    this.fragment(new Block(id, promised, 0, true, fate, true), flags, payload.subarray(start, end));
  }

  private fragment(block: Block, flags: u8, bytes: Uint8Array): void {
    const isWhole = (flags & Flag.Whole) !== 0;
    if (isWhole && this.block === null) return this.section(block, bytes);
    this.fragments.add(bytes);
    this.block = isWhole ? null : block;
    if (isWhole) this.section(block, this.fragments.take());
  }

  /** How long the body is going to be, or -1 */
  private lengthAfter(section: Section, s: S): number {
    if (this.isServer) return section.isConnect ? -1 : section.length;
    if (section.isInformational || s.method === "") return -1;
    if (s.method === "HEAD" || section.status === "204" || section.status === "304") return 0;
    return s.method === "CONNECT" ? -1 : section.length;
  }

  private section(block: Block, bytes: Uint8Array): void {
    const { id, fate, isPromise, isRequest } = block,
      isLast = (block.flags & Flag.Last) !== 0,
      s = this.inbound(id);
    const isTrailer = !isPromise && s?.hasFinalHeaders === true;
    const section = new Section(this.isServer || isPromise, isTrailer, !this.isServer || this.local.allowsProtocol !== 0, this.isStrict);
    section.hasHost = s?.hasHost === true;
    section.isMalformed = isTrailer && !isLast;
    let size = 0;
    let count = 0;
    const makesSense = this.decoder.read(bytes, f => {
      size += f.size;
      if (++count <= this.mostFields && size <= this.longestSection && fate === Fate.Delivered) section.add(f);
      return true;
    });
    if (!makesSense) return this.fault(Code.Compression, "HPACK decode error");
    if (fate === Fate.OneTooMany) return;
    if (fate === Fate.TooCostly) return this.turnDown(id, Code.Calm, true);
    if (fate === Fate.TooLate || s === null) return this.noteGlitch();
    if (isRequest && id > this.lastAccepted) {
      this.noteGlitch();
      return this.isOver ? undefined : this.turnDown(id, Code.Refused);
    }
    const isTooLarge = count > this.mostFields || size > this.longestSection;
    const isWhole = isRequest ? section.isWholeRequest() : this.isServer || isTrailer || section.status !== "";
    let isMalformed = section.isMalformed || !isWhole || (isPromise && section.isConnect) || (section.isInformational && isLast);
    if (!isPromise && !isMalformed && !isTooLarge) {
      s.hasHost = section.hasHost;
      if (s.expected < 0) s.expected = this.lengthAfter(section, s);
      isMalformed = isLast && s.expected >= 0 && s.expected !== s.received;
    }
    if (isMalformed && !isTooLarge) this.noteNonsense();
    if (this.isOver) return;
    if (isMalformed || isTooLarge) return this.turnDown(id, isTooLarge ? Code.Calm : Code.Protocol, isRequest);
    if (isRequest && !s.isClosed) this.requestBytes += s.requestBytes = size;
    if (isPromise) s.method = section.method;
    else s.hasFinalHeaders ||= !section.isInformational;
    if (isRequest || !this.isServer) this.rejected = 0;
    this.gotSection(s, section.fields, block.flags, isPromise);
    if (isLast) this.endOf(s);
  }

  /** Whether `count` bytes, of a frame that has `length`, are passed on */
  private admits(id: u32, length: int, count: int): boolean {
    const s = this.inbound(id);
    if (s === null ? this.hasExisted(id) : s.resetBy !== ResetBy.Nobody) return false;
    if (s === null) this.noteGlitch();
    if (this.isOver) return false;
    if (s === null || (s.inbound !== State.Open && s.inbound !== State.HalfClosedLocal)) return this.turnDown(id, Code.Closed), false;
    if (!this.isServer && !s.hasFinalHeaders) return this.turnDown(id, Code.Protocol), false;
    s.intake.used += length;
    this.noteFed(s);
    if (length > 0 && s.intake.used > Math.max(s.intake.size, this.confirmedWindow, this.local.window))
      return this.fault(Code.FlowControl, "stream flow-control window exceeded"), false;
    s.received += count;
    if (s.expected >= 0 && s.received > s.expected) return this.turnDown(id, Code.Protocol), false;
    return true;
  }

  /** `bytes` can have less than the `length` of the frame, or more. How much it has used. */
  private data(id: u32, flags: u8, length: int, bytes: Uint8Array): int {
    this.framesReceived++;
    const end = this.withoutPadding(flags, bytes, length),
      start = (flags & Flag.Padded) !== 0 ? 1 : 0;
    if (end < 0) return 0;
    this.intake.used += length;
    if (this.intake.used > this.intake.size) this.fault(Code.FlowControl, "connection flow-control window exceeded");
    else if (length === 0 && (flags & Flag.Last) === 0) this.noteNonsense();
    if (this.isOver) return 0;
    this.receiver = this.admits(id, length, end - start) ? id : 0;
    this.dataLeft = end - start;
    this.paddingLeft = length - end;
    this.dataEnds = (flags & Flag.Last) !== 0;
    return start + this.moreData(bytes.subarray(start));
  }

  private moreData(bytes: Uint8Array): int {
    const count = Math.min(bytes.length, this.dataLeft),
      skipped = Math.min(bytes.length - count, this.paddingLeft),
      id = this.receiver;
    this.dataLeft -= count;
    this.paddingLeft -= skipped;
    if (id === 0) return count + skipped;
    if (count > 0) this.gotData(this.streams.get(id), bytes.subarray(0, count));
    if (this.dataLeft + this.paddingLeft > 0) return count + skipped;
    this.receiver = 0;
    const s = this.dataEnds ? this.inbound(id) : null;
    if (s === null) return count + skipped;
    if (s.expected >= 0 && s.expected !== s.received) this.turnDown(id, Code.Protocol);
    else this.endOf(s);
    return count + skipped;
  }
}

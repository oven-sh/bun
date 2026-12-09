"use dough";
// The half of a connection that sends
import { Task } from "../net/poller.ts";
import { Queue } from "../net/queue.ts";
import { Decoder, Encoder, Field } from "./hpack.ts";
import { Intake, LARGEST_WINDOW, Padding, ResetBy, Settings, State, Stream, USUAL_WINDOW } from "./stream.ts";

export const enum Kind {
  Data,
  Headers,
  Priority,
  Reset,
  Settings,
  Promise,
  Ping,
  GoAway,
  Window,
  Continuation,
  Alternative,
  Origin = 12,
}

export const enum Flag {
  Last = 1,
  Ack = 1,
  Whole = 4,
  Padded = 8,
  Priority = 32,
}

export const enum Code {
  None,
  Protocol,
  Internal,
  FlowControl,
  Closed = 5,
  FrameSize,
  Refused,
  Cancel,
  Compression,
  Calm = 11,
}

export const PREFACE = "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";
export const LAST_ID = 2147483647;
export const LONGEST_DATA = 16384 - 10;
/** What is put together before it is handed on */
const BATCH = 131072;
const CORKED = 16384;
const NOTHING = new Uint8Array(0);
const COST_OF_STREAM = 590;

export class Custom {
  constructor(
    readonly id: u16,
    public value: u32,
  ) {}
}

export abstract class Outbound<S extends Stream> implements Alone {
  /** Whole frames */
  readonly out = new Queue();
  /** Whoever transmits has not got rid of it all. */
  isBlocked = false;
  readonly streams = new Map<u32, S>();
  local = new Settings();
  remote = new Settings();
  customToSend: Custom[] = [];
  protected readonly unconfirmed: Settings[] = [];
  protected readonly decoder = new Decoder();
  protected readonly encoder = new Encoder();
  readonly intake = new Intake(USUAL_WINDOW);
  protected room: number = USUAL_WINDOW;
  protected confirmedWindow: u32 = USUAL_WINDOW;
  /** Nothing is forgotten meanwhile. */
  protected isReading = false;
  protected reads: u32 = 0;
  private finished: S[] = [];
  private blank: S | null = null;
  private isSending = false;
  openLocal: int = 0;
  openByPeer: int = 0;
  protected requestBytes: int = 0;
  private sending: S[] = [];
  private readonly encoded = new Queue();
  private isDue = false;
  protected saidGoAway = false;
  /** The lowest that has been said */
  protected lastAccepted: u32 = LAST_ID;
  rejected = 0;
  protected pings = 0;
  /** As it was last set */
  window: u32 = USUAL_WINDOW;
  waitingBytes: int = 0;
  framesSent = 0;
  lastId: u32 = 0;
  lastPeerId: u32 = 0;
  padding: Padding = Padding.None;
  mostPings: number = 10;
  mostRejected: number = 100;
  mostMemory: number = 10;

  constructor(readonly isServer: boolean) {}

  /** Takes from `out` and sets `isBlocked`. How much went. */
  protected abstract transmit(): int;
  /** `due` is to be called. */
  protected abstract flushLater(): void;
  /** Before a frame is made up. Anything can happen in it. */
  abstract cork(): void;
  /** They then get little at a time. */
  protected get writesRunScripts(): boolean {
    return false;
  }
  protected abstract newStream(id: u32): S;
  protected abstract started(s: S): void;
  /** Whether somebody may still ask for it */
  protected abstract isHeld(s: S): boolean;
  protected abstract ended(s: S): void;
  protected abstract failed(s: S, code: u32): void;
  protected abstract wantsTrailers(s: S): void;
  /** `code` is negative if it is about what has come in. */
  protected abstract broke(code: int, why: string): void;

  // ── frames ──

  private word(n: u32): void {
    const room = this.out.room(4);
    room[0] = n >>> 24;
    room[1] = n >>> 16;
    room[2] = n >>> 8;
    room[3] = n;
    this.out.wrote(4);
  }

  private half(n: int): void {
    const room = this.out.room(2);
    room[0] = n >> 8;
    room[1] = n;
    this.out.wrote(2);
  }

  private zeros(count: u8): void {
    this.out.room(count).fill(0, 0, count);
    this.out.wrote(count);
  }

  private byte(n: u8): void {
    this.out.room(1)[0] = n;
    this.out.wrote(1);
  }

  private head(kind: Kind, flags: u8, id: u32, length: int): void {
    this.framesSent++;
    this.word(((length << 8) | kind) >>> 0);
    this.byte(flags);
    this.word(id);
    this.haveFlushed();
  }

  private haveFlushed(): void {
    if (this.isDue) return;
    this.isDue = true;
    this.flushLater();
  }

  protected frame(kind: Kind, flags: u8, id: u32, payload: Uint8Array): void {
    this.cork();
    this.head(kind, flags, id, payload.length);
    this.out.add(payload);
  }

  protected acknowledgeSettings(): void {
    this.frame(Kind.Settings, Flag.Ack, 0, NOTHING);
  }

  sendReset(id: u32, code: u32): void {
    this.cork();
    this.head(Kind.Reset, 0, id, 4);
    this.word(code);
  }

  protected sendWindow(id: u32, more: number): void {
    if (more <= 0) return;
    this.cork();
    this.head(Kind.Window, 0, id, 4);
    this.word(more >>> 0);
  }

  goAway(code: u32, lastId: u32, why: string): void {
    this.cork();
    this.saidGoAway = true;
    this.lastAccepted = Math.min(this.lastAccepted, lastId);
    this.head(Kind.GoAway, 0, 0, 8 + why.length);
    this.word(this.lastAccepted);
    this.word(code);
    this.out.addLatin1(why);
  }

  get mayPing(): boolean {
    return this.pings < this.mostPings;
  }

  /** `payload` has 8 bytes. */
  ping(payload: Uint8Array): void {
    this.pings++;
    this.frame(Kind.Ping, 0, 0, payload);
  }

  sendAlternative(id: u32, origin: string, value: string): void {
    this.cork();
    this.head(Kind.Alternative, 0, id, 2 + origin.length + value.length);
    this.half(origin.length);
    this.out.addLatin1(origin + value);
  }

  sendOrigins(origins: string[]): void {
    this.cork();
    this.head(
      Kind.Origin,
      0,
      0,
      origins.reduce<int>((sum, origin) => sum + 2 + origin.length, 0),
    );
    for (const origin of origins) {
      this.half(origin.length);
      this.out.addLatin1(origin);
    }
  }

  greet(): void {
    this.cork();
    if (!this.isServer) this.out.addLatin1(PREFACE);
    this.sendSettings();
  }

  /** Those in `local` */
  sendSettings(): void {
    this.cork();
    const sent = this.local.copy();
    const all = [1, 2, 3, 4, 5, 6, 8].filter(id => ((sent.said >> id) & 1) !== 0).map(id => new Custom(id, sent.get(id)));
    this.head(Kind.Settings, 0, 0, 6 * (all.length + this.customToSend.length));
    for (const { id, value } of all.concat(this.customToSend)) {
      this.half(id);
      this.word(value);
    }
    if ((sent.said & 2) !== 0) this.decoder.allow(sent.tableSize);
    this.unconfirmed.push(sent);
  }

  setWindow(size: u32): void {
    const more = Math.max(size - this.intake.size, 0);
    this.window = size;
    this.intake.size += more;
    this.sendWindow(0, more);
  }

  // ── streams ──

  get nextId(): int {
    return Math.min(this.lastId + ((this.lastId % 2 === 0) === this.isServer ? 2 : 1), 4294967295);
  }

  get buffered(): int {
    return (this.isBlocked ? this.out.length : 0) + this.waitingBytes;
  }

  protected get usesTooMuch(): boolean {
    return this.buffered + (this.openLocal + this.openByPeer) * COST_OF_STREAM + this.requestBytes > this.mostMemory * 1048576;
  }

  protected insert(id: u32, state: State): S {
    const s = this.newStream(id);
    s.state = state;
    s.isLocal = (id % 2 === 0) === this.isServer;
    s.room = this.remote.window;
    s.intake.size = this.confirmedWindow;
    s.padding = this.padding;
    if (s.isLocal) this.openLocal++;
    else this.openByPeer++;
    this.streams.set(id, s);
    return s;
  }

  /** Its number, 0 if there are as many as the other side takes, or -1 if there are no more numbers */
  openNext(): int {
    this.cork();
    const id = this.nextId;
    if (id > LAST_ID) return -1;
    if (!this.isServer && this.openLocal >= this.remote.mostStreams) return 0;
    this.started(this.insert((this.lastId = id >>> 0), State.Idle));
    return id;
  }

  /** False if it was closed before */
  close(s: S): boolean {
    if (s.isClosed) return false;
    s.state = State.Closed;
    if (s.isLocal) this.openLocal--;
    else this.openByPeer--;
    this.requestBytes -= s.requestBytes;
    if (this.isReading) s.closedInRead = this.reads;
    this.forgetIfDone(s);
    return true;
  }

  /** Whether it is closed */
  release(s: S): boolean {
    s.isReleased = true;
    this.forgetIfDone(s);
    return s.isClosed;
  }

  private forgetIfDone(s: S): void {
    if (!s.isClosed || (!s.isReleased && this.isHeld(s))) return;
    if (this.isReading) this.finished.push(s);
    else this.forget(s.id);
  }

  /** A map holds on for a while to what it has deleted. */
  private forget(id: u32): void {
    if (this.streams.size > 1 && this.streams.has(id)) this.streams.set(id, (this.blank ??= this.newStream(0)));
    this.streams.delete(id);
  }

  protected forgetFinished(): void {
    for (const s of this.finished) this.forget(s.id);
    this.finished.length = 0;
  }

  protected forgetAll(): void {
    for (const s of this.streams.values()) s.state = State.Closed;
    this.streams.clear();
    this.openLocal = this.openByPeer = this.requestBytes = 0;
  }

  protected dropWaiting(s: S): void {
    if (!s.isWaiting) return;
    const done = s.whenSent;
    this.waitingBytes -= s.waiting.length;
    s.waiting.clear();
    s.isWaiting = false;
    s.whenSent = null;
    done?.run();
  }

  /** Not `isSaid` if the other side has never heard of it, or does not care any more */
  reset(s: S, code: u32, isSaid: boolean): void {
    if (!this.close(s)) return;
    s.resetBy = ResetBy.Us;
    s.wasToldClosed = true;
    this.dropWaiting(s);
    if (isSaid) this.sendReset(s.id, code);
    if (isSaid && code === Code.None) this.ended(s);
    else this.failed(s, code);
  }

  /** The last frame has been sent. */
  closeLocally(s: S, tells: boolean = true): State {
    if (s.state === State.Open) s.state = State.HalfClosedLocal;
    else if (s.state === State.HalfClosedRemote) this.close(s);
    const state = s.state;
    if (state === State.Closed) {
      s.wasToldClosed = true;
      this.dropWaiting(s);
    }
    if (tells || state !== State.HalfClosedLocal) this.ended(s);
    return state;
  }

  // ── header sections ──

  private get longestFrame(): int {
    return this.remote.longestFrame;
  }

  private continueBlock(id: u32, first: int): void {
    for (let count = first; ; count = this.longestFrame) {
      this.out.add(this.encoded.waiting().subarray(0, count));
      this.encoded.drop(count);
      if (this.encoded.length === 0) return;
      const next = Math.min(this.encoded.length, this.longestFrame);
      this.head(Kind.Continuation, next === this.encoded.length ? Flag.Whole : 0, id, next);
    }
  }

  private encode(fields: Field[]): void {
    this.encoder.write(fields, this.encoded);
    this.out.hasGap ||= this.encoded.hasGap;
  }

  sendHeaders(s: S, fields: Field[], isLast: boolean, pads: boolean): void {
    this.encode(fields);
    const length = this.encoded.length,
      most = this.longestFrame;
    const padding = pads && length < most ? s.paddingFor(length, most - 1) : 0;
    const flags = (isLast ? Flag.Last : 0) | (length <= most ? Flag.Whole : 0) | (padding && Flag.Padded);
    if (s.state === State.Idle) s.state = State.Open;
    else if (s.state === State.ReservedLocal) s.state = State.HalfClosedRemote;
    this.head(Kind.Headers, flags, s.id, Math.min(length, most) + (padding && padding + 1));
    if (padding > 0) this.byte(padding);
    this.continueBlock(s.id, most);
    this.zeros(padding);
  }

  sendPromise(parent: u32, promised: S, fields: Field[]): void {
    this.encode(fields);
    const most = this.longestFrame - 4;
    promised.state = State.ReservedLocal;
    this.head(Kind.Promise, this.encoded.length <= most ? Flag.Whole : 0, parent, Math.min(this.encoded.length, most) + 4);
    this.word(promised.id);
    this.continueBlock(parent, most);
  }

  // ── data ──

  private roomFor(s: S): int {
    return Math.max(Math.min(LONGEST_DATA, this.room, s.room), 0) | 0;
  }

  /** As much of `bytes` as goes in a frame that has `room`. How much that is. */
  private dataFrame(s: S, bytes: Uint8Array, room: int, ends: boolean, pads: boolean): int {
    const count = Math.min(bytes.length, room),
      padding = count === 0 || !pads ? 0 : s.paddingFor(count, room - 1);
    const length = count + (padding && padding + 1),
      isLast = ends && count === bytes.length && !s.waitsForTrailers;
    if (count === 0 && !isLast) return 0;
    this.head(Kind.Data, (isLast ? Flag.Last : 0) | (padding && Flag.Padded), s.id, length);
    if (padding > 0) this.byte(padding);
    this.out.add(bytes.subarray(0, count));
    if (padding > 0) this.zeros(padding);
    s.room -= length;
    this.room -= length;
    return count;
  }

  /** If the window is too narrow, the other side can read its first half while the second is sent. */
  private batchFor(count: int): int {
    return count > this.room && !this.writesRunScripts ? Math.min(Math.max(this.room >> 1, 2 * LONGEST_DATA), BATCH) : BATCH;
  }

  private isHalfWay = false;

  /** How much of `bytes` it has taken, or -1 if they have to wait. */
  offer(s: S, bytes: Uint8Array, ends: boolean): int {
    const wasHalfWay = this.isHalfWay;
    this.isHalfWay = false;
    if ((this.isBlocked && !wasHalfWay) || s.isWaiting) return -1;
    const most = wasHalfWay ? BATCH : this.batchFor(bytes.length);
    this.isHalfWay = most < BATCH;
    let done = 0;
    do {
      const room = this.roomFor(s);
      if (room === 0 && bytes.length > 0) return done || -1;
      done += this.dataFrame(s, bytes.subarray(done), room, ends, true);
    } while (done < bytes.length && this.out.length < most);
    return done;
  }

  private list(s: S): void {
    if (!s.isWaiting || s.isListed) return;
    s.isListed = true;
    this.sending.push(s);
  }

  /** What was to be done for the bytes before them */
  keep(s: S, bytes: Uint8Array, whenSent: Task | null, ends: boolean): Task | null {
    const before = s.whenSent;
    s.isWaiting = true;
    this.list(s);
    this.waitingBytes -= s.waiting.length;
    s.waiting.add(bytes);
    this.waitingBytes += s.waiting.length;
    s.whenSent = whenSent;
    s.endsWhenSent = ends;
    return before;
  }

  get waitingFrames(): int {
    return this.sending.reduce<int>(
      (sum, s) => sum + (s.isWaiting ? Math.trunc((s.waiting.length + LONGEST_DATA - 1) / LONGEST_DATA) || 1 : 0),
      0,
    );
  }

  private canSendOn(s: S): boolean {
    return s.isWaiting && s.takesData && (s.waiting.length === 0 || this.roomFor(s) > 0);
  }

  private sendOn(s: S): boolean {
    if (this.canSendOn(s)) this.cork();
    if (!this.canSendOn(s)) return false;
    const count = this.dataFrame(s, s.waiting.waiting(), this.roomFor(s), s.endsWhenSent, false);
    this.waitingBytes -= count;
    s.waiting.drop(count);
    if (s.waiting.length > 0) return true;
    const { whenSent, endsWhenSent } = s;
    s.isWaiting = false;
    s.whenSent = null;
    whenSent?.run();
    if (!endsWhenSent || s.isWaiting) return true;
    if (s.waitsForTrailers) this.wantsTrailers(s);
    else this.closeLocally(s);
    return true;
  }

  /** In turns. Whether there was anything. */
  private sendWaiting(batch: int): boolean {
    const most = this.writesRunScripts ? CORKED + 1 : batch;
    let any = false;
    for (let more = true; more && this.sending.length > 0 && this.out.length < most && !this.isBlocked; any ||= more) {
      const all = this.sending;
      this.sending = [];
      more = false;
      for (const s of all) {
        s.isListed = false;
        if (!this.isBlocked && this.out.length < most && this.sendOn(s)) more = true;
        this.list(s);
      }
    }
    return any;
  }

  flush(): int {
    let written = this.transmit();
    if (this.isSending) return written;
    this.isSending = true;
    const most = this.batchFor(this.waitingBytes);
    while (!this.isBlocked && this.sendWaiting(most)) written += this.transmit();
    this.isSending = false;
    return written;
  }

  protected flushIfWaiting(): void {
    if (this.sending.length > 0) this.flush();
  }

  /** What has been put together, if it is a lot */
  relieve(): void {
    if (this.out.length > CORKED && !this.isBlocked) this.transmit();
  }

  due(): void {
    this.isDue = false;
    this.flush();
  }

  protected widen(s: S | null, more: number): boolean {
    if ((s?.room ?? this.room) + more > LARGEST_WINDOW) return false;
    if (s === null) this.room += more;
    else s.room += more;
    return true;
  }
}

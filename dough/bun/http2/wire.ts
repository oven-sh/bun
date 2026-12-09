"use dough";
// RFC 9113: what `Bun.serve` and `fetch` have in common
import { soon, Task } from "../net/poller.ts";
import { Queue } from "../net/queue.ts";
import { Rest } from "../net/rest.ts";
import { Peer, Socket } from "../net/socket.ts";
import { Decoder, Encoder, Field, Usual } from "./hpack.ts";
import { Code, Flag, Kind, LAST_ID } from "./outbound.ts";
import { LARGEST_WINDOW, USUAL_WINDOW } from "./stream.ts";

const HEAD = 9;
const USUAL_FRAME = 16384;
/** What a stream sends before it is the turn of the next */
const LONGEST_TURN = 65536;
const HIGH_WATER = 262144;
const MOST_REPLIES = 1 << 20;
const MOST_SETTINGS = 32;
export const CONNECTION_WINDOW = 1 << 24;
const NOTHING = new Uint8Array(0);
const block = new Queue();

export function wordAt(bytes: Uint8Array, at: int): u32 {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

function putWord(room: Uint8Array, at: int, n: u32): void {
  room[at] = n >>> 24;
  room[at + 1] = n >>> 16;
  room[at + 2] = n >>> 8;
  room[at + 3] = n;
}

function putHead(room: Uint8Array, length: int, kind: Kind, flags: u8, id: u32): void {
  putWord(room, 0, ((length << 8) | kind) >>> 0);
  room[4] = flags;
  putWord(room, 5, id);
}

/** What a stream has to send */
export class Sending {
  /** First this, */
  readonly backlog = new Queue();
  /** then this. */
  rest: Rest | null = null;
  /** And that is all. */
  ends = false;
  isOut = false;
  waits = false;
  hasFailed = false;

  constructor(
    readonly id: u32,
    public window: int,
  ) {}

  get left(): int {
    return this.backlog.length + (this.rest?.left ?? 0);
  }

  discard(): void {
    this.backlog.clear();
    this.rest?.discard();
    this.rest = null;
    this.isOut = true;
  }
}

class Report extends Task {
  constructor(private readonly wire: Wire) {
    super();
  }

  run(): void {
    this.wire.isDue = false;
    this.wire.send();
  }
}

/** -1 if there is more padding than frame */
function unpaddedSize(flags: u8, payload: Uint8Array): int {
  if ((flags & Flag.Padded) === 0) return payload.length;
  return payload.length === 0 || payload[0] >= payload.length ? -1 : payload.length - 1 - payload[0];
}

export abstract class Wire extends Peer implements Alone {
  protected readonly decoder = new Decoder();
  private readonly encoder = new Encoder();
  private readonly partial = new Queue();
  private readonly fragments = new Queue();
  /** The stream whose header block is incomplete, or 0 */
  private carrier: u32 = 0;
  private carrierFlags: u8 = 0;
  private pieces = 0;
  private window: int = USUAL_WINDOW;
  private frameSize: int = USUAL_FRAME;
  private taken: int = 0;
  private replies: int = 0;
  private waiting: Sending[] = [];
  /** They have nothing left, and have yet to be told. */
  private spent: Sending[] = [];
  protected firstWindow: int = USUAL_WINDOW;
  protected hasSettings = false;
  protected isReading = false;
  protected isOver = false;
  isDue = false;

  constructor(
    readonly socket: Socket,
    protected readonly longestBlock: int,
    private readonly mostPieces: int,
  ) {
    super();
  }

  /** `flags` has `Priority` if it depends on itself. */
  protected abstract gotBlock(id: u32, flags: u8, block: Uint8Array): void;
  /** `cost` includes the padding. */
  protected abstract gotData(id: u32, isLast: boolean, bytes: Uint8Array, cost: int): void;
  protected abstract gotReset(id: u32, code: u32): void;
  protected abstract gotGoAway(last: u32, code: u32): void;
  protected abstract gotSetting(id: u16, value: u32): Code;
  protected gotPong(): void {}
  /** The two ends differ in what they look at first, and in what they let pass. */
  protected abstract get isServer(): boolean;
  /** For a stream that is over */
  protected gotLateCredit(id: u32, more: u32): void {}
  protected gotTooLongBlock(): void {}
  protected abstract hasBeenOpened(id: u32): boolean;
  protected abstract sendingOf(id: u32): Sending | null;
  protected abstract allSending(): Sending[];
  /** All that it had is out. */
  protected abstract emptied(s: Sending): void;
  abstract refuse(id: u32, code: Code): void;
  protected abstract get lastHeard(): u32;
  /** All that has come in at once has been read. */
  protected deliver(): void {}
  /** After what has come in, or whatever else has made it write */
  protected abstract tidyUp(): void;

  // ── out ──

  protected frame(kind: Kind, flags: u8, id: u32, payload: Uint8Array): void {
    const out = this.socket.out;
    putHead(out.room(HEAD), payload.length, kind, flags, id);
    out.wrote(HEAD);
    out.add(payload);
  }

  protected word(kind: Kind, id: u32, n: u32): void {
    const room = this.socket.out.room(HEAD + 4);
    putHead(room, 4, kind, 0, id);
    putWord(room, HEAD, n);
    this.socket.out.wrote(HEAD + 4);
  }

  /** The other side can ask for these without end, and need not read them. */
  private countReply(size: int): void {
    if (this.socket.blocked && (this.replies += size) > MOST_REPLIES) this.fail(Code.Calm);
  }

  protected sendReset(id: u32, code: Code): void {
    this.word(Kind.Reset, id, code);
    this.countReply(HEAD + 4);
  }

  /** Numbers and values in turn */
  protected greet(settings: u32[]): void {
    const payload = new Uint8Array(settings.length * 3);
    for (let i = 0; i < settings.length; i += 2) {
      payload[i * 3 + 1] = settings[i];
      putWord(payload, i * 3 + 2, settings[i + 1]);
    }
    this.frame(Kind.Settings, 0, 0, payload);
    this.word(Kind.Window, 0, CONNECTION_WINDOW - USUAL_WINDOW);
  }

  protected goAway(code: Code): void {
    const room = this.socket.out.room(HEAD + 8);
    putHead(room, 8, Kind.GoAway, 0, 0);
    putWord(room, HEAD, this.lastHeard);
    putWord(room, HEAD + 4, code);
    this.socket.out.wrote(HEAD + 8);
  }

  protected fail(code: Code): void {
    if (this.isOver) return;
    this.isOver = true;
    this.goAway(code);
    this.socket.flush();
    this.socket.shutDown();
    this.socket.close();
  }

  sendFields(id: u32, fields: Field[], isLast: boolean): void {
    this.encoder.write(fields, block);
    this.sendBlock(id, isLast);
  }

  sendUsual(id: u32, usual: Usual, isLast: boolean): void {
    this.encoder.writeUsual(usual, block);
    this.sendBlock(id, isLast);
  }

  private sendBlock(id: u32, isLast: boolean): void {
    let kind = Kind.Headers;
    let flags: u8 = isLast ? Flag.Last : 0;
    for (; block.length > this.frameSize; kind = Kind.Continuation, flags = 0) {
      this.frame(kind, flags, id, block.waiting().subarray(0, this.frameSize));
      block.drop(this.frameSize);
    }
    this.frame(kind, flags | Flag.Whole, id, block.waiting());
    this.socket.out.hasGap ||= block.hasGap;
    block.clear();
  }

  private get isFull(): boolean {
    if (this.socket.out.length >= (this.socket.blocked ? HIGH_WATER : LONGEST_TURN)) this.socket.flush();
    return this.socket.out.length >= HIGH_WATER || !this.socket.canSend;
  }

  /** As much of `bytes` as goes without waiting. How much that is. */
  sendData(s: Sending, bytes: Uint8Array, isLast: boolean): usize {
    let at = 0;
    if (s.left > 0) return 0;
    do {
      const count = Math.min(bytes.length - at, s.window, this.window, this.frameSize, LONGEST_TURN, HIGH_WATER - this.socket.out.length);
      if (at < bytes.length && (count <= 0 || this.waiting.length > 0 || !this.socket.canSend)) break;
      const end = at + Math.max(count, 0);
      s.isOut = isLast && end === bytes.length;
      if (end > at || isLast) this.frame(Kind.Data, s.isOut ? Flag.Last : 0, s.id, bytes.subarray(at, end));
      s.window -= end - at;
      this.window -= end - at;
      at = end;
    } while (at < bytes.length);
    return at;
  }

  /** It has something left. */
  enlist(s: Sending): void {
    if (!s.waits) this.waiting.push(s);
    s.waits = true;
  }

  /** Whether it is going to want another */
  private turn(s: Sending): boolean {
    const left = s.left,
      isHeld = s.backlog.length > 0;
    const most = Math.min(isHeld ? s.backlog.length : left, s.window, this.window, this.frameSize, LONGEST_TURN);
    if (s.isOut || (left > 0 && most <= 0)) return false;
    const room = this.socket.out.room(HEAD + most);
    let count = most;
    if (room.length < HEAD + most) count = -12;
    else if (isHeld) room.set(s.backlog.waiting().subarray(0, most), HEAD);
    else if (most > 0) count = s.rest?.copyTo(room.subarray(HEAD, HEAD + most)) ?? 0;
    s.hasFailed = count < 0 || (count === 0 && left > 0);
    if (s.hasFailed) return (this.spent.push(s), false);
    s.isOut = s.ends && count === left;
    putHead(room, count, Kind.Data, s.isOut ? Flag.Last : 0, s.id);
    if (count > 0 || s.isOut) this.socket.out.wrote(HEAD + count);
    if (isHeld) s.backlog.drop(count);
    s.window -= count;
    this.window -= count;
    if (count === left) this.spent.push(s);
    return count < left;
  }

  /** Who is dropped from the list for want of room in its own window is enlisted again when it gets some. */
  private pump(): void {
    while (this.waiting.length > 0 && this.window > 0 && !this.isFull) {
      const all = this.waiting.splice(0);
      let next = 0;
      for (; next < all.length && this.window > 0 && !this.isFull; next++) {
        all[next].waits = false;
        if (this.turn(all[next])) this.enlist(all[next]);
      }
      if (next < all.length) this.waiting = all.slice(next).concat(this.waiting);
    }
  }

  /** What is written while something is being read can wait for the end of that. */
  private flush(): void {
    this.pump();
    if (this.isReading) return;
    this.socket.flush();
    if (this.waiting.length > 0 && this.window > 0) this.socket.askForRoom();
  }

  /** Nobody is called back before this returns. */
  sendQuietly(): void {
    this.flush();
    if (this.spent.length > 0) this.sendLater();
  }

  sendLater(): void {
    if (this.isReading || this.isDue) return;
    this.isDue = true;
    soon(new Report(this));
  }

  send(): void {
    if (this.isOver) return;
    for (this.pump(); this.spent.length > 0; this.pump()) {
      for (const s of this.spent.splice(0)) {
        if (s.hasFailed) this.refuse(s.id, Code.Internal);
        else this.emptied(s);
      }
    }
    this.flush();
    if (this.spent.length > 0) this.sendLater();
    if (!this.isReading && !this.isOver) this.tidyUp();
  }

  get hasFrames(): boolean {
    return true;
  }

  drained(): void {
    this.replies = 0;
    this.send();
  }

  // ── in ──

  received(bytes: Uint8Array): void {
    this.isReading = true;
    this.read(bytes);
    if (!this.isOver) this.deliver();
    this.isReading = false;
    this.send();
  }

  private read(bytes: Uint8Array): void {
    using cork = this.socket.cork();
    cork.postpone();
    let at = 0;
    while (this.partial.length > 0 && at < bytes.length && !this.isOver) {
      const held = this.partial.length;
      const missing = held < HEAD ? HEAD - held : HEAD + (wordAt(this.partial.waiting(), 0) >>> 8) - held;
      this.partial.add(bytes.subarray(at, at + missing));
      at += missing;
      if (at > bytes.length) break;
      const all = this.partial.take();
      this.partial.add(all.subarray(this.frames(all)));
    }
    if (at < bytes.length) this.partial.add(bytes.subarray(at + this.frames(bytes.subarray(at))));
    if (this.partial.hasGap || this.fragments.hasGap) this.fail(Code.Internal);
  }

  /** How much it has used */
  private frames(bytes: Uint8Array): int {
    let at = 0;
    while (bytes.length - at >= HEAD && !this.isOver) {
      const first = wordAt(bytes, at),
        end = at + HEAD + (first >>> 8);
      if (first >>> 8 > USUAL_FRAME) this.fail(Code.FrameSize);
      if (end > bytes.length || this.isOver) break;
      const code = this.dispatch(first & 255, bytes[at + 4], wordAt(bytes, at + 5) & LAST_ID, bytes.subarray(at + HEAD, end));
      if (code !== Code.None) this.fail(code);
      at = end;
    }
    return this.isOver ? bytes.length : at;
  }

  private dispatch(kind: u8, flags: u8, id: u32, payload: Uint8Array): Code {
    if (!this.hasSettings && kind !== Kind.Settings) return Code.Protocol;
    if (this.carrier !== 0) return kind === Kind.Continuation && id === this.carrier ? this.fragment(flags, payload) : Code.Protocol;
    const isForAll = kind === Kind.Settings || kind === Kind.Ping || kind === Kind.GoAway;
    if (kind <= Kind.Continuation && kind !== Kind.Window && isForAll !== (id === 0)) return Code.Protocol;
    switch (kind) {
      case Kind.Data:
        return this.data(flags, id, payload);
      case Kind.Headers:
        return this.headers(flags, id, payload);
      case Kind.Priority:
        if (payload.length !== 5) return Code.FrameSize;
        if (this.isServer && (wordAt(payload, 0) & LAST_ID) === id) this.refuse(id, Code.Protocol);
        return Code.None;
      case Kind.Reset:
        if (payload.length !== 4 && !this.isServer) return Code.FrameSize;
        if (!this.hasBeenOpened(id)) return Code.Protocol;
        if (payload.length !== 4) return Code.FrameSize;
        this.gotReset(id, wordAt(payload, 0));
        return Code.None;
      case Kind.Settings:
        return this.settings(flags, payload);
      case Kind.Ping:
        if (payload.length !== 8) return Code.FrameSize;
        if ((flags & Flag.Ack) !== 0) return (this.gotPong(), Code.None);
        this.frame(Kind.Ping, Flag.Ack, 0, payload);
        this.countReply(HEAD + 8);
        return Code.None;
      case Kind.GoAway:
        if (payload.length < 8) return Code.FrameSize;
        this.gotGoAway(wordAt(payload, 0) & LAST_ID, wordAt(payload, 4));
        return Code.None;
      case Kind.Window:
        return payload.length === 4 ? this.credit(id, wordAt(payload, 0) & LAST_ID) : Code.FrameSize;
      case Kind.Promise:
        return !this.isServer && unpaddedSize(flags, payload) >>> 0 < 4 ? Code.FrameSize : Code.Protocol;
      default:
        return kind === Kind.Continuation ? Code.Protocol : Code.None;
    }
  }

  private data(flags: u8, id: u32, payload: Uint8Array): Code {
    const isPadded = (flags & Flag.Padded) !== 0;
    if (unpaddedSize(flags, payload) < 0 || !this.hasBeenOpened(id)) return Code.Protocol;
    if ((this.taken += payload.length) > CONNECTION_WINDOW) return Code.FlowControl;
    if (this.taken >= CONNECTION_WINDOW / 4) {
      this.word(Kind.Window, 0, this.taken);
      this.taken = 0;
    }
    this.gotData(id, (flags & Flag.Last) !== 0, isPadded ? payload.subarray(1, payload.length - payload[0]) : payload, payload.length);
    return Code.None;
  }

  private headers(flags: u8, id: u32, payload: Uint8Array): Code {
    const isPadded = (flags & Flag.Padded) !== 0,
      start = (isPadded ? 1 : 0) + ((flags & Flag.Priority) !== 0 ? 5 : 0);
    if (this.isServer && (id & 1) === 0) return Code.Protocol;
    if (isPadded && payload.length === 0) return this.isServer ? Code.FrameSize : Code.Protocol;
    const end = payload.length - (isPadded ? payload[0] : 0);
    if (end < start) return this.isServer || unpaddedSize(flags, payload) < 0 ? Code.Protocol : Code.FrameSize;
    if (!this.isServer && !this.hasBeenOpened(id)) return Code.Protocol;
    const kept = (flags & Flag.Last) | (start >= 5 && (wordAt(payload, start - 5) & LAST_ID) === id ? Flag.Priority : 0);
    if ((flags & Flag.Whole) !== 0) return (this.gotBlock(id, kept, payload.subarray(start, end)), Code.None);
    this.carrier = id;
    this.carrierFlags = kept;
    this.pieces = 0;
    this.fragments.add(payload.subarray(start, end));
    return Code.None;
  }

  private fragment(flags: u8, payload: Uint8Array): Code {
    if (++this.pieces > this.mostPieces) return Code.Calm;
    if (this.fragments.length + payload.length > this.longestBlock) return (this.gotTooLongBlock(), Code.Calm);
    this.fragments.add(payload);
    if ((flags & Flag.Whole) === 0) return Code.None;
    if (this.fragments.hasGap) return Code.Internal;
    const id = this.carrier;
    this.carrier = 0;
    this.gotBlock(id, this.carrierFlags, this.fragments.take());
    return Code.None;
  }

  private resize(size: u32): Code {
    if (size > LARGEST_WINDOW) return Code.FlowControl;
    for (const s of this.allSending()) {
      if ((s.window += size - this.firstWindow) > LARGEST_WINDOW) return Code.FlowControl;
      if (s.left > 0) this.enlist(s);
    }
    this.firstWindow = size;
    return Code.None;
  }

  private settings(flags: u8, payload: Uint8Array): Code {
    if ((flags & Flag.Ack) !== 0) return payload.length === 0 ? Code.None : Code.FrameSize;
    if (payload.length % 6 !== 0) return Code.FrameSize;
    if (payload.length > 6 * MOST_SETTINGS && this.isServer) return Code.Calm;
    for (let at = 0; at < payload.length; at += 6) {
      const id = (payload[at] << 8) | payload[at + 1],
        value = wordAt(payload, at + 2);
      if (id === 5 && (value < USUAL_FRAME || value >= 1 << 24)) return Code.Protocol;
      if (id === 1) this.encoder.limitTo(value);
      else if (id === 5) this.frameSize = value;
      const code = id === 4 ? this.resize(value) : this.gotSetting(id, value);
      if (code !== Code.None) return code;
    }
    this.hasSettings = true;
    this.frame(Kind.Settings, Flag.Ack, 0, NOTHING);
    this.countReply(HEAD);
    return Code.None;
  }

  private credit(id: u32, more: u32): Code {
    if (id === 0) return more === 0 ? Code.Protocol : (this.window += more) > LARGEST_WINDOW ? Code.FlowControl : Code.None;
    if (!this.hasBeenOpened(id)) return Code.Protocol;
    const s = this.sendingOf(id);
    if (s === null) return (this.gotLateCredit(id, more), Code.None);
    if (more === 0 || (s.window += more) > LARGEST_WINDOW) this.refuse(id, more === 0 ? Code.Protocol : Code.FlowControl);
    else if (s.left > 0) this.enlist(s);
    return Code.None;
  }
}

"use dough";
import { int, latin1, storeLatin1, u64 } from "dough";
import { End } from "../../../bun/quic/link.ts";
import { StreamWatcher } from "../../../bun/quic/stream.ts";
import type { Stream } from "../../../bun/quic/stream.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { isBinary, Native, newError } from "../net/shared.ts";
import { bytesOf, errorWithCode } from "../system.ts";
import type { SessionObject } from "./session.ts";
import { codeOf, Handle, run, valueIn } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

export const enum State {
  Id = 0,
  Pending = 8,
  FinSent,
  FinReceived,
  ReadEnded,
  WriteEnded,
  Reset,
  ResetCode = 16,
  HasOutbound = 24,
  HasReader,
  WantsBlock,
  WantsHeaders,
  WantsReset,
  WantsTrailers,
  WantsStop,
  HasEarlyData,
  Desired,
  HighWater = 36,
}

const enum Figure {
  OpenedAt = 1,
  ReceivedAt,
  DestroyedAt = 4,
  Received,
  Sent,
  Held = 11,
  MostHeld,
}

const enum Kind {
  Hints,
  Initial,
  Trailing,
}

const enum Ending {
  None,
  Fin,
  Trailers,
}

const HOLDS_FROM = 256 * 1024;
const MOST_FIELDS = 128;
const INTERNAL_ERROR = 0x102n;
const REJECTED = 0x10bn;
const MESSAGE_ERROR = 0x10en;
let shape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(shape, (shape = it)), () => E.NO_SHAPE);

class Block {
  constructor(
    /** Name, value and a byte of flags, again and again. The first two end with a zero. */
    readonly text: string,
    readonly count: i32,
    readonly ends: boolean,
    readonly needsNoFrame: boolean,
  ) {}

  /** The count keeps what becomes a zero in Latin-1 from making more fields. */
  sendOn(s: Stream): boolean {
    const { text } = this, fields: string[] = [], secrets: boolean[] = [];
    if (this.count < 0 || this.count > MOST_FIELDS) return false;
    for (let at = 0; at < text.length; ) {
      const middle = text.indexOf("\0", at), end = middle < 0 ? -1 : text.indexOf("\0", middle + 1);
      if (secrets.length >= this.count) return false;
      if (end < 0) break;
      fields.push(text.slice(at, middle), text.slice(middle + 1, end));
      secrets.push(end + 1 < text.length && (text.charCodeAt(end + 1) & 1) === 1);
      at = end + 2;
    }
    return secrets.length === this.count && s.sendHeaders(fields, secrets);
  }
}

function narrowed(text: string): string {
  const bytes = new Uint8Array(E.byteCount(text.length));
  storeLatin1(bytes, 0, text);
  return latin1(bytes);
}

function lengthIn(text: string | undefined): int {
  if (text === undefined || text.length === 0 || text.length > 15) return -1;
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] < "0" || text[i] > "9") return -1;
    n = 10 * n + (text.charCodeAt(i) & 15);
  }
  return n;
}

class Ear extends StreamWatcher {
  constructor(private readonly owner: StreamObject) {
    super();
  }
  readable(): void {
    this.owner.readable();
  }
  writable(): void {
    this.owner.drain();
  }
  closed(isFinished: boolean): void {
    this.owner.closed(isFinished);
  }
  wasReset(code: u64): void {
    this.owner.wasReset(code);
  }
  wasStopped(code: u64): void {
    this.owner.wasStopped(code);
  }
}

export class StreamObject extends Handle {
  raw: Stream | null = null;
  id: int = -1;
  wasPending = false;
  hasWritten = false;
  isHidden = false;
  hasToldOfClose = false;
  wasCutShort = false;
  stoppedWith: u64 | null = null;
  private readonly outgoing = new Queue();
  private ending: Ending = Ending.None;
  private hasBegun = false;
  private readonly chunks: E.Block[] = [];
  private unread: int = 0;
  private holdsWindow = false;
  private hasEnded = false;
  private hasFailed = false;
  private wakeup: JS = undefined;
  private resetAtOpen: u64 | null = null;
  private stopAtOpen: u64 | null = null;
  private hasHeaders = false;
  private promised: int = -1;
  private hasSentHeaders = false;
  private wereHeadersRefused = false;
  private priority: u32 = 6;
  private readonly blocks: Block[] = [];
  private hasAskedForTrailers = false;
  private hasToldOfBlock = false;
  private isDestroyed = false;

  constructor(private session: SessionObject | null) {
    super(shape, 40, 13);
    this.state.setU64(State.Id, 0xffffffffffffffffn);
    this.state.set(State.Pending);
    this.state.setU32(State.HighWater, 16384);
  }

  get isOneWay(): boolean {
    return (this.id & 2) !== 0;
  }

  get isPending(): boolean {
    return this.state.is(State.Pending);
  }

  private get isHttp(): boolean {
    return this.session?.isHttp === true;
  }

  private get isWriteDone(): boolean {
    return this.state.is(State.FinSent) || this.state.is(State.WriteEnded);
  }

  private get onlyReceives(): boolean {
    return this.id >= 0 && this.isOneWay && ((this.id & 1) === 0) === this.session?.isServer;
  }

  private get hasOutput(): boolean {
    return this.outgoing.length > 0 || this.ending !== Ending.None;
  }

  get hasUndelivered(): boolean {
    return this.outgoing.length > 0 || this.ending === Ending.Fin || this.blocks.length > 0 || this.raw?.hasUndelivered === true;
  }

  get resetCode(): u64 {
    return this.state.u64(State.ResetCode);
  }

  bind(s: Stream): void {
    this.raw = s;
    s.watcher = new Ear(this);
    this.id = s.id;
    this.state.setU64(State.Id, u64(s.id));
    this.state.set(State.Pending, 0);
    this.stamp(Figure.OpenedAt);
    if (s.wasStopped) this.stoppedWith ??= s.code;
    if (s.wasReset) {
      this.markReset(s.code);
      if (this.isOneWay) s.close();
      else s.endReading();
    }
    if (this.priority !== 6) s.prioritize((this.priority >> 1) & 255, (this.priority & 1) === 1);
    const wantsToWrite = this.sendBlocks(s);
    if (!this.isHttp && this.stopAtOpen !== null) s.stopSending(this.stopAtOpen);
    if (!this.isHttp && this.resetAtOpen !== null) s.reset(this.resetAtOpen);
    if (this.onlyReceives) this.state.set(State.WriteEnded);
    if (this.isOneWay && !this.onlyReceives) this.noMoreToRead();
    else s.wantRead(true);
    if (wantsToWrite || this.hasBegun) this.askToWrite(s);
  }

  // ── headers ──

  private put(s: Stream, block: Block): boolean {
    if (block.needsNoFrame && (!block.ends || this.hasSentHeaders) && !this.isOneWay && !this.isWriteDone) return true;
    const isTaken = block.sendOn(s);
    this.wereHeadersRefused = !isTaken;
    this.hasSentHeaders ||= isTaken;
    return isTaken;
  }

  private mustWait(s: Stream, block: Block): boolean {
    return !block.needsNoFrame && this.hasSentHeaders && s.credit === 0;
  }

  private endWithBlock(s: Stream): void {
    this.state.set(State.FinSent);
    this.state.set(State.WriteEnded);
    s.endWriting();
  }

  /** True if it has to be asked again */
  private sendBlocks(s: Stream): boolean {
    let wantsToWrite = false;
    while (this.blocks.length > 0) {
      if (this.mustWait(s, this.blocks[0])) return true;
      const block = this.blocks.shift()!;
      this.hasWritten = true;
      if (!this.put(s, block)) this.failMessage(s);
      else if (block.ends) this.endWithBlock(s);
      else wantsToWrite = true;
    }
    return wantsToWrite;
  }

  sendHeaders(kindOf: JS, headers: JS, flags: JS): boolean {
    if (this.isDestroyed) return false;
    const both = E.toObject(headers), given = E.getIndex(both, 0), count = E.toInt32(E.getIndex(both, 1));
    const text = narrowed(E.toStr(given)), kind = E.toInt32(kindOf);
    const block = new Block(text, count, kind === Kind.Trailing || (E.toInt32(flags) & 1) !== 0, count === 0 && kind !== Kind.Initial);
    const s = this.raw;
    if (s === null || this.blocks.length > 0 || this.mustWait(s, block)) {
      if ((s !== null && this.state.is(State.WriteEnded)) || this.blocks.at(-1)?.ends === true) return false;
      this.blocks.push(block);
      this.state.set(State.HasOutbound);
      if (s !== null) this.noteBlock(), this.kick();
      return true;
    }
    if (!this.put(s, block)) return this.hasOutput && this.kick(), false;
    this.hasWritten = true;
    this.state.set(State.HasOutbound);
    if (block.ends) this.endWithBlock(s), this.session?.schedule();
    else this.kick();
    return true;
  }

  /** False if they are malformed */
  private claimHeaders(s: Stream): boolean {
    for (let fields = s.takeHeaders(); fields !== null; fields = s.takeHeaders()) {
      const all = fields, isServer = this.session?.isServer === true;
      const field = (name: string): string | undefined => all.find((each, i) => (i & 1) === 1 && all[i - 1] === name);
      const status = field(":status");
      if (isServer && status !== undefined) return this.resetMalformed(), false;
      const kind = status?.length === 3 && status.startsWith("1") ? Kind.Hints : this.hasHeaders ? Kind.Trailing : Kind.Initial;
      if (kind === Kind.Initial && isServer) this.promised = lengthIn(field("content-length"));
      this.hasHeaders ||= kind === Kind.Initial;
      this.session?.streamHasHeaders(this, E.arrayOf(all.map<JS>(text => text)), kind);
    }
    return true;
  }

  // ── what comes in ──

  private reachEnd(s: Stream): boolean {
    if (s.link.end === End.ByError) return s.wantRead(false), false;
    if (this.promised >= 0 && u64(this.promised) !== this.figure(Figure.Received)) return this.resetMalformed(), false;
    this.hasEnded = true;
    this.state.set(State.FinReceived);
    if (this.isWriteDone) s.close();
    else s.endReading();
    return true;
  }

  readable(): void {
    const s = this.raw!;
    let hasAny = false;
    s.isBehind = this.unread > 0;
    if (s.hasEarlyData) this.state.set(State.HasEarlyData);
    while (this.claimHeaders(s)) {
      const bytes = s.read(16384), count = bytes.length;
      if (count > 0) {
        this.chunks.push(E.blockOf(bytes));
        this.unread += count;
        this.count(Figure.Received, count);
        this.stamp(Figure.ReceivedAt);
        this.record(Figure.Held, int(this.figure(Figure.Held) & 0xffffffffffffn) + count);
        if (this.figure(Figure.Held) > this.figure(Figure.MostHeld)) this.record(Figure.MostHeld, int(this.figure(Figure.Held) & 0xffffffffffffn));
        hasAny = true;
        continue;
      }
      if (s.hasHeadersWaiting) continue;
      if (s.isAtEnd) {
        hasAny = this.reachEnd(s) || hasAny;
      } else if (s.wasReset) {
        this.markReset(REJECTED);
        s.close();
        this.session?.streamWasReset(this, REJECTED);
        hasAny = true;
      } else if (s.lacksHeaders && s.link.end !== End.ByError) {
        this.resetMalformed();
      }
      break;
    }
    if (!hasAny) return;
    this.adjustWindow();
    this.session?.wake(this);
  }

  /** The peer gets credit for what the application has read. */
  private adjustWindow(): void {
    const holds = this.unread >= (this.holdsWindow ? HOLDS_FROM / 2 : HOLDS_FROM);
    if (holds === this.holdsWindow) return;
    this.holdsWindow = holds;
    this.raw?.holdWindow(holds);
    if (!holds && this.raw !== null) this.session?.schedule();
  }

  pull(callback: JS): void {
    if (!E.isCallable(callback)) return;
    const chunk = this.hasFailed ? undefined : this.chunks.shift();
    if (chunk === undefined) return run(callback, [this.hasFailed ? -1 : this.hasEnded ? 0 : 2, undefined]);
    this.unread -= chunk.byteLength;
    this.record(Figure.Held, int(this.figure(Figure.Held) & 0xffffffffffffn) - chunk.byteLength);
    this.adjustWindow();
    run(callback, [1, E.newBuffer(chunk)]);
  }

  setWakeup(callback: JS): void {
    this.wakeup = callback ?? undefined;
  }

  wakeUp(): void {
    const f = this.wakeup;
    this.wakeup = undefined;
    if (f !== undefined) run(f, []);
  }

  private noMoreToRead(): void {
    this.hasEnded = true;
    this.state.set(State.ReadEnded);
  }

  endReadSide(): void {
    this.noMoreToRead();
    this.wakeUp();
  }

  private firstCode(code: u64): void {
    if (this.resetCode === 0n) this.state.setU64(State.ResetCode, code);
  }

  private markReset(code: u64): void {
    if (this.isDestroyed) return;
    this.chunks.length = this.unread = 0;
    this.hasFailed = true;
    this.state.set(State.Reset);
    this.firstCode(code);
    this.noMoreToRead();
  }

  private resetMalformed(): void {
    this.raw?.reset(MESSAGE_ERROR);
    this.raw?.stopSending(MESSAGE_ERROR);
    this.markReset(MESSAGE_ERROR);
  }

  wasReset(code: u64): void {
    this.markReset(code);
    if (!this.isOneWay && !this.isWriteDone) this.raw?.endReading();
    else this.raw?.close();
    this.session?.streamWasReset(this, code);
    this.session?.wake(this);
  }

  wasStopped(code: u64): void {
    this.stoppedWith = code;
    this.session?.streamWasStopped(this, code);
    this.session?.wake(this);
  }

  obeyStop(code: u64): void {
    this.state.set(State.WriteEnded);
    if (this.isOneWay && this.state.is(State.ReadEnded)) this.firstCode(code);
    this.discardOutput();
    if (this.state.is(State.ReadEnded)) this.raw?.close();
    else this.raw?.endWriting();
  }

  cancelEarly(code: u64): void {
    this.markReset(code);
    this.discardOutput();
    this.state.set(State.WriteEnded);
    this.raw?.drop();
  }

  closed(isFinished: boolean): void {
    this.wasCutShort = !isFinished;
    this.raw = null;
    this.session?.streamClosed(this);
  }

  // ── what goes out ──

  private noteBlock(): void {
    if (this.hasToldOfBlock) return;
    this.hasToldOfBlock = true;
    this.session?.streamIsBlocked(this);
  }

  private discardOutput(): void {
    this.outgoing.clear();
    this.ending = Ending.None;
    if (!this.isPending) this.blocks.length = 0;
  }

  private failMessage(s: Stream): void {
    s.reset(INTERNAL_ERROR);
    s.stopSending(INTERNAL_ERROR);
    this.markReset(INTERNAL_ERROR);
    this.state.set(State.WriteEnded);
    this.discardOutput();
  }

  private tellRoom(): void {
    this.state.setU32(State.Desired, Math.max(this.state.u32(State.HighWater) - this.outgoing.length, 0) >>> 0);
  }

  drain(): void {
    const s = this.raw;
    if (s === null) return;
    if (this.wereHeadersRefused && this.hasOutput) return this.failMessage(s);
    if (this.sendBlocks(s)) return;
    if (this.outgoing.length > 0) {
      const count = s.write(this.outgoing.waiting());
      if (count < 0) s.wantWrite(false);
      if (count > 0) {
        this.outgoing.drop(count);
        this.hasToldOfBlock = false;
        this.hasWritten = true;
        this.count(Figure.Sent, count);
      }
      if (count >= 0 && this.outgoing.length > 0) this.noteBlock();
    }
    if (this.outgoing.length === 0) {
      if (this.ending === Ending.Fin) this.sendEnd(s);
      else if (this.ending === Ending.Trailers && !this.hasAskedForTrailers) (this.hasAskedForTrailers = true), this.session?.askForTrailers(this);
      s.wantWrite(false);
    }
    const wasFull = this.state.u32(State.Desired) === 0 && this.state.is(State.HasOutbound);
    this.tellRoom();
    if (wasFull && this.outgoing.length < this.state.u32(State.HighWater)) this.session?.streamHasDrained(this);
  }

  private sendEnd(s: Stream): void {
    s.endWriting();
    this.hasWritten = true;
    this.discardOutput();
    this.state.set(State.FinSent);
    if (this.isOneWay) s.endReading();
  }

  /** The end needs no credit. With HTTP/3 headers may still follow in the same turn. */
  private askToWrite(s: Stream): void {
    const isBare = this.ending === Ending.Fin && this.outgoing.length === 0;
    if (isBare && !this.state.is(State.WriteEnded) && !this.isHttp && s.credit === 0) this.sendEnd(s);
    else s.wantWrite(true);
  }

  private kick(): void {
    if (this.raw !== null) this.askToWrite(this.raw);
    this.session?.schedule();
  }

  private queue(chunk: JS): int {
    if (!isBinary(chunk)) return 0;
    const count = bytesOf(chunk, "chunk").length;
    E.byteCount(2 * (this.outgoing.length + count));
    this.outgoing.add(bytesOf(chunk, "chunk"));
    return count;
  }

  /** All there is to send */
  setBody(body: JS): void {
    this.hasBegun = true;
    this.queue(body);
    this.ending = Ending.Fin;
    this.state.set(State.HasOutbound);
  }

  attach(source: JS): void {
    if (this.isDestroyed || this.onlyReceives) return;
    if (source != null && !isBinary(source)) throw newError("Unsupported QUIC stream body source (Blob and FileHandle sources are not implemented yet)");
    this.setBody(source);
    this.kick();
  }

  beginStreaming(): void {
    if (this.isDestroyed) return;
    if (this.onlyReceives) throw errorWithCode(realm.errorProto, "ERR_INVALID_STATE", "Stream is not writable");
    this.hasBegun = true;
    this.state.set(State.HasOutbound);
    this.state.setU32(State.Desired, this.state.u32(State.HighWater));
  }

  write(batch: JS): JS {
    if (this.isDestroyed) return undefined;
    const count = (E.isArray(batch) ? E.listFrom(batch) : [batch]).reduce<int>((sum, chunk) => sum + this.queue(chunk), 0);
    this.tellRoom();
    this.session?.noteWrite();
    this.kick();
    return count;
  }

  endWrite(): void {
    if (this.isDestroyed) return;
    this.hasBegun = true;
    this.ending = this.state.is(State.WantsTrailers) ? Ending.Trailers : Ending.Fin;
    this.session?.noteWrite();
    this.kick();
  }

  // ── the end ──

  tearDown(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    this.stamp(Figure.DestroyedAt);
    this.raw?.detach();
    this.raw = null;
    this.session?.forget(this);
    this.session = null;
    this.outgoing.clear();
    this.blocks.length = 0;
    this.endReadSide();
    this.wakeup = undefined;
  }

  private finishOrReset(s: Stream, code: u64): void {
    if (code !== 0n || !(this.isWriteDone || this.ending !== Ending.None)) return s.reset(code);
    if (this.ending === Ending.Trailers) this.ending = Ending.None;
    this.drain();
    if (this.outgoing.length === 0 && this.blocks.length === 0) s.close();
    else s.reset(code);
  }

  destroy(error: JS): void {
    if (this.isDestroyed) return;
    const code = codeOf(error instanceof E.JSObject ? valueIn(error, "code") : error), { raw, session } = this;
    if (error !== true && raw !== null && session?.willAbort(raw) !== true) this.finishOrReset(raw, code);
    this.tearDown();
    session?.schedule();
  }

  private markOwnReset(code: u64): void {
    this.state.set(State.WriteEnded);
    this.state.set(State.Reset);
    this.state.setU64(State.ResetCode, code);
    this.discardOutput();
  }

  reset(code: u64): boolean {
    if (this.isDestroyed) return true;
    if (this.onlyReceives) return false;
    this.markOwnReset(code);
    if (this.raw !== null) this.raw.reset(code);
    else this.resetAtOpen = code;
    this.kick();
    return true;
  }

  stop(code: u64): void {
    if (this.isDestroyed) return;
    if (this.raw !== null) this.raw.stopSending(code);
    else this.stopAtOpen = code;
    this.noMoreToRead();
    this.firstCode(code);
    this.kick();
  }

  abort(stop: u64 | null, reset: u64 | null): void {
    if (this.isDestroyed) return;
    if (stop !== null) this.noMoreToRead(), this.firstCode(stop);
    if (reset !== null) this.markOwnReset(reset);
    const s = this.raw;
    if (s !== null && !this.hasWritten) this.session?.abortLater(s, stop, reset);
    if (s !== null && this.hasWritten && stop !== null) s.stopSending(stop);
    if (s !== null && this.hasWritten && reset !== null) s.reset(reset);
    this.kick();
  }

  setPriority(packed: u32): void {
    const before = this.priority;
    this.priority = packed & 511;
    if (this.priority !== before) this.raw?.prioritize((packed >> 1) & 255, (packed & 1) === 1);
  }

  getPriority(): u32 {
    const s = this.raw;
    return s !== null && this.isHttp ? (s.urgency << 1) | (s.isIncremental ? 1 : 0) : this.priority;
  }
}

export function defineStreams(): void {
  const c = new Native<StreamObject>("QuicStream", v => (v instanceof StreamObject ? v : null));
  const perhaps = (v: JS): u64 | null => (v == null ? null : codeOf(v));
  c.method("abortForDestroy", 2, (s, args) => void s.abort(perhaps(args.at(0)), perhaps(args.at(1))));
  c.method("attachSource", 1, (s, args) => void s.attach(args.at(0)));
  c.method("destroy", 1, (s, args) => void s.destroy(args.at(0)));
  c.method("endWrite", 0, s => void s.endWrite());
  c.method("getPriority", 0, s => s.getPriority());
  c.method("getReader", 0, s => (s.state.set(State.HasReader), s));
  c.method("initStreamingSource", 0, s => void s.beginStreaming());
  c.method("pull", 1, (s, args) => void s.pull(args.at(0)));
  c.method("resetStream", 1, (s, args) => s.reset(codeOf(args.at(0))));
  c.method("sendHeaders", 3, (s, args) => s.sendHeaders(args.at(0), args.at(1), args.at(2)));
  c.method("setPriority", 1, (s, args) => void s.setPriority(E.toInt32(args.at(0)) >>> 0));
  c.method("setWakeup", 1, (s, args) => void s.setWakeup(args.at(0)));
  c.method("stopSending", 1, (s, args) => void s.stop(codeOf(args.at(0))));
  c.method("write", 1, (s, args) => s.write(args.at(0)));
  shape = c.seal();
}

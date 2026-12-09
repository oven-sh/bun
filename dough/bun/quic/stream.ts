"use dough";
// RFC 9000, sections 2 to 4
import { staleBytes } from "dough";
import type { Bytes } from "../crypto/reader.ts";
import { Incoming, Outgoing } from "./buffers.ts";
import type { Field } from "../http2/hpack.ts";
import type { Link } from "./link.ts";
import { Frame, Note } from "./recovery.ts";
import type { Sent } from "./recovery.ts";
import { Code, complain, sizeOfVarint } from "./wire.ts";
import type { Out } from "./wire.ts";

export abstract class StreamWatcher {
  abstract readable(): void;
  abstract writable(): void;
  /** It is not `isFinished` if something is still on its way. */
  abstract closed(isFinished: boolean): void;
  abstract wasReset(code: u64): void;
  abstract wasStopped(code: u64): void;
}

const MOST_PIECES = 4096;
const WIDEST = 6 << 20;

export class Stream {
  watcher: StreamWatcher | null = null;
  wantsToRead = false;
  wantsToWrite = false;
  urgency: u8 = 3;
  isIncremental = false;
  /** Of the last reset or request to stop, by either side */
  code: u64 = 0n;
  stopCode: u64 = 0n;
  resetCode: u64 = 0n;
  wasReset = false;
  wasStopped = false;
  hasEarlyData = false;
  /** It belongs to the application protocol. */
  isCritical = false;
  isBusy = false;
  isSending = false;
  readonly out = new Outgoing();
  protected readonly incoming = new Incoming();
  limit: int;
  granted: int;
  /** The application has not yet taken what was read for it: a wider window would only pile up more. */
  isBehind = false;
  private window: int;
  private grantedAt: number = 0;
  private blockedAt: int = -1;
  private highest: int = 0;
  private finalSize: int = -1;
  private isHeld = false;
  protected isReadDone: boolean;
  protected isWriteDone: boolean;
  private ends = false;
  private isEndSent = false;
  private hasReset = false;
  private hasStopped = false;
  /** The end or the reset has arrived. */
  private isDelivered: boolean;
  private isDropped = false;
  private hasToldOfClose = false;
  private isRefused = false;

  constructor(
    readonly link: Link,
    readonly id: int,
  ) {
    const isOwn = (id & 1) === (link.isServer ? 1 : 0), isOneWay = (id & 2) !== 0;
    this.isReadDone = isOneWay && isOwn;
    this.isDelivered = this.isWriteDone = isOneWay && !isOwn;
    if (this.isReadDone) this.finalSize = 0;
    this.granted = this.window = isOneWay ? link.own.uni : isOwn ? link.own.bidiLocal : link.own.bidiRemote;
    this.limit = isOneWay ? link.peer.uni : isOwn ? link.peer.bidiRemote : link.peer.bidiLocal;
  }

  // ── for the application ──

  wantRead(yes: boolean): void {
    this.wantsToRead = yes && !this.isReadDone;
    if (yes) this.link.attend(this);
  }

  wantWrite(yes: boolean): void {
    this.wantsToWrite = yes && !this.isWriteDone;
    if (yes) this.link.attend(this);
  }

  get isReadable(): boolean {
    return this.hasNews;
  }

  protected get hasNews(): boolean {
    return this.wasReset || this.incoming.isReady || this.hasNoMore;
  }

  protected get hasNoMore(): boolean {
    return this.incoming.at === this.finalSize && !this.wasReset;
  }

  /** It has made the connection fail. */
  get isCutShort(): boolean {
    return false;
  }

  /** What an empty result of `read` means */
  get isAtEnd(): boolean {
    return this.hasNoMore;
  }

  /** There is none where one belongs. */
  get lacksHeaders(): boolean {
    return false;
  }

  read(most: int): Uint8Array {
    const bytes = staleBytes(this.isReadDone ? 0 : this.incoming.ready(most));
    this.incoming.fill(bytes);
    this.consumed(bytes.length);
    return bytes;
  }

  /** Names and values, one after the other */
  takeHeaders(): string[] | null {
    return null;
  }

  takeFields(): Field[] | null {
    return null;
  }

  get hasHeadersWaiting(): boolean {
    return false;
  }

  sendHeaders(fields: string[], neverIndexed: boolean[]): boolean {
    return false;
  }

  /** What `pack` has made */
  sendPacked(block: Uint8Array): boolean {
    return false;
  }

  prioritize(urgency: u8, isIncremental: boolean): void {}

  get credit(): int {
    return this.allowance;
  }

  protected get allowance(): int {
    return Math.max(Math.min(this.limit - this.out.end, this.link.peer.data - this.link.written), 0);
  }

  protected get isWritable(): boolean {
    return !this.isWriteDone && !this.hasReset && !this.wasStopped;
  }

  /** How much it has taken, or -1 if it is no use to wait */
  write(bytes: Uint8Array): int {
    if (!this.isWritable) return -1;
    const part = bytes.subarray(0, Math.min(this.credit, this.link.budget()));
    this.append(part);
    return part.length;
  }

  /** Whatever the limits are */
  append(bytes: Uint8Array): void {
    this.out.add(bytes);
    this.link.written += bytes.length;
    this.link.sendFrom(this);
  }

  get hasUndelivered(): boolean {
    return !this.hasReset && (this.out.base < this.out.end || (this.ends && !this.isDelivered));
  }

  holdWindow(yes: boolean): void {
    this.isHeld = yes;
    this.consumed(0);
  }

  endWriting(): void {
    if (this.isWriteDone) return;
    this.ends = this.isWritable;
    this.isWriteDone = true;
    this.wantsToWrite = false;
    if (this.ends) this.link.sendFrom(this);
    this.link.attend(this);
  }

  endReading(): void {
    this.stopSending(this.link.application.noError);
  }

  close(): void {
    this.endReading();
    this.endWriting();
  }

  stopSending(code: u64): void {
    if (this.finalSize < 0 && !this.hasStopped && !this.isDropped) {
      this.hasStopped = true;
      this.stopCode = code;
      this.link.owe(Frame.Stop, this);
    }
    this.ignoreTheRest();
  }

  private ignoreTheRest(): void {
    this.isReadDone = true;
    this.wantsToRead = false;
    this.skip();
    this.link.attend(this);
  }

  /** What has not been read is not going to be. */
  protected abandon(): void {}

  private skip(): void {
    if (!this.hasNoMore) this.abandon();
    const count = this.highest - this.incoming.at;
    this.incoming.drop();
    this.incoming.at = this.highest;
    this.consumed(count);
  }

  private sendReset(code: u64): void {
    if (this.hasReset || this.isDelivered) return;
    this.hasReset = true;
    this.resetCode = code;
    this.link.written -= this.out.end - this.out.next;
    this.out.drop();
    this.link.owe(Frame.Reset, this);
  }

  reset(code: u64): void {
    this.code = code;
    this.sendReset(code);
    this.isWriteDone = true;
    this.wantsToWrite = false;
    if (this.finalSize >= 0) this.ignoreTheRest();
    this.link.attend(this);
  }

  /** The peer is told nothing. */
  drop(): void {
    this.link.written -= this.out.end - this.out.next;
    this.out.drop();
    this.isDropped = this.isDelivered = this.isWriteDone = this.hasReset = true;
    this.wantsToWrite = false;
    this.ignoreTheRest();
  }

  /** But for that it is to stop, however far it has got */
  refuse(code: u64): void {
    this.drop();
    this.isRefused = true;
    this.stopCode = code;
    this.link.owe(Frame.Stop, this);
  }

  detach(): void {
    this.watcher = null;
    this.wantsToWrite = false;
    this.ignoreTheRest();
  }

  // ── for the connection ──

  protected consumed(count: int): void {
    this.link.consumed(count);
    if (this.isHeld || this.hasStopped || this.finalSize >= 0 || 2 * (this.granted - this.incoming.at) >= this.window) return;
    const now = performance.now();
    if (now - this.grantedAt < 2 * this.link.recovery.smoothed && !this.isBehind) this.window = Math.max(Math.min(2 * this.window, WIDEST), this.window);
    this.grantedAt = now;
    this.granted = this.incoming.at + this.window;
    this.link.owe(Frame.MaxStreamData, this);
  }

  private reach(end: int, isLast: boolean): void {
    if (this.finalSize >= 0 ? end > this.finalSize || (isLast && end !== this.finalSize) : isLast && end < this.highest) {
      complain(Code.FinalSize, "final size of stream " + this.id + " has changed");
    }
    if (end > this.granted) complain(Code.FlowControl, "flow control violation on stream " + this.id);
    if (end > this.highest) this.link.received(end - this.highest), (this.highest = end);
    if (isLast) this.finalSize = end;
    this.link.attend(this);
  }

  receive(at: int, bytes: Bytes, isLast: boolean): void {
    this.reach(at + bytes.length, isLast);
    if (this.isReadDone || this.wasReset) return this.skip();
    this.incoming.add(at, bytes);
    if (this.incoming.count > MOST_PIECES) complain(Code.Internal, "too many gaps in stream " + this.id);
  }

  receiveReset(code: u64, size: int): void {
    this.reach(size, true);
    if (this.wasReset) return;
    this.link.application.lost(this);
    this.wasReset = true;
    this.code = code;
    this.skip();
    if (!this.hasToldOfClose) this.watcher?.wasReset(code);
  }

  /** The peer has said in another way that nothing comes of it. */
  protected giveUp(): void {
    this.wasReset = this.isDropped = this.isDelivered = this.hasReset = true;
    this.link.written -= this.out.end - this.out.next;
    this.out.drop();
    this.link.attend(this);
  }

  receiveStop(code: u64): void {
    if (this.wasStopped) return;
    this.link.application.lost(this);
    this.wasStopped = true;
    this.code = code;
    this.sendReset(code);
    if (!this.hasToldOfClose) this.watcher?.wasStopped(code);
  }

  raiseLimit(limit: int): void {
    if (limit <= this.limit) return;
    this.limit = limit;
    this.link.attend(this);
    this.link.sendFrom(this);
  }

  /** Where what is new has to end */
  private get bound(): int {
    return Math.min(this.limit, this.out.next + this.link.peer.data - this.link.sent);
  }

  get hasToSend(): boolean {
    return !this.hasReset && (this.out.to(this.bound) > this.out.from || (this.ends && !this.isEndSent && this.out.next === this.out.end));
  }

  /** False if there is no room */
  send(out: Out, packet: Sent): boolean {
    const from = this.out.from;
    const room = out.room - (3 + sizeOfVarint(this.id) + (from > 0 ? sizeOfVarint(from) : 0));
    const count = Math.min(this.out.to(this.bound) - from, room);
    const isLast = this.ends && from + count === this.out.end;
    if (room < 0 || (count === 0 && !isLast)) return false;
    out.u8(Frame.Stream | (from > 0 ? 4 : 0) | 2 | (isLast ? 1 : 0));
    out.varint(this.id);
    if (from > 0) out.varint(from);
    if (!this.out.hasLost) this.link.sent += count;
    out.sized(this.out.take(count));
    this.isEndSent ||= isLast;
    packet.notes.push(new Note(Frame.Stream, this, from, from + count, isLast));
    return true;
  }

  private hasEndArrived = false;

  arrived(note: Note): void {
    if (note.frame === Frame.Reset) {
      this.isDelivered = true;
    } else if (note.frame === Frame.Stream && !this.hasReset) {
      this.out.acknowledge(note.from, note.to);
      this.hasEndArrived ||= note.isLast;
      this.isDelivered = this.hasEndArrived && this.out.base === this.out.end;
    }
    if (this.isDelivered) this.link.attend(this);
  }

  lost(note: Note): void {
    if (note.frame !== Frame.Stream) return this.link.owe(note.frame, this);
    if (this.hasReset) return;
    this.out.lose(note.from, note.to);
    if (note.isLast && !this.hasEndArrived) this.isEndSent = false;
    this.link.sendFrom(this);
  }

  /** Whether it is still worth sending */
  owes(frame: Frame): boolean {
    if (this.isDropped) return this.isRefused && frame === Frame.Stop;
    if (frame === Frame.Reset) return !this.isDelivered;
    return frame === Frame.StreamBlocked ? this.blockedAt === this.limit && this.isWritable : this.finalSize < 0;
  }

  offerReading(): void {
    if (this.wantsToRead && this.isReadable) this.watcher?.readable();
  }

  get canTakeMore(): boolean {
    return this.wantsToWrite && this.credit > 0 && this.link.budget() > 0;
  }

  offerWriting(): void {
    for (let tries = 0; tries < 16 && this.canTakeMore; tries++) this.watcher?.writable();
    if (!this.wantsToWrite || this.out.end < this.limit || this.blockedAt === this.limit) return;
    this.blockedAt = this.limit;
    this.link.owe(Frame.StreamBlocked, this);
  }

  tellOfClose(): void {
    if (this.hasToldOfClose) return;
    this.hasToldOfClose = true;
    this.watcher?.closed(this.isReadDone && this.isWriteDone && this.isDelivered);
    this.watcher = null;
  }

  get isClosed(): boolean {
    return this.isReadDone && this.isWriteDone;
  }

  /** There is nothing left to be remembered. */
  get isOver(): boolean {
    return this.hasToldOfClose && this.isDelivered && (this.finalSize >= 0 || this.isDropped);
  }

  /** The application is done with it, but not the network. */
  get lingers(): boolean {
    return this.isWriteDone && !this.isDelivered;
  }
}

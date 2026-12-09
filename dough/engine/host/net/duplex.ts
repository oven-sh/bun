"use dough";
// What a socket can go through in place of a connection
import { Descriptor, sys } from "dough";
import type { Errno } from "dough";
import { Line } from "../../../bun/net/line.ts";
import { post, Ready, soon, Task, Watched } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import { Err, Socket } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { enter, leave } from "../loop.ts";
import { errorWithCode } from "../system.ts";
import { isBinary, newNodeBuffer, option, withBytes } from "./shared.ts";
import { SocketObject } from "./sockets.ts";

export const streamLines = { live: 0 };

class Start extends Task {
  constructor(private readonly line: StreamLine) {
    super();
  }

  run(): void {
    this.line.start();
  }

  dropped(): void {
    this.line.dropped();
  }
}

/** A stream of a script. What is for it waits until a script may run. */
export class StreamLine extends Line {
  private socket: Socket | null = null;
  private readonly inbox = new Queue();
  private readonly outbox = new Queue();
  private wanted: u32 = 0;
  private isDue = false;
  private isStarted = false;
  private isPassingOn = false;
  private isRunning = false;
  private runsAgain = false;
  private owesEnd = false;
  private closesAtStart = false;
  private hasPaused = false;
  private isOver = false;

  constructor(
    private readonly owner: SocketObject,
    readonly staysHalfOpen: boolean,
  ) {
    super(null, null);
    streamLines.live++;
  }

  private get stream(): JS {
    return this.owner.more.origin;
  }

  /** What listens for `data`, `end` and `close` */
  begin(socket: Socket): JS {
    this.socket = socket;
    post(new Start(this));
    return E.arrayOf([
      E.newNative("", 0, (self, args) => void this.gotData(args.at(0))),
      E.newNative("", 0, () => void (this.isOver || this.owner.ended())),
      E.newNative("", 0, () => void this.abandon()),
    ]);
  }

  start(): void {
    if (this.isOver) return;
    this.isStarted = true;
    if (this.closesAtStart) return this.abandon();
    this.isRunning = true;
    enter();
    this.owner.opened();
    if (this.hasNews) this.socket?.ready(Ready.ToRead);
    this.passOn();
    this.isRunning = false;
    this.run();
    leave();
  }

  get hasNews(): boolean {
    return this.inbox.length > 0;
  }

  get mayStayOpen(): boolean {
    return true;
  }

  private wake(): void {
    if (this.isDue || !this.isStarted) return;
    this.isDue = true;
    soon(this);
  }

  want(events: u32): void {
    this.wanted = events;
    if ((events & Ready.ToWrite) !== 0 || this.hasNews) this.wake();
  }

  run(): void {
    this.isDue = false;
    this.goOn();
  }

  dropped(): void {
    if (this.stream !== undefined) this.letGo();
  }

  /** What comes in while it is at it waits until it is done. */
  goOn(): void {
    this.runsAgain = true;
    if (this.isRunning || !this.isStarted) return this.passOn();
    this.isRunning = true;
    enter();
    while (this.runsAgain) {
      this.runsAgain = false;
      this.passOn();
      const events = (this.wanted & Ready.ToWrite) | (this.hasNews ? Ready.ToRead : 0);
      if (events !== 0 && this.socket?.isClosed === false) this.socket?.ready(events);
      this.passOn();
    }
    leave();
    this.isRunning = false;
  }

  receive(room: Uint8Array): int {
    const part = this.inbox.waiting().subarray(0, room.length);
    const count = part.length;
    if (count === 0) return Err.Again;
    room.set(part);
    this.inbox.drop(count);
    if (this.hasNews) this.wake();
    return count;
  }

  send(first: Uint8Array, second: Uint8Array): int {
    this.outbox.add(first);
    this.outbox.add(second);
    this.wake();
    return first.length + second.length;
  }

  stopSending(): void {
    this.owesEnd = true;
    this.wake();
  }

  stopReceiving(): void {}

  close(isAbrupt: boolean): void {
    this.isOver = this.owesEnd = this.isStarted = true;
    this.inbox.clear();
    this.outbox.clear();
    this.wake();
  }

  private gotData(chunk: JS): void {
    if (this.isOver || chunk == null) return;
    if (!isBinary(chunk)) return this.complain(errorWithCode(realm.errorProto, "ERR_STREAM_WRAP", "Stream has StringDecoder set or is in objectMode"));
    withBytes(chunk, bytes => this.inbox.add(bytes));
    this.goOn();
  }

  private complain(error: JS): void {
    const handlers = this.owner.handlers;
    if (this.isStarted) return handlers === null || this.isOver ? E.host.report(error) : this.owner.report(handlers, error);
    this.letGo();
    this.owner.neverOpened();
  }

  /** Whether it has been done */
  private call(name: Atom, argument: JS, count: 0 | 1): boolean {
    const stream = this.stream;
    return E.attempt<boolean>(
      () => {
        const method = stream instanceof JSObject ? option(stream, name) : undefined;
        if (!E.isCallable(method)) return false;
        if (count === 0) E.call0(method, stream);
        else E.call1(method, stream, argument);
        return true;
      },
      thrown => (this.complain(thrown), false),
    );
  }

  private takesNoMore(isGoodbye: boolean): boolean {
    const stream = this.stream;
    if (!(stream instanceof JSObject)) return true;
    return E.attempt<boolean>(
      () => {
        const state = isGoodbye ? option(stream, "_readableState") : undefined;
        if (state instanceof JSObject && E.toBoolean(option(state, "ended"))) return true;
        return E.toBoolean(option(stream, "writableEnded")) || E.toBoolean(option(stream, "destroyed"));
      },
      () => false,
    );
  }

  passOn(): void {
    if (this.isPassingOn) return;
    this.isPassingOn = true;
    while (this.outbox.length > 0) {
      const bytes = this.outbox.take(), isLast = this.owesEnd || this.socket?.sentEnd === true || this.socket?.tls?.saidGoodbye === true;
      if (!isLast || !this.takesNoMore(!this.owner.answeredAfterEnd)) this.call("write", newNodeBuffer(bytes), 1);
    }
    const ends = this.owesEnd;
    this.owesEnd = false;
    if (ends && !this.takesNoMore(false)) this.call("end", null, 1);
    this.isPassingOn = false;
    if (!this.isOver || this.stream === undefined) return;
    if (this.hasPaused) this.resume();
    this.letGo();
  }

  private letGo(): void {
    this.isOver = true;
    this.owner.own.origin = undefined;
    streamLines.live--;
  }

  abandon(): void {
    if (this.isOver) return;
    if (!this.isStarted) return void (this.closesAtStart = true);
    this.owner.interrupted(null);
    this.outbox.clear();
    this.socket?.reset();
    this.passOn();
  }

  pause(): boolean {
    const isPaused = this.isStarted && this.call("pause", undefined, 0);
    this.hasPaused ||= isPaused;
    return isPaused;
  }

  resume(): boolean {
    this.hasPaused = false;
    return this.call("resume", undefined, 0);
  }
}

class Outlet extends Watched {
  socket: Socket | null = null;

  ready(events: u32): void {
    this.ignore();
    this.socket?.ready(Ready.ToWrite);
  }

  close(): void {
    this.dispose();
  }
}

/** A descriptor that is only written to, and need not be a socket */
export class PipeLine extends Line {
  private readonly outlet: Outlet;

  private constructor(
    fd: Own<Descriptor>,
    readonly number: i32,
  ) {
    super(null, null);
    this.outlet = new Outlet(fd);
  }

  static open(number: i32): Socket | Errno {
    const fd = number <= 2 || Descriptor.isOwned(number) ? sys.duplicate(number, 1030, 3) : Descriptor.adopt(number);
    if (typeof fd === "number") return fd;
    const line = new PipeLine(fd, number);
    const socket = Socket.over(line);
    if (typeof socket === "number") line.close(false);
    else line.outlet.socket = socket;
    return socket;
  }

  get hasNews(): boolean {
    return false;
  }

  want(events: u32): void {}
  run(): void {}

  receive(room: Uint8Array): int {
    return Err.Again;
  }

  private write(bytes: Uint8Array): int {
    const fd = this.outlet.descriptor();
    let done = 0;
    while (fd !== null && done < bytes.length) {
      const count = sys.write(fd, bytes.subarray(done));
      if (count > 0) done += count;
      else if (count === Err.Again && this.outlet.want(Ready.ToWrite) === 0) break;
      else if (count !== Err.Interrupted) return done || count || Err.Reset;
    }
    return done;
  }

  send(first: Uint8Array, second: Uint8Array): int {
    const done = this.write(first);
    if (done < first.length) return done;
    const more = this.write(second);
    return more < 0 && done === 0 ? more : done + Math.max(more, 0);
  }

  stopSending(): void {}
  stopReceiving(): void {}

  close(isAbrupt: boolean): void {
    this.outlet.close();
  }
}

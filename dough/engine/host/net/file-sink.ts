"use dough";
// From FileSink.rs and PipeWriter.rs
import { contact, EMPTY, sys } from "dough";
import * as calls from "../../../bun/sys/calls.ts";
import type { Descriptor, Errno } from "dough";
import { isatty } from "node:tty";
import { claim, KeepAlive, Possession, soon, Task } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as Disk from "../../../bun/sys/disk.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { throwCoded } from "../../web/dom-exception.ts";
import { standInForOutput } from "../image.ts";
import { afterJobs, Alarm, drain } from "../loop.ts";
import { Handle, handleOf } from "../processes.ts";
import { pump } from "../streams/pump.ts";
import { ReadableObject } from "../streams/readable.ts";
import { handled } from "../streams/shared.ts";
import { dirname, expose, onceCollected } from "../system.ts";
import { FileFacts, FileKind } from "./blob.ts";
import { Native, newError, option, refuse, rejected, systemError, withBytes } from "./shared.ts";
import { Sink } from "./sink.ts";
import { eachGlobal, former, withGlobal } from "../renewal.ts";

const AGAIN = -11;
const CHUNK = 4096;
const NO_NUMBER = -2147483648;
export const TO_WRITE = 0o4101;
export const TRUNCATE = 0o1000;
const NONBLOCK = 0o4000;

const enum Kind {
  File,
  Pipe,
  NonblockingPipe,
  Socket,
}

const enum Is {
  Wrote,
  Pending,
  Done,
  Failed,
}

class Result implements Value {
  /** How many bytes, or the number of the error */
  constructor(
    readonly is: Is,
    readonly n: int,
  ) {}
}

class Room extends Alarm {
  constructor(private readonly of: FileSink) {
    super();
  }

  ring(): void {
    this.of.onRoom();
  }
}

class Settling extends Task {
  constructor(private readonly of: FileSink) {
    super();
  }

  run(): void {
    this.of.runPendingIfArmed();
  }
}

let unflushed = new Set<FileSink>();
withGlobal(() => void (unflushed = new Set<FileSink>([...unflushed])));
let isFlushDue = false;
let liveCount = 0;

class Counted {
  private isLive: boolean = ++liveCount > 0;

  drop(): void {
    if (this.isLive) liveCount--;
    this.isLive = false;
  }
}

export function flushSinks(): void {
  isFlushDue = false;
  const all = [...unflushed];
  unflushed = new Set<FileSink>();
  for (const sink of all) if (sink.autoFlush()) unflushed.add(sink);
}

class Flush extends Task {
  run(): void {
    flushSinks();
  }
}

const asked = new Int32Array(2);

/** 1 to read, 4 to write */
export function isReady(fd: Descriptor, events: u8, patience: i32 = 0): boolean {
  asked[0] = fd.number;
  asked[1] = events;
  return sys.pollNumbers(asked, patience) !== 0;
}

export function hasFailed(fd: Descriptor): boolean {
  return isReady(fd, 0) && (asked[1] & (8 << 16)) !== 0;
}

export function madeAbove(path: string): int {
  return path === "" ? -2 : Disk.makeAll(dirname(path.startsWith("/") ? path : "./" + path), 0o777);
}

export function withNumber(e: JSObject, fd: i32): JSObject {
  e.append("fd", fd, P.All);
  return e;
}

/** By the number if that is not negative */
export class Opening implements Value {
  constructor(
    readonly path: string,
    readonly fd: i32,
    readonly truncates: boolean = false,
    readonly makesPath: boolean = false,
    readonly mode: u32 = 0o664,
  ) {}

  private once(): Descriptor | Errno {
    return this.fd >= 0 ? calls.duplicate(this.fd, 1030, 3) : Disk.open(this.path, TO_WRITE | (this.truncates ? TRUNCATE : 0), this.mode);
  }

  open(): Handle {
    let opened = this.once();
    if (typeof opened === "number" && opened === -2 && this.makesPath) {
      const made = madeAbove(this.path);
      if (made < 0) throw systemError(made, "mkdir", this.path === "" ? "" : dirname(this.path));
      opened = this.once();
    }
    if (typeof opened === "number" && this.fd >= 0) throw withNumber(systemError(opened, "fcntl", ""), this.fd);
    return handleOf(opened, "open", this.path) as Handle;
  }
}

export class FileSink extends Sink implements Alone {
  private readonly outgoing = new Queue();
  private readonly room: Room = new Room(this);
  private readonly keep = new KeepAlive();
  private readonly token: JSObject = new Loose(E.NO_SHAPE);
  private readonly counted = new Counted();
  private claim: Possession | null = null;
  private handle: Handle | null = null;
  private kind: Kind = Kind.File;
  private owns = true;
  private isSynchronous = false;
  private alwaysWaits = false;
  private isWriterDone = false;
  private closedQuietly = false;
  private isBackedUp = false;
  private isDone = false;
  private isArmed = false;
  private isPullDue = false;
  private written: int = 0;
  private consumed: int = 0;
  /** What the promise that is out is settled with */
  private outcome: JS = false;
  private hasFailed = false;
  private stream: ReadableObject | null = null;
  private streamDone: JSPromise | null = null;
  private streamBytes: int = 0;
  private streamError: JS | Empty = EMPTY;
  private writeError: JS = undefined;
  number: i32 = NO_NUMBER;

  constructor() {
    super("FileSink", 1);
    const counted = this.counted;
    onceCollected(this.token, () => counted.drop());
  }

  static ofSocket(handle: Handle, owns: boolean, buffers: boolean): FileSink {
    const sink = new FileSink();
    sink.handle = handle;
    sink.owns = owns;
    sink.kind = Kind.Socket;
    sink.isSynchronous = !buffers;
    sink.number = handle.waiting.descriptor()?.number ?? NO_NUMBER;
    if (owns) handle.waiting.reference(false);
    return sink;
  }

  static to(where: Opening): FileSink {
    const sink = new FileSink();
    sink.startAt(where);
    return sink;
  }

  /** It leaves the flags of the descriptor alone. */
  static over(handle: Handle, format: int): FileSink {
    const sink = new FileSink();
    sink.handle = handle;
    sink.kind = format === FileKind.Regular ? Kind.File : format === FileKind.Socket ? Kind.Socket : Kind.Pipe;
    handle.waiting.reference(false);
    return sink;
  }

  // ── the descriptor ──

  private writeOnce(fd: Descriptor, bytes: Uint8Array): int {
    if (this.kind === Kind.File) return calls.write(fd, bytes);
    if (this.kind === Kind.Socket) {
      const sent = sys.send(fd, bytes, 0x40);
      return sent === -107 ? -32 : sent;
    }
    if (!this.alwaysWaits) {
      const n = calls.writeWithoutWaiting(fd, bytes, -1, 0, 8);
      if (n !== -95 && n !== -38 && n !== -22) return n;
      this.alwaysWaits = true;
    }
    if (this.kind !== Kind.Pipe || this.isSynchronous) return calls.write(fd, bytes);
    return isReady(fd, 4) ? calls.write(fd, bytes.subarray(0, CHUNK)) : AGAIN;
  }

  private tryWrite(bytes: Uint8Array): Result {
    const fd = this.handle?.waiting.descriptor() ?? null;
    if (fd === null) return new Result(Is.Done, 0);
    let total = 0;
    while (total < bytes.length) {
      const n = this.writeOnce(fd, bytes.subarray(total));
      if (n > 0) total += n;
      else if (n === 0 || n === AGAIN) return new Result(n === 0 ? Is.Done : Is.Pending, total);
      else if (n !== -4) return new Result(Is.Failed, n);
    }
    return new Result(Is.Wrote, total);
  }

  private watch(): void {
    if (this.kind !== Kind.File) this.handle?.waiting.once(true, this.room);
  }

  reference(yes: boolean): void {
    if (this.kind !== Kind.File && this.handle !== null && !(yes && this.isWriterDone)) this.keep.set(yes);
  }

  private letGo(): boolean {
    const waiting = this.handle?.waiting;
    this.handle = null;
    this.keep.set(false);
    if (this.owns) waiting?.take()?.[Symbol.dispose]();
    else waiting?.once(true, null);
    return waiting !== undefined;
  }

  private closeQuietly(): void {
    if (this.letGo()) this.closedQuietly = true;
  }

  get hasClosed(): boolean {
    return this.handle === null;
  }

  closeWriter(): void {
    const wasQuiet = this.closedQuietly;
    this.closedQuietly = false;
    if (wasQuiet || this.letGo()) this.onClose();
  }

  private endWriter(): void {
    if (this.isWriterDone) return;
    this.isWriterDone = true;
    this.closeWriter();
  }

  private report(n: int, status: Is): void {
    this.isBackedUp = status === Is.Pending;
    this.onWrite(n, status);
  }

  onRoom(): void {
    if (this.outgoing.length === 0) return;
    const { is, n } = this.tryWrite(this.outgoing.waiting());
    if (is !== Is.Failed) this.outgoing.drop(n);
    if (is === Is.Done && !this.isWriterDone) this.closeQuietly();
    if (is === Is.Pending && n > 0) this.report(n, is);
    if (is === Is.Pending) return this.watch();
    if (is !== Is.Failed) return this.report(n, is);
    this.closeQuietly();
    this.isWriterDone = true;
    this.outgoing.clear();
    this.onError(this.recordFailure(n));
    this.closeWriter();
  }

  /** The handlers are yet to be told. */
  private add(bytes: Uint8Array): Result {
    if (this.isWriterDone || this.closedQuietly) return new Result(Is.Done, -1);
    const isBehind = this.outgoing.length > 0;
    if (!this.isSynchronous && this.outgoing.length + bytes.length < CHUNK) {
      this.outgoing.add(bytes);
      return new Result(Is.Wrote, bytes.length);
    }
    if (isBehind) this.outgoing.add(bytes);
    if (this.outgoing.hasGap) return new Result(Is.Failed, -12);
    const result = this.tryWrite(isBehind ? this.outgoing.waiting() : bytes);
    if (result.is === Is.Pending && !isBehind) this.outgoing.add(bytes.subarray(result.n));
    else if (result.is === Is.Pending) this.outgoing.drop(result.n);
    else if (result.is !== Is.Failed) this.outgoing.clear();
    return this.outgoing.hasGap ? new Result(Is.Failed, -12) : result;
  }

  private drain(): Result {
    if (this.isWriterDone || this.closedQuietly) return new Result(Is.Done, 0);
    if (this.outgoing.length === 0) return new Result(Is.Wrote, 0);
    const result = this.tryWrite(this.outgoing.waiting());
    if (result.is === Is.Pending) this.outgoing.drop(result.n);
    else this.outgoing.clear();
    this.isBackedUp = this.outgoing.length > 0;
    if (this.isBackedUp) this.watch();
    return result;
  }

  // ── what happens ──

  private onWrite(n: int, status: Is): void {
    this.written += n;
    const hasMore = this.outgoing.length > 0;
    this.reference(hasMore);
    if (hasMore) {
      unflushed.add(this);
      if (!isFlushDue) afterJobs(new Flush());
      isFlushDue = true;
    }
    if (status === Is.Pending && hasMore) return;
    const wasPending = this.isWaitedFor;
    if (wasPending) this.willGive(this.consumed);
    if (wasPending) this.runPending();
    if (wasPending || (status === Is.Wrote && !hasMore)) this.resumeSource();
    if (wasPending) drain();
    if (this.isDone && this.outgoing.length === 0) {
      if (status === Is.Done) this.closeWriter();
      else this.endWriter();
    }
    if (status === Is.Done) this.tellClosed(undefined);
  }

  private onError(e: JS): void {
    if (!this.isWaitedFor) return;
    this.willFail(e);
    this.runPending();
  }

  private onClose(): void {
    unflushed.delete(this);
    this.tellClosed(this.writeError);
    const { streamDone, streamError } = this;
    this.stream = this.streamDone = null;
    this.claim?.delist();
    this.streamError = EMPTY;
    this.writeError = undefined;
    if (streamError === EMPTY) streamDone?.fulfill(this.streamBytes);
    else streamDone?.reject(streamError);
    this.detach();
  }

  private resumeSource(): void {
    const isDue = this.isPullDue;
    this.isPullDue = false;
    if (isDue) this.tellSource();
  }

  private recordFailure(error: int): JSObject {
    const e = systemError(error, "write", "");
    if (this.streamError === EMPTY) this.streamError = this.writeError = e;
    return e;
  }

  private willGive(value: JS): void {
    this.outcome = value;
    this.hasFailed = false;
  }

  private willFail(e: JS): void {
    this.outcome = e;
    this.hasFailed = true;
  }

  private runPending(): void {
    this.isArmed = false;
    if (!this.isWaitedFor) return;
    const { outcome, hasFailed } = this;
    this.consumed = 0;
    this.willGive(false);
    if (hasFailed) this.refuse(outcome);
    else this.release(outcome);
  }

  private runPendingLater(): void {
    if (!this.isArmed) soon(new Settling(this));
    this.isArmed = true;
  }

  runPendingIfArmed(): void {
    if (this.isArmed) this.runPending();
  }

  /** Whether to try again */
  autoFlush(): boolean {
    if (this.outgoing.length === 0) this.reference(false);
    if (this.outgoing.length === 0 || this.isDone) return false;
    const { is, n } = this.drain();
    if (is === Is.Pending) return true;
    this.reference(false);
    if (is === Is.Failed) {
      const e = this.recordFailure(n);
      this.isDone = true;
      if (this.isWaitedFor) this.willFail(e);
      this.endWriter();
    }
    if (this.isWaitedFor) this.runPendingLater();
    if (is === Is.Wrote) this.resumeSource();
    return false;
  }

  private toJS({ is, n }: Result, accepted: int): JS {
    if (is === Is.Done || is === Is.Wrote) return is === Is.Done && n <= 0 ? true : n;
    if (is === Is.Failed) {
      const e = systemError(n, "write", "");
      if (!this.isWaitedFor) return rejected(e);
      this.willFail(e);
      this.runPendingLater();
      return this.wait(0);
    }
    if (!this.isBackedUp) return accepted;
    this.isPullDue = true;
    this.willGive((this.consumed += accepted));
    return this.wait(0);
  }

  // ── what is asked ──

  private setUp(where: Opening): void {
    if (this.stream !== null) return;
    const handle = where.open();
    const fd = handle.waiting.descriptor()!;
    const format = FileFacts.of(fd)?.kind ?? FileKind.Regular;
    const isTerminal = format === FileKind.Character && isatty(fd.number);
    const flags = Math.max(sys.getFlags(fd, 3), 0);
    if (this.isSynchronous || isTerminal) sys.setFlags(fd, 4, flags & ~NONBLOCK);
    const isNonblocking = !this.isSynchronous && !isTerminal && ((flags & NONBLOCK) !== 0 || sys.setFlags(fd, 4, flags | NONBLOCK) >= 0);
    const canBeWatched = isTerminal || format === FileKind.Pipe || format === FileKind.Socket;
    if (canBeWatched && this.kind !== Kind.File && this.handle !== null) {
      handle.waiting.take()?.[Symbol.dispose]();
      this.reference(false);
      throw systemError(-2, "epoll_ctl", "");
    }
    if (canBeWatched) this.letGo();
    else this.closeWriter();
    handle.waiting.reference(false);
    this.handle = handle;
    this.owns = true;
    this.kind = !canBeWatched ? Kind.File : format === FileKind.Socket ? Kind.Socket : isNonblocking ? Kind.NonblockingPipe : Kind.Pipe;
    this.isSynchronous = isTerminal;
    if (this.outgoing.length > 0) unflushed.add(this);
  }

  /** What there is room for has gone when the call returns. */
  stopBuffering(): void {
    const fd = this.handle?.waiting.descriptor() ?? null;
    this.isSynchronous = true;
    if (fd !== null) sys.setFlags(fd, 4, Math.max(sys.getFlags(fd, 3), 0) & ~NONBLOCK);
  }

  startAt(where: Opening | null): void {
    if (where !== null && E.imaging.isHostOnly) E.deed(() => void this.setUp(where));
    else if (where !== null) this.setUp(where);
    this.isDone = false;
  }

  start(mark: int): void {
    this.isDone = false;
  }

  private finishWrite(result: Result, count: int, before: int): JS {
    const { is, n } = result;
    if (is === Is.Done && n < 0) return true;
    if (is !== Is.Failed) this.report(n, is);
    if (is === Is.Pending) this.watch();
    if (is !== Is.Failed) this.streamBytes += is === Is.Done ? n : count;
    else if (this.streamDone !== null) this.recordFailure(n);
    return this.toJS(result, is === Is.Pending ? Math.max(this.outgoing.length + n - before, 0) : 0);
  }

  writeChunk(chunk: JS): JS {
    const before = this.outgoing.length;
    let count = 0;
    const result = withBytes(chunk, bytes => ((count = bytes.length) === 0 || this.isDone ? new Result(Is.Done, -1) : this.add(bytes)));
    return count === 0 ? 0 : this.finishWrite(result, count, before);
  }

  write(bytes: Uint8Array): boolean {
    if (this.isDone) return true;
    const before = this.outgoing.length;
    const count = bytes.length;
    const room = this.finishWrite(this.add(bytes), count, before);
    if (!(room instanceof JSPromise)) return true;
    if (this.streamDone !== null) room.noteHandled();
    return false;
  }

  flush(waits: boolean): JS {
    if (this.isWaitedFor) return this.wait(0);
    if (this.isDone) return undefined;
    const hadSome = this.outgoing.length > 0;
    const result = this.drain();
    if (hadSome && this.outgoing.length === 0) this.reference(false);
    if (result.is === Is.Failed) throw systemError(result.n, "write", "");
    this.written += result.n;
    return this.toJS(result, result.n);
  }

  /** `end()` */
  end(): JS {
    if (this.isDone) return this.isWaitedFor ? this.wait(0) : this.written;
    const { is, n } = this.drain();
    const isPending = this.isWaitedFor;
    if (is === Is.Pending) {
      this.written += n;
      this.isDone = true;
      this.willGive(isPending ? this.consumed : (this.consumed += n));
      return this.wait(0);
    }
    const e = is === Is.Failed ? this.recordFailure(n) : null;
    if (is === Is.Done) this.reference(false);
    if (e !== null) this.isDone = true;
    if (e !== null && isPending) this.willFail(e);
    this.endWriter();
    if (isPending) this.runPendingLater();
    if (e !== null && !isPending) throw e;
    return isPending ? this.wait(0) : n;
  }

  /** `close()`. The error, if nobody waits for it. */
  close(): JSObject | null {
    if (this.isDone) return null;
    const isPending = this.isWaitedFor;
    const { is, n } = this.drain();
    const e = is === Is.Failed ? this.recordFailure(n) : null;
    if (e === null) this.written += n;
    if (e !== null || is === Is.Pending) this.isDone = true;
    if (is === Is.Pending) return null;
    if (e !== null && isPending) this.willFail(e);
    if (isPending) this.runPendingLater();
    this.endWriter();
    return isPending ? null : e;
  }

  fail(reason: JS): void {
    if (this.streamError === EMPTY) this.streamError = reason;
    this.close();
  }

  /** The process that reads has ended. */
  abandon(isFine: boolean): void {
    const stream = this.stream;
    this.isDone = true;
    this.stream = null;
    if (stream !== null && !isFine) handled(stream.cancel(undefined));
    this.closeWriter();
    if (this.isWaitedFor) this.willFail(systemError(-32, "write", ""));
    this.runPending();
  }

  private rejectStream(reason: JS): void {
    if (this.streamError === EMPTY) this.streamError = reason;
    this.stream = null;
    if (this.isDone) return;
    this.isDone = true;
    this.closeWriter();
  }

  /** For how many bytes it has been given, once they are written */
  whenClosed(): JSPromise {
    return (this.streamDone ??= E.newPromise());
  }

  /** `reports`: what keeps it from starting is an unhandled rejection. */
  pipe(stream: ReadableObject, reports: boolean = false): JSPromise {
    const done = this.whenClosed();
    const counted = this.counted;
    this.claim = claim(() => counted.drop());
    this.stream = stream;
    const pumping = E.attempt<JS>(
      () => pump(stream, this),
      thrown => {
        handled(done);
        this.rejectStream(thrown);
        throw thrown;
      },
    );
    if (!(pumping instanceof JSPromise)) return this.close(), done;
    if (reports && pumping.state === E.State.Rejected) return this.rejectStream(pumping.value), done;
    if (pumping.state === E.State.Pending) this.reference(true);
    pumping.whenSettled(
      () => void this.close(),
      reason => this.rejectStream(reason),
    );
    return done;
  }
}

class SinkObject extends Loose {
  references = 1;

  constructor(public sink: FileSink | null) {
    super(sinkShape ?? makeShape());
  }

  open(): FileSink {
    if (this.sink !== null) return this.sink;
    throw newError(
      'This FileSink has already been closed. A "direct" ReadableStream terminates its underlying socket once `async pull()` returns.',
    );
  }

  count(by: int): undefined {
    this.references = Math.max(this.references + by, 0);
    if (this.references === Math.max(by, 0)) this.sink?.reference(by > 0);
  }
}

/** What `start()` is told, or else the error */
export function openingIn(options: JS): Opening | JSObject | null {
  if (!(options instanceof JSObject)) return null;
  const given = option(options, "path");
  const path = given instanceof E.StringObject ? E.toStr(given) : given;
  const fd = option(options, "fd");
  if (path !== undefined) return typeof path === "string" ? new Opening(path, -1) : systemError(-22, "write", "");
  if (fd == null || fd === "") return null;
  return typeof fd === "number" && fd >= 0 && fd <= 2147483647 ? new Opening("", fd | 0) : systemError(-9, "write", "");
}

let sinkShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(sinkShape, (sinkShape = it)), () => null);

function makeShape(): E.Shape {
  const cast = (v: JS): SinkObject | null => (E.imaging.isOn && contact(), v instanceof SinkObject ? v : null);
  const c = new Native<SinkObject>("FileSink", cast);
  c.finish(0, () => throwCoded("ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor"));
  const method = (name: Atom, arity: u8, body: Own<(s: SinkObject, args: Args) => JS>): void => c.method(name, arity, body, P.Enumerable);
  method("close", 0, s => {
    const e = s.sink?.close() ?? null;
    s.sink = null;
    if (e !== null) throw e;
    return undefined;
  });
  method("flush", 1, s => s.open().flush(false));
  method("end", 0, s => s.open().end());
  method("start", 1, (s, args) => {
    const where = openingIn(args.at(0));
    const sink = s.open();
    if (where instanceof JSObject) throw where;
    return void sink.startAt(where);
  });
  method("write", 1, (s, args) => {
    if (args.length === 0) throwCoded("ERR_MISSING_ARGS", 'The "chunk" argument must be specified');
    const given = args.at(0);
    const chunk = given instanceof E.StringObject ? E.toStr(given) : given;
    return s.open().writeChunk(chunk);
  });
  c.proto.append("ref", E.newNative("ref", 0, self => cast(self)?.count(1)), P.Enumerable);
  c.proto.append("unref", E.newNative("unref", 0, self => cast(self)?.count(-1)), P.Enumerable);
  method("_getFd", 0, s => s.sink?.number);
  c.proto.append("sinkId", 2, P.Configurable);
  return (sinkShape = E.rootShape(c.proto));
}

export function sinkObject(sink: FileSink): JSObject {
  return new SinkObject(sink);
}

export function exposeFileSinks(into: JSObject): void {
  const sinkIn = (v: JS): FileSink | null => (E.imaging.isOn && contact(), v instanceof SinkObject ? v.sink : null);
  expose(into, "newFileSink", 2, (self, args) => {
    const handle = args.at(0);
    return handle instanceof Handle ? new SinkObject(FileSink.ofSocket(handle, args.at(1) === true, args.at(2) !== false)) : refuse("Not a handle");
  });
  expose(into, "abandonSink", 2, (self, args) => void sinkIn(args.at(0))?.abandon(args.at(1) === true));
  expose(into, "hasSinkClosed", 1, (self, args) => sinkIn(args.at(0))?.hasClosed !== false);
  expose(into, "closeWriterOf", 1, (self, args) => void sinkIn(args.at(0))?.closeWriter());
  expose(into, "pipeToSink", 2, (self, args) => {
    const stream = args.at(0);
    return stream instanceof ReadableObject ? sinkIn(args.at(1))?.pipe(stream, true) : refuse("Expected a ReadableStream");
  });
  expose(into, "stopBuffering", 1, (self, args) => void sinkIn(args.at(0))?.stopBuffering());
  expose(into, "countOfSinks", 0, () => liveCount);
  if (E.imaging.isOn) standInForOutput(into.getProp("stopBuffering"));
}

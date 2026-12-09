"use dough";
// From a stream into a native sink
import * as E from "../../index.ts";
import { JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Sink } from "../net/sink.ts";
import { newError } from "../system.ts";
import { DirectSource, Target } from "./direct.ts";
import { Queued, ReadableObject, Reader, Request, State } from "./readable.ts";
import { failQuietly, fulfilled, handled, Line } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

export const shapes = { controller: E.NO_SHAPE };
eachGlobal<E.Shape>(it => former(shapes.controller, (shapes.controller = it)), () => E.NO_SHAPE);

abstract class Filler extends Request {
  abstract ready(): void;
  abstract closed(reason: JS, isSinkClosed: boolean): void;
}

export class SinkController extends Target {
  isDetached = false;
  private isSinkClosed = false;
  filler: Filler | null = null;
  failure: JS = undefined;

  constructor(
    stream: ReadableObject,
    readonly sink: Sink,
  ) {
    super(shapes.controller, stream);
    sink.source = this;
  }

  private isOpen(): boolean {
    if (!this.isDetached || this.isSinkClosed) return !this.isDetached;
    const why = 'A "direct" ReadableStream terminates its underlying socket once `async pull()` returns.';
    throw newError("This " + this.sink.name + " has already been closed. " + why);
  }

  private tell(reason: JS, isSinkClosed: boolean): void {
    const filler = this.filler;
    this.filler = null;
    filler?.closed(reason, isSinkClosed);
  }

  sinkIsReady(): void {
    this.filler?.ready();
  }

  sinkIsClosed(reason: JS): void {
    this.isSinkClosed = true;
    this.tell(reason, true);
  }

  detach(): void {
    if (!this.isDetached) this.sink.source = null;
    this.isDetached = true;
    this.tell(this.failure, false);
  }

  private finish(how: () => JS): JS {
    if (this.isDetached) return undefined;
    this.isDetached = true;
    this.sink.source = null;
    try {
      return how();
    } finally {
      this.detach();
    }
  }

  error(reason: JS): void {
    this.finish(() => {
      this.failure ??= reason;
      return void this.sink.fail(reason);
    });
  }

  end(): JS {
    return this.finish(() => this.sink.end());
  }

  close(reason: JS): void {
    if (E.toBoolean(reason)) this.error(reason);
    else this.end();
  }

  flush(waits: boolean): JS {
    return this.isOpen() ? this.sink.flush(waits) : 0;
  }

  start(mark: JS): void {
    if (this.isOpen()) this.sink.start(typeof mark === "number" ? Math.max(E.toInt32(mark), 0) : -1);
  }

  write(chunk: JS): JS {
    const plain = chunk instanceof E.StringObject ? E.toStr(chunk) : chunk;
    return this.isOpen() ? this.sink.writeChunk(plain) : 0;
  }

  cancelSteps(reason: JS): JSPromise {
    const filler = this.filler;
    this.end();
    return filler instanceof Direct ? filler.source.cancel(this.stream, reason) : fulfilled();
  }

  startFor(filler: Filler, mark: number): void {
    this.start(mark);
    if (this.isDetached) E.throwType("Cannot start stream with closed controller");
    this.filler = filler;
  }
}

class Direct extends Filler {
  closing: JSPromise | null = null;

  constructor(
    readonly source: DirectSource,
    private readonly to: SinkController,
  ) {
    super();
  }

  chunk(value: JS): void {}
  close(value: JS): void {}
  error(reason: JS): void {}
  ready(): void {}

  closed(reason: JS, isSinkClosed: boolean): void {
    const { to, closing } = this;
    const context = to.stream.context;
    this.closing = null;
    to.stream.isHeld = false;
    if (E.toBoolean(reason)) {
      if (isSinkClosed) to.stream.close();
      else to.stream.fail(reason);
      if (closing !== null) failQuietly(closing, reason);
    } else {
      to.stream.close();
      closing?.fulfill(undefined);
    }
    to.end();
    to.stream.context = context;
    if (isSinkClosed) handled(this.source.cancel(to.stream, reason));
    to.stream.context = undefined;
  }
}

function pumpDirect(source: DirectSource, to: SinkController): JS {
  const stream = to.stream;
  stream.dormant = null;
  if (!source.canPull()) return void to.end();
  const filler = new Direct(source, to);
  to.startFor(filler, stream.givenMark >= 64 ? stream.givenMark : 64);
  stream.controller = to;
  stream.isDisturbed = stream.isHeld = stream.isConsumed = true;
  const result = source.pull(to);
  if (result instanceof JSPromise) {
    result.whenSettled(
      () => E.attempt(() => void to.end(), thrown => E.host.report(thrown)),
      reason => E.attempt(() => to.error(E.toBoolean(reason) ? reason : newError("pull() rejected")), thrown => E.host.report(thrown)),
    );
  }
  if (to.failure !== undefined) return failQuietly(E.newPromise(), to.failure);
  return stream.state !== State.Readable ? undefined : (filler.closing = handled(E.newPromise()));
}

const enum Got {
  Chunk,
  End,
}

class Arrival extends E.Reaction {
  got: Got = Got.Chunk;

  constructor(private readonly of: Pumping) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    this.of.guard(() => (isRejected ? this.of.abrupt(value) : this.got === Got.End ? this.of.finish() : this.of.arrived(value)));
  }
}

class Pumping extends Filler {
  readonly result: JSPromise = E.newPromise();
  private reader: Reader | null = null;
  private isClosed = false;
  private isOver = false;
  private isWaiting = false;
  private readonly batch = new Line<JS>();
  private readonly arrival: Arrival = new Arrival(this);
  private readonly later: E.Reaction = E.inThisContext(this.arrival);

  constructor(private readonly to: SinkController) {
    super();
  }

  guard(step: () => void): void {
    if (!this.isOver) E.attempt(step, thrown => this.abrupt(thrown));
  }

  private release(): void {
    this.isOver = this.to.stream.isSpent = true;
    this.batch.clear();
    this.reader?.release();
  }

  finish(): void {
    this.isClosed = true;
    const ended = this.to.end();
    this.release();
    this.to.stream.close();
    this.result.resolve(ended);
  }

  abrupt(reason: JS): void {
    const wasClosed = this.isClosed;
    this.isClosed = true;
    if (this.result.state === E.State.Pending) this.result.reject(reason);
    if (this.reader === null && this.to.stream.isLocked) {
      this.isOver = true;
    } else {
      handled(this.to.stream.cancel(reason));
      this.release();
    }
    if (!wasClosed) this.to.error(reason);
  }

  chunk(value: JS): void {
    E.enqueue(this.later, value, false);
  }

  close(value: JS): void {
    this.arrival.got = Got.End;
    E.enqueue(this.later, undefined, false);
  }

  error(reason: JS): void {
    E.enqueue(this.later, reason, true);
  }

  private writeBatch(): void {
    while (this.batch.length > 0) {
      const wrote = this.to.write(this.batch.shift());
      if (!(wrote instanceof JSPromise)) continue;
      if (handled(wrote).state === E.State.Rejected) throw wrote.value;
      if ((this.isWaiting = wrote.state === E.State.Pending)) return;
    }
    if (this.isClosed || this.to.stream.state === State.Closed) this.finish();
    else this.to.stream.read(this);
  }

  private takeQueued(): void {
    const c = this.to.stream.controller;
    if (!(c instanceof Queued) || c.isEmpty()) return;
    const chunks: JS[] = [];
    c.drainInto(chunks);
    for (const chunk of chunks) this.batch.push(chunk);
  }

  arrived(chunk: JS): void {
    this.batch.push(chunk);
    this.takeQueued();
    this.writeBatch();
  }

  private lock(): Reader {
    const stream = this.to.stream;
    if (stream.isLocked) return stream.lock();
    return E.attempt(
      () => stream.lock(),
      thrown => {
        stream.isConsumed = stream.isDisturbed = stream.isSpent = true;
        stream.fail(thrown);
        throw thrown;
      },
    );
  }

  begin(): void {
    const stream = this.to.stream;
    this.reader = this.lock();
    stream.isConsumed = stream.isDisturbed = true;
    if (stream.state === State.Errored) throw stream.error;
    this.takeQueued();
    if (this.batch.length === 0 && stream.state === State.Closed) return this.finish();
    if (this.to.isDetached) E.throwType("Cannot start stream with closed controller");
    this.to.filler = this;
    this.to.start(stream.givenMark || 0);
    if (!this.isOver) this.writeBatch();
  }

  ready(): void {
    const wasWaiting = this.isWaiting;
    this.isWaiting = false;
    if (wasWaiting) this.guard(() => (this.isClosed ? this.finish() : this.writeBatch()));
  }

  closed(reason: JS, isSinkClosed: boolean): void {
    const wasClosed = this.isClosed;
    this.isClosed = true;
    this.to.end();
    if (!wasClosed) handled(this.to.stream.cancel(reason));
    this.ready();
  }
}

/** Nothing if it is over, or else a promise */
export function pump(stream: ReadableObject, sink: Sink): JS {
  const to = new SinkController(stream, sink);
  const source = stream.dormant;
  if (source instanceof DirectSource && !stream.isLocked) {
    return E.attempt(
      () => pumpDirect(source, to),
      thrown => {
        to.detach();
        throw thrown;
      },
    );
  }
  const pumping = new Pumping(to);
  pumping.guard(() => pumping.begin());
  return pumping.result;
}

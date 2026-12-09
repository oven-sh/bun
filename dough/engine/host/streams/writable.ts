"use dough";
import * as E from "../../index.ts";
import { JSObject, Loose, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { outOfMemory } from "../limits.ts";
import { newSignal, SignalObject } from "../web/signals.ts";
import {
  failQuietly,
  follow,
  fulfilled,
  invalidState,
  Line,
  outcomeOf,
  promiseFrom,
  rejected,
  resolved,
  Sized,
  typeError,
} from "./shared.ts";
import type { Outcome } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

export const shapes = { stream: E.NO_SHAPE, writer: E.NO_SHAPE, controller: E.NO_SHAPE };
eachGlobal<E.Shape>(it => former(shapes.stream, (shapes.stream = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.writer, (shapes.writer = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.controller, (shapes.controller = it)), () => E.NO_SHAPE);

export const enum State {
  Writable,
  Erroring,
  Errored,
  Closed,
}

export abstract class Destination {
  abstract write(chunk: JS, controller: JSObject): Outcome;
  abstract close(): Outcome;
  abstract abort(reason: JS): JSPromise;
  /** What is being written need not be finished. */
  abandon(): void {}
}

export class ScriptDestination extends Destination {
  constructor(
    private readonly underlying: JS,
    private readonly writes: JS,
    private readonly closes: JS,
    private readonly aborts: JS,
  ) {
    super();
  }

  write(chunk: JS, controller: JSObject): Outcome {
    return this.writes === undefined ? null : outcomeOf(() => E.call2(this.writes, this.underlying, chunk, controller));
  }

  close(): Outcome {
    return this.closes === undefined ? null : outcomeOf(() => E.call0(this.closes, this.underlying));
  }

  abort(reason: JS): JSPromise {
    return this.aborts === undefined ? fulfilled() : promiseFrom(() => resolved(E.call1(this.aborts, this.underlying, reason)));
  }
}

/** Who writes without promises */
export abstract class Feeder extends E.Reaction {
  /** How many chunks are neither written nor given up */
  unwritten = 0;
  /** `settled` is to be called when there is room. */
  waitsForRoom = false;
  abstract allWritten(): void;
}

export class WritableController extends Loose {
  constructor(readonly stream: WritableObject) {
    super(shapes.controller);
  }
}

/** Of starting, of each write, and of closing */
class Progress extends E.Reaction {
  constructor(private readonly of: WritableObject) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    this.of.proceed(value, isRejected);
  }
}

class Abort {
  readonly promise: JSPromise = E.newPromise();

  constructor(
    readonly reason: JS,
    readonly wasErroring: boolean,
  ) {}
}

export class WritableObject extends Loose {
  state: State = State.Writable;
  error: JS = undefined;
  writer: Writer | null = null;
  isFull: boolean;
  readonly controller: WritableController = new WritableController(this);
  readonly progress: E.Reaction = new Progress(this);
  private readonly queue = new Sized();
  private readonly writes = new Line<JSPromise | Feeder>();
  private writing: JSPromise | Feeder | null = null;
  private toClose: JSPromise | null = null;
  private closing: JSPromise | null = null;
  private aborting: Abort | null = null;
  private isStarted = false;
  private aborter: SignalObject | null = null;
  private ended: JSPromise | null = null;

  constructor(
    shape: E.Shape,
    private destination: Destination | null,
    private readonly mark: number,
    private size: JS,
  ) {
    super(shape);
    this.isFull = mark <= 0;
  }

  get signal(): SignalObject {
    return (this.aborter ??= newSignal());
  }

  get isClosing(): boolean {
    return this.toClose !== null || this.closing !== null;
  }

  private get isOver(): boolean {
    return this.state === State.Closed || this.state === State.Errored;
  }

  /** For `node:stream` */
  whenEnded(): JSPromise {
    return (this.ended ??= this.newClosed());
  }

  newClosed(): JSPromise {
    return this.state === State.Closed
      ? fulfilled()
      : this.state === State.Errored
        ? failQuietly(E.newPromise(), this.error)
        : E.newPromise();
  }

  newReady(): JSPromise {
    if (this.state === State.Erroring || this.state === State.Errored) return failQuietly(E.newPromise(), this.error);
    return this.isFull && this.state === State.Writable && !this.isClosing ? E.newPromise() : fulfilled();
  }

  started(result: JS): void {
    if (result instanceof JSObject) resolved(result).react(this.progress);
    else E.enqueue(E.inThisContext(this.progress), undefined, false);
  }

  desiredSize(): JS {
    return this.state === State.Writable ? this.mark - this.queue.total : this.state === State.Closed ? 0 : null;
  }

  letGo(): void {
    this.destination = null;
    this.size = undefined;
  }

  private updateFullness(): void {
    const isFull = this.mark - this.queue.total <= 0;
    if (isFull === this.isFull || this.isClosing || this.state !== State.Writable) return;
    this.isFull = isFull;
    this.writer?.sawFullness(isFull);
  }

  private advance(): void {
    if (!this.isStarted || this.writing !== null) return;
    if (this.state === State.Erroring) return this.finishErroring();
    const destination = this.destination;
    if (this.queue.length > 0) {
      this.writing = this.writes.shift() ?? null;
      follow(destination === null ? null : destination.write(this.queue.first, this.controller), this.progress);
    } else if (this.toClose !== null) {
      this.closing = this.toClose;
      this.toClose = null;
      const outcome = destination === null ? null : destination.close();
      this.letGo();
      follow(outcome, this.progress);
    }
  }

  private static settle(write: JSPromise | Feeder | undefined, reason: JS, isRejected: boolean): void {
    if (write instanceof Feeder) {
      if (--write.unwritten === 0) write.allWritten();
    } else if (isRejected) {
      write?.reject(reason);
    } else {
      write?.fulfill(undefined);
    }
  }

  private wrote(write: JSPromise | Feeder, reason: JS, isRejected: boolean): void {
    if (isRejected && this.state === State.Writable) this.letGo();
    WritableObject.settle(write, reason, isRejected);
    this.writing = null;
    if (isRejected) return this.dealWith(reason);
    this.queue.shift();
    this.updateFullness();
    this.advance();
  }

  private closed(closing: JSPromise, reason: JS, isRejected: boolean): void {
    const aborting = this.aborting;
    this.closing = this.aborting = null;
    if (isRejected) {
      closing.reject(reason);
      aborting?.promise.reject(reason);
      return this.dealWith(reason);
    }
    closing.fulfill(undefined);
    aborting?.promise.fulfill(undefined);
    this.error = undefined;
    this.state = State.Closed;
    this.ended?.fulfill(undefined);
    this.writer?.sawClosed();
  }

  proceed(value: JS, isRejected: boolean): void {
    const { writing, closing } = this;
    if (writing !== null) return this.wrote(writing, value, isRejected);
    if (closing !== null) return this.closed(closing, value, isRejected);
    this.isStarted = true;
    if (isRejected) this.dealWith(value);
    else this.advance();
  }

  private dealWith(reason: JS): void {
    if (this.state === State.Writable) this.startErroring(reason);
    else this.finishErroring();
  }

  private startErroring(reason: JS): void {
    this.state = State.Erroring;
    this.error = reason;
    this.writer?.failReady(reason);
    if (this.writing !== null) this.destination?.abandon();
    if (this.writing === null && this.closing === null && this.isStarted) this.finishErroring();
  }

  private tellOfError(): void {
    this.toClose?.reject(this.error);
    this.toClose = null;
    this.writer?.sawError(this.error);
  }

  private finishErroring(): void {
    this.state = State.Errored;
    if (this.ended !== null) failQuietly(this.ended, this.error);
    this.queue.clear();
    while (this.writes.length > 0) WritableObject.settle(this.writes.shift(), this.error, true);
    const aborting = this.aborting;
    this.aborting = null;
    if (aborting?.wasErroring === true) aborting.promise.reject(this.error);
    if (aborting === null || aborting.wasErroring) return this.tellOfError();
    const aborted = this.destination?.abort(aborting.reason) ?? fulfilled();
    this.letGo();
    aborted.whenSettled(
      () => (aborting.promise.fulfill(undefined), this.tellOfError()),
      reason => (aborting.promise.reject(reason), this.tellOfError()),
    );
  }

  fail(reason: JS): void {
    if (this.state !== State.Writable) return;
    this.startErroring(reason);
    this.letGo();
  }

  abort(reason: JS): JSPromise {
    if (this.isOver) return fulfilled();
    this.signal.abort(reason);
    if (this.isOver) return fulfilled();
    if (this.aborting !== null) return this.aborting.promise;
    const wasErroring = this.state === State.Erroring;
    const aborting = new Abort(wasErroring ? undefined : reason, wasErroring);
    this.aborting = aborting;
    if (!wasErroring) this.startErroring(reason);
    return aborting.promise;
  }

  close(): JSPromise {
    if (this.isOver) return rejected(invalidState("Cannot close a WritableStream that is closed or errored"));
    const promise = E.newPromise();
    this.toClose = promise;
    if (this.isFull && this.state === State.Writable) this.writer?.sawFullness(false);
    if (this.closing === null) this.advance();
    return promise;
  }

  private measure(chunk: JS): number {
    return E.attempt<number>(
      () => E.toNumber(E.call1(this.size, undefined, chunk)),
      thrown => (this.fail(thrown), 1),
    );
  }

  private refusal(writer: Writer): JS {
    if (writer.stream !== this)
      return typeError("This WritableStreamDefaultWriter was released while the queuing strategy's size() was running");
    const isShut = this.state !== State.Errored && (this.isClosing || this.state === State.Closed);
    return isShut ? typeError("Cannot write to a WritableStream that is closing or closed") : this.error;
  }

  write(writer: Writer, chunk: JS, write: JSPromise | Feeder): void {
    const isMeasured = this.size !== undefined;
    const size = isMeasured ? this.measure(chunk) : 1;
    if (this.state !== State.Writable || this.isClosing || writer.stream !== this) {
      return WritableObject.settle(write, this.refusal(writer), true);
    }
    this.writes.push(write);
    if (this.queue.isFull) return this.fail(outOfMemory());
    if (!isMeasured) this.queue.pushOne(chunk);
    else if (
      !E.attempt(
        () => (this.queue.push(chunk, size), true),
        thrown => (this.fail(thrown), false),
      )
    )
      return;
    this.updateFullness();
    this.advance();
  }
}

export class Writer extends Loose {
  stream: WritableObject | null;
  feeder: Feeder | null = null;
  private ready: JSPromise | null = null;
  private closed: JSPromise | null = null;
  private complaint: JSObject | null = null;

  constructor(shape: E.Shape, stream: WritableObject) {
    super(shape);
    if (stream.writer !== null) throw invalidState("WritableStream is locked");
    this.stream = stream;
    stream.writer = this;
  }

  private released(): JSObject {
    return (this.complaint ??= invalidState("Writer has been released"));
  }

  whenReady(): JSPromise {
    return (this.ready ??= this.stream?.newReady() ?? failQuietly(E.newPromise(), this.released()));
  }

  whenClosed(): JSPromise {
    return (this.closed ??= this.stream?.newClosed() ?? failQuietly(E.newPromise(), this.released()));
  }

  sawFullness(isFull: boolean): void {
    if (isFull) return void (this.ready = null);
    if (this.ready?.state === E.State.Pending) this.ready.fulfill(undefined);
    const feeder = this.feeder;
    if (feeder === null || !feeder.waitsForRoom) return;
    feeder.waitsForRoom = false;
    E.enqueue(feeder, undefined, false);
  }

  failReady(reason: JS): void {
    const ready = this.ready;
    this.ready = failQuietly(ready?.state === E.State.Pending ? ready : E.newPromise(), reason);
  }

  sawClosed(): void {
    this.closed?.fulfill(undefined);
  }

  sawError(reason: JS): void {
    if (this.closed !== null) failQuietly(this.closed, reason);
  }

  write(stream: WritableObject, chunk: JS): JSPromise {
    const promise = E.newPromise();
    stream.write(this, chunk, promise);
    return promise;
  }

  release(): void {
    const { stream, ready, closed } = this;
    if (stream === null) return;
    stream.writer = this.stream = this.feeder = null;
    if (ready === null && closed === null) return;
    const e = this.released();
    this.ready = failQuietly(ready?.state === E.State.Pending ? ready : E.newPromise(), e);
    this.closed = failQuietly(closed?.state === E.State.Pending ? closed : E.newPromise(), e);
  }
}

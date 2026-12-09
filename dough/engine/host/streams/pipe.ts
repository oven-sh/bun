"use dough";
import { EMPTY } from "dough";
import * as E from "../../index.ts";
import { JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { OnAbort, SignalObject } from "../web/signals.ts";
import { ReadableObject, Reader, Request, State as Reading } from "./readable.ts";
import { fulfilled, rejected, soon, typeError } from "./shared.ts";
import { Feeder, shapes, State as Writing, WritableObject, Writer } from "./writable.ts";

export class PipeOptions implements Value {
  preventsAbort = false;
  preventsCancel = false;
  preventsClose = false;
  signal: SignalObject | null = null;
}

const enum Action {
  None,
  Abort,
  Cancel,
  Close,
  AbortAndCancel,
}

class Read extends Request {
  constructor(private readonly of: Pipe) {
    super();
  }

  chunk(value: JS): void {
    this.of.got(value);
  }

  close(value: JS): void {
    this.of.isReading = false;
    this.of.checkSource();
  }

  error(reason: JS): void {
    this.close(undefined);
  }
}

class Write extends E.Reaction {
  constructor(private readonly of: Pipe) {
    super();
  }

  settled(chunk: JS, isRejected: boolean): void {
    E.attempt(
      () => this.of.write(chunk),
      thrown => E.host.report(thrown),
    );
  }
}

class Pipe extends Feeder {
  readonly promise: JSPromise = E.newPromise();
  isReading = false;
  private readonly read: Read = new Read(this);
  private readonly later: E.Reaction = E.inThisContext(new Write(this));
  private readonly context: JS = E.asyncContext.current;
  private onAbort: OnAbort | null = null;
  private isEnding = false;
  private hasActed = false;
  private isOver = false;
  private action: Action = Action.None;
  private failure: JS | Empty = EMPTY;

  constructor(
    private readonly from: ReadableObject,
    private readonly to: WritableObject,
    private readonly reader: Reader,
    private readonly writer: Writer,
    private readonly options: PipeOptions,
  ) {
    super();
  }

  private get hasRoom(): boolean {
    return this.to.state === Writing.Writable && !this.to.isFull;
  }

  start(): void {
    const signal = this.options.signal;
    this.writer.feeder = this;
    this.from.isDisturbed = true;
    if (signal?.isAborted === true) return this.end(Action.AbortAndCancel, signal.reason);
    signal?.follow((this.onAbort = new OnAbort(reason => this.end(Action.AbortAndCancel, reason))));
    this.reader.whenClosed().whenSettled(
      () => this.checkSource(),
      () => this.checkSource(),
    );
    this.writer.whenClosed().whenSettled(
      () => this.checkDestination(),
      () => this.checkDestination(),
    );
    if (this.from.state === Reading.Errored) this.checkSource();
    if (this.to.state === Writing.Errored) this.checkDestination();
    this.checkSource();
    this.checkDestination();
    this.settled(undefined, false);
  }

  checkSource(): void {
    if (this.from.state === Reading.Errored) this.end(this.options.preventsAbort ? Action.None : Action.Abort, this.from.error);
    else if (this.from.state === Reading.Closed) this.end(this.options.preventsClose ? Action.None : Action.Close, EMPTY);
  }

  private checkDestination(): void {
    const action = this.options.preventsCancel ? Action.None : Action.Cancel;
    if (this.isEnding) return;
    if (this.to.state === Writing.Errored) return this.end(action, this.to.error);
    if (!this.to.isClosing && this.to.state !== Writing.Closed) return;
    this.end(action, typeError("The destination WritableStream closed before all of the data could be piped to it"));
  }

  /** There is room. */
  settled(value: JS, isRejected: boolean): void {
    if (this.isEnding || this.isReading || this.to.state !== Writing.Writable) return;
    this.waitsForRoom = this.to.isFull;
    if (this.waitsForRoom) return;
    this.isReading = true;
    this.from.read(this.read);
  }

  /** Still counts as reading, until it is written. */
  got(chunk: JS): void {
    if (this.isOver) return;
    this.unwritten++;
    E.enqueue(this.later, chunk, false);
  }

  write(chunk: JS): void {
    if (this.isOver) return;
    this.to.write(this.writer, chunk, this);
    while (!this.isEnding && this.hasRoom) {
      const next = this.from.readQueued();
      if (next === EMPTY || this.isOver) break;
      this.unwritten++;
      this.to.write(this.writer, next, this);
    }
    this.isReading = false;
    this.settled(undefined, false);
  }

  allWritten(): void {
    if (this.isEnding) soon(() => this.actIfWritten());
  }

  private end(action: Action, failure: JS | Empty): void {
    if (this.isEnding) return;
    this.isEnding = true;
    this.action = action;
    this.failure = failure;
    if (this.to.state !== Writing.Writable || this.to.isClosing) this.act();
    else if (this.unwritten === 0) soon(() => this.actIfWritten());
  }

  private actIfWritten(): void {
    if (this.unwritten === 0) E.inContext(this.context, () => this.act());
  }

  private closeDestination(): JSPromise {
    if (this.to.isClosing || this.to.state === Writing.Closed) return fulfilled();
    return this.to.state === Writing.Errored ? rejected(this.to.error) : this.to.close();
  }

  private act(): void {
    if (this.hasActed) return;
    this.hasActed = true;
    const reason = this.failure === EMPTY ? undefined : this.failure;
    const all: JSPromise[] = [];
    if (this.action === Action.Abort) all.push(this.to.abort(reason));
    if (this.action === Action.Cancel) all.push(this.from.cancel(reason));
    if (this.action === Action.Close) all.push(this.closeDestination());
    if (this.action === Action.AbortAndCancel) {
      if (!this.options.preventsAbort) all.push(this.to.state === Writing.Writable ? this.to.abort(reason) : fulfilled());
      if (!this.options.preventsCancel) all.push(this.from.state === Reading.Readable ? this.from.cancel(reason) : fulfilled());
    }
    let left = all.length;
    if (left === 0) this.finish(this.failure);
    for (const promise of all) {
      promise.whenSettled(
        () => (--left === 0 ? this.finish(this.failure) : undefined),
        e => this.finish(e),
      );
    }
  }

  private finish(failure: JS | Empty): void {
    if (this.isOver) return;
    this.isOver = true;
    if (this.onAbort !== null) this.options.signal?.unfollow(this.onAbort);
    this.writer.release();
    this.reader.release();
    if (failure === EMPTY) this.promise.fulfill(undefined);
    else this.promise.reject(failure);
  }
}

export function pipe(from: ReadableObject, to: WritableObject, options: Own<PipeOptions>): JSPromise {
  const it = new Pipe(from, to, from.lock(), new Writer(shapes.writer, to), options);
  it.start();
  return it.promise;
}

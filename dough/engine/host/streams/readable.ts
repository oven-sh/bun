"use dough";
// The Streams Standard, and what Bun adds to it
import { EMPTY } from "dough";
import * as E from "../../index.ts";
import { JSObject, Loose, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { isRingFull, outOfMemory } from "../limits.ts";
import { acrossLink, failQuietly, follow, fulfilled, invalidState, isTooLinked, Line, outcomeOf } from "./shared.ts";
import { promiseFrom, rejected, resolved, Sized, then } from "./shared.ts";
import type { Outcome } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

export const shapes = {
  stream: E.NO_SHAPE,
  reader: E.NO_SHAPE,
  byobReader: E.NO_SHAPE,
  byobRequest: E.NO_SHAPE,
  controller: E.NO_SHAPE,
  byteController: E.NO_SHAPE,
  iterator: E.NO_SHAPE,
  many: E.NO_SHAPE,
  bare: E.NO_SHAPE,
};
eachGlobal<E.Shape>(it => former(shapes.stream, (shapes.stream = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.reader, (shapes.reader = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.byobReader, (shapes.byobReader = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.byobRequest, (shapes.byobRequest = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.controller, (shapes.controller = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.byteController, (shapes.byteController = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.iterator, (shapes.iterator = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.many, (shapes.many = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.bare, (shapes.bare = it)), () => E.NO_SHAPE);

export const enum State {
  Readable,
  Closed,
  Errored,
}

export abstract class Request {
  abstract chunk(value: JS): void;
  /** With the view that was brought along, if any */
  abstract close(value: JS): void;
  abstract error(reason: JS): void;
}

export class Promised extends Request {
  readonly promise: JSPromise = E.newPromise();

  chunk(value: JS): void {
    this.promise.resolve(E.resultObject(value, false));
  }

  close(value: JS): void {
    this.promise.resolve(E.resultObject(value, true));
  }

  error(reason: JS): void {
    this.promise.reject(reason);
  }
}

export abstract class Controller extends Loose {
  constructor(
    shape: E.Shape,
    readonly stream: ReadableObject,
  ) {
    super(shape);
  }

  abstract pullSteps(request: Request): void;
  abstract cancelSteps(reason: JS): JSPromise;
  abstract error(reason: JS): void;
  releaseSteps(): void {}
}

/** What does nothing until the stream is first locked */
export abstract class Dormant {
  abstract wake(stream: ReadableObject): void;
  abstract cancel(stream: ReadableObject, reason: JS): JSPromise;
}

/** Where a native stream gets its chunks */
export abstract class Supply {
  constructor(readonly origin: JSObject | null) {}

  /** A chunk, null at the end, or a promise for one of them */
  abstract next(): JS;
  start(): void {}
  /** Nothing is going to be done with a part of it. Whether its chunks are bytes that nobody else has */
  wantAll(): boolean {
    return false;
  }
  cancel(): void {}
  /** Whether the process waits for it */
  reference(yes: boolean): void {}
  setLocked(yes: boolean): void {}
  /** Whether it reads */
  flow(yes: boolean): void {}

  canPause(): boolean {
    return false;
  }

  /** How much it has put there, or -1 if it is to be asked for the next chunk */
  fill(room: Uint8Array): int {
    return -1;
  }

  isOver(): boolean {
    return false;
  }

  isReadOnce(): boolean {
    return false;
  }
}

/** What is known about the bytes of a body goes with them, whatever form they take. */
export const enum Fact {
  Text = 1,
  /** The stream is not of a script's making. */
  Native = 2,
  /** `1 << coding` for the coding that has been taken off */
  Unpacked = 0x78,
}

export class ReadableObject extends Loose {
  facts: u8 = 0;
  state: State = State.Readable;
  error: JS = undefined;
  isDisturbed = false;
  /** Locked without a reader */
  isHeld = false;
  /** Locked for good */
  isConsumed = false;
  /** A native sink is through with it. */
  isSpent = false;
  reader: Reader | null = null;
  controller: Controller | null = null;
  dormant: Dormant | null = null;
  context: JS = E.asyncContext.current;
  givenMark: number = NaN;
  supply: Supply | null = null;
  /** A script of the host is its source. */
  isOfHost = false;
  private ended: JSPromise | null = null;

  get isLocked(): boolean {
    return this.reader !== null || this.isHeld || this.isConsumed;
  }

  get isUnusable(): boolean {
    return this.isDisturbed || this.isLocked;
  }

  /** What it is made of, if that can be used in its place */
  get origin(): JSObject | null {
    return this.dormant === null || this.isUnusable ? null : (this.supply?.origin ?? null);
  }

  /** How many wait at a reader of that kind */
  waiting(isByob: boolean): int {
    const reader = this.reader;
    return reader !== null && reader.isByob === isByob ? reader.requests.length : 0;
  }

  wake(): void {
    const dormant = this.dormant;
    if (!this.isLocked) this.supply?.flow(true);
    if (dormant === null || this.isLocked) return;
    this.dormant = null;
    dormant.wake(this);
  }

  /** For `node:stream` */
  whenEnded(): JSPromise {
    return (this.ended ??= this.newClosed());
  }

  newClosed(): JSPromise {
    return this.state === State.Readable
      ? E.newPromise()
      : this.state === State.Closed
        ? fulfilled()
        : failQuietly(E.newPromise(), this.error);
  }

  close(): void {
    if (this.state !== State.Readable) return;
    this.state = State.Closed;
    this.ended?.fulfill(undefined);
    const reader = this.reader;
    if (reader === null) return;
    reader.sawClosed();
    if (!reader.isByob) reader.closeRequests();
  }

  /** Without the controller's part in it */
  fail(reason: JS): void {
    if (this.state !== State.Readable) return;
    this.state = State.Errored;
    this.error = reason;
    this.context = undefined;
    this.dormant = null;
    if (this.ended !== null) failQuietly(this.ended, reason);
    this.reader?.sawError(reason);
  }

  failAll(reason: JS): void {
    if (this.controller === null) this.fail(reason);
    else this.controller.error(reason);
  }

  cancel(reason: JS): JSPromise {
    this.isDisturbed = true;
    if (this.state !== State.Readable) return this.state === State.Closed ? fulfilled() : rejected(this.error);
    this.close();
    this.reader?.closeRequests();
    const dormant = this.dormant;
    this.dormant = null;
    const cancelled = dormant?.cancel(this, reason) ?? this.controller?.cancelSteps(reason) ?? fulfilled();
    this.context = undefined;
    return then(cancelled, () => undefined);
  }

  read(request: Request): void {
    this.isDisturbed = true;
    if (this.state === State.Closed) request.close(undefined);
    else if (this.state === State.Errored) request.error(this.error);
    else if (isRingFull(this.waiting(false) - (this.controller instanceof Queued ? 0 : 1), 8)) request.error(outOfMemory());
    else if (this.controller !== null) this.controller.pullSteps(request);
    else this.reader?.requests.push(request);
  }

  /** Empty if it takes a request */
  readQueued(): JS | Empty {
    const c = this.controller;
    if (!(c instanceof DefaultController) || c.queue.length === 0 || this.state !== State.Readable || this.waiting(false) > 0) return EMPTY;
    this.isDisturbed = true;
    return c.take();
  }

  lock(): Reader {
    this.wake();
    return new Reader(shapes.reader, this, false);
  }
}

export class Reader extends Loose {
  stream: ReadableObject | null;
  readonly requests = new Line<Request>();
  private closed: JSPromise | null = null;

  constructor(
    shape: E.Shape,
    stream: ReadableObject,
    readonly isByob: boolean,
  ) {
    super(shape);
    if (stream.isLocked) throw invalidState("ReadableStream is locked");
    this.stream = stream;
    stream.reader = this;
    stream.supply?.setLocked(true);
  }

  whenClosed(): JSPromise {
    return (this.closed ??= this.stream?.newClosed() ?? failQuietly(E.newPromise(), invalidState("Reader released")));
  }

  sawClosed(): void {
    this.closed?.fulfill(undefined);
  }

  closeRequests(): void {
    for (let n = this.requests.length; n > 0; n--) this.requests.shift()?.close(undefined);
  }

  private failRequests(reason: JS): void {
    for (let n = this.requests.length; n > 0; n--) this.requests.shift()?.error(reason);
  }

  sawError(reason: JS): void {
    if (this.closed !== null) failQuietly(this.closed, reason);
    this.failRequests(reason);
  }

  release(): void {
    const stream = this.stream;
    if (stream === null) return;
    if (stream.state !== State.Readable) this.closed = null;
    else if (this.closed !== null) failQuietly(this.closed, invalidState("Reader released"));
    stream.controller?.releaseSteps();
    stream.supply?.reference(false);
    stream.reader = this.stream = null;
    stream.supply?.setLocked(false);
    if (this.requests.length > 0) this.failRequests(invalidState("Releasing reader"));
  }
}

export abstract class Source {
  abstract pull(controller: Queued): Outcome;
  abstract cancel(controller: Queued, reason: JS): JSPromise;

  /** The stream has failed while the host was taking it. */
  severed(): void {}

  /** To pull is to read from another stream. */
  isLink(): boolean {
    return false;
  }
}

export class ScriptSource extends Source {
  constructor(
    private readonly underlying: JS,
    private readonly pulls: JS,
    private readonly cancels: JS,
  ) {
    super();
  }

  pull(controller: Queued): Outcome {
    if (this.pulls === undefined) return null;
    return E.inContext(controller.stream.context, () => outcomeOf(() => E.call1(this.pulls, this.underlying, controller)));
  }

  cancel(controller: Queued, reason: JS): JSPromise {
    if (this.cancels === undefined) return fulfilled();
    return E.inContext(controller.stream.context, () => promiseFrom(() => resolved(E.call1(this.cancels, this.underlying, reason))));
  }
}

/** Of starting, and then of each pull */
class Progress extends E.Reaction {
  constructor(private readonly of: Queued) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    if (isRejected) this.of.error(value);
    else this.of.proceed();
  }
}

export abstract class Queued extends Controller {
  isStarted = false;
  isClosing = false;
  private isPulling = false;
  private pullsAgain = false;
  readonly progress: E.Reaction = new Progress(this);

  constructor(
    shape: E.Shape,
    stream: ReadableObject,
    protected source: Source | null,
    readonly mark: number,
  ) {
    super(shape, stream);
    stream.controller = this;
  }

  abstract queued(): number;
  abstract isEmpty(): boolean;
  /** Takes the first, and that is all */
  protected abstract shift(): JS;
  protected abstract reset(): void;

  started(result: JS): void {
    if (result instanceof JSObject) resolved(result).react(this.progress);
    else E.enqueue(E.inThisContext(this.progress), undefined, false);
  }

  proceed(): void {
    const goesOn = this.pullsAgain || !this.isStarted;
    this.isStarted = true;
    this.isPulling = this.pullsAgain = false;
    if (goesOn) this.pullIfNeeded();
  }

  get isOpen(): boolean {
    return !this.isClosing && this.stream.state === State.Readable;
  }

  desiredSize(): JS {
    const state = this.stream.state;
    return state === State.Errored ? null : state === State.Closed ? 0 : this.mark - this.queued();
  }

  wantsMore(): boolean {
    return this.isOpen && this.isStarted && ((this.stream.reader?.requests.length ?? 0) > 0 || this.mark - this.queued() > 0);
  }

  pullIfNeeded(): void {
    if (!this.wantsMore()) return;
    this.pullsAgain = this.isPulling;
    if (this.isPulling) return;
    this.isPulling = true;
    const source = this.source;
    if (source === null || !source.isLink()) return follow(source === null ? null : source.pull(this), this.progress);
    this.pullsAgain = isTooLinked();
    follow(this.pullsAgain ? null : acrossLink(() => source.pull(this)), this.progress);
  }

  protected letGo(): void {
    this.source = null;
    this.stream.context = undefined;
  }

  protected finish(): void {
    this.letGo();
    this.stream.close();
  }

  error(reason: JS): void {
    if (this.stream.state !== State.Readable) return;
    const source = this.source;
    this.reset();
    this.letGo();
    this.stream.fail(reason);
    if (this.stream.isConsumed) source?.severed();
  }

  cancelSteps(reason: JS): JSPromise {
    this.reset();
    const result = this.source?.cancel(this, reason) ?? fulfilled();
    this.letGo();
    return result;
  }

  /** All that is queued. What it counts for */
  drainInto(chunks: JS[]): number {
    const size = this.queued();
    while (!this.isEmpty()) chunks.push(this.shift());
    if (this.isClosing) this.finish();
    else if (this.mark - size > 0) this.pullIfNeeded();
    return size;
  }
}

export class DefaultController extends Queued {
  readonly queue = new Sized();

  constructor(
    stream: ReadableObject,
    source: Source | null,
    mark: number,
    private size: JS = undefined,
  ) {
    super(shapes.controller, stream, source, mark);
  }

  queued(): number {
    return this.queue.total;
  }

  isEmpty(): boolean {
    return this.queue.length === 0;
  }

  protected shift(): JS {
    const chunk = this.queue.shift();
    if (this.queue.length === 0) this.queue.total = 0;
    return chunk;
  }

  protected reset(): void {
    this.queue.clear();
  }

  protected letGo(): void {
    this.size = undefined;
    super.letGo();
  }

  take(): JS {
    const chunk = this.queue.shift();
    if (this.isClosing && this.queue.length === 0) this.finish();
    else this.pullIfNeeded();
    return chunk;
  }

  pullSteps(request: Request): void {
    if (this.queue.length > 0) return request.chunk(this.take());
    this.stream.reader?.requests.push(request);
    this.pullIfNeeded();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isClosing = true;
    if (this.queue.length === 0) this.finish();
  }

  private measureAndQueue(chunk: JS): void {
    E.attempt(
      () =>
        this.size === undefined ? this.queue.pushOne(chunk) : this.queue.push(chunk, E.toNumber(E.call1(this.size, undefined, chunk))),
      thrown => {
        this.error(thrown);
        throw thrown;
      },
    );
  }

  enqueue(chunk: JS): void {
    if (!this.isOpen) return;
    const request = this.stream.reader?.requests.shift();
    if (request !== undefined) request.chunk(chunk);
    else if (this.size === undefined && !this.queue.isFull) this.queue.pushOne(chunk);
    else this.measureAndQueue(chunk);
    this.pullIfNeeded();
  }
}

export function controllerFor(source: Source | null, mark: number, size: JS = undefined): DefaultController {
  return new DefaultController(new ReadableObject(shapes.stream), source, mark, size);
}

export function startedWith(source: Source | null, mark: number): DefaultController {
  const controller = controllerFor(source, mark);
  controller.started(undefined);
  return controller;
}

export function manyResult(chunks: JS, size: number, isDone: boolean): JSObject {
  const result = new E.PlainObject(shapes.many, 3);
  result.slots[0] = chunks;
  result.slots[1] = size;
  result.slots[2] = isDone;
  return result;
}

function drained(stream: ReadableObject | null, chunks: E.JSArray): JS {
  const c = stream?.controller;
  if (!(c instanceof Queued)) return manyResult(chunks, 1, false);
  const more: JS[] = [];
  const size = c.drainInto(more);
  for (const chunk of more) chunks.elems.push(chunk);
  return manyResult(chunks, size, false);
}

class Many extends Request {
  readonly promise: JSPromise = E.newPromise();

  chunk(value: JS): void {
    this.promise.fulfill(E.arrayOf([value]));
  }

  close(value: JS): void {
    this.promise.fulfill(undefined);
  }

  error(reason: JS): void {
    this.promise.reject(reason);
  }
}

/** All that is there, or a promise for what comes next */
export function readMany(reader: Reader): JS {
  const stream = reader.stream;
  if (stream === null) throw invalidState("The reader is not attached to a stream");
  stream.isDisturbed = true;
  if (stream.state === State.Errored) throw stream.error;
  const c = stream.controller;
  if (c instanceof Queued && !c.isEmpty()) return drained(stream, E.arrayOf([]));
  if (stream.state === State.Closed) return manyResult(E.arrayOf([]), 0, true);
  if (c === null) throw invalidState("This ReadableStream has no controller");
  const request = new Many();
  c.pullSteps(request);
  return then(request.promise, first => (first instanceof E.JSArray ? drained(reader.stream, first) : manyResult(E.arrayOf([]), 0, true)));
}

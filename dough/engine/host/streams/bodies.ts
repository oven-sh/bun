"use dough";
// What bodies have to do with streams
import { EMPTY } from "dough";
import * as E from "../../index.ts";
import { JSObject, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { DecoderObject, newDecoder } from "../../web/encoding.ts";
import { isBinary } from "../net/shared.ts";
import { bytesOf } from "../system.ts";
import { kindOf } from "../types.ts";
import { streams } from "./classes.ts";
import { consume, Into } from "./consume.ts";
import { fromAsyncIterable } from "./direct.ts";
import { controllerFor, DefaultController, Dormant, Queued, ReadableObject, Reader, Request, shapes, Source } from "./readable.ts";
import { startedWith, State, Supply } from "./readable.ts";
import { fulfilled, handled, nowOrSoon, promiseFrom, typeError } from "./shared.ts";
import type { Outcome } from "./shared.ts";

class Arrival extends E.Reaction {
  constructor(
    private readonly of: Supplied,
    private readonly to: DefaultController,
  ) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    if (!isRejected) this.of.take(this.to, value);
    this.to.progress.settled(value, isRejected);
  }
}

/** Who has read at once goes on before the stream is closed. */
class Closing extends E.Reaction {
  private hasWaited = false;

  constructor(private readonly controller: DefaultController) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    if (this.hasWaited) return this.controller.close();
    this.hasWaited = true;
    E.enqueue(this, undefined, false);
  }
}

class Supplied extends Source {
  private isWaking = true;
  private isClosing = false;

  constructor(private readonly supply: Supply) {
    super();
  }

  take(to: DefaultController, chunk: JS): void {
    if (chunk !== null) to.enqueue(chunk);
    if (chunk !== null && !this.supply.isOver()) return;
    this.isClosing = chunk !== null && this.isWaking;
    if (this.isClosing) E.enqueue(new Closing(to), undefined, false);
    else to.close();
  }

  pull(controller: Queued): Outcome {
    if (!(controller instanceof DefaultController) || this.isClosing) return null;
    const chunk = E.attempt<JS | Empty>(
      () => this.supply.next(),
      thrown => (controller.error(thrown), EMPTY),
    );
    if (chunk instanceof JSPromise) chunk.react(new Arrival(this, controller));
    else if (chunk !== EMPTY) this.take(controller, chunk);
    this.isWaking = false;
    return chunk instanceof JSPromise ? EMPTY : null;
  }

  cancel(controller: Queued, reason: JS): JSPromise {
    return promiseFrom(() => (this.supply.cancel(), fulfilled()));
  }
}

class Unread extends Dormant {
  constructor(private readonly supply: Supply) {
    super();
  }

  wake(stream: ReadableObject): void {
    const controller = new DefaultController(stream, new Supplied(this.supply), 1), wasDisturbed = stream.isDisturbed;
    stream.isDisturbed = true;
    this.supply.start();
    stream.isDisturbed = wasDisturbed;
    controller.proceed();
  }

  cancel(stream: ReadableObject, reason: JS): JSPromise {
    return promiseFrom(() => (this.supply.cancel(), fulfilled()));
  }
}

export function streamOf(supply: Supply): ReadableObject {
  streams();
  const stream = new ReadableObject(shapes.stream);
  stream.supply = supply;
  stream.dormant = new Unread(supply);
  return stream;
}

function plain(): DefaultController {
  streams();
  return startedWith(null, 1);
}

export function streamOfText(text: string): ReadableObject {
  const controller = plain();
  if (text !== "") controller.enqueue(text);
  controller.close();
  return controller.stream;
}

export function emptyStream(): ReadableObject {
  return streamOfText("");
}

export function usedStream(): ReadableObject {
  const stream = emptyStream();
  stream.isDisturbed = true;
  stream.lock();
  return stream;
}

export function erroredStream(reason: JS): ReadableObject {
  const controller = plain();
  controller.error(reason);
  return controller.stream;
}

export function lockNatively(stream: ReadableObject): void {
  stream.isDisturbed = stream.isConsumed = true;
  stream.dormant = null;
}

export function endLocked(stream: ReadableObject, failure: JS | Empty): void {
  if (failure === EMPTY) stream.close();
  else stream.failAll(failure);
}

/** It does not count as handling the promise. */
export function lockFor(stream: ReadableObject, promise: JSPromise): ReadableObject {
  const isHandled = promise.handled;
  lockNatively(stream);
  promise.whenSettled(
    () => endLocked(stream, EMPTY),
    reason => endLocked(stream, reason),
  );
  promise.handled = isHandled;
  return stream;
}

export function pendingStream(promise: JSPromise): ReadableObject {
  return lockFor(plain().stream, promise);
}

/** Null if it was closed with nothing in it, undefined if there is none to take. */
export function takeOrigin(stream: ReadableObject): JS {
  const origin = stream.origin;
  if (origin === null && (stream.state !== State.Closed || stream.isUnusable)) return undefined;
  lockNatively(stream);
  stream.close();
  return origin;
}

export function cancelQuietly(stream: ReadableObject, reason: JS): void {
  handled(stream.cancel(reason));
}

export function consumeBody(stream: ReadableObject, into: Into, boundary: JS): JS {
  const promise = consume(stream, into, boundary);
  stream.isDisturbed = stream.isConsumed = true;
  return promise;
}

export function asStream(v: JSObject): ReadableObject | null {
  if (v instanceof ReadableObject) return v;
  const isGenerator = kindOf(v) === "AsyncGeneratorFunction";
  const method = isGenerator ? v : v.getProp(E.symAsyncIterator);
  if (!E.isCallable(method)) return null;
  streams();
  return fromAsyncIterable(isGenerator ? undefined : v, method);
}

const NOTHING = new Uint8Array(0);

class Decoding extends Request {
  readonly to: DefaultController = controllerFor(new Decoded(this), 0);

  constructor(
    readonly from: ReadableObject,
    private readonly reader: Reader,
    private readonly decoder: DecoderObject,
  ) {
    super();
  }

  release(): void {
    this.from.isConsumed = false;
    this.reader.release();
  }

  private pass(bytes: Uint8Array, goesOn: boolean): void {
    const text = this.decoder.decode(bytes, goesOn);
    if (text !== "") this.to.enqueue(text);
    else if (goesOn) this.to.pullIfNeeded();
  }

  private giveUp(reason: JS): void {
    this.to.error(reason);
    cancelQuietly(this.from, reason);
    this.release();
  }

  chunk(value: JS): void {
    if (!this.to.isOpen) return;
    if (!isBinary(value)) return this.giveUp(typeError("Body.textStream() received a chunk that is not a BufferSource"));
    E.attempt(
      () => this.pass(bytesOf(value, ""), true),
      thrown => this.giveUp(thrown),
    );
  }

  close(value: JS): void {
    nowOrSoon(() => {
      if (!this.to.isOpen) return;
      this.pass(NOTHING, false);
      this.to.close();
      this.release();
    });
  }

  error(reason: JS): void {
    nowOrSoon(() => {
      this.to.error(reason);
      this.release();
    });
  }
}

class Decoded extends Source {
  constructor(private readonly of: Decoding) {
    super();
  }

  isLink(): boolean {
    return true;
  }

  pull(controller: Queued): Outcome {
    this.of.from.read(this.of);
    return null;
  }

  cancel(controller: Queued, reason: JS): JSPromise {
    const result = E.newPromise();
    nowOrSoon(() => {
      result.resolve(this.of.from.cancel(reason));
      this.of.release();
    });
    return result;
  }
}

export function decoded(stream: ReadableObject): ReadableObject {
  const { to } = new Decoding(stream, stream.lock(), newDecoder(shapes.bare, undefined, undefined));
  stream.isDisturbed = stream.isConsumed = true;
  to.started(undefined);
  return to.stream;
}

"use dough";
// `type: "direct"`: the source writes, to a buffer or straight to where the bytes go.
import { EMPTY } from "dough";
import { Task } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { onNextTick } from "../loop.ts";
import { newUint8Array, withBytes } from "../net/shared.ts";
import { Controller, Dormant, ReadableObject, Request, shapes, State } from "./readable.ts";
import { fulfilled, handled, invalidState, outcomeOf, promiseFrom, resolved, typeError } from "./shared.ts";

function bound(on: JSObject, name: Atom, arity: u8, body: Own<E.Native>): void {
  on.append(name, E.newNative("bound " + name, arity, body), E.P.All);
}

/** What the source is given to write to */
export abstract class Target extends Controller {
  abstract write(chunk: JS): JS;
  abstract end(): JS;

  pullSteps(request: Request): void {
    request.error(invalidState("This ReadableStream is locked to a native sink"));
  }
}

export abstract class DirectSource extends Dormant {
  abstract pull(to: Target): JS;
  abstract closed(reason: JS): void;

  canPull(): boolean {
    return true;
  }

  wake(stream: ReadableObject): void {
    stream.controller = new Buffered(stream, this);
  }
}

export class ScriptDirectSource extends DirectSource {
  constructor(
    private readonly underlying: JS,
    private readonly pulls: JS,
    private readonly cancels: JS,
    private readonly closes: JS,
  ) {
    super();
  }

  canPull(): boolean {
    return this.pulls !== undefined;
  }

  pull(to: Target): JS {
    if (this.pulls === undefined) E.throwType("The 'pull' method of a direct ReadableStream's underlying source is not a function");
    return E.call1(this.pulls, this.underlying, to);
  }

  cancel(stream: ReadableObject, reason: JS): JSPromise {
    if (this.cancels === undefined) return fulfilled();
    return E.inContext(stream.context, () => promiseFrom(() => resolved(E.call1(this.cancels, this.underlying, reason))));
  }

  closed(reason: JS): void {
    if (this.closes !== undefined) E.call1(this.closes, this.underlying, reason);
  }
}

export function addTo(buffer: Queue, chunk: JS): int {
  const count = withBytes(chunk, bytes => (buffer.add(bytes), bytes.length));
  if (buffer.hasGap) E.throwRange("Out of memory");
  return count;
}

function reporting(steps: () => void): void {
  E.attempt(steps, thrown => E.host.report(thrown));
}

class Flush extends Task {
  constructor(private readonly of: Buffered) {
    super();
  }

  run(): void {
    reporting(() => this.of.flushAsArmed());
  }
}

/** For a reader */
export class Buffered extends Target {
  private readonly buffer = new Queue();
  private readonly mark: number;
  private source: DirectSource | null;
  private isPulling = false;
  private isInside = false;
  private pullsAgain = false;
  private isArmed = false;
  private toCloseWith: JS | Empty = EMPTY;
  private last: JS = undefined;
  private writing: JSPromise | null = null;
  private held: int = 0;

  constructor(stream: ReadableObject, source: DirectSource) {
    super(E.rootShape(null), stream);
    this.source = source;
    this.mark = stream.givenMark >= 1 ? stream.givenMark : stream.givenMark > 0 ? 1 : 65536;
    bound(this, "write", 1, (self, args) => this.write(args.at(0)));
    bound(this, "end", 0, () => this.end());
    bound(this, "close", 1, (self, args) => this.closeIfOpen(args.at(0)));
    bound(this, "flush", 0, (self, args) => {
      if (this.hasEnded) return undefined;
      this.flush();
      return E.toBoolean(args.at(0)) ? (this.writing ?? undefined) : undefined;
    });
    bound(this, "error", 1, (self, args) => (this.hasEnded ? undefined : void this.error(args.at(0))));
  }

  private get hasEnded(): boolean {
    return this.source === null || this.toCloseWith !== EMPTY;
  }

  private release(value: JS): void {
    this.writing?.fulfill(value);
    this.writing = null;
    this.held = 0;
  }

  private letGo(): DirectSource | null {
    const source = this.source;
    this.source = null;
    this.toCloseWith = EMPTY;
    return source;
  }

  write(chunk: JS): JS {
    if (this.hasEnded) return 0;
    const count = addTo(this.buffer, chunk instanceof E.StringObject ? true : chunk);
    if (!this.isArmed && !this.isInside) {
      this.isArmed = true;
      onNextTick(new Flush(this));
    }
    if (this.buffer.length < this.mark) return count;
    this.held += count;
    return (this.writing ??= E.newPromise());
  }

  flushAsArmed(): void {
    this.isArmed = false;
    this.flush();
  }

  private take(): JS {
    const chunk = newUint8Array(this.buffer.take());
    this.release(this.held);
    return chunk;
  }

  private flush(isAgain = this.isPulling): void {
    const waiting = this.stream.waiting(false);
    if (this.source === null || this.buffer.length === 0 || waiting === 0) return;
    this.pullsAgain ||= isAgain && waiting > 1;
    this.stream.reader?.requests.shift()?.chunk(this.take());
  }

  end(): JS {
    return this.closeIfOpen(undefined);
  }

  private closeIfOpen(reason: JS): JS {
    if (this.hasEnded) return undefined;
    return E.attempt<JS>(
      () => void this.close(reason),
      thrown => {
        this.error(thrown);
        throw thrown;
      },
    );
  }

  private close(reason: JS): void {
    if (this.stream.state !== State.Readable || this.source === null) return;
    if (this.isInside) return void (this.toCloseWith = reason);
    if (E.toBoolean(reason)) return this.error(reason);
    const source = this.letGo();
    const rest = this.buffer.length > 0 ? this.take() : undefined;
    const request = rest === undefined ? undefined : this.stream.reader?.requests.shift();
    request?.chunk(rest);
    if (rest !== undefined && request === undefined) this.last = rest;
    else this.stream.close();
    source?.closed(reason);
    this.stream.context = undefined;
  }

  error(reason: JS): void {
    const source = this.letGo();
    this.release(false);
    this.buffer.clear();
    this.stream.fail(reason);
    source?.closed(reason);
  }

  cancelSteps(reason: JS): JSPromise {
    this.release(false);
    this.buffer.clear();
    this.last = undefined;
    return this.letGo()?.cancel(this.stream, reason) ?? fulfilled();
  }

  releaseSteps(): void {}

  private callPull(source: DirectSource, isAgain: boolean): void {
    this.isInside = this.isPulling = true;
    const result = E.attempt<JS | Empty>(
      () => E.inContext(this.stream.context, () => source.pull(this)),
      thrown => {
        this.isInside = this.isPulling = false;
        this.error(thrown);
        return EMPTY;
      },
    );
    this.isInside = false;
    this.isPulling = result instanceof JSPromise;
    if (result instanceof JSPromise) {
      result.whenSettled(
        () => reporting(() => this.pulled()),
        reason => reporting(() => this.error(reason)),
      );
    }
    const reason = this.toCloseWith;
    if (reason !== EMPTY) this.close(reason);
    else this.flush(isAgain || this.isPulling);
  }

  private pulled(): void {
    this.flush();
    this.isPulling = false;
    while (this.pullsAgain && !this.isPulling) {
      const source = this.source;
      this.pullsAgain = false;
      if (source !== null && this.stream.waiting(false) > 0) this.callPull(source, true);
    }
  }

  pullSteps(request: Request): void {
    const { last, source } = this;
    if (last !== undefined) {
      this.last = undefined;
      request.chunk(last);
      return this.stream.close();
    }
    this.stream.reader?.requests.push(request);
    if (source === null || this.isInside) return;
    if (!this.isPulling) return this.callPull(source, false);
    this.pullsAgain = true;
    this.flush();
  }
}

class Next extends E.Reaction {
  constructor(private readonly of: FromIterator) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    this.of.stepped(value, isRejected);
  }
}

class FromIterator extends DirectSource {
  private to: Target | null = null;
  private pulling: JSPromise | null = null;
  private isDone = false;
  private isCancelled = false;
  private hasReturnThrown = false;
  private readonly next: E.Reaction = new Next(this);

  constructor(private iterator: JSObject | null) {
    super();
  }

  private settle(failure: JS | Empty): void {
    const pulling = this.pulling;
    this.pulling = null;
    this.isDone = true;
    if (failure === EMPTY || this.isCancelled) pulling?.fulfill(undefined);
    else pulling?.reject(failure);
  }

  private giveUp(): JSPromise | null {
    const iterator = this.iterator;
    this.iterator = null;
    if (iterator === null) return null;
    return outcomeOf(() => {
      this.hasReturnThrown = true;
      const method = iterator.getProp("return"), result = E.isCallable(method) ? E.call0(method, iterator) : undefined;
      this.hasReturnThrown = false;
      return result;
    });
  }

  private finish(failure: JS | Empty): void {
    const returned = this.giveUp();
    if (returned === null) return this.settle(failure);
    if (this.hasReturnThrown) return this.settle(handled(returned).value);
    returned.whenSettled(
      () => this.settle(failure),
      reason => this.settle(failure === EMPTY ? reason : failure),
    );
  }

  private guarded(steps: () => void): void {
    if (this.isDone) return;
    if (this.isCancelled) return this.finish(EMPTY);
    E.attempt(steps, thrown => this.finish(thrown));
  }

  private after(promise: JSPromise, next: Own<() => void>): void {
    promise.whenSettled(
      () => this.guarded(next),
      reason => this.guarded(() => this.finish(reason)),
    );
  }

  /** What `ask` throws is the end of the iterator. */
  private asking<T>(ask: () => T): T {
    return E.attempt(ask, thrown => {
      this.iterator = null;
      throw thrown;
    });
  }

  /** Whether to go on at once */
  private use(result: JS): boolean {
    const value = this.asking<JS | Empty>(() => {
      if (!(result instanceof JSObject)) throw typeError("Async iterator result is not an object");
      return E.toBoolean(result.getProp("done")) ? EMPTY : result.getProp("value");
    });
    const to = this.to;
    if (this.isCancelled || to === null) return this.finish(EMPTY), false;
    const outcome = value === EMPTY ? to.end() : value == null ? undefined : to.write(value);
    if (value === EMPTY && outcome instanceof JSPromise) this.after(outcome, () => this.finish(EMPTY));
    else if (value === EMPTY) this.finish(EMPTY);
    else if (!(outcome instanceof JSPromise) || outcome.state === E.State.Fulfilled) return true;
    else this.after(outcome, () => this.drive());
    return false;
  }

  private drive(): void {
    for (let iterator = this.iterator; !this.isDone; iterator = this.iterator) {
      if (iterator === null || this.isCancelled) return this.finish(EMPTY);
      const it = iterator;
      const result = this.asking(() => E.call1(it.getProp("next"), it, this.to ?? undefined));
      if (this.isCancelled) return this.finish(EMPTY);
      const promise = result instanceof JSPromise ? result : resolved(result);
      if (promise.state !== E.State.Fulfilled) return promise.react(this.next);
      if (!this.use(promise.value)) return;
    }
  }

  stepped(value: JS, isRejected: boolean): void {
    if (isRejected) this.iterator = null;
    this.guarded(() => (isRejected ? this.finish(value) : this.use(value) ? this.drive() : undefined));
  }

  pull(to: Target): JS {
    if (this.isDone || this.isCancelled) return undefined;
    this.to = to;
    if (this.pulling !== null) return this.pulling;
    const pulling = E.newPromise();
    this.pulling = pulling;
    this.guarded(() => this.drive());
    if (E.ending.isOn) throw null;
    return pulling;
  }

  cancel(stream: ReadableObject, reason: JS): JSPromise {
    this.isCancelled = true;
    this.settle(EMPTY);
    return this.giveUp() ?? fulfilled();
  }

  closed(reason: JS): void {
    this.isCancelled = true;
    const returned = this.giveUp();
    if (returned === null) this.settle(EMPTY);
    else handled(returned).whenSettled(() => this.settle(EMPTY), () => this.settle(EMPTY));
  }
}

export function fromAsyncIterable(target: JS, iterate: JS): ReadableObject {
  const iterator = E.call0(iterate, target);
  if (!(iterator instanceof JSObject) || !E.isCallable(iterator.getProp("next"))) E.throwType("Expected an async generator");
  const stream = new ReadableObject(shapes.stream);
  stream.dormant = new FromIterator(iterator);
  return stream;
}

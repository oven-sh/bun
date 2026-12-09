"use dough";
import * as E from "../../index.ts";
import { JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { ByteController, cloneOf } from "./bytes.ts";
import { controllerFor, DefaultController, Fact, Queued, ReadableObject, Reader, Request, shapes, Source, State } from "./readable.ts";
import { fulfilled, nowOrSoon } from "./shared.ts";
import type { Outcome } from "./shared.ts";

class Branch extends Source {
  isCancelled = false;
  readsAgain = false;
  reason: JS = undefined;

  constructor(private readonly of: Tee) {
    super();
  }

  isLink(): boolean {
    return true;
  }

  pull(controller: Queued): Outcome {
    this.of.pull(this);
    return null;
  }

  cancel(controller: Queued, reason: JS): JSPromise {
    this.isCancelled = true;
    this.reason = reason;
    return this.of.cancel();
  }
}

class Arrival extends E.Reaction {
  constructor(private readonly of: Tee) {
    super();
  }

  settled(chunk: JS, isRejected: boolean): void {
    this.of.arrived(chunk);
  }
}

abstract class Tee extends Request {
  protected readonly one: Branch = new Branch(this);
  protected readonly two: Branch = new Branch(this);
  private isReading = false;
  private readonly cancelled: JSPromise = E.newPromise();
  private isSettled = false;
  private readonly arrival: E.Reaction = new Arrival(this);

  constructor(
    protected readonly stream: ReadableObject,
    protected reader: Reader,
  ) {
    super();
  }

  abstract first(): Queued;
  abstract second(): Queued;
  protected abstract read(branch: Branch): void;
  protected abstract pass(chunk: JS): void;
  protected abstract closeBoth(view: JS): void;

  private settle(value: JS): void {
    if (!this.isSettled) this.cancelled.resolve(value);
    this.isSettled = true;
  }

  private failBoth(reason: JS): void {
    this.first().error(reason);
    this.second().error(reason);
  }

  watch(): void {
    const reader = this.reader;
    reader.whenClosed().whenSettled(
      () => {},
      reason => {
        if (reader !== this.reader) return;
        this.failBoth(reason);
        if (!this.one.isCancelled || !this.two.isCancelled) this.settle(undefined);
      },
    );
  }

  pull(branch: Branch): void {
    if (this.isReading) return void (branch.readsAgain = true);
    this.isReading = true;
    this.read(branch);
  }

  cancel(): JSPromise {
    if (!this.one.isCancelled || !this.two.isCancelled) return this.cancelled;
    const reasons = E.arrayOf([this.one.reason, this.two.reason]);
    const wasReadable = this.stream.state === State.Readable;
    nowOrSoon(() => this.settle(wasReadable && this.stream.state === State.Errored ? fulfilled() : this.stream.cancel(reasons)));
    return this.cancelled;
  }

  chunk(value: JS): void {
    E.enqueue(E.inThisContext(this.arrival), value, false);
  }

  arrived(chunk: JS): void {
    this.one.readsAgain = this.two.readsAgain = false;
    const isPassed = E.attempt(
      () => (this.pass(chunk), true),
      thrown => {
        this.failBoth(thrown);
        this.settle(this.stream.cancel(thrown));
        return false;
      },
    );
    if (!isPassed) return;
    this.isReading = false;
    if (this.one.readsAgain) this.pull(this.one);
    else if (this.two.readsAgain) this.pull(this.two);
  }

  close(value: JS): void {
    nowOrSoon(() => {
      this.isReading = false;
      this.closeBoth(value);
      if (!this.one.isCancelled || !this.two.isCancelled) this.settle(undefined);
    });
  }

  error(reason: JS): void {
    this.isReading = false;
  }
}

class DefaultTee extends Tee {
  private readonly a: DefaultController = controllerFor(this.one, 1);
  private readonly b: DefaultController = controllerFor(this.two, 1);

  first(): Queued {
    return this.a;
  }

  second(): Queued {
    return this.b;
  }

  protected read(branch: Branch): void {
    this.stream.read(this);
  }

  protected pass(chunk: JS): void {
    if (!this.one.isCancelled) this.a.enqueue(chunk);
    if (!this.two.isCancelled) this.b.enqueue(chunk);
  }

  protected closeBoth(view: JS): void {
    if (!this.one.isCancelled) this.a.close();
    if (!this.two.isCancelled) this.b.close();
  }
}

class ByteTee extends Tee {
  private readonly a: ByteController = new ByteController(new ReadableObject(shapes.stream), this.one, 0, 0);
  private readonly b: ByteController = new ByteController(new ReadableObject(shapes.stream), this.two, 0, 0);
  /** Whose memory is being filled */
  private owner: Branch | null = null;

  first(): Queued {
    return this.a;
  }

  second(): Queued {
    return this.b;
  }

  private readWith(isByob: boolean): void {
    if (this.reader.isByob === isByob) return;
    this.reader.release();
    this.reader = new Reader(isByob ? shapes.byobReader : shapes.reader, this.stream, isByob);
    this.watch();
  }

  protected read(branch: Branch): void {
    const view = (branch === this.one ? this.a : this.b).byobRequest()?.view ?? null;
    const source = this.stream.controller;
    this.owner = view === null ? null : branch;
    this.readWith(view !== null);
    if (view === null || !(source instanceof ByteController)) return this.stream.read(this);
    this.stream.isDisturbed = true;
    if (this.stream.state === State.Errored) this.error(this.stream.error);
    else source.pullInto(view, 1, this);
  }

  private give(branch: Branch, to: ByteController, chunk: E.BufferView): void {
    if (branch.isCancelled) return;
    if (branch === this.owner) to.respondWith(chunk);
    else to.enqueue(chunk);
  }

  protected pass(chunk: JS): void {
    if (!(chunk instanceof E.BufferView)) return;
    const isSecondFirst = this.owner === this.two;
    const needsCopy =
      this.owner === null ? !this.one.isCancelled && !this.two.isCancelled : !(isSecondFirst ? this.one : this.two).isCancelled;
    const other = needsCopy ? cloneOf(chunk) : chunk;
    if (isSecondFirst) this.give(this.two, this.b, chunk);
    this.give(this.one, this.a, isSecondFirst ? other : chunk);
    if (!isSecondFirst) this.give(this.two, this.b, other);
  }

  private respondAtEnd(branch: Branch, to: ByteController, view: JS): void {
    if (this.owner === null) return to.respond(0);
    if (branch.isCancelled || !(view instanceof E.BufferView)) return;
    if (branch === this.owner) to.respondWith(view);
    else to.respond(0);
  }

  protected closeBoth(view: JS): void {
    if (!this.one.isCancelled) this.a.close();
    if (!this.two.isCancelled) this.b.close();
    this.respondAtEnd(this.one, this.a, view);
    this.respondAtEnd(this.two, this.b, view);
  }
}

export function tee(stream: ReadableObject, isForClone: boolean = false): ReadableObject[] {
  const reader = stream.lock();
  const it = stream.controller instanceof ByteController ? new ByteTee(stream, reader) : new DefaultTee(stream, reader);
  it.first().started(undefined);
  it.second().started(undefined);
  it.watch();
  it.first().stream.facts = it.second().stream.facts = isForClone ? stream.facts : stream.facts & ~Fact.Native & 255;
  return [it.first().stream, it.second().stream];
}

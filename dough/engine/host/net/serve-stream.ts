"use dough";
import { Flow, Outlet } from "../../../bun/http/outlet.ts";
import { Task } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { printThrown } from "../console.ts";
import { afterJobs, drain } from "../loop.ts";
import { Consumer, Incoming } from "./incoming.ts";
import { errorPage, hasDevelopmentServer } from "./pages.ts";
import { abortError, quietly, resolved, utf8 } from "./shared.ts";
import { Sink } from "./sink.ts";
import { cancelQuietly } from "../streams/bodies.ts";
import { pump } from "../streams/pump.ts";
import { ReadableObject } from "../streams/readable.ts";

const NOTHING = new Uint8Array(0);

class Flush extends Task {
  isDue = false;

  constructor(private readonly sink: ResponseSink) {
    super();
  }

  run(): void {
    this.isDue = false;
    this.sink.send();
  }
}

class ResponseSink extends Sink {
  private readonly buffer = new Queue();
  private readonly later: Flush = new Flush(this);
  private mark: int = 2048;
  private wrote: int = 0;
  private wroteBefore: int = 0;
  private hasRoom = true;
  /** The socket has something that it has not tried to send. */
  private isHeld = false;
  private isFinished = false;
  /** For when there is room, or when all is out */
  flushed: JSPromise | null = null;

  constructor(
    private readonly outlet: Outlet,
    isSecure: boolean,
  ) {
    super(isSecure ? "HTTPSResponseSink" : "HTTPResponseSink", isSecure ? 5 : 4);
  }

  start(mark: int): void {
    if (mark >= 0) this.mark = Math.max(mark, 256);
    if (this.outlet.isOpen) return;
    this.takesNoMore = true;
    this.tellClosed(undefined);
  }

  /** How much was waiting. */
  send(sends: boolean = true): int {
    const count = this.buffer.length;
    if ((count === 0 && !this.isHeld) || this.takesNoMore || this.buffer.hasGap) return 0;
    this.isHeld = !sends;
    this.hasRoom = this.outlet.write(this.buffer.waiting(), sends);
    this.buffer.clear();
    this.wrote += count;
    return count;
  }

  write(bytes: Uint8Array): boolean {
    if (this.buffer.length === 0 && bytes.length >= this.mark && !this.buffer.hasGap) {
      this.hasRoom = this.outlet.write(bytes, false);
      this.isHeld = true;
      this.wrote += bytes.length;
    } else {
      this.buffer.add(bytes);
      if (this.buffer.length >= this.mark) this.send(false);
    }
    if (!this.later.isDue) afterJobs(this.later);
    this.later.isDue = true;
    return this.hasRoom;
  }

  flush(waits: boolean): JS {
    const count = this.send();
    if (!waits) return count;
    return this.flushed ?? (this.hasRoom || this.takesNoMore ? resolved(count) : this.park());
  }

  private park(): JSPromise {
    this.wroteBefore = this.wrote;
    return (this.flushed ??= E.newPromise());
  }

  private settle(): void {
    this.release();
    this.flushed?.fulfill(this.wrote - this.wroteBefore);
    this.flushed = null;
    this.wroteBefore = this.wrote;
  }

  end(): JS {
    if (this.takesNoMore) return 0;
    this.takesNoMore = true;
    if (this.buffer.hasGap) this.outlet.abandon();
    const rest = this.buffer.take();
    this.outlet.end(rest);
    if (!this.isFinished) return this.park();
    this.wrote += rest.length;
    return this.wrote;
  }

  fail(reason: JS): void {
    this.takesNoMore = true;
    this.buffer.clear();
    this.settle();
  }

  drained(): void {
    const wasWaitedFor = this.isWaitedFor && this.flushed === null;
    this.hasRoom = true;
    const count = this.send();
    this.settle();
    if ((count > 0 || wasWaitedFor) && this.hasRoom && !this.takesNoMore) this.tellReady();
  }

  finished(): void {
    this.takesNoMore = this.isFinished = true;
    this.settle();
  }

  aborted(cause: string): void {
    this.finished();
    this.buffer.clear();
    this.tellClosed(abortError(cause));
  }

  get sendsHeadItself(): boolean {
    return this.takesNoMore || (this.later.isDue && this.buffer.length > 0);
  }
}

class Commit extends Task {
  constructor(private readonly flow: FromStream) {
    super();
  }

  run(): void {
    this.flow.commit();
  }
}

/** When the status is out */
function breakOff(outlet: Outlet, reason: JS, site: JSObject | null): void {
  const report = (): void => printThrown(reason, null);
  const explain = (): void => outlet.endChunks(utf8(errorPage(() => "Stream error during server-side rendering", report)));
  if (outlet.isOpen) quietly(() => (hasDevelopmentServer(site) ? explain() : report()));
  outlet.abandon();
}

/** Of a stream that a script fills */
export class FromStream extends Flow {
  private readonly sink: ResponseSink;

  constructor(
    outlet: Outlet,
    private readonly stream: ReadableObject,
    isSecure: boolean,
    private readonly isDevelopment: boolean,
    /** Of the call that the request has come with */
    private readonly isInside: boolean,
    private readonly site: JSObject | null,
  ) {
    super(outlet);
    this.sink = new ResponseSink(outlet, isSecure);
  }

  private breakOff(reason: JS, reports: boolean): void {
    this.sink.fail(reason);
    this.sink.detach();
    if (reports && reason != null) breakOff(this.outlet, reason, this.site);
    else this.outlet.abandon();
  }

  private conclude(): void {
    this.sink.send(false);
    this.sink.detach();
    this.outlet.endChunks(NOTHING);
  }

  private follow(promise: JSPromise): void {
    drain();
    promise.handled = true;
    if (promise.state === E.State.Fulfilled) return this.conclude();
    if (promise.state === E.State.Rejected) {
      this.breakOff(promise.value, true);
      return quietly(() => (this.stream.reader === null ? undefined : cancelQuietly(this.stream, abortError())));
    }
    if (this.isInside) this.commit();
    else afterJobs(new Commit(this));
    promise.whenSettled(() => this.conclude(), reason => this.breakOff(reason, this.isDevelopment));
  }

  commit(): void {
    if (this.sink.sendsHeadItself) this.outlet.flush();
    else this.outlet.commit();
  }

  start(): void {
    E.attempt(
      () => {
        const result = pump(this.stream, this.sink);
        if (result instanceof JSPromise) this.follow(result);
        else this.outlet.end(NOTHING);
      },
      thrown => this.breakOff(thrown, true),
    );
  }

  drained(): void {
    this.sink.drained();
  }

  finished(): void {
    this.sink.finished();
  }

  revoke(): void {
    this.sink.takesNoMore = true;
    this.outlet.abandon();
  }

  aborted(): void {
    this.revoke();
    this.sink.aborted(this.cause);
  }
}

/** It has not begun the response, so that there can be another if the body fails at once. */
export abstract class Hesitant {
  abstract begin(outlet: Outlet): void;
  abstract thinkAgain(reason: JS): void;
}

class Relay extends Consumer {
  constructor(
    private readonly outlet: Outlet,
    private hesitant: Hesitant | null,
    private readonly site: JSObject | null,
  ) {
    super();
  }

  private begin(): void {
    const { hesitant } = this;
    this.hesitant = null;
    hesitant?.begin(this.outlet);
  }

  take(bytes: Uint8Array): boolean {
    if (this.hesitant === null) return this.pass(bytes);
    const first = bytes.slice();
    this.begin();
    return this.pass(first);
  }

  private pass(bytes: Uint8Array): boolean {
    const hasRoom = this.outlet.write(bytes, false);
    this.outlet.flush(true);
    return hasRoom;
  }

  gotAll(): void {
    this.begin();
    this.outlet.endChunks(NOTHING);
  }

  gotError(reason: JS): void {
    if (this.hesitant !== null) return this.hesitant.thinkAgain(reason);
    breakOff(this.outlet, reason, this.site);
  }
}

/** Of a body that is on its way from somewhere else */
export class FromIncoming extends Flow {
  constructor(
    outlet: Outlet,
    private readonly incoming: Incoming,
    private readonly stream: ReadableObject | null,
    private readonly hesitant: Hesitant | null,
    private readonly site: JSObject | null,
  ) {
    super(outlet);
  }

  start(): void {
    this.incoming.pipe(new Relay(this.outlet, this.hesitant, this.site), this.stream);
    this.outlet.commit(true);
  }

  drained(): void {
    this.incoming.proceed();
  }

  aborted(): void {
    this.outlet.abandon();
    this.incoming.cancel();
  }
}

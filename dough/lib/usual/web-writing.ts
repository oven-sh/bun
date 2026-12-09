import { AbortController, AbortSignal } from "./abort.ts";
import { adopted, after, called, fine, isInvalid, markOf, methodIn, option, Pending, promised, Queued, sizeOf, State } from "./web-reading.ts";
import type { Later, Size } from "./web-reading.ts";

/** It stands for the end in the queue. */
class Over {}

export class Written {
  constructor(
    readonly resolve: () => void,
    readonly reject: (reason: unknown) => void,
  ) {}
}

class AbortAsked {
  readonly promise = new Promise<unknown>();

  constructor(
    readonly wasFailing: boolean,
    readonly reason: unknown,
  ) {}
}

function refused(it: Pending, e: unknown): Pending {
  return (it.isOpen ? it : new Pending()).reject(e);
}

export class Writer {
  whenRoom: (() => void) | null = null;

  constructor(
    public stream: Writing | null,
    public ready: Pending,
    public closed: Pending,
  ) {}

  invite(): void {
    const next = this.whenRoom;
    this.ready.resolve();
    if (next !== null) queueMicrotask(next);
    this.whenRoom = null;
  }

  release(): void {
    const e = isInvalid("Writer has been released");
    this.ready = refused(this.ready, e);
    this.closed = refused(this.closed, e);
    this.stream!.writer = this.stream = null;
  }

  write(chunk: unknown, asked: Written): void {
    const s = this.stream!;
    let size: number = 1;
    try {
      size = s.size(chunk);
    } catch (e) {
      s.fail(e);
    }
    if (s !== this.stream) return asked.reject(isInvalid("Writer is not bound to a WritableStream"));
    if (s.state === State.Failed) return asked.reject(s.error);
    if (s.isClosingSoon() || s.state === State.Closed) return asked.reject(new TypeError("Cannot write to a WritableStream that is closing or closed"));
    if (s.state === State.Failing) return asked.reject(s.error);
    s.add(chunk, size, asked);
  }
}

export class Writing extends Queued {
  readonly aborter = new AbortController();
  writer: Writer | null = null;
  isFull: boolean = this.mark <= 0;
  put: ((chunk: unknown) => Later) | null = null;
  end: (() => Later) | null = null;
  drop: ((reason: unknown) => Later) | null = null;
  private readonly asked: Written[] = [];
  private writing: Written | null = null;
  private closeAsked: Later | null = null;
  private closing: Later | null = null;
  private abortAsked: AbortAsked | null = null;

  begin(started: Later): void {
    after(started, () => ((this.hasStarted = true), this.advance()), e => ((this.hasStarted = true), this.dealWith(e)));
  }

  isClosingSoon(): boolean {
    return this.closeAsked !== null || this.closing !== null;
  }

  private noteRoom(): void {
    const isFull = this.mark - this.total <= 0, w = this.writer;
    if (w !== null && isFull !== this.isFull) {
      if (isFull) w.ready = new Pending();
      else w.invite();
    }
    this.isFull = isFull;
  }

  private forget(): void {
    this.put = this.end = this.drop = null;
  }

  private refuseClosing(): void {
    this.closeAsked?.$fail(this.error);
    this.closeAsked = null;
    this.writer?.closed.reject(this.error);
  }

  private finishFailing(): void {
    const asked = this.abortAsked;
    this.state = State.Failed;
    this.empty();
    for (const each of this.asked.splice(0)) each.reject(this.error);
    this.abortAsked = null;
    if (asked === null) return this.refuseClosing();
    if (asked.wasFailing) return asked.promise.$fail(this.error), this.refuseClosing();
    const result = this.drop?.(asked.reason) ?? fine();
    this.forget();
    after(result, () => (asked.promise.$accept(undefined), this.refuseClosing()), e => (asked.promise.$fail(e), this.refuseClosing()));
  }

  private startFailing(e: unknown): void {
    const w = this.writer;
    this.state = State.Failing;
    this.error = e;
    if (w !== null) w.ready = refused(w.ready, e);
    if (this.writing === null && this.closing === null && this.hasStarted) this.finishFailing();
  }

  private dealWith(e: unknown): void {
    if (this.state === State.Open) this.startFailing(e);
    else this.finishFailing();
  }

  fail(e: unknown): void {
    if (this.state !== State.Open) return;
    this.forget();
    this.startFailing(e);
  }

  private closed(): void {
    this.closing?.$accept(undefined);
    this.closing = null;
    if (this.state === State.Failing) {
      this.error = undefined;
      this.abortAsked?.promise.$accept(undefined);
      this.abortAsked = null;
    }
    this.state = State.Closed;
    this.writer?.closed.resolve();
  }

  private failedToClose(e: unknown): void {
    this.closing?.$fail(e);
    this.closing = null;
    this.abortAsked?.promise.$fail(e);
    this.abortAsked = null;
    this.dealWith(e);
  }

  private processClose(): void {
    this.closing = this.closeAsked;
    this.closeAsked = null;
    this.dequeue();
    const result = this.end?.() ?? fine();
    this.forget();
    after(result, () => this.closed(), e => this.failedToClose(e));
  }

  private wrote(): void {
    this.writing?.resolve();
    this.writing = null;
    this.dequeue();
    if (!this.isClosingSoon() && this.state === State.Open) this.noteRoom();
    this.advance();
  }

  private failedToWrite(e: unknown): void {
    if (this.state === State.Open) this.forget();
    this.writing?.reject(e);
    this.writing = null;
    this.dealWith(e);
  }

  private advance(): void {
    if (!this.hasStarted || this.writing !== null) return;
    if (this.state === State.Failing) return this.finishFailing();
    if (this.queue.length === 0) return;
    if (this.queue[0] instanceof Over) return this.processClose();
    this.writing = this.asked.shift()!;
    after(this.put?.(this.queue[0]) ?? fine(), () => this.wrote(), e => this.failedToWrite(e));
  }

  add(chunk: unknown, size: number, asked: Written): void {
    this.asked.push(asked);
    try {
      this.enqueue(chunk, size);
    } catch (e) {
      return this.fail(e);
    }
    if (!this.isClosingSoon() && this.state === State.Open) this.noteRoom();
    this.advance();
  }

  private isOver(): boolean {
    return this.state === State.Closed || this.state === State.Failed;
  }

  abort(reason: unknown): Later {
    if (this.isOver()) return fine();
    this.aborter.abort(reason);
    if (this.isOver()) return fine();
    const before = this.abortAsked, wasFailing = this.state === State.Failing;
    if (before !== null) return before.promise;
    const asked = new AbortAsked(wasFailing, wasFailing ? undefined : reason);
    this.abortAsked = asked;
    if (!wasFailing) this.startFailing(reason);
    return asked.promise;
  }

  close(): Later {
    if (this.isOver()) return Promise.reject<unknown>(isInvalid("Cannot close a WritableStream that is closed or errored"));
    const asked = new Promise<unknown>();
    this.closeAsked = asked;
    if (this.isFull && this.state === State.Open) this.writer?.invite();
    this.enqueue(new Over(), 0);
    this.advance();
    return asked;
  }

  acquire(): Writer {
    if (this.writer !== null) throw isInvalid("WritableStream is locked");
    const { state } = this, ready = new Pending(), closed = new Pending();
    if (state === State.Failing || state === State.Failed) ready.reject(this.error);
    else if (state === State.Closed || this.isClosingSoon() || !this.isFull) ready.resolve();
    if (state === State.Closed) closed.resolve();
    else if (state === State.Failed) closed.reject(this.error);
    return (this.writer = new Writer(this, ready, closed));
  }
}

export class WritableStreamDefaultController {
  constructor(private readonly $s: Writing) {}

  private $hasMore(): void {}

  get signal(): AbortSignal {
    return this.$s.aborter.signal;
  }

  error(e?: unknown): void {
    this.$s.fail(e);
  }

  get [Symbol.toStringTag](): string {
    return "WritableStreamDefaultController";
  }
}

function isUnbound(): Later {
  return Promise.reject<unknown>(isInvalid("Writer is not bound to a WritableStream"));
}

function closeOnce(s: Writing): Later {
  return s.isClosingSoon() ? Promise.reject<unknown>(isInvalid("Cannot close a WritableStream that is already closing")) : s.close();
}

export class WritableStreamDefaultWriter {
  private readonly $w: Writer;

  constructor(stream: WritableStream) {
    this.$w = stream.$s.acquire();
  }

  private $hasMore(): void {}

  get closed(): Later {
    return this.$w.closed.promise;
  }

  get desiredSize(): number | null {
    const s = this.$w.stream;
    if (s === null) throw isInvalid("Writer is not bound to a WritableStream");
    return s.state === State.Open ? s.mark - s.total : s.state === State.Closed ? 0 : null;
  }

  get ready(): Later {
    return this.$w.ready.promise;
  }

  abort(reason?: unknown): Later {
    return this.$w.stream?.abort(reason) ?? isUnbound();
  }

  close(): Later {
    const s = this.$w.stream;
    return s === null ? isUnbound() : closeOnce(s);
  }

  releaseLock(): void {
    if (this.$w.stream !== null) this.$w.release();
  }

  write(chunk?: Own<unknown>): Later {
    if (this.$w.stream === null) return isUnbound();
    const made = new Promise<unknown>();
    this.$w.write(chunk, new Written(() => made.$accept(undefined), e => made.$fail(e)));
    return made;
  }

  get [Symbol.toStringTag](): string {
    return "WritableStreamDefaultWriter";
  }
}

function writingTo(sink, strategy): Writing {
  if ($isDynamic(sink)) $leaveClosed("This is there for programs without types");
  const start = option(sink, "start"), write = methodIn(sink, "write", "underlying sink"), close = methodIn(sink, "close", "underlying sink"), abort = methodIn(sink, "abort", "underlying sink");
  const s = new Writing(markOf(strategy, 1), sizeOf(strategy)), controller = new WritableStreamDefaultController(s);
  const self = $isTold(start) || $isTold(write) || $isTold(close) || $isTold(abort) ? sink : undefined;
  if (write !== undefined) s.put = chunk => promised(false, write, self, chunk, controller);
  if (close !== undefined) s.end = () => promised(false, close, self);
  if (abort !== undefined) s.drop = reason => promised(true, abort, self, reason);
  s.begin(start == null ? fine() : adopted(called(start, self, controller)));
  return s;
}

export class WritableStream {
  readonly $s: Writing;

  constructor(sink?, strategy?) {
    this.$s = $fits<Writing>(sink) ? sink : writingTo(sink, strategy);
  }

  private $hasMore(): void {}

  private $isNeverShown(): void {}

  get locked(): boolean {
    return this.$s.writer !== null;
  }

  abort(reason?: unknown): Later {
    return this.locked ? Promise.reject<unknown>(isInvalid("Cannot abort a locked WritableStream")) : this.$s.abort(reason);
  }

  close(): Later {
    return this.locked ? Promise.reject<unknown>(isInvalid("Cannot close a locked WritableStream")) : closeOnce(this.$s);
  }

  getWriter(): WritableStreamDefaultWriter {
    return new WritableStreamDefaultWriter(this);
  }

  $show(p): void {
    check(!p.hasColors);
    p.out.add(`WritableStream { locked: ${this.locked}, state: '${this.$s.stateName("writable")}' }`);
  }

  $inspected(p, level: int): string {
    check(!p.isTooDeep(level) && p.depth !== 0);
    return p.indented("WritableStream " + p.anew().value({ locked: this.locked, state: this.$s.stateName("writable") }));
  }

  get [Symbol.toStringTag](): string {
    return "WritableStream";
  }
}

export function madeWritable(started: Later, put: Own<(chunk: unknown) => Later>, end: Own<() => Later>, drop: Own<(reason: unknown) => Later>, mark: number, size: Size): WritableStream {
  const s = new Writing(mark, size);
  s.put = put;
  s.end = end;
  s.drop = drop;
  s.begin(started);
  return new WritableStream(s, undefined);
}

// The streams of browsers, without those of bytes. plain/stream-web-core.ts is for programs without types.
import { Blob } from "./bodies.ts";
import { Buffer, TextDecoder } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";
import { pipe } from "./web-piping.ts";
import { WritableStream } from "./web-writing.ts";

export type Later = Promise<unknown>;
export type Size = (chunk: unknown) => number;
type Step = $Shared<{ value: unknown; done: boolean }>;

export function isInvalid(message: string): Error {
  return new $CodedTypeError("ERR_INVALID_STATE", "Invalid state: " + message);
}

export function fine(): Later {
  return Promise.resolve<unknown>(undefined);
}

export function after(it: Later, go: Own<() => void>, fail: Own<(reason: unknown) => void>): void {
  it.$wake(() => (it.$hasFailed() ? fail(it.$reason()) : go()));
}

export function adopted<T>(result: Own<T>): Later {
  const made = new Promise<unknown>();
  $settle(made, result);
  return made;
}

/** Nobody has to look at its failure. */
export class Pending {
  readonly promise = new Promise<unknown>();
  isOpen = true;

  resolve(): Pending {
    this.isOpen = false;
    this.promise.$accept(undefined);
    return this;
  }

  reject(reason: unknown): Pending {
    this.isOpen = false;
    this.promise.$wake(() => {});
    this.promise.$fail(reason);
    return this;
  }
}

export function option(options, name) {
  if ($kindOf(options) === $Kind.Instance) $leaveClosed("This is there for programs without types");
  return options != null && name in options ? options[name] : undefined;
}

export function methodIn(on, name, what: string) {
  const f = option(on, name);
  if (f !== undefined && typeof f !== "function") throw new TypeError("The " + what + "'s '" + name + "' property must be a function");
  return f;
}

export function called<A>(f, self, ...args: A) {
  return $calledLoosely(f, args, self);
}

export function promised<A>(isAdopted: boolean, f, self, ...args: A): Later {
  try {
    const result = $calledLoosely(f, args, self);
    return isAdopted ? adopted(result) : $asPromise(result);
  } catch (e) {
    return Promise.reject<unknown>(e);
  }
}

export function markOf(strategy, otherwise: number): number {
  const mark: number = (strategy != null && "highWaterMark" in strategy ? strategy.highWaterMark : undefined) ?? otherwise;
  if (mark !== mark || mark < 0) throw new RangeError("The queuing strategy's highWaterMark must be a non-negative, non-NaN number");
  return mark;
}

export function one(chunk: unknown): number {
  return 1;
}

function lengthOf(chunk: unknown): number {
  return chunk.byteLength as number;
}

export function sizeOf(strategy): Size {
  const size = strategy != null && "size" in strategy ? strategy.size : undefined;
  return size === undefined ? one : chunk => called(size, undefined, chunk);
}

export class CountQueuingStrategy {
  readonly #mark: number;

  constructor(init) {
    this.#mark = Number(init.highWaterMark);
  }

  private $hasMore(): void {}

  get highWaterMark(): number {
    return this.#mark;
  }

  get size(): Size {
    return one;
  }

  get [Symbol.toStringTag](): string {
    return "CountQueuingStrategy";
  }
}

export class ByteLengthQueuingStrategy {
  readonly #mark: number;

  constructor(init) {
    this.#mark = Number(init.highWaterMark);
  }

  private $hasMore(): void {}

  get highWaterMark(): number {
    return this.#mark;
  }

  get size(): Size {
    return lengthOf;
  }

  get [Symbol.toStringTag](): string {
    return "ByteLengthQueuingStrategy";
  }
}

export const enum State {
  Open,
  Failing,
  Failed,
  Closed,
}

export abstract class Queued {
  state = State.Open;
  error: unknown = undefined;
  hasStarted = false;
  total: number = 0;
  readonly queue: unknown[] = [];
  private readonly sizes: number[] = [];

  constructor(
    readonly mark: number,
    readonly size: Size,
  ) {}

  enqueue(value: unknown, size: number): void {
    if (!(size >= 0) || size === Infinity) throw new RangeError("The queuing strategy's chunk size must be a non-negative, finite number");
    this.queue.push(value);
    this.sizes.push(size);
    this.total += size;
  }

  dequeue(): unknown {
    this.total = Math.max(this.total - this.sizes.shift()!, 0);
    return this.queue.shift();
  }

  stateName(open: string): string {
    return [open, "erroring", "errored", "closed"][this.state];
  }

  empty(): void {
    this.queue.length = this.sizes.length = 0;
    this.total = 0;
  }
}

export class Asked {
  constructor(
    readonly chunk: (value: unknown) => void,
    readonly close: () => void,
    readonly error: (reason: unknown) => void,
  ) {}
}

export class Reader {
  readonly asked: Asked[] = [];

  constructor(
    public stream: Reading | null,
    public closed: Pending,
  ) {}

  release(): void {
    const s = this.stream!, e = isInvalid("Reader released");
    if (s.state === State.Open) this.closed.reject(e);
    else this.closed = new Pending().reject(e);
    s.reader = this.stream = null;
    for (const each of this.asked.splice(0)) each.error(isInvalid("Releasing reader"));
  }
}

export class Reading extends Queued {
  reader: Reader | null = null;
  pull: (() => Later) | null = null;
  drop: ((reason: unknown) => Later) | null = null;
  isDisturbed = false;
  private isClosing = false;
  private isPulling = false;
  private pullsAgain = false;

  begin(started: Later): void {
    after(started, () => ((this.hasStarted = true), this.pullIfNeeded()), e => this.fail(e));
  }

  room(): number | null {
    return this.state === State.Failed ? null : this.state === State.Closed ? 0 : this.mark - this.total;
  }

  takes(): boolean {
    return !this.isClosing && this.state === State.Open;
  }

  wantsMore(): boolean {
    return this.takes() && this.hasStarted && ((this.reader?.asked.length ?? 0) > 0 || this.mark > this.total);
  }

  private pullIfNeeded(): void {
    if (!this.wantsMore()) return;
    if (this.isPulling) return void (this.pullsAgain = true);
    this.isPulling = true;
    after(this.pull?.() ?? fine(), () => this.pulled(), e => this.fail(e));
  }

  private pulled(): void {
    this.isPulling = false;
    if (this.pullsAgain) (this.pullsAgain = false), this.pullIfNeeded();
  }

  private forget(): void {
    this.pull = this.drop = null;
  }

  private closeNow(): void {
    const { reader } = this;
    this.state = State.Closed;
    if (reader === null) return;
    reader.closed.resolve();
    for (const each of reader.asked.splice(0)) each.close();
  }

  fail(e: unknown): void {
    if (this.state !== State.Open) return;
    const { reader } = this;
    this.empty();
    this.forget();
    this.state = State.Failed;
    this.error = e;
    if (reader === null) return;
    reader.closed.reject(e);
    for (const each of reader.asked.splice(0)) each.error(e);
  }

  close(): void {
    if (!this.takes()) return;
    this.isClosing = true;
    if (this.queue.length === 0) this.forget(), this.closeNow();
  }

  give(chunk: unknown): void {
    if (!this.takes()) return;
    const waiting = this.reader?.asked.shift();
    if (waiting !== undefined) {
      waiting.chunk(chunk);
    } else {
      try {
        this.enqueue(chunk, this.size(chunk));
      } catch (e) {
        this.fail(e);
        throw e;
      }
    }
    this.pullIfNeeded();
  }

  take(): unknown {
    const chunk = this.dequeue();
    if (this.isClosing && this.queue.length === 0) this.forget(), this.closeNow();
    else this.pullIfNeeded();
    return chunk;
  }

  ask(request: Asked): void {
    this.isDisturbed = true;
    if (this.state === State.Closed) return request.close();
    if (this.state === State.Failed) return request.error(this.error);
    if (this.queue.length > 0) return request.chunk(this.take());
    this.reader!.asked.push(request);
    this.pullIfNeeded();
  }

  cancel(reason: unknown): Later {
    this.isDisturbed = true;
    if (this.state === State.Closed) return fine();
    if (this.state === State.Failed) return Promise.reject<unknown>(this.error);
    this.closeNow();
    this.empty();
    const result = this.drop?.(reason) ?? fine(), made = new Promise<unknown>();
    this.forget();
    after(result, () => made.$accept(undefined), e => made.$fail(e));
    return made;
  }

  acquire(): Reader {
    if (this.reader !== null) throw isInvalid("ReadableStream is locked");
    return (this.reader = new Reader(this, this.state === State.Open ? new Pending() : this.state === State.Closed ? new Pending().resolve() : new Pending().reject(this.error)));
  }
}

export class ReadableStreamDefaultController {
  constructor(private readonly $s: Reading) {}

  private $hasMore(): void {}

  get desiredSize(): number | null {
    return this.$s.room();
  }

  close(): void {
    if (!this.$s.takes()) throw isInvalid("Controller is already closed");
    this.$s.close();
  }

  enqueue(chunk?: Own<unknown>): void {
    if (!this.$s.takes()) throw isInvalid("Controller is already closed");
    this.$s.give(chunk);
  }

  error(e?: unknown): void {
    this.$s.fail(e);
  }

  get [Symbol.toStringTag](): string {
    return "ReadableStreamDefaultController";
  }
}

export class ReadableStreamDefaultReader {
  private readonly $r: Reader;

  constructor(stream: ReadableStream) {
    this.$r = stream.$s.acquire();
  }

  private $hasMore(): void {}

  get closed(): Later {
    return this.$r.closed.promise;
  }

  cancel(reason?: unknown): Later {
    return this.$r.stream?.cancel(reason) ?? Promise.reject<unknown>(isInvalid("The reader is not attached to a stream"));
  }

  read(): Promise<Step> {
    const made = new Promise<Step>(), { stream } = this.$r;
    if (stream === null) made.$fail(isInvalid("The reader is not attached to a stream"));
    else stream.ask(new Asked(value => made.$accept({ value, done: false }), () => made.$accept({ value: undefined, done: true }), e => made.$fail(e)));
    return made;
  }

  releaseLock(): void {
    if (this.$r.stream !== null) this.$r.release();
  }

  get [Symbol.toStringTag](): string {
    return "ReadableStreamDefaultReader";
  }
}

class Chunks {
  private last: Promise<Step> | null = null;

  constructor(
    private readonly $r: Reader,
    private readonly $keeps: boolean,
  ) {}

  private $hasMore(): void {}

  private step(): Promise<Step> {
    const r = this.$r, made = new Promise<Step>(), { stream } = r;
    if (stream === null) return made.$accept({ value: undefined, done: true }), made;
    const close = (): void => (r.release(), queueMicrotask(() => made.$accept({ value: undefined, done: true })));
    stream.ask(new Asked(value => queueMicrotask(() => made.$accept({ value, done: false })), close, e => (r.release(), queueMicrotask(() => made.$fail(e)))));
    return made;
  }

  private leave(value: unknown): Promise<Step> {
    const made = new Promise<Step>(), { stream } = this.$r;
    if (stream === null) return made.$accept({ value, done: true }), made;
    const result = this.$keeps ? fine() : stream.cancel(value);
    this.$r.release();
    after(result, () => made.$accept({ value, done: true }), e => made.$fail(e));
    return made;
  }

  private inTurn(run: Own<() => Promise<Step>>): Promise<Step> {
    const before = this.last;
    if (before === null || before.$isSettled()) return (this.last = run());
    const made = new Promise<Step>();
    before.$wake(() => {
      const result = run();
      result.$wake(() => made.$copy(result));
    });
    return (this.last = made);
  }

  next(): Promise<Step> {
    return this.inTurn(() => this.step());
  }

  return(value?: unknown): Promise<Step> {
    return this.inTurn(() => this.leave(value));
  }

  [Symbol.asyncIterator](): Chunks {
    return this;
  }
}

export function madeReadable(started: Later, pull: Own<() => Later>, drop: Own<(reason: unknown) => Later>, mark: number, size: Size): ReadableStream {
  const s = new Reading(mark, size);
  s.pull = pull;
  s.drop = drop;
  s.begin(started);
  return new ReadableStream(s, undefined);
}

class Side {
  isCancelled = false;
  reason: unknown = undefined;
  s = new Reading(1, one);
}

function tee(s: Reading): ReadableStream[] {
  const r = s.acquire(), cancelled = new Promise<unknown>(), sides = [new Side(), new Side()];
  let isReading = false, readsAgain = false;
  const hand = (value: unknown): void => {
    readsAgain = false;
    for (const side of sides) if (!side.isCancelled) side.s.give(value);
    isReading = false;
    if (readsAgain) sides[0].s.pull?.() ?? sides[1].s.pull?.();
  };
  const close = (): void => {
    isReading = false;
    for (const side of sides) if (!side.isCancelled) side.s.close();
    if (sides.some(side => !side.isCancelled)) cancelled.$accept(undefined);
  };
  const request = new Asked(value => queueMicrotask(() => hand(value)), close, e => void (isReading = false));
  const pull = (): Later => {
    if (isReading) return (readsAgain = true), fine();
    isReading = true;
    s.ask(request);
    return fine();
  };
  for (const side of sides) {
    side.s.pull = pull;
    side.s.drop = reason => {
      side.isCancelled = true;
      side.reason = reason;
      const reasons: Gc<unknown[]> = sides.map(it => it.reason);
      if (sides.every(it => it.isCancelled)) cancelled.$follow(s.cancel(reasons));
      return cancelled;
    };
    side.s.begin(fine());
  }
  after(r.closed.promise, () => {}, e => {
    for (const side of sides) side.s.fail(e);
    if (sides.some(side => !side.isCancelled)) cancelled.$accept(undefined);
  });
  return sides.map(side => new ReadableStream(side.s, undefined));
}

export function bytesIn(chunk: unknown): Buffer {
  return typeof chunk === "string" ? Buffer.from(chunk) : chunk instanceof ArrayBuffer ? Buffer.from(chunk) : Buffer.$of((chunk as $Uint8Array).$items);
}

function readingFrom(source, strategy): Reading {
  if ($isDynamic(source) || option(source, "type") !== undefined) $leaveClosed("This is there for programs without types");
  const start = option(source, "start"), pull = methodIn(source, "pull", "underlying source"), cancel = methodIn(source, "cancel", "underlying source");
  const s = new Reading(markOf(strategy, 1), sizeOf(strategy)), controller = new ReadableStreamDefaultController(s), self = $isTold(start) || $isTold(pull) || $isTold(cancel) ? source : undefined;
  if (pull !== undefined) s.pull = () => promised(false, pull, self, controller);
  if (cancel !== undefined) s.drop = reason => promised(true, cancel, self, reason);
  s.begin(start == null ? fine() : adopted(called(start, self, controller)));
  return s;
}

export class ReadableStream {
  readonly $s: Reading;

  constructor(source?, strategy?) {
    this.$s = $fits<Reading>(source) ? source : readingFrom(source, strategy);
  }

  private $hasMore(): void {}

  private $isNeverShown(): void {}

  static from<S>(source: Own<S>): ReadableStream {
    const it = $$asyncIterator(source), s = new Reading(0, one);
    s.pull = () => ($classNameOf(it) === "FromSync" ? it.next() : adopted(it.next())).then(step => (step.done ? s.close() : s.give(step.value)));
    s.drop = reason => adopted($$closed(it)).then(() => {});
    s.begin(fine());
    return new ReadableStream(s, undefined);
  }

  get locked(): boolean {
    return this.$s.reader !== null;
  }

  cancel(reason?: unknown): Later {
    return this.locked ? Promise.reject<unknown>(isInvalid("ReadableStream is locked")) : this.$s.cancel(reason);
  }

  getReader(options?): ReadableStreamDefaultReader {
    if (option(options, "mode") !== undefined) $leaveClosed("This is there for programs without types");
    return new ReadableStreamDefaultReader(this);
  }

  pipeThrough(pair, options?): ReadableStream {
    const { readable, writable } = pair;
    if (this.locked) throw isInvalid("The ReadableStream is locked");
    if (writable.locked) throw isInvalid("The WritableStream is locked");
    pipe(this.$s, (writable as WritableStream).$s, options).$wake(() => {});
    return readable;
  }

  pipeTo(to: WritableStream, options?): Later {
    if (this.locked) return Promise.reject<unknown>(isInvalid("The ReadableStream is locked"));
    if (to.locked) return Promise.reject<unknown>(isInvalid("The WritableStream is locked"));
    return pipe(this.$s, to.$s, options);
  }

  tee(): $Placed<[ReadableStream, ReadableStream]> {
    const [a, b] = tee(this.$s);
    return [a, b];
  }

  values(options?): Chunks {
    return new Chunks(this.$s.acquire(), !!option(options, "preventCancel"));
  }

  [Symbol.asyncIterator](): Chunks {
    return this.values();
  }

  async $gathered(): Promise<Buffer> {
    const all: Buffer[] = [], it = this.values();
    for (let step = await it.next(); !step.done; step = await it.next()) all.push(bytesIn(step.value));
    return Buffer.concat(all);
  }

  async blob(): Promise<Blob> {
    return new Blob([await this.$gathered()]);
  }

  async bytes(): Promise<$Uint8Array> {
    return $Uint8Array.$of((await this.$gathered()).$items);
  }

  async json(): Promise<unknown> {
    return JSON.parse<unknown>(await this.text());
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(await this.$gathered());
  }

  $show(p): void {
    check(!p.hasColors);
    p.out.add(`ReadableStream { locked: ${this.locked}, state: '${this.$s.stateName("readable")}', supportsBYOB: false }`);
  }

  $inspected(p, level: int): string {
    check(!p.isTooDeep(level) && p.depth !== 0);
    return p.indented("ReadableStream " + p.anew().value({ locked: this.locked, state: this.$s.stateName("readable"), supportsBYOB: false }));
  }

  get [Symbol.toStringTag](): string {
    return "ReadableStream";
  }
}

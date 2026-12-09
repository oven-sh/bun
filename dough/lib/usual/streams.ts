// For programs with types. plain/stream.ts has the rest.
import { AbortSignal } from "./abort.ts";
import { Buffer } from "./bytes.ts";
import { $AbortError, $CodedError, $CodedTypeError, $isOutOfRange, $mustBe } from "./coded.ts";
import EventEmitter, { $Listener } from "./node-events.ts";
import { StringDecoder } from "./node-string_decoder.ts";
import { $Uint8Array } from "./typed.ts";

type Name = string | symbol;
// By their last parameters they differ from the functions of the program, which may count their arguments.
export type $Done = (error?: unknown, none?: undefined) => void;
export type TransformCallback = (error?: unknown, data?: unknown, none?: undefined) => void;
export type { $Listener };

interface Options {
  highWaterMark?: number;
  objectMode?: boolean;
  emitClose?: boolean;
  autoDestroy?: boolean;
  defaultEncoding?: string;
}
export interface ReadableOptions extends Options {
  encoding?: string;
}
export interface WritableOptions extends Options {
  decodeStrings?: boolean;
}
export interface DuplexOptions extends Options {
  encoding?: string;
  decodeStrings?: boolean;
  allowHalfOpen?: boolean;
  readableObjectMode?: boolean;
  writableObjectMode?: boolean;
  readableHighWaterMark?: number;
  writableHighWaterMark?: number;
}
export type TransformOptions = DuplexOptions;

let mostBytes: number = 65536, mostObjects: number = 16;

export function getDefaultHighWaterMark(isForObjects: boolean): number {
  return isForObjects ? mostObjects : mostBytes;
}

export function setDefaultHighWaterMark(isForObjects: boolean, value: number): void {
  if (!Number.isInteger(value)) $isOutOfRange("value", "an integer", value);
  if (value < 0 || value > 9007199254740991) $isOutOfRange("value", ">= 0 && <= 9007199254740991", value);
  if (isForObjects) mostObjects = value;
  else mostBytes = value;
}

export function $tick(run: Own<() => void>): void {
  process.nextTick(run);
}

/** One type of function for all, and one value of each */
export function $listener(f: Own<$Listener>): $Listener {
  return f;
}

function isMissing(name: string): Error {
  return new $CodedError("ERR_METHOD_NOT_IMPLEMENTED", "The " + name + " method is not implemented");
}

export function $isDestroyedFor(name: string): Error {
  return new $CodedError("ERR_STREAM_DESTROYED", "Cannot call " + name + " after a stream was destroyed");
}

export function $isEarly(): Error {
  return new $CodedError("ERR_STREAM_PREMATURE_CLOSE", "Premature close");
}

function isRepeated(): Error {
  return new $CodedError("ERR_MULTIPLE_CALLBACK", "Callback called multiple times");
}

function isNull(): Error {
  return new $CodedTypeError("ERR_STREAM_NULL_VALUES", "May not write null values to stream");
}

function isUnknown(encoding: string): Error {
  return new $CodedTypeError("ERR_UNKNOWN_ENCODING", "Unknown encoding: " + encoding);
}

function mustBeChunk(chunk: unknown): Buffer {
  if (chunk instanceof Buffer) return chunk;
  if (chunk instanceof $Uint8Array) return Buffer.$of(chunk.$items);
  check(!ArrayBuffer.isView(chunk));
  return $mustBe("chunk", "of type string or an instance of Buffer, TypedArray, or DataView", chunk);
}

function sizeOf(chunk: unknown): int {
  return typeof chunk === "string" ? chunk.length : (chunk as Buffer).length;
}

export function $setting(options, name) {
  return $asMade(options, it => (it != null && typeof it !== "string" && ($kindOf(it) === $Kind.Record || $hasMember(it, name)) ? it[name] : undefined));
}

function markFor(given: number | null | undefined, name: string, isForObjects: boolean): number {
  if (given == null) return getDefaultHighWaterMark(isForObjects);
  if (Number.isInteger(given) && given >= 0) return given;
  throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The property 'options." + name + "' is invalid. Received " + $str(given));
}

/** A function of the program, which is known again */
class Callback {
  constructor(
    readonly raw: unknown,
    readonly run: $Done,
    readonly runBare: () => void,
  ) {}
}

function callbackOf<F>(given: Own<F>): Callback | null {
  return $asMade(given, (it): Callback | null => {
    if ($kindOf(it) !== $Kind.Function) return null;
    return $asMade(it, (held): Callback => {
      const f = typeof held === "function" ? held : held.f;
      // It resolves a `Promise<void>`.
      if ($fits<(value: Own<undefined>) => void>(f) || $fits<(value: undefined) => void>(f)) return new Callback(given, e => void (check(e == null), f(undefined)), () => void f(undefined));
      return new Callback(given, e => void $calledWith(f, e, (i: int) => undefined, 1), () => void $calledWith(f, undefined, (i: int) => undefined, 0));
    });
  });
}

export function $doneBy<F>(given: Own<F>): $Done | null {
  return callbackOf(given)?.run ?? null;
}

export function $encodingIn<E>(given: E): string {
  return $asMade(given, (it): string => (typeof it === "string" ? it : ""));
}

type Written = $Placed<{ chunk: unknown; encoding: string }>;

/** What the options put in the place of methods */
class Given {
  read: ((size: number) => void) | null = null;
  write: ((chunk: unknown, encoding: string, done: $Done) => void) | null = null;
  writev: ((chunks: $Shared<Written[]>, done: $Done) => void) | null = null;
  final: ((done: $Done) => void) | null = null;
  construct: ((done: $Done) => void) | null = null;
  destroy: ((e: unknown, done: $Done) => void) | null = null;
  transform: ((chunk: unknown, encoding: string, done: TransformCallback) => void) | null = null;
  flush: ((done: TransformCallback) => void) | null = null;
}

function called<A>(f, self, ...args: A): void {
  $calledLoosely(f, args, self);
}

function takeEnds(given: Given, options, self): void {
  if ($setting(options, "captureRejections") !== undefined) $leaveClosed("This is there for programs without types");
  const destroy = $setting(options, "destroy"), construct = $setting(options, "construct");
  if (destroy !== undefined) given.destroy = (e, done) => called(destroy, self, e, done);
  if (construct !== undefined) given.construct = done => called(construct, self, done);
}

function takeWriters(given: Given, options, self): void {
  const write = $setting(options, "write"), writev = $setting(options, "writev"), final = $setting(options, "final");
  if (write !== undefined) given.write = (chunk, encoding, done) => called(write, self, chunk, encoding, done);
  if (writev !== undefined) given.writev = (chunks, done) => called(writev, self, chunks, done);
  if (final !== undefined) given.final = done => called(final, self, done);
}

export abstract class Stream extends EventEmitter {
  private $isNeverShown(): void {}

  readonly $given = new Given();
  $r: Reading | null = null;
  $w: Writing | null = null;
  $isConstructed = true;
  $isDestroyed = false;
  $isClosed = false;
  $hasToldOfClose = false;
  $hasToldOfError = false;
  $error: unknown = null;
  $staysHalfOpen = true;
  /** Of a transform that waits to be read from */
  $held: $Done | null = null;
  private afterConstruct: $Done | null = null;

  constructor(
    readonly $tellsOfClose: boolean,
    readonly $destroysItself: boolean,
  ) {
    super();
  }

  abstract $put(chunk: unknown): boolean;
  abstract $end(): void;
  abstract $write(chunk: unknown, encoding: string, done: $Done): void;

  eventNames(): Name[] {
    return check(false), [];
  }

  /** It is not ended by what is piped into it. */
  $lasts(): boolean {
    return false;
  }

  get destroyed(): boolean {
    return this.$isDestroyed;
  }

  get closed(): boolean {
    return this.$isClosed;
  }

  get errored(): Error | null {
    return this.$error as Error | null;
  }

  _destroy(error: unknown, done: $Done): void {
    done(error);
  }

  $note(e: unknown): void {
    if (e && !this.$error) this.$error = e;
  }

  private tellOfError(e: unknown): void {
    if (this.$hasToldOfError) return;
    this.$hasToldOfError = true;
    this.emit("error", e);
  }

  private destroyNow(e: unknown): void {
    let hasRun = false;
    const after: $Done = error => {
      if (hasRun) return;
      hasRun = true;
      this.$note(error);
      this.$isClosed = true;
      $tick(() => {
        if (error) this.tellOfError(error);
        this.$hasToldOfClose = true;
        if (this.$tellsOfClose) this.emit("close");
      });
    };
    try {
      if (this.$given.destroy !== null) this.$given.destroy(e || null, after);
      else this._destroy(e || null, after);
    } catch (thrown) {
      after(thrown);
    }
  }

  destroy(error?: unknown): this {
    if (this.$isDestroyed) return this;
    const w = this.$w;
    if (w !== null && w.isAwaited()) $tick(() => w.failBuffered());
    this.$note(error);
    this.$isDestroyed = true;
    if (this.$isConstructed) this.destroyNow(error);
    else this.afterConstruct = other => this.destroyNow(other ?? error);
    return this;
  }

  $tooLate(): Error {
    return new $CodedError("ERR_STREAM_WRITE_AFTER_END", "write after end");
  }

  $fail(e: unknown, isSync: boolean = false): void {
    if (this.$isDestroyed) return;
    if (this.$destroysItself) return void this.destroy(e);
    if (!e) return;
    this.$note(e);
    if (isSync) $tick(() => this.tellOfError(e));
    else this.tellOfError(e);
  }

  protected $construct(): void {
    if (this.$given.construct === null && !$asMade(this, (it): boolean => $hasMember(it, "_construct"))) return;
    let isCalled = false;
    const after = (e: unknown): void => {
      if (isCalled) return this.$fail(e ?? isRepeated());
      isCalled = true;
      this.$isConstructed = true;
      if (this.$isDestroyed) return this.afterConstruct?.(e);
      if (e) return this.$fail(e, true);
      if (this.$r?.needsReadable === true) this.$r!.maybeReadMore();
      this.$w?.begin();
    };
    const done: $Done = e => $tick(() => after(e));
    this.$isConstructed = false;
    $tick(() => {
      try {
        if (this.$given.construct !== null) this.$given.construct(done);
        else $asMade(this, it => void ($hasMember(it, "_construct") && it._construct(done)));
      } catch (e) {
        done(e);
      }
    });
  }

  $reads(): boolean {
    return this.$r !== null && (this.$w === null || this.$r.isOpen);
  }

  $writes(): boolean {
    return this.$w !== null && (this.$r === null || this.$w.isOpen);
  }

  $hasGivenAll(isStrict: boolean): boolean {
    return this.$reads() && !this.$error && (this.$r!.hasToldOfEnd || (!isStrict && this.$r!.isEnded && this.$r!.length === 0));
  }

  $hasTakenAll(): boolean {
    return this.$writes() && (this.$w!.isFinished || (!this.$error && this.$w!.isEnded && this.$w!.length === 0));
  }

  $isReadable(): boolean | null {
    return this.$r === null ? null : this.$reads() && this.$r.canBeRead() && !this.$hasGivenAll(true);
  }

  $isWritable(): boolean | null {
    return this.$w === null ? null : this.$writes() && this.$w.canBeWritten();
  }

  $isFull(): boolean {
    return this.$w!.isFull();
  }

  $needsDrain(): boolean {
    return this.$w!.needsDrain;
  }

  /** As one that has been given up, unless it is through */
  $abandon(e: unknown): void {
    this.destroy(!e && !this.$isDestroyed && (this.$isReadable() === true || this.$isWritable() === true) ? new $AbortError(undefined) : e);
  }
}

export function $streamIn(given): Stream {
  if (!$isDynamic(given) && !$fits<Stream | null | undefined>(given)) $leaveClosed("This is no stream of the library");
  return given as Stream;
}

class Watcher {
  tell: $Done | null;

  constructor(tell: Own<$Done>) {
    this.tell = tell;
  }

  once(e: unknown): void {
    const { tell } = this;
    this.tell = null;
    tell?.(e);
  }
}

/** What it returns calls it off. */
export function $watchEnd(stream: Stream, readable: boolean | undefined, writable: boolean | undefined, done: Own<$Done>, hearsErrors: boolean = true, signal?: AbortSignal): () => void {
  const reads = readable ?? stream.$reads(), writes = writable ?? stream.$writes(), watcher = new Watcher(done), wasClosed = stream.$isClosed;
  let closes = stream.$destroysItself && stream.$tellsOfClose && !wasClosed && stream.$reads() === reads && stream.$writes() === writes;
  let isTaken = stream.$hasTakenAll(), isGiven = stream.$hasGivenAll(false);
  const onfinish = $listener(() => {
    isTaken = true;
    if (stream.$isDestroyed) closes = false;
    if (closes && (stream.$r?.canBeRead() !== true || reads)) return;
    if (!reads || isGiven) watcher.once(undefined);
  });
  const onend = $listener(() => {
    isGiven = true;
    if (stream.$isDestroyed) closes = false;
    if (closes && (stream.$w?.canBeWritten() !== true || writes)) return;
    if (!writes || isTaken) watcher.once(undefined);
  });
  const onerror = $listener((e?: unknown) => watcher.once(e)), onclosed = (): void => watcher.once(stream.$error || undefined);
  const onclose = $listener(() => {
    if (stream.$error) return watcher.once(stream.$error);
    const isCut = (reads && !isGiven && stream.$reads() && !stream.$hasGivenAll(false)) || (writes && !isTaken && !stream.$hasTakenAll());
    watcher.once(isCut ? $isEarly() : undefined);
  });
  stream.on("end", onend);
  stream.on("finish", onfinish);
  if (hearsErrors) stream.on("error", onerror);
  stream.on("close", onclose);
  if (wasClosed) $tick(() => onclose());
  else if (stream.$hasToldOfError) closes || $tick(onclosed);
  else if (!reads && (!closes || stream.$isReadable() === true) && (isTaken || stream.$isWritable() === false)) $tick(onclosed);
  else if (!writes && (!closes || stream.$isWritable() === true) && (isGiven || stream.$isReadable() === false)) $tick(onclosed);
  const cleanup = (): void => {
    watcher.tell = null;
    stream.removeListener("end", onend);
    stream.removeListener("finish", onfinish);
    stream.removeListener("error", onerror);
    stream.removeListener("close", onclose);
  };
  if (!$mentions("signal") || signal === undefined || wasClosed) return cleanup;
  const first = watcher.tell!;
  const abort = (): void => {
    const last = watcher.tell;
    cleanup();
    last?.(new $AbortError(signal.reason));
  };
  if (signal.aborted) return $tick(abort), cleanup;
  signal.addEventListener("abort", abort, { once: true });
  watcher.tell = e => (signal.removeEventListener("abort", abort), first(e));
  return cleanup;
}

export function addAbortSignal<T>(signal: AbortSignal, stream: T): T {
  const abort = (): void => void stream.destroy(new $AbortError(signal.reason));
  if (signal.aborted) return abort(), stream;
  signal.addEventListener("abort", abort, { once: true });
  $watchEnd(stream, undefined, undefined, () => signal.removeEventListener("abort", abort));
  return stream;
}

class Unpiping {
  hasUnpiped = false;
}

class Reading {
  buffer: unknown[] = [];
  length = 0;
  readonly pipes: Stream[] = [];
  readonly awaited = new Set<Stream>();
  flows: boolean | null = null;
  isPaused: boolean | null = null;
  isOpen = true;
  isEnded = false;
  hasToldOfEnd = false;
  isReading = false;
  isSync = true;
  needsReadable = false;
  hasToldOfReadable = false;
  isListenedTo = false;
  willResume = false;
  readsMore = false;
  hasGiven = false;

  constructor(
    private readonly stream: Readable,
    readonly takesObjects: boolean,
    public most: number,
    public encoding: string | null,
    public decoder: StringDecoder | null,
    private readonly usual: string,
  ) {}

  canBeRead(): boolean {
    return this.isOpen && !this.stream.$isDestroyed && !this.stream.$hasToldOfError && !this.hasToldOfEnd;
  }

  flow(): void {
    while (this.flows === true && this.stream.read() !== null);
  }

  private tellOfReadableNow(): void {
    if (!this.stream.$isDestroyed && !this.stream.$error && (this.length > 0 || this.isEnded)) {
      this.stream.emit("readable");
      this.hasToldOfReadable = false;
    }
    this.needsReadable = this.flows !== true && !this.isEnded && this.length <= this.most;
    this.flow();
  }

  tellOfReadable(): void {
    this.needsReadable = false;
    if (this.hasToldOfReadable) return;
    this.hasToldOfReadable = true;
    $tick(() => this.tellOfReadableNow());
  }

  maybeReadMore(): void {
    if (this.readsMore || this.isReading || !this.stream.$isConstructed) return;
    this.readsMore = true;
    $tick(() => {
      while (!this.isEnded && !this.isReading && (this.length < this.most || (this.flows === true && this.length === 0))) {
        const before = this.length;
        this.stream.read(0);
        if (before === this.length) break;
      }
      this.readsMore = false;
    });
  }

  private add(chunk: unknown, isFirst: boolean): void {
    if (this.flows === true && !this.isSync && this.length === 0 && this.stream.listenerCount("data") > 0) {
      this.awaited.clear();
      this.hasGiven = true;
      this.stream.emit("data", chunk);
    } else {
      this.length += this.takesObjects ? 1 : sizeOf(chunk);
      if (isFirst) this.buffer.unshift(chunk);
      else this.buffer.push(chunk);
      if (this.needsReadable) this.tellOfReadable();
    }
    this.maybeReadMore();
  }

  private reachEnd(): void {
    if (this.isEnded) return;
    const rest = this.decoder?.end() ?? "";
    if (rest !== "") this.buffer.push(rest), (this.length += this.takesObjects ? 1 : rest.length);
    this.isEnded = true;
    if (this.isSync) return this.tellOfReadable();
    this.needsReadable = false;
    this.hasToldOfReadable = true;
    this.tellOfReadableNow();
  }

  private hasRoom(): boolean {
    return !this.isEnded && (this.length < this.most || this.length === 0);
  }

  take(given: unknown, how: string, isFirst: boolean): boolean {
    const { stream } = this;
    let chunk = given, isDecoded = how !== "";
    if (chunk === null) return (this.isReading = false), this.reachEnd(), false;
    if (!this.takesObjects) {
      if (typeof chunk === "string") {
        const encoding = how || this.usual;
        isDecoded = this.encoding === encoding || (isFirst && this.encoding !== null);
        if (this.encoding !== encoding) chunk = isDecoded ? Buffer.from(chunk, encoding).toString(this.encoding!) : Buffer.from(chunk, encoding);
      } else if (chunk !== undefined) {
        try {
          chunk = mustBeChunk(chunk);
        } catch (e) {
          return stream.$fail(e), false;
        }
        isDecoded = false;
      }
      if (chunk === undefined || sizeOf(chunk) === 0) {
        if (!isFirst) (this.isReading = false), this.maybeReadMore();
        return this.hasRoom();
      }
    }
    if (isFirst) {
      if (this.hasToldOfEnd) stream.$fail(new $CodedError("ERR_STREAM_UNSHIFT_AFTER_END_EVENT", "stream.unshift() after end event"));
      else if (stream.$isDestroyed || stream.$error) return false;
      else this.add(chunk, true);
      return this.hasRoom();
    }
    if (this.isEnded) return stream.$fail(new $CodedError("ERR_STREAM_PUSH_AFTER_EOF", "stream.push() after EOF")), false;
    if (stream.$isDestroyed || stream.$error) return false;
    this.isReading = false;
    if (this.decoder !== null && !isDecoded) {
      if (typeof chunk !== "string") chunk = this.decoder.write(chunk as Buffer);
      if (!this.takesObjects && sizeOf(chunk) === 0) return this.maybeReadMore(), this.hasRoom();
    }
    this.add(chunk, false);
    return this.hasRoom();
  }

  decode(encoding: string): void {
    const decoder = new StringDecoder(encoding), text = this.buffer.map(chunk => (typeof chunk === "string" ? chunk : decoder.write(chunk as Buffer))).join("");
    this.decoder = decoder;
    this.encoding = decoder.encoding;
    this.buffer = text === "" ? [] : [text];
    this.length = text.length;
  }

  private howMuch(n: number): int {
    if (n <= 0 || (this.length === 0 && this.isEnded)) return 0;
    if (this.takesObjects) return 1;
    if (n !== n) return (this.flows === true || this.decoder === null) && this.length > 0 ? sizeOf(this.buffer[0]) : this.length;
    return n <= this.length ? Math.trunc(n) : this.isEnded ? this.length : 0;
  }

  private fromBuffer(n: int): unknown {
    if (this.length === 0) return null;
    if (this.takesObjects) return this.buffer.shift();
    const parts: unknown[] = [];
    for (let left = Math.min(n, this.length); left > 0; ) {
      const first = this.buffer[0], size = sizeOf(first);
      if (size <= left) parts.push(this.buffer.shift());
      else if (typeof first === "string") parts.push(first.slice(0, left)), (this.buffer[0] = first.slice(left));
      else parts.push((first as Buffer).subarray(0, left)), (this.buffer[0] = (first as Buffer).subarray(left));
      left -= size;
    }
    return parts.length === 1 ? parts[0] : this.decoder !== null ? parts.map(it => it as string).join("") : Buffer.concat(parts.map(it => it as Buffer));
  }

  private end(): void {
    if (this.hasToldOfEnd) return;
    this.isEnded = true;
    $tick(() => {
      const { stream } = this, w = stream.$w;
      if (stream.$error || stream.$hasToldOfClose || this.hasToldOfEnd || this.length !== 0) return;
      this.hasToldOfEnd = true;
      stream.emit("end");
      if (w !== null && w.canBeWritten() && !stream.$staysHalfOpen) $tick(() => void (w.canBeWritten() && stream.$end()));
      else if (stream.$destroysItself && (w === null || w.isFinished || !w.isOpen)) stream.destroy();
    });
  }

  read(size: number | undefined): unknown {
    const { stream } = this, asked = size === undefined ? NaN : Math.trunc(size);
    if (asked > 2 ** 30 && asked > this.most) $isOutOfRange("size", "<= 1GiB", asked);
    if (asked > this.most) this.most = 2 ** Math.ceil(Math.log2(asked));
    if (asked !== 0) this.hasToldOfReadable = false;
    if (asked === 0 && this.needsReadable && ((this.most !== 0 ? this.length >= this.most : this.length > 0) || this.isEnded)) {
      if (this.length === 0 && this.isEnded) this.end();
      else this.tellOfReadable();
      return null;
    }
    let n = this.howMuch(asked);
    if (n === 0 && this.isEnded) {
      if (this.length === 0) this.end();
      return null;
    }
    if ((this.needsReadable || this.length === 0 || this.length - n < this.most) && !(this.isEnded || this.isReading || stream.$isDestroyed || stream.$error || !stream.$isConstructed)) {
      this.isReading = this.isSync = true;
      if (this.length === 0) this.needsReadable = true;
      try {
        if (stream.$given.read !== null) stream.$given.read(this.most);
        else stream._read(this.most);
      } catch (e) {
        stream.$fail(e);
      }
      this.isSync = false;
      if (!this.isReading) n = this.howMuch(asked);
    }
    const chunk = n > 0 ? this.fromBuffer(n) : null;
    if (chunk === null) this.needsReadable = this.length <= this.most;
    else (this.length -= n), this.awaited.clear();
    if (this.length === 0) {
      if (!this.isEnded) this.needsReadable = true;
      if (asked !== (chunk === null ? 0 : n) && this.isEnded) this.end();
    }
    if (chunk !== null && !stream.$hasToldOfError && !stream.$hasToldOfClose) {
      this.hasGiven = true;
      stream.emit("data", chunk);
    }
    return chunk;
  }

  hear(name: Name): void {
    if (name === "data") {
      this.isListenedTo ||= this.stream.listenerCount("readable") > 0;
      if (this.flows !== false) this.stream.resume();
    } else if (name === "readable" && !this.hasToldOfEnd && !this.isListenedTo) {
      this.isListenedTo = this.needsReadable = true;
      this.flows = this.hasToldOfReadable = false;
      if (this.length > 0) this.tellOfReadable();
      else if (!this.isReading) $tick(() => void this.stream.read(0));
    }
  }

  lookAtListeners(): void {
    $tick(() => {
      this.isListenedTo = this.stream.listenerCount("readable") > 0;
      if (this.willResume && this.isPaused === false) this.flows = true;
      else if (this.stream.listenerCount("data") > 0) this.stream.resume();
      else if (!this.isListenedTo) this.flows = null;
    });
  }

  resume(): void {
    if (this.flows !== true) this.flows = !this.isListenedTo;
    else return void (this.isPaused = false);
    this.isPaused = false;
    if (this.willResume) return;
    this.willResume = true;
    $tick(() => {
      if (!this.isReading) this.stream.read(0);
      this.willResume = false;
      this.stream.emit("resume");
      this.flow();
      if (this.flows === true && !this.isReading) this.stream.read(0);
    });
  }
}

class Pipe {
  private isClean = false;
  private waits = false;
  private readonly unpipe: $Listener;
  private readonly onend: $Listener;
  private readonly ondrain: $Listener;
  private readonly ondata: $Listener;
  private readonly onerror: $Listener;
  private readonly onclose: $Listener;
  private readonly onfinish: $Listener;
  private readonly onunpipe: $Listener;

  constructor(
    private readonly from: Readable,
    private readonly to: Stream,
  ) {
    const r = from.$r!;
    this.unpipe = () => void from.unpipe(to);
    this.onend = () => to.$end();
    this.ondrain = () => void (r.awaited.delete(to), r.awaited.size === 0 && from.listenerCount("data") > 0 && from.resume());
    this.ondata = chunk => void (to.$put(chunk) || this.pause());
    this.onerror = e => this.fail(e);
    this.onclose = () => void (to.removeListener("finish", this.onfinish), from.unpipe(to));
    this.onfinish = () => void (to.removeListener("close", this.onclose), from.unpipe(to));
    this.onunpipe = (which, info) => void (which === from && info instanceof Unpiping && !info.hasUnpiped && ((info.hasUnpiped = true), this.clean()));
  }

  private pause(): void {
    const { from, to } = this;
    if (!this.isClean) {
      if (from.$r!.pipes.includes(to)) from.$r!.awaited.add(to);
      from.pause();
    }
    if (!this.waits) (this.waits = true), to.on("drain", this.ondrain);
  }

  private fail(e: unknown): void {
    const { to } = this;
    this.from.unpipe(to);
    to.removeListener("error", this.onerror);
    if (to.listenerCount("error") > 0) return;
    if (!to.$hasToldOfError) to.$fail(e);
    else to.emit("error", e);
  }

  private clean(): void {
    const { from, to } = this;
    to.removeListener("close", this.onclose).removeListener("finish", this.onfinish);
    if (this.waits) to.removeListener("drain", this.ondrain);
    to.removeListener("error", this.onerror).removeListener("unpipe", this.onunpipe);
    from.removeListener("end", this.onend).removeListener("end", this.unpipe).removeListener("data", this.ondata);
    this.isClean = true;
    if (this.waits && from.$r!.awaited.size > 0 && to.$needsDrain()) this.ondrain();
  }

  begin(ends: boolean): void {
    const { from, to } = this, r = from.$r!, atEnd = ends && !to.$lasts() ? this.onend : this.unpipe;
    r.pipes.push(to);
    if (r.hasToldOfEnd) $tick(() => atEnd());
    else from.once("end", atEnd);
    to.on("unpipe", this.onunpipe);
    from.on("data", this.ondata);
    to.prependListener("error", this.onerror);
    to.once("close", this.onclose);
    to.once("finish", this.onfinish);
    to.emit("pipe", from);
    if (to.$isFull()) this.pause();
    else if (r.flows !== true) from.resume();
  }
}

export function $pipeInto(from: Readable, to: Stream, ends: boolean): void {
  new Pipe(from, to).begin(ends);
}

export class $Sleeper {
  private waiting: Promise<void> | null = null;

  wake(): void {
    const { waiting } = this;
    this.waiting = null;
    waiting?.$accept(undefined);
  }

  fail(e: unknown): void {
    const { waiting } = this;
    this.waiting = null;
    waiting?.$fail(e);
  }

  sleep(): Promise<void> {
    return (this.waiting = new Promise<void>());
  }
}

async function* chunksOf<T>(stream: Readable, destroysOnReturn: boolean): AsyncGenerator<T> {
  const sleeper = new $Sleeper(), next = $listener(() => sleeper.wake());
  let error: unknown = undefined;
  stream.on("readable", next);
  const cleanup = $watchEnd(stream, undefined, false, e => ((error = e ?? null), sleeper.wake()));
  try {
    for (;;) {
      const chunk = stream.$isDestroyed ? null : stream.read();
      if (chunk !== null) yield chunk as T;
      else if (error) throw error;
      else if (error === null) return;
      else await sleeper.sleep();
    }
  } catch (e) {
    error ||= e;
    throw error;
  } finally {
    if ((error || destroysOnReturn) && (error === undefined || stream.$destroysItself)) stream.$abandon(null);
    else stream.off("readable", next), cleanup();
  }
}

async function allOf(it: AsyncGenerator<unknown>, signal: AbortSignal | undefined): Promise<Gc<unknown[]>> {
  const all: Gc<unknown[]> = [];
  for (let step = await it.next(); !step.done; step = await it.next()) {
    if (signal?.aborted === true) throw (await $$closed(it), new $AbortError(signal.reason));
    all.push(step.value);
  }
  return all;
}

/** What stands for it where an `AsyncIterable` is asked for */
export function $chunksAs<T>(stream: Readable): AsyncGenerator<T> {
  return chunksOf<T>(stream, true);
}

class Feeding {
  isReading = false;
  waits = false;

  constructor(readonly made: Readable) {}

  hand(value: unknown): boolean {
    if (value !== null) return this.made.push(value) || (this.isReading = false);
    this.isReading = false;
    throw isNull();
  }

  begin(read: Own<() => void>, close: Own<(e: unknown) => Promise<void>>): Readable {
    this.made.$given.read = () => void (this.isReading || ((this.isReading = true), read()));
    this.made.$given.destroy = (e, done) => void close(e).then(() => $tick(() => done(e)), other => $tick(() => done(other || e)));
    return this.made;
  }
}

async function feedLater<I>(feeding: Feeding, it: I): Promise<void> {
  try {
    for (;;) {
      const step = await it.next();
      if (step.done) return void feeding.made.push(null);
      if (!feeding.hand(step.value)) return;
    }
  } catch (e) {
    feeding.made.destroy(e);
  }
}

async function closeLater<I>(it: I, e: unknown): Promise<void> {
  if ("throw" in it && e != null && (await it.throw(e)).done) return;
  if ("return" in it) await (await it.return()).value;
}

class Listed<S> {
  private at = -1;

  constructor(private readonly all: Own<S>) {}

  $next(): boolean {
    return ++this.at < this.all.length;
  }

  $cur() {
    return this.all[this.at];
  }
}

declare function $mayBeAwaited<V>(): boolean;

function isPromise<T>(item: T): boolean {
  return $mayBeAwaited<T>() && $asMade(item, (it): boolean => $isPromise(it));
}

async function feedAwaited<I>(feeding: Feeding, items: I): Promise<void> {
  try {
    while (items.$next()) {
      const item = items.$cur();
      if (!feeding.hand(isPromise(item) ? await item : item)) return;
    }
    feeding.made.push(null);
  } catch (e) {
    feeding.made.destroy(e);
  }
}

async function feedAfter<I, T>(feeding: Feeding, items: I, first: Own<T>): Promise<void> {
  try {
    if (feeding.hand(await first)) feedAwaited(feeding, items);
  } catch (e) {
    feeding.made.destroy(e);
  }
}

function feedNow<I>(feeding: Feeding, items: I): void {
  if (feeding.waits) return void feedAwaited(feeding, items);
  try {
    while (items.$next()) {
      const item = items.$cur();
      if (isPromise(item)) return (feeding.waits = true), void feedAfter(feeding, items, item);
      if (!feeding.hand(item)) return;
    }
    feeding.made.push(null);
  } catch (e) {
    feeding.made.destroy(e);
  }
}

async function closeNow<T>(items: Generator<T>, e: unknown): Promise<void> {
  if ($$isSentTo(items) && e != null && !items.$staysOpen && !items.$lacksThrow) items.throw(e);
  if (!items.$staysOpen) items.$close(), await undefined;
}

function fed<S>(source: Own<S>, made: Readable): Readable {
  const feeding = new Feeding(made);
  if ("@@asyncIterator" in source) {
    const it = source[Symbol.asyncIterator]();
    return feeding.begin(() => void feedLater(feeding, it), e => closeLater(it, e));
  }
  if ($kindOf(source) === $Kind.List) {
    const list = new Listed<S>(source);
    return feeding.begin(() => feedNow(feeding, list), async () => {});
  }
  const items = $generatorOver<$ItemOf<S>, S>(source);
  return feeding.begin(() => feedNow(feeding, items), e => closeNow(items, e));
}

function whole(source: unknown, made: Readable): Readable {
  made.$given.read = () => void (made.push(source), made.push(null));
  return made;
}

export class Readable extends Stream {
  constructor(options?) {
    if ($isDynamic(options)) $leaveClosed("What is asked of this stream is not known");
    super($setting(options, "emitClose") !== false, $setting(options, "autoDestroy") !== false);
    const isDuplex = this instanceof Duplex, takesObjects = !!$setting(options, "objectMode") || (isDuplex && !!$setting(options, "readableObjectMode")), most = $setting(options, "highWaterMark");
    const mark = most == null && isDuplex ? markFor($setting(options, "readableHighWaterMark"), "readableHighWaterMark", takesObjects) : markFor(most, "highWaterMark", takesObjects);
    const encoding: string | null = $setting(options, "encoding") || null, decoder = encoding === null ? null : new StringDecoder(encoding);
    const plan = isDuplex ? planFor(options, true, this instanceof Transform && mark === 0) : null;
    this.$r = new Reading(this, takesObjects, mark, encoding, decoder, $setting(options, "defaultEncoding") ?? "utf8");
    if (plan !== null) this.$w = new Writing(this, plan);
    if (isDuplex) return;
    const read = $setting(options, "read"), signal = $setting(options, "signal");
    if (read !== undefined) this.$given.read = size => called(read, this, size);
    takeEnds(this.$given, options, this);
    if (signal !== undefined) addAbortSignal(signal, this);
    this.$construct();
  }

  static from<S>(source: Own<S>, options?): Readable {
    if ($isDynamic(source)) $leaveClosed("What this stream is made from is not known");
    if (typeof source === "string" || source instanceof Buffer) return whole(source, options === undefined ? new Readable({ objectMode: true }) : new Readable({ objectMode: true, ...options }));
    return fed(source, options === undefined ? new Readable({ objectMode: true, highWaterMark: 1 }) : new Readable({ objectMode: true, highWaterMark: 1, ...options }));
  }

  static fromWeb(stream, options?): Readable {
    return $readableFromWeb(stream, options);
  }

  static toWeb(stream, options?) {
    return $readableToWeb(stream, options);
  }

  $put(chunk: unknown): boolean {
    return check(false), false;
  }

  $end(): void {}

  $write(chunk: unknown, encoding: string, done: $Done): void {}

  _read(size: number): void {
    throw isMissing("_read()");
  }

  push(chunk: unknown, encoding?: string): boolean {
    return this.$r!.take(chunk, encoding ?? "", false);
  }

  unshift(chunk: unknown, encoding?: string): void {
    this.$r!.take(chunk, encoding ?? "", true);
  }

  read(size?: number): unknown {
    return this.$r!.read(size);
  }

  isPaused(): boolean {
    return this.$r!.isPaused === true || this.$r!.flows === false;
  }

  setEncoding(encoding: string): this {
    this.$r!.decode(encoding);
    return this;
  }

  pipe<T>(to: T, options?): T {
    $pipeInto(this, $streamIn(to), $setting(options, "end") !== false);
    return to;
  }

  unpipe(to?: Stream): this {
    const { pipes } = this.$r!, at = to === undefined ? 0 : pipes.indexOf(to);
    if (pipes.length === 0 || at < 0) return this;
    const gone = pipes.splice(at, to === undefined ? pipes.length : 1);
    if (pipes.length === 0) this.pause();
    for (const each of gone) each.emit("unpipe", this, new Unpiping());
    return this;
  }

  on<F>(name: Name, f: Own<F>): this {
    super.on(name, f);
    this.$r!.hear(name);
    return this;
  }

  addListener<F>(name: Name, f: Own<F>): this {
    super.addListener(name, f);
    this.$r!.hear(name);
    return this;
  }

  removeListener(name: Name, f: Own<unknown>): this {
    super.removeListener(name, f);
    if (name === "readable") this.$r!.lookAtListeners();
    return this;
  }

  off(name: Name, f: Own<unknown>): this {
    super.removeListener(name, f);
    if (name === "readable") this.$r!.lookAtListeners();
    return this;
  }

  removeAllListeners<A>(...given: A): this {
    super.removeAllListeners(...given);
    if (given.length === 0 || given[0] === undefined || given[0] === "readable") this.$r!.lookAtListeners();
    return this;
  }

  resume(): this {
    if (!this.$isDestroyed) this.$r!.resume();
    return this;
  }

  pause(): this {
    const r = this.$r!;
    if (this.$isDestroyed) return this;
    if (r.flows !== false) (r.flows = false), this.emit("pause");
    r.isPaused = true;
    return this;
  }

  [Symbol.asyncIterator](): AsyncGenerator<unknown> {
    return chunksOf<unknown>(this, true);
  }

  iterator(options?): AsyncGenerator<unknown> {
    return chunksOf<unknown>(this, $setting(options, "destroyOnReturn") !== false);
  }

  toArray(options?): Promise<Gc<unknown[]>> {
    if ($isDynamic(options)) $leaveClosed("What is asked of this stream is not known");
    return allOf(this[Symbol.asyncIterator](), $setting(options, "signal"));
  }

  get readable(): boolean {
    return this.$r!.canBeRead();
  }

  get readableDidRead(): boolean {
    return this.$r!.hasGiven;
  }

  get readableAborted(): boolean {
    return this.$r!.isOpen && (this.$isDestroyed || !!this.$error) && !this.$r!.hasToldOfEnd;
  }

  get readableHighWaterMark(): number {
    return this.$r!.most;
  }

  get readableFlowing(): boolean | null {
    return this.$r!.flows;
  }

  get readableLength(): number {
    return this.$r!.length;
  }

  get readableObjectMode(): boolean {
    return this.$r!.takesObjects;
  }

  get readableEncoding(): string | null {
    return this.$r!.encoding;
  }

  get readableEnded(): boolean {
    return this.$r!.hasToldOfEnd;
  }
}

class Waiting {
  constructor(
    readonly chunk: unknown,
    readonly encoding: string,
    readonly done: Callback | null,
  ) {}
}

class Tick {
  count = 1;

  constructor(readonly done: Callback) {}
}

/** What can be wrong with the options is found before anything leads to the stream. */
class Plan {
  constructor(
    readonly takesObjects: boolean,
    readonly most: number,
    readonly decodes: boolean,
    readonly usual: string,
  ) {}
}

class Writing {
  length = 0;
  corked = 0;
  isOpen = true;
  needsDrain = false;
  isEnding = false;
  isEnded = false;
  isFinished = false;
  private readonly buffered: Waiting[] = [];
  private readonly atFinish: Callback[] = [];
  private readonly written: $Done;
  private current: Callback | null = null;
  private currentLength = 0;
  private pending = 0;
  private tick: Tick | null = null;
  private isTickPending = false;
  private isWriting = false;
  private isSync = true;
  private isClearing = false;
  private expectsCallback = false;
  private hasCalledFinal = false;
  private isPrefinished = false;

  readonly takesObjects: boolean;
  readonly most: number;
  private readonly decodes: boolean;
  private usual: string;

  constructor(
    private readonly stream: Stream,
    plan: Plan,
  ) {
    this.takesObjects = plan.takesObjects;
    this.most = plan.most;
    this.decodes = plan.decodes;
    this.usual = plan.usual;
    this.written = e => this.afterCallback(e);
  }

  canBeWritten(): boolean {
    return this.isOpen && !this.isEnding && !this.isEnded && !this.stream.$isDestroyed && !this.stream.$error;
  }

  isFull(): boolean {
    return this.needsDrain && !this.stream.$isDestroyed && !this.isEnding;
  }

  isAwaited(): boolean {
    return this.buffered.length > 0 || this.atFinish.length > 0;
  }

  begin(): void {
    if (!this.isWriting) this.clearBuffer();
    if (this.isEnding) this.finishMaybe(false);
  }

  private tellFinished(e: unknown): void {
    for (const done of this.atFinish.splice(0)) done.run(e);
  }

  failBuffered(): void {
    if (this.isWriting) return;
    for (const { chunk, done } of this.buffered.splice(0)) {
      this.length -= this.takesObjects ? 1 : sizeOf(chunk);
      done?.run(this.stream.$error ?? $isDestroyedFor("write"));
    }
    this.tellFinished(this.stream.$error ?? $isDestroyedFor("end"));
  }

  private needsFinish(): boolean {
    const { stream } = this;
    return this.isEnding && stream.$isConstructed && !stream.$isDestroyed && !this.isFinished && !this.isWriting && !stream.$hasToldOfError && !stream.$hasToldOfClose && !stream.$error && this.buffered.length === 0 && this.length === 0;
  }

  private finish(): void {
    const { stream } = this, r = stream.$r;
    this.pending--;
    this.isFinished = true;
    this.tellFinished(null);
    stream.emit("finish");
    if (stream.$destroysItself && (r === null || r.hasToldOfEnd || !r.isOpen)) stream.destroy();
  }

  private prefinish(): void {
    const { stream } = this;
    if (this.isPrefinished || this.hasCalledFinal) return;
    if (stream.$isDestroyed || !(hasFinal(stream) || stream instanceof Transform)) {
      this.hasCalledFinal = this.isPrefinished = true;
      return void stream.emit("prefinish");
    }
    const after: $Done = e => {
      if (this.isPrefinished) return stream.$fail(e ?? isRepeated());
      this.pending--;
      if (e) {
        this.tellFinished(e);
        stream.$fail(e, this.isSync);
      } else if (this.needsFinish()) {
        this.isPrefinished = true;
        if (stream instanceof Transform && hasFinal(stream)) stream.$flush(null);
        stream.emit("prefinish");
        this.pending++;
        $tick(() => this.finish());
      }
    };
    this.hasCalledFinal = this.isSync = true;
    this.pending++;
    try {
      if (stream.$given.final !== null) stream.$given.final(after);
      else $asMade(stream, it => ($hasMember(it, "_final") ? void it._final(after) : (stream as Transform).$flush(after)));
    } catch (e) {
      after(e);
    }
    this.isSync = false;
  }

  private finishMaybe(isSync: boolean): void {
    if (!this.needsFinish()) return;
    this.prefinish();
    if (this.pending !== 0) return;
    if (isSync) {
      this.pending++;
      $tick(() => (this.needsFinish() ? this.finish() : void this.pending--));
    } else if (this.needsFinish()) {
      this.pending++;
      this.finish();
    }
  }

  private afterWrite(count: int, done: Callback | null): void {
    this.isTickPending = false;
    if (this.needsDrain && !this.isEnding && !this.stream.$isDestroyed && this.length === 0) {
      this.needsDrain = false;
      this.stream.emit("drain");
    }
    for (let left = count; left > 0; left--) this.pending--, done?.run(null);
    if (this.stream.$isDestroyed) this.failBuffered();
    if (this.isEnding) this.finishMaybe(true);
  }

  private afterCallback(e: unknown): void {
    const { stream, isSync, current: done } = this;
    if (!this.expectsCallback) return stream.$fail(isRepeated());
    this.current = null;
    this.isWriting = this.expectsCallback = false;
    this.length -= this.currentLength;
    this.currentLength = 0;
    if (e) {
      const fail = (): void => {
        this.pending--;
        done?.run(e);
        this.failBuffered();
        stream.$fail(e);
      };
      stream.$note(e);
      return isSync ? $tick(fail) : fail();
    }
    if (this.buffered.length > 0) this.clearBuffer();
    if (!isSync) return this.afterWrite(1, done);
    if (done === null) {
      if (!this.isTickPending && ((this.needsDrain && this.length === 0) || stream.$isDestroyed)) return (this.isTickPending = true), $tick(() => this.afterWrite(1, null));
      this.pending--;
      if (this.isEnding) this.finishMaybe(true);
    } else if (this.tick !== null && $sameOfAny(this.tick.done.raw, done.raw)) {
      this.tick.count++;
    } else {
      const tick = (this.tick = new Tick(done));
      this.isTickPending = true;
      $tick(() => ((this.tick = null), this.afterWrite(tick.count, done)));
    }
  }

  private expect(length: int, done: Callback | null): void {
    this.currentLength = length;
    this.current = done;
    this.isWriting = this.isSync = this.expectsCallback = true;
  }

  private writeNow(length: int, chunk: unknown, encoding: string, done: Callback | null): void {
    const { stream } = this;
    this.expect(length, done);
    if (stream.$isDestroyed) this.written($isDestroyedFor("write"));
    else if (stream.$given.write !== null) stream.$given.write(chunk, encoding, this.written);
    else stream.$write(chunk, encoding, this.written);
    this.isSync = false;
  }

  private clearBuffer(): void {
    const { stream } = this;
    if (stream.$isDestroyed || this.isClearing || this.corked > 0 || !stream.$isConstructed || this.buffered.length === 0) return;
    this.isClearing = true;
    if (this.buffered.length > 1 && takesMany(stream)) {
      const all = this.buffered.splice(0), callbacks = all.filter(it => it.done !== null), tell: $Done = e => callbacks.forEach(it => it.done!.run(e));
      this.pending -= all.length - 1;
      this.expect(this.length, callbacks.length === 0 ? null : new Callback(tell, tell, () => {}));
      writeMany(stream, all.map(({ chunk, encoding }): Written => ({ chunk, encoding })), this.written);
      this.isSync = false;
    } else {
      do {
        const { chunk, encoding, done } = this.buffered.shift()!;
        this.writeNow(this.takesObjects ? 1 : sizeOf(chunk), chunk, encoding, done);
      } while (this.buffered.length > 0 && !this.isWriting);
    }
    this.isClearing = false;
  }

  put(given: unknown, how: string, done: Callback | null): boolean | Error {
    const { stream } = this;
    let chunk = given, encoding = how;
    if (chunk === null) throw isNull();
    if (!this.takesObjects) {
      if (encoding === "") encoding = this.usual;
      else if (encoding === "buffer" ? typeof chunk === "string" : !Buffer.isEncoding(encoding)) throw isUnknown(encoding);
      if (typeof chunk !== "string") (chunk = mustBeChunk(chunk)), (encoding = "buffer");
      else if (this.decodes) (chunk = Buffer.from(chunk, encoding)), (encoding = "buffer");
    }
    const e = this.isEnding ? stream.$tooLate() : stream.$isDestroyed ? $isDestroyedFor("write") : null;
    if (e !== null) {
      $tick(() => done?.run(e));
      stream.$fail(e, true);
      return e;
    }
    const length = this.takesObjects ? 1 : sizeOf(chunk);
    this.pending++;
    this.length += length;
    if (this.isWriting || stream.$error || this.corked > 0 || !stream.$isConstructed) this.buffered.push(new Waiting(chunk, encoding, done));
    else this.writeNow(length, chunk, encoding, done);
    const hasRoom = this.length < this.most || this.length === 0;
    if (!hasRoom) this.needsDrain = true;
    return hasRoom && !stream.$isDestroyed && !stream.$error;
  }

  uncork(): void {
    if (this.corked === 0) return;
    this.corked--;
    if (!this.isWriting) this.clearBuffer();
  }

  encode(encoding: string): void {
    if (!Buffer.isEncoding(encoding)) throw isUnknown(encoding.toLowerCase());
    this.usual = encoding.toLowerCase();
  }

  end(last: boolean | Error, done: Callback | null): void {
    const { stream } = this;
    let e: unknown = typeof last === "boolean" ? undefined : last;
    if (this.corked > 0) (this.corked = 1), this.uncork();
    if (e === undefined && !this.isEnding && !stream.$error) {
      this.isEnding = true;
      this.finishMaybe(true);
      this.isEnded = true;
    } else if (e === undefined && this.isFinished) e = new $CodedError("ERR_STREAM_ALREADY_FINISHED", "Cannot call end after a stream was finished");
    else if (e === undefined && stream.$isDestroyed) e = $isDestroyedFor("end");
    const failure = e ?? stream.$error;
    if (done === null) return;
    if (failure) $tick(() => done.run(failure));
    else if (this.isFinished) $tick(() => done.runBare());
    else this.atFinish.push(done);
  }
}

function hasFinal(stream: Stream): boolean {
  return stream.$given.final !== null || $asMade(stream, (it): boolean => $hasMember(it, "_final"));
}

function takesMany(stream: Stream): boolean {
  return stream.$given.writev !== null || $asMade(stream, (it): boolean => $hasMember(it, "_writev"));
}

function writeMany(stream: Stream, all: $Shared<Written[]>, done: $Done): void {
  if (stream.$given.writev !== null) stream.$given.writev(all, done);
  else $asMade(stream, it => void ($hasMember(it, "_writev") && it._writev(all, done)));
}

function writeAsMany(stream: Stream, chunk: unknown, encoding: string, done: $Done): void {
  if (!takesMany(stream)) throw isMissing("_write()");
  writeMany(stream, [{ chunk, encoding }], done);
}

function planFor(options, isDuplex: boolean, isTight: boolean): Plan {
  const takesObjects = !!$setting(options, "objectMode") || (isDuplex && !!$setting(options, "writableObjectMode")), most = $setting(options, "highWaterMark"), other = $setting(options, "writableHighWaterMark");
  const mark = isTight ? other || 0 : most == null && isDuplex ? markFor(other, "writableHighWaterMark", takesObjects) : markFor(most, "highWaterMark", takesObjects);
  const usual: string = $setting(options, "defaultEncoding") ?? "utf8";
  if ($setting(options, "defaultEncoding") !== undefined && !Buffer.isEncoding(usual)) throw isUnknown(usual);
  return new Plan(takesObjects, mark, $setting(options, "decodeStrings") !== false, usual);
}

function put<E, D>(w: Writing, chunk: unknown, encoding: Own<E>, done: Own<D>): boolean {
  return w.put(chunk, $encodingIn(encoding), callbackOf(encoding) ?? callbackOf(done)) === true;
}

function end<C, E, D>(w: Writing, chunk: Own<C>, encoding: Own<E>, done: Own<D>): void {
  const first = callbackOf(chunk);
  if (first !== null) return w.end(true, first);
  w.end(chunk == null || w.put(chunk, $encodingIn(encoding), null), callbackOf(encoding) ?? callbackOf(done));
}

export class Writable extends Stream {
  constructor(options?) {
    if ($isDynamic(options)) $leaveClosed("What is asked of this stream is not known");
    super($setting(options, "emitClose") !== false, $setting(options, "autoDestroy") !== false);
    const signal = $setting(options, "signal");
    this.$w = new Writing(this, planFor(options, false, false));
    takeWriters(this.$given, options, this);
    takeEnds(this.$given, options, this);
    if (signal !== undefined) addAbortSignal(signal, this);
    this.$construct();
  }

  static fromWeb(stream, options?): Writable {
    return $writableFromWeb(stream, options);
  }

  static toWeb(stream) {
    return $writableToWeb(stream);
  }

  $put(chunk: unknown): boolean {
    return this.write(chunk);
  }

  $end(): void {
    this.end();
  }

  $write(chunk: unknown, encoding: string, done: $Done): void {
    this._write(chunk, encoding, done);
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    writeAsMany(this, chunk, encoding, done);
  }

  write<E, D>(chunk: unknown, encoding?: Own<E>, done?: Own<D>): boolean {
    return put(this.$w!, chunk, encoding, done);
  }

  end<C, E, D>(chunk?: Own<C>, encoding?: Own<E>, done?: Own<D>): this {
    end(this.$w!, chunk, encoding, done);
    return this;
  }

  cork(): void {
    this.$w!.corked++;
  }

  uncork(): void {
    this.$w!.uncork();
  }

  setDefaultEncoding(encoding: string): this {
    this.$w!.encode(encoding);
    return this;
  }

  get writable(): boolean {
    return this.$w!.canBeWritten();
  }

  get writableAborted(): boolean {
    return this.$w!.isOpen && (this.$isDestroyed || !!this.$error) && !this.$w!.isFinished;
  }

  get writableFinished(): boolean {
    return this.$w!.isFinished;
  }

  get writableObjectMode(): boolean {
    return this.$w!.takesObjects;
  }

  get writableEnded(): boolean {
    return this.$w!.isEnding;
  }

  get writableNeedDrain(): boolean {
    return this.$w!.isFull();
  }

  get writableHighWaterMark(): number {
    return this.$w!.most;
  }

  get writableCorked(): number {
    return this.$w!.corked;
  }

  get writableLength(): number {
    return this.$w!.length;
  }
}

export class Duplex extends Readable {
  constructor(options?) {
    super(options);
    const r = this.$r!, w = this.$w!, read = $setting(options, "read"), signal = $setting(options, "signal");
    this.$staysHalfOpen = $setting(options, "allowHalfOpen") !== false;
    if ($setting(options, "readable") === false) (r.isOpen = false), (r.isEnded = r.hasToldOfEnd = true);
    if ($setting(options, "writable") === false) (w.isOpen = false), (w.isEnding = w.isEnded = w.isFinished = true);
    if (read !== undefined) this.$given.read = size => called(read, this, size);
    takeWriters(this.$given, options, this);
    takeEnds(this.$given, options, this);
    if (signal !== undefined) addAbortSignal(signal, this);
    this.$construct();
  }

  static from<S>(source: Own<S>): Duplex {
    if ($isDynamic(source)) $leaveClosed("What this stream is made from is not known");
    return $duplexFrom(source);
  }

  static fromWeb(pair, options?): Duplex {
    return $duplexFromWeb(pair, options);
  }

  static toWeb(stream) {
    return { readable: $readableToWeb(stream, undefined), writable: $writableToWeb(stream) };
  }

  get allowHalfOpen(): boolean {
    return this.$staysHalfOpen;
  }

  set allowHalfOpen(is: boolean) {
    this.$staysHalfOpen = is;
  }

  $put(chunk: unknown): boolean {
    return this.write(chunk);
  }

  $end(): void {
    this.end();
  }

  $write(chunk: unknown, encoding: string, done: $Done): void {
    this._write(chunk, encoding, done);
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    writeAsMany(this, chunk, encoding, done);
  }

  write<E, D>(chunk: unknown, encoding?: Own<E>, done?: Own<D>): boolean {
    return put(this.$w!, chunk, encoding, done);
  }

  end<C, E, D>(chunk?: Own<C>, encoding?: Own<E>, done?: Own<D>): this {
    end(this.$w!, chunk, encoding, done);
    return this;
  }

  cork(): void {
    this.$w!.corked++;
  }

  uncork(): void {
    this.$w!.uncork();
  }

  setDefaultEncoding(encoding: string): this {
    this.$w!.encode(encoding);
    return this;
  }

  get writable(): boolean {
    return this.$w!.canBeWritten();
  }

  get writableFinished(): boolean {
    return this.$w!.isFinished;
  }

  get writableObjectMode(): boolean {
    return this.$w!.takesObjects;
  }

  get writableEnded(): boolean {
    return this.$w!.isEnding;
  }

  get writableNeedDrain(): boolean {
    return this.$w!.isFull();
  }

  get writableHighWaterMark(): number {
    return this.$w!.most;
  }

  get writableCorked(): number {
    return this.$w!.corked;
  }

  get writableLength(): number {
    return this.$w!.length;
  }
}

export class Transform extends Duplex {
  constructor(options?) {
    super(options);
    const transform = $setting(options, "transform"), flush = $setting(options, "flush");
    this.$r!.isSync = false;
    if (transform !== undefined) this.$given.transform = (chunk, encoding, done) => called(transform, this, chunk, encoding, done);
    if (flush !== undefined) this.$given.flush = done => called(flush, this, done);
  }

  $flush(done: $Done | null): void {
    const over: TransformCallback = (e, last) => {
      if (e) return done !== null ? done(e) : void this.destroy(e);
      if (last != null) this.push(last);
      this.push(null);
      done?.();
    };
    if (this.$isDestroyed) over(undefined, undefined);
    else if (this.$given.flush !== null) this.$given.flush(over);
    else $asMade(this, it => ($hasMember(it, "_flush") ? void it._flush(over) : over(undefined, undefined)));
  }

  _transform(chunk: unknown, encoding: string, done: TransformCallback): void {
    throw isMissing("_transform()");
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    const r = this.$r!, before = r.length;
    const over: TransformCallback = (e, made) => {
      if (e) return done(e);
      if (made != null) this.push(made);
      if (r.isEnded) $tick(() => done());
      else if (this.$w!.isEnded || before === r.length || r.length < r.most) done();
      else this.$held = done;
    };
    if (this.$given.transform !== null) this.$given.transform(chunk, encoding, over);
    else this._transform(chunk, encoding, over);
  }

  _read(size: number): void {
    const done = this.$held;
    this.$held = null;
    done?.();
  }
}

export class PassThrough extends Transform {
  _transform(chunk: unknown, encoding: string, done: TransformCallback): void {
    done(null, chunk);
  }
}

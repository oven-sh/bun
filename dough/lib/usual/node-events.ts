import { $numberAsked } from "./asked.ts";
import { AbortSignal, EventTarget } from "./abort.ts";
import { $AbortError, $CodedError, $isOutOfRange, $mustBe } from "./coded.ts";
import { $inspected } from "./inspecting.ts";
import { $warn, $warnOf } from "./warnings.ts";

type Name = string | symbol;
type Run = (self: EventEmitter, args: unknown[]) => unknown;

export const errorMonitor = Symbol.for("events.errorMonitor");

const TOO_MANY = "MaxListenersExceededWarning";

class TooMany extends Error {
  constructor(
    message: string,
    public emitter: unknown,
    public type: unknown,
    public count: number,
  ) {
    super(message);
    if ($hasMember(this, "$nameFirst")) this.$nameFirst(TOO_MANY);
    else this.$nameIt(TOO_MANY);
  }

  $isNameless(): void {}

  $eachOwn(visit): void {
    visit("emitter", this.emitter);
    visit("type", this.type);
    visit("count", this.count);
  }
}

class Listener {
  constructor(
    readonly raw: unknown,
    /** What has been given to `once` */
    readonly given: unknown,
    readonly run: Run,
  ) {}

  is(f: unknown): boolean {
    return $sameOfAny(this.raw, f) || $sameOfAny(this.given, f);
  }
}

class Once {
  /** Until it has run */
  wrapper: unknown = undefined;
}

class Listeners {
  constructor(
    readonly all: Listener[],
    public hasWarned: boolean,
  ) {}
}

class UnhandledError extends $CodedError {
  constructor(public context: unknown) {
    super("ERR_UNHANDLED_ERROR", "Unhandled error. (" + $inspected(context) + ")");
  }

  $eachOwn(visit): void {
    visit("context", this.context);
  }
}

declare function $isWrittenOver(name): boolean;

class Unheard {}

/** Of the library */
export type $Listener = (a?: unknown, b?: unknown, none?: Unheard) => void;

function runnerOf<F>(given: F): Run {
  if ($isPartOf<F, $Listener>() && $isPartOf<$Listener, F>()) return (self, args) => void given(args.at(0), args.at(1));
  return $asMade(given, (it): Run => {
    if ($kindOf(it) !== $Kind.Function) $mustBe("listener", "of type function", it);
    return $asMade(it, (held): Run => {
      const f = typeof held === "function" ? held : held.f;
      if ($mentions("captureRejections") || $mentions("rawListeners")) return (self, args) => $calledWith(f, args.at(0), (i: int) => args.at(i), args.length, self);
      return (self, args) => void $calledWith(f, args.at(0), (i: int) => args.at(i), args.length, self);
    });
  });
}

function mustBeListener(f: unknown): void {
  if ($typeof(f) !== "function") $mustBe("listener", "of type function", f);
}

function mustBeCount(n: number, name: string): number {
  if (n !== n || n < 0) $isOutOfRange(name, ">= 0", n);
  return n;
}

function isIndex(name: Name): boolean {
  return typeof name === "string" && $str($toNumber(name) >>> 0) === name && name !== "4294967295";
}

let usualMost: number = 10;

export const captureRejectionSymbol = Symbol.for("nodejs.rejection");

export default class EventEmitter {
  readonly #events = new Map<Name, Listeners>();
  #most: number | undefined = undefined;
  #captures: boolean;
  /** On its way from `once` to `on` */
  #wrapper: unknown = undefined;
  #wrapped: unknown = undefined;

  constructor(options?) {
    this.#captures = options !== undefined && "captureRejections" in options && options.captureRejections === true;
  }

  private $hasMore(): void {}

  get [Symbol.toStringTag](): string {
    return "Object";
  }

  static get defaultMaxListeners(): number {
    return usualMost;
  }

  static set defaultMaxListeners(n: number) {
    usualMost = mustBeCount(n, "defaultMaxListeners");
  }

  static get errorMonitor(): symbol {
    return errorMonitor;
  }

  static once<O>(emitter, name: Name, options?: Own<O>): Promise<Gc<unknown[]>> {
    return once(emitter, name, options);
  }

  static on(emitter: EventEmitter, name: Name, options?): Events {
    return on(emitter, name, options);
  }

  static listenerCount(emitter: EventEmitter, name: Name): int {
    return emitter.listenerCount(name);
  }

  static getEventListeners<E>(emitter: E, name: Name): unknown[] {
    return getEventListeners(emitter, name);
  }

  static getMaxListeners<E>(emitter: E): number {
    return getMaxListeners(emitter);
  }

  static setMaxListeners<A>($setMaxListeners: number = usualMost, ...targets: A): void {
    setMaxListeners($setMaxListeners, ...targets);
  }

  #add(name: Name, raw: unknown, run: Own<Run>, isFirst: boolean): void {
    const given = this.#wrapper !== undefined && $sameOfAny(raw, this.#wrapper) ? this.#wrapped : raw, it = new Listener(raw, given, run);
    this.#wrapper = this.#wrapped = undefined;
    if (!$isWrittenOver("newListener")) check(name !== "newListener");
    else if (this.#events.has("newListener")) this.emit("newListener", name, given);
    const old = this.#events.get(name);
    if (old === undefined) return void this.#events.set(name, new Listeners([it], false));
    const now = new Listeners(isFirst ? [it, ...old.all] : [...old.all, it], old.hasWarned), most = this.#most ?? usualMost;
    this.#events.set(name, now);
    if (most === 0 || now.all.length <= most || now.hasWarned) return;
    now.hasWarned = true;
    const where = now.all.length + " " + String(name) + " listeners added to [" + $nameOfClass(this) + "]. MaxListeners is " + $str(most);
    const message = "Possible EventEmitter memory leak detected. " + where + ". Use emitter.setMaxListeners() to increase limit";
    if ($mentions("process.on")) $warnOf(new TooMany(message, this, name, now.all.length));
    else $warn(TOO_MANY, message);
  }

  #wrap(name: Name, given: unknown, run: Own<Run>): (...args: unknown[]) => unknown {
    const state = new Once();
    const onceWrapper = (...args: unknown[]): unknown => {
      const { wrapper } = state;
      if (wrapper === undefined) return undefined;
      state.wrapper = undefined;
      this.removeListener(name, wrapper);
      return run(this, args);
    };
    this.#wrapper = state.wrapper = onceWrapper;
    this.#wrapped = given;
    return onceWrapper;
  }

  #remove(name: Name, f: unknown): void {
    mustBeListener(f);
    const old = this.#events.get(name), at = old === undefined ? -1 : old.all.findLastIndex(it => it.is(f));
    if (old === undefined || at < 0) return;
    if (old.all.length === 1) this.#events.delete(name);
    else this.#events.set(name, new Listeners(old.all.toSpliced(at, 1), old.hasWarned && old.all.length > 2));
    if (!this.#events.has("removeListener")) return;
    this.emit("removeListener", name, old.all.length === 1 || $sameOfAny(old.all[at].raw, f) ? old.all[at].given : f);
  }

  on<F>(name: Name, f: Own<F>): this {
    this.#add(name, f, runnerOf(f), false);
    return this;
  }

  addListener<F>(name: Name, f: Own<F>): this {
    this.#add(name, f, runnerOf(f), false);
    return this;
  }

  prependListener<F>(name: Name, f: Own<F>): this {
    this.#add(name, f, runnerOf(f), true);
    return this;
  }

  once<F>(name: Name, f: Own<F>): this {
    this.on(name, this.#wrap(name, f, runnerOf(f)));
    return this;
  }

  prependOnceListener<F>(name: Name, f: Own<F>): this {
    this.prependListener(name, this.#wrap(name, f, runnerOf(f)));
    return this;
  }

  off(name: Name, f: Own<unknown>): this {
    this.#remove(name, f);
    return this;
  }

  removeListener(name: Name, f: Own<unknown>): this {
    this.#remove(name, f);
    return this;
  }

  removeAllListeners<A>(...given: A): this {
    const isTold = this.#events.has("removeListener");
    if (given.length === 0) {
      if (isTold) for (const name of this.#names()) if (name !== "removeListener") this.removeAllListeners(name);
      if (isTold) this.removeAllListeners("removeListener");
      this.#events.clear();
      return this;
    }
    const name = given[0] as Name;
    if (!isTold) this.#events.delete(name);
    else for (const it of this.#events.get(name)?.all.toReversed() ?? []) this.removeListener(name, it.raw);
    return this;
  }

  /** `Symbol.for("nodejs.rejection")` */
  "@@@2u_33_36_w_32_33_2s_2t_2y_37_1a_36_2t_2y_2t_2r_38_2x_33_32"(reason: unknown, name: Name, ...args: unknown[]): void {
    try {
      this.#captures = false;
      this.emit("error", reason);
    } finally {
      this.#captures = true;
    }
  }

  #watch(result: unknown, name: Name, args: Gc<unknown[]>): void {
    $asMade(result, it => {
      if ($isPromise(it)) it.catch((reason: unknown) => process.nextTick(() => this[Symbol.$2u_33_36_w_32_33_2s_2t_2y_37_1a_36_2t_2y_2t_2r_38_2x_33_32](reason, name, ...args)));
    });
  }

  emit(name: Name, ...args: unknown[]): boolean {
    const isError = name === "error";
    if (isError) for (const it of this.#events.get(errorMonitor)?.all ?? []) it.run(this, args);
    const found = this.#events.get(name);
    if (found === undefined && isError) throw args.at(0) instanceof Error ? args[0] : new UnhandledError(args.at(0));
    if (found === undefined) return false;
    for (const it of found.all) {
      const result = it.run(this, args);
      if ($mentions("captureRejections") && this.#captures && !isError) this.#watch(result, name, args.slice());
    }
    return true;
  }

  listeners(name: Name): unknown[] {
    return this.#events.get(name)?.all.map(it => it.given) ?? [];
  }

  rawListeners(name: Name): unknown[] {
    if ($mentions("listener") && $mentions("once")) $leaveClosed("A wrapper tells what it wraps");
    return this.#events.get(name)?.all.map(it => it.raw) ?? [];
  }

  listenerCount(name: Name, f?: Own<unknown>): int {
    const found = this.#events.get(name);
    return found === undefined ? 0 : f == null ? found.all.length : found.all.filter(it => it.is(f)).length;
  }

  #names(): Name[] {
    const all = [...this.#events.keys()], numbers = all.filter(isIndex).sort((a, b) => $toNumber(a as string) - $toNumber(b as string));
    return [...numbers, ...all.filter(name => typeof name === "string" && !isIndex(name)), ...all.filter(name => typeof name !== "string")];
  }

  eventNames(): Name[] {
    return this.#names();
  }

  setMaxListeners($setMaxListeners: number): this {
    this.#most = mustBeCount($setMaxListeners, "setMaxListeners");
    return this;
  }

  getMaxListeners(): number {
    return this.#most ?? usualMost;
  }

  $most(): number {
    return this.#most ?? usualMost;
  }
}

export { EventEmitter };

export function listenerCount<E>(emitter: E, name: Name): int {
  return emitter instanceof EventTarget ? emitter.$heardBy($textOf(name)).length : emitter.listenerCount(name);
}

export function getEventListeners<E>(emitter: E, name: Name): unknown[] {
  return emitter instanceof EventTarget ? emitter.$heardBy($textOf(name)) : emitter.listeners(name);
}

export function getMaxListeners<E>(emitter: E): number {
  return emitter instanceof EventTarget ? (emitter.$mostListeners ?? usualMost) : emitter.$most();
}

export function setMaxListeners<A>($setMaxListeners: number = usualMost, ...targets: A): void {
  mustBeCount($setMaxListeners, "setMaxListeners");
  if (targets.length === 0) usualMost = $setMaxListeners;
  for (const it of targets) {
    if (it instanceof EventTarget) it.$mostListeners = $setMaxListeners;
    else it.setMaxListeners($setMaxListeners);
  }
}

function signalIn(options): AbortSignal | undefined {
  return options !== undefined && "signal" in options ? options.signal : undefined;
}

class Expected {
  readonly promise = new Promise<Gc<unknown[]>>();
  /** What takes the listeners away: for the event, for errors, for the signal */
  readonly undo: (() => void)[] = [];

  leave(first: int, second: int): void {
    this.undo[first]();
    this.undo[second]();
  }

  hear(signal: AbortSignal | undefined): Promise<Gc<unknown[]>> {
    const abortListener = (): void => (this.leave(0, 1), this.promise.$fail(new $AbortError(signal!.reason)));
    this.undo.push(() => signal?.removeEventListener("abort", abortListener));
    signal?.addEventListener("abort", abortListener, { once: true });
    return this.promise;
  }
}

function fromEmitter(emitter: EventEmitter, name: Name, signal: AbortSignal | undefined): Promise<Gc<unknown[]>> {
  const it = new Expected();
  const resolver = (...args: unknown[]): void => (it.leave(1, 2), it.promise.$accept(args.slice()));
  const errorListener = (reason: unknown): void => (it.leave(0, 2), it.promise.$fail(reason));
  it.undo.push(() => void emitter.removeListener(name, resolver), () => void emitter.removeListener("error", errorListener));
  emitter.once(name, resolver);
  if (name !== "error") emitter.once("error", errorListener);
  return it.hear(signal);
}

function fromTarget(target: EventTarget, name: string, signal: AbortSignal | undefined): Promise<Gc<unknown[]>> {
  const it = new Expected();
  const resolver = (event: unknown): void => (it.leave(1, 2), it.promise.$accept([event]));
  it.undo.push(() => target.removeEventListener(name, resolver), () => {});
  target.addEventListener(name, resolver, { once: true });
  return it.hear(signal);
}

export async function once<E, O>(emitter: E, name: Name, options?: Own<O>): Promise<Gc<unknown[]>> {
  const signal = signalIn(options);
  if (signal?.aborted === true) throw new $AbortError(signal.reason);
  return emitter instanceof EventTarget ? fromTarget(emitter, name as string, signal) : fromEmitter(emitter as EventEmitter, name, signal);
}

type Step = $Placed<{ value: unknown; done: boolean }>;

class Events {
  private readonly events: Gc<unknown[]>[] = [];
  private readonly waiting: Promise<Step>[] = [];
  private readonly undo: (() => void)[] = [];
  private failure: unknown = null;
  private isOver = false;

  constructor(emitter: EventEmitter, name: Name, signal: AbortSignal | undefined, closers: Name[]) {
    const listen = (to: Name, f: (...args: unknown[]) => void): void => void (this.undo.push(() => void emitter.removeListener(to, f)), emitter.on(to, f));
    listen(name, (...args) => this.take(args.slice()));
    if (name !== "error") listen("error", (...args) => this.fail(args.at(0)));
    for (const closer of closers) listen(closer, () => this.close());
    if (signal === undefined) return;
    const abortListener = (): void => this.fail(new $AbortError(signal.reason));
    this.undo.push(() => signal.removeEventListener("abort", abortListener));
    signal.addEventListener("abort", abortListener, { once: true });
  }

  private take(args: Gc<unknown[]>): void {
    const first = this.waiting.shift();
    if (first === undefined) this.events.push(args);
    else first.$accept({ value: args, done: false });
  }

  private fail(reason: unknown): void {
    const first = this.waiting.shift();
    if (first === undefined) this.failure = reason;
    else first.$fail(reason);
    this.close();
  }

  private close(): void {
    for (const each of this.undo.splice(0).reverse()) each();
    this.isOver = true;
    for (const each of this.waiting.splice(0)) each.$accept({ value: undefined, done: true });
  }

  next(): Promise<Step> {
    const promise = new Promise<Step>(), first = this.events.shift(), { failure } = this;
    if (first !== undefined) promise.$accept({ value: first, done: false });
    else if (failure) (this.failure = null), promise.$fail(failure);
    else if (this.isOver) promise.$accept({ value: undefined, done: true });
    else this.waiting.push(promise);
    return promise;
  }

  return(): Promise<Step> {
    const promise = new Promise<Step>();
    this.close();
    promise.$accept({ value: undefined, done: true });
    return promise;
  }

  [Symbol.asyncIterator](): Events {
    return this;
  }
}

export function on(emitter: EventEmitter, name: Name, options?): Events {
  const signal = signalIn(options);
  if ($isUntyped() && !$mentions("highWaterMark") && !$mentions("highWatermark")) check(options === undefined || !("highWaterMark" in options || "highWatermark" in options));
  else if (options !== undefined && ("highWaterMark" in options || "highWatermark" in options)) $refuse("This option is not supported");
  if (signal?.aborted === true) throw new $AbortError(signal.reason);
  return new Events(emitter, name, signal, options !== undefined && "close" in options ? [...options.close] : []);
}

export function addAbortListener<F extends Copy>(signal: AbortSignal, listener: F) {
  if (signal.aborted) queueMicrotask(() => void $calledWith(listener, $vague(undefined), (i: int) => undefined, 1));
  else signal.addEventListener("abort", listener, { once: true });
  return { "@@dispose": (): void => signal.removeEventListener("abort", listener) };
}

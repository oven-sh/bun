import { $mustBe } from "./coded.ts";

type Name = string | symbol;

function throwLater(e: unknown): void {
  process.nextTick(() => {
    throw e;
  });
}

class Subscriber {
  constructor(
    readonly raw: unknown,
    readonly run: (data: unknown, name: Name) => void,
  ) {}
}

class Bound {
  constructor(
    readonly store: unknown,
    readonly run: (data: unknown, next: () => void) => void,
  ) {}
}

class Held<T> {
  readonly all: T[] = [];
}

function called<A>(f, self, ...args: A) {
  return $calledLoosely(f, args, self);
}

function transformed(transform, data: unknown): unknown {
  try {
    return called(transform, undefined, data);
  } catch (e) {
    return throwLater(e);
  }
}

function mustBeCallable(f): void {
  if ($kindOf(f) !== $Kind.Function) $asMade(f, it => void ($kindOf(it) === $Kind.Function || $mustBe("subscription", "of type function", f)));
}

const channels = new Map<Name, Channel>(), OF_BUN = "net.server. net.client. http.client. http.server. http2. console. udp.socket quic. child_process undici: worker_threads node.test: module. process.".split(" ");

/** Nothing is published there. */
function mustBeOwn(name: Name): void {
  check(typeof name !== "string" || !OF_BUN.some(it => name.replace("tracing:", "").startsWith(it)));
}

export class Channel {
  #subscribers: $Shared<Subscriber[]> = [];
  #stores: $Shared<Bound[]> = [];

  constructor(readonly name: Name) {
    channels.set(name, this);
  }

  private $hasMore(): void {}

  $calledAs(): string {
    return this.hasSubscribers ? "ActiveChannel" : "Channel";
  }

  $add(it: Subscriber): void {
    mustBeOwn(this.name);
    this.#subscribers = [...this.#subscribers, it];
  }

  subscribe<F extends Copy>(listener: F): void {
    mustBeCallable(listener);
    this.$add(new Subscriber(listener, (data, name) => void called(listener, undefined, data, name)));
  }

  unsubscribe(listener: Own<unknown>): boolean {
    const at = this.#subscribers.findIndex(it => $sameOfAny(it.raw, listener));
    if (at >= 0) this.#subscribers = this.#subscribers.toSpliced(at, 1);
    return at >= 0;
  }

  bindStore<S extends Copy, F extends Copy>(store: S, transform?: F): void {
    mustBeOwn(this.name);
    const made = new Bound(store, (data, next) => void store.run(transform == null ? data : transformed(transform, data), next)), at = this.#stores.findIndex(it => $sameOfAny(it.store, store));
    this.#stores = at < 0 ? [...this.#stores, made] : this.#stores.with(at, made);
  }

  unbindStore(store: Own<unknown>): boolean {
    const before = this.#stores.length;
    this.#stores = this.#stores.filter(it => !$sameOfAny(it.store, store));
    return this.#stores.length < before;
  }

  get hasSubscribers(): boolean {
    return this.#subscribers.length > 0 || this.#stores.length > 0;
  }

  publish(data?: Own<unknown>): void {
    for (const it of this.#subscribers) {
      try {
        it.run(data, this.name);
      } catch (e) {
        throwLater(e);
      }
    }
  }

  #within(stores: $Shared<Bound[]>, count: int, data: unknown, run: () => void): void {
    if (count > 0) return stores[count - 1].run(data, () => this.#within(stores, count - 1, data, run));
    this.publish(data);
    run();
  }

  $around<T extends Copy>(data: unknown, run: () => T): T {
    const result = new Held<T>();
    this.#within(this.#stores, this.#stores.length, data, () => void result.all.push(run()));
    return result.all[0];
  }

  runStores<A>(data: Own<unknown>, f, self?, ...args: A) {
    return this.$around(data, () => $calledLoosely(f, args, self));
  }
}

export function channel(name: Name): Channel {
  return channels.get(name) ?? new Channel(name);
}

export function hasSubscribers(name: Name): boolean {
  return channels.get(name)?.hasSubscribers ?? false;
}

export function subscribe<F extends Copy>(name: Name, listener: F): void {
  channel(name).subscribe(listener);
}

export function unsubscribe(name: Name, listener: Own<unknown>): boolean {
  return channel(name).unsubscribe(listener);
}

function orEmpty(context) {
  if (!$isDynamic(context)) return context;
  return context === undefined ? $vague(new $Record<unknown>()) : context;
}

function note(context, name, value): void {
  if ($isDynamic(context)) $vague(context)[name] = value;
  else if ($hasMember(context, name)) context[name] = value;
  else if ($isUntyped()) $leaveUntyped("This adds a property to the context");
  else if (name === "error") context.error = value;
  else context.result = value;
}

function stage(from, name): Channel {
  return typeof from === "string" ? channel(`tracing:${from}:${name}`) : from[name];
}

function leave(from: Channel, listeners, name): boolean {
  return !(name in listeners && listeners[name]) || from.unsubscribe(listeners[name]);
}

export class TracingChannel<S = unknown, C = S> {
  constructor(
    readonly start: Channel,
    readonly end: Channel,
    readonly asyncStart: Channel,
    readonly asyncEnd: Channel,
    readonly error: Channel,
  ) {}

  private $hasMore(): void {}

  get hasSubscribers(): boolean {
    return [this.start, this.end, this.asyncStart, this.asyncEnd, this.error].some(it => it.hasSubscribers);
  }

  #hear<F extends Copy>(to: Channel, listener: F): void {
    mustBeCallable(listener);
    to.$add(new Subscriber(listener, (data, name) => void called(listener, undefined, data as $Shared<C>, name)));
  }

  #join(to: Channel, listeners, name): void {
    if (name in listeners && listeners[name]) this.#hear(to, listeners[name]);
  }

  subscribe(listeners): void {
    this.#join(this.start, listeners, "start");
    this.#join(this.end, listeners, "end");
    this.#join(this.asyncStart, listeners, "asyncStart");
    this.#join(this.asyncEnd, listeners, "asyncEnd");
    this.#join(this.error, listeners, "error");
  }

  unsubscribe(listeners): boolean {
    return ![leave(this.start, listeners, "start"), leave(this.end, listeners, "end"), leave(this.asyncStart, listeners, "asyncStart"), leave(this.asyncEnd, listeners, "asyncEnd"), leave(this.error, listeners, "error")].includes(false);
  }

  #fail(context: $Shared<C>, e: unknown): void {
    note(context, "error", e);
    this.error.publish(context);
  }

  #trace(context: $Shared<C>, run) {
    return this.start.$around(context, () => {
      try {
        return run();
      } catch (e) {
        this.#fail(context, e);
        throw e;
      } finally {
        this.end.publish(context);
      }
    });
  }

  #tell(context: $Shared<C>): void {
    this.asyncStart.publish(context);
    this.asyncEnd.publish(context);
  }

  #follow<T>(made: Promise<T>, context: $Shared<C>): Promise<T> {
    const p = new Promise<T>();
    made.$wake(() => {
      if (made.$hasFailed()) this.#fail(context, made.$reason());
      else note(context, "result", made.$again());
      this.#tell(context);
      p.$copy(made);
    });
    return p;
  }

  traceSync<A>(f, given?: $Shared<C>, self?, ...args: A) {
    if (!$isDynamic(given) && given === undefined) $leaveClosed("This is there for programs without types");
    if (!this.hasSubscribers) return $calledLoosely(f, args, self);
    const context = orEmpty(given);
    return this.#trace(context, () => {
      const result = $calledLoosely(f, args, self);
      note(context, "result", result);
      return result;
    });
  }

  tracePromise<A>(f, given?: $Shared<C>, self?, ...args: A) {
    if (!$isDynamic(given) && given === undefined) $leaveClosed("This is there for programs without types");
    if (!this.hasSubscribers) return $calledLoosely(f, args, self);
    const context = orEmpty(given);
    return this.#trace(context, () => {
      const made = $calledLoosely(f, args, self);
      check(made instanceof Promise && $nameOfClass(made) === "Promise");
      return this.#follow(made, context);
    });
  }
}

export function tracingChannel<S = unknown, C = S>(from): TracingChannel<S, C> {
  if ($isDynamic(from)) $leaveClosed("This is there for programs without types");
  return new TracingChannel<S, C>(stage(from, "start"), stage(from, "end"), stage(from, "asyncStart"), stage(from, "asyncEnd"), stage(from, "error"));
}

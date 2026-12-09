export type PromiseFulfilledResult<T> = $Placed<{ status: "fulfilled"; value: T }>;
export type PromiseWithResolvers<T> = $Placed<{ resolve: (value: $Given<T>) => void; reject: (reason?: unknown) => void; promise: Promise<T> }>;
export type PromiseRejectedResult = $Placed<{ status: "rejected"; reason: unknown }>;
export type PromiseSettledResult<T> = PromiseFulfilledResult<T> | PromiseRejectedResult;
type Outcomes<A> = $Placed<PromiseSettledResult<Awaited<$EachOf<A>>>[]>;

export abstract class Promise$more<T> {
  static resolve$0(): Promise<undefined> {
    return $resolved(undefined);
  }

  static resolve<U>(value: Own<U>): Promise<Awaited<U>> {
    return $asPromise(value);
  }

  static reject<U = never>(reason?: unknown): Promise<U> {
    const p = new Promise<U>();
    p.$fail(reason);
    return p;
  }

  static withResolvers<U = unknown>(): PromiseWithResolvers<U> {
    const promise = new Promise<U>();
    return { resolve: (value: $Given<U>) => void (promise.isBound || $settle(promise, value)), reject: (reason?: unknown) => void (promise.isBound || promise.$fail(reason)), promise };
  }

  static try<U>(run: (...args: unknown[]) => U, ...args: unknown[]): Promise<Awaited<U>> {
    return Promise.try(() => run(...args));
  }

  static try$1<U>(run: () => U): Promise<Awaited<U>> {
    try {
      return $asPromise(run());
    } catch (e) {
      return Promise.reject<Awaited<U>>(e);
    }
  }

  static all<A>(items: A): Promise<$EachAwaited<A>> {
    const p = new Promise<$EachAwaited<A>>(), all = $promisesOf(items);
    afterAll(all, () => ($isTuple(all) ? p.$accept($resultsOf(all)) : p.$accept(listed<$EachAwaited<A>>(all))), p);
    return p;
  }

  static allSettled<A>(items: A): Promise<Outcomes<A>> {
    const p = new Promise<Outcomes<A>>(), all = listOf(items);
    afterAll(all, () => p.$accept(all.map(each => each.$outcome())), null);
    return p;
  }

  static race<A>(items: A): Promise<Awaited<$EachOf<A>>> {
    const p = new Promise<Awaited<$EachOf<A>>>();
    for (const each of listOf(items)) each.$wake(() => p.$copy(each));
    return p;
  }

  static any<A>(items: A): Promise<Awaited<$EachOf<A>>> {
    const p = new Promise<Awaited<$EachOf<A>>>(), all = listOf(items);
    let left = all.length;
    const fail = (): void => p.$fail($allRejected(all.map(each => each.$reason())));
    if (left === 0) fail();
    for (const each of all) each.$wake(() => (!each.$hasFailed() ? p.$copy(each) : --left === 0 ? fail() : undefined));
    return p;
  }

  /** What the constructor does */
  $begin(start: (resolve: (value: Own<T>) => void, reject: (reason?: unknown) => void) => void): void {
    try {
      if ($isUntyped()) start((value: Own<T>) => void (this.isBound || $settle(this, value)), (reason?: unknown) => void (this.isBound || this.$fail(reason)));
      else start(value => void (this.isBound || $settle(this, value)), (reason?: unknown) => void (this.isBound || this.$fail(reason)));
    } catch (e) {
      if (!this.isBound) this.$fail(e);
    }
  }

  then$0(): Promise<T> {
    const p = new Promise<T>();
    this.$wake(() => p.$copy(this));
    return p;
  }

  then$1<A>(use: (value: T) => A): Promise<Awaited<A>> {
    const p = new Promise<Awaited<A>>();
    this.$wake(() => (this.$hasFailed() ? p.$fail(this.$reason()) : p.$settleBy(() => use(this.$again()))));
    return p;
  }

  then<A, B>(use: (value: T) => A, mend: (reason: unknown) => B): Promise<Awaited<A | B>> {
    const p = new Promise<Awaited<A | B>>();
    this.$wake(() => (this.$hasFailed() ? p.$settleBy(() => mend(this.$reason())) : p.$settleBy(() => use(this.$again()))));
    return p;
  }

  catch<B>(mend: (reason: unknown) => B): Promise<T | Awaited<B>> {
    const p = new Promise<T | Awaited<B>>();
    this.$wake(() => (this.$hasFailed() ? p.$settleBy(() => mend(this.$reason())) : p.$copy(this)));
    return p;
  }

  finally<A>(run: () => A): Promise<T> {
    return this.$finally(run);
  }

  $finally<A>(run: () => A): Promise<T> {
    const p = new Promise<T>();
    this.$wake(() => {
      try {
        const result = run();
        if (!holdsUp(result)) return p.$copy(this);
        const other = $asPromise(result);
        other.$wake(() => (other.$hasFailed() ? p.$fail(other.$reason()) : p.$copy(this)));
      } catch (e) {
        p.$fail(e);
      }
    });
    return p;
  }

  $again(): T {
    $mustBeShared<T>();
    return this.$result();
  }

  $toAwait(): Promise<T> {
    if (!this.$isHeir()) return this;
    const p = new Promise<T>();
    p.$follow(this);
    return p;
  }

  $follow<U>(other: Promise<U>): void {
    if (this.settled) return;
    if ($isSameObject(other, this)) return this.$fail(new TypeError("Cannot resolve a promise with itself"));
    this.isBound = true;
    $later(() => other.$wake(() => this.$copy(other)));
  }

  $followAny(other: Promise<unknown>): void {
    if (this.settled) return;
    if ($isSamePromise(other, this)) return this.$fail(new TypeError("Cannot resolve a promise with itself"));
    this.isBound = true;
    $later(() => other.$wake(() => this.$copyAny(other)));
  }

  $copyAny(other: Promise<unknown>): void {
    if (other.$hasFailed()) this.$fail(other.$reason());
    else if (looksAgain()) $settle(this, other.$again());
    else this.$accept(other.$again() as T);
  }

  /** With types, `then` is not a value. */
  $adopt(thenable: unknown, then: unknown): void {
    this.isBound = true;
    $later(() => {
      let isDone = false;
      const fail = (reason?: unknown): void => void (isDone || ((isDone = true), this.$fail(reason)));
      try {
        const settle = (value?: unknown): void => void (isDone || ((isDone = true), (this.isBound = false), $settle(this, value)));
        if ($isUntyped()) $call2(then, thenable, settle, fail);
        else if ($isGuest()) then.call(thenable, settle, fail);
        else thenable.then(settle, fail);
      } catch (e) {
        fail(e);
      }
    });
  }

  $copy<U>(other: Promise<U>): void {
    if (other.$hasFailed()) this.$fail(other.$reason());
    else if (looksAgain()) $settle(this, other.$again());
    else this.$accept(other.$again());
  }

  $settleBy(run): void {
    try {
      $settle(this, run());
    } catch (e) {
      this.$fail(e);
    }
  }

  $outcome(): PromiseSettledResult<T> {
    if (this.$hasFailed()) return { status: "rejected", reason: this.$reason() };
    return { status: "fulfilled", value: this.$again() };
  }
}

/** What stands for a promise of another type */
export class $Widened<To, From> extends Promise<To> {
  constructor(private readonly inner: Promise<From>) {
    super();
  }

  $asPlain(): Promise<To> {
    return this;
  }

  $wake(step: Own<$Step>): void {
    this.inner.$wake(step);
  }

  $isSettled(): boolean {
    return this.inner.$isSettled();
  }

  $isHeir(): boolean {
    return this.inner.$isHeir();
  }

  $face(): unknown {
    return this.inner.$face();
  }

  $hasFailed(): boolean {
    return this.inner.$hasFailed();
  }

  $reason(): unknown {
    return this.inner.$reason();
  }

  $result(): To {
    return this.inner.$again() as To;
  }
}

function isAwaitable<V>(value: V): boolean {
  if (!$mayBeAwaited<V>()) return false;
  return $asMade(value, (it): boolean => ($kindOf(it) === $Kind.Foreign ? $isThenable(it) : $isPromise(it) || hasThen(it)), "Promise Record $hasThen then", (): boolean => false);
}

/** A value that is passed on is asked for `then` once more. */
function looksAgain(): boolean {
  return $isGuest() || $mentions("Proxy()") || $mentions("'then'");
}

/** `finally` calls the `then` of anything else at once. */
function holdsUp<V>(value: V): boolean {
  if (!$mayBeAwaited<V>()) return false;
  return $asMade(value, (it): boolean => {
    if ($kindOf(it) === $Kind.Foreign ? $isPlainPromise(it) : $isPromise(it)) return true;
    check($hasMember(it, "$traps") ? typeof $getThrough(it, "then") !== "function" : !isAwaitable(it));
    return false;
  }, "Promise", (): boolean => (check(!isAwaitable(value)), false));
}

function hasThen<V>(it: V): boolean {
  if ($kindOf(it) === $Kind.Record) return $typeof($hasMember(it, "$shape") ? it.$get("then") : it.$own("then")) === "function";
  if ($hasMember(it, "$hasThen")) return it.$hasThen();
  return $kindOf(it) === $Kind.Object && $hasMember(it, "then") ? $typeof(it.then) === "function" : "then" in it;
}

export function $isSamePromise<A, B>(a: A, b: B): boolean {
  return isSameWord(a.$face(), b.$face());
}

function settleWithAny<T>(p: Promise<T>, value: unknown): void {
  if (!isAwaitable(value)) return p.$accept(value as T);
  $asMade(value, it => {
    if ($hasMember(it, "$asPlain")) p.$followAny(it.$asPlain());
    else if ($isPromise(it)) p.$followAny(it);
    else if ($mentions("then()")) p.$adopt(it, undefined);
    else check(false);
  });
}

function settleWithOther<T, V>(p: Promise<T>, it: Own<V>): void {
  if ($hasMember(it, "$traps") || ($isUntyped() && $mentions("'then'") && $kindOf(it) !== $Kind.Primitive && !$isPromise(it))) {
    let then: unknown;
    try {
      then = $hasMember(it, "$traps") ? $getThrough(it, "then") : $vague(it).then;
    } catch (e) {
      return p.$fail(e);
    }
    return typeof then === "function" ? p.$adopt(it, then) : p.$accept(it);
  }
  if ($isUntyped() && ($hasMember(it, "$shape") || $kindOf(it) === $Kind.Function || $isPromise(it))) settleByThen(p, it);
  else if (!hasThen(it)) p.$accept(it);
  else if ($isUntyped()) p.$adopt(it, $vague(it).then);
  else if (!$isGuest() && $mentions("then()")) p.$adopt(it, undefined);
  else check(false);
}

function settleByThen<T>(p: Promise<T>, it: unknown): void {
  let then: unknown;
  try {
    then = it.then;
  } catch (e) {
    return p.$fail(e);
  }
  if (typeof then === "function") p.$adopt(it, then);
  else p.$accept(it as T);
}

export function $settle<T, V>(p: Promise<T>, value: Own<V>): void {
  if (!$mayBeAwaited<V>()) return p.$accept(value);
  if (!$isGuest() && $isPartOf<unknown, V>() && !$isPartOf<unknown, T>()) return settleWithAny(p, value);
  $asMade(value, it => {
    if ($kindOf(it) === $Kind.Foreign) $settleByJs(p, it);
    else if ($isPromise(it) && !($mentions("%heirs") && $isOddPromise(it))) p.$follow(it);
    else settleWithOther(p, it);
  }, $isPartOf<unknown, T>() && !$mentions("'then'") ? "Promise Record Function $hasThen then" : "all", () => p.$accept(value));
}

export function $asPromise<V>(value: Own<V>): Promise<Awaited<V>> {
  if (!$mayBeAwaited<V>()) return $resolved(value);
  return $asMade(value, (it): Promise<Awaited<V>> => {
    if ($kindOf(it) === $Kind.Foreign) return $promiseByJs(it);
    if ($mentions("node:bun/shell") && $isPromise(it) && it.$isHeir()) return it.$toAwait();
    if ($hasMember(it, "$asPlain")) return it.$asPlain();
    if ($isPromise(it) && !($mentions("%heirs") && $isOddPromise(it) && it !== ofItsRealm && $vague(it).constructor !== $promiseMaker())) return it;
    const p = new Promise<Awaited<V>>();
    settleWithOther(p, it);
    return p;
  }, $mentions("'then'") ? "all" : "Promise Record Function $asPlain $hasThen then", (): Promise<Awaited<V>> => $resolved(value));
}

declare function $mayBeAwaited<V>(): boolean;

function listOf<A>(items: A): Promise<Awaited<$EachOf<A>>>[] {
  const all: Promise<Awaited<$EachOf<A>>>[] = [];
  try {
    for (const each of items) all.push($asPromise(each));
  } catch {
    check(false);
  }
  return all;
}

function $promisesOf<A>(items: A) {
  if ($isTuple(items)) return items.map(each => $asPromise(each));
  return shared(listOf(items));
}

function shared<T>(all: Own<T[]>): Gc<T[]> {
  return all;
}

function listed<R>(all): R {
  const results: R = [];
  for (const each of all) results.push(each.$again());
  return results;
}

function $resultsOf<A>(all: A) {
  return all.map(each => each.$again());
}

/** `failing` is told of the first that fails. */
function afterAll<A, P>(all: A, done: () => void, failing: P): void {
  let left = all.length;
  if (left === 0) return done();
  for (const each of all) {
    each.$wake(() => {
      if (failing !== null && each.$hasFailed()) failing.$fail(each.$reason());
      else if (--left === 0) done();
    });
  }
}

let ofItsRealm: unknown;

/** The next to wait for it is from the same realm. */
export function $$atHome(promise: unknown): unknown {
  return (ofItsRealm = promise);
}

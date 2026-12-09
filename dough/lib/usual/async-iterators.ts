class Request<T> {
  readonly promise = new Promise<IteratorResult<T>>();
  constructor(readonly closes: boolean) {}
}

export class AsyncGenerator<T> {
  private step: $Step | null = null;
  private readonly waiting: Request<T>[] = [];
  private hasBegun = false;
  private isRunning = false;

  $start(step: Own<$Step>): void {
    this.step = step;
  }

  $yield(item: Own<T>): void {
    this.waiting.shift()!.promise.$accept({ value: item, done: false });
  }

  $goesOn(): boolean {
    return (this.isRunning = this.waiting.length > 0);
  }

  /** Asked after each `yield`. */
  $returns(): boolean {
    return this.waiting[0].closes;
  }

  $finish(): void {
    this.step = null;
    for (const r of this.waiting.splice(0)) r.promise.$accept({ value: undefined, done: true });
  }

  $fail(reason: unknown): void {
    this.waiting.shift()!.promise.$fail(reason);
    this.$finish();
  }

  private ask(closes: boolean): Promise<IteratorResult<T>> {
    const r = new Request<T>(closes), step = this.step, depth = $depthHere();
    this.waiting.push(r);
    if (step === null || (closes && !this.hasBegun)) {
      if (closes) $later(() => this.$finish());
      else this.$finish();
      this.step = null;
    } else if (!this.isRunning) {
      this.isRunning = this.hasBegun = true;
      if (closes) $later(step);
      else step();
      $depthAgain(depth);
    }
    return r.promise;
  }

  next(): Promise<IteratorResult<T>> {
    return this.ask(false);
  }

  return(): Promise<IteratorResult<T>> {
    return this.ask(true);
  }

  [Symbol.asyncIterator](): AsyncGenerator<T> {
    return this;
  }

  $show(p): void {
    p.add("{}");
  }
}

class FromSync<T> {
  constructor(
    private readonly items: Generator<T>,
    readonly isCalm: boolean,
  ) {}

  next(sent?: unknown): Promise<IteratorResult<Awaited<T>>> {
    const p = new Promise<IteratorResult<Awaited<T>>>();
    check(sent === undefined || this.isCalm);
    try {
      const isDone = !this.items.$next();
      if (isDone) return $later(() => p.$accept({ value: undefined, done: true })), p;
      const item = $asPromise(this.items.$cur());
      item.$wake(() => {
        if (!item.$hasFailed()) return p.$accept({ value: item.$result(), done: false });
        this.items.$close();
        p.$fail(item.$reason());
      });
    } catch (e) {
      p.$fail(e);
    }
    return p;
  }

  throw(reason: unknown): Promise<IteratorResult<Awaited<T>>> {
    check(this.isCalm);
    this.items.$close();
    return Promise.reject(new TypeError("Iterator does not provide a throw method."));
  }

  return(): Promise<undefined> {
    this.items.$close();
    return this.isCalm ? Promise.resolve() : Promise.resolve().then();
  }
}

/** For an iterator that hears what it is told, and whose last word counts */
class Relay<T, I> {
  constructor(private readonly it: Own<I>) {}

  $sent(): void {}

  private after<R>(ask: () => R, closes: boolean): Promise<IteratorResult<Awaited<T>, unknown>> {
    const p = new Promise<IteratorResult<Awaited<T>, unknown>>();
    try {
      const step = $$stepIn(ask());
      if (step.done) {
        const last = $asPromise<unknown>(step.value);
        last.$wake(() => (last.$hasFailed() ? p.$fail(last.$reason()) : p.$accept({ value: last.$result(), done: true })));
        return p;
      }
      const item = $asPromise<T>(step.value);
      item.$wake(() => {
        if (!item.$hasFailed()) return p.$accept({ value: item.$result(), done: false });
        try {
          if (closes) $$left(this.it);
        } catch {}
        p.$fail(item.$reason());
      });
    } catch (e) {
      p.$fail(e);
    }
    return p;
  }

  next(sent?: unknown): Promise<IteratorResult<Awaited<T>, unknown>> {
    return this.after(() => this.it.next(sent), true);
  }

  throw(reason: unknown): Promise<IteratorResult<Awaited<T>, unknown>> {
    return this.after(() => $$thrownInto(this.it, reason), true);
  }

  return(value?: unknown): Promise<IteratorResult<Awaited<T>, unknown>> {
    return $asMade(this.it, (it): boolean => ($hasMember(it, "$staysOpen") ? !it.$staysOpen : hasReturn(this.it))) ? this.after(() => $$returnedInto(this.it, value), false) : $resolved<IteratorResult<Awaited<T>, unknown>>({ value, done: true });
  }
}

function relayOf<S, I>(source: S, it: Own<I>): Relay<$ItemOf<S>, I> {
  return new Relay<$ItemOf<S>, I>(it);
}

/** What goes through it has no `return`. */
function isCalm<T>(it: T): boolean {
  return $hasMember(it, "$staysOpen") ? it.$staysOpen : $kindOf(it) !== $Kind.Instance && $kindOf(it) !== $Kind.Object && $kindOf(it) !== $Kind.Record;
}

function asyncIteratorOf(source: unknown): unknown {
  if (typeof source === "number" || typeof source === "boolean") throw new TypeError("iterable should have an iterator symbol");
  return $asMade(source, (it): unknown => ($hasMember(it, "@@asyncIterator") ? it[Symbol.asyncIterator]() : $mentions("sends") ? new Relay<unknown, unknown>($iteratorOfAny(source, false)) : new FromSync<unknown>($generatorOver(it), isCalm(it))));
}

export function $$asyncIterator<S>(source: S) {
  if ($kindOf(source) === $Kind.Foreign) return $asyncIteratorOfJs($anyOf(source));
  if ($isUntyped() && ($isDynamic(source) || $kindOf(source) === $Kind.Record)) return asyncIteratorOf(source);
  if ($isDynamic(source) && typeof source === "string") return fromSync<S>(source);
  if ("@@asyncIterator" in source) return source[Symbol.asyncIterator]();
  return fromSync(source);
}

function fromSync<S>(source: S) {
  if ($$isSentTo(source) || $kindOf(source) === $Kind.Instance || $kindOf(source) === $Kind.Object) return relayOf(source, $$delegated(source));
  return new FromSync<$ItemOf<S>>($generatorOver<$ItemOf<S>, S>(source), $asMade(source, (it): boolean => isCalm(it)));
}

/** What `yield*` passes on */
export function $$told<I>(it: I, sent: unknown, isThrown: boolean) {
  if ($isDynamic(it) || "$sent" in it) return isThrown ? it.throw(sent) : it.next(sent);
  if ($classNameOf(it) !== "FromSync" && "throw" in it && $kindOf(it) !== $Kind.Foreign) return isThrown ? it.throw($vague(sent)) : it.next($vague(sent));
  if ($classNameOf(it) === "FromSync") return isThrown ? it.throw(undefined) : it.next(sent);
  check(!isThrown && sent === undefined);
  return it.next();
}

function hasReturn<I>(it: I): boolean {
  if ($isDynamic(it)) return $canBeCalled(it, "return");
  return $asMade(it, (made): boolean => ($kindOf(made) === $Kind.Object && $hasMember(made, "return") ? made.return != null : "return" in made));
}

export function $$returnsLater<I>(it: I): boolean {
  return $asMade(it, (made): boolean => ($classNameOf(made) === "FromSync" ? (check(made.isCalm || !$mentions("return()")), false) : hasReturn(it)));
}

export function $$hasClosed<I, R>(it: I, result: R): void {
  if ($isDynamic(result) && result !== undefined) return void $mustBeResult(result);
  const isNothing = $isDynamic(result) || $asMade(result, (made): boolean => $kindOf(made) === $Kind.Primitive);
  if (isNothing && $asMade(it, (made): boolean => $kindOf(made) !== $Kind.OfLibrary) && hasReturn(it)) $mustBeResult(undefined);
}

export function $$returnedLater<I>(it: I, value: unknown) {
  if ($isDynamic(it)) return it.return(value);
  if ($kindOf(it) === $Kind.Object && $hasMember(it, "return")) return it.return == null ? it.next() : it.return($vague(value));
  return $classNameOf(it) !== "FromSync" && "return" in it ? it.return($vague(value)) : it.next();
}

export function $$closed<I>(it: I) {
  if ($isUntyped() && $isDynamic(it)) return $canBeCalled(it, "return") ? it.return() : undefined;
  if ($kindOf(it) === $Kind.Foreign) return it.return?.();
  if ($kindOf(it) === $Kind.Open && !$isDynamic(it)) return $asMade(it, made => $$closed(made));
  if ($kindOf(it) === $Kind.Object && $hasMember(it, "return")) return it.return == null ? undefined : it.return();
  if ("return" in it) return it.return();
  return undefined;
}

export abstract class Array$async<T> {
  static async fromAsync$2<S>(source: S, make) {
    const it = $$asyncIterator(source), first = await it.next();
    let isOpen = true;
    try {
      const all = first.done ? [] : [await $calledLoosely(make, [first.value, 0])];
      for (let step = first; !step.done; ) {
        isOpen = false;
        step = await it.next();
        isOpen = true;
        if (!step.done) all.push(await $calledLoosely(make, [step.value, all.length]));
      }
      return all;
    } catch (e) {
      try {
        if (isOpen) await $$closed(it);
      } catch {}
      throw e;
    }
  }

  static async fromAsync<S>(source: S) {
    const it = $$asyncIterator(source), first = await it.next(), all = first.done ? [] : [first.value];
    if (first.done) return all;
    for (let step = await it.next(); !step.done; step = await it.next()) all.push(step.value);
    return all;
  }
}

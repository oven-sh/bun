const enum Way {
  Next,
  Return,
  Throw,
}

class Request<T> {
  readonly promise = new Promise<IteratorResult<T, unknown>>();

  constructor(
    public way: Way,
    public value: unknown,
  ) {}
}

/** It can be sent values, and return one. */
export class AsyncGenerator<T> {
  private step: $Step | null = null;
  private readonly waiting: Request<T>[] = [];
  private result: unknown = undefined;
  private hasBegun = false;
  private isRunning = false;

  /** See `KIN` in objects.ts. */
  $site: i32 = 0;

  $comesFrom(site: i32): void {
    this.$site = site;
  }

  $start(step: Own<$Step>): void {
    this.step = step;
  }

  $yield(item: Own<T>): void {
    this.waiting.shift()!.promise.$accept({ value: item, done: false });
  }

  $give(result: unknown): void {
    this.result = result;
  }

  $asked(): unknown {
    const result = this.result;
    this.result = undefined;
    return result;
  }

  /** What it is to return has to be waited for. */
  private after(r: Request<T>, goOn: Own<() => void>): void {
    const awaited = $asPromise(r.value);
    awaited.$wake(() => {
      if (awaited.$hasFailed()) r.way = Way.Throw;
      r.value = awaited.$hasFailed() ? awaited.$reason() : awaited.$result();
      goOn();
    });
  }

  $goesOn(): boolean {
    const first = this.waiting.at(0);
    this.isRunning = first !== undefined;
    if (first?.way !== Way.Return) return this.isRunning;
    this.after(first, () => void this.step!());
    return false;
  }

  /** Asked after each `yield`. */
  $returns(): boolean {
    const first = this.waiting[0];
    if (first.way === Way.Return) this.result = first.value;
    return first.way === Way.Return;
  }

  $sent(): unknown {
    const { way, value } = this.waiting[0];
    if (way === Way.Throw) throw value;
    return value;
  }

  private answer(): void {
    const r = this.waiting.shift()!;
    if (r.way === Way.Throw) r.promise.$fail(r.value);
    else r.promise.$accept({ value: r.way === Way.Return ? r.value : undefined, done: true });
  }

  private drain(): void {
    this.step = null;
    this.isRunning = true;
    while (this.waiting.length > 0) {
      if (this.waiting[0].way === Way.Return) return this.after(this.waiting[0], () => (this.answer(), this.drain()));
      this.answer();
    }
    this.isRunning = false;
  }

  $finish(): void {
    this.waiting.shift()!.promise.$accept({ value: this.result, done: true });
    this.drain();
  }

  $fail(reason: unknown): void {
    this.waiting.shift()!.promise.$fail(reason);
    this.drain();
  }

  private ask(way: Way, value: unknown): Promise<IteratorResult<T, unknown>> {
    const r = new Request<T>(way, value), step = this.step;
    this.waiting.push(r);
    if (this.isRunning) return r.promise;
    if (step === null || (way !== Way.Next && !this.hasBegun)) return this.drain(), r.promise;
    this.isRunning = this.hasBegun = true;
    const depth = $depthHere();
    if (way === Way.Return) this.after(r, () => void step());
    else step();
    $depthAgain(depth);
    return r.promise;
  }

  next(value?: unknown): Promise<IteratorResult<T, unknown>> {
    return this.ask(Way.Next, value);
  }

  return(value?: unknown): Promise<IteratorResult<T, unknown>> {
    return this.ask(Way.Return, value);
  }

  throw(reason?: unknown): Promise<IteratorResult<T, unknown>> {
    return this.ask(Way.Throw, reason);
  }

  [Symbol.asyncIterator](): AsyncGenerator<T> {
    return this;
  }

  $show(p): void {
    p.add("{}");
  }
}

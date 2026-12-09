function isDone(name: string, what: string): never {
  throw new ReferenceError(name + ".prototype." + what + " requires that |this| be a pending " + name + " object");
}

export class DisposableStack {
  private steps: Gc<(() => void)[]> | null = [];

  private pending(what: string): Gc<(() => void)[]> {
    return this.steps ?? isDone("DisposableStack", what);
  }

  get disposed(): boolean {
    return this.steps === null;
  }

  use<T extends Copy>(value: T): T {
    const steps = this.pending("use");
    const how = $$disposer(value, false);
    if (value != null) steps.push(() => $$dispose(value, how));
    return value;
  }

  adopt<T extends Copy>(value: T, dispose: Own<(value: T) => void>): T {
    this.pending("adopt").push(() => dispose(value));
    return value;
  }

  defer(dispose: Own<() => void>): void {
    this.pending("defer").push(dispose);
  }

  move(): DisposableStack {
    const next = new DisposableStack();
    next.steps = this.pending("move");
    this.steps = null;
    return next;
  }

  dispose(): void {
    const steps = this.steps ?? [];
    let hasFailed = false, failure: unknown = undefined;
    this.steps = null;
    for (const step of steps.reverse()) {
      try {
        step();
      } catch (e) {
        failure = hasFailed ? $$suppressed(e, failure) : e;
        hasFailed = true;
      }
    }
    if (hasFailed) throw failure;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  get [Symbol.toStringTag](): string {
    return "DisposableStack";
  }

  private $hasMore(): void {}
}

export class AsyncDisposableStack {
  private steps: Gc<(() => unknown)[]> | null = [];

  private pending(what: string): Gc<(() => unknown)[]> {
    return this.steps ?? isDone("AsyncDisposableStack", what);
  }

  get disposed(): boolean {
    return this.steps === null;
  }

  use<T extends Copy>(value: T): T {
    const steps = this.pending("use"), how = $$disposer(value, true);
    steps.push(() => $$disposed(value, how));
    check(value != null);
    return value;
  }

  adopt<T extends Copy>(value: T, dispose: Own<(value: T) => unknown>): T {
    this.pending("adopt").push(() => dispose(value));
    return value;
  }

  defer(dispose: Own<() => unknown>): void {
    this.pending("defer").push(dispose);
  }

  move(): AsyncDisposableStack {
    const next = new AsyncDisposableStack();
    next.steps = this.pending("move");
    this.steps = null;
    return next;
  }

  async disposeAsync(): Promise<void> {
    const steps = this.steps ?? [];
    let hasFailed = false, failure: unknown = undefined;
    this.steps = null;
    for (const step of steps.reverse()) {
      try {
        await step();
      } catch (e) {
        failure = hasFailed ? $$suppressed(e, failure) : e;
        hasFailed = true;
      }
    }
    if (hasFailed) throw failure;
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.disposeAsync();
  }

  get [Symbol.toStringTag](): string {
    return "AsyncDisposableStack";
  }

  private $hasMore(): void {}
}

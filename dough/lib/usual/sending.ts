/** It can be sent values, and return one. */
export class Generator<T> {
  private step: $StepOf<T> | null = null;
  private item: T | Empty = EMPTY;
  private failure: unknown | Empty = EMPTY;
  private sent: unknown = undefined;
  private result: unknown = undefined;
  private isClosing = false;
  private isThrown = false;
  private hasBegun = false;
  private isRunning = false;
  /** It goes through a collection, and has no `return`. */
  $staysOpen = false;
  private face: unknown = undefined;
  private isStandIn = false;
  $lacksThrow = false;

  /** For an iterator that is no generator in JavaScript */
  $standIn(): void {
    this.isStandIn = this.$lacksThrow = true;
  }

  /** See `KIN` in objects.ts. */
  $site: i32 = 0;

  $comesFrom(site: i32): void {
    this.$site = site;
  }

  $start(step: Own<$StepOf<T>>): void {
    this.step = step;
  }

  $yield(item: Own<T>): void {
    this.item = item;
  }

  $give(result: unknown): void {
    this.result = result;
  }

  $asked(): unknown {
    const result = this.result;
    this.result = undefined;
    return result;
  }

  $returnedInto(value: unknown): IteratorResult<T, unknown> {
    return this.$staysOpen ? { value, done: true } : this.return$1(value);
  }

  $sent(): unknown {
    const { sent, isThrown } = this;
    this.sent = undefined;
    this.isThrown = false;
    if (isThrown) throw sent;
    return sent;
  }

  $finish(): void {
    this.step = null;
  }

  $fail(reason: unknown): void {
    this.step = null;
    this.failure = reason;
  }

  $next(): boolean {
    if ($isUntyped() && this.isRunning) throw new TypeError("Generator is executing");
    this.hasBegun = this.isRunning = true;
    const depth = $depthHere();
    this.step?.();
    $depthAgain(depth);
    this.isRunning = false;
    const failure = this.failure;
    this.failure = EMPTY;
    if (failure !== EMPTY) throw failure;
    return this.goesOn();
  }

  private goesOn(): boolean {
    return this.step !== null;
  }

  /** Asked after each `yield`. */
  $returns(): boolean {
    const isClosing = this.isClosing;
    this.isClosing = false;
    return isClosing;
  }

  /** For a loop that is left early. */
  $close(): void {
    if (!this.hasBegun) return this.$finish();
    this.isClosing = true;
    this.$next();
  }

  $cur(): T {
    const item = this.item;
    this.item = EMPTY;
    return item as T;
  }

  next(value?: unknown): IteratorResult<T, unknown> {
    if (this.hasBegun) this.sent = value;
    if (this.$next()) return { value: this.$cur(), done: false };
    const result = this.result;
    this.result = undefined;
    return { value: result, done: true };
  }

  next$0(): IteratorResult<T, unknown> {
    return this.next(undefined);
  }

  return$1(value: unknown): IteratorResult<T, unknown> {
    if (!this.hasBegun) this.step = null;
    this.result = value;
    this.isClosing = this.step !== null;
    return this.next();
  }

  throw(reason: unknown): IteratorResult<T, unknown> {
    if (!this.hasBegun) this.step = null;
    if (this.step === null) throw reason;
    this.isThrown = true;
    return this.next(reason);
  }
}

function stepForJs<T>(step: IteratorResult<T, unknown>): unknown {
  const result = $H.newObject();
  $add(result, "value", step.value);
  $add(result, "done", step.done);
  return result;
}

export function $faceOfGenerator<T>(g: Generator<T>): unknown {
  if (g.isStandIn) $closed("This iterator cannot cross to JavaScript");
  return (g.face ??= $H.newGenerator((self, args, newTarget) => {
    "use door";
    if ($touchesLists()) $H.takeBack($sortsOfLists());
    return stepForJs<T>(args.at(0) === 0 ? g.next(args.at(1)) : args.at(0) === 1 ? g.throw(args.at(1)) : g.return$1(args.at(1)));
  }));
}

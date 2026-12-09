import { $enqueue, $Rejection, $rejections } from "../async.ts";

export class Promise<T = unknown> {
  private value: T | Empty = EMPTY;
  private rejection: $Rejection | null = null;
  private first: $Step | null = null;
  private others: Gc<$Step[]> | null = null;
  private settled = false;
  /** It follows another one. */
  private isBound = false;

  constructor(start?: (resolve: (value: Own<T>) => void, reject: (reason?: unknown) => void) => void) {
    if (start !== undefined) this.$begin(start);
  }

  static resolve<U>(value: Own<U>): Promise<U> {
    return $resolved(value);
  }

  private then(): void {}

  $show(p): void {
    p.promise(this, this.$isSettled());
  }

  $isBlankInJson(): void {}

  private wakeAll(): void {
    "use noinline";
    this.settled = true;
    if (this.first !== null) $enqueue(this.first);
    if (this.others !== null) for (const w of this.others) $enqueue(w);
    this.first = this.others = null;
  }

  $start(step: $Step): void {
    step();
  }

  $resolve(value: Own<T>): void {
    this.$accept(value);
  }

  /** It is nothing to wait for. */
  $accept(value: Own<T>): void {
    if (this.settled) return;
    this.value = value;
    this.wakeAll();
  }

  $fail(reason: unknown): void {
    if (this.settled) return;
    this.rejection = new $Rejection(reason);
    if (this.first === null) $rejections.push(this.rejection);
    if ($mentions("process.on") && this.first === null) $noteRejected(this);
    this.wakeAll();
  }

  $wake(given: Own<$Step>): void {
    const step = $mentions("node:async_hooks") ? $inContext(given) : given;
    if (this.rejection !== null) this.rejection.isHandled = true;
    if (this.settled) $enqueue(step);
    else if (this.first === null) this.first = step;
    else (this.others ??= []).push(step);
  }

  /** Its `constructor` is another. */
  $isHeir(): boolean {
    return false;
  }

  $face(): unknown {
    return this;
  }

  $isSettled(): boolean {
    return this.settled;
  }

  $hasFailed(): boolean {
    return this.rejection !== null;
  }

  $reason(): unknown {
    return this.rejection!.reason;
  }

  /** What `await` gives. A value that has one owner can be awaited once. */
  $result(): T {
    if ($isPartOf<T, never>() || this.rejection !== null) throw this.rejection!.reason;
    if ($isCopy<T>()) return this.value as T;
    const value = this.value;
    this.value = EMPTY;
    return value as T;
  }
}

export function $resolved<T>(value: Own<T>): Promise<T> {
  const p = new Promise<T>();
  $settle(p, value);
  return p;
}

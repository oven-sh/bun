"use on demand";
import type { Condition } from "./condition.ts";
import type { GuardedBy2 } from "./guarded.ts";

export class Semaphore implements Value {
  constructor(
    readonly cond: Condition,
    readonly permits: Inline<Pinned<GuardedBy2<usize>>>,
  ) {}

  /** Blocks until a permit is available, then consumes one. */
  wait(this: Pinned<Semaphore>): void {
    using permits = this.permits.lock();
    while (permits.unsynchronizedValue === 0) this.cond.waitGuarded(permits);
    permits.unsynchronizedValue--;
    if (permits.unsynchronizedValue > 0) this.cond.signal();
  }

  /** Adds one permit and wakes one waiter. */
  post(this: Pinned<Semaphore>): void {
    "use inline";
    using permits = this.permits.lock();
    permits.unsynchronizedValue++;
    this.cond.signal();
  }
}

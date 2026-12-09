"use on demand";
import type { StreamBuffer } from "../io/pipe-writer.ts";
import type { GuardedBy2 } from "../threading/guarded.ts";

export class ThreadSafeStreamBuffer implements Value {
  constructor(readonly state: Inline<Pinned<GuardedBy2<State>>>) {}

  /** Locks the mutex; the guard unlocks it on `Drop`. */
  lock(this: Pinned<ThreadSafeStreamBuffer>): Pinned<GuardedBy2<State>> {
    return this.state.lock();
  }
}

/** What the main thread and the http thread share, reached through `ThreadSafeStreamBuffer.lock`. */
class State implements Value {
  constructor(
    readonly buffer: Pinned<StreamBuffer>,
    /** Called by the http thread when the buffer drains. */
    readonly callback: Callback | null,
  ) {}

  /** This is exclusively called from the http thread. */
  reportDrain(): void {
    "use inline";
    if (this.buffer.isEmpty()) {
      const callback = this.callback;
      if (callback !== null) callback.getCall();
    }
  }
}

export class Callback implements Value {
  constructor(
    readonly callback: (a: unknown) => void,
    readonly context: unknown,
  ) {}

  getCall(): void {
    this.callback(this.context);
  }
}

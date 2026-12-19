// Do not include this file in ./index.d.ts: these globals exist only with `--useJSThreads`
// or in an executable made by `bun compile`, and lib.dom.d.ts has a `Lock` of its own.
//
// This file gets loaded by developers including the following triple slash directive:
//
// ```ts
// /// <reference types="bun-types/threads" />
// ```

/**
 * A function call on another core, with the same globals, modules and objects.
 *
 * Code continues on the same thread after an `await`, whichever thread settles the promise.
 *
 * @experimental
 */
interface Thread<T = unknown> {
  /** `0` for the main thread. */
  readonly id: number;

  /**
   * Blocks until the thread has finished, then returns what its function returned or throws what it threw.
   *
   * A thread finishes when its function has returned, the promise that it returned (if any) has settled,
   * and its event loop has nothing left to wait for.
   *
   * The calling thread runs no callbacks meanwhile. Use {@link asyncJoin} for an async function, which may need one of them.
   */
  join(): T;

  /** Like {@link join}, without blocking. The promise settles on the calling thread. */
  asyncJoin(): Promise<Awaited<T>>;
}

declare var Thread: {
  readonly prototype: Thread;

  /**
   * Starts a thread that calls `fn(...args)`. Nothing is copied.
   *
   * If `fn` throws or rejects, and nobody has called `join()` or `asyncJoin()` by the next turn of the calling thread's
   * event loop, `process` emits `"uncaughtException"` on the main thread. That waits for the main thread's event loop, so
   * it doesn't happen while that thread is blocked. A later `join()` still throws.
   *
   * @throws {RangeError} If the process has no room for another thread.
   *
   * @example
   * ```ts
   * const sum = new Thread((a, b) => a + b, 1, 2).join();
   * ```
   */
  new <T, Args extends unknown[]>(fn: (...args: Args) => T, ...args: Args): Thread<T>;

  /** The calling thread. */
  readonly current: Thread;

  /**
   * Makes every other thread that uses `object` throw a {@link ConcurrentAccessError}. Returns `object`.
   *
   * @throws {TypeError} For a function, a typed array, or a native object such as a `URL`.
   */
  restrict<T extends object>(object: T): T;
};

/**
 * A mutex. It is not recursive: taking it again while holding it throws.
 *
 * @experimental
 */
interface Lock {
  /**
   * Blocks until the lock is free, then calls `fn` with it held. It is released when `fn` returns or throws.
   *
   * Throws if the calling thread has the lock, also through {@link asyncHold}.
   */
  hold<T>(fn: () => T): T;

  /** Like {@link hold}, without blocking. If `fn` returns a promise, the lock is held until that settles. */
  asyncHold<T>(fn: () => T): Promise<Awaited<T>>;

  /** Resolves with the lock held, to the function that releases it. */
  asyncHold(): Promise<() => void>;
}

declare var Lock: {
  prototype: Lock;
  new (): Lock;
};

/**
 * A condition variable. A wait can end without a notification, so wait in a loop.
 *
 * @experimental
 */
interface Condition {
  /** Releases `lock`, blocks until notified, and takes `lock` again. */
  wait(lock: Lock): void;

  /** Like {@link wait}, without blocking. Resolves with `lock` held again, to a function that releases it. */
  asyncWait(lock: Lock): Promise<() => void>;

  /** Wakes one waiter. Returns how many were woken. */
  notify(): number;

  /** Wakes every waiter. Returns how many were woken. */
  notifyAll(): number;
}

declare var Condition: {
  readonly prototype: Condition;
  new (): Condition;
};

/**
 * A value that each thread has its own of.
 *
 * @experimental
 */
interface ThreadLocal<T = any> {
  /** `undefined` until the calling thread sets it. */
  value: T | undefined;
}

declare var ThreadLocal: {
  readonly prototype: ThreadLocal;
  new <T = any>(): ThreadLocal<T>;
};

/** Thrown when a thread uses an object that belongs to another thread. */
interface ConcurrentAccessError extends Error {
  name: "ConcurrentAccessError";
}

declare var ConcurrentAccessError: {
  readonly prototype: ConcurrentAccessError;
  new (message?: string, options?: ErrorOptions): ConcurrentAccessError;
  (message?: string, options?: ErrorOptions): ConcurrentAccessError;
};

// Each is one sequentially consistent step on an own data property.
interface Atomics {
  load<T extends object, K extends keyof T>(object: T, key: K): T[K];
  store<T extends object, K extends keyof T>(object: T, key: K, value: T[K]): T[K];
  exchange<T extends object, K extends keyof T>(object: T, key: K, value: T[K]): T[K];
  compareExchange<T extends object, K extends keyof T>(object: T, key: K, expected: T[K], replacement: T[K]): T[K];
  add<T extends object, K extends keyof T>(object: T, key: K, value: T[K] & (number | bigint)): T[K];
  sub<T extends object, K extends keyof T>(object: T, key: K, value: T[K] & (number | bigint)): T[K];
  and<T extends object, K extends keyof T>(object: T, key: K, value: T[K] & (number | bigint)): T[K];
  or<T extends object, K extends keyof T>(object: T, key: K, value: T[K] & (number | bigint)): T[K];
  xor<T extends object, K extends keyof T>(object: T, key: K, value: T[K] & (number | bigint)): T[K];
  wait<T extends object, K extends keyof T>(
    object: T,
    key: K,
    expected: T[K],
    timeout?: number,
  ): "ok" | "not-equal" | "timed-out";
  waitAsync<T extends object, K extends keyof T>(
    object: T,
    key: K,
    expected: T[K],
    timeout?: number,
  ): { async: false; value: "not-equal" | "timed-out" } | { async: true; value: Promise<"ok" | "timed-out"> };
  notify<T extends object>(object: T, key: keyof T, count?: number): number;
}

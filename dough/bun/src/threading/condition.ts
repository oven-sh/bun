"use on demand";
import { failureOf, unreachable } from "../../rust/core.ts";
import { Ordered, Relaxed, isWithThreads, u64, waitWhile, wakeUp } from "dough";
import { ThrownFutexTimeoutError, ThrownU32 } from "../common/records.ts";
import { wait, waitHere } from "../model/threading/futex.ts";
import { MutexLock } from "../model/threading/mutex.ts";
import type { Mutex } from "./mutex.ts";

export class Condition implements Value {
  constructor(readonly impl_: Pinned<FutexImpl>) {}

  static default(): Condition {
    return new Condition(FutexImpl.default());
  }

  /**
   * Const-init an empty condition variable. Required for
   * `static` items — this is the `parking_lot::Condvar::new()` parity that
   * `std::sync::Condvar` lacks.
   */
  static new(): Condition {
    return new Condition(FutexImpl.new());
  }

  /**
   * Atomically releases the Mutex, blocks the caller thread, then re-acquires the Mutex on return.
   * "Atomically" here refers to accesses done on the Condition after acquiring the Mutex.
   *
   * The Mutex must be locked by the caller's thread when this function is called.
   * A Mutex can have multiple Conditions waiting with it concurrently, but not the opposite.
   * It is undefined behavior for multiple threads to wait ith different mutexes using the same Condition concurrently.
   * Once threads have finished waiting with one Mutex, the Condition can be used to wait with another Mutex.
   *
   * A blocking call to wait() is unblocked from one of the following conditions:
   * - a spurious ("at random") wake up occurs
   * - a future call to `signal()` or `broadcast()` which has acquired the Mutex and is sequenced after this `wait()`.
   *
   * Given wait() can be interrupted spuriously, the blocking condition should be checked continuously
   * irrespective of any notifications from `signal()` or `broadcast()`.
   */
  wait(mutex: Pinned<Mutex>): void {
    "use inline";
    // no timeout provided so we shouldn't have timed-out
    if (!(failureOf(() => this.impl_.wait(mutex, null), ThrownConditionTimeoutError) instanceof ThrownConditionTimeoutError)) return;
    unreachable();
  }

  /**
   * Unblocks at least one thread blocked in a call to `wait()` or `timed_wait()` with a given Mutex.
   * The blocked thread must be sequenced before this call with respect to acquiring the same Mutex in order to be observable for unblocking.
   * `signal()` can be called with or without the relevant Mutex being acquired and have no "effect" if there's no observable blocked threads.
   */
  signal(): void {
    this.impl_.wake({ kind: NotifyKind.One });
  }

  /**
   * Unblocks all threads currently blocked in a call to `wait()` or `timed_wait()` with a given Mutex.
   * The blocked threads must be sequenced before this call with respect to acquiring the same Mutex in order to be observable for unblocking.
   * `broadcast()` can be called with or without the relevant Mutex being acquired and have no "effect" if there's no observable blocked threads.
   */
  broadcast(): void {
    this.impl_.wake({ kind: NotifyKind.All });
  }

  /** `wait` for callers holding a `GuardedLock`. */
  waitGuarded<U extends { readonly mutex: Pinned<Mutex> }>(guard: Pinned<U>): void {
    this.wait(guard.mutex);
  }

  /** Alias for `signal` — `parking_lot::Condvar` spelling. */
  notifyOne(): void {
    this.signal();
  }

  /**
   * `count` calls of `signal` in one. The first thread that wakes may take the core from the caller,
   * which then gets to the other calls late.
   */
  notifyMany(count: usize): void {
    "use inline";
    if (count > 0) this.impl_.wake({ kind: NotifyKind.Many, value: count <= 0xffffffff ? count : 0xffffffff });
  }

  /** Alias for `broadcast` — `parking_lot::Condvar` spelling. */
  notifyAll(): void {
    this.broadcast();
  }
}

const enum NotifyKind {
  One,
  Many,
  All,
}
type Notify =
  { readonly kind: NotifyKind.One } | { readonly kind: NotifyKind.Many; readonly value: u32 } | { readonly kind: NotifyKind.All };

class FutexImpl implements Value {
  readonly stateAt: Inline<Lasting<u32[]>, 1>;

  get state(): u32 {
    return this.stateAt[0];
  }

  set state(x: u32) {
    this.stateAt[0] = x;
  }

  readonly epochAt: Inline<Lasting<u32[]>, 1>;

  get epoch(): u32 {
    return this.epochAt[0];
  }

  set epoch(x: u32) {
    this.epochAt[0] = x;
  }

  constructor(state: u32, epoch: u32) {
    this.stateAt = [state];
    this.epochAt = [epoch];
  }

  static default(): Pinned<FutexImpl> {
    return new FutexImpl(0, 0);
  }

  static new(): Pinned<FutexImpl> {
    return new FutexImpl(0, 0);
  }

  wait(this: Pinned<FutexImpl>, mutex: Pinned<Mutex>, timeout: u64 | null): void {
    // Acquire barrier ensures that a wake() which counts the waiter added below changes the epoch after this load.
    const epoch = Ordered.load(this.epochAt, 0);
    const state = Relaxed.add(this.stateAt, 0, FUTEX_IMPL_ONE_WAITER);
    mutex.unlock();
    let result: true | ThrownConditionTimeoutError;
    if (timeout !== null) {
      try {
        try {
          wait(this.epochAt, epoch, timeout);
        } catch (e) {
          if (!(e instanceof ThrownFutexTimeoutError)) throw e;
          throw new ThrownConditionTimeoutError(true);
        }
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownConditionTimeoutError)) throw e;
        result = e;
      }
    } else {
      if (isWithThreads()) waitWhile(this.epochAt, 0, epoch, -1n);
      else waitHere(this.epochAt, epoch);
      result = true;
    }
    // Never sleep again for lack of a signal: a thread that began to wait after the wake() may have consumed ours.
    const leave = (state: u32): u32 =>
      (((state - FUTEX_IMPL_ONE_WAITER) >>> 0) - Math.min((state & FUTEX_IMPL_SIGNAL_MASK) >>> 0, FUTEX_IMPL_ONE_SIGNAL)) >>> 0;
    // Acquire barrier ensures code before the wake() which added the signal happens before we decrement it and return.
    let was: u32 = Ordered.load(this.stateAt, 0);
    let isDone = false;
    while (!isDone) {
      const old = Ordered.compareExchange(this.stateAt, 0, was, leave(was));
      isDone = old === was;
      was = old;
    }
    MutexLock(mutex);
    if (result instanceof ThrownConditionTimeoutError) throw result;
  }

  wake(this: Pinned<FutexImpl>, notify: Notify): void {
    let state: u32 = this.stateAt[0];
    for (;;) {
      const waiters = Math.trunc((state & FUTEX_IMPL_WAITER_MASK) / FUTEX_IMPL_ONE_WAITER);
      const signals = Math.trunc(((state & FUTEX_IMPL_SIGNAL_MASK) >>> 0) / FUTEX_IMPL_ONE_SIGNAL);
      // Reserves which waiters to wake up by incrementing the signals count.
      // Therefore, the signals count is always less than or equal to the waiters count.
      // We don't need to Futex.wake if there's nothing to wake up or if other wake() threads have reserved to wake up the current waiters.
      const wakeable = (waiters - signals) >>> 0;
      if (wakeable === 0) return;
      let toWake: u32;
      switch (notify.kind) {
        case NotifyKind.One:
          toWake = 1;
          break;
        case NotifyKind.Many: {
          const count = notify.value;
          toWake = Math.min(count, wakeable);
          break;
        }
        case NotifyKind.All:
          toWake = wakeable;
          break;
      }
      // Reserve the amount of waiters to wake by incrementing the signals count.
      // Release barrier ensures code before the wake() happens before the signal it posted and consumed by the wait() threads.
      const newState = (state + (Math.imul(FUTEX_IMPL_ONE_SIGNAL, toWake) >>> 0)) >>> 0;
      const old = Relaxed.compareExchange(this.stateAt, 0, state, newState);
      const s: u32 | ThrownU32 = old === state ? old : new ThrownU32(old);
      if (!(s instanceof ThrownU32)) {
        // Wake up the waiting threads we reserved above by changing the epoch value.
        // NOTE: a waiting thread could miss a wake up if *exactly* ((1<<32)-1) wake()s happen between it observing the epoch and sleeping on it.
        // This is very unlikely due to how many precise amount of Futex.wake() calls that would be between the waiting thread's potential preemption.
        //
        // Release barrier ensures the signal being added to the state happens before the epoch is changed.
        // If not, the waiting thread could potentially deadlock from missing the epoch change:
        //
        // - T2: UPDATE(&epoch, 1) (reordered before the state change)
        // - T1: e = LOAD(&epoch)
        // - T1: UPDATE(&state, waiter)
        // - T2: UPDATE(&state, signal) + FUTEX_WAKE(&epoch)
        // - T1: FUTEX_WAIT(&epoch, e) (is reserved, so the next wake() skips it)
        const old = Relaxed.add(this.epochAt, 0, 1);
        // Once all are reserved wake() returns early, so a thread that began to wait since must not be woken in place of one of them.
        const reservedAll = toWake === wakeable;
        const most = reservedAll ? 0xffffffff : toWake;
        if (isWithThreads()) wakeUp(this.epochAt, 0, Math.min(most, 0x7fffffff));
        return;
      }
      state = s.error;
    }
  }
}

const FUTEX_IMPL_ONE_WAITER: u32 = 1;
const FUTEX_IMPL_WAITER_MASK: u32 = 0xffff;
const FUTEX_IMPL_ONE_SIGNAL: u32 = 1 << 16;
const FUTEX_IMPL_SIGNAL_MASK: u32 = (0xffff << 16) >>> 0;

class ThrownConditionTimeoutError {
  constructor(readonly error: true) {}
}

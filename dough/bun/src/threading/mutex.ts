"use on demand";
import { only } from "../../rust/vec.ts";
import { MutexLock, unlockRaw } from "../model/threading/mutex.ts";
import { BackRef } from "../ptr/index.ts";

export class Mutex implements Value {
  readonly impl_At: Inline<Lasting<u32[]>, 1>;

  get impl_(): FutexImpl {
    return this.impl_At[0];
  }

  set impl_(x: FutexImpl) {
    this.impl_At[0] = x;
  }

  constructor(impl_: FutexImpl) {
    this.impl_At = [impl_];
  }

  moved(): Mutex {
    return new Mutex(this.impl_);
  }

  become(this: Pinned<Mutex>, other: Mutex): void {
    this.impl_ = other.impl_;
  }

  static default(): Pinned<Mutex> {
    return Mutex.default2();
  }

  static default2(): Pinned<Mutex> {
    return new Mutex(0);
  }

  /** Const-init an unlocked mutex. Required for `static` items. */
  static new(): Pinned<Mutex> {
    return new Mutex(newFutexImpl());
  }

  /**
   * Releases the mutex which was previously acquired with `lock()`.
   * It is undefined behavior if the mutex is unlocked from a different thread that it was locked from.
   */
  unlock(this: Pinned<Mutex>): void {
    unlockRaw(this);
  }

  /**
   * Acquires the mutex and returns an RAII guard that releases it on `Drop`.
   *
   * Prefer this over a bare `lock`/`unlock` pair so the critical section
   * is released on every return path (including `?`).
   *
   * The returned `MutexGuard` holds the mutex by raw pointer rather than a
   * borrowed `&'a Mutex`, so holding the guard does **not** keep a borrow of
   * the owning struct alive: the rest of `self` remains freely accessible
   * while locked. Caller must ensure the `Mutex` outlives the guard (trivially
   * true for `'static`/singleton mutexes and for guards that drop before the
   * owning `self` does).
   */
  lockGuard(this: Pinned<Mutex>): BackRef<Pinned<Mutex>, Pinned<Mutex>> {
    "use inline";
    MutexLock(this);
    return BackRef.new(this);
  }

  rawMutexUnlock(this: Pinned<Mutex>): void {
    this.unlock();
  }
}

export function mutexGuardDrop(self: BackRef<Pinned<Mutex>, Pinned<Mutex>>): void {
  self.get<Pinned<Mutex>>().unlock();
}

const SPINS: Lasting<u32[]> = only<u32>(0);

/** For a process whose threads are all busy, and hold their locks for less time than a sleep and a wake-up take. */
export function spinBeforeSleeping(): void {
  SPINS[0] = 100;
}

type FutexImpl = u32;

function newFutexImpl(): FutexImpl {
  return 0;
}

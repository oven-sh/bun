"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { lockOutOthers, lockWithOthers, numberOfThread, unlockForOthers } from "../../rust/threads.ts";
import type { ItemOf, ListLike } from "../../rust/vec.ts";
import { u64 } from "dough";
import type { AutoHashContext, HashMap, OfAutoHashContext27 } from "../collections/zig-hash-map.ts";
import type { NetworkTask } from "../install/network-task.ts";
import { type RawRwLock, newRawRwLock } from "../model/threading/rwlock.ts";

export function newLink(): Pinned<NetworkTask> | null {
  return null;
}

/**
 * Returns a non-zero OS thread id.
 * Used by `Mutex` debug deadlock detection and `Condition` (Windows).
 *
 * Delegates to the tier-0 implementation in
 * `current` (which uses `pthread_threadid_np` on
 * Darwin / `pthread_getthreadid_np` on FreeBSD / `gettid` on Linux),
 * widened to `u64` so callers can store it
 * in an `AtomicU64` regardless of the platform's native `ThreadId` width.
 */
export function currentThreadId(): u64 {
  return u64(numberOfThread());
}

/** Reader-writer lock owning a `T`. See module docs for semantics. */
export class RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext implements Value {
  readonly rawAt: Inline<Lasting<u32[]>, 1>;

  get raw(): RawRwLock {
    return this.rawAt[0];
  }

  set raw(x: RawRwLock) {
    this.rawAt[0] = x;
  }

  constructor(
    raw: RawRwLock,
    public value: Pinned<HashMap<Pinned<Buf>, Bytes, AutoHashContext, typeof OfAutoHashContext27>> | null,
  ) {
    this.rawAt = [raw];
  }

  /**
   * Const-init. Parity with `parking_lot::RwLock.new` /
   * `parking_lot::const_rwlock`.
   */
  static new(
    value: Pinned<HashMap<Pinned<Buf>, Bytes, AutoHashContext, typeof OfAutoHashContext27>> | null,
  ): Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext> {
    return new RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext(newRawRwLock(), value);
  }

  /**
   * Acquire a shared read lock, blocking if a writer holds (or is waiting
   * for) the lock.
   */
  read(this: Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext>): Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext> {
    "use inline";
    lockWithOthers(this.rawAt);
    return this;
  }

  /**
   * Acquire an exclusive write lock, blocking until all readers and any
   * other writer have released.
   */
  write(this: Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext>): Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext> {
    "use inline";
    lockOutOthers(this.rawAt);
    return this;
  }

  drop(this: Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext>): void {
    unlockForOthers(this.rawAt, false);
  }

  [Symbol.dispose](this: Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext>): void {
    "use inline";
    this.drop();
  }

  drop2(this: Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext>): void {
    unlockForOthers(this.rawAt, true);
  }
}

/** Reader-writer lock owning a `T`. See module docs for semantics. */
export class RwLock<T_> implements Value {
  readonly rawAt: Inline<Lasting<u32[]>, 1>;

  get raw(): RawRwLock {
    return this.rawAt[0];
  }

  set raw(x: RawRwLock) {
    this.rawAt[0] = x;
  }

  constructor(
    raw: RawRwLock,
    readonly value: Inline<T_>,
  ) {
    this.rawAt = [raw];
  }

  /**
   * Const-init. Parity with `parking_lot::RwLock.new` /
   * `parking_lot::const_rwlock`.
   */
  static new<T_ extends ListLike<ItemOf<T_>>>(value: T_): Pinned<RwLock<T_>> {
    "use inline";
    return new RwLock<T_>(newRawRwLock(), value.moved());
  }

  /**
   * Acquire a shared read lock, blocking if a writer holds (or is waiting
   * for) the lock.
   */
  read(this: Pinned<RwLock<T_>>): Pinned<RwLock<T_>> {
    "use inline";
    lockWithOthers(this.rawAt);
    return this;
  }

  /**
   * Acquire an exclusive write lock, blocking until all readers and any
   * other writer have released.
   */
  write(this: Pinned<RwLock<T_>>): Pinned<RwLock<T_>> {
    "use inline";
    lockOutOthers(this.rawAt);
    return this;
  }

  drop(this: Pinned<RwLock<T_>>): void {
    unlockForOthers(this.rawAt, false);
  }

  [Symbol.dispose](this: Pinned<RwLock<T_>>): void {
    "use inline";
    this.drop();
  }

  drop2(this: Pinned<RwLock<T_>>): void {
    unlockForOthers(this.rawAt, true);
  }
}

/**
 * Const-init. Parity with `parking_lot::RwLock.new` /
 * `parking_lot::const_rwlock`.
 */
export function newRwLock(value: true): u32 {
  return newRawRwLock();
}

export function rwLockReadGuardDrop(self: Lasting<u32[]>): void {
  unlockForOthers(self, false);
}

export function rwLockWriteGuardDrop(self: Lasting<u32[]>): void {
  unlockForOthers(self, true);
}

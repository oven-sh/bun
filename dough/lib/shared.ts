import * as C from "./calls.ts";
import { At, get, get64, lock, me, returnRow, set, set64, takeRow, unlock, wake } from "./common.ts";
import * as P from "./primitives.ts";

export function sharedBytes(length: usize): Uint8Array {
  "use alone";
  return P.$share(new Uint8Array(Math.max(length, 32769)), length);
}

export function sharedInPlace(bytes: Own<Uint8Array>): Uint8Array {
  "use alone";
  if (bytes.length <= 32768 || P.$isShared(bytes) || P.$addressOf(bytes) >> 40n !== 64n) return bytes;
  const length = bytes.length;
  return P.$share(bytes, length);
}

export function farBytes(): Uint8Array {
  "use alone";
  return P.$fence(new Uint8Array(5 * 2 ** 30));
}

export function isFar(bytes: Uint8Array): boolean {
  return P.$isFar(bytes);
}

export function aimAt(bytes: Uint8Array, fault: unknown): void {
  "use alone";
  P.$aim(bytes, fault);
}

export function isAimedAt(bytes: Uint8Array, isNow: boolean): boolean {
  "use inline";
  return P.$isAimedAt(bytes, isNow);
}

export function moreOf(bytes: Uint8Array, length: usize): Uint8Array {
  "use alone";
  return P.$unfence(bytes, length);
}

export function isShared(bytes: Uint8Array): boolean {
  return P.$isShared(bytes);
}

export function alsoShared(bytes: Uint8Array): Uint8Array {
  "use alone";
  return P.$alsoShared(bytes);
}

/** Of the number of bytes. */
type Log2 = Int<0, 3>;

export function atomicLoad(bytes: Uint8Array, at: int, log2: Log2): u64 {
  return P.$atomicLoad(bytes, at, log2);
}

export function atomicExchange(bytes: Uint8Array, at: int, log2: Log2, value: u64): u64 {
  "use alone";
  return P.$exchange(bytes, at, log2, value);
}

export function atomicAdd(bytes: Uint8Array, at: int, log2: Log2, more: u64): u64 {
  "use alone";
  return P.$atomicAdd(bytes, at, log2, more);
}

export function compareExchange(bytes: Uint8Array, at: int, log2: Log2, old: u64, value: u64): u64 {
  "use alone";
  return P.$compareExchange(bytes, at, log2, old, value);
}

const enum Waiter {
  Next = 0,
  IsWoken = 4,
  Address = 8,
  Isolate = 16,
  IsAsleep = 20,
  Before = 24,
  Size = 32,
}

const enum Bucket {
  Lock = 0,
  First = 4,
  Last = 8,
}

function waiterAt(row: u32): int {
  return At.WaiterTable + row * Waiter.Size;
}

function bucketOf(address: u64): int {
  return At.Buckets + int(wrapU64(address * 0x9e3779b97f4a7c15n) >> 56n) * 64;
}

/** 0 if something else is there. */
function enqueue(bytes: Uint8Array, at: int, log2: Int<2, 3>, expected: u64, isAsleep: boolean): u32 {
  check(P.$isShared(bytes));
  const address = P.$addressOf(bytes) + u64(at);
  const bucket = bucketOf(address);
  lock(bucket);
  let row = 0;
  if (P.$atomicLoad(bytes, at, log2) === expected) {
    row = takeRow(At.Waiters, At.WaiterTable, Waiter.Size, 1 << 19);
    const w = waiterAt(row);
    set64(w, 0n);
    set64(w + Waiter.Address, address);
    set(w + Waiter.Isolate, me());
    set(w + Waiter.IsAsleep, isAsleep ? 1 : 0);
    set(w + Waiter.Before, get(bucket + Bucket.Last));
    set(get(bucket + Bucket.First) === 0 ? bucket + Bucket.First : waiterAt(get(bucket + Bucket.Last)), row);
    set(bucket + Bucket.Last, row);
  }
  unlock(bucket);
  return row;
}

function unlink(bucket: int, row: u32): void {
  const before = get(waiterAt(row) + Waiter.Before);
  const next = get(waiterAt(row));
  set(before === 0 ? bucket + Bucket.First : waiterAt(before), next);
  set(next === 0 ? bucket + Bucket.Last : waiterAt(next) + Waiter.Before, before);
}

/** Whether it has been woken. */
function leave(row: u32): boolean {
  const w = waiterAt(row);
  const bucket = bucketOf(get64(w + Waiter.Address));
  lock(bucket);
  const isWoken = get(w + Waiter.IsWoken) !== 0;
  if (!isWoken) unlink(bucket, row);
  set(w + Waiter.Isolate, 0);
  returnRow(At.Waiters, At.WaiterTable, Waiter.Size, row);
  unlock(bucket);
  return isWoken;
}

export function $stopWaiting(): void {
  for (let row = get(At.Waiters + 8); row > 0; row--) if (get(waiterAt(row) + Waiter.Isolate) === me()) leave(row);
}

export function waitFor(bytes: Uint8Array, at: int, log2: Int<2, 3>, expected: u64, ms: number): "ok" | "not-equal" | "timed-out" {
  "use alone";
  const due = P.$clock(false) + ms;
  const time = new BigInt64Array(2);
  const row = enqueue(bytes, at, log2, expected, true);
  if (row === 0) return "not-equal";
  const flag = waiterAt(row) + Waiter.IsWoken;
  for (let left = ms; left > 0 && get(flag) === 0 && P.$lingering() < 2; left = due - P.$clock(false)) {
    const part = Math.min(left, P.$lingering() === 0 ? 1e9 : 100);
    time[0] = i64(Math.trunc(part / 1000));
    time[1] = i64(Math.trunc((part % 1000) * 1e6));
    C.$waitAtMost(P.$common().subarray(flag, flag + 4), 128, 0, time);
  }
  return leave(row) ? "ok" : "timed-out";
}

export function notify(bytes: Uint8Array, at: int, most: number): u32 {
  "use alone";
  const address = P.$addressOf(bytes) + u64(at);
  const bucket = bucketOf(address);
  let count: u32 = 0;
  lock(bucket);
  for (let row = get(bucket + Bucket.First); row !== 0 && count < most; row = get(waiterAt(row))) {
    const w = waiterAt(row);
    if (get64(w + Waiter.Address) !== address) continue;
    unlink(bucket, row);
    set(w + Waiter.IsWoken, 1);
    if (get(w + Waiter.IsAsleep) !== 0) wake(w + Waiter.IsWoken);
    else $ringOther(get(w + Waiter.Isolate));
    count++;
  }
  unlock(bucket);
  return count;
}

/** A place among those that wait, for an isolate that has other things to do. */
export class Waiting implements Resource {
  private constructor(private readonly row: u32) {}

  static begin(bytes: Uint8Array, at: int, log2: Int<2, 3>, expected: u64): Waiting | null {
    "use alone";
    const row = enqueue(bytes, at, log2, expected, false);
    return row === 0 ? null : new Waiting(row);
  }

  get isWoken(): boolean {
    "use alone";
    return get(waiterAt(this.row) + Waiter.IsWoken) !== 0;
  }

  /** Whether it has been woken. */
  end(this: Own<Waiting>): boolean {
    "use alone";
    return leave(this.row);
  }
}

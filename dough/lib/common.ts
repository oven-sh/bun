import * as C from "./calls.ts";
import * as P from "./primitives.ts";

// Numbers that all isolates can see.

export const enum At {
  Letters = 0,
  Channels = 64,
  Waiters = 128,
  /** Of the table of isolates. */
  Lock = 192,
  MostIsolates = 196,
  MostDescriptors = 200,
  One = 208,
  Listeners = 256,
  Firsts = 320,
  Buckets = 4096,
  /** By isolate */
  Lost = 1 << 19,
  Isolates = 1 << 20,
  ListenerTable = 3 << 20,
  WaiterTable = 4 << 20,
  Words = 31 << 20,
  Descriptors = 32 << 20,
  LetterTable = 64 << 20,
  ChannelTable = 128 << 20,
}

export function get(at: int): u32 {
  return int(P.$atomicLoad(P.$common(), at, 2) & 0xffffffffn);
}

export function set(at: int, value: u32): void {
  P.$exchange(P.$common(), at, 2, u64(value));
}

export function get64(at: int): u64 {
  return P.$atomicLoad(P.$common(), at, 3);
}

export function set64(at: int, value: u64): void {
  P.$exchange(P.$common(), at, 3, value);
}

export function raise(at: int, value: u32): void {
  for (let old = get(at); old < value; old = get(at)) P.$compareExchange(P.$common(), at, 2, u64(old), u64(value));
}

export function lock(at: int): void {
  P.$hold();
  while (P.$exchange(P.$common(), at, 2, 1n) !== 0n) while (get(at) !== 0) P.$pause();
}

export function unlock(at: int): void {
  set(at, 0);
  P.$letBe();
}

export function wake(at: int): void {
  C.$wake(P.$common().subarray(at, at + 4), 129, 2147483647);
}

export function waitWhile(at: int, value: u32): void {
  C.$waitWhile(P.$common().subarray(at, at + 4), 128, value);
}

/** The number of this isolate. */
export function me(): u16 {
  return int(P.$self() & 0xffffn);
}

/** At `list`: how often it has changed and the first free row, then how many rows have ever been used. A free row begins with the next one. */
export function takeRow(list: At, table: At, size: u8, most: u32): u32 {
  for (;;) {
    const old = get64(list);
    const row = int(old & 0xffffffffn);
    if (row === 0) break;
    const now = wrapU64(((old >> 32n) + 1n) << 32n) | u64(get(table + row * size));
    if (P.$compareExchange(P.$common(), list, 3, old, now) === old) return row;
  }
  const row = int(P.$atomicAdd(P.$common(), list + 8, 2, 1n) & 0xffffffffn) + 1;
  check(row < most);
  return row;
}

/** What is left is enough for all isolates to take a few at once. */
export function isNearlyFull(list: At, most: u32): boolean {
  const left = most - get(list + 8);
  return left < 8192 || (left < 16384 && get(list) === 0);
}

export function returnRow(list: At, table: At, size: u8, row: u32): void {
  for (;;) {
    const old = get64(list);
    set(table + row * size, int(old & 0xffffffffn));
    if (P.$compareExchange(P.$common(), list, 3, old, wrapU64(((old >> 32n) + 1n) << 32n) | u64(row)) === old) return;
  }
}

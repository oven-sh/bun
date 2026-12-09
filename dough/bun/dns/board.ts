"use dough";
// The names that have been looked up, where all isolates of the process see them. It is out of reach while there are threads.
import { atOnce, int, isWithThreads, nanoseconds, swapWordOfAll, wordOfAll } from "dough";
import { numberSetFor } from "../sys/switches.ts";

const ROWS = 256;
/** What is longer has no addresses, so that the rest need not be told apart. */
const LONGEST_NAME = 254;
/** In seconds, after which who looks a name up is thought to be gone */
const LONG = 60;

/** What comes before is for engine/wasm/commons.ts. */
const enum At {
  Lock = 98304,
  Stamps,
  /** No row from this one on has been used. */
  End,
  First,
  Counts,
  /** For each row. 0 if it is free */
  Keys = 98560,
  Rows = 98816,
}

const enum In {
  Stamp,
  Born,
  /** 0 while it is being looked up, then 1 more than the number of the error */
  Outcome,
  NameSize,
  ListSize,
  Text,
  Size = 126,
}

export const enum Count {
  Hits,
  Joined,
  Misses,
  Size,
  Errors,
  Calls,
}

const ROOM = 4 * (In.Size - In.Text);
const words = new Uint32Array(In.Size - In.Text);
let lifetime: number = -1;
let first: u32 = 0;

function get(at: int): u32 {
  return wordOfAll(at & 0x1ffff);
}

function set(at: int, value: u32): void {
  while (!swapWordOfAll(at & 0x1ffff, get(at), value));
}

function locked<T>(run: () => T, otherwise: T): T {
  if (isWithThreads()) return otherwise;
  return atOnce<T>(() => {
    while (!swapWordOfAll(At.Lock, 0, 1));
    const result = run();
    set(At.Lock, 0);
    return result;
  });
}

export function count(what: Count, more: int = 1): void {
  if (isWithThreads()) return;
  const at = At.Counts + what;
  for (let n = get(at); !swapWordOfAll(at & 0x1ffff, n, (n + more) >>> 0); ) n = get(at);
}

export function counted(what: Count): u32 {
  return isWithThreads() ? 0 : get(At.Counts + what);
}

/** Which family is tried first. 0: the one that comes first */
export function firstFamily(): u32 {
  return isWithThreads() ? first : (first = get(At.First));
}

function now(): u32 {
  return int((nanoseconds() / 1000000000n) & 0x7fffffffn);
}

function secondsToLive(): number {
  return lifetime >= 0 ? lifetime : (lifetime = numberSetFor("BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS", 30));
}

function rowAt(row: int): int {
  return At.Rows + row * In.Size;
}

function hasExpired(row: int): boolean {
  return get(rowAt(row) + In.Outcome) !== 0 && now() - get(rowAt(row) + In.Born) > secondsToLive();
}

function free(row: int): void {
  set(At.Keys + row, 0);
  set(rowAt(row) + In.Stamp, 0);
  count(Count.Size, -1);
}

/** Four to a word */
function packed(bytes: Uint8Array): u32[] {
  const all: u32[] = [];
  for (let i = 0; i < bytes.length; i++) {
    if ((i & 3) === 0) all.push(bytes[i]);
    else all[all.length - 1] = (all[all.length - 1] | (bytes[i] << (8 * (i & 3)))) >>> 0;
  }
  return all;
}

class Key {
  readonly size: u32;
  readonly text: u32[];
  /** Not 0 */
  readonly hash: u32;

  constructor(host: string) {
    const bytes = new TextEncoder().encode(host);
    this.size = bytes.length >>> 0;
    this.text = packed(bytes.subarray(0, LONGEST_NAME));
    let hash: u32 = this.size;
    for (const word of this.text) hash = Math.imul(hash ^ word, 0x9e3779b1) >>> 0;
    this.hash = (hash | 1) >>> 0;
  }

  isIn(row: int): boolean {
    const at = rowAt(row);
    return get(At.Keys + row) === this.hash && get(at + In.NameSize) === this.size && this.text.every((word, i) => get(at + In.Text + i) === word);
  }
}

function rowToTake(): int {
  const end = Math.min(get(At.End), ROWS);
  for (let row = 0; row < end; row++) if (get(At.Keys + row) === 0) return row;
  if (end < ROWS) return (set(At.End, (end + 1) >>> 0), end);
  for (let row = 0; row < ROWS; row++) {
    if (get(rowAt(row) + In.Outcome) !== 0 || now() - get(rowAt(row) + In.Born) > LONG) return (free(row), row);
  }
  return -1;
}

export class Entry {
  /** What somebody else has found, or null */
  addresses: string[] | null = null;
  error: int = 0;
  private readonly born: u32 = now();

  private constructor(
    private readonly row: int,
    /** 0 if there was no room */
    private readonly stamp: u32,
    private readonly listAt: int,
  ) {}

  static enter(host: string): Entry {
    const key = new Key(host);
    let stamp: u32 = 0;
    const taken = locked<int>(() => {
      const row = rowToTake(), at = rowAt(row);
      if (row < 0) return 0;
      stamp = (get(At.Stamps) + 1) >>> 0 || 1;
      set(At.Stamps, stamp);
      key.text.forEach((word, i) => set(at + In.Text + i, word));
      set(at + In.NameSize, key.size);
      set(at + In.Outcome, 0);
      set(at + In.Born, now());
      set(at + In.Stamp, stamp);
      set(At.Keys + row, key.hash);
      count(Count.Size);
      return row;
    }, 0);
    return new Entry(taken, stamp, key.text.length);
  }

  static find(host: string): Entry | null {
    if (counted(Count.Size) === 0) return null;
    const key = new Key(host);
    let stamp: u32 = 0, outcome: u32 = 0, size: int = 0;
    const found = locked<int>(() => {
      for (let row = 0, end = Math.min(get(At.End), ROWS); row < end; row++) {
        if (!key.isIn(row)) continue;
        if (hasExpired(row)) {
          free(row);
          continue;
        }
        const at = rowAt(row);
        stamp = get(at + In.Stamp);
        outcome = get(at + In.Outcome);
        size = Math.min(get(at + In.ListSize), ROOM);
        for (let i = 0; 4 * i < size && i < words.length; i++) words[i] = get(at + In.Text + key.text.length + i);
        return row;
      }
      return -1;
    }, -1);
    if (found < 0) return null;
    const entry = new Entry(found, stamp, key.text.length);
    if (outcome === 0) return entry;
    let list = "";
    for (let i = 0; i < size; i++) list += String.fromCharCode((words[i >> 2] >>> (8 * (i & 3))) & 255);
    entry.addresses = list === "" ? [] : list.split(" ");
    entry.error = 1 - outcome;
    return entry;
  }

  private get isThere(): boolean {
    return this.stamp !== 0 && get(rowAt(this.row) + In.Stamp) === this.stamp;
  }

  get holds(): boolean {
    return now() - this.born <= secondsToLive() && (isWithThreads() || (this.isThere && !hasExpired(this.row)));
  }

  /** As many of them as there is room for. `error` is not positive. */
  fill(addresses: string[], error: int): void {
    let list = "";
    for (const ip of addresses) if (list.length + 1 + ip.length <= ROOM - 4 * this.listAt) list += (list === "" ? "" : " ") + ip;
    const bytes = new Uint8Array(list.length), at = rowAt(this.row);
    for (let i = 0; i < bytes.length; i++) bytes[i] = list.charCodeAt(i) & 255;
    const text = packed(bytes);
    locked<undefined>(() => {
      if (!this.isThere) return;
      text.forEach((word, i) => set(at + In.Text + this.listAt + i, word));
      set(at + In.ListSize, list.length >>> 0);
      set(at + In.Outcome, (1 - error) >>> 0);
    }, undefined);
  }

  strike(): void {
    locked<undefined>(() => {
      if (this.isThere) free(this.row);
    }, undefined);
  }

  /** It has done what it was wanted for. */
  release(): void {
    if (counted(Count.Size) * 5 >= ROWS * 4) this.strike();
  }
}

/** What is known is in the old order. */
export function putFirst(family: 0 | 4 | 6): void {
  first = family;
  locked<undefined>(() => {
    set(At.First, family);
    for (let row = 0, end = Math.min(get(At.End), ROWS); row < end; row++) if (get(At.Keys + row) !== 0) free(row);
  }, undefined);
}

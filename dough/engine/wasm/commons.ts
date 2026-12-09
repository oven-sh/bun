"use dough";
// What the isolates of a process tell each other about the copies of modules
import { atOnce, int, nanoseconds, swapWordOfAll, wordOfAll } from "dough";

/** What comes before is for tier-places.ts. 1039 is for bun/net/processors.ts. */
const enum At {
  Lock = 1024,
  Batches,
  Slots,
  Rows,
  Loads,
  Wanted,
  Isolates,
  Places = 1040,
  AtWork = 1056,
  Table = 2048,
  /** Two words for each of at most 4096 */
  Log = 16384,
  Loops = 24576,
  /** These two go by slot. */
  Claims = 0,
  Used = 32768,
}

const enum In {
  IsFar = 8,
  Slot,
  Count,
  State,
  Customers,
  Size,
}

/** See compiler/ir.ts */
const FIRST_SLOT = 32768;
const SLOTS = 65536;
const MOST_ROWS = 1024;
const LOOPS = 8192;
/** In ms, after which who has taken something is thought to be asleep or gone */
const LONG = 1500;

function get(at: int): u32 {
  return wordOfAll(at & 0x1ffff);
}

function set(at: int, value: u32): void {
  while (!swapWordOfAll(at & 0x1ffff, get(at), value));
}

function locked<T>(run: () => T): T {
  return atOnce<T>(() => {
    while (!swapWordOfAll(At.Lock, 0, 1));
    const result = run();
    set(At.Lock, 0);
    return result;
  });
}

function now(): u32 {
  return int((nanoseconds() / 1000000n) & 0x3fffffffn) + 1;
}

function isRecent(stamp: u32, ms: int): boolean {
  return stamp !== 0 && ((now() - stamp) & 0x3fffffff) < ms;
}

/** The result is the stamp, or 0 if somebody else has it. */
function claim(at: int): u32 {
  const old = get(at), stamp = now();
  return !isRecent(old, LONG) && swapWordOfAll(at & 0x1ffff, old, stamp) ? stamp : 0;
}

function next(at: int): u32 {
  for (;;) {
    const last = get(at), more = (last + 1) >>> 0;
    if (swapWordOfAll(at & 0x1ffff, last, more)) return more;
  }
}

export function nextBatch(): u32 {
  return next(At.Batches);
}

let me: u32 = 0;

export function noteWork(): void {
  set(At.AtWork + ((me ||= next(At.Isolates)) & 255), now());
}

/** How many isolates are running modules */
export function countAtWork(): int {
  let count = 0;
  for (let i = Math.min(get(At.Isolates), 255); i >= 0; i--) if (isRecent(get(At.AtWork + i), 250)) count++;
  return count;
}

function wordIn(digest: string, i: int): u32 {
  return parseInt(digest.slice(8 * i, 8 * i + 8), 16) >>> 0;
}

export function noteLoad(number: u32, digest: string): void {
  locked<void>(() => {
    const count = get(At.Loads);
    set(At.Log + 2 * count, number);
    set(At.Log + 2 * count + 1, wordIn(digest, 0));
    set(At.Loads, (count + 1) >>> 0);
  });
}

export function countLoads(): u32 {
  return get(At.Loads);
}

/** The number of that addition if it may be for the module, or -1 */
export function loadFor(digest: string, i: u32): int {
  return get(At.Log + 2 * i + 1) === wordIn(digest, 0) ? get(At.Log + 2 * i) : -1;
}

export function isLoadedFor(digest: string): boolean {
  for (let i = countLoads(); i > 0; i--) if (loadFor(digest, (i - 1) >>> 0) >= 0) return true;
  return false;
}

export const enum Whole {
  IsDue = 1,
  IsAwaited = 2,
}

/** Of a module. If it has no slots, nobody hears of it. */
export class Row {
  private state: u32 = 0;
  /** If there are no slots */
  private readonly used: int[] = [];
  /** Of the first function, or 0 */
  readonly slot: int;

  constructor(private readonly at: int) {
    this.slot = at === 0 ? 0 : get(at + In.Slot);
  }

  static of(digest: string, isFar: boolean, count: u32): Row {
    const key = [0, 1, 2, 3, 4, 5, 6, 7].map<u32>(i => wordIn(digest, i));
    key.push(isFar ? 1 : 0);
    return new Row(
      locked<int>(() => {
        const rows = get(At.Rows), used = get(At.Slots), end = At.Table + rows * In.Size, fits = FIRST_SLOT + used + count <= SLOTS;
        for (let at: int = At.Table; at < end; at += In.Size) {
          if (key.every((word, i) => get(at + i) === word)) return set(at + In.Customers, 2), at;
        }
        if (rows === MOST_ROWS) return 0;
        key.forEach((word, i) => set(end + i, word));
        set(end + In.Slot, fits ? (FIRST_SLOT + used) >>> 0 : 0);
        set(end + In.Count, count);
        if (fits) set(At.Slots, (used + count) >>> 0);
        set(At.Rows, (rows + 1) >>> 0);
        return end;
      }),
    );
  }

  static all(): Row[] {
    const all: Row[] = [];
    for (let i = 0, count = Math.min(get(At.Rows), MOST_ROWS); i < count; i++) all.push(new Row(At.Table + i * In.Size));
    return all;
  }

  get digest(): string {
    return [0, 1, 2, 3, 4, 5, 6, 7].map(i => get(this.at + i).toString(16).padStart(8, "0")).join("");
  }

  get isFar(): boolean {
    return get(this.at + In.IsFar) === 1;
  }

  /** Whether it is for this isolate to order the function */
  claims(func: u32): boolean {
    return this.slot === 0 || claim(At.Claims + this.slot + func) !== 0;
  }

  get isShared(): boolean {
    return this.slot !== 0 && get(this.at + In.Customers) !== 0;
  }

  isClaimed(func: u32): boolean {
    return isRecent(get(At.Claims + this.slot + func), LONG);
  }

  claimsLoop(place: i32): boolean {
    return this.slot === 0 || claim(At.Loops + ((place + this.slot) & (LOOPS - 1))) !== 0;
  }

  giveUp(func: u32): void {
    if (this.slot !== 0) set(At.Claims + this.slot + func, 0);
  }

  noteUsed(func: u32): void {
    if (this.slot !== 0) set(At.Used + this.slot + func, 1);
    else this.used.push(func);
  }

  addUsed(to: Set<int>): void {
    for (const func of this.used) to.add(func);
    const count = this.slot === 0 ? 0 : get(this.at + In.Count);
    for (let i = 0; i < count; i++) if (get(At.Used + this.slot + i) !== 0) to.add(i);
  }

  /** Whether that has changed it */
  turn(what: Whole, isOn: boolean): boolean {
    for (;;) {
      const old = this.slot === 0 ? this.state : get(this.at + In.State), state = (isOn ? old | what : old & ~what) >>> 0;
      if (this.slot === 0) this.state = state;
      if (this.slot === 0 || swapWordOfAll((this.at + In.State) & 0x1ffff, old, state)) return state !== old;
    }
  }

  is(what: Whole): boolean {
    return ((this.slot === 0 ? this.state : get(this.at + In.State)) & what) !== 0;
  }
}

/** The right to keep a compiler engaged */
export class Place {
  private constructor(
    private readonly at: int,
    private stamp: u32,
  ) {}

  static among(most: int): Place | null {
    for (let at: int = At.Places; at < At.Places + most; at++) {
      const stamp = claim(at);
      if (stamp !== 0) return new Place(at, stamp);
    }
    set(At.Wanted, (wantedAt = now()));
    return null;
  }

  /** Whether it has not been taken away */
  keep(): boolean {
    const stamp = now();
    if (this.stamp !== 0) this.stamp = swapWordOfAll(this.at & 0x1ffff, this.stamp, stamp) ? stamp : 0;
    return this.stamp !== 0;
  }

  leave(): void {
    if (this.stamp !== 0) swapWordOfAll(this.at & 0x1ffff, this.stamp, 0);
    this.stamp = 0;
  }
}

let wantedAt: u32 = 0;

export function othersWantPlaces(): boolean {
  const stamp = get(At.Wanted);
  return stamp !== wantedAt && isRecent(stamp, 50);
}

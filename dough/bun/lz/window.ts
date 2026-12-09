"use dough";
import { BACK, Finder, FRONT, OVERRUN, Search, SLOTS, STAMPS, ZEROED } from "./finder.ts";
import { settled } from "./thorough.ts";
import type { Way } from "./thorough.ts";
import { BATCH } from "./work.ts";

/** How much input is taken at once, at least */
const CHUNK = 8 * BATCH + OVERRUN;
/** More are looked up by themselves, or little of the batch would be left. */
const MOST_BEHIND = 512;
const LONGEST_STRING = 13;
const LONGEST_RUNG = 32;
const MOST_KEPT = 5 << 19;
/** With a larger window, the tables are emptied before they are used. */
const SMALL = 1 << 20;
const NEVER = -(2 ** 52);
const spareBytes: Uint8Array[] = [];
const spareFinders: Finder[] = [];

/** The input: what has been dealt with and may be referred to, and what has not */
export class Window {
  bytes: Uint8Array = new Uint8Array(0);
  position: usize = FRONT;
  end: usize = FRONT;
  /** How far the last batch goes */
  reached: usize = FRONT;
  /** How far the next one goes at most from match to match, if it does */
  stride: Int<0, 60000> = 0;
  /** A match starts so much short of the size at most. */
  margin: u16 = 0;
  /** Up to where the tables know it */
  private known: usize = FRONT;
  /** Since they were lent. Later on, what was in them then would seem to be near. */
  private dropped: int = 0;
  private lent: Finder | null = null;

  /** It changes only while nothing is there. */
  constructor(public size: u32) {}

  /** Nothing has been looked up yet, and nothing follows. */
  shrink(): void {
    this.size = Math.min(this.size, Math.max(this.end - FRONT, 1024)) >>> 0;
  }

  get ahead(): int {
    return this.end - this.position;
  }

  get room(): int {
    return FRONT + this.size + Math.max(this.size, CHUNK) - this.end;
  }

  /** What it finds does not depend on what it was used for before. */
  get finder(): Finder {
    if (this.lent !== null) return this.lent;
    const finder = (this.lent = spareFinders.pop() ?? new Finder());
    finder.window = this.size - this.margin;
    finder.stamp += this.size;
    if (finder.stamp >= STAMPS >> 1 || this.size > SMALL) {
      finder.ladder.tables = new Uint32Array(0);
      this.emptyTables(finder);
    }
    if (this.size > SMALL) this.dropped = NEVER;
    return finder;
  }

  private emptyTables(finder: Finder): void {
    finder.tables.fill(0);
    finder.ladder.tables.fill(0);
    finder.stamp = this.size;
    this.forget();
  }

  /** It gives back its memory too. */
  clear(): void {
    if (this.lent !== null) {
      this.lent.stamp = this.dropped < 0 ? STAMPS : this.lent.stamp + this.end + BACK;
      if (this.lent.ladder.tables.length > MOST_KEPT) this.lent.ladder.tables = new Uint32Array(0);
      if (spareFinders.length < 2) spareFinders.push(this.lent);
    }
    const none = new Uint8Array(0);
    const bytes = this.bytes;
    this.bytes = none;
    if (spareBytes.length < 2 && bytes.length > 0 && bytes.length <= MOST_KEPT) spareBytes.push(bytes);
    this.lent = null;
    this.position = this.end = this.known = FRONT;
    this.dropped = this.stride = 0;
  }

  /** As much as fits. It says how much that is. */
  add(input: Uint8Array): usize {
    const part = input.subarray(0, this.room);
    const end = this.end + part.length;
    const spare = this.bytes.length === 0 ? spareBytes.pop() : undefined;
    if (spare !== undefined) this.bytes = spare;
    if (this.bytes.length < end + BACK) {
      const larger = new Uint8Array(Math.min(Math.max(2 * this.bytes.length, end), this.end + this.room) + BACK);
      larger.set(this.bytes.subarray(0, this.end));
      this.bytes = larger;
    }
    this.bytes.set(part, this.end);
    this.bytes.fill(0, end, end + ZEROED);
    this.end = end;
    return part.length;
  }

  /** It drops what is too far behind, and says how much that was. */
  slide(): int {
    const dropped = this.position - this.size - FRONT;
    if (dropped <= 0) return 0;
    this.bytes.copyWithin(FRONT, FRONT + dropped, this.end);
    this.position -= dropped;
    this.end -= dropped;
    this.known = Math.max(this.known - dropped, FRONT);
    this.dropped += dropped;
    if (this.lent === null) return dropped;
    this.lent.stamp = (this.lent.stamp + dropped) >>> 0;
    if (this.dropped < STAMPS >> 2) return dropped;
    this.emptyTables(this.lent);
    this.dropped = NEVER;
    return dropped;
  }

  /** The tables are for other strings now. They learn what is at most so far back. */
  forget(most: int = STAMPS): void {
    this.known = Math.max(Math.min(this.known, this.position - most), FRONT);
  }

  /** Whether there is enough for `find` */
  hasBatch(isAll: boolean): boolean {
    return this.ahead >= (isAll ? 1 : BATCH + OVERRUN);
  }

  /**
   * Matches for the next batch. `isAll` says that nothing follows for now. There is `room` for so many literals, which is more than a
   * batch.
   */
  find(work: Uint8Array, isAll: boolean, room: int): Int<0, 8191> {
    const { finder, bytes, position, end } = this;
    if (finder.search !== Search.Matches) {
      this.reached = Math.min(position + BATCH, end);
      const runs = finder.findRuns(bytes, work, FRONT, position, this.reached, end);
      this.position = Math.max(this.reached, finder.covered);
      return runs;
    }
    if (finder.tables.length < finder.used * SLOTS) {
      finder.tables = new Uint32Array(finder.used * SLOTS);
      this.forget();
    }
    let first = Math.max(this.known, position - this.size);
    for (; position - first > (this.stride > 0 ? 0 : MOST_BEHIND); first = Math.min(first + BATCH, position)) {
      finder.find(bytes, work, FRONT, first, position, Math.min(first + BATCH, position), end);
    }
    const hashable = end - (isAll ? 3 : OVERRUN);
    if (this.stride > 0) {
      const walked = finder.walk(
        bytes,
        work,
        FRONT,
        position,
        Math.max(Math.min(position + this.stride, hashable), position),
        end,
        end - position <= room ? STAMPS : room - 2 * OVERRUN,
      );
      this.reached = isAll && finder.looked >= hashable ? end : finder.looked;
      this.known = this.position = Math.max(this.reached, finder.covered);
      return walked;
    }
    const last = Math.max(Math.min(first + BATCH, hashable), first);
    const taken = finder.find(bytes, work, FRONT, first, position, last, end);
    this.reached = Math.max(isAll && last >= hashable ? end : last, position);
    this.position = Math.max(this.reached, finder.covered);
    // The last period of a long match leaves the same in the tables as all do.
    this.known = Math.max(Math.min(last, end - LONGEST_STRING), this.position - Math.max(finder.farthest, 16), first);
    return taken;
  }

  /** Looks up the next batch, of at most `size` bytes. It says how long the longest match is. */
  climb(room: Uint8Array, size: Int<0, 4096>): u8 {
    const { finder, bytes, position, end } = this;
    if (finder.extra > 0) this.known = Math.max(this.known, position - Math.max(finder.farthest, LONGEST_RUNG));
    let first = Math.max(this.known, position - this.size);
    finder.ladder.isBrief = finder.extra > 0;
    for (; position - first > MOST_BEHIND; first = Math.min(first + BATCH, position))
      finder.climb(bytes, room, FRONT, first, position, Math.min(first + BATCH, position), 0);
    finder.ladder.isBrief = false;
    const last = Math.max(Math.min(position + size, end - 3), first);
    const longest = finder.climb(bytes, room, FRONT, first, position, last, Math.min(end, position + size + OVERRUN));
    this.known = Math.max(Math.min(last, end - LONGEST_RUNG), first);
    this.reached = last >= end - 3 ? end : last;
    return longest;
  }

  /** The matches for a part of it */
  weigh(room: Uint8Array, work: Uint8Array, way: Way, isBrotli: boolean): Int<0, 8191> {
    const finder = this.finder;
    const taken = finder.weigh(this.bytes, room, work, way, isBrotli, this.end);
    this.reached = finder.base + settled(room);
    this.position = Math.max(this.reached, finder.covered);
    return taken;
  }
}

// Rooms that a thread uses again. What is taken from them is good until the outermost `holdScraps` is over.
import { copyOver, subarray } from "dough";
import { blankRecords, type Movable, Records, roomyRecords } from "./records.ts";
import { filled, pinned, roomAhead, roomy, Vec, vecOf } from "./vec.ts";

let holds: PerThread<u32> = 0;
let round: PerThread<u32> = 0;

export function holdScraps(): void {
  if (holds++ === 0) round = (round + 1) >>> 0;
}

export function releaseScraps(): void {
  holds--;
}

class Use implements Value {
  private round: u32 = 0;
  private used: usize = 0;
  private usedBefore: usize = 0;

  /** Where so many begin, or -1 if there is no room for them */
  take(this: Pinned<Use>, count: usize, room: usize): int {
    if (this.round !== round) (this.round = round), (this.used = this.usedBefore = 0);
    const at = this.used;
    if (at + count > room) return -1;
    this.used = at + count;
    return at;
  }

  /** The length of another room, which they begin */
  move(this: Pinned<Use>, count: usize, refers: boolean): usize {
    this.usedBefore += this.used;
    this.used = count;
    const all = this.usedBefore + count;
    return refers ? all * 2 : Math.max(all * 6, 0x2400);
  }
}

export class Scrap<T extends Copy> implements Value {
  private room: Lasting<T[]> = [];
  private readonly use: Inline<Pinned<Use>> = new Use();

  constructor(private readonly refers: boolean = false) {}

  private take(this: Pinned<Scrap<T>>, count: usize): Lasting<T[]> {
    const at = this.use.take(count, this.room.length);
    if (at >= 0) return subarray(this.room, at, at + count);
    this.room = roomAhead<T>(this.use.move(count, this.refers));
    return subarray(this.room, 0, count);
  }

  filled(this: Pinned<Scrap<T>>, count: usize, x: T): Vec<T> {
    if (holds === 0) return vecOf<T>(filled<T>(count, x));
    const all = this.take(count);
    all.fill(x);
    return vecOf<T>(all);
  }

  copied(this: Pinned<Scrap<T>>, items: Lasting<T[]>): Vec<T> {
    if (holds === 0) return vecOf<T>(items.slice());
    const all = this.take(items.length);
    copyOver(all, 0, items);
    return vecOf<T>(all);
  }

  /** What is not filled costs nothing here, so there can be room to spare. */
  roomy(this: Pinned<Scrap<T>>, capacity: usize, spare: usize = 0): Vec<T> {
    if (holds === 0) return roomy<T>(capacity);
    const it = new Vec<T>();
    it.moveTo(this.take(capacity + spare));
    return it;
  }
}

export class ScrapOfRecords<T extends Movable<T>> implements Value {
  private room: Lasting<T[]> = [];
  private readonly use: Inline<Pinned<Use>> = new Use();

  roomy(this: Pinned<ScrapOfRecords<T>>, least: usize, spare: usize = 0): Records<T> {
    if (holds === 0) return roomyRecords<T>(least);
    const it = new Records<T>(), capacity = least + spare;
    let at = this.use.take(capacity, this.room.length);
    if (at < 0) (this.room = blankRecords<T>(blankRecords<T>([], 1), this.use.move(capacity, false))), (at = 0);
    it.moveTo(subarray(this.room, at, at + capacity));
    return it;
  }
}

/** For one who gives it back. Whoever asks meanwhile gets new room. */
export class RoomOnLoan<T extends Copy> implements Value {
  private room: Lasting<T[]> = [];

  borrow(this: Pinned<RoomOnLoan<T>>, count: usize): Lasting<T[]> {
    const room = this.room;
    if (count > room.length) return roomAhead<T>(count * 2);
    this.room = [];
    return room;
  }

  giveBack(this: Pinned<RoomOnLoan<T>>, room: Lasting<T[]>): void {
    if (room.length > this.room.length) this.room = room;
  }
}

/** What one has made and the next fills anew */
export class Spares<T> implements Value {
  private readonly all: Inline<Pinned<Vec<T>>> = new Vec<T>();
  private used: usize = 0;

  next(this: Pinned<Spares<T>>, make: () => T): T {
    if (this.used < this.all.length) return this.all.room[this.used++];
    const it = make();
    if (this.used < 2) this.all.push(it), this.used++;
    return it;
  }

  /** Nothing that `next` has returned is used any more. */
  reset(this: Pinned<Spares<T>>): void {
    this.used = 0;
  }

  /** Of one that nothing uses any more */
  takeRoomOf(this: Pinned<Spares<T>>, other: Pinned<Spares<T>>): void {
    this.all.become(other.all);
  }
}

/** For those who are done with their room when the outermost `holdScraps` is over */
export class Heir<T> implements Value {
  private round: u32 = 0;
  private last: T | null = null;

  /** Whose room `it` can take */
  follow(this: Pinned<Heir<T>>, it: T): T | null {
    if (holds === 0 || this.round === round) return null;
    const last = this.last;
    this.round = round;
    this.last = it;
    return last;
  }
}

let words: PerThread<Pinned<Scrap<u32>> | null> = null;
let longs: PerThread<Pinned<Scrap<u64>> | null> = null;
let pairs: PerThread<Pinned<Scrap<[u32, u32]>> | null> = null;

export const scrapOfWords = (): Pinned<Scrap<u32>> => (words ??= pinned(new Scrap<u32>()));
export const scrapOfLongs = (): Pinned<Scrap<u64>> => (longs ??= pinned(new Scrap<u64>()));
export const scrapOfPairs = (): Pinned<Scrap<[u32, u32]>> => (pairs ??= pinned(new Scrap<[u32, u32]>()));

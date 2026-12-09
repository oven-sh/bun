import { roomAhead } from "./vec.ts";

// Lists that keep their length, one after the other in rooms of the thread that makes them: `ListBlock` of bun_sema, for each type.
import { addressOfElement, copyOver, staleBytes, subarray, widened, widenedBytes } from "dough";

import { type Bytes, NOTHING, kept } from "./bytes.ts";

import { type Vec, exactCopy } from "./vec.ts";

const LEAST = 256, MOST = 256 << 10, BLOCK = 32 << 10;

let isForImage: ForAll<boolean> = false;

/** An image sorts its cells by their use. */
export function unshelved(run: () => void): void {
  isForImage = true;
  run();
  isForImage = false;
}

export class Shelf<T extends Copy> implements Value {
  private short: Lasting<T[]> = [];
  private longer: Lasting<T[]> = [];
  private rest: Lasting<T[]> = [];
  private taken: u32 = 0;
  private size: u32 = 0;
  private borrower: Pinned<Vec<T>> | null = null;
  private lent: Lasting<T[]> = [];
  private kind: u32 = 0;
  /** For each kind, how much borrowers have read and how much they have listed. */
  private readonly read: Inline<Lasting<number[]>, 2> = [1, 1];
  private readonly listed: Inline<Lasting<number[]>, 2> = [0, 0];

  /** `list`, which is empty, is about to be filled from `amount` of input of one of two kinds. It is filled where it can stay. */
  lend(list: Pinned<Vec<T>>, amount: usize, kind: u32): void {
    if (this.borrower !== null || isForImage) return;
    this.borrower = list;
    this.kind = kind & 1;
    const likely = Math.min(Math.ceil((amount * 1.5 * this.listed[this.kind]) / this.read[this.kind]) + 16, 1 << 24) >>> 0;
    this.read[this.kind] += amount;
    if (this.taken <= BLOCK) return;
    if (likely > this.rest.length) this.makeRoom(likely);
    this.lent = list.moveTo(this.rest);
    this.rest = [];
  }

  /** What `list` holds, for good. It is left empty. */
  contentsOf(list: Pinned<Vec<T>>): Lasting<T[]> {
    const all = list.all(), count = all.length;
    list.length = 0;
    if (list === this.borrower) this.listed[this.kind] += count;
    if (!this.endLoan(list) || count * this.size <= LEAST || count <= this.short.length || count <= this.longer.length) return this.copy(all);
    this.taken = Math.min(this.taken + count * this.size, 1 << 30);
    return this.cut(count);
  }

  /** Returns whether the room of `list` is the rest now. */
  endLoan(list: Pinned<Vec<T>>): boolean {
    if (list !== this.borrower) return false;
    this.borrower = null;
    if (this.lent.length === 0) return false;
    if (this.rest.length > 0) this.putRestAside();
    if (list.room.length !== this.lent.length) {
      this.rest = this.lent;
      this.putRestAside();
    }
    this.rest = list.room;
    this.lent = list.moveTo([]);
    list.length = 0;
    return true;
  }

  copy(list: Lasting<T[]>): Lasting<T[]> {
    if (!this.takes(list.length)) return exactCopy(list);
    const it = this.cut(list.length);
    copyOver(it, 0, list);
    return it;
  }

  take(count: u32): Lasting<T[]> {
    return this.takes(count) ? this.cut(count) : count === 0 ? [] : subarray(widened<T>([], count), 0, count);
  }

  private takes(count: u32): boolean {
    if (this.size === 0) this.measure();
    const bytes = count * this.size;
    if (bytes <= LEAST || bytes > MOST || isForImage) return false;
    this.taken = Math.min(this.taken + bytes, 1 << 30);
    return this.taken > BLOCK;
  }

  private measure(): void {
    "use cold";
    const two = widened<T>([], 2);
    this.size = Math.max(Number(addressOfElement(two, 1) - addressOfElement(two, 0)) & 1023, 1);
  }

  private cut(count: u32): Lasting<T[]> {
    if (count <= this.short.length) {
      const it = subarray(this.short, 0, count);
      this.short = subarray(this.short, count);
      return it;
    }
    if (count <= this.longer.length) {
      const it = subarray(this.longer, 0, count);
      this.longer = subarray(this.longer, count);
      return it;
    }
    if (count > this.rest.length) this.makeRoom(count);
    const it = subarray(this.rest, 0, count);
    this.rest = subarray(this.rest, count);
    return it;
  }

  private putRestAside(): void {
    "use noinline";
    if (this.short.length > this.longer.length) this.longer = this.short;
    const isLonger = this.rest.length > this.longer.length;
    this.short = isLonger ? this.longer : this.rest;
    if (isLonger) this.longer = this.rest;
  }

  private makeRoom(count: u32): void {
    "use noinline";
    this.putRestAside();
    const usual = BLOCK * (this.taken < 1 << 19 ? 2 : this.taken < 1 << 21 ? 4 : this.taken < 1 << 23 ? 8 : 16);
    const bytes = Math.max(usual, Math.ceil(((count + 1) * this.size) / BLOCK) * BLOCK);
    const room = Math.trunc(bytes / this.size) >>> 0;
    this.rest = this.taken < 1 << 20 ? roomAhead<T>(room) : widened<T>([], room);
  }
}

/** The same for bytes */
class ShelfOfTexts {
  private short: Bytes = NOTHING;
  private rest: Bytes = NOTHING;
  private taken: usize = 0;

  take(count: usize): Bytes {
    this.taken += count;
    if (count <= this.short.length) {
      const it = this.short.subarray(0, count);
      this.short = this.short.subarray(count);
      return it;
    }
    if (count > this.rest.length) {
      if (this.rest.length > this.short.length) this.short = this.rest;
      this.rest = widenedBytes(NOTHING, Math.max(count, Math.min(this.taken >> 2, MOST)));
    }
    const it = this.rest.subarray(0, count);
    this.rest = this.rest.subarray(count);
    return it;
  }
}

let textsHere: PerThread<ShelfOfTexts | null> = null;

export const roomOnShelf = (count: usize): Bytes => (isForImage ? staleBytes(count) : (textsHere ??= new ShelfOfTexts()).take(count));

export function keptOnShelf(text: Bytes): Bytes {
  if (text.length <= LEAST) return kept(text);
  const it = roomOnShelf(text.length);
  it.set(text);
  return it;
}

const FEW = 32, MANY = 4096;

/** The same for short lists */
export class Strip<T extends Copy> implements Value {
  private rest: Lasting<T[]> = [];
  private usual: u32 = MANY >> 4;

  copy(list: Lasting<T[]>): Lasting<T[]> {
    const count = list.length;
    if (count === 0) return [];
    if (count > FEW || isForImage) return exactCopy(list);
    if (count > this.rest.length) this.makeRoom();
    const it = subarray(this.rest, 0, count);
    this.rest = subarray(this.rest, count);
    for (let i = 0; i < count; i++) it[i] = list[i];
    return it;
  }

  private makeRoom(): void {
    "use cold";
    this.usual = Math.min(this.usual * 2, MANY);
    this.rest = widened<T>([], this.usual);
  }
}

let restOfTexts: PerThread<Bytes | null> = null;

/** `kept` for texts that go together */
export function keptInStrip(text: Bytes): Bytes {
  const count = text.length;
  if (count > 256 || isForImage) return kept(text);
  let rest = restOfTexts ?? NOTHING;
  if (count > rest.length) rest = widenedBytes(NOTHING, MANY * 2);
  restOfTexts = rest.subarray(count);
  const it = rest.subarray(0, count);
  it.set(text);
  return it;
}

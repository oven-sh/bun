"use dough";
import { hasRoomFor, shortened, staleBytes, storeLatin1, weak } from "dough";

const USUAL = 16384;
const MOST = 4294967296;
const spares: Uint8Array[] = [];
const LARGE = 262144;
/** What is long is often followed by a little more. */
const AFTERWORD = 256;
let largeSpare: Uint8Array = new Uint8Array(0);

function borrow(size: usize): Uint8Array {
  if (size === USUAL) return spares.pop() ?? staleBytes(size);
  if (size > largeSpare.length) return staleBytes(size);
  const none = new Uint8Array(0);
  const spare = largeSpare;
  largeSpare = none;
  return spare;
}

function giveBack(bytes: Own<Uint8Array>): void {
  if (bytes.length === USUAL && spares.length < 16) spares.push(bytes);
  else if (bytes.length > Math.max(USUAL, largeSpare.length) && bytes.length <= LARGE) largeSpare = bytes;
}

/** For many to hold. Nobody writes to it once it is made. */
export class Bytes {
  constructor(readonly bytes: Lasting<Uint8Array>) {}
}

let shelf: Weak<Bytes> | null = null;
const PLACES = 4;
export const WORTH_REUSING = 65536;

/** A copy in memory that has served before, until it is collected: it is in the cache and needs no new pages. */
export class Reused extends Bytes {
  private constructor(
    private readonly whole: Bytes,
    length: usize,
  ) {
    super(whole.bytes.subarray(0, length));
  }

  static of(bytes: Uint8Array): Reused {
    for (let i = 0; shelf !== null && i < PLACES; i++) {
      const kept = shelf[i];
      if (kept == null || kept.bytes.length < bytes.length) continue;
      shelf[i] = null;
      kept.bytes.set(bytes);
      return new Reused(kept, bytes.length);
    }
    return new Reused(new Bytes(bytes.slice()), bytes.length);
  }

  /** Nobody is going to look at it again. */
  end(): void {
    shelf ??= weak<Bytes>(PLACES);
    let i = 0;
    while (i < PLACES - 1 && shelf[i] != null) i++;
    shelf[i] = this.whole;
  }
}

/** Bytes that wait. It has no memory while it is empty. */
export class Queue implements Value {
  private bytes: Uint8Array = new Uint8Array(0);
  private start: usize = 0;
  private end: usize = 0;
  /** There was no memory for something, so what it holds is of no use. */
  hasGap = false;
  /** How much its owner keeps elsewhere that comes first */
  ahead: usize = 0;

  get length(): usize {
    return this.ahead + this.end - this.start;
  }

  /** How much more fits in the memory that it has or can borrow. */
  get spare(): usize {
    return this.bytes.length === 0 ? USUAL : this.bytes.length - this.end;
  }

  private grow(count: usize): void {
    "use noinline";
    const length = this.end - this.start;
    const size = Math.max(USUAL, Math.min(length + count + AFTERWORD, Math.max(length + count, MOST)), Math.min(length * 2, MOST));
    if (length + count <= this.bytes.length && this.start >= length) {
      this.bytes.copyWithin(0, this.start, this.end);
    } else if (size > 4 * USUAL && (size > MOST || !hasRoomFor(size))) {
      this.hasGap = true;
      this.start = this.end = 0;
      if (this.bytes.length < USUAL) this.bytes = new Uint8Array(USUAL);
      return;
    } else {
      const larger = borrow(size);
      larger.set(this.bytes.subarray(this.start, this.end));
      const old = this.bytes;
      this.bytes = larger;
      giveBack(old);
    }
    this.start = 0;
    this.end = length;
  }

  /** At least `count` bytes after those that wait, to be followed by `wrote`. If that is more than 16384 there may be less, and a gap. */
  room(count: usize): View<Uint8Array> {
    if (this.end + count > this.bytes.length) this.grow(count);
    return this.bytes.subarray(this.end);
  }

  wrote(count: usize): void {
    this.end = Math.min(this.end + count, this.bytes.length);
  }

  add(bytes: Uint8Array): void {
    const room = this.room(bytes.length);
    if (room.length < bytes.length) return;
    room.set(bytes);
    this.end += bytes.length;
  }

  addLatin1(text: string): void {
    const room = this.room(text.length);
    if (room.length >= text.length) this.end += storeLatin1(room, 0, text);
  }

  waiting(): View<Uint8Array> {
    return this.bytes.subarray(this.start, this.end);
  }

  drop(count: usize): void {
    if (count < this.length) this.start += count;
    else this.clear();
  }

  clear(): void {
    const nothing = new Uint8Array(0);
    const old = this.bytes;
    this.bytes = nothing;
    this.start = this.end = 0;
    giveBack(old);
  }

  /** Makes the memory of an empty queue exactly so large, if it can be had. */
  expect(count: usize): void {
    if (this.bytes.length === 0 && count <= MOST && hasRoomFor(count)) this.bytes = staleBytes(count);
  }

  /** In place of nothing */
  adopt(bytes: Own<Uint8Array>): void {
    this.clear();
    this.end = bytes.length;
    this.bytes = bytes;
  }

  /** Nothing more is going to come. */
  fit(): void {
    if (this.end !== this.bytes.length) this.adopt(this.take());
  }

  /** All that waits. It is empty afterwards. */
  take(): Uint8Array {
    if (this.start !== 0 || this.end + (this.end > USUAL ? AFTERWORD : 0) < this.bytes.length) {
      const all = this.bytes.slice(this.start, this.end);
      this.clear();
      return all;
    }
    const nothing = new Uint8Array(0);
    const all = this.bytes;
    const length = this.end;
    this.bytes = nothing;
    this.end = 0;
    return shortened(all, length);
  }
}

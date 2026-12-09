"use dough";
import { discard, fixed, hasRoomFor, sys } from "dough";

const PAGE = 65536;

export class Image {
  constructor(
    readonly from: u32,
    readonly bytes: Uint8Array,
    readonly pages: u32,
    readonly first: u64,
    readonly words: u64[],
  ) {}
}

/** All that a library has which tools/wasm2dough.ts has translated. */
export abstract class Sandbox implements Alone {
  /** Its first global variable, and the others. */
  first: u64 = 0n;
  readonly words: Fixed<u64>;
  /** What it can address. */
  view: Lasting<Uint8Array> = new Uint8Array(0);
  private room: Lasting<Uint8Array> = new Uint8Array(0);
  pages: u32 = 0;

  constructor(
    globals: u32,
    private readonly most: u32,
  ) {
    this.words = fixed<u64>(globals, 0n);
  }

  /** `all` is empty unless it has all its memory from the start. */
  begin(pages: u32, all: Lasting<Uint8Array>): void {
    this.room = this.view = all;
    sys.useSmallPages(all.subarray(0, 8 << 20), 15);
    this.grow(pages);
  }

  /** There are only zeros below `from`. */
  image(from: u32): Image {
    let end = this.pages * PAGE;
    while (end > from && this.view[end - 1] === 0) end--;
    return new Image(from, this.view.slice(from, end), this.pages, this.first, [...this.words]);
  }

  /** All becomes zero. The system gets back what is not between these. */
  clear(from: u32, to: u32): void {
    discard(this.room.subarray(0, from));
    this.room.fill(0, from, to);
    discard(this.room.subarray(to));
  }

  /** After `clear`. */
  load(image: Image): void {
    this.pages = image.pages;
    this.view = this.room.length > this.most * PAGE ? this.room : this.room.subarray(0, image.pages * PAGE);
    this.view.set(image.bytes, image.from);
    this.first = image.first;
    for (let i = 0; i < this.words.length; i++) this.words[i] = image.words[i];
  }

  /** The size before, or -1. */
  grow(more: u32): i32 {
    const before = this.pages;
    if (more > this.most - before) return -1;
    const length = (before + more) * PAGE;
    if (length > this.room.length) {
      if (!hasRoomFor(length * 2)) return -1;
      const larger: Lasting<Uint8Array> = new Uint8Array(Math.min(length * 2, this.most * PAGE));
      larger.set(this.view);
      this.room = larger;
    }
    if (length > this.view.length) this.view = this.room.subarray(0, length);
    this.pages = before + more;
    return before;
  }
}

export function grow(m: Sandbox, more: u32): i32 {
  return m.grow(more);
}

export function pagesOf(m: Sandbox): i32 {
  return m.pages | 0;
}

"use dough";
import { hasRoomFor, shortened, staleBytes } from "dough";

/** What a decoder has made: what may be referred to, and behind it what has not been handed out */
export class History {
  bytes: Uint8Array = new Uint8Array(0);
  handedOut: usize = 0;
  made: usize = 0;
  /** What it has started with is where it was put, and will be asked for again. */
  hasStart = false;

  get waiting(): int {
    return this.made - this.handedOut;
  }

  /** At most so much of it */
  handOut(most: int): View<Uint8Array> {
    const from = this.handedOut;
    this.handedOut = Math.min(this.made, from + most);
    return this.bytes.subarray(from, this.handedOut);
  }

  /** As much as fits. It says where that ends. */
  fill(out: Uint8Array, at: usize): usize {
    const part = this.handOut(out.length - at);
    out.set(part, at);
    return at + part.length;
  }

  /** For `more` bytes. The last `window` are kept, and it does not grow beyond what `total` bytes take. */
  makeRoom(more: int, window: int, total: int): void {
    if (this.made + more <= this.bytes.length) return;
    const dropped = Math.min(this.made - window, this.handedOut);
    if (2 * dropped >= window && dropped >= 262144) {
      this.bytes.copyWithin(0, dropped, this.made);
      this.hasStart = false;
      this.made -= dropped;
      this.handedOut -= dropped;
      if (this.made + more <= this.bytes.length) return;
    }
    const most = Math.min(window + Math.max(Math.trunc(window / 2), 262144) + more, total);
    const size = Math.max(Math.min(2 * this.bytes.length, most), this.made + more);
    if (size > 65536 && !hasRoomFor(size)) throw new RangeError("Out of memory");
    const larger = staleBytes(size);
    larger.set(this.bytes.subarray(0, this.made));
    this.bytes = larger;
  }

  /** It goes on there, and returns where it has been. */
  moveTo(bytes: Own<Uint8Array>): Uint8Array {
    bytes.set(this.bytes.subarray(0, this.made));
    const old = this.bytes;
    this.bytes = bytes;
    return old;
  }

  /** All that it has made, for other room */
  trade(bytes: Own<Uint8Array>): Uint8Array {
    const made = this.made;
    const all = this.bytes;
    this.bytes = bytes;
    this.made = this.handedOut = 0;
    return all.length - made > made / 2 ? all.slice(0, made) : shortened(all, made);
  }

  /** It starts again with that. */
  startWith(bytes: Uint8Array): void {
    if (!this.hasStart) {
      this.made = this.handedOut = 0;
      const room = bytes.length + Math.min(bytes.length, 262144);
      this.makeRoom(room, 0, room);
      this.bytes.set(bytes);
      this.hasStart = true;
    }
    this.made = this.handedOut = bytes.length;
  }
}

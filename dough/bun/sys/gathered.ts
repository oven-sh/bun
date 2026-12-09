"use dough";
// What comes through a pipe, to be had in one piece
import { Descriptor, hasRoomFor, soft, staleBytes, sys } from "dough";

const LONG = 65536;

class Room {
  constructor(public bytes: Uint8Array) {}

  take(): Uint8Array {
    const nothing = new Uint8Array(0), all = this.bytes;
    this.bytes = nothing;
    return all;
  }
}
const spare = soft<Room>(1);

function roomFor(size: int): Uint8Array {
  const kept = spare[0] ?? null;
  if (kept !== null && kept.bytes.length >= size) return kept.take();
  if (!hasRoomFor(size)) throw new RangeError("Out of memory");
  return staleBytes(size);
}

export class Gathered implements Value {
  private bytes: Uint8Array = new Uint8Array(0);
  length: usize = 0;

  add(more: Uint8Array): void {
    const end: usize = this.length + more.length;
    if (end > this.bytes.length) {
      const larger = end >= LONG ? roomFor(2 * end) : staleBytes(this.length === 0 ? end : 2 * end);
      larger.set(this.bytes.subarray(0, this.length));
      this.bytes = larger;
    }
    this.bytes.set(more, this.length);
    this.length = end;
  }

  /** What the call returns. `scratch` is for as long as it is not known that much comes. */
  receive(fd: Descriptor, most: int, scratch: Uint8Array): int {
    if (this.bytes.length - this.length < LONG) {
      const n = sys.receive(fd, scratch.subarray(0, most), 0x40);
      if (n > 0) this.add(scratch.subarray(0, n));
      return n;
    }
    const n = sys.receive(fd, this.bytes.subarray(this.length, this.length + most), 0x40);
    if (n > 0) this.length = Math.min(this.length + n, this.bytes.length);
    return n;
  }

  take(): Uint8Array {
    const nothing = new Uint8Array(0), all = this.bytes, length = this.length;
    this.bytes = nothing;
    this.length = 0;
    if (length === all.length) return all;
    const exact = all.slice(0, length);
    if (all.length >= 2 * LONG) spare[0] = new Room(all);
    return exact;
  }
}

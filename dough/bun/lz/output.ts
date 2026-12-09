"use dough";
import { hasRoomFor } from "dough";

export class Output {
  bytes: Uint8Array = new Uint8Array(0);
  length: usize = 0;

  makeRoom(more: int): void {
    if (this.length + more <= this.bytes.length) return;
    const size = Math.max(this.bytes.length * 2, this.length + more, 1024);
    if (size > 65536 && !hasRoomFor(size)) throw new RangeError("Out of memory");
    const larger = new Uint8Array(size);
    larger.set(this.bytes.subarray(0, this.length));
    this.bytes = larger;
  }

  append(bytes: Uint8Array): void {
    this.makeRoom(bytes.length);
    this.bytes.set(bytes, this.length);
    this.length += bytes.length;
  }
}

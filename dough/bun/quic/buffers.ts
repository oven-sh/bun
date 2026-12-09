"use dough";
// The bytes of a stream on their way
import { staleBytes } from "dough";
import { NOTHING } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";
import { Ranges } from "./wire.ts";

export class Outgoing implements Value {
  private bytes: Uint8Array = new Uint8Array(0);
  /** Where in `bytes` the offset `base` is */
  private start: int = 0;
  /** All before it has been acknowledged. */
  base: int = 0;
  /** It has not been sent yet. */
  next: int = 0;
  end: int = 0;
  private readonly acked = new Ranges();
  private readonly lost = new Ranges();

  add(more: Uint8Array): void {
    const held = this.end - this.base;
    if (this.start + held + more.length > this.bytes.length) {
      if (2 * (held + more.length) > this.bytes.length) {
        const larger = staleBytes(2 * (held + more.length));
        larger.set(this.bytes.subarray(this.start, this.start + held));
        this.bytes = larger;
      } else {
        this.bytes.copyWithin(0, this.start, this.start + held);
      }
      this.start = 0;
    }
    this.bytes.set(more, this.start + held);
    this.end += more.length;
  }

  get hasLost(): boolean {
    return !this.lost.isEmpty;
  }

  /** Where what is to be sent now begins */
  get from(): int {
    return this.lost.isEmpty ? this.next : this.lost.all[0];
  }

  /** And where it ends. What is new ends at `limit` at the latest. */
  to(limit: int): int {
    return this.lost.isEmpty ? Math.max(Math.min(this.end, limit), this.next) : this.lost.all[1];
  }

  /** `count` bytes from `from` on, which are sent now */
  take(count: int): View<Uint8Array> {
    const from = this.from;
    if (this.lost.isEmpty) this.next += count;
    else this.lost.remove(from, from + count);
    return this.bytes.subarray(this.start + from - this.base, this.start + from - this.base + count);
  }

  acknowledge(from: int, to: int): void {
    if (to <= Math.max(this.base, from)) return;
    if (!this.lost.isEmpty) this.lost.remove(from, to);
    this.acked.add(from, to);
    if (this.acked.all[0] > this.base) return;
    const base = this.acked.all[1];
    this.acked.remove(0, base);
    this.start += base - this.base;
    this.base = base;
    if (base < this.end) return;
    this.start = 0;
    if (this.bytes.length > 4096) this.bytes = new Uint8Array(0);
  }

  lose(from: int, to: int): void {
    this.lost.add(Math.max(from, this.base), to);
    for (let i = 0; i + 1 < this.acked.all.length; i += 2) this.lost.remove(this.acked.all[i], this.acked.all[i + 1]);
  }

  /** Nothing more is sent. */
  drop(): void {
    this.bytes = new Uint8Array(0);
    this.start = 0;
    this.base = this.end = this.next;
    this.lost.clear();
    this.acked.clear();
  }
}

class Piece implements Value {
  constructor(
    readonly at: int,
    readonly bytes: Bytes,
  ) {}
}

export class Incoming implements Value {
  /** In order. They do not overlap. */
  private pieces: Piece[] = [];
  private first: int = 0;
  /** What is before it has been taken. */
  at: int = 0;

  get count(): int {
    return this.pieces.length - this.first;
  }

  get isReady(): boolean {
    return this.first < this.pieces.length && this.pieces[this.first].at === this.at;
  }

  add(at: int, bytes: Bytes): void {
    let i = this.pieces.length;
    while (i > this.first && this.pieces[i - 1].at > at) i--;
    const before = i > this.first ? this.pieces[i - 1].at + this.pieces[i - 1].bytes.length : this.at;
    for (let from = Math.max(at, before), end = at + bytes.length; from < end; i++) {
      const limit = i < this.pieces.length ? Math.min(this.pieces[i].at, end) : end;
      if (from < limit) this.pieces.splice(i++, 0, new Piece(from, bytes.subarray(from - at, limit - at)));
      from = i < this.pieces.length ? this.pieces[i].at + this.pieces[i].bytes.length : end;
    }
  }

  /** How much follows without a gap, up to `most` */
  ready(most: int): int {
    let end = this.at;
    for (let i = this.first; i < this.pieces.length && this.pieces[i].at === end && end - this.at < most; i++) end += this.pieces[i].bytes.length;
    return Math.min(end - this.at, most);
  }

  /** As much as is ready */
  fill(into: Uint8Array): void {
    for (let at = 0; at < into.length; ) {
      const part = this.take(into.length - at);
      into.set(part, at);
      at += part.length;
    }
  }

  /** Some of what is next */
  take(most: int): Bytes {
    if (!this.isReady) return NOTHING;
    const { bytes } = this.pieces[this.first];
    const part = bytes.subarray(0, most);
    this.at += part.length;
    if (part.length < bytes.length) this.pieces[this.first] = new Piece(this.at, bytes.subarray(part.length));
    else if (++this.first === this.pieces.length) this.drop();
    else if (this.first > 64 && 2 * this.first > this.pieces.length) this.pieces.splice(0, this.first), (this.first = 0);
    return part;
  }

  drop(): void {
    this.pieces.length = this.first = 0;
  }
}

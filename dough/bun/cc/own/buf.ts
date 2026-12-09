// `Vec<u8>` as an object that can be shared, where bun/rust has a value with one owner. And what makes lists that can grow.
import { load32, load64, store16, store32, store64, storeLatin1, u64 } from "dough";
import { codePointWithReplacement, NOTHING, bytesOf, lower } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";

export class Buf {
  room: Bytes;
  length: usize = 0;

  constructor(capacity: usize = 0) {
    this.room = capacity === 0 ? NOTHING : new Uint8Array(capacity);
  }

  static of(bytes: Uint8Array): Buf {
    const b = new Buf(bytes.length);
    b.add(bytes);
    return b;
  }

  static ofText(text: string): Buf {
    const b = new Buf(text.length);
    b.addText(text);
    return b;
  }

  static filled(count: usize, x: u8): Buf {
    const b = new Buf(count);
    b.resize(count, x);
    return b;
  }

  bytes(): Bytes {
    return this.room.subarray(0, this.length);
  }

  clone(): Buf {
    return Buf.of(this.bytes());
  }

  moved(): Buf {
    const b = new Buf();
    b.become(this);
    return b;
  }

  become(other: Buf): void {
    this.room = other.room;
    this.length = other.length;
  }

  private grow(more: usize): void {
    "use noinline";
    const room: Bytes = new Uint8Array(Math.max(this.length + more, this.room.length * 2, 16));
    room.set(this.bytes());
    this.room = room;
  }

  reserve(more: usize): void {
    if (this.length + more > this.room.length) this.grow(more);
  }

  push(x: u8): void {
    const n = this.length;
    if (n >= this.room.length) this.grow(1);
    this.room[n] = x;
    this.length = n + 1;
  }

  pushAll<A extends u8[]>(...all: A): void {
    for (const x of all) this.push(x);
  }

  pop(): u8 {
    return this.room[--this.length];
  }

  add(bytes: Uint8Array): void {
    const n = bytes.length;
    this.reserve(n);
    const [room, at] = [this.room, this.length];
    if (n > 16) room.set(bytes, at);
    else if (n >= 8) {
      const last = load64(bytes, n - 8);
      store64(room, at, load64(bytes, 0));
      store64(room, at + n - 8, last);
    } else if (n >= 4) {
      const last = load32(bytes, n - 4);
      store32(room, at, load32(bytes, 0));
      store32(room, at + n - 4, last);
    } else if (n > 0) {
      const [middle, last] = [bytes[n >> 1], bytes[n - 1]];
      room[at] = bytes[0];
      room[at + (n >> 1)] = middle;
      room[at + n - 1] = last;
    }
    this.length = at + n;
  }

  addText(text: string): void {
    this.reserve(text.length);
    storeLatin1(this.room, this.length, text);
    this.length += text.length;
  }

  add16(x: u16): void {
    this.reserve(2);
    store16(this.room, this.length, x);
    this.length += 2;
  }

  add32(x: u32): void {
    this.reserve(4);
    store32(this.room, this.length, x);
    this.length += 4;
  }

  add64(x: u64): void {
    this.reserve(8);
    store64(this.room, this.length, x);
    this.length += 8;
  }

  truncate(length: usize): void {
    if (length < this.length) this.length = length;
  }

  resize(length: usize, x: u8): void {
    if (length > this.length) {
      this.reserve(length - this.length);
      this.room.fill(x, this.length, length);
    }
    this.length = length;
  }

  splice(from: usize, to: usize, other: Buf): void {
    const rest = Buf.of(this.room.subarray(to, this.length));
    this.length = from;
    this.add(other.bytes());
    this.add(rest.bytes());
  }

  drain(from: usize, to: usize): void {
    this.cut(from, to);
  }

  cut(from: usize, to: usize): void {
    this.room.copyWithin(from, to, this.length);
    this.length -= to - from;
  }

  insert(at: usize, x: u8): void {
    this.push(x);
    this.room.copyWithin(at + 1, at, this.length - 1);
    this.room[at] = x;
  }

  remove(at: usize): u8 {
    const x = this.bytes()[at];
    this.cut(at, at + 1);
    return x;
  }

  retain(keeps: (x: u8) => boolean): void {
    let n = 0;
    for (const x of this.bytes()) if (keeps(x)) this.room[n++] = x;
    this.length = n;
  }
}

export function concat<A extends Bytes[]>(...parts: A): Buf {
  const all = new Buf(32);
  for (const part of parts) all.add(part);
  return all;
}

export function lowered(bytes: Bytes): Buf {
  const all = new Buf(bytes.length);
  for (const c of bytes) all.push(lower(c));
  return all;
}

export function chunkBy(bytes: Bytes, together: (a: u8, b: u8) => boolean): Gc<Bytes[]> {
  const all: Gc<Bytes[]> = [];
  let from = 0;
  for (let i = 1; i <= bytes.length; i++) {
    if (i < bytes.length && together(bytes[i - 1], bytes[i])) continue;
    all.push(bytes.subarray(from, i));
    from = i;
  }
  return all;
}

export function chars(text: string): Gc<u32[]> {
  const bytes = bytesOf(text);
  const all: Gc<u32[]> = [];
  for (let i = 0; i < bytes.length;) {
    const [c, count] = codePointWithReplacement(bytes.subarray(i));
    all.push(c);
    i += count;
  }
  return all;
}

export function encodeUtf16(text: string): Gc<u16[]> {
  const all: Gc<u16[]> = [];
  for (const c of chars(text)) {
    if (c < 0x10000) all.push(c);
    else all.push(0xd800 + (((c - 0x10000) >>> 10) & 0x3ff), 0xdc00 + (c & 0x3ff));
  }
  return all;
}

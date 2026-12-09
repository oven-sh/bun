"use on demand";
import { Buf, oneByte, repeated } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../../rust/bytes.ts";
import { load16, load32, load64, store16, store32, store64 } from "dough";
import { put1, put16, put32 } from "../../../../common/members.ts";
import { isTooLong as formatIsTooLong } from "../../../../format/index.ts";
import type { Token } from "../element.ts";

function put14(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store16(to, at + 12, load16(from, 12));
  store32(to, at + 8, load32(from, 8));
  store64(to, at, load64(from, 0));
}

/** With the bytes of the vector at hand */
export class Out implements Value {
  constructor(
    public buffer: Pinned<Buf>,
    public all: Bytes,
    public len: u32,
    readonly start: u32,
    public isTooLong: boolean,
  ) {}

  static new(buffer: Pinned<Buf>, expected: usize): Out {
    "use inline";
    const len = buffer.length;
    buffer.resize(len + expected, 0);
    return new Out(buffer, /* all */ buffer.bytes(), len >>> 0, /* start */ len >>> 0, /* isTooLong */ false);
  }

  getIsTooLong(this: Pinned<Out>): boolean {
    return this.isTooLong || formatIsTooLong(this.len);
  }

  truncate(this: Pinned<Out>, len: usize): void {
    this.len = Math.min(this.len, len) >>> 0;
  }

  since(this: Pinned<Out>, from: usize): Bytes {
    "use inline";
    return from <= this.len && this.len <= this.all.length ? this.all.subarray(from, this.len) : NOTHING;
  }

  finish(this: Pinned<Out>): void {
    this.buffer.truncate(this.len);
  }

  grow(this: Pinned<Out>, additional: usize): void {
    "use cold";
    if (formatIsTooLong(this.len + additional)) {
      this.isTooLong = true;
      this.len = this.start;
      if (this.all.length - this.len >= additional) return;
    }
    const len = Math.max(this.all.length * 2, this.len + additional + 0x1000);
    this.buffer.resize(len, 0);
    this.all = this.buffer.bytes();
  }

  next(this: Pinned<Out>, len: usize): Bytes {
    "use inline";
    if (this.all.length - this.len < len) this.grow(len);
    return this.all.subarray(this.len, this.len + len);
  }

  block(this: Pinned<Out>, block: Bytes, len: usize): void {
    "use inline";
    for (;;) {
      const at = this.len;
      if (at + 1 <= this.all.length) {
        put1(this.all, at, block);
        this.len = (at + len) >>> 0;
        return;
      }
      this.grow(1);
    }
  }

  block14(this: Pinned<Out>, block: Bytes, len: usize): void {
    "use inline";
    for (;;) {
      const at = this.len;
      if (at + 14 <= this.all.length) {
        put14(this.all, at, block);
        this.len = (at + len) >>> 0;
        return;
      }
      this.grow(14);
    }
  }

  block16(this: Pinned<Out>, block: Bytes, len: usize): void {
    "use inline";
    for (;;) {
      const at = this.len;
      if (at + 16 <= this.all.length) {
        put16(this.all, at, block);
        this.len = (at + len) >>> 0;
        return;
      }
      this.grow(16);
    }
  }

  block32(this: Pinned<Out>, block: Bytes, len: usize): void {
    "use inline";
    for (;;) {
      const at = this.len;
      if (at + 32 <= this.all.length) {
        put32(this.all, at, block);
        this.len = (at + len) >>> 0;
        return;
      }
      this.grow(32);
    }
  }

  block64(this: Pinned<Out>, block: Bytes, len: usize): void {
    "use inline";
    for (;;) {
      const at = this.len;
      if (at + 64 <= this.all.length) {
        this.all.set(block, at);
        this.len = (at + len) >>> 0;
        return;
      }
      this.grow(64);
    }
  }

  token(this: Pinned<Out>, token: Token): void {
    "use inline";
    this.block14(token.padded(), token.len);
  }

  byte(this: Pinned<Out>, byte: u8): void {
    "use inline";
    this.block(oneByte(byte), 1);
  }

  part(this: Pinned<Out>, text: Bytes, range: [usize, usize]): void {
    "use inline";
    if (Math.max(range[1] - range[0], 0) <= 16 && range[0] + 16 <= text.length) {
      const from = range[0];
      const to = from + 16;
      this.block16(text.subarray(from, to), Math.max(range[1] - range[0], 0));
      return;
    }
    this.longPart(text, range);
  }

  longPart(this: Pinned<Out>, text: Bytes, range: [usize, usize]): void {
    "use noinline";
    if (Math.max(range[1] - range[0], 0) <= 64 && range[0] + 64 <= text.length) {
      const from = range[0];
      const to = from + 64;
      this.block64(text.subarray(from, to), Math.max(range[1] - range[0], 0));
      return;
    }
    const [from, to] = range;
    this.bytes(from <= to && to <= text.length ? text.subarray(from, to) : NOTHING);
  }

  bytes(this: Pinned<Out>, bytes: Bytes): void {
    this.next(bytes.length).set(bytes);
    this.len = (this.len + (bytes.length >>> 0)) >>> 0;
  }

  repeat(this: Pinned<Out>, byte: u8, count: usize): void {
    if (count <= 32) {
      this.block32(repeated(byte, 32), count);
      return;
    }
    if (this.isTooLong || formatIsTooLong(this.len + count)) {
      this.isTooLong = true;
      return;
    }
    this.next(count).fill(byte);
    this.len = (this.len + (count >>> 0)) >>> 0;
  }

  trimTrailingWhitespace(this: Pinned<Out>): void {
    "use inline";
    while (this.len > 0) {
      const item = this.all[this.len - 1];
      if (!(item === 32 || item === 9)) break;
      this.len = (this.len - 1) >>> 0;
    }
  }
}

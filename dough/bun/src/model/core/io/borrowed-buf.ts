"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import type { SliceOf } from "../../../../rust/vec.ts";
import { copyOver } from "dough";

export class BorrowedBuf<T extends number, U extends SliceOf<T>> implements Value {
  constructor(
    public buf: U,
    public filled: usize,
  ) {}

  append<T extends number>(this: Pinned<BorrowedBuf<T, Lasting<T[]>>>, buf: Lasting<T[]>): void {
    "use inline";
    const from = this.filled;
    copyOver(this.buf, from, buf);
    this.filled += buf.length;
  }

  appendU8(this: Pinned<BorrowedBuf<u8, Bytes>>, buf: Bytes): void {
    "use inline";
    const from = this.filled;
    this.buf.set(buf, from);
    this.filled += buf.length;
  }
}

"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";

export class Cursor implements Value {
  constructor(
    public inner: Bytes,
    public at: usize,
  ) {}

  write(this: Pinned<Cursor>, bytes: Bytes): usize | null {
    "use inline";
    const count = Math.min(bytes.length, this.inner.length - this.at);
    this.inner.set(bytes.subarray(0, count), this.at);
    this.at += count;
    return count;
  }

  writeAll(this: Pinned<Cursor>, bytes: Bytes): true | null {
    const write = this.write(bytes);
    if (write === null) return null;
    if (write < bytes.length) return null;
    return true;
  }
}

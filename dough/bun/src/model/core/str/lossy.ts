"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { invalidUtf8Length, validUtf8Length } from "../../../../rust/highway.ts";

export class Utf8Chunks implements Value {
  constructor(public rest: Bytes) {}

  next(this: Pinned<Utf8Chunks>): Utf8Chunk | null {
    if (this.rest.length === 0) return null;
    const at = validUtf8Length(this.rest);
    const valid = this.rest.subarray(0, at);
    const rest = this.rest.subarray(at);
    const at2 = invalidUtf8Length(rest);
    const invalid = rest.subarray(0, at2);
    const rest2 = rest.subarray(at2);
    this.rest = rest2;
    return new Utf8Chunk(valid, invalid);
  }
}

export class Utf8Chunk implements Value {
  constructor(
    readonly valid: Bytes,
    readonly invalid: Bytes,
  ) {}
}

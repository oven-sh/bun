"use on demand";
import { zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { int, latin1Word, store16, store32, store64 } from "dough";

/** It leaves a byte of 16 for the tag of the element. */
export class Token implements Value {
  constructor(
    readonly first: u64,
    readonly second: u32,
    readonly last: u16,
    readonly len: u8,
  ) {}

  equals(token: Token): boolean {
    return this.first === token.first && this.second === token.second && this.last === token.last && this.len === token.len;
  }

  static new(text: string): Token | null {
    "use inline";
    if (text.length > 14) return null;
    const rest = latin1Word(text, 8);
    return new Token(latin1Word(text, 0), int(rest & 0xffffffffn), int((rest >> 32n) & 0xffffn), text.length & 255);
  }

  asBytes(): Bytes {
    "use inline";
    return this.padded().subarray(0, this.len);
  }

  padded(): Bytes {
    "use inline";
    const bytes = zeros(14);
    store64(bytes, 0, this.first);
    store32(bytes, 8, this.second);
    store16(bytes, 12, this.last);
    return bytes;
  }
}

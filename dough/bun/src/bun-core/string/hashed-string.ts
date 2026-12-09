"use on demand";
import { type Bytes, NOTHING, isSame } from "../../../rust/bytes.ts";
import { int } from "dough";
import { hash } from "../../wyhash/index.ts";

export class HashedString implements Value {
  constructor(
    readonly buf: Bytes,
    readonly hash: u32,
  ) {}

  eqlBytes(other: Bytes): boolean {
    "use inline";
    return this.buf.length === other.length && int(hash(other) & 0xffffffffn) === this.hash && isSame(this.buf, other);
  }
}

export const HASHED_STRING_EMPTY: HashedString = new HashedString(NOTHING, 0);

export function hashedStringInit(buf: Bytes): HashedString {
  "use inline";
  return new HashedString(buf, int(hash(buf) & 0xffffffffn));
}

export function hashedStringInitNoHash(buf: Bytes): HashedString {
  return new HashedString(buf, 0);
}

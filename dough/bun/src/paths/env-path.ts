"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { DELIMITER, withoutTrailingSep } from "./index.ts";

function trimPathDelimiters(input: Bytes): Bytes {
  let trimmed = input;
  while (trimmed.length !== 0 && trimmed[0] === DELIMITER) trimmed = trimmed.subarray(1);
  while (trimmed.length !== 0 && trimmed[trimmed.length - 1] === DELIMITER) trimmed = trimmed.subarray(0, trimmed.length - 1);
  return trimmed;
}

export class EnvPath implements Value {
  constructor(readonly buf: Inline<Pinned<Buf>>) {}

  static initCapacity(capacity: usize): EnvPath {
    "use inline";
    // `Vec.withCapacity` aborts on OOM under the global mimalloc allocator.
    return new EnvPath(new Buf(capacity));
  }

  slice(this: Pinned<EnvPath>): Bytes {
    return this.buf.bytes();
  }

  append(this: Pinned<EnvPath>, input: Bytes): void {
    const trimmed = withoutTrailingSep(trimPathDelimiters(input));
    if (trimmed.length === 0) return;
    if (this.buf.length !== 0) {
      this.buf.reserve(trimmed.length + 1);
      this.buf.push(DELIMITER);
      this.buf.add(trimmed);
    } else {
      this.buf.add(trimmed);
    }
  }
}

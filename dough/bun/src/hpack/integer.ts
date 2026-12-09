"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { int, u64, wrapU64 } from "dough";
import { HpackErrorError, ThrownHpackErrorError } from "./error.ts";
import { splitOffFirst } from "../model/core/slice.ts";

const READ_TABLE_4: Lasting<i32[]> = [0, 7, 14, 21, 28];

/** `first` holds the prefix, and `rest` is what follows it. */
export function read(first: u8, prefixBits: u32, rest: Ref<Bytes>): usize {
  "use inline";
  const full = 255 >> ((8 - prefixBits) >>> 0);
  const prefix = first & full;
  if (prefix < full) return prefix;
  let value: usize = full;
  // Enough for any `u32`.
  for (const shift of READ_TABLE_4) {
    const byte = splitOffFirst(rest);
    if (byte === null) throw new ThrownHpackErrorError(HpackErrorError.Malformed);
    value += int(wrapU64(u64(byte & 127) << u64(shift)));
    if (byte < 128) return value;
  }
  throw new ThrownHpackErrorError(HpackErrorError.Malformed);
}

/** `pattern` is what goes above the prefix. */
export function write(pattern: u8, prefixBits: u32, value: usize, put: (a: u8) => void): void {
  "use inline";
  const full = 255 >> ((8 - prefixBits) >>> 0);
  if (value < full) {
    put(pattern | (value & 255));
    return;
  }
  let rest: usize = value - full;
  put(pattern | full);
  while (rest >= 128) {
    put(128 | (rest & 255));
    rest = int(u64(rest) >> 7n);
  }
  put(rest & 255);
}

/** How many bytes `write` puts. */
export function writtenLen(prefixBits: u32, value: usize): usize {
  "use inline";
  let len: usize = 0;
  write(0, prefixBits, value, given => {
    len++;
  });
  return len;
}

// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { splitOnceChar } from "./core-string-immutable.ts";

/** Splits at the first `separator`. The second part is `None` if there is no `separator`. */
export function cstringSplitOnce(text: Bytes, separator: u8): [Bytes, Bytes | null] {
  const x: [Bytes, Bytes] | null = splitOnceChar(text, separator);
  if (x !== null) {
    const before: Bytes = x[0];
    const after: Bytes = x[1];
    return [before, after];
  }
  return [text, null];
}

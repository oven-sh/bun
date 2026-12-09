// Made by tools/from-rust/bun.sh.
import { unreachable } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";

/** Borrows `buf[..len]`. Panics unless `buf[len]` is a NUL. */
export function zStrFromBuf(buf: Bytes, len: usize): Bytes {
  "use inline";
  if (!(len < buf.length && buf[len] === 0)) unreachable();
  return buf.subarray(0, len);
}

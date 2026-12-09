// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { pinned } from "../rust/vec.ts";
import { BorrowedBufU8 } from "./records.ts";

export function borrowedCursorWithUnfilledBuf_U8BoolFn(
  cpu: D,
  borrowedCursor: Pinned<BorrowedBufU8>,
  useIt: (a: Pinned<BorrowedBufU8>) => boolean,
): boolean {
  const from = borrowedCursor.filled;
  const rest = pinned(new BorrowedBufU8(borrowedCursor.buf.subarray(from), 0));
  const result = useIt(rest);
  borrowedCursor.filled = from + rest.filled;
  return result;
}

export function borrowedCursorAppend_U8(cpu: D, borrowedCursor: Pinned<BorrowedBufU8>, buf: Uint8Array): void {
  const from = borrowedCursor.filled;
  borrowedCursor.buf.set(buf, from);
  borrowedCursor.filled += buf.length;
}

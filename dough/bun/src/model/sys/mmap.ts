"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { i64, wrapU64 } from "dough";
import type { Fd } from "../../bun-core/util.ts";
import { borrow } from "./file.ts";

export function newMmap(len: usize, prot: i32, given: i32, fd: Fd, offset: i64): Bytes | null {
  if (prot !== 1) unreachable();
  const bytes = pinned(Buf.filled(len, 0));
  borrow(fd).preadAll(bytes.bytes(), wrapU64(offset));
  return bytes.bytes();
}

export function mmapSize(self: Bytes | null): usize {
  return self!.length;
}

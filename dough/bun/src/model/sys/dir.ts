"use on demand";
import type { Fd } from "../../bun-core/util.ts";
import { Dir } from "../../sys/dir.ts";

export function borrow(fd: Fd): Pinned<Dir> {
  return new Dir(fd);
}

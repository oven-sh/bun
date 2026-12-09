"use on demand";
import { FileFile as File } from "../../ahead.ts";
import type { Fd } from "../../bun-core/util.ts";

export function borrow(fd: Fd): Pinned<File> {
  return new File(fd);
}

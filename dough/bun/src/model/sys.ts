"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { systemNewEvent, systemReadNow, systemWriteNow } from "../../rust/calls.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { systemEnvironment, systemTerminalSize } from "../../rust/system.ts";
import { mappedList, pinned } from "../../rust/vec.ts";
import { i64, int } from "dough";
import { SysErrorError, TAG_open, TAG_read, TAG_write, ThrownSysErrorError, pwrite } from "../ahead.ts";
import { cStrRefFromSliceWithNul } from "../bun-core/c-str-list.ts";
import { Winsize } from "../bun-core/tty.ts";
import { type Fd, fdFromNative } from "../bun-core/util.ts";
import type { BorrowedBuf } from "./core/io/borrowed-buf.ts";
import type { Tag } from "../sys/index.ts";

export function bunSysTtyWinsize(fd: Fd): Winsize | null {
  "use inline";
  const size = systemTerminalSize(fd);
  return size >= 0 ? new Winsize(int(i64(size) >> 16n) & 0xffff, size & 0xffff) : null;
}

export function environ(): Lasting<Bytes[]> {
  return mappedList<Bytes, Bytes>(systemEnvironment().all(), item => cStrRefFromSliceWithNul(item)).all();
}

export function pwritev(fd: Fd, parts: Lasting<Bytes[]>, at: i64): usize {
  const all = mappedList<Bytes, Bytes>(parts, item => item);
  const buf = pinned(new Buf());
  for (const item of all.all()) buf.add(item);
  return pwrite(fd, buf.bytes(), at);
}

export function eventfd(count: u32, given: i32): Fd {
  "use inline";
  const made = systemNewEvent(count);
  if (made < 0) throw new ThrownSysErrorError(SysErrorError.fromCodeInt((0 - made) | 0, TAG_open));
  return fdFromNative(made | 0);
}

function unlessUnsupported(result: int, call: Tag, fd: Fd): usize | null {
  const errno = (0 - result) | 0;
  if (result >= 0) return usizeOfInt(result);
  switch (errno) {
    case 38:
    case 95:
    case 1:
    case 13:
      return null;
  }
  throw new ThrownSysErrorError(SysErrorError.fromCodeInt(errno, call).withFd(fd));
}

export function readNowaitBuf(fd: Fd, cursor: Pinned<BorrowedBuf<u8, Bytes>>): usize | null {
  "use inline";
  const result = systemReadNow(fd, cursor.buf.subarray(cursor.filled));
  cursor.filled += usizeOfInt(Math.max(result, 0));
  return unlessUnsupported(result, TAG_read, fd);
}

export function writeNowait(fd: Fd, buf: Bytes): usize | null {
  return unlessUnsupported(systemWriteNow(fd, buf), TAG_write, fd);
}

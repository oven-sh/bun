"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { type Fd, fdStdioTag } from "../bun-core/util.ts";
import { ThrownI32 } from "../common/records.ts";
import { borrow } from "../model/sys/dir.ts";
import { close } from "../model/sys/linux-syscall.ts";
import { SysErrorError } from "./error.ts";
import { TAG_close, mkdirRecursiveAt } from "./index.ts";

export function fdClose(self: Fd): void {
  fdCloseAllowingBadFileDescriptor(self, null);
}

function fdCloseAllowingBadFileDescriptor(self: Fd, returnAddress: usize | null): Pinned<SysErrorError> | null {
  "use inline";
  if (fdStdioTag(self) !== null) return null;
  return fdCloseAllowingStandardIo(self, returnAddress);
}

export function fdCloseAllowingStandardIo(self: Fd, returnAddress: usize | null): Pinned<SysErrorError> | null {
  // probably a UAF
  // Format the file descriptor for logging BEFORE closing it.
  // Otherwise the file descriptor is always invalid after closing it.
  // Stack slice, no heap.
  // It decodes to ntdll's handle; `close(AT_FDCWD)` is EBADF too.
  // Node.js does not close the standard descriptors either.
  // safe: by-value `HANDLE` only; bad/stale handle →
  // `STATUS_INVALID_HANDLE`, never UB (mirrors POSIX
  // `close(fd)` → `EBADF`, which is `safe fn` in
  // `safe_libc`).
  const result = close(self);
  if (result instanceof ThrownI32 && result.error === 9) {
    // Raw `SYS_close` via rustix — no glibc wrapper (which is a
    // pthread cancellation point). Never retry on EINTR.
    return new SysErrorError(/* errno */ 9 + 0, /* fd */ self, /* path */ NOTHING, /* syscall */ TAG_close, /* dest */ NOTHING);
  }
  return null;
}

export function fdMakePathU8(self: Fd, subpath: Bytes): void {
  "use inline";
  // Port of `bun.makePath` — `mkdirat` walking up parents on ENOENT.
  mkdirRecursiveAt(self, subpath);
}

export function fdDeleteTree(self: Fd, subpath: Bytes): void {
  "use inline";
  // Non-owning view: `self` is the caller's fd; we must not close it.
  borrow(self).deleteTree(subpath);
}

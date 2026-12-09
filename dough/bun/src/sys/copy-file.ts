"use on demand";
import { zeros } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { loadWord, swapWord } from "../../rust/threads.ts";
import { pinned } from "../../rust/vec.ts";
import { Atomic, int, u64, wrapU64 } from "dough";
import { BUN_CONFIG_DISABLE_IOCTL_FICLONERANGE, BUN_CONFIG_DISABLE_COPY_FILE_RANGE } from "../bun-core/env-var.ts";
import { linuxKernelVersion } from "../bun-core/global.ts";
import { type Fd, fdFromNative } from "../bun-core/util.ts";
import { SystemErrno, isizeGetErrno } from "../errno/linux-errno.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { ioctlFiclone } from "../model/sys/linux.ts";
import { copyFileRange as sysCopyFileRange, readBuf, sendfile, write } from "./index.ts";

export type LinuxCopyFileState = u8;

export function linuxCopyFileStateDefault(): LinuxCopyFileState {
  return 0;
}

export function copyFileWithState(in_: Fd, out: Fd, copyFileState: Ref<LinuxCopyFileState>): void {
  // The source file is not a directory, symbolic link, or regular file.
  // Try with the fallback path before giving up.
  // Per-fd bit; the other bits persist across files in a tree walk.
  copyFileState.value &= ~LINUX_COPY_FILE_STATE_HAS_HINTED_SEQUENTIAL & 255;
  if (
    canUseIoctlFiclone() &&
    (copyFileState.value & LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV) !== LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV &&
    (copyFileState.value & LINUX_COPY_FILE_STATE_HAS_IOCTL_FICLONE_FAILED) !== LINUX_COPY_FILE_STATE_HAS_IOCTL_FICLONE_FAILED
  ) {
    // We only check once if the ioctl is supported, and cache the result.
    // EXT4 does not support FICLONE.
    const rc = ioctlFiclone(out, in_);
    // the ordering is flipped but it is consistent with other system calls.
    switch (isizeGetErrno(rc)) {
      case SystemErrno.SUCCESS:
        // FreeBSD 13+ has copy_file_range(2). Unlike Linux, we don't need
        // kernel-version probing — our minimum is 14.0.
        // Cross-filesystem or unsupported fd type — fall back to r/w loop.
        // macOS has no posix_fadvise; FreeBSD's matches Linux semantics.
        return;
      case SystemErrno.EXDEV:
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV;
        break;
      case SystemErrno.EINTR:
        break;
      case SystemErrno.EACCES:
      case SystemErrno.EBADF:
      case SystemErrno.EINVAL:
      case SystemErrno.ENOTSUP:
      case SystemErrno.ENOSYS:
      case SystemErrno.EPERM: {
        // Don't worry about EINTR here.
        // On Linux EOPNOTSUPP == ENOTSUP.
        const old = (int(swapWord(CAN_USE_IOCTL_FICLONE, u64(-1 >>> 0)) & 4294967295n) << 0) >> 0;
        // Failed for some other reason
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_IOCTL_FICLONE_FAILED;
        break;
      }
      default:
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_IOCTL_FICLONE_FAILED;
    }
  }
  // Try copy_file_range first as that works at the FS level and is the
  // most efficient method (if available).
  let offset: u64 = 0n;
  for (;;) {
    // The kernel checks the u64 value `offset+count` for overflow, use
    // a 32 bit value so that the syscall won't return EINVAL except for
    // impossibly large files (> 2^64-1 - 2^32-1).
    const amt = copyFileRange(in_, out, 0x7ffffffe, 0, copyFileState);
    // Terminate when no data was copied
    if (amt === 0) break;
    offset = wrapU64(offset + u64(amt));
  }
}

export function copyFile(in_: Fd, out: Fd): void {
  "use inline";
  let state: LinuxCopyFileState = linuxCopyFileStateDefault();
  const ref = new Ref<u8>(state);
  try {
    copyFileWithState(in_, out, ref);
  } finally {
    state = ref.value;
  }
}

const CAN_USE_COPY_FILE_RANGE = new Atomic(u64(0 >>> 0));

function canUseCopyFileRangeSyscall(): boolean {
  const result = (int(loadWord(CAN_USE_COPY_FILE_RANGE) & 4294967295n) << 0) >> 0;
  if (result === 0) {
    // This flag mostly exists to make other code more easily testable.
    if (BUN_CONFIG_DISABLE_COPY_FILE_RANGE.get() ?? false) {
      const old = (int(swapWord(CAN_USE_COPY_FILE_RANGE, u64(-1 >>> 0)) & 4294967295n) << 0) >> 0;
      return false;
    }
    if (kernelAtLeast(4, 5)) {
      const old = (int(swapWord(CAN_USE_COPY_FILE_RANGE, u64(1 >>> 0)) & 4294967295n) << 0) >> 0;
      return true;
    }
    const old = (int(swapWord(CAN_USE_COPY_FILE_RANGE, u64(-1 >>> 0)) & 4294967295n) << 0) >> 0;
    return false;
  }
  return result === 1;
}

const CAN_USE_IOCTL_FICLONE = new Atomic(u64(0 >>> 0));

function canUseIoctlFiclone(): boolean {
  const result = (int(loadWord(CAN_USE_IOCTL_FICLONE) & 4294967295n) << 0) >> 0;
  if (result === 0) {
    // This flag mostly exists to make other code more easily testable.
    if (BUN_CONFIG_DISABLE_IOCTL_FICLONERANGE.get() ?? false) {
      const old = (int(swapWord(CAN_USE_IOCTL_FICLONE, u64(-1 >>> 0)) & 4294967295n) << 0) >> 0;
      return false;
    }
    if (kernelAtLeast(4, 5)) {
      const old = (int(swapWord(CAN_USE_IOCTL_FICLONE, u64(1 >>> 0)) & 4294967295n) << 0) >> 0;
      return true;
    }
    const old = (int(swapWord(CAN_USE_IOCTL_FICLONE, u64(-1 >>> 0)) & 4294967295n) << 0) >> 0;
    return false;
  }
  return result === 1;
}

function copyFileRange(in_: i32, out: i32, len: usize, flags: u32, copyFileState: Ref<LinuxCopyFileState>): usize {
  if (
    canUseCopyFileRangeSyscall() &&
    (copyFileState.value & LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV) !== LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV &&
    (copyFileState.value & LINUX_COPY_FILE_STATE_HAS_COPY_FILE_RANGE_FAILED) !== LINUX_COPY_FILE_STATE_HAS_COPY_FILE_RANGE_FAILED
  ) {
    for (;;) {
      const rc = sysCopyFileRange(in_, null, out, null, len, flags);
      switch (isizeGetErrno(rc)) {
        case SystemErrno.SUCCESS:
          return usizeOfInt(rc);
        case SystemErrno.EINVAL:
          // these may not be regular files, try fallback
          // support for cross-filesystem copy added in Linux 5.3
          // and even then, it is frequently not supported.
          // syscall added in Linux 4.5, use fallback
          // On Linux EOPNOTSUPP == ENOTSUP.
          copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_COPY_FILE_RANGE_FAILED;
          break;
        case SystemErrno.EXDEV:
          copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV;
          copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_COPY_FILE_RANGE_FAILED;
          break;
        case SystemErrno.ENOTSUP:
        case SystemErrno.ENOSYS: {
          copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_COPY_FILE_RANGE_FAILED;
          const old = (int(swapWord(CAN_USE_COPY_FILE_RANGE, u64(-1 >>> 0)) & 4294967295n) << 0) >> 0;
          break;
        }
        case SystemErrno.EINTR:
          continue;
        default:
          // failed for some other reason
          copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_COPY_FILE_RANGE_FAILED;
      }
      break;
    }
  }
  while ((copyFileState.value & LINUX_COPY_FILE_STATE_HAS_SENDFILE_FAILED) !== LINUX_COPY_FILE_STATE_HAS_SENDFILE_FAILED) {
    const rc = sendfile(out, in_, null, len);
    switch (isizeGetErrno(rc)) {
      case SystemErrno.SUCCESS:
        return usizeOfInt(rc);
      case SystemErrno.EINTR:
        continue;
      case SystemErrno.EINVAL:
        // these may not be regular files, try fallback
        // This shouldn't happen?
        // they might not support it
        // On Linux EOPNOTSUPP == ENOTSUP.
        // failed for some other reason, fallback to read-write loop
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_SENDFILE_FAILED;
        break;
      case SystemErrno.EXDEV:
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV;
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_SENDFILE_FAILED;
        break;
      case SystemErrno.ENOTSUP:
      case SystemErrno.ENOSYS:
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_SENDFILE_FAILED;
        break;
      default:
        copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_SENDFILE_FAILED;
    }
    break;
  }
  // The read/write loop below is called once per 32 KiB chunk; hint once
  // up front so the kernel doubles its readahead window. Best-effort.
  if ((copyFileState.value & LINUX_COPY_FILE_STATE_HAS_HINTED_SEQUENTIAL) !== LINUX_COPY_FILE_STATE_HAS_HINTED_SEQUENTIAL)
    copyFileState.value |= LINUX_COPY_FILE_STATE_HAS_HINTED_SEQUENTIAL;
  return copyFileReadWriteLoop(in_, out, len);
}

function copyFileReadWriteLoop(in_: i32, out: i32, len: usize): usize {
  const stackBuf = zeros(32768);
  const adjustedCount = Math.min(0x8000, len);
  const buf = pinned(new BorrowedBuf<u8, Bytes>(stackBuf.subarray(0, adjustedCount), 0));
  const amtRead = readBuf(fdFromNative(in_), buf);
  let remain = buf.buf.subarray(0, buf.filled);
  while (remain.length !== 0) {
    const wrote = write(fdFromNative(out), remain);
    if (wrote === 0) break;
    remain = remain.subarray(wrote);
  }
  return amtRead - remain.length;
}

/**
 * Same probe as `kernelVersion()`,
 * routed through `linuxKernelVersion()` so this crate stays leaf.
 * Compare is lexicographic on major→minor→patch, with patch defaulting to 0
 * in the comparand.
 */
function kernelAtLeast(major: u32, minor: u32): boolean {
  "use inline";
  const v = linuxKernelVersion();
  return (orderOf(v.major, major) || orderOf(v.minor, minor) || orderOf(v.patch, 0)) >= 0;
}

const LINUX_COPY_FILE_STATE_HAS_COPY_FILE_RANGE_FAILED: LinuxCopyFileState = 1 << 2;

/** Per-fd, not per-tree: cleared on entry to `copyFileWithState`. */
const LINUX_COPY_FILE_STATE_HAS_HINTED_SEQUENTIAL: LinuxCopyFileState = 1 << 4;

const LINUX_COPY_FILE_STATE_HAS_IOCTL_FICLONE_FAILED: LinuxCopyFileState = 1 << 1;

/**
 * This is the most important flag for reducing the system call count
 * When copying files from one folder to another, if we see EXDEV once
 * there's a very good chance we will see it for every file thereafter in that folder.
 * So we should remember whether or not we saw it and keep the state for roughly one directory tree.
 */
const LINUX_COPY_FILE_STATE_HAS_SEEN_EXDEV: LinuxCopyFileState = 1 << 0;

const LINUX_COPY_FILE_STATE_HAS_SENDFILE_FAILED: LinuxCopyFileState = 1 << 3;

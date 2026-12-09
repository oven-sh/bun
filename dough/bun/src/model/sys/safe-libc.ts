"use on demand";
import {
  systemChangeModeOf,
  systemChangeOwnerOf,
  systemPipe,
  systemReserve,
  systemResize,
  systemSetMask,
  systemSocketPair,
} from "../../../rust/calls.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { maxI64 } from "../../../rust/integers.ts";
import { systemChangeDirectory, systemIsTerminal, systemSeek } from "../../../rust/system.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, i64, int } from "dough";
import { ThrownSysErrorError, getFdPath } from "../../ahead.ts";
import { ERRNO } from "../core/ffi.ts";
import { checked } from "../libc/unix.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";

export function fallocate(fd: i32, mode: i32, offset: i64, len: i64): i32 {
  "use inline";
  return checked(systemReserve(fd, offset, len)) | 0;
}

export function fchmod(fd: i32, mode: u32): i32 {
  "use inline";
  return checked(systemChangeModeOf(fd, mode)) | 0;
}

export function fchown(fd: i32, uid: u32, gid: u32): i32 {
  "use inline";
  return checked(systemChangeOwnerOf(fd, uid, gid)) | 0;
}

export function ftruncate(fd: i32, len: i64): i32 {
  "use inline";
  return checked(systemResize(fd, len)) | 0;
}

export function isatty(fd: i32): i32 {
  return bitOf(systemIsTerminal(fd));
}

export function umask(mode: u32): u32 {
  return systemSetMask(mode);
}

export function fchdir(fd: i32): i32 {
  const buf = pinned(pathBufferPoolGet());
  try {
    const path = caught(() => getFdPath(fd, buf.buf), ThrownSysErrorError);
    if (!!(path instanceof ThrownSysErrorError)) return -1;
    return checked(systemChangeDirectory(path)) | 0;
  } finally {
    buf.drop();
  }
}

function safeLibcBoth(given: [i32, i32], fds: Ref<[i32, i32]>): i32 {
  const [a, b] = given;
  fds.value = [a, b];
  return checked(Math.min(a, 0)) | 0;
}

export function pipe(fds: Ref<[i32, i32]>): i32 {
  return safeLibcBoth(systemPipe(), fds);
}

export function socketpair(given: i32, kind: i32, given2: i32, fds: Ref<[i32, i32]>): i32 {
  return safeLibcBoth(systemSocketPair(kind), fds);
}

export function lseek(fd: i32, offset: i64, whence: i32): i64 {
  "use inline";
  const result = systemSeek(fd, offset, whence);
  if (result < 0n) {
    const mine = ERRNO();
    mine.value = int(-result & 0xffffffffn) | 0;
  }
  return maxI64(result, -1n);
}

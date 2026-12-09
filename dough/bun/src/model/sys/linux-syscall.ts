"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { systemCopyRest, systemOpenHow, systemOpenProcess, systemSendRest } from "../../../rust/calls.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import {
  systemAccess,
  systemClose,
  systemDescribe,
  systemDescribed,
  systemEntries,
  systemOpen,
  systemRead,
  systemWrite,
} from "../../../rust/system.ts";
import { i64, int, u64, wrapU64 } from "dough";
import { BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH } from "../../bun-core/env-var.ts";
import { type Fd, fdCwd } from "../../bun-core/util.ts";
import { ThrownI32 } from "../../common/records.ts";
import { ERRNO } from "../core/ffi.ts";
import { checked } from "../libc/unix.ts";
import { Stat } from "../libc/unix/linux-like/linux.ts";
import type { ResolveFlags } from "../rustix/backend/fs/types.ts";
import { isAndroidKernel } from "../../sys/linux-syscall.ts";

function count(result: int): usize | ThrownI32 {
  "use inline";
  if (result < 0) return new ThrownI32((0 - result) | 0);
  return usizeOfInt(result);
}

function described(result: i32): Pinned<Stat> | ThrownI32 {
  const count2 = count(result);
  if (count2 instanceof ThrownI32) return count2;
  return new Stat(
    /* stDev */ wrapU64(systemDescribed(0)),
    /* stIno */ wrapU64(systemDescribed(1)),
    /* stNlink */ wrapU64(systemDescribed(2)),
    /* stMode */ int(systemDescribed(3) & 0xffffffffn),
    /* stUid */ int((systemDescribed(3) >> 32n) & 0xffffffffn),
    /* stGid */ int(systemDescribed(4) & 0xffffffffn),
    /* stSize */ systemDescribed(6),
    /* stBlksize */ systemDescribed(7),
    /* stBlocks */ systemDescribed(8),
    /* stAtime */ systemDescribed(9),
    /* stAtimeNsec */ systemDescribed(10),
    /* stMtime */ systemDescribed(11),
    /* stMtimeNsec */ systemDescribed(12),
    /* stCtime */ systemDescribed(13),
    /* stCtimeNsec */ systemDescribed(14),
  );
}

export function openat(dir: Fd, path: Bytes, flags: i32, mode: u32): Fd | ThrownI32 {
  "use inline";
  const result = count(systemOpen(dir, path, flags, mode));
  if (result instanceof ThrownI32) return result;
  return result | 0;
}

export function canResolveBeneath(): boolean {
  "use inline";
  return !isAndroidKernel() && !(BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH.get() ?? false);
}

export function openat2(dir: Fd, path: Bytes, flags: i32, mode: u32, resolve: ResolveFlags): Fd | ThrownI32 {
  if (!canResolveBeneath()) return new ThrownI32(38);
  const result = count(systemOpenHow(dir, path, wrapU64(i64(flags)), u64(mode), resolve));
  if (result instanceof ThrownI32) return result;
  return result | 0;
}

export function pidfdOpen(pid: i32, given: u32): Fd | ThrownI32 {
  "use inline";
  const result = count(systemOpenProcess(pid));
  if (result instanceof ThrownI32) return result;
  return result | 0;
}

export function sendfile(outFd: i32, inFd: i32, offset: Gc<Ref<i64>> | null, count: usize): int {
  "use inline";
  if (offset !== null) unreachable();
  return checked(systemSendRest(outFd, inFd, count));
}

export function copyFileRange(from: i32, offIn: Gc<Ref<i64>> | null, to: i32, offOut: Gc<Ref<i64>> | null, len: usize, given: u32): int {
  "use inline";
  if (!(offIn === null && offOut === null)) unreachable();
  return checked(systemCopyRest(from, to, len));
}

export function close(fd: i32): true | ThrownI32 {
  "use inline";
  const outcome = count(systemClose(fd));
  if (outcome instanceof ThrownI32) return outcome;
  return true;
}

export function read(fd: Fd, buf: Bytes): usize | ThrownI32 {
  "use inline";
  const result = count(systemRead(fd, buf, -1));
  if (result instanceof ThrownI32) return result;
  return result;
}

const FARTHEST: i64 = 0x400000000000n;

export function pread(fd: Fd, buf: Bytes, off: i64): usize | ThrownI32 {
  "use inline";
  const result = count(off < 0n ? -22 : systemRead(fd, buf, int(off < FARTHEST ? off : FARTHEST)));
  if (result instanceof ThrownI32) return result;
  return result;
}

export function write(fd: Fd, buf: Bytes): usize | ThrownI32 {
  "use inline";
  const result = count(systemWrite(fd, buf, -1));
  if (result instanceof ThrownI32) return result;
  return result;
}

export function pwrite(fd: Fd, buf: Bytes, off: i64): usize | ThrownI32 {
  "use inline";
  const result = count(off < 0n ? -22 : systemWrite(fd, buf, int(off < FARTHEST ? off : FARTHEST)));
  if (result instanceof ThrownI32) return result;
  return result;
}

export function fstat(fd: Fd): Pinned<Stat> | ThrownI32 {
  "use inline";
  const result = described(systemDescribe(fd, null, 0));
  if (result instanceof ThrownI32) return result;
  return result;
}

export function stat(path: Bytes): Pinned<Stat> | ThrownI32 {
  "use inline";
  const result = fstatat(fdCwd(), path, 0);
  if (result instanceof ThrownI32) return result;
  return result;
}

export function lstat(path: Bytes): Pinned<Stat> | ThrownI32 {
  "use inline";
  const result = fstatat(fdCwd(), path, 0x100);
  if (result instanceof ThrownI32) return result;
  return result;
}

export function fstatat(dir: Fd, path: Bytes, flags: i32): Pinned<Stat> | ThrownI32 {
  "use inline";
  const result = described(systemDescribe(dir, path, flags));
  if (result instanceof ThrownI32) return result;
  return result;
}

export function faccessat(dir: Fd, path: Bytes, mode: i32): true | ThrownI32 {
  "use inline";
  const outcome = count(systemAccess(dir, path, mode));
  if (outcome instanceof ThrownI32) return outcome;
  return true;
}

export function getdents64(fd: Fd, buf: Bytes): int {
  "use inline";
  const result = systemEntries(fd, buf);
  if (result < 0) {
    const mine = ERRNO();
    mine.value = (0 - result) | 0;
  }
  return Math.max(result, -1);
}

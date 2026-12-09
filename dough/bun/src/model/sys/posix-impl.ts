"use on demand";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import {
  systemAttribute,
  systemAttributes,
  systemChangeMode,
  systemChangeTimes,
  systemDuplicate,
  systemFlags,
  systemReceive,
  systemRename,
  systemSend,
  systemSetFlags,
} from "../../../rust/calls.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, pinned, sortPart } from "../../../rust/vec.ts";
import { int, letters } from "dough";
import {
  SysErrorError,
  TAG_fcntl,
  TAG_fgetxattr,
  TAG_flistxattr,
  TAG_futimens,
  TAG_lchmod,
  TAG_rename,
  TAG_utimensat,
  ThrownSysErrorError,
  lchmodNoFchmodat2,
  renameModeInt,
  stat,
} from "../../ahead.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { type Fd, ZSTR_EMPTY } from "../../bun-core/util.ts";
import { ThrownI32 } from "../../common/records.ts";
import { checked } from "../libc/unix.ts";
import type { RenameMode, Tag, TimeLike } from "../../sys/index.ts";
import { isAndroidKernel } from "../../sys/linux-syscall.ts";

function told(result: int, call: Tag, path: Bytes): void {
  if (result < 0) throw new ThrownSysErrorError(SysErrorError.fromCodeInt((0 - result) | 0, call).withPath(path));
}

export function renameat2(fromDir: Fd, from: Bytes, toDir: Fd, to: Bytes, mode: RenameMode): void {
  told(systemRename(fromDir, from, toDir, to, renameModeInt(mode)), TAG_rename, from);
}

export function lchmod(path: Bytes, mode: u32): void {
  "use inline";
  const missing = 0 - 38;
  const result = isAndroidKernel() ? missing : systemChangeMode(-100, path, mode, true);
  if (result === missing) {
    lchmodNoFchmodat2(path, mode);
    return;
  }
  told(result, TAG_lchmod, path);
}

export function futimens(fd: Fd, atime: TimeLike, mtime: TimeLike): void {
  "use inline";
  told(systemChangeTimes(fd, null, [atime.sec, atime.nsec, mtime.sec, mtime.nsec], 0), TAG_futimens, ZSTR_EMPTY);
}

export function lutimensat(dir: Fd, path: Bytes, atime: TimeLike, mtime: TimeLike): void {
  const times = atime.sec;
  const atimeTimes = atime.nsec;
  const mtimeTimes = mtime.sec;
  const times2 = mtime.nsec;
  told(systemChangeTimes(dir, path, [times, atimeTimes, mtimeTimes, times2], 0x100), TAG_utimensat, path);
}

export function utimens(path: Bytes, atime: TimeLike, mtime: TimeLike): void {
  const times = atime.sec;
  const atimeTimes = atime.nsec;
  const mtimeTimes = mtime.sec;
  const times2 = mtime.nsec;
  told(systemChangeTimes(-100, path, [times, atimeTimes, mtimeTimes, times2], 0), TAG_utimensat, path);
}

export function fcntlUnchecked(fd: Fd, cmd: i32, arg: int): int {
  let result: int;
  matched: {
    switch (cmd) {
      case 3:
        result = systemFlags(fd);
        break matched;
      case 4:
        result = systemSetFlags(fd, arg);
        break matched;
      case 1030:
        result = systemDuplicate(fd, arg | 0);
        break matched;
      case 1:
        result = 1;
        break matched;
      case 2:
        if (arg !== 0) {
          result = 0;
          break matched;
        }
        break;
    }
    result = 0 - 22;
  }
  if (result < 0) throw new ThrownSysErrorError(SysErrorError.fromCodeInt((0 - result) | 0, TAG_fcntl).withFd(fd));
  return result;
}

/** The kernel gives no more than 64 KB. */
function written(call: (a: Bytes) => int): Pinned<Buf> | ThrownI32 {
  let buffer: Pinned<Buf> = Buf.filled(0x100, 0);
  let size: int = call(buffer.bytes());
  if (size === 0 - 34) {
    buffer = Buf.filled(0x10000, 0);
    size = call(buffer.bytes());
  }
  if (!(size >= 0 && size <= 0x7fffffffffff)) return new ThrownI32((0 - size) | 0);
  buffer.truncate(size);
  return buffer;
}

export function extendedAttributes(fd: Fd): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const listed = written(into => systemAttributes(fd, into));
  if (listed instanceof ThrownI32 && listed.error === 95) return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
  let e: ThrownI32;
  if (listed instanceof ThrownI32) {
    e = listed;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_flistxattr));
  }
  const all = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  const iterator = split(listed.bytes(), letters("\u0000"));
  for (;;) {
    const name = iterator.iteratorNext();
    if (name === null) break;
    if (name.length === 0) continue;
    const value = written(into => systemAttribute(fd, name, into));
    const x = pinned(Buf.of(name));
    let e: ThrownI32;
    if (value instanceof ThrownI32) {
      e = value;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_fgetxattr));
    }
    all.push([x, value]);
  }
  sortPart(all.room, 0, all.length, (x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const buffer3 = x[1];
    const buffer4 = y[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(buffer3.bytes(), buffer4.bytes());
  });
  return all.moved();
}

export function sysRecv(fd: i32, buf: Bytes, flags: i32): int {
  "use inline";
  return checked(systemReceive(fd, buf, flags));
}

export function sysSend(fd: i32, buf: Bytes, flags: i32): int {
  "use inline";
  return checked(systemSend(fd, buf, flags));
}

export function isExecutableFilePath(path: Bytes): boolean {
  const result = caught(() => stat(path), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) return false;
  return (result.stMode & 61440) >>> 0 === 0x8000 && (result.stMode & 64) !== 0;
}

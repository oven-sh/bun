"use on demand";
import { wrapI64 } from "dough";
import { pollOnce } from "../core/util.ts";
import type { Pollfd } from "../libc/unix.ts";
import type { GnuTimespec } from "../libc/unix/linux-like/linux.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { nap, systemAdoptOrphans, systemClone, systemEndWithParent, systemNewWatcher, systemWatch } from "../../../rust/calls.ts";
import { changeWatching } from "../../../rust/polling.ts";
import { systemRead } from "../../../rust/system.ts";
import { int, u64 } from "dough";
import { PrctlOp } from "../../ahead.ts";
import type { Fd } from "../../bun-core/util.ts";
import { checked } from "../libc/unix.ts";
import type { EpollEvent } from "../libc/unix/linux-like.ts";

export function epollCtl(poll: i32, op: i32, fd: i32, event: EpollEvent): i32 {
  "use inline";
  return checked(changeWatching(op, fd, event.events)) | 0;
}

export function epollCtlDel(poll: i32, fd: i32): i32 {
  "use inline";
  return checked(changeWatching(2, fd, 0)) | 0;
}

export function inotifyAddWatch(fd: i32, path: Bytes, mask: u32): i32 {
  "use inline";
  return checked(systemWatch(fd, path, mask)) | 0;
}

export function inotifyInit1(flags: i32): i32 {
  "use inline";
  return checked(systemNewWatcher()) | 0;
}

export function ioctlFiclone(to: Fd, from: Fd): int {
  "use inline";
  return checked(systemClone(to, from));
}

export function read(fd: i32, into: Bytes): int {
  "use inline";
  return checked(systemRead(fd, into, -1));
}

export function prctl(op: PrctlOp, arg: u64): i32 {
  "use inline";
  if (op === PrctlOp.SET_CHILD_SUBREAPER) return systemAdoptOrphans(arg !== 0n) | 0;
  if (op === PrctlOp.SET_PDEATHSIG) return systemEndWithParent(arg !== 0n) | 0;
  return 0;
}

export function ppoll(fds: Lasting<Pollfd[]>, longest: GnuTimespec): i32 {
  if (longest.tvSec > 0n || longest.tvNsec >= 0xf4240n) {
    return pollOnce(fds, int(wrapI64(wrapI64(longest.tvSec * 1000n) + wrapI64(longest.tvNsec + 0xf423fn) / 0xf4240n) & 0xffffffffn) | 0);
  }
  const found = pollOnce(fds, 0);
  if (found !== 0) return found;
  nap(int(longest.tvNsec));
  return pollOnce(fds, 0);
}

"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import {
  forgetSignal,
  handleSignal,
  systemEndWithParent,
  systemGiveTerminal,
  systemGroupNumber,
  systemGroupOfTerminal,
  systemKill,
  systemParentNumber,
  systemPoll,
  systemProcessNumber,
} from "../../../../../rust/calls.ts";
import { Ref, caught, orNull } from "../../../../../rust/core.ts";
import { at2, with2 } from "../../../../../rust/lists.ts";
import { Vec, filled, pinned, vecOf } from "../../../../../rust/vec.ts";
import { drainFd, statusFrom } from "../../../../ahead.ts";
import { FD_INVALID, type Fd } from "../../../../bun-core/util.ts";
import { EXIT_CODE } from "../../../../io/parent-death-watchdog.ts";
import { exit } from "../../../core.ts";
import { WIFSTOPPED } from "../../../libc/unix/linux-like.ts";
import { wait4 } from "../../../spawn-sys/posix-spawn/posix-spawn.ts";
import type { JobControl, Status } from "../../../../spawn/process.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../../../sys/error.ts";
import { File } from "../../../../sys/file.ts";
import { pidfdOpen } from "../../../../sys/index.ts";

export function give(it: Pinned<JobControl>, group: i32): void {
  "use inline";
  it.scriptPgid = group;
  const before = systemGroupOfTerminal();
  if (before > 0 && before === systemGroupNumber()) {
    it.prev = before;
    systemGiveTerminal(group);
  }
}

function onChildStopped(it: Pinned<JobControl>): void {
  "use inline";
  if (it.prev <= 0) return;
  systemGiveTerminal(it.prev);
  systemKill(systemProcessNumber(), 20);
  if (systemGroupOfTerminal() === systemGroupNumber()) systemGiveTerminal(it.scriptPgid);
  systemKill(0 - it.scriptPgid, 18);
}

export function ttouBlocked(group: i32): void {
  systemGiveTerminal(group);
}

export function waitLinuxSignalfd(
  child: i32,
  parent: i32,
  drainOrphans: boolean,
  jc: Pinned<JobControl>,
  out: Ref<[Pinned<Buf>, Pinned<Buf>]>,
  awaited: Ref<[Fd, Fd]>,
  files: Ref<[Pinned<File> | null, Pinned<File> | null]>,
): Status | ThrownSysErrorError | null {
  handleSignal(17, given => {});
  let handle: Pinned<File> | null;
  if (parent > 1) {
    const result: Fd | null = orNull(() => pidfdOpen(parent, 0), ThrownSysErrorError);
    handle = result !== null ? File.fromFd(result) : null;
  } else {
    handle = null;
  }
  try {
    if (parent > 1) systemEndWithParent(false);
    const options = (1 | (jc.isActive() ? 2 : 0)) >>> 0;
    let result: Status | ThrownSysErrorError;
    for (;;) {
      if (parent > 1 && systemParentNumber() !== parent) exit(EXIT_CODE);
      let status: Status | null = null;
      for (;;) {
        const found = caught(() => wait4(drainOrphans ? -1 : child, options, null), ThrownSysErrorError);
        if (!(found instanceof ThrownSysErrorError) && found.pid === child && WIFSTOPPED(found.status | 0)) {
          onChildStopped(jc);
          continue;
        }
        if (!(found instanceof ThrownSysErrorError) && found.pid === child) {
          status = statusFrom(child, found);
        } else if (!(!(found instanceof ThrownSysErrorError) && found.pid > 0)) break;
      }
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, 2]);
      const from = ref.value[0];
      const end = ref.value[1];
      let failure: Pinned<SysErrorError> | null = null;
      for (let item = from; item < end; item++) {
        const ref = new Ref<i32>(at2(awaited.value, item));
        const ref2 = new Ref<Pinned<File> | null>(at2(files.value, item));
        const refDrainFd = drainFd(ref, ref2, at2(out.value, item));
        awaited.value = with2(awaited.value, item, ref.value);
        files.value = with2(files.value, item, ref2.value);
        if (refDrainFd !== null) {
          failure = refDrainFd;
          break;
        }
      }
      if (status !== null) {
        result = status;
        break;
      }
      if (status === null && failure !== null) {
        result = new ThrownSysErrorError(failure);
        break;
      }
      const all: Lasting<i32[]> = [awaited.value[0], awaited.value[1]];
      const all2: Lasting<i32[]> = handle !== null ? [handle.handle] : [];
      const vec = pinned(new Vec<i32>());
      for (const item of all) {
        if (item === FD_INVALID) continue;
        vec.push(item);
      }
      for (const item of all2) {
        if (item === FD_INVALID) continue;
        vec.push(item);
      }
      const room = pinned(vecOf(filled<i16>(vec.length, 0)));
      systemPoll(vec.all(), vecOf<i16>(filled<i16>(vec.length, 1)).all(), room.all(), 1000);
    }
    if (parent > 1) systemEndWithParent(true);
    forgetSignal(17);
    return result;
  } finally {
    if (handle !== null) handle.drop();
  }
}

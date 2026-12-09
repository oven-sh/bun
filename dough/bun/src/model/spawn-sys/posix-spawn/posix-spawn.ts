"use on demand";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { systemEnding, systemPoll, systemStart, systemWait } from "../../../../rust/calls.ts";
import { Ref, caught } from "../../../../rust/core.ts";
import { usizeOfInt } from "../../../../rust/integers.ts";
import { untilNul } from "../../../../rust/pointers.ts";
import { systemClose, systemOpen } from "../../../../rust/system.ts";
import { Vec, filled, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { int } from "dough";
import { cStrRefToCstr } from "../../../bun-core/c-str-list.ts";
import { type Action, FileActionType } from "../../../bun-core/util.ts";
import type { Rusage } from "../../libc/unix.ts";
import { environ } from "../../sys.ts";
import { type Actions, type Attr, WaitPidResult } from "../../../spawn-sys/posix-spawn.ts";
import { SysErrorError, ThrownSysErrorError } from "../../../sys/error.ts";
import { TAG_posix_spawn, TAG_waitpid, pidfdOpen } from "../../../sys/index.ts";

function posixSpawnAll(list: Lasting<(Bytes | null)[]>): Vec<Bytes> {
  "use inline";
  const all = pinned(new Vec<Bytes>());
  for (const item of list) {
    if (item === null) continue;
    all.push(cStrRefToCstr(item));
  }
  return all.moved();
}

export function spawnZ(
  path: Bytes,
  actions: Pinned<Actions> | null,
  attr: Pinned<Attr> | null,
  argv: Lasting<(Bytes | null)[]>,
  envp: Lasting<(Bytes | null)[]> | null,
): i32 {
  const sources = pinned(vecOf(filled<i32>(3, -1)));
  const opened = pinned(new Vec<i32>());
  let result: int = 0;
  const all: Lasting<Action[]> = actions !== null ? actions.actions.all() : [];
  for (const action of all) {
    const kind = action.kind;
    let from: i32;
    let to: i32;
    if (kind === FileActionType.Dup2) {
      const at = usizeOfInt(action.fds[0]);
      from = at < sources.length && sources.room[at] >= 0 ? sources.room[at] : action.fds[0];
      to = action.fds[1];
    } else if (kind === FileActionType.Open) {
      const name = untilNul(action.path!);
      opened.push(systemOpen(-100, name, action.flags, action.mode >>> 0));
      from = opened.room[opened.length - 1];
      to = action.fds[0];
    } else {
      continue;
    }
    result = Math.min(result, from);
    sources.resize(Math.max(sources.length, usizeOfInt(to) + 1), -1);
    sources.room[usizeOfInt(to)] = from;
  }
  const words = pinned(posixSpawnAll(argv));
  if (result === 0) {
    const variables: Pinned<Vec<Bytes>> =
      envp !== null ? posixSpawnAll(envp) : mappedList<Bytes, Bytes>(environ(), item => cStrRefToCstr(item));
    const bytes = actions !== null ? actions.chdirBuf : null;
    const dir: Bytes = bytes !== null ? untilNul(bytes) : NOTHING;
    const id = (it: u32 | null): i32 => (it !== null ? it | 0 : -1);
    const how: [boolean, i32, i32, boolean, u8] =
      attr !== null
        ? [attr.detached, id(attr.uid), id(attr.gid), attr.newProcessGroup, attr.linuxPdeathsig & 255]
        : [false, -1, -1, false, 0];
    result = systemStart(path, words.all(), variables.all(), dir, sources.all(), how);
  }
  for (const fd of opened.all()) systemClose(fd);
  if (result < 0)
    throw new ThrownSysErrorError(
      SysErrorError.fromCodeInt((0 - result) | 0, TAG_posix_spawn).withPath(words.length > 0 ? words.room[0] : NOTHING),
    );
  return result | 0;
}

export function wait4(pid: i32, flags: u32, given: Gc<Ref<Rusage>> | null): WaitPidResult {
  if ((flags & 1) === 0) {
    const result = caught(() => pidfdOpen(pid, 0), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      const handle = result as i32;
      while (systemPoll([handle], [1], [0], -1) === 0 - 4) {}
      systemClose(handle);
    }
  }
  for (;;) {
    const result = systemWait(pid, flags);
    if (result >= 0) return new WaitPidResult(result | 0, systemEnding() >>> 0);
    if (((0 - result) | 0) !== 4) throw new ThrownSysErrorError(SysErrorError.fromCodeInt((0 - result) | 0, TAG_waitpid));
  }
}

"use on demand";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { untilNul } from "../../rust/pointers.ts";
import { Vec, only } from "../../rust/vec.ts";
import { u64 } from "dough";
import { Action, type Fd, FileActionType } from "../bun-core/util.ts";
import { ThrownNulError, ThrownSpawnSysErrorError } from "../common/records.ts";
import { newCString } from "../model/alloc/ffi/c-str.ts";

/** Copy a path into a NUL-terminated buffer. */
function toPosixPath(path: Bytes): Bytes {
  try {
    return newCString(path);
  } catch (e) {
    if (!(e instanceof ThrownNulError)) throw e;
    throw new ThrownSpawnSysErrorError(true);
  }
}

export class Actions implements Value {
  constructor(
    public chdirBuf: Bytes | null,
    readonly actions: Inline<Pinned<Vec<Action>>>,
    /**
     * Owns the C strings pointed to by `Action.path` for `.Open` actions.
     * `CString`'s heap buffer does not move when this Vec reallocates, so
     * raw pointers stored in `actions[i].path` remain valid for the life
     * of `Actions`.
     */
    readonly paths: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  static default(): Pinned<Actions> {
    "use inline";
    return new Actions(null, new Vec<Action>(), new Vec<Bytes>());
  }

  static init(): Pinned<Actions> {
    return Actions.default();
  }

  open(this: Pinned<Actions>, fd: Fd, path: Bytes, flags: u32, mode: i32): void {
    "use inline";
    const posixPath = toPosixPath(path);
    this.openZ(fd, untilNul(posixPath), flags, mode);
  }

  openZ(this: Pinned<Actions>, fd: Fd, path: Bytes, flags: u32, mode: i32): void {
    this.paths.push(kept(path));
    const last = this.paths.length - 1;
    if (this.paths.length === 0) unreachable();
    const nul = untilNul(this.paths.room[last]);
    this.actions.push(new Action(/* kind */ FileActionType.Open, /* path */ nul, /* fds */ [fd, 0], flags, mode));
  }

  close(this: Pinned<Actions>, fd: Fd): void {
    "use inline";
    this.actions.push(new Action(/* kind */ FileActionType.Close, /* path */ null, /* fds */ [fd, 0], /* flags */ 0, /* mode */ 0));
  }

  dup2(this: Pinned<Actions>, fd: Fd, newfd: Fd): void {
    "use inline";
    this.actions.push(new Action(/* kind */ FileActionType.Dup2, /* path */ null, /* fds */ [fd, newfd], /* flags */ 0, /* mode */ 0));
  }

  inherit(this: Pinned<Actions>, fd: Fd): void {
    this.dup2(fd, fd);
  }

  chdir(this: Pinned<Actions>, path: Bytes): void {
    // previous buffer (if any) is dropped by assignment.
    // CString::new errors on interior NUL.
    let chdirBuf: Bytes;
    try {
      chdirBuf = newCString(path);
    } catch (e) {
      if (!(e instanceof ThrownNulError)) throw e;
      throw new ThrownSpawnSysErrorError(true);
    }
    this.chdirBuf = chdirBuf;
  }
}

export class Attr implements Value {
  constructor(
    public detached: boolean,
    public newProcessGroup: boolean,
    public linuxPdeathsig: i32,
    public uid: u32 | null,
    public gid: u32 | null,
  ) {}

  static default(): Pinned<Attr> {
    return new Attr(/* detached */ false, /* newProcessGroup */ false, /* linuxPdeathsig */ 0, /* uid */ null, /* gid */ null);
  }

  static init(): Pinned<Attr> {
    return Attr.default();
  }

  set(this: Pinned<Attr>, flags: u16): void {
    "use inline";
    // FreeBSD's <spawn.h> has no POSIX_SPAWN_SETSID; bun-spawn.cpp
    // calls setsid() in the child for `detached`, which the spawn
    // path sets directly on this struct BEFORE calling set(). Preserve
    // that value when the flag bit isn't available. (The platforms
    // that define it are enumerated explicitly.)
    // glibc/musl/bionic <spawn.h> all define POSIX_SPAWN_SETSID as 0x80;
    // the libc crate only exposes it for `target_os = "linux"`.
    this.detached = (flags & POSIX_SPAWN_SETSID) !== 0;
  }

  resetSignals(this: Pinned<Attr>): void {
    "use inline";
  }
}

const POSIX_SPAWN_SETSID: u16 = 128;

export class WaitPidResult implements Value {
  constructor(
    readonly pid: i32,
    readonly status: u32,
  ) {}
}

/**
 * The highest `ru_maxrss` of the children reaped since this was last set to zero. The kernel counts in it what a child has
 * waited for itself. `bun test --aot` asks for each test file.
 */
export const LARGEST_REAPED_CHILD: Lasting<u64[]> = only<u64>(0n);

"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, failureOf, orderOf, unreachable } from "../../rust/core.ts";
import { anyFrom, at2 } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { Relaxed, letters } from "dough";
import { cStrListFirst, cStrRefToCstr } from "../bun-core/c-str-list.ts";
import { SPAWN, linuxKernelVersion } from "../bun-core/global.ts";
import { type Fd, fdFromNative, fdStderr, fdStdin, fdStdout } from "../bun-core/util.ts";
import { dropExtraPipe, dropSpawnResult } from "../common/members.ts";
import { ThrownSpawnSysErrorError } from "../common/records.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import type { Rusage } from "../model/libc/unix.ts";
import { kill } from "../model/spawn-sys/ffi.ts";
import { spawnZ, wait4 } from "../model/spawn-sys/posix-spawn/posix-spawn.ts";
import { shouldDefault, waiterThreadFlagSet } from "./index.ts";
import { Actions, Attr } from "./posix-spawn.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  CREAT,
  MemfdFlags,
  NONBLOCK,
  RDONLY,
  RDWR,
  TAG_posix_spawn,
  WRONLY,
  canUseMemfd,
  dupAtLeast,
  getFcntlFlags,
  memfdCreate,
  pidfdOpen,
  setCloseOnExec,
  setNonblocking,
  socketpair,
  socketpairForShell,
  updateNonblocking,
} from "../sys/index.ts";

export function rusageZeroed(): Rusage {
  return 0n;
}

/**
 * Bytes. `ru_maxrss` is bytes on Apple platforms but kilobytes on
 * Linux/BSD.
 */
export function rusageMaxrss(self: Rusage): number {
  "use inline";
  return Number(self) * 1024;
}

export class SpawnOptions implements Value {
  constructor(
    readonly stdin: Stdio,
    readonly stdout: Stdio,
    readonly stderr: Stdio,
    public ipc: Fd | null,
    readonly extraFds: Lasting<Stdio[]>,
    readonly cwd: Bytes,
    readonly detached: boolean,
    /** Run the child as this user id (`setuid` after fork, `ENOTSUP` on Windows, like Node). */
    readonly uid: u32 | null,
    /** Run the child as this group id (`setgid` after fork, `ENOTSUP` on Windows, like Node). */
    readonly gid: u32 | null,
    readonly argv0: Bytes | null,
    readonly stream: boolean,
    readonly sync: boolean,
    readonly canBlockEntireThreadToReduceCpuUsageInFastPath: boolean,
    /**
     * If we need to call `socketpair()`, this
     * sets SO_NOSIGPIPE when true.
     *
     * If false, this avoids setting SO_NOSIGPIPE
     * for stdout. This is used to preserve
     * consistent shell semantics.
     */
    readonly noSigpipe: boolean,
    /**
     * setpgid(0, 0) in the child so it leads its own process group. The parent
     * can then `kill(-pid, sig)` to signal the child and all its descendants.
     * Not exposed to JS yet.
     */
    readonly newProcessGroup: boolean,
    /** PTY slave fd for controlling terminal setup (-1 if not using PTY). */
    readonly ptySlaveFd: i32,
    /**
     * Linux only. When non-null, the child sets PR_SET_PDEATHSIG to this
     * signal between vfork and exec in posix_spawn_bun, so the kernel kills
     * it when the spawning thread dies. When null, defaults to SIGKILL if
     * no-orphans mode is enabled (see `ParentDeathWatchdog`), else 0 (no
     * PDEATHSIG). Not exposed to JS yet.
     */
    readonly linuxPdeathsig: u8 | null,
    /**
     * Linux only. Directory fd of a cgroup the child starts inside
     * (`CLONE_INTO_CGROUP`, else a pre-exec write to `tasks` or `cgroup.procs`). Caller owns the fd.
     */
    readonly cgroupFd: Fd | null,
  ) {}
}

/**
 * `bun.jsc.Subprocess.StdioKind` — defined here (not in `subprocess`) to keep
 * the spawn-sys layer leaf. Re-exported up through `process` →
 * `bun_runtime::api::{bun_process, JscSubprocess}` → `shell::subproc`.
 *
 * `EnumSetType` is load-bearing for `closed: EnumSet<StdioKind>` on both
 * `Subprocess` and `ShellSubprocess`; `IntoStaticStr` for close-IO logging.
 * (`EnumSetType` auto-supplies `Copy + Clone + Eq + PartialEq`; do not add
 * `#[repr(u8)]` — the derive forbids it, and no caller casts `as u8`.)
 */
const enum StdioKind {
  Stdin,
  Stdout,
  Stderr,
}

function stdioKindToFd(self: StdioKind): Fd {
  "use inline";
  switch (self) {
    case StdioKind.Stdin:
      return fdStdin();
    case StdioKind.Stdout:
      return fdStdout();
    default:
      return fdStderr();
  }
}

class Dup2 implements Value {
  constructor(
    readonly out: StdioKind,
    readonly to: StdioKind,
  ) {}
}

export const enum SpawnProcessStdioKind {
  Path,
  Inherit,
  Ignore,
  Buffer,
  /** Like `Buffer`, and only valid in `extraFds`. */
  SocketFd,
  Ipc,
  Pipe,
  Dup2,
}
export type Stdio =
  | { readonly kind: SpawnProcessStdioKind.Path; readonly value: Bytes }
  | { readonly kind: SpawnProcessStdioKind.Inherit }
  | { readonly kind: SpawnProcessStdioKind.Ignore }
  | { readonly kind: SpawnProcessStdioKind.Buffer }
  | { readonly kind: SpawnProcessStdioKind.SocketFd }
  | { readonly kind: SpawnProcessStdioKind.Ipc }
  | { readonly kind: SpawnProcessStdioKind.Pipe; readonly value: Fd }
  | { readonly kind: SpawnProcessStdioKind.Dup2; readonly value: Dup2 };

export class SpawnResult implements Value {
  constructor(
    public pid: i32,
    public pidfd: Pinned<File> | null,
    /** The parent's end of a `Stdio.Buffer`. */
    public stdin: Pinned<File> | null,
    public stdout: Pinned<File> | null,
    public stderr: Pinned<File> | null,
    readonly extraPipes: Inline<Pinned<Vec<ExtraPipe>>>,
    readonly memfds: Inline<Lasting<boolean[]>, 3>,
    public hasExited: boolean,
  ) {}

  static default(): Pinned<SpawnResult> {
    "use inline";
    const pair: [boolean, boolean, boolean] = [false, false, false];
    return new SpawnResult(
      /* pid */ 0,
      /* pidfd */ null,
      /* stdin */ null,
      /* stdout */ null,
      /* stderr */ null,
      new Vec<ExtraPipe>(),
      /* memfds */ [pair[0], pair[1], pair[2]],
      /* hasExited */ false,
    );
  }

  static pidfdFlagsForLinux(): u32 {
    "use inline";
    // PIDFD_NONBLOCK is only supported on kernel 5.10+ (the EINVAL retry
    // in `pifdFromPid` still covers misdetection by retrying with 0).
    const kernel = linuxKernelVersion();
    if ((orderOf(kernel.major, 5) || orderOf(kernel.minor, 10)) >= 0) return NONBLOCK >>> 0;
    return 0;
  }

  pifdFromPid(this: Pinned<SpawnResult>): Pinned<File> {
    const pidfdFlags = SpawnResult.pidfdFlagsForLinux();
    const rc = caught(() => pidfdOpen(this.pid, pidfdFlags), ThrownSysErrorError);
    let fd: Fd | ThrownSysErrorError;
    if (rc instanceof ThrownSysErrorError && rc.error.getErrno() === SystemErrno.EINVAL) {
      // Retry once, incase they don't support PIDFD_NONBLOCK.
      const result = caught(() => pidfdOpen(this.pid, 0), ThrownSysErrorError);
      fd = result;
    } else {
      fd = rc;
    }
    if (fd instanceof ThrownSysErrorError) {
      const err = fd.error;
      switch (err.getErrno()) {
        case SystemErrno.ENOSYS:
        case SystemErrno.ENOTSUP:
        case SystemErrno.EPERM:
        case SystemErrno.EACCES:
        case SystemErrno.EINVAL:
          // seccomp filters can be used to block this system call or pidfd's altogether
          // https://github.com/moby/moby/issues/42680
          // so let's treat a bunch of these as actually meaning we should use the waiter thread fallback instead.
          // EOPNOTSUPP == ENOTSUP on Linux (both 95).
          waiterThreadFlagSet();
          throw new ThrownSysErrorError(err);
        case SystemErrno.ESRCH:
          break;
        default:
          // No such process can happen if it exited between the time we got the pid and called pidfd_open
          // Until we switch to CLONE_PIDFD, this needs to be handled separately.
          // The spawn fails below. Kill first: a child that waits on a pipe this process holds would block wait4 forever.
          // `this.pid` is the un-reaped child posix_spawn just returned.
          kill(this.pid, 9);
          caught(() => wait4(this.pid, 0, null), ThrownSysErrorError);
      }
      throw new ThrownSysErrorError(err);
    }
    return File.fromFd(fd);
  }
}

/** Entry in `extraPipes` for a stdio slot at index >= 3. */
export const enum ExtraPipe_2Kind {
  /** We created this fd (e.g. socketpair for `"pipe"`). */
  OwnedFd,
  /**
   * The caller supplied this fd in the stdio array; expose it via
   * `Subprocess.stdio[N]` but never close it — the caller retains ownership.
   */
  UnownedFd,
  /**
   * Nothing to expose for this slot (`"ignore"`, `"inherit"`, a path, or
   * the IPC channel after ownership has been transferred to uSockets).
   */
  Unavailable,
}
export type ExtraPipe =
  | { readonly kind: ExtraPipe_2Kind.OwnedFd; readonly value: Pinned<File> }
  | { readonly kind: ExtraPipe_2Kind.UnownedFd }
  | { readonly kind: ExtraPipe_2Kind.Unavailable };

export function extraPipeIntoOwned(self: ExtraPipe): Pinned<File> | null {
  let extraPipeLives = true;
  try {
    if (self.kind === ExtraPipe_2Kind.OwnedFd) {
      const file = self.value;
      extraPipeLives = false;
      return file;
    }
    return null;
  } finally {
    if (extraPipeLives) dropExtraPipe(self);
  }
}

/** What `spawnProcessPosix` does to descriptors once the child has them. */
class PosixSpawnFdGuard implements Value {
  constructor(
    readonly toSetCloexec: Inline<Pinned<Vec<Fd>>>,
    readonly toCloseAtEnd: Inline<Pinned<Vec<Pinned<File>>>>,
  ) {}

  dropSelf(this: Pinned<PosixSpawnFdGuard>): void {
    this.dropDrop();
    for (const item of this.toCloseAtEnd.all()) item.drop();
  }

  /** File actions run in slot order, so an earlier slot's `close`/`dup2` would hit a `dup2` source numbered at or below `maxSlot`; dup it above every slot first, like libuv. */
  sourceAboveSlots(this: Pinned<PosixSpawnFdGuard>, maxSlot: i32, src: Fd): Fd {
    if (src > maxSlot) return src;
    const moved = dupAtLeast(src, (maxSlot + 1) | 0);
    this.toCloseAtEnd.push(File.fromFd(moved));
    return moved;
  }

  dropDrop(this: Pinned<PosixSpawnFdGuard>): void {
    for (const fd of this.toSetCloexec.all()) failureOf(() => setCloseOnExec(fd), ThrownSysErrorError);
  }
}

/** Without `envp`, the child inherits the environment of this process. */
export function spawnProcessPosix(
  options: Pinned<SpawnOptions>,
  argv: Lasting<(Bytes | null)[]>,
  envp: Lasting<(Bytes | null)[]> | null,
): Pinned<SpawnResult> | ThrownSysErrorError {
  let was: usize = SPAWN[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(SPAWN, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  const actions = Actions.init();
  const attr = Attr.init();
  // libc 0.2.x exposes the `POSIX_SPAWN_SETSIG*` flags for glibc/musl/macOS
  // but not for Android. Bionic's `<spawn.h>` uses the same values as glibc
  // (`0x04`/`0x08`) — they're POSIX-mandated bit flags, not OS-specific.
  const setsigdef = 4 as i32;
  const setsigmask = 8 as i32;
  let f: i32 = setsigdef | setsigmask;
  if (options.detached) {
    // glibc/musl/bionic <spawn.h> all define POSIX_SPAWN_SETSID as 0x80;
    // the libc crate only exposes it for `target_os = "linux"`.
    f |= 128;
    // Darwin <spawn.h>: 0x0400 (libc crate omits the constant).
    attr.detached = true;
  }
  const flags = f;
  // Pass PTY slave fd to attr for controlling terminal setup
  attr.newProcessGroup = options.newProcessGroup;
  attr.uid = options.uid;
  attr.gid = options.gid;
  // Explicit per-spawn value wins; otherwise no-orphans mode defaults
  // every child to SIGKILL-on-parent-death so non-Bun descendants are
  // covered without relying on env-var inheritance, and the prctl happens
  // in the vfork child before exec so there's no startup race.
  const sig = options.linuxPdeathsig;
  attr.linuxPdeathsig = sig !== null ? sig : shouldDefault() ? 9 : 0;
  if (options.cwd.length !== 0) actions.chdir(options.cwd);
  const spawned = SpawnResult.default();
  let spawnedLives = true;
  try {
    const extraFds = pinned(new Vec<ExtraPipe>());
    let extraFdsLives = true;
    try {
      // Declared after `spawned`, so that it drops while the memfds are open.
      const cleanup = pinned(new PosixSpawnFdGuard(new Vec<i32>(), new Vec<Pinned<File>>()));
      try {
        failureOf(() => attr.set(flags & 0xffff), ThrownSpawnSysErrorError);
        failureOf(() => attr.resetSignals(), ThrownSpawnSysErrorError);
        // Highest child fd that a file action targets: stderr, or the last extra slot.
        const maxSlot = 2 + options.extraFds.length;
        if (maxSlot > 0x7fffffff) return new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EMFILE, TAG_posix_spawn));
        const ipc = options.ipc;
        if (ipc !== null) actions.inherit(ipc);
        // Probed before this function creates any fd: a socketpair end can land on a closed slot number and make that slot look open.
        const inheritsClosedFd = (stdio: Stdio, slot: usize): boolean => {
          if (stdio.kind !== SpawnProcessStdioKind.Inherit) return false;
          const result = caught(() => getFcntlFlags(fdFromNative(slot | 0)), ThrownSysErrorError);
          return result instanceof ThrownSysErrorError;
        };
        const i = 0 as usize;
        const closedFd = inheritsClosedFd([options.stdin, options.stdout, options.stderr][i], i);
        const i2 = 1 as usize;
        const inheritsClosedFd2 = inheritsClosedFd([options.stdin, options.stdout, options.stderr][i2], i2);
        const i3 = 2 as usize;
        const inheritsClosedFd3 = inheritsClosedFd([options.stdin, options.stdout, options.stderr][i3], i3);
        const all = options.extraFds;
        if (anyFrom(0, all.length, i4 => inheritsClosedFd(all[i4], 3 + i4)))
          return new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EBADF, TAG_posix_spawn));
        let dupStdoutToStderr: boolean = false;
        // The label is only referenced from the Linux memfd fast-path below.
        for (let i4 = 0; i4 < 3; i4++) {
          const fileno = fdFromNative(i4);
          const flag = (i4 === 0 ? RDONLY : WRONLY) >>> 0;
          const stdio: Stdio = [options.stdin, options.stdout, options.stderr][i4];
          switch (stdio.kind) {
            case SpawnProcessStdioKind.Dup2: {
              const dup = stdio.value;
              // This is a hack to get around the ordering of the spawn actions.
              // If stdout is set so that it redirects to stderr, the order of actions will be like this:
              // 0. dup2(stderr, stdout) - this makes stdout point to stderr
              // 1. setup stderr (will make stderr point to write end of `stderr_pipe_fds`)
              // This is actually wrong, 0 will execute before 1 so stdout ends up writing to stderr instead of the pipe
              // So we have to instead do `dup2(stderr_pipe_fd[1], stdout)`
              // Right now we only allow one output redirection so it's okay.
              if (i4 === 1 && dup.to === StdioKind.Stderr) dupStdoutToStderr = true;
              else actions.dup2(stdioKindToFd(dup.to), stdioKindToFd(dup.out));
              break;
            }
            case SpawnProcessStdioKind.Inherit:
              // A closed slot would inherit whatever fd is created later at that number (e.g. the ipc socketpair); libuv gives it /dev/null.
              if ([closedFd, inheritsClosedFd2, inheritsClosedFd3][i4]) {
                actions.openZ(fileno, letters("/dev/null"), (flag | CREAT) >>> 0, 436);
              } else {
                // process.stdout/stderr put O_NONBLOCK on the shared description; libuv clears it for child fds 0-2 too.
                failureOf(() => updateNonblocking(fileno, false), ThrownSysErrorError);
                actions.inherit(fileno);
              }
              break;
            case SpawnProcessStdioKind.Ipc:
            case SpawnProcessStdioKind.Ignore:
              actions.openZ(fileno, letters("/dev/null"), (flag | CREAT) >>> 0, 436);
              break;
            case SpawnProcessStdioKind.Path: {
              const path = stdio.value;
              actions.open(fileno, path, (flag | CREAT) >>> 0, 436);
              break;
            }
            case SpawnProcessStdioKind.Buffer: {
              if (!options.stream && i4 > 0 && canUseMemfd()) {
                // use memfd if we can
                let label: Bytes;
                switch (i4) {
                  case 0:
                    label = letters("spawn_stdio_stdin");
                    break;
                  case 1:
                    label = letters("spawn_stdio_stdout");
                    break;
                  case 2:
                    label = letters("spawn_stdio_stderr");
                    break;
                  default:
                    label = letters("spawn_stdio_generic");
                }
                let fd: Fd | ThrownSysErrorError;
                try {
                  fd = memfdCreate(label, MemfdFlags.CrossProcess);
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  fd = e;
                }
                const fd2 = fd;
                if (!(fd2 instanceof ThrownSysErrorError)) {
                  setSpawnedStdio(spawned, i4, fd2);
                  cleanup.toSetCloexec.push(fd2);
                  const src = caught(() => cleanup.sourceAboveSlots(maxSlot, fd2), ThrownSysErrorError);
                  if (src instanceof ThrownSysErrorError) return new ThrownSysErrorError(src.error);
                  actions.dup2(src, fileno);
                  spawned.memfds[i4] = true;
                  continue;
                }
              }
              let fds: [Fd, Fd];
              let pairResult: [Fd, Fd] | ThrownSysErrorError;
              if (!options.noSigpipe) {
                const result = caught(() => socketpairForShell(1, 1, 0, false), ThrownSysErrorError);
                pairResult = result;
              } else {
                const result = caught(() => socketpair(1, 1, 0, false), ThrownSysErrorError);
                pairResult = result;
              }
              if (pairResult instanceof ThrownSysErrorError) return new ThrownSysErrorError(pairResult.error);
              fds = [at2(pairResult, i4 === 0 ? 1 : 0), at2(pairResult, i4 === 0 ? 0 : 1)];
              // Note: we intentionally do NOT call shutdown() on the
              // socketpair fds. On SOCK_STREAM socketpairs, shutdown(fd, SHUT_WR)
              // sends a FIN to the peer, which causes programs that poll the
              // write end for readability (e.g. Python's asyncio connect_write_pipe)
              // to interpret it as "connection closed" and tear down their transport.
              // The socketpair is already used unidirectionally by convention.
              // macOS seems to default to around 8 KB for the buffer size
              // this is comically small.
              // TODO: investigate if this should be adjusted on Linux.
              cleanup.toCloseAtEnd.push(File.fromFd(fds[1]));
              setSpawnedStdio(spawned, i4, fds[0]);
              if (!options.sync) {
                let result: true | ThrownSysErrorError;
                try {
                  setNonblocking(fds[0]);
                  result = true;
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  result = e;
                }
                if (result instanceof ThrownSysErrorError) return new ThrownSysErrorError(result.error);
              }
              let fd: Fd | ThrownSysErrorError;
              try {
                fd = cleanup.sourceAboveSlots(maxSlot, fds[1]);
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                fd = e;
              }
              const src = fd;
              if (src instanceof ThrownSysErrorError) return new ThrownSysErrorError(src.error);
              actions.dup2(src, fileno);
              if (src === fds[1]) actions.close(fds[1]);
              break;
            }
            case SpawnProcessStdioKind.Pipe: {
              const fd = stdio.value;
              failureOf(() => updateNonblocking(fd, false), ThrownSysErrorError);
              const src = caught(() => cleanup.sourceAboveSlots(maxSlot, fd), ThrownSysErrorError);
              if (src instanceof ThrownSysErrorError) return new ThrownSysErrorError(src.error);
              actions.dup2(src, fileno);
              break;
            }
            case SpawnProcessStdioKind.SocketFd:
              // Rejected at i < 3 in Stdio::extract(); unreachable here.
              unreachable();
          }
        }
        if (dupStdoutToStderr) {
          const stdout = options.stdout;
          if (stdout.kind === SpawnProcessStdioKind.Dup2) {
            const d = stdout.value;
            actions.dup2(stdioKindToFd(d.to), stdioKindToFd(d.out));
          }
        }
        const optionsExtraFds = options.extraFds;
        for (let i4 = 0; i4 < optionsExtraFds.length; i4++) {
          const ipc = optionsExtraFds[i4];
          const fileno = fdFromNative(3 + i4);
          switch (ipc.kind) {
            case SpawnProcessStdioKind.Dup2:
              unreachable();
            case SpawnProcessStdioKind.Inherit:
              actions.inherit(fileno);
              extraFds.push({ kind: ExtraPipe_2Kind.Unavailable });
              break;
            case SpawnProcessStdioKind.Ignore:
              // Node leaves "ignore" at an extra slot closed in the child;
              // only fds 0-2 need a /dev/null placeholder. Close explicitly:
              // the post-exec close-range floor only covers higher fds.
              actions.close(fileno);
              extraFds.push({ kind: ExtraPipe_2Kind.Unavailable });
              break;
            case SpawnProcessStdioKind.Path: {
              const path = ipc.value;
              actions.open(fileno, path, RDWR | CREAT, 436);
              extraFds.push({ kind: ExtraPipe_2Kind.Unavailable });
              break;
            }
            case SpawnProcessStdioKind.Ipc:
            case SpawnProcessStdioKind.Buffer:
            case SpawnProcessStdioKind.SocketFd: {
              // Only the parent's end goes nonblocking: a child that is not bun or node does a plain write(2) on its end, and libuv hands out a blocking one too.
              const result = caught(() => socketpair(1, 1, 0, false), ThrownSysErrorError);
              if (result instanceof ThrownSysErrorError) return new ThrownSysErrorError(result.error);
              const fds = result;
              cleanup.toCloseAtEnd.push(File.fromFd(fds[1]));
              extraFds.push({ kind: ExtraPipe_2Kind.OwnedFd, value: File.fromFd(fds[0]) });
              if (!options.sync) {
                const result = failureOf(() => setNonblocking(fds[0]), ThrownSysErrorError);
                if (result instanceof ThrownSysErrorError) return new ThrownSysErrorError(result.error);
              }
              const src2 = caught(() => cleanup.sourceAboveSlots(maxSlot, fds[1]), ThrownSysErrorError);
              if (src2 instanceof ThrownSysErrorError) return new ThrownSysErrorError(src2.error);
              const src: Fd = src2;
              actions.dup2(src, fileno);
              if (src === fds[1]) actions.close(fds[1]);
              break;
            }
            case SpawnProcessStdioKind.Pipe: {
              const fd = ipc.value;
              const src = caught(() => cleanup.sourceAboveSlots(maxSlot, fd), ThrownSysErrorError);
              if (src instanceof ThrownSysErrorError) return new ThrownSysErrorError(src.error);
              actions.dup2(src, fileno);
              // The fd was supplied by the caller (a number in the stdio array) and is
              // not owned by us. Record it so `stdio[N]` returns the caller's fd, but
              // mark it unowned so it stays open.
              extraFds.push({ kind: ExtraPipe_2Kind.UnownedFd });
              break;
            }
          }
        }
        const optionsArgv = options.argv0 ?? cStrListFirst(argv);
        const argv0Cstr = cStrRefToCstr(optionsArgv!);
        const pid = caught(() => spawnZ(argv0Cstr, actions, attr, argv, envp), ThrownSysErrorError);
        if (pid instanceof ThrownSysErrorError) {
          const err = pid.error;
          return new ThrownSysErrorError(err);
        }
        spawned.pid = pid;
        extraFdsLives = false;
        for (const extraPipe of spawned.extraPipes.all()) dropExtraPipe(extraPipe);
        spawned.extraPipes.become(extraFds);
        // If it's spawnSync and we want to block the entire thread
        // don't even bother with pidfd. It's not necessary.
        if (!options.canBlockEntireThreadToReduceCpuUsageInFastPath) {
          // Get a pidfd, which is a file descriptor that represents a process.
          // This lets us avoid a separate thread to wait on the process.
          const pidfd = caught(() => spawned.pifdFromPid(), ThrownSysErrorError);
          if (!(pidfd instanceof ThrownSysErrorError)) {
            const old = spawned.pidfd;
            if (old !== null) old.drop();
            spawned.pidfd = pidfd;
          } else {
            const err = pidfd.error;
            // we intentionally do not clean up any of the file descriptors in this case
            // you could have data sitting in stdout, just waiting.
            if (err.getErrno() === SystemErrno.ESRCH) {
              spawned.hasExited = true;
            } else {
              // a real error occurred. one we should not assume means pidfd_open is blocked.
              return new ThrownSysErrorError(err);
            }
          }
        }
        spawnedLives = false;
        return spawned;
      } finally {
        cleanup.dropSelf();
      }
    } finally {
      if (extraFdsLives) {
        for (const extraFd of extraFds.all()) dropExtraPipe(extraFd);
      }
    }
  } finally {
    if (spawnedLives) dropSpawnResult(spawned);
  }
  unreachable();
}

function setSpawnedStdio(spawned: Pinned<SpawnResult>, i: usize, fd: Fd): void {
  const file: Pinned<File> | null = File.fromFd(fd);
  let fileLives = true;
  try {
    switch (i) {
      case 0: {
        fileLives = false;
        const old = spawned.stdin;
        if (old !== null) old.drop();
        spawned.stdin = file;
        return;
      }
      case 1: {
        fileLives = false;
        const old = spawned.stdout;
        if (old !== null) old.drop();
        spawned.stdout = file;
        return;
      }
      case 2: {
        fileLives = false;
        const old = spawned.stderr;
        if (old !== null) old.drop();
        spawned.stderr = file;
        return;
      }
      default:
        unreachable();
    }
  } finally {
    if (fileLives) {
      if (file !== null) file.drop();
    }
  }
}

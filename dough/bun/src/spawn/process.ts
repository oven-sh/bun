"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failsWith, failureOf, unreachable } from "../../rust/core.ts";
import { Formatter, displayed } from "../../rust/formatting.ts";
import { at2, with2 } from "../../rust/lists.ts";
import { ToRef, boxed } from "../../rust/pointers.ts";
import { absent } from "../../rust/system.ts";
import { Vec, mappedList, pinned } from "../../rust/vec.ts";
import { Ordered, i64, subarray } from "dough";
import { GitSubprocess } from "../ahead.ts";
import { CStringList, newCStrList } from "../bun-core/c-str-list.ts";
import type { SignalCode as GlobalSignalCode } from "../bun-core/global.ts";
import { appendWith_U8ResultUsizeSysErrorErrorFn } from "../bun-core/index.ts";
import { FD_INVALID, type Fd, fdFromNative } from "../bun-core/util.ts";
import { dropExtraPipe, dropProcessHandle, dropProcessPoller, dropSpawnResult, filled64I32 } from "../common/members.ts";
import { ThrownSpawnSysErrorError } from "../common/records.ts";
import { ownDrop } from "../common/traits.ts";
import { SystemErrno, isizeGetErrno } from "../errno/linux-errno.ts";
import { type Status as IoKeepAliveStatus, keepAliveUnref } from "../io/keep-alive.ts";
import { Owner, PollTag } from "../io/owner.ts";
import { killSubreaperAdoptees, killSyncScriptTree, popSyncPgid, pushSyncPgid, snapshotChildren } from "../io/parent-death-watchdog.ts";
import { type FilePoll, Flags, filePollEnableKeepingProcessAlive } from "../io/posix-event-loop.ts";
import { pollOnce } from "../model/core/util.ts";
import type { EventLoopHandle } from "../model/event-loop/any-event-loop.ts";
import { isEnabled, ppidToWatch } from "../model/io/parent-death-watchdog.ts";
import { OwnedFilePoll } from "../model/io/posix-event-loop.ts";
import { Pollfd, type Rusage } from "../model/libc/unix.ts";
import { WEXITSTATUS, WIFEXITED, WIFSIGNALED, WIFSTOPPED, WSTOPSIG, WTERMSIG } from "../model/libc/unix/linux-like.ts";
import { guard as scopeguardGuard } from "../model/scopeguard.ts";
import {
  Bun__currentSyncPID,
  Bun__registerSignalsForForwarding,
  Bun__unregisterSignalsForForwarding,
  kill,
} from "../model/spawn-sys/ffi.ts";
import { wait4 } from "../model/spawn-sys/posix-spawn/posix-spawn.ts";
import { give, ttouBlocked, waitLinuxSignalfd } from "../model/spawn/process/spawn-process-body/sync.ts";
import { prctl } from "../model/sys/linux.ts";
import {
  RefPtr,
  destructor,
  newJsCell3,
  newJsCell_ProcessPoller,
  threadSafeRefCountDeref,
  threadSafeRefCountInit,
  threadSafeRefCountRef,
} from "../ptr/index.ts";
import { waiterThreadFlagSet } from "../spawn-sys/index.ts";
import type { WaitPidResult } from "../spawn-sys/posix-spawn.ts";
import {
  SpawnOptions,
  SpawnProcessStdioKind,
  type SpawnResult,
  type Stdio,
  rusageZeroed,
  spawnProcessPosix,
} from "../spawn-sys/spawn-process.ts";
import { ThrownSpawnErrorError, errorFrom } from "./error.ts";
import { ProcessExit } from "./index.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import type { File } from "../sys/file.ts";
import { PrctlOp, TAG_kill, TAG_pidfd_open, TAG_poll, recvNonBlockBuf } from "../sys/index.ts";
import { type SignalCode as SysSignalCodeSignalCode, signalCodeNamed, signalCodeToExitCode } from "../sys/signal-code.ts";

export function cloneStatus(status: Status): Status {
  switch (status.kind) {
    case StatusKind.Running:
      return { kind: StatusKind.Running };
    case StatusKind.Exited:
      return { kind: StatusKind.Exited, value: status.value };
    case StatusKind.Signaled:
      return { kind: StatusKind.Signaled, value: status.value };
    case StatusKind.Err:
      return { kind: StatusKind.Err, value: pinned(status.value.clone()) };
  }
}

/**
 * Whether the process-exit poll should be registered one-shot.
 *
 * On Linux we watch a pidfd via `EPOLLIN`. A pidfd becomes readable when the
 * tracked process exits and stays readable until the fd is closed, so a
 * plain level-triggered watch is sufficient: when the event fires we
 * `wait4(WNOHANG)`, and on success we close the pidfd (which removes it
 * from epoll). `rewatchPosix` still re-registers
 * defensively if `wait4` returns 0, which is a harmless `CTL_MOD`.
 *
 * macOS/FreeBSD watch the pid via `EVFILT_PROC` + `NOTE_EXIT`, which is
 * inherently once-per-process — keep `EV_ONESHOT` there so the kernel
 * auto-removes the filter.
 */
const PROCESS_POLL_ONE_SHOT: boolean = false;

/** An exit that is left to report. It does not borrow the process, which the handler may free. */
export class PendingExit implements Value {
  constructor(
    readonly handler: ProcessExit | null,
    readonly status: Status,
  ) {}

  dispatch(rusage: Rusage): void {
    "use inline";
    const h = this.handler;
    if (h === null) return;
    if (h.owner === null) return;
    h.onProcessExit(this.status, rusage);
  }
}

/** Shared borrows only. What hands out its address takes a `&RefPtr`. */
export class Process {
  readonly refCountAt: Inline<Lasting<u32[]>, 1>;

  get refCount(): u32 {
    return this.refCountAt[0];
  }

  set refCount(x: u32) {
    this.refCountAt[0] = x;
  }

  constructor(
    readonly pid: i32,
    public pidfd: Pinned<File> | null,
    /** Empty while it runs. */
    public status: Status | null,
    public poller: Poller,
    refCount: u32,
    public exitHandler: ProcessExit | null,
  ) {
    this.refCountAt = [refCount];
  }

  static getRefCount(self: Process | null): Lasting<u32[]> | null {
    return self!.refCountAt;
  }

  static rcAssertValid(this_: Process | null): void {
    "use inline";
  }

  static rcDeref(this_: Process | null): void {
    "use inline";
    threadSafeRefCountDeref(this_, Process, destructor);
  }

  static rcRef(this_: Process | null): void {
    threadSafeRefCountRef(this_, Process);
  }

  dropSelf(): void {
    this.detachPoller();
  }

  setExitHandler(h: ProcessExit): void {
    this.exitHandler = h;
  }

  /** `null` while it runs. */
  getStatus(): Status | null {
    return this.status;
  }

  hasExited(): boolean {
    return this.status !== null;
  }

  onExit(status: Status): PendingExit {
    let x: true | ThrownProcessStatus;
    if (this.status === null) {
      this.status = cloneStatus(status);
      x = true;
    } else {
      x = new ThrownProcessStatus(cloneStatus(status));
    }
    const exit = new PendingExit(this.exitHandler, status);
    this.detach();
    return exit;
  }

  /** After a `null`, call `rewatchOrReap`. */
  waitPosix(sync_: boolean, rusage: Gc<Ref<Rusage>>): PendingExit | null {
    const waitpidResult = caught(() => wait4(this.pid, sync_ ? 0 : 1 >>> 0, rusage), ThrownSysErrorError);
    return this.onWaitPid(waitpidResult);
  }

  static wait(self: Pinned<RefPtr<Process>>, sync_: boolean, rusage: Gc<Ref<Rusage>>): PendingExit | null {
    "use inline";
    return self.value.waitPosix(sync_, rusage) ?? Process.rewatchOrReap(self, rusage);
  }

  onWaitPid(waitpidResult: WaitPidResult | ThrownSysErrorError): PendingExit | null {
    "use inline";
    // `killAndReap` leaves the reaping to a thread on macOS, and its caller has reported the exit by now.
    if (this.hasExited()) return null;
    const status = statusFrom(this.pid, waitpidResult);
    return status !== null ? this.onExit(status) : null;
  }

  static rewatchOrReap(self: Pinned<RefPtr<Process>>, rusage: Gc<Ref<Rusage>>): PendingExit | null {
    if (self.value.hasExited()) return null;
    let err_: Pinned<SysErrorError> | null;
    try {
      Process.rewatchPosix(self);
      err_ = null;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      err_ = e.error;
    }
    if (err_ === null) return null;
    // ESRCH with nothing to reap: the child has started to exit (`proc_find` fails from then on)
    // but isn't a zombie yet. That can last: see `reap_on_thread`.
    // No thread could start. Try once more, then report the error rather than block the loop.
    const status = Process.killAndReap(self, rusage) ?? { kind: StatusKind.Err, value: err_ };
    return self.value.onExit(status);
  }

  /** As `watchOrReap`, with its error as the exit. */
  static watchOrExit(self: Pinned<RefPtr<Process>>, rusage: Gc<Ref<Rusage>>): PendingExit | null {
    "use inline";
    try {
      return Process.watchOrReap(self, rusage);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return self.value.onExit({ kind: StatusKind.Err, value: e.error });
    }
  }

  static watchOrReap(self: Pinned<RefPtr<Process>>, rusage: Gc<Ref<Rusage>>): PendingExit | null {
    const status = self.value.getStatus();
    if (status !== null) return self.value.onExit(cloneStatus(status));
    const result = failureOf(() => Process.watch(self), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      // Not blocking on macOS, so a child that is still exiting goes to `reap_on_thread`.
      if (err.getErrno() === SystemErrno.ESRCH) return Process.wait(self, true, rusage);
      const status = Process.killAndReap(self, rusage);
      if (status !== null) return self.value.onExit(status);
      // The pid may be another process's from here on, and `kill` leaves alone what is not watched.
      self.value.close();
      throw new ThrownSysErrorError(err);
    }
    return null;
  }

  /** On `Err` the process is left running. */
  static watch(self: Pinned<RefPtr<Process>>): void {
    if (waiterThreadPosixShouldUseWaiterThread()) absent("bun_spawn::process::waiter_thread_posix::start");
    const pidfd = self.value.pidfd;
    if (pidfd === null) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ESRCH, TAG_pidfd_open));
    const watchfd = pidfd.handle;
    const poller: Poller = { kind: PollerKind.Detached };
    const rest = self.value.poller;
    self.value.poller = poller;
    let poll: Pinned<OwnedFilePoll<false>>;
    if (rest.kind === PollerKind.Fd) {
      poll = rest.value;
    } else {
      const rest2: Poller = rest;
      try {
        const owner = Owner.new(PollTag.Process, self.asPtr());
        poll = pinned(OwnedFilePoll.new(fdFromNative(watchfd), owner, false));
      } finally {
        dropProcessPoller(rest2);
      }
    }
    let pollLives = true;
    try {
      filePollEnableKeepingProcessAlive(poll.value);
      let registered: true | ThrownSysErrorError;
      try {
        try {
          poll.value.register(Flags.Process, PROCESS_POLL_ONE_SHOT);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          poll.value.disableKeepingProcessAlive();
          throw new ThrownSysErrorError(e.error);
        }
        registered = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        registered = e;
      }
      pollLives = false;
      const poller: Poller = { kind: PollerKind.Fd, value: poll };
      const old = self.value.poller;
      self.value.poller = poller;
      dropProcessPoller(old);
      if (registered instanceof ThrownSysErrorError) throw registered;
      return;
    } finally {
      if (pollLives) poll.drop();
    }
  }

  static rewatchPosix(self: Pinned<RefPtr<Process>>): void {
    if (waiterThreadPosixShouldUseWaiterThread()) absent("bun_spawn::process::waiter_thread_posix::start");
    // A `reap_on_thread` thread is waiting for this pid already, and its result will arrive.
    const result = self.value.withPoll(fd => {
      fd.register(Flags.Process, PROCESS_POLL_ONE_SHOT);
    })!;
    if (result instanceof ThrownSysErrorError) throw result;
  }

  close(): void {
    "use inline";
    this.detachPoller();
    const old = this.pidfd;
    this.pidfd = null;
    if (old !== null) old.drop();
  }

  detach(): void {
    "use inline";
    this.close();
    this.exitHandler = null;
  }

  sendSignal(signal: u8): void {
    const err = kill(this.pid, signal);
    if (err !== 0) {
      const errno_ = isizeGetErrno(err);
      // if the process was already killed don't throw
      if (errno_ !== SystemErrno.ESRCH) throw new ThrownSysErrorError(SysErrorError.fromCode(errno_, TAG_kill));
    }
  }

  /**
   * For a child whose exit nothing is going to report: left alone it would keep running, and never be reaped.
   * Watched or not, unlike `kill`. A child that cannot be signalled (it runs as another user by now)
   * is left alone after all, since the wait would last until it exits by itself.
   *
   * The status, with `rusage`, is that of a child which turns out to have ended by itself. It is for the caller
   * to report, or else the error that brought it here.
   */
  static killAndReap(self: Pinned<RefPtr<Process>>, rusage: Gc<Ref<Rusage>>): Status | null {
    "use cold";
    // Reaped already, so the pid may be another process's by now.
    if (self.value.hasExited()) return null;
    if (failsWith(() => self.value.sendSignal(9 & 255), ThrownSysErrorError)) return null;
    // Blocking here has the deadlock of `reap_on_thread` too: a killed child drains its terminal like any other.
    const pid = self.value.pid;
    const result = caught(() => wait4(self.value.pid, 0, rusage), ThrownSysErrorError);
    const status = statusFrom(pid, result);
    if (status === null) return null;
    switch (status.kind) {
      case StatusKind.Signaled: {
        const signal = status.value;
        if (signal === (9 & 255)) return null;
        return status;
      }
      case StatusKind.Exited:
        return status;
      case StatusKind.Running:
      case StatusKind.Err:
        return null;
    }
  }

  kill(signal: u8): void {
    "use inline";
    // The pid of a child that is not watched may be another process's by now.
    if (this.poller.kind !== PollerKind.Detached) {
      this.sendSignal(signal);
      // if the process was already killed don't throw
      return;
    }
  }

  detachPoller(): void {
    const poller: Poller = { kind: PollerKind.Detached };
    const held = this.poller;
    this.poller = poller;
    const held2 = held;
    try {
      if (held.kind === PollerKind.WaiterThread) {
        const keepAlive: Gc<Ref<IoKeepAliveStatus>> = new Ref<IoKeepAliveStatus>(held.value);
        // Only here: a `Process` dropped on another thread is detached, and must not reach for its loop.
        keepAliveUnref(new ToRef<IoKeepAliveStatus>(keepAlive));
        return;
      }
      return;
    } finally {
      dropProcessPoller(held2);
    }
  }

  /** Runs `f` on the poll, if there is one. */
  withPoll(f: (a: Pinned<FilePoll>) => void): true | ThrownSysErrorError | null {
    "use inline";
    const poller = this.poller;
    if (poller.kind === PollerKind.Fd) {
      const poll = poller.value;
      return failureOf(() => f(poll.value), ThrownSysErrorError);
    }
    return null;
  }
}

/**
 * The exit-handler owner's handle on a [`Process`]: one owned ref, and
 * dropping it detaches the handler before releasing that ref. The owner must
 * stay live until the handle is dropped or the exit has been dispatched —
 * keeping the handle in one of the owner's fields satisfies that.
 *
 * The exit handler may drop the handle.
 */
export class ProcessHandle implements Value {
  constructor(readonly value: Inline<Pinned<RefPtr<Process>>>) {}

  moved(): ProcessHandle {
    return new ProcessHandle(this.value.moved());
  }

  [Symbol.dispose](this: Pinned<ProcessHandle>): void {
    "use inline";
    dropProcessHandle(this);
  }

  /** Dispatch this process's exit to `owner` (see the type-level contract). */
  setExitOwner(this: Pinned<ProcessHandle>, owner: Pinned<RefPtr<GitSubprocess>>): void {
    "use inline";
    const h = ProcessExit.of<GitSubprocess, typeof GitSubprocess>(owner.asPtr(), GitSubprocess);
    this.value.value.setExitHandler(h);
  }

  dropSelf(this: Pinned<ProcessHandle>): void {
    "use inline";
    this.value.value.detach();
  }
}

export const enum StatusKind {
  Running,
  Exited,
  /** The platform's number (`WTERMSIG`), any `u8`; see `Status.signal` / `Status.signalCode`. */
  Signaled,
  Err,
}
export type Status =
  | { readonly kind: StatusKind.Running }
  | { readonly kind: StatusKind.Exited; readonly value: Exited }
  | { readonly kind: StatusKind.Signaled; readonly value: u8 }
  | { readonly kind: StatusKind.Err; readonly value: Pinned<SysErrorError> };

class Exited implements Value {
  constructor(
    readonly code: u8,
    /** The platform's signal number, or `0` for none; see `Status.signal`. */
    readonly signal: u8,
  ) {}
}

export function statusIsOk(self: Status): boolean {
  "use inline";
  if (self.kind === StatusKind.Exited) {
    if (self.value.code === 0) return true;
  }
  return false;
}

export function statusFrom(pid: i32, waitpidResult: WaitPidResult | ThrownSysErrorError): Status | null {
  let exitCode: u8 | null = null;
  let signal: u8 | null = null;
  if (waitpidResult instanceof ThrownSysErrorError) {
    const err_ = waitpidResult.error;
    return { kind: StatusKind.Err, value: pinned(err_.clone()) };
  }
  if (waitpidResult.pid !== pid) return null;
  // `posix_spawn::WaitPidResult.status` is `u32`;
  // libc's W* helpers want `c_int`.
  const status = waitpidResult.status | 0;
  // True if the process terminated due to receipt of a signal.
  if (WIFEXITED(status)) exitCode = WEXITSTATUS(status) & 255;
  if (WIFSIGNALED(status)) {
    signal = WTERMSIG(status) & 255;
  } else if (WIFSTOPPED(status)) {
    // https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/waitpid.2.html
    // True if the process has not terminated, but has stopped and can
    // be restarted.  This macro can be true only if the wait call spec-ified specified
    // ified the WUNTRACED option or if the child process is being
    // traced (see ptrace(2)).
    signal = WSTOPSIG(status) & 255;
  }
  if (exitCode !== null) return { kind: StatusKind.Exited, value: new Exited(exitCode, signal ?? 0) };
  if (signal !== null) return { kind: StatusKind.Signaled, value: signal };
  return null;
}

/** The terminating (or stopping) signal as the platform numbers it: re-raise it or add 128. */
export function statusSignal(self: Status): SysSignalCodeSignalCode | null {
  if (self.kind === StatusKind.Signaled) return self.value;
  if (self.kind === StatusKind.Exited && self.value.signal !== 0) return self.value.signal;
  return null;
}

/** `signal()` as a named signal, to name or classify it; `null` also when the platform names none. */
export function statusSignalCode(self: Status): GlobalSignalCode | null {
  const signalCodeSignalCode = statusSignal(self);
  if (signalCodeSignalCode === null) return null;
  return signalCodeNamed(signalCodeSignalCode);
}

export function statusFmt(self: Status, writer: Formatter): true | null {
  const signalCodeSignalCode = statusSignal(self);
  if (signalCodeSignalCode !== null) {
    const code = signalCodeToExitCode(signalCodeSignalCode);
    writer.add(`code: ${code}`);
    return true;
  }
  switch (self.kind) {
    case StatusKind.Exited: {
      const exit = self.value;
      writer.add(`code: ${exit.code}`);
      return true;
    }
    case StatusKind.Signaled: {
      const signal = self.value;
      writer.add(`signal: ${signal}`);
      return true;
    }
    case StatusKind.Err: {
      const err = self.value;
      writer.add(displayed(err));
      return true;
    }
    default:
      return true;
  }
}

export const enum PollerKind {
  Fd,
  /** Waited for off the loop: by the shared waiter thread (Linux without pidfd) or by a `reap_on_thread` thread (macOS). */
  WaiterThread,
  Detached,
}
export type Poller =
  | { readonly kind: PollerKind.Fd; readonly value: Pinned<OwnedFilePoll<false>> }
  | { readonly kind: PollerKind.WaiterThread; readonly value: IoKeepAliveStatus }
  | { readonly kind: PollerKind.Detached };

export function waiterThreadPosixSetShouldUseWaiterThread(): void {
  waiterThreadFlagSet();
}

function waiterThreadPosixShouldUseWaiterThread(): boolean {
  return false;
}

export function spawnResultToProcessHandle(self: Pinned<SpawnResult>, eventLoop: EventLoopHandle): Pinned<ProcessHandle> {
  let spawnResultLives = true;
  let spawnResultPartLives = true;
  try {
    const waitpidResult: WaitPidResult | ThrownSysErrorError | null = self.hasExited
      ? caught((): WaitPidResult => wait4(self.pid, 0, boxed(rusageZeroed())), ThrownSysErrorError)
      : null;
    const reaped = waitpidResult !== null ? statusFrom(self.pid, waitpidResult) : null;
    const refCount = threadSafeRefCountInit();
    const pid = self.pid;
    spawnResultPartLives = false;
    const pidfd = newJsCell3<Pinned<File> | null, File>(self.pidfd, ownDrop);
    const poller = newJsCell_ProcessPoller({ kind: PollerKind.Detached });
    const status = reaped;
    return new ProcessHandle(RefPtr.newProcess(new Process(pid, pidfd, status, poller, refCount, /* exitHandler */ null)).moved());
  } finally {
    if (spawnResultLives) {
      if (spawnResultPartLives) {
        if (self.pidfd !== null) self.pidfd.drop();
      }
      if (self.stdin !== null) self.stdin.drop();
      if (self.stdout !== null) self.stdout.drop();
      if (self.stderr !== null) self.stderr.drop();
      for (const extraPipe of self.extraPipes.all()) dropExtraPipe(extraPipe);
    }
  }
}

/** Without `envp`, the child inherits ours. Panics if neither `argv0` nor `argv[0]` is there. */
export function spawnProcess(
  options: Pinned<SpawnOptions>,
  argv: Lasting<(Bytes | null)[]>,
  envp: Lasting<(Bytes | null)[]> | null,
): Pinned<SpawnResult> | ThrownSysErrorError {
  "use inline";
  try {
    return spawnProcessPosix(options, argv, envp);
  } catch (e) {
    if (!(e instanceof ThrownSpawnSysErrorError)) throw e;
    throw new ThrownSpawnErrorError(errorFrom());
  }
}

/** `spawnProcess` for callers holding borrowed strings: builds the `argv` pointer block. */
export function spawnProcessZ(
  options: Pinned<SpawnOptions>,
  argv: Lasting<Bytes[]>,
  envp: Lasting<(Bytes | null)[]> | null,
): Pinned<SpawnResult> | ThrownSysErrorError {
  const argv2 = pinned(new Vec<Bytes | null>());
  for (const item of argv) argv2.push(item);
  for (const item of [null] as const) argv2.push(item);
  return spawnProcess(options, newCStrList(argv2.all()), envp);
}

export class Options implements Value {
  constructor(
    readonly stdin: SyncStdio,
    readonly stdout: SyncStdio,
    readonly stderr: SyncStdio,
    readonly ipc: Fd | null,
    readonly cwd: Bytes,
    readonly detached: boolean,
    readonly argv: Inline<Pinned<Vec<Bytes>>>,
    /** `null` = inherit parent env */
    readonly envp: Lasting<(Bytes | null)[]> | null,
    readonly argv0: Bytes | null,
  ) {}

  toSpawnOptions(this: Pinned<Options>, newProcessGroup: boolean): Pinned<SpawnOptions> {
    return new SpawnOptions(
      syncStdioToStdio(this.stdin),
      syncStdioToStdio(this.stdout),
      syncStdioToStdio(this.stderr),
      this.ipc,
      /* extraFds */ [],
      kept(this.cwd),
      this.detached,
      /* uid */ null,
      /* gid */ null,
      this.argv0,
      /* stream */ false,
      /* sync */ false,
      /* canBlockEntireThreadToReduceCpuUsageInFastPath */ false,
      /* noSigpipe */ true,
      newProcessGroup,
      /* ptySlaveFd */ -1,
      /* linuxPdeathsig */ null,
      /* cgroupFd */ null,
    );
  }
}

export const enum SyncStdioKind {
  Inherit,
  Ignore,
  Buffer,
  /** The child gets this descriptor. It stays the caller's to close. */
  Pipe,
}
export type SyncStdio =
  | { readonly kind: SyncStdioKind.Inherit }
  | { readonly kind: SyncStdioKind.Ignore }
  | { readonly kind: SyncStdioKind.Buffer }
  | { readonly kind: SyncStdioKind.Pipe; readonly value: Fd };

function syncStdioToStdio(self: SyncStdio): Stdio {
  switch (self.kind) {
    case SyncStdioKind.Inherit:
      return { kind: SpawnProcessStdioKind.Inherit };
    case SyncStdioKind.Ignore:
      return { kind: SpawnProcessStdioKind.Ignore };
    case SyncStdioKind.Pipe:
      return { kind: SpawnProcessStdioKind.Pipe, value: self.value };
    case SyncStdioKind.Buffer:
      return { kind: SpawnProcessStdioKind.Buffer };
  }
}

export class Result implements Value {
  constructor(
    readonly status: Status,
    readonly stdout: Inline<Pinned<Buf>>,
    readonly stderr: Inline<Pinned<Buf>>,
  ) {}

  moved(): Result {
    return new Result(this.status, this.stdout.moved(), this.stderr.moved());
  }

  isOk(this: Pinned<Result>): boolean {
    "use inline";
    return statusIsOk(this.status);
  }
}

export function spawn(options: Pinned<Options>): Pinned<Result> | ThrownSysErrorError {
  const all = options.argv.all();
  const argv = CStringList.fromParts(mappedList<Bytes, [Bytes]>(all, item => [item]).all());
  const argv2 = argv.asList();
  return spawnPosix(options, argv2, options.envp);
}

/**
 * RAII guard around `Bun__registerSignalsForForwarding`: registers on
 * construction, unregisters on drop.
 */
class SignalForwarding implements Value {
  unused: u8 = 0;

  static register(): Pinned<SignalForwarding> {
    "use inline";
    Bun__registerSignalsForForwarding();
    return new SignalForwarding();
  }

  drop(this: Pinned<SignalForwarding>): void {
    "use inline";
    Bun__unregisterSignalsForForwarding();
  }

  [Symbol.dispose](this: Pinned<SignalForwarding>): void {
    "use inline";
    this.drop();
  }
}

/**
 * TTY job-control bridge for `--no-orphans` `bun run`. We put the script
 * in its own pgroup so `kill(-pgid)` reaches every descendant on cleanup,
 * which makes `bun run` a one-job mini shell on a controlling terminal:
 * Ctrl-Z stops only the script's pgroup, so we must observe the stop
 * (WUNTRACED / EVFILT_SIGNAL+SIGCHLD), take the terminal back, stop
 * *ourselves*, and on `fg` hand the terminal back and SIGCONT the script.
 * Inert (`prev <= 0`) when stdin is not a TTY — the supervisor/CI case
 * this feature targets — and the wait loops don't ask for stop reports
 * then, matching plain `bun run`.
 */
export class JobControl implements Value {
  constructor(
    /**
     * Foreground pgroup we displaced (i.e. the one the user's shell put
     * `bun run` in). 0 when stdin isn't a TTY, `tcgetpgrp` failed, or we
     * weren't the foreground pgroup to begin with.
     */
    public prev: i32,
    public scriptPgid: i32,
  ) {}

  isActive(this: Pinned<JobControl>): boolean {
    return this.prev > 0;
  }

  restore(this: Pinned<JobControl>): void {
    "use inline";
    if (this.prev <= 0) return;
    ttouBlocked(this.prev);
    this.prev = 0;
  }
}

function spawnPosix(
  options: Pinned<Options>,
  argv: Lasting<(Bytes | null)[]>,
  envp: Lasting<(Bytes | null)[]> | null,
): Pinned<Result> | ThrownSysErrorError {
  // --no-orphans: put the script in its own process group so we can
  // `kill(-pgid, SIGKILL)` on every exit path. Pgroup membership is
  // inherited recursively and survives reparenting to launchd/init, so
  // this reaches grandchildren even after the script itself has exited
  // (which the libproc/procfs walk cannot — those are gone from our tree
  // once their parent dies). A `setsid()`+double-fork escapee is caught
  // by PR_SET_CHILD_SUBREAPER (Linux) / the p_puniqueid spawn-graph
  // tracker (macOS) — see `waitMacKqueue` / `waitLinuxSignalfd`.
  //
  // Disabled when `use_execve_on_macos` actually applies (macOS only —
  // see `spawnProcessPosix`): that path is `POSIX_SPAWN_SETEXEC`, which
  // replaces *our own* image and never returns, so there is no parent to
  // run the wait loop or the cleanup defers. Callers
  // (`runBinaryWithoutBunxPath`, `bunx`) set the flag unconditionally;
  // on Linux it's a spawn-side no-op so no-orphans must stay armed there.
  //
  // Also disabled off the watchdog-arming (main) thread: the subreaper
  // toggle is process-wide and `wait4(-1)` reaps *any* child, so
  // calls from other threads would race the subreaper flag and steal each other's
  // exit statuses. Those callers fall through to the plain
  // `reapChild(pid)` path below; the inherited PDEATHSIG on the main
  // thread still tears the whole process down if our parent dies.
  const noOrphans = isEnabled();
  // Snapshot pre-existing direct children so the disarm defer can tell
  // subreaper-adopted orphans (ppid==us) apart from `Bun.spawn` siblings
  // (also ppid==us). Typically empty — `bun run`/`bunx` have no JS VM —
  // but spawnSync can run inside a live VM (the FFI xcrun probe).
  const siblingsBuf = filled64I32(0);
  const siblings = noOrphans ? snapshotChildren(siblingsBuf) : subarray(siblingsBuf, 0, 0);
  // Subreaper: arm *before* spawn so a fast-daemonizing script can't
  // reparent its grandchild to init in the gap. Process-wide and
  // only the spawnSync wait loop has a `wait4(-1)` to reap
  // adoptees, so arming it globally from `enable()` would leak
  // zombies in `bun foo.js` / `--filter` / `bun test`. Disarmed by
  // the defer immediately below — registered here (not in the
  // post-spawn `defer if (noOrphans)` block) so spawn-failure
  // early returns don't leave subreaper armed process-wide.
  if (noOrphans) prctl(PrctlOp.SET_CHILD_SUBREAPER, 1n);
  const guard = pinned(
    scopeguardGuard<true>(true, given => {
      if (noOrphans) {
        // Kill subreaper-adopted setsid daemons (ppid==us, not in the
        // pre-arm snapshot) *before* disarming, while we can still find
        // them. Without this, a daemon whose intermediate parent exits
        // between disarm and `onProcessExit`→`killDescendants()` escapes
        // to init.
        killSubreaperAdoptees(siblings);
        prctl(PrctlOp.SET_CHILD_SUBREAPER, 0n);
        return;
      }
    }),
  );
  try {
    // macOS no_orphans: kqueue passed to `waitMacKqueue` for ppid/child
    // NOTE_EXIT and per-descendant NOTE_FORK. NOTE_TRACK (auto-attach to
    // forks) has been ENOTSUP since macOS 10.5 — see sys/event.h:356 — so
    // we cannot get atomic in-kernel descendant tracking. Instead the
    // wait loop reacts to NOTE_FORK by running a `p_puniqueid` scan
    // (`NoOrphansTracker::scan()`) to discover and re-arm new
    // descendants. `p_puniqueid` is the *spawning* parent's per-boot
    // uniqueid — immutable across reparenting — so the scan finds
    // setsid+double-fork escapees as long as each intermediate's uniqueid
    // was recorded before it died. The `begin()` call below seeds the
    // scan root after spawn.
    // LIFO: `no_orphans_kq` drops (closes) LAST — after killSyncScriptTree()
    // (which scans via m_kq) and the releaseKq() defer below.
    // LIFO: runs after killSyncScriptTree() (which needs m_kq live for
    // its NOTE_FORK-drain rescan), before `no_orphans_kq` drops/closes.
    Ordered.store(Bun__currentSyncPID, 0, 0n);
    using signals = SignalForwarding.register();
    let spawnResult: Pinned<SpawnResult> | ThrownSysErrorError;
    try {
      spawnResult = spawnProcessPosix(options.toSpawnOptions(noOrphans), argv, envp);
    } catch (e) {
      if (!(e instanceof ThrownSpawnSysErrorError)) throw e;
      throw new ThrownSpawnErrorError(errorFrom());
    }
    if (spawnResult instanceof ThrownSysErrorError) {
      const err = spawnResult.error;
      return new ThrownSysErrorError(err);
    }
    const proces = spawnResult;
    let procesLives = true;
    let process: Pinned<SpawnResult>;
    try {
      procesLives = false;
      process = proces;
    } finally {
      if (procesLives) dropSpawnResult(proces);
    }
    const process2 = process;
    let process2PartLives = true;
    let process2PartLives2 = true;
    let process2Lives = true;
    try {
      // Negative → kill() in the C++ signal forwarder targets the pgroup, so
      // a SIGTERM/SIGINT delivered to `bun run` reaches every descendant
      // that hasn't `setsid()`-escaped.
      // SeqCst pairs with the signal handler (see `Bun__sendPendingSignalIfNecessary`).
      const given = noOrphans ? -i64(process2.pid) : i64(process2.pid);
      Ordered.store(Bun__currentSyncPID, 0, given);
      const jc = pinned(new JobControl(0, 0));
      const pgidPushed = noOrphans && pushSyncPgid(process2.pid);
      // `begin()` records the script's `p_uniqueid` as the scan root
      // and stashes kq so `scan()` can EV_ADD NOTE_FORK|NOTE_EXIT on
      // each discovered descendant. waitMacKqueue registers the
      // script's own knote.
      // Script is now a background pgroup; if stdin is a TTY hand it the
      // foreground so Ctrl-C / TTY reads behave as before. Ctrl-Z is
      // bridged by `JobControl.onChildStopped` in the wait loop. No-op on
      // non-TTY stdin (the supervisor / CI case this feature targets).
      if (noOrphans) give(jc, process2.pid);
      // Move `jc` into the guard so the defer closure owns it (avoids holding
      // a mutable borrow across the wait loop below); access via `&*_jc` deref.
      // `_`-prefixed: on freebsd the guard is held only for its `Drop`
      // (`restore()`); the binding is read only on linux/macos.
      const jc2 = pinned(
        scopeguardGuard<Pinned<JobControl>>(jc, jc3 => {
          if (noOrphans) {
            jc3.restore();
            // pgroup → tracked uniqueids (macOS). Do NOT call the
            // getpid()-rooted `killDescendants()` here — `spawnSync` can be
            // reached from inside a live VM (the FFI xcrun probe, etc.) and
            // that would SIGKILL the user's unrelated `Bun.spawn` children.
            // The full-tree walk runs from `onProcessExit` when the whole
            // process is actually exiting.
            killSyncScriptTree();
            if (pgidPushed) popSyncPgid();
            // One last reap for anything we adopted as subreaper before
            // the disarm defer above drops it (LIFO: this runs first).
            for (;;) {
              const waitPidResult = caught(() => wait4(-1, 1 >>> 0, null), ThrownSysErrorError);
              if (waitPidResult instanceof ThrownSysErrorError) return;
              if (waitPidResult.pid <= 0) return;
            }
          } else {
            return;
          }
        }),
      );
      try {
        let out: [Pinned<Buf>, Pinned<Buf>] = [pinned(new Buf()), pinned(new Buf())];
        process2PartLives = false;
        const stdout = process2.stdout;
        process2PartLives2 = false;
        let outFiles: [Pinned<File> | null, Pinned<File> | null] = [stdout, process2.stderr];
        try {
          const killAndFail = (err: Pinned<SysErrorError>): Pinned<Result> | ThrownSysErrorError => {
            kill(process2.pid, 1);
            return new ThrownSysErrorError(err);
          };
          const file = outFiles;
          const file2 = file[0];
          const x = file2 !== null ? file2.handle : FD_INVALID;
          const file3 = file[1];
          let outFdsToWaitFor: [Fd, Fd] = [x, file3 !== null ? file3.handle : FD_INVALID];
          if (process2.memfds[1]) outFdsToWaitFor = [FD_INVALID, outFdsToWaitFor[1]];
          if (process2.memfds[2]) outFdsToWaitFor = [outFdsToWaitFor[0], FD_INVALID];
          // no-orphans: replace the blind `poll()`/`wait4()` with a wait loop
          // that also watches our parent (and on macOS, the script's whole
          // spawn tree via the NOTE_FORK kq + p_puniqueid scan above).
          // Linux/macOS only — other POSIX (FreeBSD) falls through to the
          // original `poll()`+`wait4()` below so buffered stdio still drains;
          // the `defer` above still does the pgroup kill there.
          //
          // Do NOT return from here — Linux backs `.buffer` stdio with memfds
          // that are read *after* the wait, so falling through to the memfd block
          // below is required.
          let status: Status;
          block: {
            // null: kqueue()/kevent-receipt failed — fall through to the
            // plain poll() loop so `.buffer` stdio still drains instead
            // of being dropped (or deadlocking) in a blind `wait4()`.
            if (noOrphans) {
              const ppid = ppidToWatch() ?? 0;
              const ref = new Ref<[Pinned<Buf>, Pinned<Buf>]>(out);
              const ref2 = new Ref<[i32, i32]>(outFdsToWaitFor);
              const ref3 = new Ref<[Pinned<File> | null, Pinned<File> | null]>(outFiles);
              const maybe = waitLinuxSignalfd(process2.pid, ppid, noOrphans, jc2.value!, ref, ref2, ref3);
              out = ref.value;
              outFdsToWaitFor = ref2.value;
              outFiles = ref3.value;
              if (maybe !== null) {
                if (maybe instanceof ThrownSysErrorError) {
                  const err = maybe.error;
                  return killAndFail(err);
                }
                status = maybe;
                break block;
              }
            }
            while (outFdsToWaitFor[0] !== FD_INVALID || outFdsToWaitFor[1] !== FD_INVALID) {
              for (let i = 0; i < 2; i++) {
                const ref = new Ref<i32>(at2(outFdsToWaitFor, i));
                const ref2 = new Ref<Pinned<File> | null>(at2(outFiles, i));
                const err = drainFd(ref, ref2, at2(out, i));
                outFdsToWaitFor = with2(outFdsToWaitFor, i, ref.value);
                outFiles = with2(outFiles, i, ref2.value);
                if (err !== null) return killAndFail(err);
              }
              const pollfd2: [Pollfd, Pollfd] = [Pollfd.default(), Pollfd.default()];
              const pollFdsBuf: Lasting<Pollfd[]> = [pollfd2[0], pollfd2[1]];
              let pollLen: usize = 0;
              const all: Lasting<i32[]> = [outFdsToWaitFor[0], outFdsToWaitFor[1]];
              for (const fd of all) {
                if (fd === FD_INVALID) continue;
                pollFdsBuf[pollLen] = new Pollfd(fd, 1 | 8 | 16, 0);
                pollLen++;
              }
              if (pollLen === 0) break;
              const rc = pollOnce(subarray(pollFdsBuf, 0, pollLen), -1);
              const err = isizeGetErrno(rc);
              if (err !== SystemErrno.SUCCESS) {
                if (err === SystemErrno.EAGAIN || err === SystemErrno.EINTR) continue;
                return killAndFail(SysErrorError.fromCode(err, TAG_poll));
              }
            }
            status = reapChild(process2.pid);
          }
          const all = process2.memfds;
          for (let idx = 0; idx < 2; idx++) {
            const memfd = all[1 + idx];
            if (memfd) {
              const file = at2(outFiles, idx);
              if (file !== null) {
                let buf: Pinned<Buf>;
                try {
                  buf = file.readToEnd();
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  buf = new Buf();
                }
                out = with2(out, idx, buf);
              }
            }
          }
          const [stdout, stderr]: [Pinned<Buf>, Pinned<Buf>] = out;
          return new Result(status, stdout.moved(), stderr.moved());
        } finally {
          const x = outFiles[0];
          if (x !== null) x.drop();
          const outFilesX = outFiles[1];
          if (outFilesX !== null) outFilesX.drop();
        }
      } finally {
        jc2.drop();
      }
    } finally {
      if (process2Lives) {
        if (process2.pidfd !== null) process2.pidfd.drop();
        if (process2.stdin !== null) process2.stdin.drop();
        if (process2PartLives) {
          if (process2.stdout !== null) process2.stdout.drop();
        }
        if (process2PartLives2) {
          if (process2.stderr !== null) process2.stderr.drop();
        }
        for (const extraPipe of process2.extraPipes.all()) dropExtraPipe(extraPipe);
      }
    }
    unreachable();
  } finally {
    guard.drop_5();
  }
  unreachable();
}

/**
 * Non-blocking drain of `fd` into `bytes`. Closes and invalidates both
 * slots on EOF, which takes `fd` out of the next poll; returns null
 * on EOF/retry/EPIPE (caller keeps polling) or the recv/OOM error
 * otherwise. Shared by the `poll()` path and the no-orphans wait loops.
 */
export function drainFd(fd: Ref<Fd>, file: Ref<Pinned<File> | null>, bytes: Pinned<Buf>): Pinned<SysErrorError> | null {
  if (fd.value === FD_INVALID) return null;
  for (;;) {
    bytes.reserve(0x4000);
    const result = caught(
      () => appendWith_U8ResultUsizeSysErrorErrorFn(bytes, USIZE_MAX, spare => recvNonBlockBuf(fd.value, spare)),
      ThrownSysErrorError,
    );
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.isRetry() || err.getErrno() === SystemErrno.EPIPE) return null;
      return err;
    }
    const bytesRead = result as usize;
    if (bytesRead === 0) {
      fd.value = FD_INVALID;
      const old = file.value;
      if (old !== null) old.drop();
      file.value = null;
      return null;
    }
  }
}

/**
 * Blocking `wait4()` until `Status.from` returns a terminal status.
 * Shared by the `poll()` path and the no-orphans wait loops.
 */
function reapChild(child: i32): Status {
  for (;;) {
    const stat = statusFrom(
      child,
      caught((): WaitPidResult => wait4(child, 0, null), ThrownSysErrorError),
    );
    if (stat !== null) return stat;
  }
}

class ThrownProcessStatus {
  constructor(readonly error: Status) {}
}

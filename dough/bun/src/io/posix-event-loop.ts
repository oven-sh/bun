"use on demand";
import { failureOf, unreachable } from "../../rust/core.ts";
import { bitOf, i64 } from "dough";
import type { Fd } from "../bun-core/util.ts";
import { SystemErrno, i32GetErrno } from "../errno/linux-errno.ts";
import { eventLoopCtxLoopAddActive, eventLoopCtxLoopSubActive } from "./index.ts";
import { IoEvent, OWNER_NULL, type Owner } from "./owner.ts";
import { FileType } from "./pipes.ts";
import { eventLoopCtxLoop } from "../model/io.ts";
import { pollableNumber } from "../model/io/posix-event-loop.ts";
import { EpollEvent } from "../model/libc/unix/linux-like.ts";
import { epollCtl, epollCtlDel } from "../model/sys/linux.ts";
import type { Loop } from "../model/uws-sys/loop-.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { CTL_ADD, CTL_MOD, ERR, HUP, IN, ONESHOT, OUT, PRI, TAG_epoll_ctl, type Tag } from "../sys/index.ts";

/**
 * Local `errnoSys` helper. `bun_sys`
 * does not yet expose this helper on `Result<T>`; once it does, drop this and
 * call `sys::Result::<()>::errnoSys` directly.
 *
 * Decodes the -1-sentinel *return-code* convention (the thread-local errno is
 * only read when `rc` is the all-ones failure value). Do NOT feed it a value
 * that already is an errno — use `kevent_change_error` for those.
 */
function errnoSys(rc: i32, syscall: Tag): true | ThrownSysErrorError | null {
  const e = i32GetErrno(rc);
  if (e === SystemErrno.SUCCESS) return null;
  return new ThrownSysErrorError(SysErrorError.fromCode(e, syscall));
}

/**
 * Is this errno from a failed deregistration just "the registration is
 * already gone"? Two routine producers:
 * - the fd was closed while the poll was still registered (close() removes
 *   an fd's kevents; epoll drops closed fds automatically) → EBADF/ENOENT
 * - on macOS, closing a pty master marks the slave's knotes
 *   `EV_EOF|EV_ONESHOT`, so the kernel deletes them when the hangup event is
 *   delivered; the reader's teardown `EV_DELETE` then finds nothing → ENOENT.
 *   This happens on every terminal window/tab close while a tty is polled.
 *
 * Both mean the kernel-side state already matches what unregistration wants,
 * so they count as success — in particular the registration flags must still
 * be cleared, which an error return would skip, leaving the poll claiming to
 * be registered and re-issuing doomed deletes on later teardown calls. libuv
 * ignores the same errnos for its kqueue/epoll delete operations.
 */
function deregistrationAlreadyGone(errno: SystemErrno): boolean {
  "use inline";
  if (errno === SystemErrno.ENOENT || errno === SystemErrno.EBADF) return true;
  return false;
}

/** Shared borrows only: the kernel holds its address. */
export class FilePoll implements Value {
  constructor(
    public fd: Fd,
    public flags: u32,
    public owner: Owner,
  ) {}

  hasFlag(this: Pinned<FilePoll>, flag: Flags): boolean {
    "use inline";
    return (this.flags & (1 << flag)) !== 0;
  }

  setFlag(this: Pinned<FilePoll>, flag: Flags): void {
    "use inline";
    this.flags = (this.flags | (1 << flag)) >>> 0;
  }

  removeFlags(this: Pinned<FilePoll>, removed: u32): void {
    this.flags = (this.flags & ~removed) >>> 0;
  }

  removeFlagsFlags(this: Pinned<FilePoll>, removed: Flags): void {
    "use inline";
    this.flags = (this.flags & ~(1 << removed)) >>> 0;
  }

  setOwner(this: Pinned<FilePoll>, owner: Owner): void {
    this.owner = owner;
  }

  updateFlags(this: Pinned<FilePoll>, updated: u32): void {
    this.removeFlags(
      (((((((((((((1 << Flags.Readable) >>> 0) | ((1 << Flags.Writable) >>> 0)) >>> 0) | (1 << Flags.Process)) >>> 0) |
        (1 << Flags.Machport)) >>>
        0) |
        (1 << Flags.MemoryPressure)) >>>
        0) |
        (1 << Flags.Eof)) >>>
        0) |
        (1 << Flags.Hup)) >>>
        0,
    );
    this.flags = (this.flags | updated) >>> 0;
  }

  onEpollEvent(this: Pinned<FilePoll>, epollEvent: EpollEvent): IoEvent {
    this.updateFlags(flagsFromEpollEvent(epollEvent));
    return this.onUpdate(0n);
  }

  /** Returns whether it was ever registered. */
  reset(this: Pinned<FilePoll>, forceUnregister: boolean): boolean {
    failureOf(() => this.unregister(forceUnregister), ThrownSysErrorError);
    this.owner = OWNER_NULL;
    const old = this.flags;
    this.flags = 0;
    return (old & (1 << Flags.WasEverRegistered)) !== 0;
  }

  isRegistered(this: Pinned<FilePoll>): boolean {
    return (
      this.hasFlag(Flags.PollWritable) ||
      this.hasFlag(Flags.PollReadable) ||
      this.hasFlag(Flags.PollProcess) ||
      this.hasFlag(Flags.PollMachport) ||
      this.hasFlag(Flags.PollMemoryPressure)
    );
  }

  onUpdate(this: Pinned<FilePoll>, sizeOrOffset: i64): IoEvent {
    "use inline";
    if (this.hasFlag(Flags.OneShot)) this.setFlag(Flags.NeedsRearm);
    return new IoEvent(this.flags, sizeOrOffset);
  }

  /**
   * This decrements the active counter if it was previously incremented
   * "active" controls whether or not the event loop should potentially idle
   */
  disableKeepingProcessAlive(this: Pinned<FilePoll>): void {
    eventLoopCtxLoopSubActive(bitOf(this.hasFlag(Flags.HasIncrementedActiveCount)));
    this.removeFlags((((1 << Flags.KeepsEventLoopAlive) >>> 0) | ((1 << Flags.HasIncrementedActiveCount) >>> 0)) >>> 0);
  }

  setKeepingProcessAlive(this: Pinned<FilePoll>, value: boolean): void {
    "use inline";
    if (value) {
      filePollEnableKeepingProcessAlive(this);
      return;
    }
    this.disableKeepingProcessAlive();
  }

  /** Only intended to be used from EventLoop.Pollable */
  deactivate(this: Pinned<FilePoll>, loop_: Pinned<Loop>): void {
    this.hasFlag(Flags.HasIncrementedPollCount);
    this.removeFlagsFlags(Flags.HasIncrementedPollCount);
    loop_.subActive(bitOf(this.hasFlag(Flags.HasIncrementedActiveCount)));
    this.removeFlags((((1 << Flags.KeepsEventLoopAlive) >>> 0) | ((1 << Flags.HasIncrementedActiveCount) >>> 0)) >>> 0);
  }

  /** Only intended to be used from EventLoop.Pollable */
  activate(this: Pinned<FilePoll>, loop_: Pinned<Loop>): void {
    this.hasFlag(Flags.HasIncrementedPollCount);
    this.setFlag(Flags.HasIncrementedPollCount);
    if (this.hasFlag(Flags.KeepsEventLoopAlive)) {
      loop_.addActive(bitOf(!this.hasFlag(Flags.HasIncrementedActiveCount)));
      this.setFlag(Flags.HasIncrementedActiveCount);
    }
  }

  register(this: Pinned<FilePoll>, flag: Flags, oneShot: boolean): void {
    this.registerWith(flag, oneShot ? OneShotFlag.OneShot : OneShotFlag.None);
  }

  registerWith(this: Pinned<FilePoll>, flag: Flags, oneShot: OneShotFlag): void {
    this.registerImpl(flag, oneShot);
  }

  registerImpl(this: Pinned<FilePoll>, flag: Flags, oneShot: OneShotFlag): void {
    const loop_ = eventLoopCtxLoop();
    const fd = this.fd;
    const watcherFd = -1;
    if (oneShot !== OneShotFlag.None) this.setFlag(Flags.OneShot);
    const oneShotFlag = !this.hasFlag(Flags.OneShot) ? 0 : ONESHOT;
    let x: u32;
    switch (flag) {
      case Flags.Process:
      case Flags.Readable:
        x = (IN | HUP | oneShotFlag) >>> 0;
        break;
      case Flags.Writable:
        x = (OUT | HUP | ERR | oneShotFlag) >>> 0;
        break;
      case Flags.MemoryPressure:
        // PSI trigger fds signal via POLLPRI only.
        x = (PRI | ERR | oneShotFlag) >>> 0;
        break;
      default:
        unreachable();
    }
    let flags: u32 = x;
    // epoll keys on fd alone; if the other direction is already
    // registered on this poll, preserve it in the CTL_MOD mask.
    // (EPOLLONESHOT disarms the whole fd after the first event in
    // either direction, so bidirectional one-shot is not supported.)
    if ((flag as Flags) === Flags.Readable && this.hasFlag(Flags.PollWritable)) flags = (flags | (OUT | ERR)) >>> 0;
    if ((flag as Flags) === Flags.Writable && this.hasFlag(Flags.PollReadable)) flags = (flags | IN) >>> 0;
    // Note: libc::epoll_event flattens the data union to a single `u64` field.
    pollableNumber(this);
    const event = new EpollEvent(flags);
    const op = this.isRegistered() || this.hasFlag(Flags.NeedsRearm) ? CTL_MOD : CTL_ADD;
    const ctl = epollCtl(watcherFd, op, fd, event);
    this.setFlag(Flags.WasEverRegistered);
    const errno = errnoSys(ctl, TAG_epoll_ctl);
    if (errno !== null) {
      this.deactivate(loop_);
      const result = errno;
      if (result instanceof ThrownSysErrorError) throw result;
      return;
    }
    // System-wide memory pressure. ident is always 0; EV_CLEAR so each
    // transition delivers once (matches libdispatch's registration).
    // output events only include change errors
    // The kevent() system call returns the number of events placed in
    // the eventlist, up to the value given by nevents.  If the time
    // limit expires, then kevent() returns 0.
    // No room for events, so that an error on registration becomes errno.
    // No room for events, so that an error on registration becomes errno.
    this.activate(loop_);
    const flags2 = flag as Flags;
    let flags3: Flags;
    switch (flags2) {
      case Flags.Readable:
        flags3 = Flags.PollReadable;
        break;
      case Flags.Process:
        flags3 = Flags.PollReadable;
        break;
      case Flags.Writable:
        flags3 = Flags.PollWritable;
        break;
      case Flags.Machport:
        flags3 = Flags.PollMachport;
        break;
      case Flags.MemoryPressure:
        flags3 = Flags.PollMemoryPressure;
        break;
      default:
        unreachable();
    }
    this.setFlag(flags3);
    this.removeFlagsFlags(Flags.NeedsRearm);
  }

  unregister(this: Pinned<FilePoll>, forceUnregister: boolean): void {
    const loop_ = eventLoopCtxLoop();
    // Note: compute the syscall result first, then unconditionally
    // deactivate. Avoids a raw-pointer scopeguard.
    const result = failureOf(() => this.unregisterImpl(loop_, forceUnregister), ThrownSysErrorError);
    this.deactivate(loop_);
    if (result instanceof ThrownSysErrorError) throw result;
  }

  unregisterImpl(this: Pinned<FilePoll>, loop_: Pinned<Loop>, forceUnregister: boolean): void {
    const fd = this.fd;
    const registered = this.isRegistered();
    // The `needs_rearm` skip below keeps the disarmed kernel registration, so teardown must still delete it.
    const disarmedOnly = !registered && this.hasFlag(Flags.NeedsRearm);
    if (!registered && !(disarmedOnly && forceUnregister)) return;
    const watcherFd = -1;
    let flag: Flags;
    if (disarmedOnly || this.hasFlag(Flags.PollReadable)) flag = Flags.Readable;
    else if (this.hasFlag(Flags.PollWritable)) flag = Flags.Writable;
    else if (this.hasFlag(Flags.PollProcess)) flag = Flags.Process;
    else if (this.hasFlag(Flags.PollMachport)) flag = Flags.Machport;
    else if (this.hasFlag(Flags.PollMemoryPressure)) flag = Flags.MemoryPressure;
    else return;
    if (this.hasFlag(Flags.NeedsRearm) && !forceUnregister) {
      this.removeFlags(
        (((((((((1 << Flags.PollProcess) >>> 0) | ((1 << Flags.PollReadable) >>> 0)) >>> 0) | (1 << Flags.PollWritable)) >>> 0) |
          (1 << Flags.PollMachport)) >>>
          0) |
          (1 << Flags.PollMemoryPressure)) >>>
          0,
      );
      return;
    }
    // CTL_DEL keys on fd alone, so both directions are removed together.
    const ctl = epollCtlDel(watcherFd, fd);
    const e = i32GetErrno(ctl);
    if (e !== SystemErrno.SUCCESS) {
      if (!deregistrationAlreadyGone(e)) throw new ThrownSysErrorError(SysErrorError.fromCode(e, TAG_epoll_ctl));
    }
    // kqueue keys on (fd, filter); delete EVFILT_WRITE as a second change.
    // output events only include change errors
    // The kevent() system call returns the number of events placed in
    // the eventlist, up to the value given by nevents.  If the time
    // limit expires, then kevent() returns 0.
    // Global failure (e.g. EBADF on the kqueue fd): the eventlist was not written.
    // If an error occurs while processing an element of the changelist
    // and there is enough room in the eventlist, then the event will be
    // placed in the eventlist with EV_ERROR set in flags and the system
    // error in data. With KEVENT_FLAG_ERROR_EVENTS, rc is the count of
    // such error events; they are packed from index 0 regardless of
    // which change failed. xnu ORs EV_ERROR into the existing action
    // bits (EV_DELETE|EV_ERROR = 0x4002), so test the bit, not equality.
    // nevents=0: per-entry errors surface as rc=-1/errno for the
    // first failing change. For EV_DELETE (typically ENOENT) a silent
    // miss on the second entry is harmless.
    this.removeFlags(
      (((((((((((((1 << Flags.NeedsRearm) >>> 0) | ((1 << Flags.OneShot) >>> 0)) >>> 0) | (1 << Flags.PollReadable)) >>> 0) |
        (1 << Flags.PollWritable)) >>>
        0) |
        (1 << Flags.PollProcess)) >>>
        0) |
        (1 << Flags.PollMachport)) >>>
        0) |
        (1 << Flags.PollMemoryPressure)) >>>
        0,
    );
  }
}

export function filePollFileType(self: Pinned<FilePoll>): FileType {
  const flags = self.flags;
  if ((flags & (1 << Flags.Socket)) !== 0) return FileType.Socket;
  if ((flags & (1 << Flags.Tty)) !== 0) return FileType.File;
  if ((flags & (1 << Flags.Nonblocking)) !== 0) return FileType.NonblockingPipe;
  return FileType.Pipe;
}

export function filePollEnableKeepingProcessAlive(self: Pinned<FilePoll>): void {
  eventLoopCtxLoopAddActive(bitOf(!self.hasFlag(Flags.HasIncrementedActiveCount)));
  self.setFlag(Flags.KeepsEventLoopAlive);
  self.setFlag(Flags.HasIncrementedActiveCount);
}

export const enum Flags {
  /** Poll for readable events */
  PollReadable,
  /** Poll for writable events */
  PollWritable,
  /** Poll for process-related events */
  PollProcess,
  /** Poll for machport events */
  PollMachport,
  /** Poll for memory-pressure events (Darwin `EVFILT_MEMORYSTATUS`, Linux PSI `EPOLLPRI`) */
  PollMemoryPressure,
  Readable,
  Writable,
  Process,
  Eof,
  Hup,
  Machport,
  MemoryPressure,
  Fifo,
  OneShot,
  NeedsRearm,
  HasIncrementedPollCount,
  HasIncrementedActiveCount,
  KeepsEventLoopAlive,
  Nonblocking,
  WasEverRegistered,
  IgnoreUpdates,
  Socket,
  Tty,
}

function flagsFromEpollEvent(epoll: EpollEvent): u32 {
  let flags: u32 = 0;
  if ((epoll.events & IN) !== 0) flags = (flags | (1 << Flags.Readable)) >>> 0;
  if ((epoll.events & OUT) !== 0) flags = (flags | (1 << Flags.Writable)) >>> 0;
  if ((epoll.events & PRI) !== 0) flags = (flags | (1 << Flags.MemoryPressure)) >>> 0;
  if ((epoll.events & ERR) !== 0) flags = (flags | (1 << Flags.Eof)) >>> 0;
  if ((epoll.events & HUP) !== 0) flags = (flags | (1 << Flags.Hup)) >>> 0;
  return flags;
}

export const enum OneShotFlag {
  Dispatch,
  OneShot,
  None,
}

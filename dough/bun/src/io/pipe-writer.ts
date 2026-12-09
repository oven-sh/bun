"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { USIZE_MAX, failureOf, unreachable } from "../../rust/core.ts";
import { usizeOf } from "../../rust/integers.ts";
import { wrapU64 } from "dough";
import { FD_INVALID, type Fd, Pollable, isWritable } from "../bun-core/util.ts";
import { dropMaybeOwnedFile } from "../common/members.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import type { IoEvent, Owner } from "./owner.ts";
import { FileType, PipeHandle, fileTypeIsBlocking } from "./pipes.ts";
import { Flags, filePollFileType } from "./posix-event-loop.ts";
import { writeNowait } from "../model/sys.ts";
import type { State } from "../spawn/static-pipe-writer.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { type MaybeOwnedFile, maybeOwnedFileIsOwned } from "../sys/file.ts";
import { TAG_write, sendNonBlock, write } from "../sys/index.ts";

export const enum WriteResultKind {
  Done,
  Wrote,
  Pending,
  Err,
}
export type WriteResult =
  | { readonly kind: WriteResultKind.Done; readonly value: usize }
  | { readonly kind: WriteResultKind.Wrote; readonly value: usize }
  | { readonly kind: WriteResultKind.Pending; readonly value: usize }
  | { readonly kind: WriteResultKind.Err; readonly value: Pinned<SysErrorError> };

export const enum WriteStatus {
  EndOfFile,
  Drained,
  Pending,
}

/** State and syscalls shared by `PosixBufferedWriter` and `PosixStreamingWriter`. */
export class PosixPipeWriter implements Value {
  constructor(
    readonly handle: Inline<Pinned<PipeHandle>>,
    /** Set once `pwritev2(RWF_NOWAIT)` said this fd's file type does not support it, so we stop asking. */
    public rwfUnsupported: boolean,
    public closedWithoutReporting: boolean,
  ) {}

  static default(): Pinned<PosixPipeWriter> {
    "use inline";
    return new PosixPipeWriter(PipeHandle.closed().moved(), false, false);
  }

  getFileType(this: Pinned<PosixPipeWriter>): FileType {
    return this.handle.withPollFileType(filePollFileType) ?? FileType.File;
  }

  /** A short write is `Pending` or `Done`, never `Wrote`. */
  tryWrite(this: Pinned<PosixPipeWriter>, forceSync: boolean, buf: Bytes): WriteResult {
    // PERF: try_write_with_write_fn is not monomorphized per FileType —
    // profile if hot.
    const ft = this.getFileType();
    // Linux: RWF_NOWAIT is a free per-call nonblocking write, so a pipe stays async even after a spawn cleared O_NONBLOCK on it.
    if ((ft === FileType.Pipe || ft === FileType.NonblockingPipe) && !this.rwfUnsupported) {
      const rc = this.tryWriteNowait(buf);
      if (rc !== null) return rc;
      // Not a pipe as far as pwritev2 is concerned (tty, pty master, old kernel): remember, use the plain path.
      this.rwfUnsupported = true;
    }
    if (ft === FileType.Socket) return this.tryWriteWithWriteFn(buf, writeToSocket);
    if (ft === FileType.Pipe && !forceSync) return this.tryWriteWithWriteFn(buf, writeToBlockingPipe);
    // send(MSG_DONTWAIT | MSG_NBIO) is nonblocking per call on every Unix, whatever the fd's flags.
    return this.tryWriteWithWriteFn(buf, write);
  }

  /** `null` if `RWF_NOWAIT` is not usable on this fd (nothing was written). */
  tryWriteNowait(this: Pinned<PosixPipeWriter>, buf: Bytes): WriteResult | null {
    const fd = this.handle.getFd();
    if (fd === FD_INVALID) return { kind: WriteResultKind.Done, value: 0 };
    let offset: usize = 0;
    while (offset < buf.length) {
      let wrote: usize | null | ThrownSysErrorError;
      try {
        wrote = writeNowait(fd, buf.subarray(offset));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        wrote = e;
      }
      if (!(wrote instanceof ThrownSysErrorError) && wrote === null && offset === 0) return null;
      if (!(wrote instanceof ThrownSysErrorError) && wrote === null) return { kind: WriteResultKind.Pending, value: offset };
      if (!(wrote instanceof ThrownSysErrorError) && wrote !== null && wrote === 0) return { kind: WriteResultKind.Done, value: offset };
      if (!(wrote instanceof ThrownSysErrorError) && wrote !== null) {
        offset += wrote;
      } else {
        if (wrote instanceof ThrownSysErrorError) {
          const err = wrote.error;
          if (err.isRetry()) return { kind: WriteResultKind.Pending, value: offset };
        }
        if (!(wrote instanceof ThrownSysErrorError)) unreachable();
        const err = wrote.error;
        return { kind: WriteResultKind.Err, value: err };
      }
    }
    return { kind: WriteResultKind.Wrote, value: offset };
  }

  tryWriteWithWriteFn(this: Pinned<PosixPipeWriter>, buf: Bytes, writeFn: (a: Fd, b: Bytes) => usize): WriteResult {
    const fd = this.handle.getFd();
    if (fd === FD_INVALID) return { kind: WriteResultKind.Done, value: 0 };
    let offset: usize = 0;
    while (offset < buf.length) {
      let wrote: usize | ThrownSysErrorError;
      try {
        wrote = writeFn(fd, buf.subarray(offset));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        wrote = e;
      }
      if (wrote instanceof ThrownSysErrorError) {
        const err = wrote.error;
        if (err.isRetry()) return { kind: WriteResultKind.Pending, value: offset };
        // Return EPIPE as an error so it propagates to JavaScript.
        // This ensures process.stdout.write() properly emits an error
        // when writing to a broken pipe, matching Node.js behavior.
        return { kind: WriteResultKind.Err, value: err };
      }
      offset += wrote;
      if (wrote === 0) return { kind: WriteResultKind.Done, value: offset };
    }
    return { kind: WriteResultKind.Wrote, value: offset };
  }

  /** Writes as much of `buf` as `event` says there is room for. `null` if there is nothing to do. */
  tryWriteOnPoll(this: Pinned<PosixPipeWriter>, event: IoEvent, forceSync: boolean, buf: Bytes): WriteResult | null {
    if (buf.length === 0) return event.isHup() ? { kind: WriteResultKind.Wrote, value: 0 } : null;
    let maxWrite: usize = USIZE_MAX;
    if (event.sizeOrOffset >= 0n) {
      const size = usizeOf(wrapU64(event.sizeOrOffset));
      if (size > 0 && fileTypeIsBlocking(this.getFileType())) maxWrite = size;
    }
    return this.tryWrite(forceSync, buf.subarray(0, Math.min(buf.length, maxWrite)));
  }

  registerPoll(this: Pinned<PosixPipeWriter>): void {
    this.handle.register(Flags.Writable);
  }

  startPolling(this: Pinned<PosixPipeWriter>, file: MaybeOwnedFile): void {
    let fileLives = true;
    try {
      // A poll from an earlier start() still holds that start's fd.
      if (!maybeOwnedFileIsOwned(file) && this.handle.hasPoll()) {
        this.registerPoll();
        return;
      }
      fileLives = false;
      this.handle.setFile(file);
      this.handle.addPoll();
      try {
        this.registerPoll();
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        dropMaybeOwnedFile(this.handle.takeFile());
        throw new ThrownSysErrorError(e.error);
      }
      return;
    } finally {
      if (fileLives) dropMaybeOwnedFile(file);
    }
  }

  updateRef(this: Pinned<PosixPipeWriter>, value: boolean): void {
    "use inline";
    this.handle.withPoll(poll => {
      poll.setKeepingProcessAlive(value);
    });
  }

  closeWithoutReporting(this: Pinned<PosixPipeWriter>): void {
    "use inline";
    if (!this.handle.isClosed()) {
      this.closedWithoutReporting = true;
      this.handle.closeIfOwned();
    }
  }

  /** `true` if there is a close to report. */
  close(this: Pinned<PosixPipeWriter>): boolean {
    "use inline";
    const old = this.closedWithoutReporting;
    this.closedWithoutReporting = false;
    return old || this.handle.close();
  }
}

/**
 * Free fn for the blocking-pipe path; the other file types are handled
 * inline in `tryWrite` above.
 */
function writeToBlockingPipe(fd: Fd, buf: Bytes): usize {
  "use inline";
  const writable = isWritable(fd);
  if (writable === Pollable.Ready || writable === Pollable.Hup) return write(fd, buf);
  throw new ThrownSysErrorError(SysErrorError.retry());
}

/**
 * `send(2)` stands in for `write(2)` on the socketpair behind a child's stdio,
 * only to pass `MSG_NOSIGNAL`. The error names `write`, as Node does.
 */
function writeToSocket(fd: Fd, buf: Bytes): usize {
  // XNU's send() says ENOTCONN once a stream peer is fully gone; write(2) on the same fd (and Node) say EPIPE.
  try {
    return sendNonBlock(fd, buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    const err = e.error;
    throw new ThrownSysErrorError(
      new SysErrorError(err.getErrno() === SystemErrno.ENOTCONN ? 32 + 0 : err.errno, err.fd, err.path, /* syscall */ TAG_write, err.dest),
    );
  }
}

/** Shared borrows only: a handler can reach the writer again. */
export class PosixBufferedWriter implements Value {
  constructor(readonly base: Pinned<PosixPipeWriter>) {}

  static default(): PosixBufferedWriter {
    return new PosixBufferedWriter(PosixPipeWriter.default());
  }

  setOwner(owner: Owner): void {
    "use inline";
    this.base.handle.setOwner(owner);
  }

  isClosed(): boolean {
    return this.base.handle.isClosed();
  }

  setPollFlag(flag: Flags): void {
    "use inline";
    this.base.handle.setPollFlag(flag);
  }

  onIo(handler: Pinned<State>, event: IoEvent): void {
    const wrote = handler.withBuffer(buf => this.base.tryWriteOnPoll(event, false, buf));
    if (wrote === null) return;
    if (wrote !== null && wrote.kind === WriteResultKind.Pending) {
      const wrote2 = wrote.value;
      if (wrote2 > 0) handler.onWrite(wrote2, WriteStatus.Pending);
      this.registerPoll(handler);
      return;
    }
    if (wrote !== null && wrote.kind === WriteResultKind.Wrote) {
      const amt = wrote.value;
      handler.onWrite(amt, WriteStatus.Drained);
      return;
    }
    if (wrote !== null && wrote.kind === WriteResultKind.Err) {
      const err = wrote.value;
      this.reportErrorAndClose(handler, err);
      return;
    }
    if (!(wrote !== null && wrote.kind === WriteResultKind.Done)) unreachable();
    const amt = wrote.value;
    this.base.closeWithoutReporting();
    handler.onWrite(amt, WriteStatus.EndOfFile);
    this.close(handler);
  }

  reportErrorAndClose(handler: Pinned<State>, err: Pinned<SysErrorError>): void {
    "use inline";
    handler.onError(err);
    this.close(handler);
  }

  registerPoll(handler: Pinned<State>): void {
    const result = failureOf(() => this.base.registerPoll(), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      this.reportErrorAndClose(handler, err);
    }
  }

  close(handler: Pinned<State>): void {
    "use inline";
    if (this.base.close()) handler.onClose();
  }

  updateRef(value: boolean): void {
    "use inline";
    this.base.updateRef(value);
  }

  /** Takes the handler to match `WindowsBufferedWriter::start`. */
  start(given: Pinned<State>, file: MaybeOwnedFile, pollable: boolean): void {
    let fileLives = true;
    try {
      if (!pollable) {
        fileLives = false;
        this.base.handle.setFile(file);
        return;
      }
      fileLives = false;
      this.base.startPolling(file);
      this.updateRef(true);
      return;
    } finally {
      if (fileLives) dropMaybeOwnedFile(file);
    }
  }
}

/** Basic Vec<u8> + usize cursor wrapper */
export class StreamBuffer implements Value {
  constructor(
    readonly list: Inline<Pinned<Buf>>,
    public cursor: usize,
  ) {}

  moved(): StreamBuffer {
    return new StreamBuffer(this.list.moved(), this.cursor);
  }

  static default(): Pinned<StreamBuffer> {
    return new StreamBuffer(new Buf(), 0);
  }

  reset(this: Pinned<StreamBuffer>): void {
    "use inline";
    this.cursor = 0;
    this.maybeShrink();
    this.list.length = 0;
  }

  maybeShrink(this: Pinned<StreamBuffer>): void {
    "use inline";
    // Runtime page size of the host.
    const page = 4096;
    if (this.list.room.length > page) {
      // Truncate the buffer's content to `page` bytes AND release the
      // excess capacity.
      // Vec::shrink_to never goes below current len, so truncate first.
      this.list.truncate(page);
    }
  }

  size(this: Pinned<StreamBuffer>): usize {
    return this.list.length - this.cursor;
  }

  isEmpty(this: Pinned<StreamBuffer>): boolean {
    return this.size() === 0;
  }

  isNotEmpty(this: Pinned<StreamBuffer>): boolean {
    return this.size() > 0;
  }

  write(this: Pinned<StreamBuffer>, buffer: Bytes): void {
    "use inline";
    this.compact();
    this.list.add(buffer);
  }

  wrote(this: Pinned<StreamBuffer>, amount: usize): void {
    this.cursor += amount;
  }

  /** Drops the consumed prefix once it is at least as large as the unread tail. */
  compact(this: Pinned<StreamBuffer>): void {
    "use inline";
    if (this.cursor === 0 || this.cursor < this.size()) return;
    this.list.cut(0, this.cursor);
    this.cursor = 0;
  }

  slice(this: Pinned<StreamBuffer>): Bytes {
    "use inline";
    return this.list.room.subarray(this.cursor, this.list.length);
  }
}

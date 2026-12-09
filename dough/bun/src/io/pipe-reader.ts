"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, unreachable } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { i64, u64 } from "dough";
import { IS_MAC } from "../bun-core/env.ts";
import { appendWith2 } from "../bun-core/index.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { FD_INVALID, type Fd, Pollable, isReadable } from "../bun-core/util.ts";
import { dropMaybeOwnedFile } from "../common/members.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import type { MaxBuf } from "./max-buf.ts";
import type { IoEvent, Owner } from "./owner.ts";
import type { PipeReadScratchGuard } from "./pipe-read-scratch.ts";
import { type Chunk, ChunkKind, FileType, PipeHandle, ReadState } from "./pipes.ts";
import { Flags, filePollEnableKeepingProcessAlive } from "./posix-event-loop.ts";
import type { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { type ControlFlow, ControlFlowKind } from "../model/core/ops/control-flow.ts";
import { flush } from "../model/core/output.ts";
import { eventLoopCtxPipeReadScratch } from "../model/io.ts";
import { readNowaitBuf } from "../model/sys.ts";
import { borrow } from "../model/sys/file.ts";
import { type RefPtr, cellWithTaken3, cellWithTaken_VecU8ResultUsizeSysErrorErrorFn } from "../ptr/index.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { type File, type MaybeOwnedFile, MaybeOwnedFileKind, maybeOwnedFileFrom, maybeOwnedFileIsOwned } from "../sys/file.ts";
import { SizeHint, preadBuf, readBuf, recvNonBlockBuf } from "../sys/index.ts";

class ToLimitOfPosixBufferedReader extends Ptr<usize | null> {
  constructor(private readonly it: Pinned<PosixBufferedReader>) {
    super();
  }

  get(): usize | null {
    return this.it.limit;
  }

  set(x: usize | null): void {
    this.it.limit = x;
  }
}

export type ReaderFlags = u16;

/** What a call on a `BufferedReader` leaves its caller to report. */
export const enum ReadResultKind {
  /** Nothing: more may come, or the end was reported before. */
  Pending,
  Done,
  Err,
}
export type ReadResult =
  | { readonly kind: ReadResultKind.Pending }
  | { readonly kind: ReadResultKind.Done }
  | { readonly kind: ReadResultKind.Err; readonly value: Pinned<SysErrorError> };

/** Charges `n` bytes read from the source; `true` once the window is used up. */
function readLimitCharge(self: Aim<usize | null>, n: usize): boolean {
  "use inline";
  const remaining: usize | null = aimed(self);
  if (remaining === null) return false;
  aim<usize | null>(self, Math.max(remaining - n, 0));
  return remaining <= n;
}

function newReaderFlags(): ReaderFlags {
  return READER_FLAGS_KEEP_ALIVE;
}

/** Shared borrows only: a consumer of a chunk can reach the reader again. */
export class PosixBufferedReader implements Value {
  constructor(
    readonly handle: Inline<Pinned<PipeHandle>>,
    /** Set once `preadv2(RWF_NOWAIT)` said this fd's file type does not support it (tty), so we stop asking. */
    public rwfUnsupported: boolean,
    readonly buffer: Inline<Pinned<Buf>>,
    public offset: usize,
    public limit: usize | null,
    public flags: u16,
    public maxbuf: Pinned<RefPtr<Pinned<MaxBuf>>> | null,
  ) {}

  moved(): PosixBufferedReader {
    return new PosixBufferedReader(
      this.handle.moved(),
      this.rwfUnsupported,
      this.buffer.moved(),
      this.offset,
      this.limit,
      this.flags,
      this.maxbuf,
    );
  }

  become(this: Pinned<PosixBufferedReader>, other: PosixBufferedReader): void {
    this.handle.become(other.handle);
    this.rwfUnsupported = other.rwfUnsupported;
    this.buffer.become(other.buffer);
    this.offset = other.offset;
    this.limit = other.limit;
    this.flags = other.flags;
    this.maxbuf = other.maxbuf;
  }

  hasFlag(this: Pinned<PosixBufferedReader>, flag: ReaderFlags): boolean {
    return (this.flags & flag) === flag;
  }

  updateFlags(this: Pinned<PosixBufferedReader>, f: (a: Ref<ReaderFlags>) => void): void {
    "use inline";
    let flags: ReaderFlags = this.flags;
    const ref = new Ref<u16>(flags);
    f(ref);
    flags = ref.value;
    this.flags = flags;
  }

  isDone(this: Pinned<PosixBufferedReader>): boolean {
    "use inline";
    return (this.flags & (READER_FLAGS_IS_DONE | READER_FLAGS_RECEIVED_EOF | READER_FLAGS_CLOSED_WITHOUT_REPORTING)) !== 0;
  }

  /** Ends the reader after the next `len` bytes of the source as if they were followed by EOF (`ReadLimit`); `null` reads to EOF. Set before starting. */
  setLimit(this: Pinned<PosixBufferedReader>, len: usize | null): void {
    this.limit = len;
  }

  getBuffer(this: Pinned<PosixBufferedReader>): Pinned<Buf> {
    return this.buffer;
  }

  takeBuffer(this: Pinned<PosixBufferedReader>): Buf {
    "use inline";
    return this.buffer.taken().moved();
  }

  finalBuffer(this: Pinned<PosixBufferedReader>): Pinned<Buf> {
    "use inline";
    this.readMemfd();
    return this.getBuffer();
  }

  takeFinalBuffer(this: Pinned<PosixBufferedReader>): Buf {
    "use inline";
    this.readMemfd();
    return this.takeBuffer();
  }

  /** Takes back the buffer a consumer was lent, unless a read from inside that delivery left bytes. */
  reuseBuffer(this: Pinned<PosixBufferedReader>, buf: Pinned<Buf>): void {
    buf.length = 0;
    cellWithTaken3(this.buffer, buffer => {
      if (buffer.length === 0) {
        buffer.become(buf);
        return;
      }
    });
  }

  /** How much of `len` the limit and the byte budget leave to one read. */
  clampLen(this: Pinned<PosixBufferedReader>, len: usize): usize {
    const limit = this.limit;
    const len2 = limit !== null ? Math.min(len, limit) : len;
    const maxbuf = this.maxbuf;
    return maxbuf !== null ? maxbuf.value.clampReadLen(len2) : len2;
  }

  /** Charges `bytesRead` against the `maxBuffer` budget; `true` once it is gone. The overflow callback only kills the child, so the caller must also stop reading. */
  chargeMaxBuffer(this: Pinned<PosixBufferedReader>, bytesRead: usize): boolean {
    "use inline";
    const maxbuf = this.maxbuf;
    return maxbuf !== null && maxbuf.value.onReadBytes(u64(bytesRead));
  }

  static init(): Pinned<PosixBufferedReader> {
    "use inline";
    return new PosixBufferedReader(
      PipeHandle.closed().moved(),
      /* rwfUnsupported */ false,
      new Buf(),
      /* offset */ 0,
      /* limit */ null,
      newReaderFlags(),
      /* maxbuf */ null,
    );
  }

  /** Back to what `init` made, with the same owner and `maxbuf`. */
  reset(this: Pinned<PosixBufferedReader>): void {
    "use inline";
    this.releaseHandle();
    this.rwfUnsupported = false;
    this.buffer.become(new Buf());
    this.offset = 0;
    this.setLimit(null);
    this.flags = newReaderFlags();
  }

  /** `owner` is handed the events, to pass on to `read` or `readChunks`. */
  setOwner(this: Pinned<PosixBufferedReader>, owner: Owner): void {
    "use inline";
    this.handle.setOwner(owner);
  }

  startMemfd(this: Pinned<PosixBufferedReader>, memfd: Pinned<File>): void {
    let memfdLives = true;
    try {
      this.updateFlags(f => {
        f.value |= READER_FLAGS_MEMFD;
      });
      memfdLives = false;
      this.handle.setFile(maybeOwnedFileFrom(memfd));
      return;
    } finally {
      if (memfdLives) memfd.drop();
    }
  }

  getFileType(this: Pinned<PosixBufferedReader>): FileType {
    "use inline";
    const flags = this.flags;
    if ((flags & READER_FLAGS_SOCKET) === READER_FLAGS_SOCKET) return FileType.Socket;
    if ((flags & READER_FLAGS_POLLABLE) === READER_FLAGS_POLLABLE) {
      if ((flags & READER_FLAGS_NONBLOCKING) === READER_FLAGS_NONBLOCKING) return FileType.NonblockingPipe;
      return FileType.Pipe;
    }
    return FileType.File;
  }

  /**
   * Explicit teardown with nothing to report (unlike
   * `close`). Safe to call
   * before Drop; both paths are idempotent over an already-released handle.
   */
  deinit(this: Pinned<PosixBufferedReader>): void {
    // clearAndFree — release capacity, not just length.
    "use inline";
    this.buffer.become(new Buf());
    this.closeWithoutReporting();
  }

  closeWithoutReporting(this: Pinned<PosixBufferedReader>): void {
    if (!this.handle.isClosed()) {
      this.updateFlags(f => {
        f.value |= READER_FLAGS_CLOSED_WITHOUT_REPORTING;
      });
      this.handle.closeIfOwned();
    }
  }

  releaseHandle(this: Pinned<PosixBufferedReader>): void {
    this.handle.close();
  }

  getFd(this: Pinned<PosixBufferedReader>): Fd {
    return this.handle.getFd();
  }

  readMemfd(this: Pinned<PosixBufferedReader>): void {
    const fd = this.getFd();
    if (!this.hasFlag(READER_FLAGS_MEMFD) || fd === FD_INVALID) return;
    // Borrowed: `handle.close()` closes the fd, whatever the result.
    const result = caught(
      () =>
        cellWithTaken_VecU8ResultUsizeSysErrorErrorFn(this.buffer, buffer =>
          borrow(fd).readToEndWithArrayList(buffer, SizeHint.UnknownSize),
        ),
      ThrownSysErrorError,
    );
    this.handle.close();
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (IS_MAC) {
        printTintedTo(Destination.Stderr, c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} error reading from memfd\n${displayed(err)}\n`);
        flush();
      }
    }
  }

  done(this: Pinned<PosixBufferedReader>): ReadResult {
    this.handle.closeIfOwned();
    this.updateFlags(f => {
      f.value &= ~READER_FLAGS_CLOSED_WITHOUT_REPORTING & 0xffff;
    });
    if (this.handle.isClosed()) {
      this.updateFlags(f => {
        f.value |= READER_FLAGS_IS_DONE;
      });
      cellWithTaken3(this.buffer, a => {});
    }
    return { kind: ReadResultKind.Done };
  }

  /** `done`, unless a consumer of the final chunk got there first. */
  doneOnce(this: Pinned<PosixBufferedReader>): ReadResult {
    "use inline";
    if (this.hasFlag(READER_FLAGS_IS_DONE)) return { kind: ReadResultKind.Pending };
    return this.done();
  }

  registerPoll(this: Pinned<PosixBufferedReader>): ReadResult {
    // pause() may land from inside a chunk's JS re-entry while the
    // loop's own re-arm is still ahead on the stack.
    if (this.hasFlag(READER_FLAGS_IS_PAUSED)) return { kind: ReadResultKind.Pending };
    if (!this.handle.hasPoll()) {
      if (this.handle.isClosed() || !this.hasFlag(READER_FLAGS_POLLABLE)) return { kind: ReadResultKind.Pending };
      this.handle.addPoll();
    }
    // Re-applied on every arm: `pause()` unregisters, which drops it.
    if (this.hasFlag(READER_FLAGS_KEEP_ALIVE)) this.handle.withPoll(filePollEnableKeepingProcessAlive);
    const result = failureOf(() => this.handle.register(Flags.Readable), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      return { kind: ReadResultKind.Err, value: err };
    }
    return { kind: ReadResultKind.Pending };
  }

  /** For our end of a pipe that this process created. */
  startExclusivePipe(this: Pinned<PosixBufferedReader>, pipe: Pinned<File>): ReadResult {
    return this.start(maybeOwnedFileFrom(pipe), true);
  }

  /** A poll that cannot be armed is a read that failed. `Err` is for Windows. */
  start(this: Pinned<PosixBufferedReader>, file: MaybeOwnedFile, isPollable: boolean): ReadResult {
    let fileLives = true;
    try {
      if (!isPollable) {
        cellWithTaken3(this.buffer, a => {
          a.length = 0;
        });
        this.updateFlags(f => {
          f.value &= ~READER_FLAGS_IS_DONE & 0xffff;
        });
        fileLives = false;
        this.handle.setFile(file);
        return { kind: ReadResultKind.Pending };
      }
      this.updateFlags(f => {
        f.value |= READER_FLAGS_POLLABLE;
      });
      let owned = maybeOwnedFileIsOwned(file);
      if (!owned) {
        const fd = this.getFd();
        const file2 = file.kind === MaybeOwnedFileKind.Owned ? file.value : borrow(file.value);
        owned = fd !== file2.handle;
      }
      if (owned) {
        fileLives = false;
        this.handle.setFile(file);
      }
      // With nothing left to read the fd is never waited on: like a non-pollable source, the owner's first read request ends the reader.
      if (this.limit === 0) return { kind: ReadResultKind.Pending };
      return this.registerPoll();
    } finally {
      if (fileLives) dropMaybeOwnedFile(file);
    }
  }

  /** Reads what is there into the buffer. `event` is the one the owner was handed, if any. */
  read(this: Pinned<PosixBufferedReader>, event: IoEvent | null): ReadResult {
    const read = caught(() => ReadLoop.begin(this, event, false), ThrownReadResult);
    if (read instanceof ThrownReadResult) return read.error;
    try {
      for (;;) {
        read.fill();
        const advance = read.advance(true);
        if (advance.kind === ControlFlowKind.Break) return advance.value;
      }
    } finally {
      read.dropSelf();
    }
  }

  /** Like `read`, handing the bytes to `onChunk`. Its `false` ends only this call. To stop the reader, call `pause()`. */
  readChunks(this: Pinned<PosixBufferedReader>, event: IoEvent | null, onChunk: (a: Chunk, b: ReadState) => boolean): ReadResult {
    const read = caught(() => ReadLoop.begin(this, event, true), ThrownReadResult);
    if (read instanceof ThrownReadResult) return read.error;
    try {
      for (;;) {
        const fill = read.fill();
        const keepGoing = fill === null || onChunk(fill[0], fill[1]);
        const advance = read.advance(keepGoing);
        if (advance.kind === ControlFlowKind.Break) return advance.value;
      }
    } finally {
      read.dropSelf();
    }
  }

  beginRead(this: Pinned<PosixBufferedReader>): [Fd, FileType] | null {
    if ((this.flags & (READER_FLAGS_IS_PAUSED | READER_FLAGS_READ_FAILED)) !== 0) return null;
    return [this.getFd(), this.getFileType()];
  }

  /** For a read that no poll event started. A used-up limit is reported without reading, so there is nothing to wait for. */
  readiness(this: Pinned<PosixBufferedReader>, fileType: FileType, fd: Fd): Pollable {
    "use inline";
    if (fileType === FileType.Pipe && this.limit !== 0) return isReadable(fd);
    return Pollable.Ready;
  }

  /** Every kind uses its non-blocking primitive: `RWF_NOWAIT`/poll-guarded reads for pipes, `MSG_DONTWAIT` for sockets; regular files cannot block. */
  sysRead(this: Pinned<PosixBufferedReader>, fileType: FileType, fd: Fd, buf: Pinned<BorrowedBuf<u8, Bytes>>): usize {
    switch (fileType) {
      case FileType.File:
        if (this.hasFlag(READER_FLAGS_USE_PREAD)) return preadBuf(fd, buf, i64(this.offset));
        return readBuf(fd, buf);
      case FileType.Socket:
        return recvNonBlockBuf(fd, buf);
      default: {
        // macOS poll(2) is unreliable on FIFOs; the kqueue registration drives readiness there.
        if (!this.rwfUnsupported) {
          const n = caught(() => readNowaitBuf(fd, buf), ThrownSysErrorError);
          if (!(n instanceof ThrownSysErrorError) && n === null) {
            this.rwfUnsupported = true;
          } else {
            if (!(n instanceof ThrownSysErrorError) && n !== null) return n;
            if (!(n instanceof ThrownSysErrorError)) unreachable();
            throw new ThrownSysErrorError(n.error);
          }
        }
        // Poll first even when labelled nonblocking: some callers (FileResponseStream) label by fd kind, not by O_NONBLOCK.
        const readable = isReadable(fd);
        if (readable === Pollable.Ready || readable === Pollable.Hup) return readBuf(fd, buf);
        throw new ThrownSysErrorError(SysErrorError.retry().withFd(fd));
      }
    }
  }

  /** One syscall into `buf`, which `clampLen` has cut; charges the limit and the byte budget and advances the offset. A limit that is (or gets) used up is this reader's EOF. */
  readOnce(this: Pinned<PosixBufferedReader>, fileType: FileType, fd: Fd, buf: Pinned<BorrowedBuf<u8, Bytes>>): ReadOnce {
    if (this.limit === 0) return { kind: ReadOnceKind.Stop, value: { kind: StopKind.Eof } };
    const result = caught(() => this.sysRead(fileType, fd, buf), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError) && result === 0) return { kind: ReadOnceKind.Stop, value: { kind: StopKind.Eof } };
    if (!(result instanceof ThrownSysErrorError)) {
      const n = result as usize;
      this.offset += n;
      const limitReached = readLimitCharge(new ToLimitOfPosixBufferedReader(this), n);
      if (this.chargeMaxBuffer(n)) return { kind: ReadOnceKind.Read, first: n, second: { kind: StopKind.OverBudget } };
      if (limitReached) return { kind: ReadOnceKind.Read, first: n, second: { kind: StopKind.Eof } };
      return { kind: ReadOnceKind.Read, first: n, second: null };
    }
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.isRetry()) return { kind: ReadOnceKind.Stop, value: { kind: StopKind.WouldBlock } };
    }
    if (!(result instanceof ThrownSysErrorError)) unreachable();
    const err = result.error;
    this.updateFlags(f => {
      f.value |= READER_FLAGS_READ_FAILED;
    });
    return { kind: ReadOnceKind.Stop, value: { kind: StopKind.Error, value: err } };
  }

  /** Reads into the empty `scratch` until it is worth delivering; returns why it stopped (`null`: deliver and keep going). */
  fillScratch(this: Pinned<PosixBufferedReader>, fileType: FileType, fd: Fd, scratch: Pinned<Buf>): Stop | null {
    const capacity = scratch.room.length;
    while (capacity - scratch.length > 0x4000 && scratch.length < 0 + Math.trunc(capacity / 2)) {
      const read = appendWith2(scratch, this.clampLen(USIZE_MAX), spare => this.readOnce(fileType, fd, spare));
      if (read.kind === ReadOnceKind.Read) {
        const stop = read.second;
        if (stop !== null || fileType === FileType.Pipe) return stop;
      } else {
        return read.value;
      }
    }
    return null;
  }

  /** Reads into `buffer` until it is worth delivering (streaming) or exhausted (buffering). */
  fillBuffer(this: Pinned<PosixBufferedReader>, fileType: FileType, fd: Fd, buffer: Pinned<Buf>, streaming: boolean): Stop | null {
    for (;;) {
      buffer.reserve(0x4000);
      const read = appendWith2(buffer, this.clampLen(USIZE_MAX), spare => this.readOnce(fileType, fd, spare));
      if (read.kind === ReadOnceKind.Read) {
        const stop = read.second;
        if (stop !== null || fileType === FileType.Pipe || (streaming && buffer.length >= 0x20000)) return stop;
      } else {
        return read.value;
      }
    }
  }
}

export const READER_FLAGS_CLOSED_WITHOUT_REPORTING: ReaderFlags = 1 << 5;
const READER_FLAGS_IS_DONE: ReaderFlags = 1 << 0;
const READER_FLAGS_IS_PAUSED: ReaderFlags = 1 << 9;
const READER_FLAGS_KEEP_ALIVE: ReaderFlags = 1 << 10;
export const READER_FLAGS_MEMFD: ReaderFlags = 1 << 7;
export const READER_FLAGS_NONBLOCKING: ReaderFlags = 1 << 2;
const READER_FLAGS_POLLABLE: ReaderFlags = 1 << 1;

/** A read failed with a non-retry errno. Set before the bytes read ahead of the failure are delivered, so a pull from inside that delivery cannot read the fd past the error. `start()`, `unpause()` and `from()` keep it: only `reset()` clears it. */
const READER_FLAGS_READ_FAILED: ReaderFlags = 1 << 11;

export const READER_FLAGS_RECEIVED_EOF: ReaderFlags = 1 << 4;
export const READER_FLAGS_SOCKET: ReaderFlags = 1 << 3;
const READER_FLAGS_USE_PREAD: ReaderFlags = 1 << 8;

/** One `read` or `readChunks` call. */
class ReadLoop implements Value {
  constructor(
    public reader: Pinned<PosixBufferedReader>,
    readonly fd: Fd,
    readonly fileType: FileType,
    readonly streaming: boolean,
    public receivedHup: boolean,
    public scratch: Pinned<PipeReadScratchGuard> | null,
    /** Out of the reader, so a re-entrant read cannot alias or reallocate it under the consumer. */
    public lent: Pinned<Buf> | null,
    /** Why the last `fill` stopped. */
    public stop: Stop | null,
  ) {}

  dropSelf(this: Pinned<ReadLoop>): void {
    const scratch = this.scratch;
    if (scratch !== null) scratch.drop();
  }

  static begin(reader: Pinned<PosixBufferedReader>, event: IoEvent | null, streaming: boolean): Pinned<ReadLoop> {
    const beginRead = reader.beginRead();
    if (beginRead === null) throw new ThrownReadResult({ kind: ReadResultKind.Pending });
    const [fd, fileType] = beginRead;
    let receivedHup: boolean;
    if (event !== null) {
      receivedHup = event.isHup();
    } else {
      switch (reader.readiness(fileType, fd)) {
        case Pollable.Ready:
          receivedHup = false;
          break;
        case Pollable.Hup:
          receivedHup = true;
          break;
        default:
          throw new ThrownReadResult(reader.registerPoll());
      }
    }
    return new ReadLoop(
      reader,
      fd,
      fileType,
      streaming,
      receivedHup,
      eventLoopCtxPipeReadScratch().claim(),
      /* lent */ null,
      /* stop */ null,
    );
  }

  /** Returns what there is to deliver. */
  fill(this: Pinned<ReadLoop>): [Chunk, ReadState] | null {
    const { reader, streaming } = this;
    const buffer = pinned(reader.buffer.taken());
    let fromScratch = OF_TEXT_TABLE;
    const scratch = this.scratch;
    if (scratch !== null && buffer.length === 0 && (streaming || buffer.room.length === 0)) {
      const scratch2 = scratch.emptyBuffer();
      this.stop = reader.fillScratch(this.fileType, this.fd, scratch2);
      fromScratch = scratch2.bytes();
    } else {
      this.stop = reader.fillBuffer(this.fileType, this.fd, buffer, streaming);
    }
    const stop = this.stop;
    let state: ReadState;
    if (stop !== null && (stop.kind === StopKind.Eof || stop.kind === StopKind.OverBudget)) {
      // Before the final chunk is delivered, so a consumer that pulls again from inside it finds the reader done instead of reading past EOF or the byte budget.
      reader.closeWithoutReporting();
      state = ReadState.Eof;
    } else if (stop !== null && stop.kind === StopKind.WouldBlock) {
      state = ReadState.Drained;
    } else {
      state = ReadState.Progress;
    }
    if (!streaming) {
      buffer.add(fromScratch);
      reader.buffer.become(buffer);
      return null;
    }
    if (buffer.length === 0) {
      reader.buffer.become(buffer);
      return fromScratch.length !== 0 ? [{ kind: ChunkKind.Scratch, value: fromScratch }, state] : null;
    }
    const stop2 = this.stop;
    if (stop2 !== null && (stop2.kind === StopKind.Eof || stop2.kind === StopKind.OverBudget || stop2.kind === StopKind.Error)) {
      return [{ kind: ChunkKind.Owned, value: buffer }, state];
    }
    this.lent = buffer;
    return [{ kind: ChunkKind.Buffer, value: this.lent }, state];
  }

  advance(this: Pinned<ReadLoop>, keepGoing: boolean): ControlFlow<ReadResult, true> {
    const { reader, lent } = this;
    this.lent = null;
    if (lent !== null) reader.reuseBuffer(lent);
    const old = this.stop;
    this.stop = null;
    if (old !== null && (old.kind === StopKind.Eof || old.kind === StopKind.OverBudget)) {
      return { kind: ControlFlowKind.Break, value: reader.doneOnce() };
    }
    if (old !== null && old.kind === StopKind.Error) {
      const err = old.value;
      return { kind: ControlFlowKind.Break, value: { kind: ReadResultKind.Err, value: err } };
    }
    const wouldBlock = old !== null && old.kind === StopKind.WouldBlock;
    // Re-entrant JS inside the consumer can close the reader (nested on_pull -> read -> EOF); the captured `fd` is then stale.
    if (reader.isDone()) return { kind: ControlFlowKind.Break, value: { kind: ReadResultKind.Pending } };
    if (wouldBlock) {
      if (this.fileType === FileType.File) {
        if (IS_MAC) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} Received EAGAIN while reading from a file. This is a bug.\n`,
          );
          flush();
        }
        return { kind: ControlFlowKind.Break, value: { kind: ReadResultKind.Pending } };
      }
      return { kind: ControlFlowKind.Break, value: reader.registerPoll() };
    }
    if (!keepGoing && !this.receivedHup) return { kind: ControlFlowKind.Break, value: { kind: ReadResultKind.Pending } };
    if (this.fileType !== FileType.Pipe) return { kind: ControlFlowKind.Continue, value: true };
    // One read per wakeup, unless the pipe hung up. The consumer may have opened a new writer since, and a FIFO rejects RWF_NOWAIT, so ask again before a read that could block.
    if (!this.receivedHup) return { kind: ControlFlowKind.Break, value: reader.registerPoll() };
    switch (isReadable(this.fd)) {
      case Pollable.Hup:
        break;
      case Pollable.Ready:
        this.receivedHup = false;
        break;
      default:
        return { kind: ControlFlowKind.Break, value: reader.registerPoll() };
    }
    return { kind: ControlFlowKind.Continue, value: true };
  }
}

const enum StopKind {
  Eof,
  OverBudget,
  WouldBlock,
  Error,
}
type Stop =
  | { readonly kind: StopKind.Eof }
  | { readonly kind: StopKind.OverBudget }
  | { readonly kind: StopKind.WouldBlock }
  | { readonly kind: StopKind.Error; readonly value: Pinned<SysErrorError> };

const enum ReadOnceKind {
  Read,
  Stop,
}
type ReadOnce =
  | { readonly kind: ReadOnceKind.Read; readonly first: usize; readonly second: Stop | null }
  | { readonly kind: ReadOnceKind.Stop; readonly value: Stop };

class ThrownReadResult {
  constructor(readonly error: ReadResult) {}
}

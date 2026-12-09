"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { failureOf } from "../../rust/core.ts";
import { Ptr } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { FD_INVALID, type Fd } from "../bun-core/util.ts";
import { dropMaybeOwnedFile } from "../common/members.ts";
import { ownDrop } from "../common/traits.ts";
import { closerClose } from "./index.ts";
import { OWNER_NULL, type Owner } from "./owner.ts";
import { type FilePoll, type Flags, OneShotFlag } from "./posix-event-loop.ts";
import { OwnedFilePoll } from "../model/io/posix-event-loop.ts";
import { borrow } from "../model/sys/file.ts";
import { cellPutBack } from "../ptr/index.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import {
  MAYBE_OWNED_FILE_INVALID,
  type MaybeOwnedFile,
  MaybeOwnedFileKind,
  maybeOwnedFileDefault,
  maybeOwnedFileIsOwned,
} from "../sys/file.ts";

class ToPollOfPipeHandle extends Ptr<Pinned<OwnedFilePoll<true>> | null> {
  constructor(private readonly it: Pinned<PipeHandle>) {
    super();
  }

  get(): Pinned<OwnedFilePoll<true>> | null {
    return this.it.poll;
  }

  set(x: Pinned<OwnedFilePoll<true>> | null): void {
    this.it.poll = x;
  }
}

/** An fd, and its poll once it is waited on. */
export class PipeHandle implements Value {
  constructor(
    /** `INVALID` when closed. */
    public file: MaybeOwnedFile,
    /** Forced: the kernel keeps a fired poll for as long as the file is open. */
    public poll: Pinned<OwnedFilePoll<true>> | null,
    public owner: Owner,
  ) {}

  moved(): PipeHandle {
    return new PipeHandle(this.file, this.poll, this.owner);
  }

  become(this: Pinned<PipeHandle>, other: PipeHandle): void {
    this.file = other.file;
    this.poll = other.poll;
    this.owner = other.owner;
  }

  static closed(): Pinned<PipeHandle> {
    return new PipeHandle(MAYBE_OWNED_FILE_INVALID(), null, OWNER_NULL);
  }

  /** `null` without a poll. The cell is empty while `f` runs. */
  withPollFileType(this: Pinned<PipeHandle>, f: (a: Pinned<FilePoll>) => FileType): FileType | null {
    const old = this.poll;
    this.poll = null as Pinned<OwnedFilePoll<true>> | null;
    const poll = old;
    let value2Lives = true;
    try {
      const result = poll !== null ? f(poll.value) : null;
      value2Lives = false;
      const old = this.poll;
      this.poll = poll;
      if (old !== null) old.drop();
      return result;
    } finally {
      if (value2Lives && poll !== null) poll.drop();
    }
  }

  /** `null` without a poll. The cell is empty while `f` runs. */
  withPoll_3(this: Pinned<PipeHandle>, f: (a: Pinned<FilePoll>) => void): true | ThrownSysErrorError | null {
    const old = this.poll;
    this.poll = null as Pinned<OwnedFilePoll<true>> | null;
    const poll = old;
    let value2Lives = true;
    try {
      const result = poll !== null ? failureOf(() => f(poll.value), ThrownSysErrorError) : null;
      value2Lives = false;
      const old = this.poll;
      this.poll = poll;
      if (old !== null) old.drop();
      return result;
    } finally {
      if (value2Lives && poll !== null) poll.drop();
    }
  }

  /** `null` without a poll. The cell is empty while `f` runs. */
  withPoll(this: Pinned<PipeHandle>, f: (a: Pinned<FilePoll>) => void): true | null {
    const old = this.poll;
    this.poll = null as Pinned<OwnedFilePoll<true>> | null;
    const poll = old;
    let value2Lives = true;
    try {
      let result: true | null;
      if (poll !== null) {
        f(poll.value);
        result = true;
      } else {
        result = null;
      }
      value2Lives = false;
      const old = this.poll;
      this.poll = poll;
      if (old !== null) old.drop();
      return result;
    } finally {
      if (value2Lives && poll !== null) poll.drop();
    }
  }

  setOwner(this: Pinned<PipeHandle>, owner: Owner): void {
    "use inline";
    this.owner = owner;
    this.withPoll(poll => {
      poll.setOwner(owner);
    });
  }

  getFd(this: Pinned<PipeHandle>): Fd {
    const old = this.file;
    this.file = maybeOwnedFileDefault();
    const value = old;
    let value2Lives = true;
    try {
      const file = value.kind === MaybeOwnedFileKind.Owned ? value.value : borrow(value.value);
      const result = file.handle;
      value2Lives = false;
      const old = this.file;
      this.file = value;
      dropMaybeOwnedFile(old);
      return result;
    } finally {
      if (value2Lives) dropMaybeOwnedFile(value);
    }
  }

  ownsFile(this: Pinned<PipeHandle>): boolean {
    const old = this.file;
    this.file = maybeOwnedFileDefault();
    const maybeOwnedFile = old;
    let value2Lives = true;
    try {
      const result = maybeOwnedFileIsOwned(maybeOwnedFile);
      value2Lives = false;
      const old = this.file;
      this.file = maybeOwnedFile;
      dropMaybeOwnedFile(old);
      return result;
    } finally {
      if (value2Lives) dropMaybeOwnedFile(maybeOwnedFile);
    }
  }

  isClosed(this: Pinned<PipeHandle>): boolean {
    return this.getFd() === FD_INVALID;
  }

  hasPoll(this: Pinned<PipeHandle>): boolean {
    const value = this.poll;
    this.poll = null;
    let oldLives = true;
    try {
      const isSome = value !== null;
      oldLives = false;
      cellPutBack<Pinned<OwnedFilePoll<true>> | null, OwnedFilePoll<true>>(new ToPollOfPipeHandle(this), value, ownDrop);
      return isSome;
    } finally {
      if (oldLives && value !== null) value.drop();
    }
  }

  /** Does nothing without a poll. */
  setPollFlag(this: Pinned<PipeHandle>, flag: Flags): void {
    "use inline";
    this.withPoll(poll => {
      poll.setFlag(flag);
    });
  }

  setFile(this: Pinned<PipeHandle>, file: MaybeOwnedFile): void {
    "use inline";
    let fileLives = true;
    try {
      this.close();
      fileLives = false;
      const old = this.file;
      this.file = file;
      dropMaybeOwnedFile(old);
      return;
    } finally {
      if (fileLives) dropMaybeOwnedFile(file);
    }
  }

  /** Releases the poll. */
  takeFile(this: Pinned<PipeHandle>): MaybeOwnedFile {
    "use inline";
    const old = this.poll;
    this.poll = null;
    if (old !== null) old.drop();
    const oldFile = this.file;
    this.file = maybeOwnedFileDefault();
    return oldFile;
  }

  addPoll(this: Pinned<PipeHandle>): void {
    const poll = pinned(OwnedFilePoll.new(this.getFd(), this.owner, true));
    const old = this.poll;
    this.poll = poll;
    if (old !== null) old.drop();
  }

  /** Asks for one event. Does nothing without a poll. */
  register(this: Pinned<PipeHandle>, flag: Flags): void {
    "use inline";
    const x = this.withPoll_3(poll => {
      poll.registerWith(flag, OneShotFlag.Dispatch);
    });
    if (x !== null && x instanceof ThrownSysErrorError) throw x;
  }

  /** `false` if it was closed already. */
  close(this: Pinned<PipeHandle>): boolean {
    // kqueue misses the EOF of a non-blocking FIFO whose write end closes on another thread just before the read end is re-armed.
    const file = this.takeFile();
    switch (file.kind) {
      case MaybeOwnedFileKind.Owned: {
        const file2 = file.value;
        closerClose(file2);
        break;
      }
      case MaybeOwnedFileKind.Borrowed:
        return file.value !== FD_INVALID;
    }
    return true;
  }

  /** A borrowed fd keeps its poll, to be used again. */
  closeIfOwned(this: Pinned<PipeHandle>): void {
    "use inline";
    if (this.ownsFile()) this.close();
  }

  dropSelf(this: Pinned<PipeHandle>): void {
    this.close();
  }
}

/** Kind of fd a `FilePoll` (or pipe reader/writer) is wrapping. */
export const enum FileType {
  File,
  Pipe,
  NonblockingPipe,
  Socket,
}

export function fileTypeIsBlocking(self: FileType): boolean {
  return self === FileType.Pipe;
}

export const enum ReadState {
  /**
   * The most common scenario
   * Neither EOF nor EAGAIN
   */
  Progress,
  /** Received a 0-byte read, or the reader's limit or byte budget is used up: nothing more will be read */
  Eof,
  /** Received an EAGAIN */
  Drained,
}

/** One delivery from a `BufferedReader`. The variant says who owns the bytes, so a consumer never has to work that out from the pointer. */
export const enum ChunkKind {
  /** The loop's shared scratch: gone once the closure returns. Copy what you keep. */
  Scratch,
  /** The reader's own buffer, which it clears and reuses after the call. Copy what you keep, or `take()` it when moving beats copying. */
  Buffer,
  /** The reader is finished with these bytes (EOF, limit, error, budget): yours to move. */
  Owned,
}
export type Chunk =
  | { readonly kind: ChunkKind.Scratch; readonly value: Bytes }
  | { readonly kind: ChunkKind.Buffer; readonly value: Pinned<Buf> }
  | { readonly kind: ChunkKind.Owned; readonly value: Pinned<Buf> };

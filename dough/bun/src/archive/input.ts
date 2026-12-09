"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../rust/bytes.ts";
import { caught, holdsFor } from "../../rust/core.ts";
import { divCeilU64, maxU64, minU64, saturatingAddU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { VecU8AsAsRef } from "../ahead.ts";
import { type Failure, FailureKind, ThrownErrorFailure, failureFromErrorProblem, viaZipError } from "./error.ts";
import { appendWith_U8ResultUsizeSysErrorErrorFn } from "../bun-core/index.ts";
import { type Fd, ISDIR, ISREG } from "../bun-core/util.ts";
import { dropMaybeOwnedFile } from "../common/members.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import type { AsRef } from "../model/core/convert.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { borrow } from "../model/sys/file.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File, type MaybeOwnedFile, MaybeOwnedFileKind, maybeOwnedFileFrom } from "../sys/file.ts";
import { NOCTTY, NONBLOCK, RDONLY, TAG_read, fstat, stat } from "../sys/index.ts";
import { PART_LEN } from "../zip/compress.ts";
import { ProblemKind } from "../zip/error.ts";
import { readInto } from "../zip/source.ts";

function cloneLocation(location: Location): Location {
  switch (location.kind) {
    case LocationKind.Path:
      return { kind: LocationKind.Path, value: pinned(location.value.clone()) };
    case LocationKind.Fd:
      return { kind: LocationKind.Fd, value: location.value };
  }
}

export function viewMAXREAD(): 262144 {
  return 262144;
}

export const enum LocationKind {
  Path,
  Fd,
}
export type Location =
  { readonly kind: LocationKind.Path; readonly value: Pinned<FilePath> } | { readonly kind: LocationKind.Fd; readonly value: Fd };

export class FilePath implements Value {
  constructor(
    public given: Bytes,
    public pinned: Bytes | ThrownSysErrorError | null,
  ) {}

  clone(this: Pinned<FilePath>): FilePath {
    return new FilePath(this.given, this.pinned);
  }

  static new(given: Bytes): Pinned<FilePath> {
    return new FilePath(kept(given), null);
  }

  getGiven(this: Pinned<FilePath>): Bytes {
    return this.given;
  }

  resolve(this: Pinned<FilePath>): Pinned<GenericPath<Pinned<HeapBackend>>> {
    return GenericPath.fromU8(this.getGiven());
  }

  /** As `Bun.file()` and `Bun.write()` hand it to the system. */
  resolved(this: Pinned<FilePath>): Pinned<GenericPath<Pinned<HeapBackend>>> {
    const pinned = this.pinned;
    if (pinned !== null) {
      try {
        const result = pinned instanceof ThrownSysErrorError ? pinned : pinned;
        if (result instanceof ThrownSysErrorError) throw result;
        return GenericPath.fromU8(result);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(e.error.clone());
      }
    }
    return this.resolve();
  }

  /** What it has been pinned to, if it stands for something else by now. */
  leftBehind(this: Pinned<FilePath>): Bytes | null {
    const bytes = this.pinned;
    if (bytes === null) return null;
    const pinned = bytes instanceof ThrownSysErrorError ? bytes : bytes;
    if (!!(pinned instanceof ThrownSysErrorError)) return null;
    const result = caught(() => this.resolve(), ThrownSysErrorError);
    return !(!(result instanceof ThrownSysErrorError) && isSame(result.asSlice(), pinned)) ? pinned : null;
  }
}

function inputStat(path: Bytes): Pinned<Stat> {
  return stat(path);
}

function open(path: Bytes): Pinned<File> {
  "use inline";
  return File.open(path, RDONLY | NONBLOCK | NOCTTY, 0);
}

/** Up to `maxLen` bytes from `offset` on. */
export class FileRange implements Value {
  constructor(
    public location: Location,
    public offset: u64,
    readonly maxLen: u64,
  ) {}

  clone(this: Pinned<FileRange>): FileRange {
    return new FileRange(cloneLocation(this.location), this.offset, this.maxLen);
  }

  path(this: Pinned<FileRange>): Pinned<FilePath> | null {
    "use inline";
    const location = this.location;
    if (location.kind === LocationKind.Path) return location.value;
    return null;
  }

  needsPin(this: Pinned<FileRange>): boolean {
    return false;
  }

  /** On Windows, `Bun.file()` and `Bun.write()` go by the working directory at the time of the call. */
  pin(this: Pinned<FileRange>): void {
    if (this.needsPin()) {
      const location = this.location;
      if (location.kind === LocationKind.Path) {
        const path = location.value;
        path.pinned = caught((): Bytes => kept(path.resolve().asSlice()), ThrownSysErrorError);
      }
    }
  }

  withPath(this: Pinned<FileRange>, err: Pinned<SysErrorError>): Pinned<SysErrorError> {
    "use cold";
    const location = this.location;
    if (location.kind === LocationKind.Path) {
      const path = location.value;
      return err.withPath(path.getGiven());
    }
    return err.withFd(location.value);
  }

  /** For an error in reading the file. */
  nameIn(this: Pinned<FileRange>, error: Failure): Failure {
    "use cold";
    if (error.kind === FailureKind.Read) {
      const err = error.value;
      return { kind: FailureKind.Read, value: this.withPath(err) };
    }
    return error;
  }

  stat(this: Pinned<FileRange>): Pinned<Stat> {
    const location = this.location;
    let stat: Pinned<Stat> | ThrownSysErrorError;
    if (location.kind === LocationKind.Path) {
      const path = location.value;
      stat = caught((): Pinned<Stat> => inputStat(path.resolved().asSlice()), ThrownSysErrorError);
    } else {
      const fd = location.value;
      stat = caught((): Pinned<Stat> => fstat(fd), ThrownSysErrorError);
    }
    try {
      if (stat instanceof ThrownSysErrorError) throw stat;
      return stat;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownSysErrorError(this.withPath(e.error));
    }
  }

  /** Neither a regular file nor a directory. Opening a pipe to find out is not without effect on the other end. */
  isStream(this: Pinned<FileRange>): boolean {
    "use inline";
    const mode = this.stat().stMode;
    return !(ISREG(mode) || ISDIR(mode));
  }

  /** Whether it is all of what is at a path, and `other` is somewhere else. */
  isWholeFileBesides(this: Pinned<FileRange>, other: Pinned<FileRange> | null): boolean {
    const offset = this.offset;
    const result = caught(() => this.stat(), ThrownSysErrorError);
    if (!(this.location.kind === LocationKind.Path && offset === 0n && !(result instanceof ThrownSysErrorError))) return false;
    const stat = pinned(result.copy());
    const isSame = (other: Pinned<Stat>): boolean => other.stDev === stat.stDev && other.stIno === stat.stIno;
    const x = wrapU64(stat.stSize);
    const holds =
      x >= 1n &&
      x <= this.maxLen &&
      !(
        other !== null &&
        holdsFor(
          caught(() => other.stat(), ThrownSysErrorError),
          result => !(result instanceof ThrownSysErrorError) && isSame(result),
        )
      );
    return holds;
  }

  /** Only a regular file: a thread could wait for anything else forever. */
  openFile(this: Pinned<FileRange>): [MaybeOwnedFile, Pinned<Stat>] {
    const location = this.location;
    let file: MaybeOwnedFile;
    if (location.kind === LocationKind.Path) {
      const path = location.value;
      const file2 = caught(() => open(path.resolved().asSlice()), ThrownSysErrorError);
      const file3 = file2;
      let resultLives = true;
      try {
        let file3: Pinned<File>;
        try {
          resultLives = false;
          if (file2 instanceof ThrownSysErrorError) throw file2;
          file3 = file2;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownSysErrorError(this.withPath(e.error));
        }
        file = maybeOwnedFileFrom(file3);
      } finally {
        if (resultLives && !(file3 instanceof ThrownSysErrorError)) file3.drop();
      }
    } else {
      file = { kind: MaybeOwnedFileKind.Borrowed, value: location.value };
    }
    let fileLives = true;
    try {
      let stat2: Pinned<Stat>;
      try {
        const maybeOwnedFileFile = file.kind === MaybeOwnedFileKind.Owned ? file.value : borrow(file.value);
        stat2 = maybeOwnedFileFile.stat();
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(this.withPath(e.error));
      }
      if (!ISREG(stat2.stMode)) {
        const errno = ISDIR(stat2.stMode) ? SystemErrno.EISDIR : SystemErrno.ENODEV;
        throw new ThrownSysErrorError(this.withPath(SysErrorError.fromCode(errno, TAG_read)));
      }
      fileLives = false;
      return [file, stat2.copy()];
    } finally {
      if (fileLives) dropMaybeOwnedFile(file);
    }
  }

  open(this: Pinned<FileRange>): [Input, Pinned<Stat>] {
    let result: [MaybeOwnedFile, Pinned<Stat>];
    try {
      result = this.openFile();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Read, value: e.error });
    }
    const file = result[0];
    const stat = pinned(result[1].copy());
    let fileLives = true;
    try {
      const size = wrapU64(stat.stSize);
      const start = this.offset;
      if (size !== 0n) {
        const size2 = minU64(saturatingSubU64(size, start), this.maxLen);
        fileLives = false;
        return [{ kind: InputKind.File, file, start, size: size2 }, stat.copy()];
      }
      // What is in /proc and /sys has no size until it is read, and some of it has no end to speak of.
      const out = pinned(new Buf());
      for (;;) {
        const done = u64(out.length);
        if (done > MAX_LEN) {
          const tooLong = SysErrorError.fromCode(SystemErrno.EFBIG, TAG_read);
          throw new ThrownErrorFailure({ kind: FailureKind.Read, value: this.withPath(tooLong) });
        }
        const len = usizeOf(minU64(wrapU64(this.maxLen - done), minU64(maxU64(done, 64n), MAX_LEN / 8n)));
        let read2: usize | ThrownErrorFailure;
        try {
          const file2 = file.kind === MaybeOwnedFileKind.Owned ? file.value : borrow(file.value);
          read2 = appendFrom(file2, wrapU64(start + done), len, out);
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          read2 = e;
        }
        let result: usize;
        try {
          if (read2 instanceof ThrownErrorFailure) throw read2;
          result = read2;
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          throw new ThrownErrorFailure(this.nameIn(e.error));
        }
        if (result < Math.max(len, 1)) return [{ kind: InputKind.Memory, value: new VecU8AsAsRef(out) }, stat.copy()];
      }
    } finally {
      if (fileLives) dropMaybeOwnedFile(file);
    }
  }
}

const MAX_LEN: u64 = 0x4000000n; // 64n * PART_LEN

export const enum InputKind {
  Memory,
  File,
}
export type Input =
  | { readonly kind: InputKind.Memory; readonly value: AsRef }
  | { readonly kind: InputKind.File; readonly file: MaybeOwnedFile; readonly start: u64; readonly size: u64 };

export function inputParts(self: Input): u64 {
  "use inline";
  return maxU64(divCeilU64(viewSize(inputView(self)), u64(PART_LEN)), 1n);
}

/** What is read at once is taken as it is. Otherwise, the size has been counted on. */
export function inputReadPart(self: Input, part: u64, buffer: Pinned<Buf>): Bytes {
  "use noinline";
  const view = inputView(self);
  const len = u64(PART_LEN);
  const bytes = viewReadUpTo(view, wrapU64(part * len), len, buffer);
  const isWhole = wrapU64(wrapU64(part * len) + u64(bytes.length)) === minU64(viewSize(view), wrapU64(wrapU64(part + 1n) * len));
  if (isWhole || inputParts(self) === 1n) return bytes;
  throw new ThrownErrorFailure({ kind: FailureKind.Shrank, value: NOTHING });
}

/** Returns how much that was. */
export function inputCopyTo(self: Input, file: Pinned<File>): u64 {
  const buffer = pinned(new Buf());
  let done: u64 = 0n;
  for (;;) {
    const bytes = viewReadUpTo(inputView(self), done, u64(PART_LEN), buffer);
    if (bytes.length === 0) {
      if (done === viewSize(inputView(self))) return done;
      throw new ThrownErrorFailure({ kind: FailureKind.ArchiveShrank });
    }
    try {
      file.writeAll(bytes);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
    }
    done = wrapU64(done + u64(bytes.length));
  }
}

export function inputView(self: Input): InputView {
  if (self.kind === InputKind.Memory) {
    const bytes = self.value;
    return { kind: ViewKind.Memory, value: bytes.asRef() };
  }
  const { file, start, size } = self;
  const file2 = file.kind === MaybeOwnedFileKind.Owned ? file.value : borrow(file.value);
  return { kind: ViewKind.File, file: file2, start, size };
}

export const enum ViewKind {
  Memory,
  File,
}
export type InputView =
  | { readonly kind: ViewKind.Memory; readonly value: Bytes }
  | { readonly kind: ViewKind.File; readonly file: Pinned<File>; readonly start: u64; readonly size: u64 };

/** Fewer than `len` bytes at the end, also of a file that has shrunk. In `buffer` unless they are in memory already. */
export function viewReadUpTo(self: InputView, offset: u64, len: u64, buffer: Pinned<Buf>): Bytes {
  const len2 = usizeOf(minU64(len, saturatingSubU64(viewSize(self), offset)));
  if (self.kind === ViewKind.Memory) {
    const bytes = self.value;
    return bytes.subarray(Math.min(usizeOf(offset), bytes.length), Math.min(usizeOf(offset), bytes.length) + len2);
  }
  const { file, start } = self;
  buffer.length = 0;
  appendFrom(file, wrapU64(start + offset), len2, buffer);
  return buffer.bytes();
}

function appendFrom(file: Pinned<File>, offset: u64, len: usize, out: Pinned<Buf>): usize {
  out.reserve(len);
  try {
    return appendWith_U8ResultUsizeSysErrorErrorFn(out, len, spare => file.preadAllBuf(spare, offset));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownErrorFailure({ kind: FailureKind.Read, value: e.error });
  }
}

export function viewSize(self: InputView): u64 {
  "use inline";
  if (self.kind === ViewKind.Memory) {
    const bytes = self.value;
    return u64(bytes.length);
  }
  return self.size;
}

export function viewReadInto(self: InputView, offset: u64, len: usize, out: Pinned<Buf>): void {
  if (self.kind === ViewKind.Memory) {
    const bytes = self.value;
    viaZipError(() => readInto(bytes, offset, len, out));
    return;
  }
  const { file, start, size } = self;
  const isThere = saturatingAddU64(offset, u64(len)) <= size && appendFrom(file, wrapU64(start + offset), len, out) === len;
  if (!isThere) throw new ThrownErrorFailure(failureFromErrorProblem({ kind: ProblemKind.UnexpectedEnd }));
}

export function viewInMemory(self: InputView): Bytes | null {
  "use inline";
  if (self.kind === ViewKind.Memory) return self.value;
  return null;
}

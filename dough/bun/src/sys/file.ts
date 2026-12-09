"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, failureOf } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { i64, u64, wrapI64 } from "dough";
import { FD_INVALID, type Fd, fdCwd } from "../bun-core/util.ts";
import { BufWriter } from "../model/alloc/io/buffered/bufwriter.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { dirname } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { Dir } from "./dir.ts";
import { ThrownSysErrorError } from "./error.ts";
import { fdClose } from "./fd.ts";
import {
  CREAT,
  O_CLOEXEC,
  RDONLY,
  SizeHint,
  TRUNC,
  WRONLY,
  fstat,
  getFdPath,
  getFileSize,
  mkdirRecursiveAt,
  open,
  openatA,
  preadBuf,
  preadNoRestoreBuf,
  pwrite,
  read,
  readBuf,
  readFillVec,
  setFileOffset,
  write,
} from "./index.ts";

export class File implements Value {
  constructor(public handle: Fd) {}

  moved(): File {
    return new File(this.handle);
  }

  drop(this: Pinned<File>): void {
    fdClose(this.handle);
  }

  [Symbol.dispose](this: Pinned<File>): void {
    "use inline";
    this.drop();
  }

  /** Take ownership of an open fd. */
  static fromFd(fd: Fd): File {
    return new File(fd);
  }

  /**
   * Disarm the drop guard and return the raw `Fd`. The caller takes over
   * the descriptor's lifecycle.
   */
  intoRaw(this: Pinned<File>): Fd {
    "use inline";
    return this.handle;
  }

  static open(path: Bytes, flags: i32, mode: u32): File {
    "use inline";
    return File.fromFd(open(path, flags, mode));
  }

  /**
   * `openat` accepting a non-sentinel `&[u8]`; `&ZStr` callers
   * deref-coerce to `&[u8]`.
   */
  static openat(dir: Fd, path: Bytes, flags: i32, mode: u32): File {
    "use inline";
    return File.fromFd(openatA(dir, path, flags, mode));
  }

  /**
   * `openat` against cwd, auto-creating parent
   * directories on the first failure (mkdir -p of `dirname(path)`, then
   * retry once).
   */
  static makeOpen(path: Bytes, flags: i32, mode: u32): File {
    return File.makeOpenat(fdCwd(), path, flags, mode);
  }

  /**
   * `openat`; on failure, recursively create `dirname(path)` (errors from
   * the mkdir are swallowed) then retry the open once. If `path` has no
   * dirname, the original error is returned.
   */
  static makeOpenat(dir: Fd, path: Bytes, flags: i32, mode: u32): File {
    const fd = caught(() => openatA(dir, path, flags, mode), ThrownSysErrorError);
    if (!(fd instanceof ThrownSysErrorError)) return File.fromFd(fd);
    const err = fd.error;
    const dirPath = dirname(path);
    if (dirPath !== null) {
      failureOf(() => mkdirRecursiveAt(dir, dirPath), ThrownSysErrorError);
      return File.fromFd(openatA(dir, path, flags, mode));
    }
    throw new ThrownSysErrorError(err);
  }

  /** Create a file at `path` relative to `dir`, optionally truncating. */
  static create(dir: Pinned<Dir>, path: Bytes, truncate: boolean): File {
    "use inline";
    const dir2 = dir.asFd();
    const flags = WRONLY | CREAT | O_CLOEXEC | (truncate ? TRUNC : 0);
    return File.fromFd(openatA(dir2, path, flags, 438));
  }

  /** Create a file at `path` relative to `dir`, optionally truncating. */
  static createFd(dir: Fd, path: Bytes, truncate: boolean): File {
    "use inline";
    const flags = WRONLY | CREAT | O_CLOEXEC | (truncate ? TRUNC : 0);
    return File.fromFd(openatA(dir, path, flags, 438));
  }

  read(this: Pinned<File>, buf: Bytes): usize {
    "use inline";
    return read(this.handle, buf);
  }

  writeAll(this: Pinned<File>, buf: Bytes): void {
    "use inline";
    while (buf.length !== 0) {
      const n = write(this.handle, buf);
      if (n === 0) return;
      buf = buf.subarray(n);
    }
  }

  /**
   * Loop `read()` into a **fixed** caller-owned slice until EOF or full.
   * Returns total bytes read.
   */
  readAll(this: Pinned<File>, buf: Bytes): usize {
    "use inline";
    return this.readAllBuf(pinned(new BorrowedBuf<u8, Bytes>(buf, 0)));
  }

  readAllBuf(this: Pinned<File>, cursor: Pinned<BorrowedBuf<u8, Bytes>>): usize {
    const start = cursor.filled;
    while (cursor.buf.length - cursor.filled !== 0 && readBuf(this.handle, cursor) !== 0) {}
    return cursor.filled - start;
  }

  /**
   * Growable-`Vec` variant (was previously misnamed `readAll`). Kept for
   * callers that want cursor-relative streaming into an existing `Vec`.
   */
  readToEndInto(this: Pinned<File>, buf: Pinned<Buf>): usize {
    return readFillVec(buf, 0x2000, (dst, given) => readBuf(this.handle, dst));
  }

  readToEnd(this: Pinned<File>): Buf {
    "use inline";
    const v = pinned(new Buf());
    // fstat-presized, pread-from-0; not a cursor read.
    this.readToEndWithArrayList(v, SizeHint.UnknownSize);
    return v.moved();
  }

  /**
   * Like `File.readToEnd` but
   * reserves only 64 bytes initially instead of fstat-presizing; for files
   * callers expect to be tiny (`.bun-tag`, lockfile markers, etc.).
   */
  readToEndSmall(this: Pinned<File>): Buf {
    "use inline";
    const v = pinned(new Buf());
    this.readToEndWithArrayList(v, SizeHint.ProbablySmall);
    return v.moved();
  }

  /**
   * `File.readToEndWithArrayList(buf, hint)` — like `readAll` but takes a
   * `SizeHint` so callers can pre-reserve. Returns total bytes appended.
   * `ProbablySmall` reserves 64; `UnknownSize` fstats and reserves
   * `size+16`.
   */
  readToEndWithArrayList(this: Pinned<File>, list: Pinned<Buf>, hint: SizeHint): usize {
    if (hint === SizeHint.ProbablySmall) {
      list.reserve(64);
    } else {
      // `stSize` is only a hint (sparse files, racing writers, /proc):
      // reserve fallibly so an absurd size surfaces as ENOMEM to the
      // caller instead of aborting the process in `handle_alloc_error`.
      const want = Math.max(saturatingAddUsize(this.getEndPos(), 16) - list.length, 0);
      list.reserveExactly(want);
    }
    return readFillVec(list, 16, (dst, off) => preadBuf(this.handle, dst, off));
  }

  pwriteAll(this: Pinned<File>, buf: Bytes, off: i64): void {
    "use inline";
    while (buf.length !== 0) {
      const n = pwrite(this.handle, buf, off);
      if (n === 0) return;
      buf = buf.subarray(n);
      off = wrapI64(off + i64(n));
    }
  }

  /**
   * Loop `pread()` from `offset` until `buf` is
   * full or EOF. Returns total bytes read (may be `< buf.len()` on EOF).
   */
  preadAll(this: Pinned<File>, buf: Bytes, offset: u64): usize {
    "use inline";
    return this.preadAllBuf(pinned(new BorrowedBuf<u8, Bytes>(buf, 0)), offset);
  }

  preadAllBuf(this: Pinned<File>, cursor: Pinned<BorrowedBuf<u8, Bytes>>, offset: u64): usize {
    const start = cursor.filled;
    while (cursor.buf.length - cursor.filled !== 0) {
      const at = wrapI64(wrapI64(offset) + i64(cursor.filled - start));
      if (preadNoRestoreBuf(this.handle, cursor, at) === 0) break;
    }
    return cursor.filled - start;
  }

  /** `lseek(SEEK_SET)`. */
  seekTo(this: Pinned<File>, offset: u64): void {
    setFileOffset(this.handle, offset);
  }

  /** The file's size in bytes. */
  getEndPos(this: Pinned<File>): usize {
    return usizeOf(getFileSize(this.handle));
  }

  stat(this: Pinned<File>): Stat {
    return fstat(this.handle).moved();
  }

  /** `bun.sys.File.getPath` — `getFdPath(this.handle, buf)`. */
  getPath(this: Pinned<File>, buf: Bytes): Bytes {
    return getFdPath(this.handle, buf);
  }

  /** Open + read + close. Accepts `&[u8]`; `&ZStr` callers deref-coerce. */
  static readFrom(dir: Pinned<Dir>, path: Bytes): Buf {
    const dir2 = dir.asFd();
    using f = pinned(File.openat(dir2, path, RDONLY, 0));
    // `Drop` closes the fd on all paths (no leak on read failure).
    return f.readToEnd();
  }

  /** Open + read + close. Accepts `&[u8]`; `&ZStr` callers deref-coerce. */
  static readFromFd(dir: Fd, path: Bytes): Buf {
    const dir2 = dir;
    using f = pinned(File.openat(dir2, path, RDONLY, 0));
    // `Drop` closes the fd on all paths (no leak on read failure).
    return f.readToEnd();
  }

  /**
   * Normalize a
   * user-provided relative path against the resolver's cached
   * `top_level_dir` (NOT a fresh `getcwd()`), then `readFrom`.
   *
   * The cached `top_level_dir` lives in `fs` (T5), which
   * `bun_sys` (T1) must not depend on, so callers pass it explicitly.
   */
  static readFromUserInput(dir: Fd, topLevelDir: Bytes, inputPath: Bytes): Buf {
    const path = pinned(GenericPath.resolve([topLevelDir, inputPath]));
    path.copyTrailingSepFrom(inputPath);
    return File.readFromFd(dir, path.asSlice());
  }

  /** `bun.sys.File.writeFile` — open + write + close. */
  static writeFile(dir: Pinned<Dir>, path: Bytes, data: Bytes): void {
    const dir2 = dir.asFd();
    // `Drop` closes the fd on all paths.
    using f = pinned(File.openat(dir2, path, WRONLY | CREAT | TRUNC, 436));
    f.writeAll(data);
  }

  /** `bun.sys.File.writeFile` — open + write + close. */
  static writeFileFd(dir: Fd, path: Bytes, data: Bytes): void {
    const dir2 = dir;
    // `Drop` closes the fd on all paths.
    using f = pinned(File.openat(dir2, path, WRONLY | CREAT | TRUNC, 436));
    f.writeAll(data);
  }

  /** Buffered writer (`std::io::BufWriter`) wrapping this fd. */
  bufferedWriter(this: Pinned<File>): BufWriter {
    return new BufWriter(new Buf(), this.handle);
  }
}

/** A `File`, or a descriptor that someone else closes. */
export const enum MaybeOwnedFileKind {
  Owned,
  Borrowed,
}
export type MaybeOwnedFile =
  | { readonly kind: MaybeOwnedFileKind.Owned; readonly value: Pinned<File> }
  | { readonly kind: MaybeOwnedFileKind.Borrowed; readonly value: Fd };

export function MAYBE_OWNED_FILE_INVALID(): MaybeOwnedFile {
  return { kind: MaybeOwnedFileKind.Borrowed, value: FD_INVALID };
}

export function maybeOwnedFileIsOwned(self: MaybeOwnedFile): boolean {
  "use inline";
  if (self.kind === MaybeOwnedFileKind.Owned) return true;
  return false;
}

export function maybeOwnedFileDefault(): MaybeOwnedFile {
  return MAYBE_OWNED_FILE_INVALID();
}

export function maybeOwnedFileFrom(file: Pinned<File>): MaybeOwnedFile {
  "use inline";
  return { kind: MaybeOwnedFileKind.Owned, value: file };
}

/**
 * `{ bytes, err? }` pair so callers can recover the partially-read
 * buffer even on error.
 */
export class ReadToEndResult implements Value {
  constructor(readonly bytes: Pinned<Buf>) {}
}

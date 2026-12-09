"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame } from "../../../rust/bytes.ts";
import { caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameList, only, pinned } from "../../../rust/vec.ts";
import { Relaxed, i64, letters, u64, wrapU64 } from "dough";
import {
  type Fd,
  FileKind,
  Pollable,
  fdCwd,
  fdStdin,
  isReadable,
  kindFromMode,
  zBoxAsZstr,
  zBoxFromVecWithNul,
} from "../../bun-core/util.ts";
import type { OfBuf } from "../../common/manuals.ts";
import { dropTmpfileZBoxFd } from "../../common/members.ts";
import { ThrownNameTooLong, ThrownVecU8 } from "../../common/records.ts";
import { ownDrop_2 } from "../../common/traits.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { dropFsListing } from "./members.ts";
import { IS_ROOT_TABLE } from "./tables.ts";
import { MAX_STRING_LENGTH } from "../fix.ts";
import { basename, dirname, fromNative as pathsFromNative, inside, join, resolve, toNative } from "../paths.ts";
import { fastRandom } from "../../model/core/util.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";
import { borrow } from "../../model/sys/file.ts";
import { extendedAttributes } from "../../model/sys/posix-impl.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { Dir } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  CREAT,
  EXCL,
  NOFOLLOW,
  NONBLOCK,
  O_CLOEXEC,
  RDONLY,
  RDWR,
  TAG_open,
  TAG_read,
  TAG_write,
  TRUNC,
  Tmpfile,
  WRONLY,
  fchmod,
  fstatat,
  ftruncate,
  iterateDir,
  lstat as sysLstat,
  lstatat,
  openDirAbsolute,
  pwrite,
  readlink,
  realpath,
  renameat,
  stat as sysStat,
  updateNonblocking,
} from "../../sys/index.ts";
import type { GuardedBy } from "../../threading/guarded.ts";

/** `ENOENT: No such file or directory` */
export function describe(error: Pinned<SysErrorError>): Buf {
  "use inline";
  return concat(error.getName(), letters(": "), error.msg() ?? letters("unknown error"));
}

/** On Windows, `stat`, `lstat`, `realpath` and `rename` limit a path to 260 characters unless it's in the namespaced form. */
function toSyscallPath(path: Bytes): GenericPath<Pinned<HeapBackend>> {
  const path2 = pinned(GenericPath.fromU8(path));
  // Callers take ENOENT, and not ENAMETOOLONG, to mean that nothing is there.
  let result: Pinned<GenericPath<Pinned<HeapBackend>>>;
  try {
    result = path2.checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    result = GenericPath.default();
  }
  return result.moved();
}

export const enum Kind {
  File,
  Directory,
}

/** Returns the file's identity if it has more than one hard link. */
function identityIfLinked(found: Pinned<Stat>): [u64, u64] | null {
  return found.stNlink > 1n ? [found.stDev, found.stIno] : null;
}

/**
 * Returns the kind and size of the file at `path`, following symlinks, plus `identityIfLinked`. Returns `null` if
 * nothing exists there, or if it's neither a file nor a directory.
 */
export function stat(path: Bytes): [Kind, u64, [u64, u64] | null] | null {
  let result: Pinned<Stat> | null;
  try {
    const self = pinned(toSyscallPath(path));
    result = sysStat(self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = null;
  }
  if (result === null) return null;
  const kindFromMode2 = kindFromMode(result.stMode);
  let kind: Kind;
  if (kindFromMode2 === FileKind.File) kind = Kind.File;
  else if (kindFromMode2 === FileKind.Directory) kind = Kind.Directory;
  else return null;
  return [kind, wrapU64(result.stSize), identityIfLinked(result)];
}

export function kindAndSize(path: Bytes): [Kind, u64] | null {
  "use inline";
  const kind = stat(path);
  return kind !== null ? [kind[0], kind[1]] : null;
}

export const enum LinkKind {
  File,
  Directory,
  Link,
}

/** Like `stat`, but doesn't follow a symlink at `path`. */
export function lstat(path: Bytes): [LinkKind, u64, [u64, u64] | null] | null {
  let result: Pinned<Stat> | null;
  try {
    const self = pinned(toSyscallPath(path));
    result = sysLstat(self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = null;
  }
  if (result === null) return null;
  const kindFromMode2 = kindFromMode(result.stMode);
  let kind: LinkKind;
  switch (kindFromMode2) {
    case FileKind.File:
      kind = LinkKind.File;
      break;
    case FileKind.Directory:
      kind = LinkKind.Directory;
      break;
    case FileKind.SymLink:
      kind = LinkKind.Link;
      break;
    default:
      return null;
  }
  return [kind, wrapU64(result.stSize), identityIfLinked(result)];
}

export function linkKindAndSize(path: Bytes): [LinkKind, u64] | null {
  "use inline";
  const linkKind = lstat(path);
  return linkKind !== null ? [linkKind[0], linkKind[1]] : null;
}

/** Returns what the symlink at `path` resolves to. `Ok(None)` if that's neither a file nor a directory. */
export function linkTargetKind(path: Bytes): Kind | null {
  const self = pinned(toSyscallPath(path));
  const kind = kindFromMode(sysStat(self.asSlice()).stMode);
  return kind === FileKind.File ? Kind.File : kind === FileKind.Directory ? Kind.Directory : null;
}

export function kind(path: Bytes): Kind | null {
  const andSize = kindAndSize(path);
  if (andSize === null) return null;
  return andSize[0];
}

export function isFile(path: Bytes): boolean {
  return kind(path) === Kind.File;
}

function tooLarge(): SysErrorError {
  return SysErrorError.fromCode(SystemErrno.EFBIG, TAG_read).moved();
}

/** Opens `path` for reading without blocking. A blocking open of a named pipe waits for a writer that may never come. */
function openNonblocking(path: Bytes): File {
  "use inline";
  return File.openat(fdCwd(), path, RDONLY | NONBLOCK, 0);
}

/** Reads `file` to the end. `file` isn't a regular file and was opened by `openNonblocking`. */
function readStream(file: Pinned<File>): Buf {
  // Reads do block while a writer is connected, e.g. `--config <(..)`.
  updateNonblocking(file.handle, false);
  const text = pinned(new Buf());
  const part = pinned(Buf.filled(0x10000, 0));
  for (;;) {
    const read = file.read(part.bytes());
    if (read === 0) return text.moved();
    text.add(cut(part.room, 0, read));
    if (text.length > 0x4000000) throw new ThrownSysErrorError(tooLarge());
  }
}

/**
 * Reads the file at `path`. Fails with `EFBIG` if a regular file is too long for a JavaScript string, which is an
 * error in Node too, or after 64 MB of anything else. `/dev/null` and pipes have to be readable, but a symlink in a
 * repository can also point to `/dev/zero`. A named pipe with no writer reads as empty.
 */
export function read(path: Bytes, room: Bytes = NOTHING): Buf {
  using file = pinned(openNonblocking(path));
  const found = pinned(file.stat());
  if (kindFromMode(found.stMode) === FileKind.File) {
    const size = wrapU64(found.stSize);
    if (size > MAX_STRING_LENGTH) throw new ThrownSysErrorError(tooLarge());
    // One extra byte, so the read that detects the end of the file doesn't grow the buffer.
    const needed = Math.min(usizeOf(size), 0x4000000) + 1;
    const text = pinned(needed <= room.length ? Buf.over(room, 0) : new Buf(needed));
    file.readToEndInto(text);
    return text.moved();
  }
  return readStream(file);
}

/**
 * Reads and caches every path in `arguments` that is a pipe. The paths are as the user typed them, relative to
 * `cwd`. `Err` is the message to show the user. A pipe with no writer is an error. Treating it as empty would make
 * `--ignore-path` ignore nothing. Waiting for a writer would let a pipe in a checkout hang any CI job that passes
 * its path.
 */
export function namedPipesLoad(self: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, cwd: Bytes, arguments_: Lasting<Pinned<Buf>[]>): void {
  for (const argument of arguments_) {
    const path = pinned(resolve(cwd, pathsFromNative(argument.bytes()).bytes()));
    if (self.all().some(x => isSame(x[0].bytes(), path.bytes()))) continue;
    // The code that reads the file later reports the error.
    const result = caught((): Pinned<File> => openNonblocking(path.bytes()), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) continue;
    const file = result;
    let fileLives = true;
    try {
      const result = caught((): Pinned<Stat> => file.stat(), ThrownSysErrorError);
      const isPipe = !(result instanceof ThrownSysErrorError) && kindFromMode(result.stMode) === FileKind.NamedPipe;
      if (!isPipe) continue;
      // A pipe whose writer has closed it polls as hung up, so `<(true)` is an empty file and not an error.
      const text = caught((): Pinned<Buf> => readStream(file), ThrownSysErrorError);
      if (!(text instanceof ThrownSysErrorError)) {
        if (text.length === 0 && isReadable(file.handle) !== Pollable.Hup)
          throw new ThrownVecU8(
            concat(letters("cannot read "), argument.bytes(), letters(": "), letters("nothing is writing to this pipe")),
          );
      }
      if (!(text instanceof ThrownSysErrorError)) {
        self.push([path, text]);
      } else {
        if (!(text instanceof ThrownSysErrorError)) unreachable();
        const why = describe(text.error).bytes();
        throw new ThrownVecU8(concat(letters("cannot read "), argument.bytes(), letters(": "), why));
      }
    } finally {
      if (fileLives) file.drop();
    }
  }
}

/** Returns the cached contents if `path` is a pipe that `NamedPipes::load` read. Otherwise calls `read`. */
export function namedPipesRead(self: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, path: Bytes): Buf {
  const result = self.all().find(item => isSame(item[0].bytes(), path)) ?? null;
  if (result !== null) {
    const text = result[1];
    return text.clone();
  }
  return read(path);
}

/** Reads the beginning of the file at `path` into `start`. Returns the bytes that were read. */
export function readStart(path: Bytes, start: Bytes): Bytes {
  let read: usize | ThrownSysErrorError;
  try {
    const openat = pinned(File.openat(fdCwd(), path, RDONLY, 0));
    const f = (file: Pinned<File>): usize => {
      try {
        return file.readAll(start);
      } finally {
        file.drop();
      }
    };
    read = f(openat);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    read = e;
  }
  let result: usize;
  try {
    if (read instanceof ThrownSysErrorError) throw read;
    result = read;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = 0;
  }
  return result <= start.length ? cut(start, 0, result) : NOTHING;
}

export function readStdin(): Buf {
  "use inline";
  const all = pinned(new Buf());
  borrow(fdStdin()).readToEndInto(all);
  return all.moved();
}

export class Entry implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    /** False for a symlink to a directory, like `fs.Dirent.isDirectory()`. */
    public isDirectory: boolean,
    public isLink: boolean,
  ) {}

  moved(): Entry {
    return new Entry(this.name.moved(), this.isDirectory, this.isLink);
  }

  become(this: Pinned<Entry>, other: Entry): void {
    this.name.become(other.name);
    this.isDirectory = other.isDirectory;
    this.isLink = other.isLink;
  }
}

/** A listed directory that's still open. */
export class Listing implements Value {
  constructor(
    readonly directory: Inline<Pinned<Dir>>,
    /** In no particular order. */
    readonly entries: Inline<Pinned<Records<Entry>>>,
  ) {}

  [Symbol.dispose](this: Pinned<Listing>): void {
    "use inline";
    dropFsListing(this);
  }

  /**
   * Returns the size of the file `name` in the directory, or 0 if it can't be determined. `null` for a symlink to
   * something that `list` skips.
   */
  sizeOf(this: Pinned<Listing>, name: Bytes): u64 | null {
    "use inline";
    const sizeAndIdentityOf = this.sizeAndIdentityOf(name);
    return sizeAndIdentityOf !== null ? sizeAndIdentityOf[0] : null;
  }

  /** Like `Listing.sizeOf`, plus `identityIfLinked`. */
  sizeAndIdentityOf(this: Pinned<Listing>, name: Bytes): [u64, [u64, u64] | null] | null {
    let found: Pinned<Stat> | ThrownSysErrorError;
    try {
      const fd = this.directory.fd;
      const self = pinned(GenericPath.fromU8(name));
      found = fstatat(fd, self.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      found = e;
    }
    if (!!(found instanceof ThrownSysErrorError)) return [0n, null];
    const found2 = pinned(found.copy());
    const kind = kindFromMode(found2.stMode);
    if (kind === FileKind.File || kind === FileKind.Directory) return [wrapU64(found2.stSize), identityIfLinked(found2)];
    return null;
  }
}

/** Lists the directory at `path`. `null` if it can't be listed. */
export function list(path: Bytes): Pinned<Listing> | null {
  const result: Fd | null = orNull(() => openDirAbsolute(path), ThrownSysErrorError);
  if (result === null) return null;
  const directory = Dir.fromFd(result);
  let directoryLives = true;
  try {
    const found = pinned(new Records<Entry>());
    const entries = pinned(iterateDir(directory.fd));
    for (;;) {
      const result = caught(() => entries.next(), ThrownSysErrorError);
      if (!(!(result instanceof ThrownSysErrorError) && result !== null)) break;
      const entry = result;
      const name = entry.name;
      const entryKind = entry.kind;
      let kind: FileKind;
      if (entryKind === FileKind.Unknown) {
        // This file system doesn't report the kind along with the name.
        const result = caught((): Pinned<Stat> => lstatat(directory.fd, entry.name), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) kind = kindFromMode(pinned(result.copy()).stMode);
        else continue;
      } else {
        kind = entryKind;
      }
      // Opening a pipe can block forever, and pipes, sockets and devices aren't files to read anyway.
      if (!(kind === FileKind.File || kind === FileKind.Directory || kind === FileKind.SymLink)) continue;
      found.push(new Entry(Buf.of(name), kind === FileKind.Directory, kind === FileKind.SymLink));
    }
    directoryLives = false;
    return new Listing(directory.moved(), found.moved());
  } finally {
    if (directoryLives) directory.drop();
  }
}

/** Returns `path` with symlinks resolved and every name spelled as its directory stores it. */
export function realPath(path: Bytes): Pinned<Buf> | null {
  using buffer = pinned(pathBufferPoolGet());
  let real: Bytes | ThrownSysErrorError;
  try {
    const self = pinned(toSyscallPath(path));
    real = realpath(self.asSlice(), buffer.buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    real = e;
  }
  let bytes: Bytes | null;
  try {
    if (real instanceof ThrownSysErrorError) throw real;
    bytes = real;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    bytes = null;
  }
  if (bytes === null) return null;
  return pathsFromNative(bytes);
}

/**
 * Returns a name for a temporary file. It's short and doesn't reuse any of the target file's name, which may already
 * be at the maximum length. The counter makes names unique within a run. The random number doesn't: every thread
 * generates the same sequence, and two threads can write the same file if they reached it by different paths.
 */
function temporaryName(): string {
  "use inline";
  const count = Relaxed.add(COUNT, 0, 1);
  const how = Formatter.with(1761607712, 16, null);
  return `.${how.number(fastRandom().toString(16), "0x")}${count.toString(16)}.tmp`;
}

const COUNT: Lasting<u32[]> = only<u32>(0);

/** Renames the file at `from` to `to`, replacing any file there. */
function rename(from: Bytes, to: Bytes): void {
  const fromNative = pinned(toNative(Buf.of(from)));
  const to2 = pinned(toNative(Buf.of(to)));
  // On Windows, this call can also replace a file that's open for reading. Not every file system supports it.
  try {
    const cwd2 = fdCwd();
    const self = pinned(GenericPath.fromU8(fromNative.bytes()));
    const bytes = self.asSlice();
    const cwd3 = fdCwd();
    const self2 = pinned(GenericPath.fromU8(to2.bytes()));
    renameat<Fd, Fd>(cwd2, bytes, cwd3, self2.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(e.error);
  }
}

/**
 * Returns a file's extended attributes: tags, ACL, security label. A file renamed over it doesn't inherit them. `null`
 * if they can't be read.
 */
function attributes(file: Pinned<File>): Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> | null {
  "use inline";
  return orNull(() => extendedAttributes(file.handle), ThrownSysErrorError);
}

/** A file's metadata before it's replaced. */
class Before implements Value {
  constructor(
    readonly stat: Inline<Pinned<Stat>>,
    readonly attributes: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> | null,
  ) {}
}

/**
 * Writes a temporary file next to the one at `real`, then renames it over `real`. `old` is the existing file's
 * metadata. Returns `false` if nothing changed: the directory isn't writable, the new file would have a different
 * owner or lack one of the old file's attributes, or the old file is in use.
 */
function replace(real: Bytes, text: Bytes, old: Pinned<Before>): boolean {
  const before = old.stat;
  const directory = cut(real, 0, real.length - basename(real).length);
  const name = pinned(concat(directory, bytesNear(temporaryName()), letters("\u0000")));
  const mode = before.stMode & 0xfff;
  const result = caught(
    () => Tmpfile.open_2(fdCwd(), zBoxFromVecWithNul(name), RDWR | CREAT | EXCL | O_CLOEXEC, mode),
    ThrownSysErrorError,
  );
  if (!!(result instanceof ThrownSysErrorError)) return false;
  const temporary = result;
  let temporaryLives = true;
  try {
    const file = temporary.file;
    const created = pinned(borrow(file.value).stat());
    if (!(created.stUid === before.stUid && created.stGid === before.stGid)) return false;
    // The directory gives a new file its label and default ACL, normally the same ones it gave the old file.
    let holds = old.attributes === null;
    if (!holds) {
      const bufs = attributes(borrow(file.value));
      holds = !(bufs === null || old.attributes === null
        ? bufs === null && old.attributes === null
        : isSameList<[Pinned<Buf>, Pinned<Buf>]>(bufs.all(), old.attributes.all(), (x, y) => {
            const buffer = x[0];
            const buffer2 = y[0];
            const buffer3 = x[1];
            const buffer4 = y[1];
            return isSame(buffer.bytes(), buffer2.bytes()) && isSame(buffer3.bytes(), buffer4.bytes());
          }));
    }
    if (holds) return false;
    // Restore the bits that `umask` cleared.
    if ((created.stMode & 0xfff) !== mode) fchmod(borrow(file.value).handle, mode);
    borrow(file.value).writeAll(text);
    temporaryLives = false;
    const temporary2 = temporary.close(ownDrop_2);
    let temporary2Lives = true;
    try {
      let result: true | ThrownSysErrorError;
      try {
        const zBox = temporary2.name;
        if (zBox === null) unreachable();
        rename(zBoxAsZstr(zBox), real);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) return false;
      temporary2Lives = false;
      temporary2.keep(ownDrop_2);
      return true;
    } finally {
      if (temporary2Lives) temporary2.drop_2();
    }
  } finally {
    if (temporaryLives) dropTmpfileZBoxFd(temporary);
  }
}

/** Writes `text` at offset 0 of `file`. On failure, returns the error and the number of bytes already written. */
function writeAtStart(file: Pinned<File>, text: Bytes): void {
  let bytesWritten: usize = 0;
  while (bytesWritten < text.length) {
    let count: usize | ThrownSysErrorError;
    try {
      count = pwrite(file.handle, cut(text, bytesWritten), i64(bytesWritten));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      count = e;
    }
    if (!(count instanceof ThrownSysErrorError) && count === 0) {
      const error = SysErrorError.fromCode(SystemErrno.EIO, TAG_write);
      throw new ThrownSysErrorErrorAndUsize([error, bytesWritten]);
    }
    if (!(count instanceof ThrownSysErrorError)) {
      bytesWritten += count;
    } else {
      if (!(count instanceof ThrownSysErrorError)) unreachable();
      const error = count.error;
      throw new ThrownSysErrorErrorAndUsize([error, bytesWritten]);
    }
  }
}

/**
 * Overwrites the file at `real` with `text`. Truncates it to the new length only after all of `text` is written. If
 * the write fails partway (disk full, quota, file size limit), restores the old text.
 */
function overwrite(real: Bytes, text: Bytes): void {
  const flags = RDWR | O_CLOEXEC | NOFOLLOW;
  let result: [Pinned<File>, Pinned<Buf>];
  try {
    const openat = pinned(File.openat(fdCwd(), real, flags, 0));
    const f = (file: Pinned<File>): [Pinned<File>, Pinned<Buf>] => {
      let fileLives = true;
      try {
        const toEnd = pinned(file.readToEnd());
        fileLives = false;
        return [file, toEnd];
      } finally {
        if (fileLives) file.drop();
      }
    };
    result = f(openat);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(describe(e.error));
  }
  const [file, old] = result;
  let fileLives = true;
  try {
    const result = failureOf(() => writeAtStart(file, text), ThrownSysErrorErrorAndUsize);
    let error: Pinned<SysErrorError>;
    let bytesWritten: usize;
    if (!(result instanceof ThrownSysErrorErrorAndUsize)) {
      const restored = failureOf(() => ftruncate(file.handle, i64(text.length)), ThrownSysErrorError);
      if (!(restored instanceof ThrownSysErrorError)) return;
      error = restored.error;
      bytesWritten = text.length;
    } else {
      const failed = result.error;
      error = failed[0];
      bytesWritten = failed[1];
    }
    // Restore only the overwritten bytes. A file size limit also rejects rewriting existing bytes past the limit, and
    // on macOS it rejects truncating to the file's current length if that is past the limit.
    let restored: true | ThrownSysErrorError;
    try {
      try {
        writeAtStart(file, cut(old.room, 0, Math.min(bytesWritten, old.length)));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorErrorAndUsize)) throw e;
        throw new ThrownSysErrorError(e.error[0]);
      }
      if (bytesWritten > old.length) ftruncate(file.handle, i64(old.length));
      restored = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      restored = e;
    }
    const why = pinned(describe(error));
    if (restored instanceof ThrownSysErrorError) why.addText(". The file may be damaged: its old text could not be put back");
    throw new ThrownVecU8(why);
  } finally {
    if (fileLives) file.drop();
  }
}

/**
 * Replaces the text of the file at `real`, a native path with symlinks resolved. Renames a new file over it, so no
 * reader sees partial text, if that preserves everything else about the file. Otherwise overwrites it in place, like
 * ESLint and Prettier always do.
 */
function writeThrough(real: Bytes, text: Bytes): void {
  let result: boolean | ThrownSysErrorError;
  try {
    // If you can't write a file, you shouldn't be able to replace it either.
    const file = pinned(File.openat(fdCwd(), real, RDWR | O_CLOEXEC | NOFOLLOW, 0));
    let fileLives = true;
    try {
      const before = pinned(new Before(file.stat(), attributes(file)));
      // Windows can't rename over an open file.
      fileLives = false;
      file.drop();
      // Renaming over one hard link would detach it from the others.
      result = before.stat.stNlink <= 1n && replace(real, text, before);
    } finally {
      if (fileLives) file.drop();
    }
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownSysErrorError) && result) return;
  if (!(result instanceof ThrownSysErrorError) && !result) {
    overwrite(real, text);
    return;
  }
  if (!(result instanceof ThrownSysErrorError)) unreachable();
  const error = result.error;
  throw new ThrownVecU8(describe(error));
}

/**
 * Returns the nearest directory, starting at `directory` and walking up, that contains `.git` or `.jj`. Ignore files
 * use the same rule.
 */
function findRepositoryRoot(directory: Bytes): Bytes | null {
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: Bytes | null = null as Bytes | null;
  for (;;) {
    const it = next2();
    if (it === null) break;
    if (IS_ROOT_TABLE.some(x => linkKindAndSize(join(it, x).bytes()) !== null)) {
      found = it;
      break;
    }
  }
  return found;
}

/** Returns the real path of the repository that contains `cwd`, or of `cwd` if it isn't in a repository. */
function repository(cwd: Bytes): Pinned<Buf> | null {
  const cwd2 = realPath(cwd);
  if (cwd2 === null) return null;
  const repositoryRoot = findRepositoryRoot(cwd2.bytes());
  const found: Pinned<Buf> | null = repositoryRoot !== null ? Buf.of(repositoryRoot) : null;
  return found ?? cwd2;
}

const ESCAPES_REPOSITORY: Bytes = bytesOf("it is a symlink to a file outside the repository");

/** True if `path` is inside `cwd` but its symlinks lead outside the repository. `real` is the real path of `path`. */
function escapesRepository(cwd: Bytes, path: Bytes, real: Bytes): boolean {
  // `bun lint` passes native paths.
  const portable = pinned(pathsFromNative(path));
  const real2 = pinned(pathsFromNative(real));
  if (!(!isSame(real2.bytes(), portable.bytes()) && inside(cwd, portable.bytes()) !== null)) return false;
  const buf = repository(cwd);
  return !(buf !== null && inside(buf.bytes(), real2.bytes()) !== null);
}

/**
 * Replaces the text of the existing file at `path`. Links to the file stay intact. `Err` is the reason it wasn't
 * written. A symlink inside `cwd`, the working directory, isn't followed out of the repository, because nobody reviews
 * the symlinks in a checkout. A file that's already in `alreadyWritten` is skipped.
 */
export function writeAtomically(
  alreadyWritten: Pinned<GuardedBy<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>>,
  cwd: Bytes,
  path: Bytes,
  text: Bytes,
): void {
  let real: Pinned<Buf> | ThrownVecU8;
  try {
    using buffer = pinned(pathBufferPoolGet());
    try {
      const self = pinned(toSyscallPath(path));
      real = Buf.of(realpath(self.asSlice(), buffer.buf));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownVecU8(describe(e.error));
    }
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    real = e;
  }
  // When an open file is renamed over, NTFS moves it to a special directory. If another thread, which reached the file
  // by a different path, replaces it after it was opened here, the real path points there or can't be determined.
  // Resolving again finds the new file.
  if (real instanceof ThrownVecU8) throw real;
  if (escapesRepository(cwd, path, real.bytes())) throw new ThrownVecU8(Buf.of(ESCAPES_REPOSITORY));
  const made = alreadyWritten.lock();
  let holds: boolean;
  try {
    holds = !made.unsynchronizedValue.insert(real.clone());
  } finally {
    made.drop();
  }
  if (holds) return;
  writeThrough(real.bytes(), text);
}

/**
 * Returns the real path of `path`, where the file and some of its parent directories may not exist yet. A dangling
 * symlink is followed to where the file would be created.
 */
function realPathOfNew(path: Bytes): Buf {
  let path2: Pinned<Buf> = Buf.of(path);
  const missing = pinned(new Vec<Pinned<Buf>>());
  const followed = pinned(new Vec<Pinned<Buf>>());
  for (;;) {
    const real = realPath(path2.bytes());
    if (real !== null) {
      const all = missing.all();
      let sum = real;
      for (let i = all.length - 1; i >= 0; i--) sum = join(sum.bytes(), all[i].bytes());
      return sum.moved();
    }
    const parent = pinned(Buf.of(dirname(path2.bytes())));
    const kindAndSize = linkKindAndSize(path2.bytes());
    if (kindAndSize !== null && kindAndSize[0] === LinkKind.Link) {
      const x = path2;
      if (followed.all().some(other => isSame(other.bytes(), x.bytes())))
        throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ELOOP, TAG_open));
      using target = pinned(pathBufferPoolGet());
      const self = pinned(toSyscallPath(path2.bytes()));
      const len = readlink(self.asSlice(), target.buf);
      const target2 = pinned(pathsFromNative(cut(target.buf, 0, len)));
      followed.push(path2);
      path2 = resolve((realPath(parent.bytes()) ?? parent).bytes(), target2.bytes());
    } else if (parent.length < path2.length) {
      missing.push(Buf.of(basename(path2.bytes())));
      path2 = parent;
    } else {
      throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENOENT, TAG_open));
    }
  }
}

/** Returns the identity of anything that doesn't store writes: a pipe, a socket, a terminal, `/dev/null`. */
function identityIfStream(found: Pinned<Stat>): [u64, u64] | null {
  const kind = kindFromMode(found.stMode);
  return !(kind === FileKind.File || kind === FileKind.Directory) ? [found.stDev, found.stIno] : null;
}

/** Writes `text` to `stream`, which is what `path` resolved to. Doesn't create, replace or truncate anything. */
function writeToStream(cwd: Bytes, path: Bytes, stream: [u64, u64], text: Bytes): void {
  // `/dev/stdout` has no real path when it's a pipe, but everything in a repository has one. So a path inside `cwd`
  // with no real path is rejected only if `cwd` is in a repository. `/dev/stdout` still works from `/` and `/dev`.
  const real = realPath(path);
  let isRejected: boolean;
  if (real !== null) {
    isRejected = escapesRepository(cwd, path, real.bytes());
  } else {
    let holds = inside(cwd, pathsFromNative(path).bytes()) !== null;
    if (holds) {
      const path = realPath(cwd);
      holds = path === null || findRepositoryRoot(path.bytes()) !== null;
    }
    isRejected = holds;
  }
  if (isRejected) throw new ThrownVecU8(Buf.of(ESCAPES_REPOSITORY));
  let checked: Bytes;
  let lastLink: i32;
  if (real !== null) {
    checked = real.bytes();
    lastLink = NOFOLLOW;
  } else {
    checked = path;
    lastLink = 0;
  }
  let file2: Pinned<File>;
  try {
    file2 = File.openat(fdCwd(), checked, WRONLY | O_CLOEXEC | lastLink, 0);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(describe(e.error));
  }
  using file: Pinned<File> = file2;
  let opened: Pinned<Stat>;
  try {
    opened = file2.stat();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(describe(e.error));
  }
  // Something else may be at that path by now. A regular file isn't truncated here, so it would keep the tail of its
  // old text. If `path` itself was opened, its symlinks may point elsewhere too, so the identity has to match.
  const openedIdentityIfStream = identityIfStream(opened);
  if (
    openedIdentityIfStream !== null &&
    (real !== null || (openedIdentityIfStream[0] === stream[0] && openedIdentityIfStream[1] === stream[1]))
  ) {
    try {
      file2.writeAll(text);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownVecU8(describe(e.error));
    }
    return;
  }
  throw new ThrownVecU8(Buf.ofText("it was replaced while it was opened"));
}

/**
 * Writes a file that may not exist yet, and creates its parent directories. `Err` is the reason it wasn't written.
 * Like `writeAtomically`, doesn't follow a symlink inside `cwd` out of the repository. A pipe or a device, such as
 * `/dev/stdout`, is written to directly.
 */
export function writeNew(cwd: Bytes, path: Bytes, text: Bytes): void {
  let result: Pinned<Stat> | ThrownSysErrorError;
  try {
    const self = pinned(toSyscallPath(path));
    result = sysStat(self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownSysErrorError)) {
    const stream = identityIfStream(pinned(result.copy()));
    if (stream !== null) {
      writeToStream(cwd, path, stream, text);
      return;
    }
  }
  const real: Pinned<Buf> = viaSysError(() => realPathOfNew(path));
  if (escapesRepository(cwd, path, real.bytes())) throw new ThrownVecU8(Buf.of(ESCAPES_REPOSITORY));
  // Open the path that was checked, not `path`, and don't follow a symlink that was created there since the check.
  const flags = WRONLY | CREAT | TRUNC | O_CLOEXEC | NOFOLLOW;
  try {
    const open = pinned(File.makeOpen(real.bytes(), flags, 438));
    const f = (file: Pinned<File>): void => {
      try {
        file.writeAll(text);
        return;
      } finally {
        file.drop();
      }
    };
    f(open);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(describe(e.error));
  }
}

class ThrownSysErrorErrorAndUsize {
  constructor(readonly error: [Pinned<SysErrorError>, usize]) {}
}

function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(describe(e.error));
  }
}

"use on demand";
import { Buf, charIn, makeAsciiLowercase, stripSuffix, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, storeWtf8 } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { isAscii } from "../../../rust/highway.ts";
import { divEuclidI64, maxU64, remEuclidI64, saturatingMulU64 } from "../../../rust/integers.ts";
import { toLowercaseChar, toUppercaseChar } from "../../../rust/texts.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, i64, latin1, letters, u64, wrapI64 } from "dough";
import { FailureKind, ThrownErrorFailure } from "../error.ts";
import { directoryMode, isSymlinkTargetSafe } from "../index.ts";
import { trimRight } from "../../bun-alloc/index.ts";
import {
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  isNonEmptyField,
  split,
  splitAny,
} from "../../bun-core/string/immutable.ts";
import { NormalizationForm, normalize } from "../../bun-core/string/immutable/icu-normalize.ts";
import { type Fd, ISDIR, MAX_PATH_BYTES, fdCwd, milliTimestamp, zStrFromSliceWithNul, zStrLen } from "../../bun-core/util.ts";
import { dropTmpfileZStrFd } from "../../common/members.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { SystemErrno, ThrownSystemErrno } from "../../errno/linux-errno.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import { fastRandom } from "../../model/core/util.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { futimens } from "../../model/sys/posix-impl.ts";
import { FileSystem, basename, dirname, dirnameOrRoot, toNative } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { Symlinks, lutimens, mkdirat, openDir, openat, realPath, symlinkatWhereSafe, unlinkat } from "../../sys/beneath.ts";
import { Dir, fdMakePath } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  CREAT,
  DIRECTORY,
  EXCL,
  type IteratorResult,
  RDONLY,
  RemoveOnDrop,
  TAG_open,
  TAG_symlink,
  TimeLike,
  Tmpfile,
  WRONLY,
  fchmod,
  fstat,
  fstatat_Dir,
  iterateDir,
  lstatat,
  lstatat_Dir,
  symlinkat,
} from "../../sys/index.ts";

export const enum Verdict {
  Selected,
  NotSelected,
  /** Whatever else selects it. */
  Excluded,
}

/** A directory goes by its name with or without the slash. */
export function selects(filter: (a: Bytes) => Verdict, destination: Bytes): boolean {
  const name = stripSuffix(destination, "/");
  if (name === null) return filter(destination) === Verdict.Selected;
  const verdicts = filter(destination);
  const verdicts2 = filter(name);
  return (
    (Verdict.Selected === verdicts || Verdict.Selected === verdicts2) && !(Verdict.Excluded === verdicts || Verdict.Excluded === verdicts2)
  );
}

/** A symlink can stand for a directory. */
export function isExcluded(filter: (a: Bytes) => Verdict, path: Bytes, isFile: boolean): boolean {
  const asDirectory = pinned(GenericPath.fromU8(path));
  asDirectory.extendFromSlice(letters("/"));
  return filter(path) === Verdict.Excluded || (!isFile && filter(asDirectory.asSlice()) === Verdict.Excluded);
}

/** Whether `filter` selects what the symlink at `path` leads to. */
function selectsTarget(filter: (a: Bytes) => Verdict, path: Bytes, target: Bytes): boolean {
  const target2 = pinned(GenericPath.join([dirnameOrRoot(path), target]));
  const len = trimRight(target2.asSlice(), letters("/")).length;
  target2.truncateHeapBackend(len);
  if (isText(target2.asSlice(), ".")) return filter(NOTHING) === Verdict.Selected;
  const asFile = filter(target2.asSlice());
  target2.extendFromSlice(letters("/"));
  const verdicts = filter(target2.asSlice());
  return (Verdict.Selected === asFile || Verdict.Selected === verdicts) && !(Verdict.Excluded === asFile || Verdict.Excluded === verdicts);
}

/** Whether there can be a symlink from `path` to `target`. */
function mayLead(filter: ((a: Bytes) => Verdict) | null, path: Bytes, target: Bytes): boolean {
  "use inline";
  return filter === null || (!isExcluded(filter, path, false) && selectsTarget(filter, path, target));
}

function withRoom(len: usize): Buf {
  "use inline";
  const path = pinned(new Buf());
  path.reserveExactly(len);
  return path.moved();
}

/** The same for paths that a file system may take for the same: it can ignore case, and how characters are composed. */
export function destinationFolded(path: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
  const isIgnoredByHfs = (c: u32): boolean => {
    switch (c) {
      case 8204:
      case 8205:
      case 8206:
      case 8207:
      case 8234:
      case 8235:
      case 8236:
      case 8237:
      case 8238:
      case 8298:
      case 8299:
      case 8300:
      case 8301:
      case 8302:
      case 8303:
      case 65279:
        return true;
      default:
        return false;
    }
  };
  const folded = pinned(GenericPath.new());
  const iterator = split(path, letters("/"));
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    if (isAscii(name) || name.length > MAX_NAME_LEN) {
      folded.extendFromSlice(name);
    } else {
      const name2 = normalize(name, NormalizationForm.Nfd);
      const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(cowDeref_U8s(name2));
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const text = latin1(next.valid);
        for (let next: usize = 0; next < text.length;) {
          const found = charIn(text, next);
          next = next + found[1];
          const item = found[0];
          if (isIgnoredByHfs(item)) continue;
          for (const part of toLowercaseChar(item)) {
            for (const c of toUppercaseChar(part)) {
              const room = zeros(4);
              const length = storeWtf8(room, c);
              folded.extendFromSlice(bytesOf(latin1(room.subarray(0, length))));
            }
          }
        }
      }
    }
    folded.extendFromSlice(letters("/"));
  }
  folded.truncateHeapBackend(zStrLen(folded.asSlice()) - 1);
  makeAsciiLowercase(folded.asMutSlice());
  return folded;
}

/** No file system has longer names, and marks take long to put in order. */
const MAX_NAME_LEN: usize = 4 * 255;

/** Both slashes separate, and `..` stops at the top. With a `/` between the names, and nowhere else. */
export function resolved(name: Bytes): Buf {
  const path = pinned(withRoom(name.length + 1));
  const iterator = splitAny(name, letters("/\\"));
  for (let part = iterator.next(); part !== null; part = iterator.next()) {
    if (!isNonEmptyField(part)) continue;
    if (!(part.length === 1 && part[0] === ch("."))) {
      if (isText(part, "..")) {
        path.truncate(immutableLastIndexOfChar(path.bytes(), ch("/")) ?? 0);
      } else {
        if (path.length !== 0) path.push(ch("/"));
        path.add(part);
      }
    }
  }
  return path.moved();
}

/** Where an entry is extracted, written with `/`, and with one at the end of a directory. `null` for one to skip. */
export function destinationOf(name: Bytes, isDirectory: boolean): Pinned<Buf> | null {
  "use inline";
  const path: Pinned<Buf> = resolved(name);
  if (path.length === 0) return null;
  if (isDirectory) path.push(ch("/"));
  return path;
}

/** A system call takes a walk through all of them. */
export const MAX_DEPTH: usize = 0x100;

/** What DEFLATE can make of an archive of `len` bytes, 258 bytes of 2 bits. */
export function mostContentsOf(len: u64): u64 {
  return maxU64(saturatingMulU64(len, 0x408n), 0x4000000n);
}

/** On disk. In an archive, it takes 2 bytes of a name. */
export const DIRECTORY_LEN: u64 = 0x1000n;

export function pathFor(destination: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
  const destination2 = trimRight(destination, letters("/"));
  let path: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
  try {
    path = GenericPath.fromU8(cowDeref_U8s(toNative(destination2))).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    path = e;
  }
  let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
  try {
    if (path instanceof ThrownNameTooLong) throw path;
    genericPath = path;
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    genericPath = null;
  }
  const genericPath2 = genericPath !== null && immutableCountChar(destination2, ch("/")) < MAX_DEPTH ? genericPath : null;
  if (genericPath2 === null)
    throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_open).withPath(destination2));
  return genericPath2;
}

/** Not every file system has a number for every file. */
export function identity(stat: Pinned<Stat>): [u64, u64] | null {
  "use inline";
  const number = stat.stIno;
  return number !== 0n && number !== 0xffffffffffffffffn ? [stat.stDev, number] : null;
}

export function withPath(err: Pinned<SysErrorError>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): Pinned<SysErrorError> {
  "use cold";
  const self = pinned(GenericPath.fromU8(path.asSlice()));
  return err.withPath(self.asSlice());
}

function timeOf(ms: i64): TimeLike {
  "use inline";
  return new TimeLike(divEuclidI64(ms, 1000n), wrapI64(remEuclidI64(ms, 1000n) * 0xf4240n));
}

/** With the time at which all counts as accessed. */
export class Destination implements Value {
  constructor(
    readonly first: Inline<Pinned<Dir>>,
    public second: TimeLike,
  ) {}

  moved(): Destination {
    return new Destination(this.first.moved(), this.second);
  }

  static make(root: Bytes): Pinned<Destination> {
    const root2 = pinned(GenericPath.fromU8(root));
    root2.addCurrentDrive();
    const made = failureOf(() => fdMakePath(fdCwd(), root2.asSlice()), ThrownSysErrorError);
    let opened2: Pinned<Dir> | ThrownSysErrorError;
    try {
      try {
        opened2 = Dir.open(root2.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        const err = e.error;
        const errno = err.getErrno();
        let error: Pinned<SysErrorError>;
        if (errno === SystemErrno.ENOENT) {
          let error2: Pinned<SysErrorError> | null;
          try {
            if (made instanceof ThrownSysErrorError) throw made;
            error2 = null;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            error2 = e.error;
          }
          error = error2 ?? err;
        } else {
          error = err;
        }
        throw new ThrownSysErrorError(error);
      }
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      opened2 = e;
    }
    const opened = opened2;
    let result2Lives = true;
    try {
      const now = timeOf(milliTimestamp());
      result2Lives = false;
      if (opened2 instanceof ThrownSysErrorError) throw opened2;
      const f = (dir: Pinned<Dir>): Pinned<Destination> => {
        return new Destination(dir.moved(), now);
      };
      return f(opened2);
    } finally {
      if (result2Lives && !(opened instanceof ThrownSysErrorError)) opened.drop();
    }
  }

  isEmpty(this: Pinned<Destination>): boolean {
    let result: Pinned<IteratorResult> | null | ThrownSysErrorError;
    try {
      result = iterateDir(this.first.fd).next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownSysErrorError) && result === null) return true;
    return false;
  }

  has(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): boolean {
    let result: Pinned<Stat> | ThrownSysErrorError;
    try {
      const self = pinned(GenericPath.fromU8(path.asSlice()));
      result = lstatat_Dir(this.first, self.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    return !(result instanceof ThrownSysErrorError);
  }

  stat(this: Pinned<Destination>, path: Bytes): Pinned<Stat> {
    const self = pinned(GenericPath.fromU8(path));
    return fstatat_Dir(this.first, self.asSlice());
  }

  identityOf(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): [u64, u64] | null {
    let result: Pinned<Stat> | null;
    try {
      const self = pinned(GenericPath.fromU8(path.asSlice()));
      result = lstatat_Dir(this.first, self.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = null;
    }
    if (result === null) return null;
    return identity(result);
  }

  /** If this fails, the file tries again, and gets to tell what is wrong. */
  makeFolderOf(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>, made: (a: Bytes) => void): void {
    const dirname = path.dirname();
    if (dirname !== null && caught(() => this.stat(dirname), ThrownSysErrorError) instanceof ThrownSysErrorError) {
      failureOf(() => this.makeParents(path.asSlice(), made), ThrownSysErrorError);
    }
  }

  /** After the last write. Not every file system takes every time, or any, and some say so with `EIO`. */
  setModified(this: Pinned<Destination>, file: Fd, ms: i64 | null): void {
    if (ms !== null) failureOf(() => futimens(file, this.second, timeOf(ms)), ThrownSysErrorError);
  }

  /** Once all is in it. */
  setModifiedOfDirectory(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>, ms: i64 | null): void {
    if (ms !== null) {
      const result = caught(() => this.openToChange(path), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        using directory = result;
        this.setModified(directory.handle, ms);
      }
    }
  }

  /** What is in the way is removed, and not written to: it can have other names, be a pipe, or be the archive. */
  makeWay(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): void {
    // Also a symlink to one, which another thread can be on its way through.
    const result = caught(() => this.stat(path.asSlice()), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      const stat = pinned(result.copy());
      if (ISDIR(stat.stMode)) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EISDIR, TAG_open));
    }
    try {
      this.removeFile(path);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      const err = e.error;
      if (err.getErrno() !== SystemErrno.ENOENT) throw new ThrownSysErrorError(err);
    }
  }

  createFile(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>, perm: u32 | null): Pinned<File> {
    let created: Fd | ThrownSysErrorError = caught((): Fd => this.createNewFile(path, perm), ThrownSysErrorError);
    for (let attempt = 1; attempt < ATTEMPTS; attempt++) {
      let fd: Fd | ThrownSystemErrno;
      try {
        try {
          if (created instanceof ThrownSysErrorError) throw created;
          fd = created;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownSystemErrno(e.error.getErrno());
        }
      } catch (e) {
        if (!(e instanceof ThrownSystemErrno)) throw e;
        fd = e;
      }
      let prepared: true | ThrownSysErrorError;
      if (fd instanceof ThrownSystemErrno && fd.error === SystemErrno.EEXIST) {
        const result = failureOf(() => this.makeWay(path), ThrownSysErrorError);
        prepared = result;
      } else if (fd instanceof ThrownSystemErrno && fd.error === SystemErrno.ENOENT && attempt === 1) {
        try {
          this.makeParents(path.asSlice(), given => {});
          prepared = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          prepared = e;
        }
      } else {
        break;
      }
      try {
        if (prepared instanceof ThrownSysErrorError) throw prepared;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(withPath(e.error, path));
      }
      const result = caught(() => this.createNewFile(path, perm), ThrownSysErrorError);
      created = result;
    }
    try {
      if (created instanceof ThrownSysErrorError) throw created;
      return File.fromFd(created);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownSysErrorError(withPath(e.error, path));
    }
  }

  /** `null` if there are none on the way to `folder`. */
  whereSymlinksLead(this: Pinned<Destination>, folder: Bytes): Pinned<Buf> | ThrownSysErrorError | null {
    if (folder.length === 0) return null;
    let opened: Pinned<Dir> | ThrownSysErrorError;
    try {
      const dir = this.first.fd;
      const self = pinned(GenericPath.fromU8(folder));
      opened = openDir(dir, self.asSlice(), Symlinks.Refuse);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      opened = e;
    }
    let resultLives = true;
    try {
      let error: Pinned<SysErrorError> | null;
      try {
        resultLives = false;
        if (opened instanceof ThrownSysErrorError) throw opened;
        opened.drop();
        error = null;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        error = e.error;
      }
      if (error === null) return null;
      if (error.getErrno() === SystemErrno.ENOENT) return null;
      const real = caught((): Pinned<Buf> => realPath(this.first.fd, folder), ThrownSysErrorError);
      return !(!(real instanceof ThrownSysErrorError) && isSame(real.bytes(), folder)) ? real : null;
    } finally {
      if (resultLives && !(opened instanceof ThrownSysErrorError)) opened.drop();
    }
  }

  makeParents(this: Pinned<Destination>, path: Bytes, made: (a: Bytes) => void): void {
    const parent = dirname(path);
    if (parent === null) return;
    const make = (dir: Fd, name: Bytes, links: Symlinks, len: usize): void => {
      const result = failureOf(() => mkdirat(dir, name, ANY_DIRECTORY, links), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        if (err.getErrno() === SystemErrno.EEXIST) return;
      }
      if (result instanceof ThrownSysErrorError) throw result;
      made(parent.subarray(0, len));
    };
    const result = failureOf(() => make(this.first.fd, parent, Symlinks.FollowInside, parent.length), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError) || result.error.getErrno() !== SystemErrno.ENOENT) {
      if (result instanceof ThrownSysErrorError) throw result;
      return;
    }
    // Each in the one before, and not from the top again.
    let above: Pinned<Dir> | null = null;
    let len: usize = 0;
    try {
      const iterator = split(parent, letters("/"));
      for (;;) {
        const name = iterator.iteratorNext();
        if (name === null) break;
        len += name.length + 1;
        const dir = (above ?? this.first).fd;
        const open = (): Pinned<Dir> => {
          const self = pinned(GenericPath.fromU8(name));
          return openDir(dir, self.asSlice(), Symlinks.Refuse);
        };
        let opened: Pinned<Dir> | ThrownSysErrorError;
        try {
          try {
            opened = open();
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            const err = e.error;
            if (err.getErrno() === SystemErrno.ENOENT) {
              make(dir, name, Symlinks.Refuse, len - 1);
              opened = open();
            } else {
              const soFar = pinned(GenericPath.fromU8(parent.subarray(0, len - 1)));
              opened = openDir(this.first.fd, soFar.asSlice(), Symlinks.FollowInside);
            }
          }
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          opened = e;
        }
        if (opened instanceof ThrownSysErrorError) throw opened;
        if (above !== null) above.drop();
        above = opened;
      }
      return;
    } finally {
      if (above !== null) above.drop();
    }
  }

  makeDirectory(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>, perm: u32 | null): void {
    const mode = modeOfDirectory(perm);
    const make = (): void => {
      mkdirat(this.first.fd, path.asSlice(), mode, Symlinks.FollowInside);
    };
    let made: true | ThrownSysErrorError;
    try {
      try {
        make();
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        const err = e.error;
        if (err.getErrno() === SystemErrno.ENOENT) {
          this.makeParents(path.asSlice(), given => {});
          make();
        } else {
          throw new ThrownSysErrorError(err);
        }
      }
      made = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      made = e;
    }
    let made2: true | ThrownSysErrorError;
    try {
      try {
        if (made instanceof ThrownSysErrorError) throw made;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        const err = e.error;
        if (err.getErrno() === SystemErrno.EEXIST) {
          const result = caught(() => openDir(this.first.fd, path.asSlice(), Symlinks.FollowInside), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            using rest = result;
          } else {
            if (result instanceof ThrownSysErrorError) {
              const leaves = result.error;
              if (leaves.getErrno() === SystemErrno.EXDEV) throw new ThrownSysErrorError(leaves);
            }
            throw new ThrownSysErrorError(err);
          }
        } else {
          throw new ThrownSysErrorError(err);
        }
      }
      made2 = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      made2 = e;
    }
    try {
      if (made2 instanceof ThrownSysErrorError) throw made2;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownSysErrorError(e.error.withPath(path.asSlice()));
    }
  }

  openToChange(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): Pinned<File> {
    const flags = RDONLY | DIRECTORY;
    return File.fromFd(openat(this.first.fd, path.asSlice(), flags, 0, Symlinks.FollowInside));
  }

  /** Of a directory that was made before its permissions were known, which left it with all that the umask allows. */
  takePermissions(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>, perm: u32): void {
    let taken: true | ThrownSysErrorError;
    try {
      const openToChange = this.openToChange(path);
      const f = (directory: Pinned<File>): void => {
        try {
          const has = fstat(directory.handle).stMode & 0xfff;
          const kept = has & (modeOfDirectory(perm) | 3584);
          if (kept === has) return;
          try {
            fchmod(directory.handle, kept);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            const err = e.error;
            const errno = err.getErrno();
            if (!(errno === SystemErrno.EPERM || errno === SystemErrno.ENOTSUP || errno === SystemErrno.ENOSYS))
              throw new ThrownSysErrorError(err);
          }
          return;
        } finally {
          directory.drop();
        }
      };
      f(openToChange);
      taken = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      taken = e;
    }
    // FAT has none.
    try {
      if (taken instanceof ThrownSysErrorError) throw taken;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownSysErrorError(e.error.withPath(path.asSlice()));
    }
  }

  createNewFile(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>, perm: u32 | null): Fd {
    const mode = perm ?? ANY_FILE;
    return openat(this.first.fd, path.asSlice(), CREATE, mode, Symlinks.FollowInside);
  }

  removeFile(this: Pinned<Destination>, path: Pinned<GenericPath<Pinned<HeapBackend>>>): void {
    unlinkat(this.first.fd, path.asSlice(), Symlinks.FollowInside);
  }

  /** With the directory that `path` is in, its path without symlinks, and a name that is not taken there. */
  beside(this: Pinned<Destination>, path: Bytes, then: (a: Fd, b: Bytes, c: Bytes) => void): void {
    const real = pinned(realPath(this.first.fd, dirname(path) ?? letters(".")));
    const dir = this.first.fd;
    const self = pinned(GenericPath.fromU8(real.bytes()));
    using parent = openDir(dir, self.asSlice(), Symlinks.Refuse);
    const buffer = zeros(64);
    const draft = caught(() => FileSystem.tmpname(letters("tmp"), buffer, fastRandom()), ThrownSystemErrno);
    const fd = parent.fd;
    let bytes: Bytes;
    try {
      if (draft instanceof ThrownSystemErrno) throw draft;
      bytes = draft;
    } catch (e) {
      if (!(e instanceof ThrownSystemErrno)) throw e;
      unreachable();
    }
    then(fd, real.bytes(), bytes);
  }

  /** What is there stays if that fails. */
  replaceWithSymlink(this: Pinned<Destination>, path: Bytes, target: Bytes, isSafe: (a: Bytes) => boolean): void {
    this.beside(path, (parent, real, draft) => {
      const name = pinned(GenericPath.fromU8(basename(path)));
      const self = pinned(GenericPath.join([real, name.asSlice()]));
      if (!isSafe(self.asSlice())) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EXDEV, TAG_symlink));
      symlinkat(target, parent, draft);
      RemoveOnDrop.new<Bytes, Fd, false>(parent, draft, false).renameTo_2<i32>(parent, name.asSlice());
    });
  }

  takesFilesBeside(this: Pinned<Destination>, path: Bytes): boolean {
    let result: true | ThrownSysErrorError;
    try {
      this.beside(path, (parent, given, draft) => {
        dropTmpfileZStrFd(Tmpfile.open_4(parent, draft, CREATE, 0x180));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    return !(result instanceof ThrownSysErrorError);
  }
}

/** Others can be extracting to the same place. */
const ATTEMPTS: usize = 16;

const CREATE: i32 = WRONLY | CREAT | EXCL;

/** For what the archive has no permissions for, less the umask. */
const ANY_FILE: u32 = 438;

const ANY_DIRECTORY: u32 = 0x1ff;

/** There are files to be put in it. */
function modeOfDirectory(perm: u32 | null): u32 {
  "use inline";
  return perm !== null ? (directoryMode(perm) | 448) >>> 0 : ANY_DIRECTORY;
}

/** They are made last, so that nothing is extracted through them. On Windows, where that takes a privilege, they are not made. */
export class DeferredSymlinks implements Value {
  constructor(
    /** A path and a target for each, with a NUL behind both. */
    readonly all: Inline<Pinned<Buf>>,
    readonly modified: Inline<Pinned<Vec<i64 | null>>>,
  ) {}

  static default(): Pinned<DeferredSymlinks> {
    "use inline";
    return new DeferredSymlinks(new Buf(), new Vec<i64 | null>());
  }

  /** Returns whether it is one to make. */
  add(
    this: Pinned<DeferredSymlinks>,
    path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    target: Bytes,
    modified: i64 | null,
    filter: ((a: Bytes) => Verdict) | null,
  ): boolean {
    const target2 = pinned(GenericPath.fromU8(target));
    const target3 = target2.asSlice();
    if (
      target3.length >= MAX_PATH_BYTES ||
      immutableCountChar(target3, ch("/")) >= MAX_DEPTH ||
      containsChar(target3, 0) ||
      !isSymlinkTargetSafe(path.asSlice(), target3) ||
      !mayLead(filter, path.asSlice(), target3)
    )
      return false;
    const len = zStrLen(path.asSlice()) + target3.length + 2;
    if (this.all.length + this.modified.length * 16 + len > LIMIT) throw new ThrownErrorFailure({ kind: FailureKind.TooManySymlinks });
    this.all.reserve(len);
    const all: Lasting<Bytes[]> = [path.asSlice(), letters("\u0000"), target3, letters("\u0000")];
    for (const part of all) this.all.add(part);
    this.modified.reserve(1);
    this.modified.push(modified);
    return true;
  }

  /** Whether something is in the place of one. */
  mayReplace(this: Pinned<DeferredSymlinks>, destination: Pinned<Destination>): boolean {
    let rest = this.all.bytes();
    const take = (): Bytes | null => {
      const bytes = rest;
      const index = indexOfCharUsize(rest, 0);
      if (index === null) return null;
      const at = index + 1;
      const lhs = bytes.subarray(0, at);
      const bytesLhs = bytes.subarray(at);
      rest = bytesLhs;
      return zStrFromSliceWithNul(lhs);
    };
    const next = (): [Bytes, Bytes] | null => {
      const bytes = take();
      if (bytes === null) return null;
      const bytes2 = take();
      if (bytes2 === null) return null;
      return [bytes, bytes2];
    };
    let found: boolean = false;
    for (;;) {
      const item = next();
      if (item === null) break;
      if (!(caught((): Pinned<Stat> => lstatat_Dir(destination.first, item[0]), ThrownSysErrorError) instanceof ThrownSysErrorError)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Returns how many there are now. */
  create(
    this: Pinned<DeferredSymlinks>,
    destination: Pinned<Destination>,
    isKept: (a: Pinned<Stat>) => boolean,
    filter: ((a: Bytes) => Verdict) | null,
  ): u32 {
    const root = destination.first.fd;
    const mayReplace = (path: Bytes): boolean => {
      const caught2 = caught((): Pinned<Stat> => lstatat(root, path), ThrownSysErrorError);
      return !(caught2 instanceof ThrownSysErrorError) && !isKept(caught2);
    };
    const isDone = (result: true | ThrownSysErrorError, path: Bytes): boolean => {
      if (!(result instanceof ThrownSysErrorError)) return true;
      const err = result.error;
      // Otherwise it has no place there, or the file system has none, which each says in its own way.
      const errno = err.getErrno();
      let isAboutDisk: boolean;
      switch (errno) {
        case SystemErrno.EACCES:
        case SystemErrno.EPERM:
        case SystemErrno.EROFS:
          isAboutDisk = !destination.takesFilesBeside(path);
          break;
        case SystemErrno.ENOSPC:
        case SystemErrno.EDQUOT:
        case SystemErrno.EIO:
        case SystemErrno.ENOMEM:
        case SystemErrno.EMFILE:
        case SystemErrno.ENFILE:
          isAboutDisk = true;
          break;
        default:
          isAboutDisk = false;
      }
      if (isAboutDisk) throw new ThrownSysErrorError(err.withPath(path));
      return false;
    };
    let rest = this.all.bytes();
    const take = (): Bytes | null => {
      const bytes = rest;
      const index = indexOfCharUsize(rest, 0);
      if (index === null) return null;
      const at = index + 1;
      const lhs = bytes.subarray(0, at);
      const bytesLhs = bytes.subarray(at);
      rest = bytesLhs;
      return zStrFromSliceWithNul(lhs);
    };
    const next = (): [Bytes, Bytes] | null => {
      const bytes = take();
      if (bytes === null) return null;
      const bytes2 = take();
      if (bytes2 === null) return null;
      return [bytes, bytes2];
    };
    for (let i = next(); i !== null; i = next()) {
      const path = i[0];
      let created: true | ThrownSysErrorError;
      try {
        destination.makeParents(path, given => {});
        created = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        created = e;
      }
      isDone(created, path);
    }
    let count: u32 = 0;
    let rest2 = this.all.bytes();
    const take2 = (): Bytes | null => {
      const bytes = rest2;
      const index = indexOfCharUsize(rest2, 0);
      if (index === null) return null;
      const at = index + 1;
      const lhs = bytes.subarray(0, at);
      const bytesLhs = bytes.subarray(at);
      rest2 = bytesLhs;
      return zStrFromSliceWithNul(lhs);
    };
    const next2 = (): [Bytes, Bytes] | null => {
      const take22 = take2();
      if (take22 === null) return null;
      const take23 = take2();
      if (take23 === null) return null;
      return [take22, take23];
    };
    const all = this.modified.all();
    let count2 = 0;
    for (let i = next2(); i !== null; i = next2()) {
      if (count2 >= all.length) break;
      const i2 = count2++;
      const [path, target] = i;
      const modified = all[i2];
      const isSafe = (path: Bytes): boolean => isSymlinkTargetSafe(path, target) && mayLead(filter, path, target);
      const create = (): void => {
        symlinkatWhereSafe(target, root, path, isSafe);
      };
      let created: true | ThrownSysErrorError;
      try {
        try {
          create();
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          const err = e.error;
          if (err.getErrno() === SystemErrno.EEXIST && mayReplace(path)) destination.replaceWithSymlink(path, target, isSafe);
          else throw new ThrownSysErrorError(err);
        }
        created = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        created = e;
      }
      if (!(created instanceof ThrownSysErrorError) && modified !== null) {
        failureOf(() => lutimens(root, path, destination.second, timeOf(modified)), ThrownSysErrorError);
      }
      const more = bitOf(isDone(created, path));
      count = (count + more) >>> 0;
    }
    return count;
  }
}

/** In bytes of memory. Targets take next to nothing once they are compressed. */
const LIMIT: usize = 128 * 0x400 * 0x400;

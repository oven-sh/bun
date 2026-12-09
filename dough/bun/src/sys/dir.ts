"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../rust/core.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { type Fd, FileKind, fdCwd, zBoxAsZstr, zBoxDefault, zBoxFromBytes, zStrToZbox } from "../bun-core/util.ts";
import { dropOwnedIterator } from "../common/members.ts";
import { SystemErrno, ThrownSystemErrno } from "../errno/linux-errno.ts";
import { borrow } from "../model/sys/dir.ts";
import { GenericPath } from "../paths/path.ts";
import { type SysErrorError, ThrownSysErrorError } from "./error.ts";
import { File } from "./file.ts";
import {
  CREAT,
  DIRECTORY,
  NOFOLLOW,
  O_CLOEXEC,
  type OwnedIterator,
  RDONLY,
  RDWR,
  TRUNC,
  WRONLY,
  close,
  getFdPath,
  iterate,
  iterateOwned,
  mkdirRecursiveAt,
  mkdirat,
  openDirAt,
  openat,
  openatA,
  setFileOffset,
  symlinkat,
  systemErrnoFrom,
  unlinkat,
  unlinkatWithFlags,
} from "./index.ts";

export class Dir implements Value {
  constructor(public fd: Fd) {}

  moved(): Dir {
    return new Dir(this.fd);
  }

  asFd(this: Pinned<Dir>): Fd {
    return this.fd;
  }

  drop(this: Pinned<Dir>): void {
    "use inline";
    if (this.fd !== fdCwd()) failureOf(() => close(this.fd), ThrownSysErrorError);
  }

  [Symbol.dispose](this: Pinned<Dir>): void {
    "use inline";
    this.drop();
  }

  static fromFd(fd: Fd): Pinned<Dir> {
    return new Dir(fd);
  }

  /** Wraps the `Fd.cwd()` sentinel, which `Drop` skips. */
  static cwd(): Pinned<Dir> {
    return new Dir(fdCwd());
  }

  /** Open `path` relative to cwd. `O_DIRECTORY | O_RDONLY | O_CLOEXEC`. */
  static open(path: Bytes): Pinned<Dir> {
    "use inline";
    return Dir.fromFd(openDirAt(fdCwd(), path));
  }

  /** Open `subPath` relative to this dir. */
  openAt(this: Pinned<Dir>, subPath: Bytes): Pinned<Dir> {
    return Dir.fromFd(openDirAt(this.fd, subPath));
  }

  /**
   * Open `subPath` relative to this dir with explicit flags. `O_DIRECTORY`
   * is always added.
   */
  openAtWith(this: Pinned<Dir>, subPath: Bytes, flags: i32): Pinned<Dir> {
    "use inline";
    return Dir.fromFd(openatA(this.fd, subPath, flags | DIRECTORY, 0));
  }

  /** Open `subPath` relative to this dir as a `File`. */
  openFile(this: Pinned<Dir>, subPath: Bytes, flags: i32, mode: u32): Pinned<File> {
    "use inline";
    return File.openat(this.fd, subPath, flags, mode);
  }

  /**
   * Resolve this dir's absolute path via `/proc/self/fd` (Linux),
   * `F_GETPATH` (macOS), or `GetFinalPathNameByHandle` (Windows).
   */
  getFdPath(this: Pinned<Dir>, buf: Bytes): Bytes {
    return getFdPath(this.fd, buf);
  }

  /**
   * Disarm the drop guard and return the raw `Fd`. The caller takes over
   * the descriptor's lifecycle.
   */
  intoRaw(this: Pinned<Dir>): Fd {
    "use inline";
    return this.fd;
  }

  /** `mkdir -p` relative to this dir. */
  makePath(this: Pinned<Dir>, subPath: Bytes): void {
    mkdirRecursiveAt(this.fd, subPath);
  }

  /**
   * Try opening the directory first; on ENOENT, `makePath`
   * then open it.
   */
  makeOpenPath(this: Pinned<Dir>, subPath: Bytes, opts: OpenDirOptions): Pinned<Dir> {
    const fd = caught(() => openDirAt(this.fd, subPath), ThrownSysErrorError);
    if (!(fd instanceof ThrownSysErrorError)) return Dir.fromFd(fd);
    if (fd instanceof ThrownSysErrorError) {
      if (fd.error.getErrno() === SystemErrno.ENOENT) {
        mkdirRecursiveAt(this.fd, subPath);
        return Dir.fromFd(openDirAt(this.fd, subPath));
      }
    }
    if (!(fd instanceof ThrownSysErrorError)) unreachable();
    throw new ThrownSysErrorError(fd.error);
  }

  /**
   * Deletes everything inside this directory through its open handle, never through its path.
   * Continues past an entry that cannot be deleted, and returns the first error.
   */
  deleteChildren(this: Pinned<Dir>): void {
    // On POSIX, a listing resumes where the last one through this handle stopped, so rewind.
    // On Windows, every listing starts from the beginning.
    setFileOffset(this.fd, 0n);
    const names = pinned(new Vec<Pinned<Buf>>());
    const entries = iterate(this.fd);
    for (let entry = entries.next(); entry !== null; entry = entries.next()) names.push(Buf.of(entry.name));
    let result: true | ThrownSysErrorError = true;
    for (const name of names.all()) {
      const deleted = failureOf(() => this.deleteTree(name.bytes()), ThrownSysErrorError);
      let result2: true | ThrownSysErrorError;
      try {
        if (result instanceof ThrownSysErrorError) throw result;
        if (deleted instanceof ThrownSysErrorError) throw deleted;
        result2 = deleted;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result2 = e;
      }
      result = result2;
    }
    if (result instanceof ThrownSysErrorError) throw result;
  }

  /**
   * Recursive `rm -rf`
   * (stack-based depth-first walk).
   */
  deleteTree(this: Pinned<Dir>, subPath: Bytes): void {
    // `deleteTreeOpenInitialSubpath` — try unlinking as a file first; if
    // that yields IsDir/EPERM, open it as an iterable directory.
    const subPath2 = zBoxFromBytes(subPath);
    const d = this.deleteTreeOpenInitialSubpath(zBoxAsZstr(subPath2));
    if (d === null) return;
    let initialLives = true;
    try {
      const stack = pinned(roomy<Pinned<StackItem>>(16));
      try {
        const parentDir = this.fd;
        initialLives = false;
        stack.push(new StackItem(subPath2, parentDir, iterateOwned(d).moved()));
        outer: for (;;) {
          const last = stack.length - 1;
          if (stack.length === 0) break;
          const top = stack.room[last];
          const dir = top.iter.getDir();
          for (;;) {
            const entry = top.iter.next();
            if (entry === null) break;
            let treatAsDir = entry.kind === FileKind.Directory;
            // Set on EPERM, returned on ENOTDIR: the entry is a file that cannot be deleted.
            let unlinkErr: Pinned<SysErrorError> | null = null;
            outer3: for (;;) {
              if (treatAsDir) {
                const fd = caught(() => openat(dir, entry.name, DIRECTORY | RDONLY | O_CLOEXEC | NOFOLLOW, 0), ThrownSysErrorError);
                if (fd instanceof ThrownSysErrorError) {
                  const e = fd.error;
                  const errno = e.getErrno();
                  if (errno === SystemErrno.ENOTDIR) {
                    const unlinkErr2 = unlinkErr;
                    unlinkErr = null;
                    if (unlinkErr2 !== null) throw new ThrownSysErrorError(unlinkErr2);
                    treatAsDir = false;
                    // That's fine, we were trying to remove this directory anyway.
                    continue;
                  }
                  if (errno === SystemErrno.ENOENT) break;
                  throw new ThrownSysErrorError(e);
                }
                const newDir = Dir.fromFd(fd);
                let newDirLives = true;
                try {
                  const name = zStrToZbox(entry.name);
                  // The `Vec` grows as needed, so no fixed-depth limit.
                  newDirLives = false;
                  stack.push(new StackItem(name, dir, iterateOwned(newDir).moved()));
                  continue outer;
                } finally {
                  if (newDirLives) newDir.drop();
                }
              }
              const result = failureOf(() => unlinkat(dir, entry.name), ThrownSysErrorError);
              if (!(result instanceof ThrownSysErrorError)) break;
              const e = result.error;
              switch (e.getErrno()) {
                case SystemErrno.ENOENT:
                  break outer3;
                case SystemErrno.EISDIR:
                  // EISDIR (Linux) / EPERM (POSIX rmdir-required)
                  treatAsDir = true;
                  continue;
                case SystemErrno.EPERM:
                  unlinkErr = e;
                  treatAsDir = true;
                  continue;
                default:
                  throw new ThrownSysErrorError(e);
              }
            }
          }
          // Reached the end of the directory entries — exhausted; remove the
          // directory itself. On Windows we must close before removing.
          const { parentDir, name } = top;
          top.name = zBoxDefault();
          for (const item of stack.drain(Math.min(stack.length - 1, stack.length), stack.length).all()) item.dropSelf();
          let needToRetry: boolean = false;
          const result = failureOf(() => rmdirat(parentDir, zBoxAsZstr(name)), ThrownSysErrorError);
          if (!!(result instanceof ThrownSysErrorError)) {
            const e = result.error;
            const errno = e.getErrno();
            if (errno !== SystemErrno.ENOENT) {
              if (errno === SystemErrno.ENOTEMPTY) needToRetry = true;
              else throw new ThrownSysErrorError(e);
            }
          }
          if (needToRetry) {
            // Since we closed the handle that the previous iterator used, we
            // need to re-open the dir and re-create the iterator.
            const result = caught(
              () => openat(parentDir, zBoxAsZstr(name), DIRECTORY | RDONLY | O_CLOEXEC | NOFOLLOW, 0),
              ThrownSysErrorError,
            );
            if (result instanceof ThrownSysErrorError) {
              const e = result.error;
              const errno = e.getErrno();
              if (errno === SystemErrno.ENOTDIR) {
                // Racing fs: it became a file; unlink it.
                const result = failureOf(() => unlinkat(parentDir, zBoxAsZstr(name)), ThrownSysErrorError);
                if (!(result instanceof ThrownSysErrorError)) continue;
                const e = result.error;
                if (e.getErrno() === SystemErrno.ENOENT) continue;
                throw new ThrownSysErrorError(e);
              }
              if (errno === SystemErrno.ENOENT) continue;
              throw new ThrownSysErrorError(e);
            }
            const fd = result;
            const newDir = Dir.fromFd(fd);
            stack.push(new StackItem(name, parentDir, iterateOwned(newDir).moved()));
            continue;
          }
        }
        return;
      } finally {
        for (const item of stack.all()) item.dropSelf();
      }
    } finally {
      if (initialLives) d.drop();
    }
  }

  /**
   * Try removing
   * `subPath` as a file; on `EISDIR`/`EPERM` open it as an iterable
   * directory and return it. Returns `null` when removal succeeded or
   * the path doesn't exist.
   */
  deleteTreeOpenInitialSubpath(this: Pinned<Dir>, subPath: Bytes): Pinned<Dir> | null {
    let unlinkErr: Pinned<SysErrorError> | null = null;
    for (;;) {
      const result = failureOf(() => unlinkat(this.fd, subPath), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) return null;
      const e = result.error;
      switch (e.getErrno()) {
        case SystemErrno.ENOENT:
          return null;
        case SystemErrno.EISDIR:
          break;
        case SystemErrno.EPERM:
          // Linux: EISDIR. POSIX: EPERM when target is a directory.
          // Returned on ENOTDIR: the path is a file that cannot be deleted.
          unlinkErr = e;
          break;
        default:
          throw new ThrownSysErrorError(e);
      }
      const fd = caught(() => openat(this.fd, subPath, DIRECTORY | RDONLY | O_CLOEXEC | NOFOLLOW, 0), ThrownSysErrorError);
      if (!(fd instanceof ThrownSysErrorError)) return Dir.fromFd(fd);
      const e2 = fd.error;
      const errno = e2.getErrno();
      if (errno === SystemErrno.ENOENT) return null;
      if (errno === SystemErrno.ENOTDIR) {
        const unlinkErr2 = unlinkErr;
        unlinkErr = null;
        if (unlinkErr2 !== null) throw new ThrownSysErrorError(unlinkErr2);
        continue;
      }
      throw new ThrownSysErrorError(e2);
    }
  }

  /**
   * Single-level `mkdirat` (mode 0o755) relative to
   * this dir. Unlike `makePath`, does NOT create intermediate directories
   * and surfaces `EEXIST` for callers to branch on.
   */
  makeDir(this: Pinned<Dir>, subPath: Bytes): void {
    let result: true | ThrownSysErrorError;
    try {
      const dir = this.fd;
      const self = pinned(GenericPath.fromU8(subPath));
      mkdirat(dir, self.asSlice(), 493);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownSysErrorError)) return;
    if (result instanceof ThrownSysErrorError) {
      if (result.error.getErrno() === SystemErrno.EEXIST) throw new ThrownSystemErrno(SystemErrno.EEXIST);
    }
    if (!(result instanceof ThrownSysErrorError)) unreachable();
    throw new ThrownSystemErrno(systemErrnoFrom(result.error));
  }

  /**
   * `symlinkat(target, this.fd, link)`. The
   * `isDirectory` flag is a no-op on POSIX;
   * on Windows callers use `windows::create_junction` instead.
   */
  symLink(this: Pinned<Dir>, target: Bytes, linkName: Bytes, isDirectory: boolean): void {
    const target2 = pinned(GenericPath.fromU8(target));
    const linkName2 = pinned(GenericPath.fromU8(linkName));
    symlinkat(target2.asSlice(), this.fd, linkName2.asSlice());
  }

  /**
   * Create (or truncate) `subPath` relative to
   * this dir and return a `File` handle: `O_CREAT`,
   * `O_WRONLY` (or `O_RDWR` if `flags.read`), `O_TRUNC` if `flags.truncate`.
   */
  createFileZ(this: Pinned<Dir>, subPath: Bytes, flags: CreateFlags): Pinned<File> {
    "use inline";
    let o: i32 = CREAT | O_CLOEXEC;
    o |= flags.read ? RDWR : WRONLY;
    if (flags.truncate) o |= TRUNC;
    const fd = openat(this.fd, subPath, o, 438);
    return File.fromFd(fd);
  }

  /** `unlinkat(this.fd, subPath, 0)`. */
  deleteFileZ(this: Pinned<Dir>, subPath: Bytes): void {
    unlinkat(this.fd, subPath);
  }

  /**
   * Open `subPath` as an iterable, no-follow `Dir` handle with sub-path
   * access.
   *
   * On POSIX, `iterate` is advisory and `noFollow` adds `O_NOFOLLOW` (the handle is
   * opened with `O_DIRECTORY | O_RDONLY | O_CLOEXEC` regardless). On Windows
   * the flags select the access mask: `iterate` adds `FILE_LIST_DIRECTORY`,
   * and the handle is opened **without** `read_only` so the caller may
   * create/rename children — unlike the read-only `open_dir_*` iteration
   * helpers.
   */
  openDir(this: Pinned<Dir>, subPath: Bytes, opts: OpenDirOptions): Pinned<Dir> {
    "use inline";
    const noFollow = opts.noFollow ? NOFOLLOW : 0;
    return Dir.fromFd(openatA(this.fd, subPath, DIRECTORY | O_CLOEXEC | RDONLY | noFollow, 0));
  }
}

/** Options for `Dir.makeOpenPath`. */
export class OpenDirOptions implements Value {
  constructor(readonly noFollow: boolean) {}

  static default(): OpenDirOptions {
    return new OpenDirOptions(false);
  }
}

class StackItem implements Value {
  constructor(
    public name: Bytes,
    readonly parentDir: Fd,
    readonly iter: Inline<Pinned<OwnedIterator>>,
  ) {}

  dropSelf(this: Pinned<StackItem>): void {
    dropOwnedIterator(this.iter);
  }
}

const AT_REMOVEDIR: i32 = 0x200;

/** `rmdirat` — `unlinkat(dir, path, AT_REMOVEDIR)`. */
export function rmdirat(dirfd: Fd, path: Bytes): void {
  "use inline";
  unlinkatWithFlags(dirfd, path, AT_REMOVEDIR);
}

/**
 * File-creation flags — subset used by `createFileZ` callers
 * (e.g. the package-manager repository/directories code).
 */
export class CreateFlags implements Value {
  constructor(
    readonly truncate: boolean,
    /** Open for reading as well as writing (defaults to false). */
    readonly read: boolean,
  ) {}

  static default(): CreateFlags {
    return new CreateFlags(false, false);
  }
}

export function fdMakePath(self: Fd, subPath: Bytes): void {
  mkdirRecursiveAt(self, subPath);
}

export function fdMakeOpenPath(self: Fd, subPath: Bytes): Pinned<Dir> {
  "use inline";
  return borrow(self).makeOpenPath(subPath, OpenDirOptions.default());
}

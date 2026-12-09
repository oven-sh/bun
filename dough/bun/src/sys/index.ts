"use on demand";
import { Buf, concat, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orNull, unreachable } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { maxI64, usizeOfInt } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { addBits, loadedAll } from "../../rust/pointers.ts";
import { loadWord, swapWord } from "../../rust/threads.ts";
import { pinned } from "../../rust/vec.ts";
import { Atomic, bitOf, ch, i64, int, letters, load32, load64, staleBytes, store32, store64, u64, wrapI64, wrapU64 } from "dough";
import { trimLeft } from "../bun-alloc/index.ts";
import { BUN_FEATURE_FLAG_DISABLE_MEMFD } from "../bun-core/env-var.ts";
import { ErrorTag, ThrownErrorError } from "../bun-core/error.ts";
import { escapeControlCharsFmt, printInt } from "../bun-core/fmt.ts";
import {
  CodeUnitsKind,
  appendWith_U8ResultUsizeSysErrorErrorFn,
  containsCaseInsensitiveAscii,
  replaceChar,
  sliceToNul,
  u8Units,
} from "../bun-core/index.ts";
import { containsChar, immutableLastIndexOfChar, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import {
  type Fd,
  FileKind,
  ISDIR,
  MAX_PATH_BYTES,
  fdCwd,
  fdFromNative,
  fdIsValid,
  fdStdioTag,
  kindFromMode,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrAsPtr,
  zStrFromSliceWithNul,
  zStrNulTerminate,
} from "../bun-core/util.ts";
import { dropTmpfileZStrDir, dropTmpfileZStrFd, put16 } from "../common/members.ts";
import {
  ThrownI32,
  ThrownNameTooLong,
  ThrownSysErrorErrorAndTmpfileZStrDir,
  ThrownSysErrorErrorAndTmpfileZStrFd,
} from "../common/records.ts";
import { ownDrop, ownDrop_2, ownDrop_3, ownDrop_4, ownFmt2 } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { type UuidCommand, loadUuidCommand } from "../exe-format/identity.ts";
import {
  type DysymtabCommand,
  type LinkeditDataCommand,
  type SymtabCommand,
  loadDysymtabCommand,
  loadLinkeditDataCommand,
  loadSymtabCommand,
} from "../exe-format/macho-types.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { errno } from "../model/core/ffi.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { getenvZ, pollOnce } from "../model/core/util.ts";
import {
  Pollfd,
  access as libcUnixAccess,
  chdir as libcUnixChdir,
  chmod as libcUnixChmod,
  fchmodat as libcUnixFchmodat,
  flock as libcUnixFlock,
  getcwd as libcUnixGetcwd,
  linkat as libcUnixLinkat,
  mkdir as libcUnixMkdir,
  mkdirat as libcUnixMkdirat,
  readlink as libcUnixReadlink,
  readlinkat as libcUnixReadlinkat,
  realpath as libcUnixRealpath,
  rename as libcUnixRename,
  renameat as libcUnixRenameat,
  strlen,
  symlink as libcUnixSymlink,
  symlinkat as libcUnixSymlinkat,
  unlink as libcUnixUnlink,
  unlinkat as libcUnixUnlinkat,
} from "../model/libc/unix.ts";
import { type Stat, memfdCreate as linuxMemfdCreate } from "../model/libc/unix/linux-like/linux.ts";
import { RESOLVE_FLAGS_BENEATH, type ResolveFlags } from "../model/rustix/backend/fs/types.ts";
import { borrow as sysDirBorrow } from "../model/sys/dir.ts";
import { borrow as sysFileBorrow } from "../model/sys/file.ts";
import {
  close as sysLinuxSyscallClose,
  copyFileRange as linuxSyscallCopyFileRange,
  faccessat as sysLinuxSyscallFaccessat,
  fstat as sysLinuxSyscallFstat,
  fstatat as sysLinuxSyscallFstatat,
  getdents64,
  lstat as sysLinuxSyscallLstat,
  openat as sysLinuxSyscallOpenat,
  openat2,
  pidfdOpen as linuxSyscallPidfdOpen,
  pread as sysLinuxSyscallPread,
  pwrite as sysLinuxSyscallPwrite,
  read as sysLinuxSyscallRead,
  sendfile as sysLinuxSyscallSendfile,
  stat as sysLinuxSyscallStat,
  write as sysLinuxSyscallWrite,
} from "../model/sys/linux-syscall.ts";
import { fcntlUnchecked, renameat2, sysRecv, sysSend } from "../model/sys/posix-impl.ts";
import {
  fallocate as sysSafeLibcFallocate,
  fchdir as sysSafeLibcFchdir,
  fchmod as sysSafeLibcFchmod,
  fchown,
  ftruncate as sysSafeLibcFtruncate,
  isatty as sysSafeLibcIsatty,
  lseek as sysSafeLibcLseek,
  pipe as sysSafeLibcPipe,
  socketpair as sysSafeLibcSocketpair,
  umask as sysSafeLibcUmask,
} from "../model/sys/safe-libc.ts";
import {
  ancestors,
  basename,
  bunPathsStripPrefix,
  dirname,
  isAbsolute,
  isSep,
  root,
  withoutLeadingSep,
  withoutTrailingSep,
} from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable, fromPortableRooted, hasDotDot } from "../paths/portable.ts";
import { copyFile as sysCopyFileCopyFile } from "./copy-file.ts";
import { Dir, type OpenDirOptions, rmdirat } from "./dir.ts";
import { type DirentRecord, endWalk, parse } from "./dirent.ts";
import { SysErrorError, ThrownSysErrorError } from "./error.ts";
import { fdCloseAllowingStandardIo } from "./fd.ts";
import { File } from "./file.ts";
import type { T } from "../ast/lexer-tables.ts";

const NAMES: Lasting<string[]> = [
  "TODO",
  "dup",
  "access",
  "connect",
  "chmod",
  "chown",
  "clonefile",
  "clonefileat",
  "close",
  "copy_file_range",
  "copyfile",
  "fchmod",
  "fchmodat",
  "fchown",
  "fcntl",
  "fdatasync",
  "fstat",
  "fstatat",
  "fsync",
  "ftruncate",
  "futimens",
  "getdents64",
  "getdirentries64",
  "lchmod",
  "lchown",
  "link",
  "lseek",
  "lstat",
  "lutime",
  "mkdir",
  "mkdtemp",
  "fnctl",
  "memfd_create",
  "mmap",
  "munmap",
  "open",
  "pread",
  "pwrite",
  "read",
  "readlink",
  "rename",
  "stat",
  "statfs",
  "symlink",
  "symlinkat",
  "unlink",
  "utime",
  "utimensat",
  "write",
  "getcwd",
  "getenv",
  "chdir",
  "fcopyfile",
  "recv",
  "send",
  "sendfile",
  "sendmmsg",
  "splice",
  "rmdir",
  "truncate",
  "realpath",
  "futime",
  "pidfd_open",
  "poll",
  "ppoll",
  "watch",
  "scandir",
  "kevent",
  "kqueue",
  "epoll_ctl",
  "kill",
  "waitpid",
  "posix_spawn",
  "getaddrinfo",
  "writev",
  "pwritev",
  "readv",
  "preadv",
  "ioctl_ficlone",
  "accept",
  "bind2",
  "connect2",
  "listen",
  "pipe",
  "try_write",
  "socketpair",
  "setsockopt",
  "statx",
  "rm",
  "uv_spawn",
  "uv_pipe",
  "uv_tty_set_mode",
  "uv_open_osfhandle",
  "uv_os_homedir",
  "WriteFile",
  "NtQueryDirectoryFile",
  "NtSetInformationFile",
  "GetFinalPathNameByHandle",
  "CloseHandle",
  "SetFilePointerEx",
  "SetEndOfFile",
  "dup2",
  "fchdir",
  "fchownat",
  "ioctl",
  "getrlimit",
  "setrlimit",
  "clone3",
  "uv_os_setpriority",
  "flock",
  "flistxattr",
  "fgetxattr",
  "epoll_create1",
  "pthread_create",
  "_open_osfhandle",
  "getsockname",
  "getifaddrs",
  "socket",
];

const NAMES_AT_HAND: Inline<Lasting<string[]>, 118> = NAMES.slice();

export function loadMachHeader64(from: Bytes, at: usize): MachHeader64 {
  return new MachHeader64(
    /* magic */ load32(from, at),
    /* cputype */ load32(from, at + 4) | 0,
    /* cpusubtype */ load32(from, at + 8) | 0,
    /* filetype */ load32(from, at + 12),
    /* ncmds */ load32(from, at + 16),
    /* sizeofcmds */ load32(from, at + 20),
    /* flags */ load32(from, at + 24),
    /* reserved */ load32(from, at + 28),
  );
}

export function loadSegmentCommand64(from: Bytes, at: usize): SegmentCommand64 {
  return new SegmentCommand64(
    /* cmd */ load32(from, at),
    /* cmdsize */ load32(from, at + 4),
    /* segname */ from.subarray(at + 8, at + 8 + 16).slice(),
    /* vmaddr */ load64(from, at + 24),
    /* vmsize */ load64(from, at + 32),
    /* fileoff */ load64(from, at + 40),
    /* filesize */ load64(from, at + 48),
    /* maxprot */ load32(from, at + 56) | 0,
    /* initprot */ load32(from, at + 60) | 0,
    /* nsects */ load32(from, at + 64),
    /* flags */ load32(from, at + 68),
  );
}

export function loadSysMachoLoadCommand2(from: Bytes, at: usize): SysMachoLoadCommand2 {
  return new SysMachoLoadCommand2(load32(from, at), load32(from, at + 4));
}

function asFdAsFd<T extends AsFd>(self: T): Fd {
  "use inline";
  if (typeof self === "number") return self;
  return self.asFd();
}

type AsFd = Fd | Dir;

/** The path of something that is removed when this drops. */
export class RemoveOnDrop<N, D, TREE extends Exact<boolean> = true> implements Value {
  constructor(
    public dir: D,
    /** `keep` takes it. */
    public name: N | null,
    readonly tree: TREE,
  ) {}

  moved(): RemoveOnDrop<N, D> {
    return new RemoveOnDrop<N, D>(this.dir, this.name, true);
  }

  static new<N, D, TREE extends Exact<boolean> = true>(dir: D, name: N, tree: TREE): Pinned<RemoveOnDrop<N, D, TREE>> {
    return new RemoveOnDrop<N, D, TREE>(dir, name, tree);
  }

  /** Leaves it on disk. */
  keep<N>(this: Pinned<RemoveOnDrop<N, D, TREE>>, drop: (removeOnDrop: Pinned<RemoveOnDrop<N, D, TREE>>) => void): N {
    "use inline";
    try {
      const old = this.name;
      this.name = null;
      return old!;
    } finally {
      drop(this);
    }
  }

  renameToFd(this: Pinned<RemoveOnDrop<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd, TREE>>, dir: Fd, name: Bytes): void {
    let removeOnDropLives = true;
    try {
      const name2 = this.name;
      renameat<Fd, Fd>(this.dir, (name2 !== null ? name2.asSlice() : null)!, dir, name);
      removeOnDropLives = false;
      this.keep(ownDrop);
      return;
    } finally {
      if (removeOnDropLives) this.drop();
    }
  }

  renameTo<U extends AsFd>(this: Pinned<RemoveOnDrop<Bytes, Fd, TREE>>, dir: U, name: Bytes): void {
    let removeOnDropLives = true;
    try {
      const dir2 = this.dir;
      const zBox = this.name;
      if (zBox === null) unreachable();
      renameat<Fd, U>(dir2, zBoxAsZstr(zBox), dir, name);
      removeOnDropLives = false;
      this.keep(ownDrop_2);
      return;
    } finally {
      if (removeOnDropLives) this.drop_2();
    }
  }

  renameToBytes(this: Pinned<RemoveOnDrop<Bytes, Pinned<Dir>, TREE>>, dir: Pinned<Dir>, name: Bytes): void {
    let removeOnDropLives = true;
    try {
      const fromDir = this.dir;
      const name2 = this.name;
      if (name2 === null) unreachable();
      renameat_DirDir(fromDir, name2, dir, name);
      removeOnDropLives = false;
      this.keep(ownDrop_3);
      return;
    } finally {
      if (removeOnDropLives) this.drop_3();
    }
  }

  renameTo_2<U extends AsFd>(this: Pinned<RemoveOnDrop<Bytes, Fd, TREE>>, dir: U, name: Bytes): void {
    let removeOnDropLives = true;
    try {
      const dir2 = this.dir;
      const name2 = this.name;
      if (name2 === null) unreachable();
      renameat<Fd, U>(dir2, name2, dir, name);
      removeOnDropLives = false;
      this.keep(ownDrop_4);
      return;
    } finally {
      if (removeOnDropLives) this.drop_4();
    }
  }

  /** Outlives `self`. */
  getName(this: Pinned<RemoveOnDrop<N, D, TREE>>): N {
    return this.name!;
  }

  drop(this: Pinned<RemoveOnDrop<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd, TREE>>): void {
    const name2 = this.name;
    const name = name2 !== null ? name2.asSlice() : null;
    if (name === null) return;
    const dir = this.dir;
    // `unlinkat` does not resolve `..` there.
    if (this.tree) {
      let result: true | ThrownSysErrorError;
      try {
        sysDirBorrow(dir).deleteTree(name);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      return;
    }
    failureOf(() => unlinkat(dir, name), ThrownSysErrorError);
  }

  [Symbol.dispose](this: Pinned<RemoveOnDrop<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd, TREE>>): void {
    "use inline";
    this.drop();
  }

  drop_5(this: Pinned<RemoveOnDrop<Bytes, Pinned<Dir>, TREE>>): void {
    const zBox = this.name;
    if (zBox === null) return;
    const name = zBoxAsZstr(zBox);
    const dir = this.dir.asFd();
    // `unlinkat` does not resolve `..` there.
    let result: true | ThrownSysErrorError;
    try {
      sysDirBorrow(dir).deleteTree(name);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
  }

  drop_2(this: Pinned<RemoveOnDrop<Bytes, Fd, TREE>>): void {
    const zBox = this.name;
    if (zBox === null) return;
    const name = zBoxAsZstr(zBox);
    const dir = this.dir;
    // `unlinkat` does not resolve `..` there.
    if (this.tree) {
      let result: true | ThrownSysErrorError;
      try {
        sysDirBorrow(dir).deleteTree(name);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      return;
    }
    failureOf(() => unlinkat(dir, name), ThrownSysErrorError);
  }

  drop_3(this: Pinned<RemoveOnDrop<Bytes, Pinned<Dir>, TREE>>): void {
    const name = this.name;
    if (name === null) return;
    const dir = this.dir.asFd();
    // `unlinkat` does not resolve `..` there.
    if (this.tree) {
      let result: true | ThrownSysErrorError;
      try {
        sysDirBorrow(dir).deleteTree(name);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      return;
    }
    failureOf(() => unlinkat(dir, name), ThrownSysErrorError);
  }

  drop_4(this: Pinned<RemoveOnDrop<Bytes, Fd, TREE>>): void {
    const name = this.name;
    if (name === null) return;
    const dir = this.dir;
    // `unlinkat` does not resolve `..` there.
    if (this.tree) {
      let result: true | ThrownSysErrorError;
      try {
        sysDirBorrow(dir).deleteTree(name);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      return;
    }
    failureOf(() => unlinkat(dir, name), ThrownSysErrorError);
  }
}

/** Convenience flagset for `open_file*` helpers. */
type OpenFlags = i32;

export function systemErrnoFrom(e: Pinned<SysErrorError>): SystemErrno {
  return e.toZigErr();
}

/**
 * The JS-facing rich error
 * (path/dest/syscall as `bun.String`). The data side has no JSC dependency:
 * the `*JSGlobalObject`-taking conversion methods (`toErrorInstance` etc.)
 * live in `bun_jsc` as inherent extensions. The `#[repr(C)]` layout C++ reads
 * is `SystemError`; this struct is the Rust-side data shape and is
 * marshalled field-by-field via `From<bun_sys::SystemError>` at the seam.
 */
export class SystemError implements Value {
  constructor(
    public errno: i32,
    /** label for errno */
    public code: CoreString,
    /** it is illegal to have an empty message */
    public message: CoreString,
    public path: CoreString,
    readonly syscall: CoreString,
    readonly hostname: CoreString,
    public fd: i32 | null,
    public dest: CoreString,
  ) {}

  /** `Display` with `path` in place of `this.path`. */
  fmtWithPath(this: Pinned<SystemError>, path: CoreString, f: Formatter): true | null {
    // "<code>: <path>: <message> (<syscall>())"
    // "<code>: <message> (<syscall>())"
    if (!path.isEmpty()) {
      f.add(
        `${formatted(f => this.code.fmt2(f))}: ${formatted(f => escapeControlCharsFmt(path, f, ownFmt2))}: ${formatted(f => this.message.fmt2(f))} (${formatted(f => this.syscall.fmt2(f))}())`,
      );
      return true;
    }
    f.add(`${formatted(f => this.code.fmt2(f))}: ${formatted(f => this.message.fmt2(f))} (${formatted(f => this.syscall.fmt2(f))}())`);
    return true;
  }
}

export function internalBitFlagsDefault(): i32 {
  return 0;
}

/** An open file that is unlinked on drop. */
export class Tmpfile<N, D> implements Value {
  constructor(
    readonly file: Pinned<CloseOnDrop>,
    /** After `file`: Windows can't remove every file that is open. */
    readonly entry: Pinned<RemoveOnDrop<N, D, false>>,
  ) {}

  static create(destinationDir: Fd, tmpfilename: Bytes): Tmpfile<Bytes, Fd> {
    return Tmpfile.createWithMode(destinationDir, tmpfilename, 420);
  }

  static createWithMode(destinationDir: Fd, tmpfilename: Bytes, perm: u32): Tmpfile<Bytes, Fd> {
    const flags = CREAT | EXCL | O_CLOEXEC | WRONLY;
    return Tmpfile.open_4(destinationDir, tmpfilename, flags, perm);
  }

  static open(
    dir: Fd,
    name: Pinned<GenericPath<Pinned<HeapBackend>>>,
    flags: i32,
    perm: u32,
  ): Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd> {
    const fd = openat(dir, name.asSlice(), flags, perm);
    return new Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(
      CloseOnDrop.new(fd),
      RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd, false>(dir, name, false),
    );
  }

  static open_2(dir: Fd, name: Bytes, flags: i32, perm: u32): Tmpfile<Bytes, Fd> {
    const fd = openat(dir, zBoxAsZstr(name), flags, perm);
    return new Tmpfile<Bytes, Fd>(CloseOnDrop.new(fd), RemoveOnDrop.new<Bytes, Fd, false>(dir, name, false));
  }

  static openDir(dir: Pinned<Dir>, name: Bytes, flags: i32, perm: u32): Tmpfile<Bytes, Pinned<Dir>> {
    "use inline";
    const dirOpenat = openat_Dir(dir, name, flags, perm);
    return new Tmpfile<Bytes, Pinned<Dir>>(CloseOnDrop.new(dirOpenat), RemoveOnDrop.new<Bytes, Pinned<Dir>, false>(dir, name, false));
  }

  static open_4(dir: Fd, name: Bytes, flags: i32, perm: u32): Tmpfile<Bytes, Fd> {
    "use inline";
    const fd = openat(dir, name, flags, perm);
    return new Tmpfile<Bytes, Fd>(CloseOnDrop.new(fd), RemoveOnDrop.new<Bytes, Fd, false>(dir, name, false));
  }

  getName(this: Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, D>): Bytes {
    const name2 = this.entry.name;
    return (name2 !== null ? name2.asSlice() : null)!;
  }

  /** A failure hands the file back. */
  finish(this: Tmpfile<Bytes, Fd>, destname: Bytes): void {
    "use inline";
    let tmpfileLives = true;
    try {
      const dir = this.entry.dir;
      tmpfileLives = false;
      this.finishAtBytes(dir, destname);
      return;
    } finally {
      if (tmpfileLives) dropTmpfileZStrFd(this);
    }
  }

  /** To end up on another file system, the file has to be open for reading too. */
  finishAt(this: Tmpfile<Bytes, Pinned<Dir>>, toDir: Fd, destname: Bytes): void {
    let tmpfileLives = true;
    try {
      const dir = this.entry.dir.asFd();
      let result: true | ThrownSysErrorError;
      try {
        const fromHandle = sysFileBorrow(this.file.value).handle;
        const filename = this.entry.name;
        if (filename === null) unreachable();
        moveFileZWithHandle(fromHandle, dir, filename, toDir, destname);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError)) {
        tmpfileLives = false;
        this.keep(ownDrop_3);
        return;
      }
      const err = result.error;
      tmpfileLives = false;
      throw new ThrownSysErrorErrorAndTmpfileZStrDir([err, this]);
    } finally {
      if (tmpfileLives) dropTmpfileZStrDir(this);
    }
  }

  /** To end up on another file system, the file has to be open for reading too. */
  finishAtBytes(this: Tmpfile<Bytes, Fd>, toDir: Fd, destname: Bytes): void {
    let tmpfileLives = true;
    try {
      const dir = this.entry.dir;
      let result: true | ThrownSysErrorError;
      try {
        const fromHandle = sysFileBorrow(this.file.value).handle;
        const filename = this.entry.name;
        if (filename === null) unreachable();
        moveFileZWithHandle(fromHandle, dir, filename, toDir, destname);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError)) {
        tmpfileLives = false;
        this.keep(ownDrop_4);
        return;
      }
      const err = result.error;
      tmpfileLives = false;
      throw new ThrownSysErrorErrorAndTmpfileZStrFd([err, this]);
    } finally {
      if (tmpfileLives) dropTmpfileZStrFd(this);
    }
  }

  /** Closes the file and leaves it on disk. */
  keep<N>(this: Tmpfile<N, D>, drop: (removeOnDrop: Pinned<RemoveOnDrop<N, D, false>>) => void): N {
    let tmpfilePartLives = true;
    try {
      tmpfilePartLives = false;
      return this.entry.keep(drop);
    } finally {
      this.file.drop();
      if (tmpfilePartLives) drop(this.entry);
    }
  }

  close<N>(this: Tmpfile<N, D>, drop: (removeOnDrop: Pinned<RemoveOnDrop<N, D, false>>) => void): Pinned<RemoveOnDrop<N, D, false>> {
    "use inline";
    let tmpfilePartLives = true;
    try {
      tmpfilePartLives = false;
      return this.entry;
    } finally {
      this.file.drop();
      if (tmpfilePartLives) drop(this.entry);
    }
  }
}

const BUF_SIZE: usize = 0x2000;

/** Native-encoding directory entry returned by `WrappedIterator.next()`. */
export class IteratorResult implements Value {
  constructor(
    public name: Bytes,
    public kind: FileKind,
    /** The inode number the directory records for the entry; 0 on Windows. */
    readonly ino: u64,
  ) {}

  /**
   * Whether a `SymLink` stands for a directory, where the listing says
   * so: a link on Windows is made as one or the other, whatever is at
   * its target, and `NtQueryAttributesFile` answers with the same bit.
   * `null`: the link has to be followed.
   */
  linkIsDirectory(this: Pinned<IteratorResult>): boolean | null {
    return null;
  }
}

/**
 * View `[0..len]` as `&[u8]`.
 *
 * SAFETY: caller asserts the kernel (or an explicit write) has
 * initialized every byte in `[0..len]`.
 */
function alignedBufFilled(self: Bytes, len: usize): Bytes {
  return self.subarray(0, len);
}

/** `posix.DT.* → Entry.Kind` (Linux/Darwin/FreeBSD share the BSD `DT_*` values). */
function kindFromDt(dt: u8): FileKind {
  "use inline";
  switch (dt) {
    case 6:
      return FileKind.BlockDevice;
    case 2:
      return FileKind.CharacterDevice;
    case 4:
      return FileKind.Directory;
    case 1:
      return FileKind.NamedPipe;
    case 10:
      return FileKind.SymLink;
    case 8:
      return FileKind.File;
    case 12:
      return FileKind.UnixDomainSocket;
    default:
      // DT_WHT (14) — Darwin/FreeBSD union-mount whiteout. The `libc`
      // crate omits this constant on both Apple and FreeBSD targets;
      // literal matches <sys/dirent.h>.
      // DT_UNKNOWN: some filesystems (bind mounts, FUSE, NFS) don't
      // provide d_type. Callers should lstatat() to resolve when needed.
      return FileKind.Unknown;
  }
}

/**
 * Parses the record at `index`. The last refill wrote `endIndex` bytes. Returns `null` if the
 * record is malformed.
 */
function recordAt(buf: Bytes, index: usize, endIndex: usize): DirentRecord | null {
  "use inline";
  if (endIndex > BUF_SIZE) return null;
  const bufFilled = alignedBufFilled(buf, endIndex);
  return parse(bufFilled, index);
}

class State implements Value {
  constructor(
    public buf: Bytes,
    public index: usize,
    public endIndex: usize,
  ) {}

  moved(): State {
    return new State(this.buf, this.index, this.endIndex);
  }

  static new(): State {
    return new State(staleBytes(2048), 0, 0);
  }

  next(this: Pinned<State>, dir: Fd): Pinned<IteratorResult> | null {
    for (;;) {
      if (this.index >= this.endIndex) {
        if (this.endIndex > 1536 && this.buf.length < BUF_SIZE) this.buf = staleBytes(BUF_SIZE);
        // glibc doesn't expose getdents64; go straight to the syscall.
        const rc = getdents64(dir, this.buf);
        if (rc < 0) throw new ThrownSysErrorError(SysErrorError.fromCodeInt(lastErrno(), TAG_getdents64));
        if (rc === 0) return null;
        this.index = 0;
        this.endIndex = usizeOfInt(rc);
      }
      const record = recordAt(this.buf, this.index, this.endIndex);
      if (record === null) {
        const ref = new Ref<usize>(this.endIndex);
        try {
          return endWalk(ref, TAG_getdents64);
        } finally {
          this.endIndex = ref.value;
        }
      }
      this.index = record.next;
      const entry = record.entry;
      if (entry === null) continue;
      return new IteratorResult(entry.name, kindFromDt(entry.dType), entry.ino);
    }
  }
}

const FETCH_CACHE_DIRECTORY_PATH_Z: Bytes = zStrFromSliceWithNul(letters("BUN_INSTALL_CACHE_DIR\u0000"));

export const RDONLY: i32 = 0;

export const OPEN_FLAGS_READ_ONLY: OpenFlags = RDONLY;

export const RDWR: i32 = 2;

export const OPEN_FLAGS_READ_WRITE: OpenFlags = RDWR;

export class WrappedIterator implements Value {
  constructor(
    readonly dir: Fd,
    readonly state: Inline<Pinned<State>>,
  ) {}

  moved(): WrappedIterator {
    return new WrappedIterator(this.dir, this.state.moved());
  }

  next(this: Pinned<WrappedIterator>): Pinned<IteratorResult> | null {
    return this.state.next(this.dir);
  }

  /** What the system has handed over is used up, and it had filled the room. */
  goesOn(this: Pinned<WrappedIterator>): boolean {
    "use inline";
    return this.state.index >= this.state.endIndex && this.state.endIndex > 1536;
  }
}

export function iterate(dir: Fd): Pinned<WrappedIterator> {
  "use inline";
  return new WrappedIterator(dir, State.new());
}

/** A `WrappedIterator` that the directory belongs to. */
export class OwnedIterator implements Value {
  constructor(
    readonly dir: Inline<Pinned<Dir>>,
    readonly state: Inline<Pinned<State>>,
  ) {}

  moved(): OwnedIterator {
    return new OwnedIterator(this.dir.moved(), this.state.moved());
  }

  getDir(this: Pinned<OwnedIterator>): Fd {
    return this.dir.fd;
  }

  next(this: Pinned<OwnedIterator>): Pinned<IteratorResult> | null {
    return this.state.next(this.dir.fd);
  }
}

export function iterateOwned(dir: Pinned<Dir>): Pinned<OwnedIterator> {
  "use inline";
  return new OwnedIterator(dir.moved(), State.new());
}

/**
 * `bun.openDirForIterationOSPath` — `openat(dir, path, O_DIRECTORY|O_RDONLY)`
 * on POSIX; `CreateFileW` with `FILE_FLAG_BACKUP_SEMANTICS` on Windows.
 */
export function openDirForIterationOsPath(dir: Fd, path: Bytes): Fd {
  "use inline";
  const flags = 0x10000 | 0 | 0x80000;
  return openatA(dir, path, flags, 0);
}

export function lstatat_Dir(fd: Pinned<Dir>, path: Bytes): Stat {
  const fd2 = fd.asFd();
  const dir = fdIsValid(fd2) ? fd2 : fdCwd();
  // Open with `O.NOFOLLOW` (→ `FILE_OPEN_REPARSE_POINT`),
  // `fstat` the handle, then close.
  let e: ThrownI32;
  const dirFstatat = sysLinuxSyscallFstatat(dir, path, 0x100);
  if (dirFstatat instanceof ThrownI32) {
    e = dirFstatat;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_fstatat).withPath(path));
  }
  return dirFstatat.moved();
}

export function lstatat(fd: Fd, path: Bytes): Stat {
  const fd2 = fd;
  const dir = fdIsValid(fd2) ? fd2 : fdCwd();
  // Open with `O.NOFOLLOW` (→ `FILE_OPEN_REPARSE_POINT`),
  // `fstat` the handle, then close.
  let e: ThrownI32;
  const dirFstatat = sysLinuxSyscallFstatat(dir, path, 0x100);
  if (dirFstatat instanceof ThrownI32) {
    e = dirFstatat;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_fstatat).withPath(path));
  }
  return dirFstatat.moved();
}

/**
 * Read cwd into a stack
 * `PathBuffer`, then duplicate into a heap-owned NUL-terminated `ZBox`.
 */
export function getcwdAlloc(): Bytes {
  const buf = zeros(4096);
  const len = getcwd(buf);
  return zBoxFromBytes(buf.subarray(0, len));
}

/**
 * `getcwd` returning a NUL-terminated
 * borrow into `buf`.
 */
export function getcwdZ(buf: Bytes): Bytes {
  "use inline";
  const len = getcwd(buf);
  return zStrNulTerminate(buf, len);
}

export function isRegularFile(mode: u32): boolean {
  "use inline";
  return kindFromMode(mode) === FileKind.File;
}

/** For [`flock`]: advisory `flock(2)` on POSIX, mandatory `LockFileEx` on Windows; released on close. */
export const enum FileLockMode {
  Shared,
  Exclusive,
}

/** What `renameat2` does when the destination exists. */
export const enum RenameMode {
  Normal,
  /** Linux `RENAME_EXCHANGE` / macOS `RENAME_SWAP`. */
  Exchange,
  /** Linux `RENAME_NOREPLACE` / macOS `RENAME_EXCL`. */
  NoReplace,
}

/** The `renameat2(2)` / `renameatx_np` flag. */
export function renameModeInt(self: RenameMode): u32 {
  "use inline";
  // <sys/stdio.h>: RENAME_SWAP, RENAME_EXCL
  const exchange = 2 as u32;
  const noReplace = 1 as u32;
  switch (self) {
    case RenameMode.Normal:
      return 0;
    case RenameMode.Exchange:
      return exchange;
    default:
      return noReplace;
  }
}

export type Tag = u8;

export const WRONLY: i32 = 1;

export const CREAT: i32 = 64;

export const TRUNC: i32 = 0x200;

export const APPEND: i32 = 0x400;

export const EXCL: i32 = 128;

export const NONBLOCK: i32 = 0x800;

export const O_CLOEXEC: i32 = 0x80000;

export const DIRECTORY: i32 = 0x10000;

export const PATH: i32 = 0x200000;

export const TMPFILE: i32 = 0x410000;

export const NOFOLLOW: i32 = 0x20000;

export const NOCTTY: i32 = 0x100;

/**
 * Read thread-local libc errno (set by the failing syscall).
 * On Windows this reads the CRT's thread-local `_errno()`, which Win32 and
 * Winsock calls do not set — use `Win32Error::get()` / `Error.from_win32`
 * for those.
 */
export function lastErrno(): i32 {
  return errno();
}

function errWith(tag: Tag): SysErrorError {
  "use inline";
  return SysErrorError.fromCodeInt(lastErrno(), tag).moved();
}

function errWithPath(tag: Tag, path: Bytes): SysErrorError {
  "use inline";
  return errWith(tag).withPath(path).moved();
}

export const TAG_access: Tag = 2;

const TAG_chmod: Tag = 4;

export const TAG_close: Tag = 8;

export const TAG_copyfile: Tag = 10;

const TAG_fchmod: Tag = 11;

const TAG_fchmodat: Tag = 12;

export const TAG_fcntl: Tag = 14;

const TAG_fstat: Tag = 16;

export const TAG_fstatat: Tag = 17;

const TAG_ftruncate: Tag = 19;

export const TAG_futimens: Tag = 20;

const TAG_getdents64: Tag = 21;

export const TAG_lchmod: Tag = 23;

export const TAG_link: Tag = 25;

const TAG_lseek: Tag = 26;

export const TAG_lstat: Tag = 27;

export const TAG_mkdir: Tag = 29;

const TAG_memfd_create: Tag = 32;

export const TAG_open: Tag = 35;

const TAG_pread: Tag = 36;

const TAG_pwrite: Tag = 37;

export const TAG_read: Tag = 38;

const TAG_readlink: Tag = 39;

export const TAG_rename: Tag = 40;

const TAG_stat: Tag = 41;

export const TAG_symlink: Tag = 43;

export const TAG_symlinkat: Tag = 44;

export const TAG_unlink: Tag = 45;

export const TAG_utimensat: Tag = 47;

export const TAG_write: Tag = 48;

const TAG_getcwd: Tag = 49;

export const TAG_chdir: Tag = 51;

const TAG_recv: Tag = 53;

const TAG_send: Tag = 54;

const TAG_realpath: Tag = 60;

export const TAG_pidfd_open: Tag = 62;

export const TAG_poll: Tag = 63;

export const TAG_watch: Tag = 65;

export const TAG_epoll_ctl: Tag = 69;

export const TAG_kill: Tag = 70;

export const TAG_waitpid: Tag = 71;

export const TAG_posix_spawn: Tag = 72;

const TAG_pipe: Tag = 83;

const TAG_socketpair: Tag = 85;

const TAG_fchdir: Tag = 102;

const TAG_flock: Tag = 109;

export const TAG_flistxattr: Tag = 110;

export const TAG_fgetxattr: Tag = 111;

/**
 * The tag name — spelling is frozen (JS-facing
 * `err.syscall` string; node-compat code matches on it).
 */
function tagName(self: Tag): string {
  return self < 118 ? NAMES_AT_HAND[self] : "unknown";
}

export function FromFrom(t: Tag): string {
  return tagName(t);
}

/**
 * Max single read/write count: Linux caps at 0x7ffff000;
 * Darwin/BSD use signed 32-bit byte counts.
 */
const MAX_COUNT: usize = 0x7ffff000;

export function open(path: Bytes, flags: i32, mode: u32): Fd {
  "use inline";
  // `open()` is `openat(.cwd(), ..)` on every POSIX target
  // ("this is what open() does anyway"): `openat(AT_FDCWD, ..)` on
  // Linux/FreeBSD, `openat$NOCANCEL(AT_FDCWD, ..)` on Darwin.
  return openat(fdCwd(), path, flags, mode);
}

/** Always `O_CLOEXEC`. A child gets a descriptor only through the spawn path. */
export function openat_Dir(dir: Pinned<Dir>, path: Bytes, flags: i32, mode: u32): Fd {
  const dir2 = dir.asFd();
  const flags2 = flags | O_CLOEXEC;
  // macOS: `openat$NOCANCEL`, retried on EINTR.
  let e: ThrownI32;
  const openat2 = sysLinuxSyscallOpenat(dir2, path, flags2, mode);
  if (openat2 instanceof ThrownI32) {
    e = openat2;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_open).withPath(path));
  }
  return openat2;
}

/** Always `O_CLOEXEC`. A child gets a descriptor only through the spawn path. */
export function openat(dir: Fd, path: Bytes, flags: i32, mode: u32): Fd {
  const dir2 = dir;
  const flags2 = flags | O_CLOEXEC;
  // macOS: `openat$NOCANCEL`, retried on EINTR.
  let e: ThrownI32;
  const openat2 = sysLinuxSyscallOpenat(dir2, path, flags2, mode);
  if (openat2 instanceof ThrownI32) {
    e = openat2;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_open).withPath(path));
  }
  return openat2;
}

export function openat2Beneath(dir: Fd, path: Bytes, flags: i32, mode: u32): Fd {
  const flags2 = flags | O_CLOEXEC;
  const openat22 = openat2(dir, path, flags2, mode, RESOLVE_FLAGS_BENEATH);
  let e: ThrownI32;
  if (openat22 instanceof ThrownI32) {
    e = openat22;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_open).withPath(path));
  }
  return openat22;
}

/** `null` on kernels without `openat2` and when seccomp blocks it, which is remembered. */
export function openat2IfAvailable(dir: Fd, path: Bytes, flags: i32, mode: u32, resolve: ResolveFlags): Fd | ThrownI32 | null {
  if (loadWord(UNAVAILABLE) !== 0n) return null;
  const flags2 = flags | O_CLOEXEC;
  // A rename or mount anywhere on the system while a symlink's `..` resolves is `EAGAIN`.
  let result: Fd | ThrownI32 = new ThrownI32(11);
  for (let i = 0; i < EAGAIN_ATTEMPTS; i++) {
    const probe = openat2(dir, path, flags2, mode, resolve);
    result = probe;
    if (!(result instanceof ThrownI32 && result.error === 11)) break;
  }
  if (result instanceof ThrownI32 && (result.error === 38 || result.error === 1 || result.error === 22 || result.error === 7)) {
    const e = result.error;
    const probe = openat2(dir, zStrFromSliceWithNul(letters(".\u0000")), PATH | DIRECTORY | O_CLOEXEC, 0, resolve);
    if (probe instanceof ThrownI32 && (probe.error === 38 || probe.error === 1 || probe.error === 22 || probe.error === 7)) {
      const old = swapWord(UNAVAILABLE, 1n) !== 0n;
      return null;
    }
    if (!(probe instanceof ThrownI32)) failureOf(() => close(probe), ThrownSysErrorError);
    return new ThrownI32(e);
  }
  return result;
}

const UNAVAILABLE = new Atomic(false ? 1n : 0n);

const EAGAIN_ATTEMPTS: u32 = 4;

export function close(fd: Fd): void {
  // Call close ONCE; never retry on EINTR (Linux may have already
  // released the fd, retrying would close someone else's). Only EBADF surfaces.
  // Darwin uses `close$NOCANCEL` (avoid pthread cancellation point).
  const result = sysLinuxSyscallClose(fd);
  if (result instanceof ThrownI32) {
    if (result.error === 9) throw new ThrownSysErrorError(SysErrorError.fromCodeInt(9, TAG_close).withFd(fd));
  }
}

function readUninit(fd: Fd, buf: Bytes): usize {
  const len = Math.min(buf.length, MAX_COUNT);
  // macOS: `read$NOCANCEL`, retried on EINTR.
  let e: ThrownI32;
  const fdRead = sysLinuxSyscallRead(fd, buf.subarray(0, len));
  if (fdRead instanceof ThrownI32) {
    e = fdRead;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_read));
  }
  return fdRead;
}

export function write(fd: Fd, buf: Bytes): usize {
  const len = Math.min(buf.length, MAX_COUNT);
  // macOS: `write$NOCANCEL`, retried on EINTR.
  let e: ThrownI32;
  const fdWrite = sysLinuxSyscallWrite(fd, buf.subarray(0, len));
  if (fdWrite instanceof ThrownI32) {
    e = fdWrite;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_write));
  }
  return fdWrite;
}

function preadUninit(fd: Fd, buf: Bytes, off: i64): usize {
  const len = Math.min(buf.length, MAX_COUNT);
  const fdPread = sysLinuxSyscallPread(fd, buf.subarray(0, len), off);
  let e: ThrownI32;
  if (fdPread instanceof ThrownI32) {
    e = fdPread;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_pread));
  }
  return fdPread;
}

export function pwrite(fd: Fd, buf: Bytes, off: i64): usize {
  const len = Math.min(buf.length, MAX_COUNT);
  const fdPwrite = sysLinuxSyscallPwrite(fd, buf.subarray(0, len), off);
  let e: ThrownI32;
  if (fdPwrite instanceof ThrownI32) {
    e = fdPwrite;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_pwrite));
  }
  return fdPwrite;
}

export function stat(path: Bytes): Pinned<Stat> {
  const pathStat = sysLinuxSyscallStat(path);
  let e: ThrownI32;
  if (pathStat instanceof ThrownI32) {
    e = pathStat;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_stat).withPath(path));
  }
  return pathStat;
}

export function fstat(fd: Fd): Pinned<Stat> {
  const fdFstat = sysLinuxSyscallFstat(fd);
  let e: ThrownI32;
  if (fdFstat instanceof ThrownI32) {
    e = fdFstat;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_fstat));
  }
  return fdFstat;
}

export function lstat(path: Bytes): Pinned<Stat> {
  const pathLstat = sysLinuxSyscallLstat(path);
  let e: ThrownI32;
  if (pathLstat instanceof ThrownI32) {
    e = pathLstat;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_lstat).withPath(path));
  }
  return pathLstat;
}

export function mkdir(path: Bytes, mode: u32): void {
  for (;;) {
    const rc = libcUnixMkdir(path, mode);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_mkdir).withPath(path));
    }
    break;
  }
}

export function mkdirat_Dir(dir: Pinned<Dir>, path: Bytes, mode: u32): void {
  // Tag errors as `.mkdir` (not `.mkdirat`).
  const dir2 = dir.asFd();
  for (;;) {
    const rc = libcUnixMkdirat(dir2, path, mode);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_mkdir).withPath(path));
    }
    break;
  }
}

export function mkdirat(dir: Fd, path: Bytes, mode: u32): void {
  // Tag errors as `.mkdir` (not `.mkdirat`).
  for (;;) {
    const rc = libcUnixMkdirat(dir, path, mode);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_mkdir).withPath(path));
    }
    break;
  }
}

/** `bun.makePath` — `mkdirat` walking up parents on ENOENT, like `mkdir -p`. */
export function mkdirRecursiveAt(dir: Fd, subPath: Bytes): void {
  "use inline";
  mkdirRecursiveAtMode(dir, subPath, 493);
}

/**
 * `mkdirRecursiveAt` with an explicit `mode` for created directories
 * (matches `bun.api.node.fs.NodeFS.mkdirRecursive`'s `mode` arg).
 */
function mkdirRecursiveAtMode(dir: Fd, subPath: Bytes, mode: u32): void {
  mkdirRecursiveWith(subPath, p => {
    let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
    try {
      genericPath = GenericPath.fromU8(p).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      genericPath = e;
    }
    if (!(genericPath instanceof ThrownNameTooLong)) {
      mkdirat(dir, genericPath.asSlice(), mode);
      return;
    }
    // The OS stops at a NUL, so it may not refuse this.
    throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_mkdir).withPath(subPath));
  });
}

export function unlink(path: Bytes): void {
  for (;;) {
    const rc = libcUnixUnlink(path);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_unlink).withPath(path));
    }
    break;
  }
}

export function rename(from: Bytes, to: Bytes): void {
  for (;;) {
    const rc = libcUnixRename(from, to);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_rename).withPath(from));
    }
    break;
  }
}

export function renameat_DirDir(fromDir: Pinned<Dir>, from: Bytes, toDir: Pinned<Dir>, to: Bytes): void {
  const fromDir2 = fromDir.asFd();
  const toDir2 = toDir.asFd();
  for (;;) {
    const rc = libcUnixRenameat(fromDir2, from, toDir2, to);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_rename).withPath(from));
    }
    break;
  }
}

export function renameat<U extends AsFd, V extends AsFd>(fromDir: U, from: Bytes, toDir: V, to: Bytes): void {
  const fromDir2 = asFdAsFd(fromDir);
  const toDir2 = asFdAsFd(toDir);
  for (;;) {
    const rc = libcUnixRenameat(fromDir2, from, toDir2, to);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_rename).withPath(from));
    }
    break;
  }
}

/**
 * `unlinkat` with explicit `flags` (e.g. `AT_REMOVEDIR`). The error is
 * built so the surfaced `SystemError` carries BOTH the dirfd and the path.
 */
export function unlinkatWithFlags(dir: Fd, path: Bytes, flags: i32): void {
  for (;;) {
    const rc = libcUnixUnlinkat(dir, path, flags);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_unlink).withFd(dir).withPath(path));
    }
    break;
  }
}

/** 2-arg form (`flags = 0`); the 3-arg variant is `unlinkatWithFlags`. */
export function unlinkat_Dir(dir: Pinned<Dir>, path: Bytes): void {
  "use inline";
  const dir2 = dir.asFd();
  unlinkatWithFlags(dir2, path, 0);
}

/** 2-arg form (`flags = 0`); the 3-arg variant is `unlinkatWithFlags`. */
export function unlinkat(dir: Fd, path: Bytes): void {
  "use inline";
  unlinkatWithFlags(dir, path, 0);
}

export function symlink(target: Bytes, link: Bytes): void {
  for (;;) {
    const rc = libcUnixSymlink(target, link);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_symlink).withPath(link));
    }
    break;
  }
}

export function readlink(path: Bytes, buf: Bytes): usize {
  let n2: int;
  for (;;) {
    const rc = libcUnixReadlink(zStrAsPtr(path)!, buf, buf.length);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_readlink).withPath(path));
    }
    n2 = rc;
    break;
  }
  const n = usizeOfInt(n2);
  // Truncation guard + NUL-terminate.
  if (n >= buf.length) throw new ThrownSysErrorError(SysErrorError.fromCodeInt(36, TAG_readlink).withPath(path));
  buf[n] = 0;
  return n;
}

/**
 * `fcntl(F_DUPFD_CLOEXEC, 0)` so the dup'd fd doesn't leak
 * to children. NOT `dup(2)` (which lacks CLOEXEC).
 */
export function dup(fd: Fd): Fd {
  return dupAtLeast(fd, 0);
}

/** `fcntl(F_DUPFD_CLOEXEC, min)`: the new descriptor is the lowest free one >= `min`. */
export function dupAtLeast(fd: Fd, min: i32): Fd {
  "use inline";
  return fdFromNative(fcntl(fd, Fcntl.DupFdCloexec, min) | 0);
}

/** A descriptor created while fd 0, 1 or 2 is closed gets that number, where `FdExt::close` skips it and a spawned child inherits it as stdio. Returns its duplicate at 3 or higher (same `FD_CLOEXEC` state) with `fd` closed, or `fd` itself when it is above stdio already or no higher number is free. */
function moveAboveStdio(fd: Fd): Fd {
  if (fdStdioTag(fd) === null) return fd;
  let moved: int | ThrownSysErrorError;
  try {
    const dup = int(i64(fcntl(fd, Fcntl.GetFd, 0)) & i64(1)) !== 0 ? Fcntl.DupFdCloexec : Fcntl.DupFd;
    moved = fcntl(fd, dup, 3);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    moved = e;
  }
  if (!(moved instanceof ThrownSysErrorError)) {
    fdCloseAllowingStandardIo(fd, null);
    return fdFromNative(moved | 0);
  }
  // At the descriptor limit the creator still succeeds, as it did before the move existed.
  return fd;
}

export function fchmod(fd: Fd, mode: u32): void {
  for (;;) {
    const rc = sysSafeLibcFchmod(fd, mode);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_fchmod));
    }
    break;
  }
}

export function ftruncate(fd: Fd, len: i64): void {
  for (;;) {
    const rc = sysSafeLibcFtruncate(fd, len);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_ftruncate));
    }
    break;
  }
}

/** `Ok(false)` when `nonblocking` and the lock is held elsewhere. */
export function flock(fd: Fd, mode: FileLockMode, nonblocking: boolean): boolean {
  const op = (mode === FileLockMode.Shared ? 1 : 2) | (nonblocking ? 4 : 0);
  for (;;) {
    if (libcUnixFlock(fd, op) === 0) return true;
    const e = lastErrno();
    if (e === 4) continue;
    if (e === 11 && nonblocking) return false;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_flock).withFd(fd));
  }
}

export function getcwd(buf: Bytes): usize {
  const p = libcUnixGetcwd(buf, buf.length);
  if (p === null) throw new ThrownSysErrorError(errWith(TAG_getcwd));
  return strlen(p);
}

export function linkat<U extends AsFd>(srcDir: Fd, src: Bytes, destDir: U, dest: Bytes): void {
  const srcDir2 = srcDir;
  // Tags as `.link`.
  const destDir2 = asFdAsFd(destDir);
  for (;;) {
    const rc = libcUnixLinkat(srcDir2, src, destDir2, dest, 0);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_link).withPath(src));
    }
    break;
  }
}

/**
 * Materialize an `O_TMPFILE` fd. Fast path
 * uses `linkat(tmpfd, "", dirfd, name, AT_EMPTY_PATH)` (requires
 * CAP_DAC_READ_SEARCH); falls back to `/proc/self/fd/N` + AT_SYMLINK_FOLLOW.
 */
export function linkatTmpfile(tmpfd: Fd, dirfd: Fd, name: Bytes): void {
  // 0=unknown, 1=have CAP_DAC_READ_SEARCH, -1=no cap → use /proc fallback.
  for (;;) {
    const status = (int(loadWord(CAP_STATUS) & 4294967295n) << 0) >> 0;
    let rc: i32;
    if (status !== -1) {
      // "" with AT_EMPTY_PATH names tmpfd itself.
      rc = libcUnixLinkat(tmpfd, NOTHING, dirfd, name, 0x1000);
    } else {
      const buf = zeros(32);
      const procPath = fdPathZ(letters("/proc/self/fd/"), tmpfd, buf);
      rc = libcUnixLinkat(-100, procPath, dirfd, name, 0x400);
    }
    if (rc < 0) {
      const e = lastErrno();
      switch (e) {
        case 4:
          continue;
        case 21:
        case 2:
        case 95:
        case 1:
        case 22:
          if (status === 0) {
            // First failure on AT_EMPTY_PATH ⇒ no cap; retry via /proc.
            const old = (int(swapWord(CAP_STATUS, u64(-1 >>> 0)) & 4294967295n) << 0) >> 0;
            continue;
          }
          break;
      }
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_link).withFd(tmpfd));
    }
    if (status === 0) {
      const old = (int(swapWord(CAP_STATUS, u64(1 >>> 0)) & 4294967295n) << 0) >> 0;
    }
    return;
  }
}

const CAP_STATUS = new Atomic(u64(0 >>> 0));

export function symlinkat_Dir(target: Bytes, dirfd: Pinned<Dir>, dest: Bytes): void {
  const dirfd2 = dirfd.asFd();
  for (;;) {
    const rc = libcUnixSymlinkat(target, dirfd2, dest);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_symlinkat).withPath(dest));
    }
    break;
  }
}

export function symlinkat(target: Bytes, dirfd: Fd, dest: Bytes): void {
  const dirfd2 = dirfd;
  for (;;) {
    const rc = libcUnixSymlinkat(target, dirfd2, dest);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_symlinkat).withPath(dest));
    }
    break;
  }
}

export function readlinkat_Dir(fd: Pinned<Dir>, path: Bytes, buf: Bytes): usize {
  const fd2 = fd.asFd();
  let n2: int;
  for (;;) {
    const rc = libcUnixReadlinkat(fd2, zStrAsPtr(path)!, buf, buf.length);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_readlink).withPath(path));
    }
    n2 = rc;
    break;
  }
  // Tags as `.readlink`.
  const n = usizeOfInt(n2);
  if (n >= buf.length) throw new ThrownSysErrorError(SysErrorError.fromCodeInt(36, TAG_readlink).withPath(path));
  buf[n] = 0;
  return n;
}

export function readlinkat(fd: Fd, path: Bytes, buf: Bytes): usize {
  const fd2 = fd;
  let n2: int;
  for (;;) {
    const rc = libcUnixReadlinkat(fd2, zStrAsPtr(path)!, buf, buf.length);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_readlink).withPath(path));
    }
    n2 = rc;
    break;
  }
  // Tags as `.readlink`.
  const n = usizeOfInt(n2);
  if (n >= buf.length) throw new ThrownSysErrorError(SysErrorError.fromCodeInt(36, TAG_readlink).withPath(path));
  buf[n] = 0;
  return n;
}

function chmod(path: Bytes, mode: u32): void {
  for (;;) {
    const rc = libcUnixChmod(path, mode);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_chmod).withPath(path));
    }
    break;
  }
}

export function fchmodat(dir: Fd, path: Bytes, mode: u32, flags: i32): void {
  for (;;) {
    const rc = libcUnixFchmodat(dir, path, mode, flags);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_fchmodat).withPath(path));
    }
    break;
  }
}

/** musl's fallback: `O_PATH` + `chmod("/proc/self/fd/N")`; symlinks get EOPNOTSUPP like libc. */
export function lchmodNoFchmodat2(path: Bytes, mode: u32): void {
  const retag = (err: Pinned<SysErrorError>): Pinned<SysErrorError> => {
    err.syscall = TAG_lchmod;
    return err.withPath(path);
  };
  let file2: Pinned<CloseOnDrop>;
  try {
    file2 = CloseOnDrop.new(open(path, PATH | NOFOLLOW | O_CLOEXEC, 0));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(retag(e.error));
  }
  using file: Pinned<CloseOnDrop> = file2;
  let stat2: Pinned<Stat>;
  try {
    stat2 = sysFileBorrow(file2.value).stat();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(retag(e.error));
  }
  if (kindFromMode(stat2.stMode) === FileKind.SymLink) throw new ThrownSysErrorError(retag(SysErrorError.fromCodeInt(95, TAG_lchmod)));
  try {
    const room = zeros(32);
    chmod(fdPathZ(letters("/proc/self/fd/"), sysFileBorrow(file2.value).handle, room), mode);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(retag(e.error));
  }
}

export function fstatat_Dir(fd: Pinned<Dir>, path: Bytes): Pinned<Stat> {
  const fd2 = fd.asFd();
  const dir = fdIsValid(fd2) ? fd2 : fdCwd();
  const dirFstatat = sysLinuxSyscallFstatat(dir, path, 0);
  let e: ThrownI32;
  if (dirFstatat instanceof ThrownI32) {
    e = dirFstatat;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_fstatat).withPath(path));
  }
  return dirFstatat;
}

export function fstatat(fd: Fd, path: Bytes): Pinned<Stat> {
  const dir = fdIsValid(fd) ? fd : fdCwd();
  const dirFstatat = sysLinuxSyscallFstatat(dir, path, 0);
  let e: ThrownI32;
  if (dirFstatat instanceof ThrownI32) {
    e = dirFstatat;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_fstatat).withPath(path));
  }
  return dirFstatat;
}

export function access(path: Bytes, mode: i32): void {
  for (;;) {
    const rc = libcUnixAccess(path, mode);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_access).withPath(path));
    }
    break;
  }
}

/** Never errors; any non-zero rc → `Ok(false)`. */
export function faccessat(dir: Pinned<Dir>, sub: Bytes): boolean {
  return existsAt_Dir(dir, sub);
}

/** Windows uses `GetFileAttributesW`; posix is plain `access`. */
export function existsZ(path: Bytes): boolean {
  "use inline";
  return libcUnixAccess(path, 0) === 0;
}

export function existsAt_Dir(dir: Pinned<Dir>, sub: Bytes): boolean {
  const dir2 = dir.asFd();
  return !(sysLinuxSyscallFaccessat(dir2, sub, 0) instanceof ThrownI32);
}

export function existsAt(dir: Fd, sub: Bytes): boolean {
  return !(sysLinuxSyscallFaccessat(dir, sub, 0) instanceof ThrownI32);
}

/** `fstat`, then clamp a negative `stSize` to 0. */
export function getFileSize(fd: Fd): u64 {
  "use inline";
  return wrapU64(maxI64(fstat(fd).stSize, 0n));
}

/**
 * `realpath` — `realpath$DARWIN_EXTSN` on macOS for proper symlink resolution
 * Writes into `buf` and returns the written slice.
 */
export function realpath(path: Bytes, buf: Bytes): Bytes {
  const p = libcUnixRealpath(zStrAsPtr(path)!, buf);
  if (p === null) throw new ThrownSysErrorError(errWithPath(TAG_realpath, path));
  const len = strlen(p);
  return buf.subarray(0, len);
}

/** The `fcntl` commands whose argument is an integer. */
const enum Fcntl {
  DupFd,
  DupFdCloexec = 1030,
  GetFd = 1,
  SetFd,
  GetFl,
  SetFl,
}

function fcntl(fd: Fd, cmd: Fcntl, arg: int): int {
  return fcntlUnchecked(fd, cmd, arg);
}

/**
 * Plain `pipe(&fds)`, NO CLOEXEC. Callers that want CLOEXEC
 * set it themselves.
 */
export function pipe(): [Fd, Fd] {
  let fds: [i32, i32] = [0, 0];
  for (;;) {
    const ref = new Ref<[i32, i32]>(fds);
    const rc = sysSafeLibcPipe(ref);
    fds = ref.value;
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_pipe));
    }
    break;
  }
  return [fdFromNative(fds[0]), fdFromNative(fds[1])];
}

export function isatty(fd: Fd): boolean {
  return sysSafeLibcIsatty(fd) === 1;
}

export function lseek(fd: Fd, offset: i64, whence: i32): i64 {
  for (;;) {
    const rc = sysSafeLibcLseek(fd, offset, whence);
    if (rc < 0n) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_lseek));
    }
    return rc;
  }
}

export function chdir(path: Bytes): void {
  for (;;) {
    const rc = libcUnixChdir(path);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_chdir).withPath(path));
    }
    break;
  }
}

export function fchdir(fd: Fd): void {
  for (;;) {
    const rc = sysSafeLibcFchdir(fd);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_fchdir));
    }
    break;
  }
}

export function umask(mode: u32): u32 {
  "use inline";
  // `Mode` is normalized to u32 across platforms; libc::mode_t is u16 on
  // Darwin/FreeBSD and u32 on Linux — cast at the boundary.
  return sysSafeLibcUmask(mode);
}

function recvUninit(fd: Fd, buf: Bytes, flags: i32): usize {
  const len = Math.min(buf.length, MAX_COUNT);
  let n: int;
  for (;;) {
    const rc = sysRecv(fd, buf.subarray(0, len), flags);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_recv));
    }
    n = rc;
    break;
  }
  // macOS: `recvfrom$NOCANCEL`, retried on EINTR.
  return usizeOfInt(n);
}

function send(fd: Fd, buf: Bytes, flags: i32): usize {
  let n: int;
  for (;;) {
    const rc = sysSend(fd, buf, flags);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_send));
    }
    n = rc;
    break;
  }
  // `buf.len` is passed un-clamped (only `recvUninit` clamps);
  // forward the full length and let the kernel decide.
  // macOS: `sendto$NOCANCEL`, retried on EINTR.
  return usizeOfInt(n);
}

function recvNonBlockUninit(fd: Fd, buf: Bytes): usize {
  return recvUninit(fd, buf, MSG_DONTWAIT);
}

/**
 * `MSG_DONTWAIT | MSG_NOSIGNAL` so a broken-pipe write
 * returns EPIPE instead of raising SIGPIPE.
 */
export function sendNonBlock(fd: Fd, buf: Bytes): usize {
  return send(fd, buf, SEND_FLAGS_NONBLOCK);
}

const MSG_DONTWAIT: i32 = 64;

const MSG_NBIO: i32 = 0;

const SEND_FLAGS_NONBLOCK: i32 = 64 | MSG_NBIO | 0x4000;

/** `fcntl(F_GETFD)` then OR in `FD_CLOEXEC`. */
export function setCloseOnExec(fd: Fd): void {
  "use inline";
  const fl = fcntl(fd, Fcntl.GetFd, 0);
  fcntl(fd, Fcntl.SetFd, int(i64(fl) | i64(1)));
}

/**
 * `socketpair_impl(.., for_shell = false)`.
 * Linux uses `SOCK_CLOEXEC|SOCK_NONBLOCK` type flags; non-Linux sets
 * CLOEXEC + nonblock + (Darwin) `SO_NOSIGPIPE` per-fd, closing both on
 * any post-step error.
 */
export function socketpair(domain: i32, ty: i32, proto: i32, nonblock: boolean): [Fd, Fd] {
  return socketpairImpl(domain, ty, proto, nonblock, false);
}

/**
 * `socketpair_impl(.., for_shell = true)`.
 * On macOS this skips `SO_NOSIGPIPE` (so the child's writes get SIGPIPE
 * when the read end closes — required for `yes | head`-style pipelines)
 * and bumps `SO_RCVBUF`/`SO_SNDBUF` to 128 KB instead. On Linux/other
 * POSIX it is identical to `socketpair`.
 */
export function socketpairForShell(domain: i32, ty: i32, proto: i32, nonblock: boolean): [Fd, Fd] {
  return socketpairImpl(domain, ty, proto, nonblock, true);
}

function socketpairImpl(domain: i32, ty: i32, proto: i32, nonblock: boolean, forShell: boolean): [Fd, Fd] {
  // only meaningful on macOS
  let fds: [i32, i32] = [0, 0];
  const ty2 = ty | 0x80000 | (nonblock ? 0x800 : 0);
  for (;;) {
    const ref = new Ref<[i32, i32]>(fds);
    const rc = sysSafeLibcSocketpair(domain, ty2, proto, ref);
    fds = ref.value;
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_socketpair));
    }
    break;
  }
  const all = fds;
  const fd = fdFromNative(all[0]);
  const native = fdFromNative(all[1]);
  // CLOEXEC first.
  // Darwin: SO_NOSIGPIPE on both fds — unless `forShell`, in which
  // case bump RCVBUF/SNDBUF instead.
  return [moveAboveStdio(fd), moveAboveStdio(native)];
}

/**
 * `pidfdOpen(2)` — Linux ≥ 5.3. Returns a pollable fd referring to `pid`.
 * Callers fall back to the waiter-thread on `ENOSYS`/`EPERM`/`EACCES`.
 */
export function pidfdOpen(pid: i32, flags: u32): Fd {
  const fd = linuxSyscallPidfdOpen(pid, flags);
  let e: ThrownI32;
  if (fd instanceof ThrownI32) {
    e = fd;
    throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_pidfd_open));
  }
  return moveAboveStdio(fd);
}

/** `bun.sys.MemfdFlags`. */
export const enum MemfdFlags {
  /** `MFD_EXEC | MFD_ALLOW_SEALING | MFD_CLOEXEC` */
  Executable = 19,
  /** `MFD_NOEXEC_SEAL | MFD_ALLOW_SEALING | MFD_CLOEXEC` */
  NonExecutable = 11,
  /** `MFD_NOEXEC_SEAL` */
  CrossProcess = 8,
}

function memfdFlagsOlderKernelFlag(self: MemfdFlags): u32 {
  "use inline";
  if (self === MemfdFlags.NonExecutable || self === MemfdFlags.Executable) return 1;
  return 0;
}

/**
 * `memfdCreate` requires kernel ≥ 3.17. Latched true on first ENOSYS so
 * callers can take their existing fallback (heap buffer / pipe / socketpair)
 * without retrying the syscall on every Blob/spawn.
 */
const MEMFD_ENOSYS = new Atomic(false ? 1n : 0n);

/**
 * `bun.sys.canUseMemfd()` — false when `BUN_FEATURE_FLAG_DISABLE_MEMFD` is
 * set or once `memfdCreate` has returned ENOSYS/EPERM/EACCES.
 */
export function canUseMemfd(): boolean {
  "use inline";
  if (BUN_FEATURE_FLAG_DISABLE_MEMFD.get() ?? false) return false;
  return loadWord(MEMFD_ENOSYS) === 0n;
}

/**
 * `bun.sys.memfdCreate(name, flags)` — Linux only.
 * Retries on EINTR; on EINVAL retries once with the pre-6.3 flag set
 * (drops `MFD_EXEC`/`MFD_NOEXEC_SEAL`); on ENOSYS/EPERM/EACCES latches
 * `canUseMemfd` to false.
 */
export function memfdCreate(name: Bytes, flags_: MemfdFlags): Fd {
  let flags: u32 = flags_;
  for (;;) {
    // bionic only added the `memfdCreate()` libc wrapper at API 30; we
    // link against API 28. Raw-syscall it (kernel has had it since 3.17).
    const rc = linuxMemfdCreate(name, flags);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      if (e === 22 && flags === flags_) {
        // MFD_EXEC / MFD_NOEXEC_SEAL require Linux 6.3.
        flags = memfdFlagsOlderKernelFlag(flags_);
        continue;
      }
      if (e === 38 || e === 1 || e === 13) {
        const old = swapWord(MEMFD_ENOSYS, 1n) !== 0n;
      }
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_memfd_create));
    }
    return moveAboveStdio(fdFromNative(rc));
  }
}

/**
 * `bun.jsc.Node.TimeLike` — `timespec` shape, decoupled from JSC (T6).
 * futimens/utimens take this; the JSC binding constructs it from
 * JS Date/number. T1 owns the data shape.
 */
export class TimeLike implements Value {
  constructor(
    readonly sec: i64,
    readonly nsec: i64,
  ) {}
}

export function read(fd: Fd, buf: Bytes): usize {
  "use inline";
  return readBuf(fd, pinned(new BorrowedBuf<u8, Bytes>(buf, 0)));
}

export function readBuf(fd: Fd, cursor: Pinned<BorrowedBuf<u8, Bytes>>): usize {
  "use inline";
  const n = readUninit(fd, cursor.buf.subarray(cursor.filled));
  cursor.filled += n;
  return n;
}

export function pread(fd: Fd, buf: Bytes, off: i64): usize {
  "use inline";
  return preadBuf(fd, pinned(new BorrowedBuf<u8, Bytes>(buf, 0)), off);
}

export function preadBuf(fd: Fd, cursor: Pinned<BorrowedBuf<u8, Bytes>>, off: i64): usize {
  "use inline";
  const n = preadUninit(fd, cursor.buf.subarray(cursor.filled), off);
  cursor.filled += n;
  return n;
}

export function preadNoRestoreBuf(fd: Fd, cursor: Pinned<BorrowedBuf<u8, Bytes>>, off: i64): usize {
  "use inline";
  const n = preadUninit(fd, cursor.buf.subarray(cursor.filled), off);
  cursor.filled += n;
  return n;
}

export function recvNonBlockBuf(fd: Fd, cursor: Pinned<BorrowedBuf<u8, Bytes>>): usize {
  "use inline";
  const n = recvNonBlockUninit(fd, cursor.buf.subarray(cursor.filled));
  cursor.filled += n;
  return n;
}

/**
 * Shared inner loop for `readToEndInto` / `readToEndWithArrayList`:
 * repeatedly reserve `growBy` when full, hand the spare capacity to
 * `readChunk(dst, running_offset)`, and grow `len` by what it filled until
 * `readChunk` returns 0. Returns total bytes appended.
 */
export function readFillVec(buf: Pinned<Buf>, growBy: usize, readChunk: (a: Pinned<BorrowedBuf<u8, Bytes>>, b: i64) => usize): usize {
  "use inline";
  const start = buf.length;
  let total: i64 = 0n;
  for (;;) {
    // Fallible (amortized) growth: OOM propagates as ENOMEM instead of
    // aborting, matching the fallible pre-reservation in the callers.
    if (buf.room.length === buf.length) buf.reserve(growBy);
    const n = appendWith_U8ResultUsizeSysErrorErrorFn(buf, USIZE_MAX, spare => readChunk(spare, total));
    if (n === 0) return buf.length - start;
    total = wrapI64(total + i64(n));
  }
}

/**
 * `std::io::Write` adapter for `Fd` (used by `File.bufferedWriter`).
 * Port of `File.Writer = std.Io.GenericWriter(File, anyerror, stdIoWrite)`.
 */
export type FileWriter = i32;

export function fileWriterWrite(self: Ref<FileWriter>, buf: Bytes): usize | null {
  "use inline";
  return orNull(() => write(self.value, buf), ThrownSysErrorError);
}

/** `bun.sys.File.SizeHint` — pre-reserve hint for `readToEndWithArrayList`. */
export const enum SizeHint {
  /** Reserve a small fixed buffer (64B). */
  ProbablySmall,
  /** `fstat()` the fd to pre-size the buffer. */
  UnknownSize,
}

export const IN: u32 = 1 >>> 0;

export const OUT: u32 = 4 >>> 0;

export const PRI: u32 = 2 >>> 0;

export const ERR: u32 = 8 >>> 0;

export const HUP: u32 = 16 >>> 0;

export const ONESHOT: u32 = 0x40000000 >>> 0;

export const CTL_ADD: i32 = 1;

export const CTL_MOD: i32 = 3;

export const MODIFY: u32 = 2;

export const MOVED_TO: u32 = 128;

export const CREATE: u32 = 0x100;

export const DELETE: u32 = 0x200;

export const DELETE_SELF: u32 = 0x400;

export const MOVE_SELF: u32 = 0x800;

export const ONLYDIR: u32 = 0x1000000;

export const EXCL_UNLINK: u32 = 0x4000000;

export const IN_CLOEXEC: i32 = 0x80000;

/** Whether the blocks are reserved. No retry: tmpfs starts again after each signal. */
function fallocate(fd: i32, offset: i64, len: i64): boolean {
  "use inline";
  return sysSafeLibcFallocate(fd, 0, offset, len) === 0;
}

/** Raw `sendfile(out, in, *offset, count)`. With an `offset`, the kernel reads and updates it. */
export function sendfile(outFd: i32, inFd: i32, offset: Gc<Ref<i64>> | null, count: usize): int {
  "use inline";
  return sysLinuxSyscallSendfile(outFd, inFd, offset, count);
}

/** `prctl(2)` operations (`PR_*`) that take at most one integer argument. */
export const enum PrctlOp {
  SET_PDEATHSIG = 1,
  SET_CHILD_SUBREAPER = 36,
  SET_NO_NEW_PRIVS = 38,
  GET_NO_NEW_PRIVS,
  SET_MDWE = 65,
  GET_MDWE,
}

/** `copyFileRange` raw syscall. */
export function copyFileRange(in_: i32, offIn: Gc<Ref<i64>> | null, out: i32, offOut: Gc<Ref<i64>> | null, len: usize, flags: u32): int {
  "use inline";
  return linuxSyscallCopyFileRange(in_, offIn, out, offOut, len, flags);
}

/** `LC_SEGMENT_64` — 64-bit segment load command. */
export const LC_SEGMENT_64: u32 = 25;

/**
 * `<mach-o/loader.h> mach_header_64`. Layout matches libc's
 * `mach_header_64`.
 */
export class MachHeader64 implements Value {
  constructor(
    readonly magic: u32,
    readonly cputype: i32,
    readonly cpusubtype: i32,
    readonly filetype: u32,
    readonly ncmds: u32,
    readonly sizeofcmds: u32,
    readonly flags: u32,
    readonly reserved: u32,
  ) {}

  withNcmds(value: u32): MachHeader64 {
    "use inline";
    return new MachHeader64(
      this.magic,
      this.cputype,
      this.cpusubtype,
      this.filetype,
      /* ncmds */ value,
      this.sizeofcmds,
      this.flags,
      this.reserved,
    );
  }

  withSizeofcmds(value: u32): MachHeader64 {
    "use inline";
    return new MachHeader64(
      this.magic,
      this.cputype,
      this.cpusubtype,
      this.filetype,
      this.ncmds,
      /* sizeofcmds */ value,
      this.flags,
      this.reserved,
    );
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.magic) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | (this.cputype >>> 0)) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | (this.cpusubtype >>> 0)) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.filetype) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | this.ncmds) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.sizeofcmds) >>> 0);
    store32(to, at + 24, (load32(to, at + 24) | this.flags) >>> 0);
    store32(to, at + 28, (load32(to, at + 28) | this.reserved) >>> 0);
  }
}

/**
 * `<mach-o/loader.h> load_command` — common header preceding every
 * load command.
 */
export class SysMachoLoadCommand2 implements Value {
  constructor(
    readonly cmd: u32,
    readonly cmdsize: u32,
  ) {}
}

/** `<mach-o/loader.h> segment_command_64`. */
export class SegmentCommand64 implements Value {
  constructor(
    public cmd: u32,
    public cmdsize: u32,
    readonly segname: Inline<Bytes, 16>,
    public vmaddr: u64,
    public vmsize: u64,
    public fileoff: u64,
    public filesize: u64,
    public maxprot: i32,
    public initprot: i32,
    public nsects: u32,
    public flags: u32,
  ) {}

  copy(): SegmentCommand64 {
    return new SegmentCommand64(
      this.cmd,
      this.cmdsize,
      this.segname.slice(),
      this.vmaddr,
      this.vmsize,
      this.fileoff,
      this.filesize,
      this.maxprot,
      this.initprot,
      this.nsects,
      this.flags,
    );
  }

  become(this: Pinned<SegmentCommand64>, other: SegmentCommand64): void {
    this.cmd = other.cmd;
    this.cmdsize = other.cmdsize;
    put16(this.segname, 0, other.segname);
    this.vmaddr = other.vmaddr;
    this.vmsize = other.vmsize;
    this.fileoff = other.fileoff;
    this.filesize = other.filesize;
    this.maxprot = other.maxprot;
    this.initprot = other.initprot;
    this.nsects = other.nsects;
    this.flags = other.flags;
  }

  store(this: Pinned<SegmentCommand64>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.cmd) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.cmdsize) >>> 0);
    addBits(to, at + 8, this.segname);
    store64(to, at + 24, load64(to, at + 24) | this.vmaddr);
    store64(to, at + 32, load64(to, at + 32) | this.vmsize);
    store64(to, at + 40, load64(to, at + 40) | this.fileoff);
    store64(to, at + 48, load64(to, at + 48) | this.filesize);
    store32(to, at + 56, (load32(to, at + 56) | (this.maxprot >>> 0)) >>> 0);
    store32(to, at + 60, (load32(to, at + 60) | (this.initprot >>> 0)) >>> 0);
    store32(to, at + 64, (load32(to, at + 64) | this.nsects) >>> 0);
    store32(to, at + 68, (load32(to, at + 68) | this.flags) >>> 0);
  }

  /** Segment name with trailing NULs trimmed. */
  segName(this: Pinned<SegmentCommand64>): Bytes {
    return sliceToNul(this.segname);
  }
}

/** One parsed load command: header + bytes (header included). */
export class LoadCommand1 implements Value {
  constructor(
    readonly hdr: SysMachoLoadCommand2,
    readonly data: Bytes,
    /**
     * Byte offset of this command within the buffer passed to
     * `LoadCommandIterator.new`.
     */
    readonly offset: usize,
  ) {}

  /** The command bytes as a `T`, if there are enough of them. A copy: the bytes have no alignment. */
  cast(): Pinned<DysymtabCommand> | null {
    "use inline";
    const bytes = this.data;
    return bytes.length >= 80
      ? loadedAll(bytes.subarray(0, 80), 80, (from: Bytes, at: usize): Pinned<DysymtabCommand> => loadDysymtabCommand(from, at))[0]
      : null;
  }

  /** The command bytes as a `T`, if there are enough of them. A copy: the bytes have no alignment. */
  cast_2(): LinkeditDataCommand | null {
    "use inline";
    const bytes = this.data;
    return bytes.length >= 16 ? loadedAll(bytes.subarray(0, 16), 16, (from, at) => loadLinkeditDataCommand(from, at))[0] : null;
  }

  /** The command bytes as a `T`, if there are enough of them. A copy: the bytes have no alignment. */
  cast_3(): Pinned<SegmentCommand64> | null {
    "use inline";
    const bytes = this.data;
    return bytes.length >= 72
      ? loadedAll(bytes.subarray(0, 72), 72, (from: Bytes, at: usize): Pinned<SegmentCommand64> => loadSegmentCommand64(from, at))[0]
      : null;
  }

  /** The command bytes as a `T`, if there are enough of them. A copy: the bytes have no alignment. */
  cast_4(): Pinned<SymtabCommand> | null {
    "use inline";
    const bytes = this.data;
    return bytes.length >= 24
      ? loadedAll(bytes.subarray(0, 24), 24, (from: Bytes, at: usize): Pinned<SymtabCommand> => loadSymtabCommand(from, at))[0]
      : null;
  }

  /** The command bytes as a `T`, if there are enough of them. A copy: the bytes have no alignment. */
  castUuidCommand(): Pinned<UuidCommand> | null {
    "use inline";
    const bytes = this.data;
    return bytes.length >= 24
      ? loadedAll(bytes.subarray(0, 24), 24, (from: Bytes, at: usize): Pinned<UuidCommand> => loadUuidCommand(from, at))[0]
      : null;
  }
}

/**
 * Walks the load-command region
 * that immediately follows a `mach_header_64`.
 */
export class LoadCommandIterator implements Value {
  constructor(
    public ncmds: u32,
    public rest: Bytes,
    public offset: usize,
  ) {}

  static new(ncmds: u32, buffer: Bytes): Pinned<LoadCommandIterator> {
    return new LoadCommandIterator(ncmds, buffer, 0);
  }

  /** Ends at a malformed header as it does after the last command. */
  next(this: Pinned<LoadCommandIterator>): LoadCommand1 | null {
    if (this.ncmds < 1) return null;
    this.ncmds -= 1;
    const bytes = this.rest;
    if (bytes.length < 8) return null;
    const hdr = loadedAll(bytes.subarray(0, 8), 8, (from, at) => loadSysMachoLoadCommand2(from, at))[0];
    const at = hdr.cmdsize;
    if (at > this.rest.length) return null;
    const data = this.rest.subarray(0, at);
    const rest = this.rest.subarray(at);
    if (data.length < 8) return null;
    const offset = this.offset;
    this.rest = rest;
    this.offset += data.length;
    return new LoadCommand1(hdr, data, offset);
  }
}

/** `openA` — like `open` but takes a non-NUL-terminated slice. */
export function openA(path: Bytes, flags: i32, perm: u32): Fd {
  return openatA(fdCwd(), path, flags, perm);
}

/** `openatA` — like `openat` but takes a non-NUL-terminated slice. */
export function openatA_Dir(dir: Pinned<Dir>, path: Bytes, flags: i32, perm: u32): Fd {
  const fd = dir.asFd();
  const self = pinned(GenericPath.fromU8(path));
  return openat(fd, self.asSlice(), flags, perm);
}

/** `openatA` — like `openat` but takes a non-NUL-terminated slice. */
export function openatA(dir: Fd, path: Bytes, flags: i32, perm: u32): Fd {
  const self = pinned(GenericPath.fromU8(path));
  return openat(dir, self.asSlice(), flags, perm);
}

/**
 * `openatOSPath` — `openat` taking a platform-native path
 * (`OSPathSliceZ` = `ZStr` on POSIX, `WStr` on Windows). On POSIX this is
 * identical to `openat`; on Windows it routes through the NT openat path.
 */
export function openatOsPath(dirfd: Fd, filePath: Bytes, flags: i32, perm: u32): Fd {
  return openat(dirfd, filePath, flags, perm);
}

/** `mkdiratZ` — `mkdirat` with already-NUL-terminated path. Same as `mkdirat`. */
export function mkdiratZ(dir: Fd, path: Bytes, mode: u32): void {
  "use inline";
  mkdirat(dir, path, mode);
}

/** `openDirA` — open a path as an iterable directory fd. */
export function openDirAt(dir: Fd, path: Bytes): Fd {
  "use inline";
  return openatA(dir, path, DIRECTORY | O_CLOEXEC | RDONLY, 0);
}

/** `openDirAbsolute`. Returns an `Fd`. */
export function openDirAbsolute(path: Bytes): Fd {
  "use inline";
  return openA(path, DIRECTORY | O_CLOEXEC | RDONLY, 0);
}

/**
 * `symlinkRunningExecutable` — same as `symlink`, except it
 * handles ETXTBSY/EBUSY by unlinking the destination and retrying once.
 */
export function symlinkRunningExecutable(target: Bytes, dest: Bytes): void {
  const result = failureOf(() => symlink(target, dest), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    const errno = err.getErrno();
    if (errno === SystemErrno.EBUSY || errno === SystemErrno.ETXTBSY) {
      failureOf(() => unlink(dest), ThrownSysErrorError);
      symlink(target, dest);
      return;
    }
    throw new ThrownSysErrorError(err);
  }
}

/**
 * Best-effort recursive delete of an absolute
 * path. Routes through `Dir.deleteTree` on the parent directory.
 */
export function deleteTreeAbsolute(path: Bytes): void {
  const parent = dirname(path);
  if (parent === null) return;
  using dir = Dir.fromFd(openDirAbsolute(parent));
  dir.deleteTree(basename(path));
  // Nothing sensible to do (root or empty); silent success.
  return;
}

/** Windows variant skips `DELETE` access; on POSIX identical. */
export function openDirAbsoluteNotForDeletingOrRenaming(path: Bytes): Fd {
  return openDirAbsolute(path);
}

export const enum ExistsAtType {
  File,
  Directory,
}

/** `fstatat` then `S_ISDIR`. */
export function existsAtType(dir: Fd, sub: Bytes): ExistsAtType {
  "use inline";
  const st = fstatat(dir, sub);
  // `NtQueryAttributesFile` against an OBJECT_ATTRIBUTES
  // built from the (optionally NT-prefixed) wide path.
  return ISDIR(st.stMode) ? ExistsAtType.Directory : ExistsAtType.File;
}

/** `directoryExistsAt(dir, sub)`. ENOENT → `Ok(false)`. */
export function directoryExistsAt_Dir(dir: Pinned<Dir>, sub: Bytes): boolean {
  const dir2 = dir.asFd();
  const t = caught(() => existsAtType(dir2, sub), ThrownSysErrorError);
  if (!(t instanceof ThrownSysErrorError)) return t === ExistsAtType.Directory;
  if (t instanceof ThrownSysErrorError) {
    if (t.error.getErrno() === SystemErrno.ENOENT) return false;
  }
  if (!(t instanceof ThrownSysErrorError)) unreachable();
  throw new ThrownSysErrorError(t.error);
}

/** `directoryExistsAt(dir, sub)`. ENOENT → `Ok(false)`. */
export function directoryExistsAt(dir: Fd, sub: Bytes): boolean {
  const t = caught(() => existsAtType(dir, sub), ThrownSysErrorError);
  if (!(t instanceof ThrownSysErrorError)) return t === ExistsAtType.Directory;
  if (t instanceof ThrownSysErrorError) {
    if (t.error.getErrno() === SystemErrno.ENOENT) return false;
  }
  if (!(t instanceof ThrownSysErrorError)) unreachable();
  throw new ThrownSysErrorError(t.error);
}

/** `fcntl(fd, F_GETFL, 0)`. */
export function getFcntlFlags(fd: Fd): int {
  return fcntl(fd, Fcntl.GetFl, 0);
}

export function setNonblocking(fd: Fd): void {
  updateNonblocking(fd, true);
}

/** GETFL → toggle O_NONBLOCK → SETFL (only if changed). */
export function updateNonblocking(fd: Fd, nonblocking: boolean): void {
  const cur = getFcntlFlags(fd) | 0;
  const new_ = nonblocking ? cur | NONBLOCK : cur & ~NONBLOCK;
  if (new_ !== cur) fcntl(fd, Fcntl.SetFl, new_);
}

/** `lseek(fd, offset, SEEK_SET)`; result discarded. */
export function setFileOffset(fd: Fd, offset: u64): void {
  lseek(fd, wrapI64(offset), 0);
}

/** `fallocate(fd, 0, offset, len)` on Linux, result discarded; no-op elsewhere. */
export function preallocateFile(fd: i32, offset: i64, len: i64): void {
  // Result intentionally discarded
  // — preallocation is best-effort.
  fallocate(fd, offset, len);
}

/**
 * Cached probe of `/proc/version` for "freebsd"
 * (linprocfs hardcodes "des@freebsd.org"). Under FreeBSD's Linuxulator
 * `/proc/self/fd/*` doesn't readlink, but `/dev/fd/*` does.
 * 0=unknown, 1=linux, 2=freebsd.
 */
const LINUX_KERNEL_CACHED = new Atomic(u64(0));

/**
 * Non-probing
 * fast-path check. Returns `true` only when a previous probe already proved
 * FreeBSD's Linuxulator; never triggers the `/proc/version` read itself.
 */
function linuxKernelCachedIsFreebsd(): boolean {
  "use inline";
  return int(loadWord(LINUX_KERNEL_CACHED) & 255n) === 2;
}

/**
 * Probing variant: reads `/proc/version`
 * once (memoized) and returns whether this is FreeBSD's Linuxulator.
 */
function linuxKernelIsFreebsd(): boolean {
  const old = int(loadWord(LINUX_KERNEL_CACHED) & 255n);
  if (old !== 0) return old === 2;
  const z = zStrFromSliceWithNul(letters("/proc/version\u0000"));
  const result = caught((): Pinned<CloseOnDrop> => CloseOnDrop.new(open(z, RDONLY | NOCTTY, 0)), ThrownSysErrorError);
  let detected: u8;
  if (!!(result instanceof ThrownSysErrorError)) {
    detected = 1;
  } else {
    using file = result;
    const buf = zeros(512);
    let n: usize;
    try {
      n = sysFileBorrow(file.value).read(buf);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      n = 0;
    }
    if (containsCaseInsensitiveAscii(buf.subarray(0, n), letters("freebsd"))) detected = 2;
    else detected = 1;
  }
  int(swapWord(LINUX_KERNEL_CACHED, u64(detected)) & 255n);
  return detected === 2;
}

/** `<prefix><fd number>`, NUL-terminated in `buf`. */
function fdPathZ(prefix: Bytes, fd: Fd, buf: Bytes): Bytes {
  buf.set(prefix);
  const end = prefix.length + printInt<i32>(buf.subarray(prefix.length, 32), fd);
  return zStrNulTerminate(buf, end);
}

/** readlink `/dev/fd/N` (fdescfs). */
function getFdPathFreebsdLinuxulator(fd: Fd, out: Bytes): Bytes {
  "use inline";
  const room = zeros(32);
  const len = readlink(fdPathZ(letters("/dev/fd/"), fd, room), out);
  return out.subarray(0, len);
}

/**
 * fd → absolute path. Linux: readlink `/proc/self/fd/N`;
 * macOS: `fcntl(F_GETPATH)`; Windows: `GetFinalPathNameByHandle`.
 */
export function getFdPath(fd: Fd, out: Bytes): Bytes {
  // Fast path: a previous call already proved this is
  // FreeBSD's Linuxulator. Skip the doomed `/proc/self/fd/N` readlink.
  if (linuxKernelCachedIsFreebsd()) return getFdPathFreebsdLinuxulator(fd, out);
  let len: usize | ThrownSysErrorError;
  try {
    const room = zeros(32);
    len = readlink(fdPathZ(letters("/proc/self/fd/"), fd, room), out);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    len = e;
  }
  if (!(len instanceof ThrownSysErrorError)) return out.subarray(0, len);
  const e = len.error;
  // Under FreeBSD Linuxulator, fall back to
  // `getFdPathFreeBSDLinuxulator` (`/dev/fd/N`). Probing variant
  // (memoized read of `/proc/version`); only taken once.
  if (linuxKernelIsFreebsd()) return getFdPathFreebsdLinuxulator(fd, out);
  // `F_GETPATH` reports a path longer than `MAXPATHLEN` as `ENOSPC`.
  // `GetFinalPathNameByHandle` into a wide buffer,
  // then transcode WTF-16 → UTF-8 into `out`.
  // FreeBSD: F_KINFO returns a `struct kinfo_file`
  // with `kf_path`. The /dev/fd readlink trick used for the Linuxulator
  // path doesn't resolve to an absolute path on native FreeBSD, so go
  // via fcntl. Mirrors `fd_path_raw` (T0 sibling).
  // The kernel fills kf_path from the namecache and leaves it empty when it
  // has no name for the vnode (seen for a just-created file on UFS).
  throw new ThrownSysErrorError(e);
}

/** `getFdPath`, returning an owned path. */
export function getFdPathOwned(fd: Fd): GenericPath<Pinned<HeapBackend>> {
  "use inline";
  using buf = pinned(pathBufferPoolGet());
  return GenericPath.fromU8(getFdPath(fd, buf.buf));
}

/** `renameat`, or copy-then-unlink on EXDEV. Replaces an empty directory. */
export function moveFileZWithHandle(fromHandle: Fd, fromDir: Fd, filename: Bytes, toDir: Fd, destination: Bytes): void {
  const attempt = (): void => {
    const renamed = failureOf(() => renameat<Fd, Fd>(fromDir, filename, toDir, destination), ThrownSysErrorError);
    if (renamed instanceof ThrownSysErrorError) {
      if (renamed.error.getErrno() === SystemErrno.EXDEV) {
        copyFileZSlowWithHandle(fromHandle, toDir, destination);
        failureOf(() => unlinkat(fromDir, filename), ThrownSysErrorError);
        return;
      }
    }
    if (renamed instanceof ThrownSysErrorError) throw renamed;
  };
  const renamed = failureOf(() => attempt(), ThrownSysErrorError);
  if (renamed instanceof ThrownSysErrorError) {
    if (renamed.error.getErrno() === SystemErrno.EISDIR) {
      // Windows also reports a directory as `EPERM`.
      failureOf(() => rmdirat(toDir, destination), ThrownSysErrorError);
      attempt();
      return;
    }
  }
  if (renamed instanceof ThrownSysErrorError) throw renamed;
}

/**
 * `bun.sys.copyFile` — fd→fd full transfer using the best available kernel
 * fast path (ioctl_ficlone / copy_file_range / sendfile / read-write loop).
 */
export function copyFile(in_: Fd, out: Fd): void {
  "use inline";
  sysCopyFileCopyFile(in_, out);
}

/** Walks up from `path` until `mkdir` does not say `ENOENT`, then back down. `EEXIST` is success, and a root is never made. */
export function mkdirRecursiveWith(path: Bytes, mkdir: (a: Bytes) => void): void {
  const path2 = withoutTrailingSep(path);
  const rootLen = root(path2).length;
  let len: usize = path2.length;
  // `ENOENT` again once its parent exists (a dangling symlink) can never succeed.
  let lastNotFound: usize | null = null;
  while (len > rootLen) {
    let result: true | ThrownSysErrorError;
    try {
      mkdir(path2.subarray(0, len));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.getErrno() === SystemErrno.ENOENT) {
        const iterator = pinned(ancestors(path2.subarray(0, len)));
        let found: Bytes | null = null;
        let count = 0;
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          if (!(count++ >= 1)) continue;
          found = next;
          break;
        }
        const parent: Bytes = found ?? NOTHING;
        const old = lastNotFound;
        lastNotFound = len;
        if (old === len || parent.length <= rootLen) throw new ThrownSysErrorError(err);
        len = parent.length;
        continue;
      }
    }
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.getErrno() !== SystemErrno.EEXIST) throw new ThrownSysErrorError(err);
    }
    if (len === path2.length) break;
    const below = withoutLeadingSep(path2.subarray(len));
    const nameLen = positionFrom(0, below.length, i => isSep(below[i]));
    len = path2.length - below.length + (nameLen ?? below.length);
  }
}

/** `bun.mkdirRecursive` — `makePath` cwd-relative, taking a slice. */
export function mkdirRecursive(subPath: Bytes): void {
  mkdirRecursiveAt(fdCwd(), subPath);
}

export const F_OK: i32 = 0;

export const R_OK: i32 = 4;

export const W_OK: i32 = 2;

export function sIslnk(m: u32): boolean {
  "use inline";
  return (m & 61440) >>> 0 === 0xa000;
}

export const POLL_IN: i16 = 1;

const POLL_OUT: i16 = 4;

/**
 * `bun.sys.poll` — `poll$NOCANCEL` on Darwin,
 * EINTR-retried, tagged `.poll` (NOT `.ppoll`).
 */
export function poll(fds: Lasting<Pollfd[]>, timeoutMs: i32): i32 {
  for (;;) {
    const rc = pollOnce(fds, timeoutMs);
    if (rc < 0) {
      const e = lastErrno();
      if (e === 4) continue;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e, TAG_poll));
    }
    return rc;
  }
}

export class Rlimit implements Value {
  constructor(
    readonly cur: u64,
    readonly max: u64,
  ) {}

  withCur(value: u64): Rlimit {
    "use inline";
    return new Rlimit(value, this.max);
  }

  withMax(value: u64): Rlimit {
    "use inline";
    return new Rlimit(this.cur, value);
  }
}

export const enum RlimitResource {
  NOFILE = 7,
  AS = 9,
  DATA = 2,
  /** FreeBSD changes the protection of the pages between the old limit and the new one. */
  STACK,
  CORE,
  CPU = 0,
  FSIZE,
}

export const PT_LOAD: u32 = 1;

export const PT_INTERP: u32 = 3;

/** A `File` that POSIX closes even if `open` gave it the number of a standard stream. */
export class CloseOnDrop implements Value {
  constructor(public value: Fd) {}

  static new(fd: Fd): CloseOnDrop {
    return new CloseOnDrop(fd);
  }

  /** As `File.intoRaw`. */
  intoRaw(this: Pinned<CloseOnDrop>): Fd {
    "use inline";
    return this.value;
  }

  static from(file: Pinned<File>): CloseOnDrop {
    return new CloseOnDrop(file.intoRaw());
  }

  drop(this: Pinned<CloseOnDrop>): void {
    "use inline";
    failureOf(() => close(this.value), ThrownSysErrorError);
  }

  [Symbol.dispose](this: Pinned<CloseOnDrop>): void {
    "use inline";
    this.drop();
  }
}

export function makeOpenPath(dir: Pinned<Dir>, subPath: Bytes, opts: OpenDirOptions): Pinned<Dir> {
  return dir.makeOpenPath(subPath, opts);
}

/** `mkdir -p` relative to `dir`. */
export function makePath(dir: Pinned<Dir>, subPath: Bytes): void {
  const codeUnits = u8Units(subPath);
  if (codeUnits.kind === CodeUnitsKind.U8) {
    const path = codeUnits.value;
    mkdirRecursiveAt(dir.fd, path);
    return;
  }
  const path = codeUnits.value;
  const fd = dir.fd;
  const self = pinned(GenericPath.from(path));
  mkdirRecursiveAt(fd, self.asSlice());
}

const WINDOWS_SYMLINK_HAS_FAILED = new Atomic(false ? 1n : 0n);

export function windowsSymlinkOptionsSetHasFailedToCreateSymlink(v: boolean): void {
  "use inline";
  const old = swapWord(WINDOWS_SYMLINK_HAS_FAILED, v ? 1n : 0n) !== 0n;
}

/**
 * `rmdir` — `rmdirat(FD.cwd(), to)`. Exposed on all
 * platforms (POSIX `unlinkat(.., AT_REMOVEDIR)`; Windows `DeleteFileBun`).
 */
export function rmdir(to: Bytes): void {
  rmdirat(fdCwd(), to);
}

/** Open an absolute, NUL-terminated path. */
export function openFileAbsoluteZ(path: Bytes, flags: OpenFlags): File {
  "use inline";
  return File.fromFd(open(path, flags | O_CLOEXEC, 0));
}

/** Open a path relative to the cwd — non-NUL-terminated convenience. */
export function openFile(path: Bytes, flags: OpenFlags): File {
  "use inline";
  return File.fromFd(openA(path, flags | O_CLOEXEC, 0));
}

/** `openDirForIteration(dir, sub)`. */
export function openDirForIteration(dir: Fd, path: Bytes): Fd {
  return openDirAt(dir, path);
}

/**
 * `bun.getFdPathZ(fd, buf)`. Wraps `getFdPath` then
 * NUL-terminates in-place so callers receive a `&ZStr`.
 */
export function getFdPathZ(fd: Fd, out: Bytes): Bytes {
  const len = getFdPath(fd, out).length;
  return zStrNulTerminate(out, len);
}

/** `bun.iterateDir(dir)` — convenience wrapper around `dirIterator::iterate`. */
export function iterateDir(dir: Fd): WrappedIterator {
  return iterate(dir).moved();
}

/**
 * `bun.sys.exists`. Non-NUL-terminated convenience over
 * [`existsZ`]: copies and NUL-terminates, then
 * `access(path, F_OK)` (POSIX) / `GetFileAttributesW` (Windows).
 */
export function exists(path: Bytes): boolean {
  const self = pinned(GenericPath.fromU8(path));
  return existsZ(self.asSlice());
}

/** `path` if `dir` has it or it has a NUL, or else with `/` for `\`. An absolute one keeps the part that exists. `\a` is `./a`. */
export function existingSpelling(dir: Fd, path: Bytes): Cow<Bytes, Pinned<Buf>> {
  const last = immutableLastIndexOfChar(path, ch("\\"));
  if (!(last !== null && !containsChar(path, 0))) return { kind: CowKind.Borrowed, value: path };
  const endOfName = (at: usize): usize => {
    const index = indexOfCharUsize(path.subarray(at), ch("/"));
    return index !== null ? at + index : path.length;
  };
  const exists = (path: Bytes): boolean => {
    const self = pinned(GenericPath.join([path]));
    return existsAt(dir, self.asSlice());
  };
  if (!isAbsolute(path)) {
    // A `..` behind that name cancels it, so ask for the name too.
    if (exists(path.subarray(0, endOfName(last))) && exists(path)) return { kind: CowKind.Borrowed, value: path };
    return fromPortable(path);
  }
  // Anyone who can add a name could put `..\a` in the way of `../a`.
  const isName = (prefix: Bytes): boolean => {
    if (!hasDotDot(basename(prefix))) return true;
    const zBox = caught(() => getcwdAlloc(), ThrownSysErrorError);
    return !(zBox instanceof ThrownSysErrorError) && bunPathsStripPrefix(zBoxAsZstr(zBox), prefix) !== null;
  };
  let kept: usize = 0;
  for (;;) {
    const at = indexOfCharUsize(path.subarray(kept), ch("\\"));
    if (at === null) break;
    const end = endOfName(kept + at);
    if (end >= MAX_PATH_BYTES || !isName(path.subarray(0, end)) || !exists(path.subarray(0, end))) {
      // `/\a` does not become `//a`, which can be a URL.
      const at = Math.max(kept, bitOf(startsWithText(path, "//")));
      const pathKept = path.subarray(0, at);
      const rest = path.subarray(at);
      const rest2 = replaceChar(rest, ch("\\"), ch("/"));
      return { kind: CowKind.Owned, value: pinned(concat(pathKept, letters("/"), trimLeft(cowDeref_U8s(rest2), letters("/")))) };
    }
    kept = end;
  }
  return { kind: CowKind.Borrowed, value: path };
}

/** What `convert` makes of a relative `path`, and `existingSpelling` of an absolute one. */
export function convertedSpelling(path: Bytes, convert: (a: Bytes) => Cow<Bytes, Pinned<Buf>>): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (isAbsolute(path)) return existingSpelling(fdCwd(), path);
  return convert(path);
}

/** `convertedSpelling` for what was typed in `base`, or `path` if only that is there. */
export function typedSpelling(base: Bytes, path: Bytes, convert: (a: Bytes) => Cow<Bytes, Pinned<Buf>>): Cow<Bytes, Pinned<Buf>> {
  const converted = convertedSpelling(path, convert);
  if (converted.kind === CowKind.Owned) {
    const converted2 = converted.value;
    if (!isAbsolute(converted2.bytes())) {
      const self = pinned(GenericPath.resolve([base, converted2.bytes()]));
      if (!existsZ(self.asSlice())) {
        const dir = fdCwd();
        const self2 = pinned(GenericPath.fromParts([base, path]));
        if (existingSpelling(dir, self2.asSlice()).kind === CowKind.Borrowed) return { kind: CowKind.Borrowed, value: path };
      }
    }
  }
  return converted;
}

/**
 * `moveFileZ`. Routes through
 * `renameatConcurrentlyWithoutFallback` (renameat2 NOREPLACE → EXCHANGE →
 * delete-tree + rename); on EISDIR removes the dest dir and
 * retries; on EXDEV falls back to the slow open+copy path. Only opens the
 * source inside the EXDEV branch.
 */
export function moveFileZ(fromDir: Fd, filename: Bytes, toDir: Fd, destination: Bytes): void {
  const result = failureOf(() => renameatConcurrentlyWithoutFallback(fromDir, filename, toDir, destination), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return;
  if (result instanceof ThrownSysErrorError) {
    if (result.error.getErrno() === SystemErrno.EISDIR) {
      // allow over-writing an empty directory
      libcUnixUnlinkat(toDir, destination, 0x200);
      renameat<Fd, Fd>(fromDir, filename, toDir, destination);
      return;
    }
  }
  if (result instanceof ThrownSysErrorError) {
    if (result.error.getErrno() === SystemErrno.EXDEV) {
      moveFileZSlow(fromDir, filename, toDir, destination);
      return;
    }
  }
  if (!(result instanceof ThrownSysErrorError)) unreachable();
  throw new ThrownSysErrorError(result.error);
}

/** `moveFileZSlow`: open source, unlink, copy to dest. */
function moveFileZSlow(fromDir: Fd, filename: Bytes, toDir: Fd, destination: Bytes): void {
  using input = pinned(CloseOnDrop.new(openat(fromDir, filename, RDONLY | O_CLOEXEC, 420)));
  failureOf(() => unlinkat(fromDir, filename), ThrownSysErrorError);
  copyFileZSlowWithHandle(sysFileBorrow(input.value).handle, toDir, destination);
}

/** `copyFileZSlowWithHandle` (POSIX read/write fallback arm). */
function copyFileZSlowWithHandle(inHandle: Fd, toDir: Fd, destination: Bytes): void {
  const st = fstat(inHandle);
  // Unlink dest first — fixes ETXTBUSY on Linux.
  failureOf(() => unlinkat(toDir, destination), ThrownSysErrorError);
  const dst = Tmpfile.open_4(toDir, destination, WRONLY | CREAT | O_CLOEXEC | TRUNC, 420);
  let dstLives = true;
  try {
    // Preallocation is best-effort.
    sysSafeLibcFallocate(sysFileBorrow(dst.file.value).handle, 0, 0n, st.stSize);
    caught(() => lseek(inHandle, 0n, 0), ThrownSysErrorError);
    copyFile(inHandle, sysFileBorrow(dst.file.value).handle);
    sysSafeLibcFchmod(sysFileBorrow(dst.file.value).handle, st.stMode);
    fchown(sysFileBorrow(dst.file.value).handle, st.stUid, st.stGid);
    dstLives = false;
    dst.keep(ownDrop_4);
    return;
  } finally {
    if (dstLives) dropTmpfileZStrFd(dst);
  }
}

/**
 * Tries an atomic NOREPLACE rename, then EXCHANGE, then a racy delete-tree + rename.
 * After an EXCHANGE, `from` holds the tree that was at `to`.
 */
function renameatConcurrentlyWithoutFallback(fromDirFd: Fd, from: Bytes, toDirFd: Fd, to: Bytes): void {
  // Happy path: the folder doesn't exist in the cache dir, so we can
  // just rename it. We don't need to delete anything.
  const result = failureOf(() => renameat2(fromDirFd, from, toDirFd, to, RenameMode.NoReplace), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return;
  const err2 = result.error;
  // if ENOENT don't retry
  if (err2.getErrno() === SystemErrno.ENOENT) throw new ThrownSysErrorError(err2);
  const err = err2;
  // Windows doesn't have any equivalent of renameat with swap
  // Fallback path: the folder exists in the cache dir, it might be in a strange state
  // let's attempt to atomically replace it with the temporary folder's version
  const errno = err.getErrno();
  if (errno === SystemErrno.EEXIST || errno === SystemErrno.ENOTEMPTY || errno === SystemErrno.ENOTSUP) {
    const result = failureOf(() => renameat2(fromDirFd, from, toDirFd, to, RenameMode.Exchange), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) return;
  }
  //  sad path: let's try to delete the folder and then rename it
  if (fdIsValid(toDirFd)) {
    let result: true | ThrownSysErrorError;
    try {
      sysDirBorrow(toDirFd).deleteTree(to);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
  } else {
    failureOf(() => deleteTreeAbsolute(to), ThrownSysErrorError);
  }
  const result2 = failureOf(() => renameat<Fd, Fd>(fromDirFd, from, toDirFd, to), ThrownSysErrorError);
  if (result2 instanceof ThrownSysErrorError) {
    const err = result2.error;
    throw new ThrownSysErrorError(err);
  }
}

/** Data payload for `writeFile`. */
export const enum WriteFileDataKind {
  Buffer,
}
export type WriteFileData = { readonly kind: WriteFileDataKind.Buffer; readonly buffer: Bytes };

/** Target — path (relative to `dirfd`) or an already-open fd. */
export const enum PathOrFileDescriptorKind {
  Path,
  Fd,
}
export type PathOrFileDescriptor =
  | { readonly kind: PathOrFileDescriptorKind.Path; readonly value: Bytes }
  | { readonly kind: PathOrFileDescriptorKind.Fd; readonly value: Fd };

/** Args struct. */
export class WriteFileArgs implements Value {
  constructor(
    readonly data: WriteFileData,
    readonly dirfd: Fd,
    readonly file: PathOrFileDescriptor,
    readonly mode: u32,
  ) {}
}

/** Sync `openat(CREAT|TRUNC)` + write_all. */
export function writeFile(args: WriteFileArgs): usize {
  const buffer = args.data.buffer;
  let openedKept: Pinned<CloseOnDrop> | null = null as Pinned<CloseOnDrop> | null;
  let opened: Pinned<CloseOnDrop>;
  try {
    const argsFile = args.file;
    let file: Pinned<File>;
    if (argsFile.kind === PathOrFileDescriptorKind.Fd) {
      file = sysFileBorrow(argsFile.value);
    } else {
      const bytes = argsFile.value;
      const path = pinned(GenericPath.fromU8(bytes));
      const flags = WRONLY | CREAT | TRUNC | O_CLOEXEC;
      const next = pinned(CloseOnDrop.new(openat(args.dirfd, path.asSlice(), flags, args.mode)));
      if (openedKept !== null) openedKept.drop();
      opened = next;
      openedKept = opened;
      file = sysFileBorrow(opened.value);
    }
    file.writeAll(buffer);
    return buffer.length;
  } finally {
    if (openedKept !== null) openedKept.drop();
  }
}

/**
 * `bun.fetchCacheDirectoryPath` — resolve `$BUN_INSTALL_CACHE_DIR` /
 * `$XDG_CACHE_HOME/.bun/install/cache` / `$HOME/.bun/install/cache`.
 * full env-override chain lives in `bunInstall`; this is the
 * fallback so the symbol resolves at T1. Returns an owned path (caller frees).
 */
export function fetchCacheDirectoryPath(): Buf {
  const v = getenvZ(FETCH_CACHE_DIRECTORY_PATH_Z);
  if (v !== null) {
    const portableRooted = fromPortableRooted(v);
    const p: Pinned<Buf> = portableRooted.kind === CowKind.Borrowed ? Buf.of(portableRooted.value) : portableRooted.value;
    return p.moved();
  }
  const home = getenvZ(zStrFromSliceWithNul(letters("HOME\u0000")));
  if (home !== null) {
    const portableRooted = fromPortableRooted(home);
    const p: Pinned<Buf> = portableRooted.kind === CowKind.Borrowed ? Buf.of(portableRooted.value) : portableRooted.value;
    p.addText("/.bun/install/cache");
    return p.moved();
  }
  return Buf.ofText(".bun-cache");
}

/** Writes all of `bytes` to stdout or stderr, for a caller that has to know whether they got there. `Output` doesn't say. */
export function writeAllToStdio(fd: Fd, bytes: Bytes): void {
  while (bytes.length !== 0) {
    let n: usize | ThrownSysErrorError;
    try {
      n = write(fd, bytes);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      n = e;
    }
    if (!(n instanceof ThrownSysErrorError) && n === 0) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EIO, TAG_write));
    if (!(n instanceof ThrownSysErrorError)) {
      bytes = bytes.subarray(n);
    } else {
      if (n instanceof ThrownSysErrorError && n.error.getErrno() === SystemErrno.EAGAIN) {
        // fd 1/2 are O_NONBLOCK once process.stdout/stderr exist (as in Node); wait instead of dropping output.
        const pfd: Lasting<Pollfd[]> = [new Pollfd(fd, POLL_OUT, 0)];
        poll(pfd, -1);
      } else {
        if (!(n instanceof ThrownSysErrorError)) unreachable();
        throw new ThrownSysErrorError(n.error);
      }
    }
  }
}

export function bunSysWriteAllToStdio(fd: Fd, bytes: Bytes): void {
  "use inline";
  try {
    writeAllToStdio(fd, bytes);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownErrorError({ kind: ErrorTag.Unexpected });
  }
}

export function bunSysIsatty(fd: Fd): boolean {
  return isatty(fd);
}

export function bunSysRead(fd: Fd, buf: Bytes): usize {
  try {
    return read(fd, buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownErrorError({ kind: ErrorTag.Unexpected });
  }
}

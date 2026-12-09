"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, kept } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { letters, u64 } from "dough";
import { SysErrInfo } from "../bun-core/output.ts";
import { CoreString, stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import { FD_INVALID, type Fd, FileKind, kindFromMode, zBoxAsZstr, zBoxFromBytes } from "../bun-core/util.ts";
import { systemErrnoFromRaw } from "../errno/index.ts";
import { SystemErrno, strFromSystemErrno, systemErrnoFromRepr } from "../errno/linux-errno.ts";
import { Cursor } from "../model/core/io/cursor.ts";
import { cloneUtf8 } from "../model/core/string.ts";
import { COREUTILS_ERROR_MAP } from "./coreutils-error-map.ts";
import { FromFrom, SystemError, TAG_read, type Tag, lstat } from "./index.ts";
import { LIBUV_ERROR_MAP } from "./libuv-error-map.ts";

const LIBUV_ERROR_MAP_AT_HAND: Inline<Lasting<string[]>, 135> = LIBUV_ERROR_MAP.slice();

/** `Fd.unwrap_valid` — Some(fd) if fd != invalid_fd. Port of `bun.FD.unwrapValid`. */
function fdUnwrapValid(fd: Fd): Fd | null {
  "use inline";
  if (fd === FD_INVALID) return null;
  return fd;
}

const RETRY_ERRNO: u16 = 11;

export class SysErrorError implements Value {
  constructor(
    public errno: u16,
    public fd: Fd,
    public path: Bytes,
    public syscall: Tag,
    public dest: Bytes,
  ) {}

  moved(): SysErrorError {
    return new SysErrorError(this.errno, this.fd, this.path, this.syscall, this.dest);
  }

  become(this: Pinned<SysErrorError>, other: SysErrorError): void {
    this.errno = other.errno;
    this.fd = other.fd;
    this.path = other.path;
    this.syscall = other.syscall;
    this.dest = other.dest;
  }

  clone(this: Pinned<SysErrorError>): SysErrorError {
    return new SysErrorError(this.errno, this.fd, kept(this.path), this.syscall, kept(this.dest));
  }

  static fromCode(errno: SystemErrno, syscallTag: Tag): Pinned<SysErrorError> {
    return new SysErrorError(errno, FD_INVALID, /* path */ NOTHING, syscallTag, /* dest */ NOTHING);
  }

  static fromCodeInt(errno: i32, syscallTag: Tag): Pinned<SysErrorError> {
    return new SysErrorError(errno & 0xffff, FD_INVALID, /* path */ NOTHING, syscallTag, /* dest */ NOTHING);
  }

  /**
   * `this.errno` is an `E`/`SystemErrno` discriminant on every platform (not
   * a Win32 or libuv code); one the enum does not declare is `EUNKNOWN`.
   */
  getErrno(this: Pinned<SysErrorError>): SystemErrno {
    "use inline";
    return systemErrnoFromRaw(this.errno);
  }

  isRetry(this: Pinned<SysErrorError>): boolean {
    "use inline";
    return this.getErrno() === SystemErrno.EAGAIN;
  }

  isDirectory(this: Pinned<SysErrorError>): boolean {
    "use inline";
    return this.getErrno() === SystemErrno.EISDIR;
  }

  /**
   * Whether this error from reading `path` means the file exists but could not be read, as
   * opposed to not existing. A directory at `path` counts as not existing.
   */
  isUnreadableFile(this: Pinned<SysErrorError>, path: Bytes): boolean {
    const isThere = (): boolean => {
      const caught2 = caught(() => lstat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
      return !(caught2 instanceof ThrownSysErrorError) && kindFromMode(caught2.stMode) !== FileKind.Directory;
    };
    switch (this.getErrno()) {
      case SystemErrno.ENOENT:
      case SystemErrno.ENOTDIR:
      case SystemErrno.ENAMETOOLONG:
      case SystemErrno.EISDIR:
        return false;
      case SystemErrno.EACCES:
      case SystemErrno.EPERM:
        // Also what a directory on the way gives when it cannot be searched, which says nothing about the file.
        return isThere();
      default:
        // Windows has many more error codes for a path that cannot exist, so there the file
        // counts only if `lstat` finds it.
        return true;
    }
  }

  /**
   * `bun.sys.Error.retry`. (The `Box<[u8]>`
   * fields prevent a true `const` item.)
   */
  static retry(): Pinned<SysErrorError> {
    return new SysErrorError(RETRY_ERRNO, FD_INVALID, /* path */ NOTHING, /* syscall */ TAG_read, /* dest */ NOTHING);
  }

  withFd(this: Pinned<SysErrorError>, fd: Fd): Pinned<SysErrorError> {
    "use inline";
    return new SysErrorError(this.errno, fd, /* path */ NOTHING, this.syscall, /* dest */ NOTHING);
  }

  withPath(this: Pinned<SysErrorError>, path: Bytes): Pinned<SysErrorError> {
    "use inline";
    // PERF: clones the slice into a Box — profile if hot.
    return new SysErrorError(this.errno, FD_INVALID, kept(path), this.syscall, /* dest */ NOTHING);
  }

  withPathDest(this: Pinned<SysErrorError>, path: Bytes, dest: Bytes): Pinned<SysErrorError> {
    "use inline";
    // PERF: clones the slices into Boxes — profile if hot.
    return new SysErrorError(this.errno, FD_INVALID, kept(path), this.syscall, kept(dest));
  }

  /** When the memory of the path/dest buffer is unsafe to use, call this function to clone the error without the path/dest. */
  withoutPath(this: Pinned<SysErrorError>): Pinned<SysErrorError> {
    "use inline";
    return new SysErrorError(this.errno, this.fd, /* path */ NOTHING, this.syscall, /* dest */ NOTHING);
  }

  /**
   * Decode `this.errno` into a validated `SystemErrno`; `null` for 0 and
   * for values outside the enum (`TODO_ERRNO` etc.).
   */
  resolveSystemErrno(this: Pinned<SysErrorError>): SystemErrno | null {
    "use inline";
    if (this.errno === 0) return null;
    return systemErrnoFromRepr(this.errno);
  }

  getName(this: Pinned<SysErrorError>): Bytes {
    const errorCodeTagName = this.getErrorCodeTagName();
    return errorCodeTagName !== null ? bytesOf(errorCodeTagName[0]) : letters("UNKNOWN");
  }

  toZigErr(this: Pinned<SysErrorError>): SystemErrno {
    return this.resolveSystemErrno() ?? SystemErrno.EIO;
  }

  /** Returns the errno's printable name and the errno. */
  getErrorCodeTagName(this: Pinned<SysErrorError>): [string, SystemErrno] | null {
    "use inline";
    const systemErrno = this.resolveSystemErrno();
    if (systemErrno === null) return null;
    // strum::IntoStaticStr — variant name (e.g., "ENOENT").
    return [strFromSystemErrno(systemErrno), systemErrno];
  }

  /**
   * (code, uv_strerror label) pair, e.g. `("ENOENT", "no such file or
   * directory")` — the pieces of Node's `UVException` message.
   */
  uvCodeLabel(this: Pinned<SysErrorError>): [string, string] | null {
    const errorCodeTagName = this.getErrorCodeTagName();
    if (errorCodeTagName === null) return null;
    const [code, systemErrno] = errorCodeTagName;
    return [code, LIBUV_ERROR_MAP_AT_HAND[systemErrno]];
  }

  msg(this: Pinned<SysErrorError>): Bytes | null {
    const errorCodeTagName = this.getErrorCodeTagName();
    if (errorCodeTagName === null) return null;
    const systemErrno = errorCodeTagName[1];
    // Both error maps are total (`initFull("unknown error")`), so the
    // lookup always yields a label.
    return bytesOf(COREUTILS_ERROR_MAP.deref_2()[systemErrno]);
  }

  /** Node reports libuv's codes in `err.errno` on every platform. On POSIX that is just the negated host errno. */
  jsErrno(this: Pinned<SysErrorError>): i32 {
    return (0 - this.errno) | 0;
  }

  /**
   * Shared scaffolding for `toShellSystemError` and `toSystemError`.
   * Fills `errno`/`syscall`/`code`/`path`/`dest`/`fd`, leaves `message` empty,
   * and returns the looked-up `(code, label)` so each caller can build its own
   * `message` (shell: static label; node: formatted stack buffer).
   */
  fillSystemErrorCommon(this: Pinned<SysErrorError>, map: Lasting<string[]>): [Pinned<SystemError>, [string, string] | null] {
    const err = pinned(
      new SystemError(
        this.jsErrno(),
        /* code */ CoreString.default(),
        /* message */ CoreString.default(),
        /* path */ CoreString.default(),
        CoreString.static(bytesOf(FromFrom(this.syscall))),
        /* hostname */ CoreString.default(),
        /* fd */ null,
        /* dest */ CoreString.default(),
      ),
    );
    // both maps are total (`initFull("unknown error")`).
    let lookedUp: [string, string] | null;
    if (this.errno !== 0) {
      const systemErrno = this.resolveSystemErrno() ?? SystemErrno.EUNKNOWN;
      const code = strFromSystemErrno(systemErrno);
      err.code = CoreString.static(bytesOf(code));
      lookedUp = [code, map[systemErrno]];
    } else {
      lookedUp = null;
    }
    if (this.path.length !== 0) err.path = cloneUtf8(this.path);
    if (this.dest.length !== 0) err.dest = cloneUtf8(this.dest);
    // When the FD is a windows handle, there is no sane way to report this.
    const valid = fdUnwrapValid(this.fd);
    if (valid !== null) err.fd = valid as i32 | null;
    return [err, lookedUp];
  }

  /** Simpler formatting which does not allocate a message */
  toShellSystemError(this: Pinned<SysErrorError>): Pinned<SystemError> {
    const [err, lookedUp] = this.fillSystemErrorCommon(COREUTILS_ERROR_MAP.deref_2());
    if (lookedUp !== null) {
      const label = lookedUp[1];
      err.message = CoreString.static(bytesOf(label));
    }
    return err;
  }

  /**
   * More complex formatting to precisely match the printing that Node.js emits.
   * Use this whenever the error will be sent to JavaScript instead of the shell variant above.
   */
  toSystemError(this: Pinned<SysErrorError>): Pinned<SystemError> {
    const [err, lookedUp] = this.fillSystemErrorCommon(LIBUV_ERROR_MAP);
    // format taken from Node.js 'exceptions.cc'
    // search keyword: `Local<Value> UVException(Isolate* isolate,`
    const messageBuf = zeros(4096);
    const cursor = pinned(new Cursor(messageBuf, 0));
    block: {
      if (lookedUp !== null) {
        const code = lookedUp[0];
        if (cursor.writeAll(bytesOf(code)) === null) break block;
        if (cursor.writeAll(letters(": ")) === null) break block;
      }
      const label = lookedUp !== null ? lookedUp[1] : "Unknown Error";
      if (cursor.writeAll(bytesOf(label)) === null) break block;
      if (cursor.writeAll(letters(", ")) === null) break block;
      if (cursor.writeAll(bytesOf(FromFrom(this.syscall))) === null) break block;
      if (this.path.length !== 0) {
        if (cursor.writeAll(letters(" '")) === null) break block;
        if (cursor.writeAll(this.path) === null) break block;
        if (cursor.writeAll(letters("'")) === null) break block;
        if (this.dest.length !== 0) {
          if (cursor.writeAll(letters(" -> '")) === null) break block;
          if (cursor.writeAll(this.dest) === null) break block;
          if (cursor.writeAll(letters("'")) === null) break block;
        }
      }
    }
    const pos = usizeOf(u64(cursor.at));
    err.message = cloneUtf8(messageBuf.subarray(0, pos));
    return err;
  }

  fmt(this: Pinned<SysErrorError>, f: Formatter): true | null {
    // We want to reuse the code from SystemError for formatting.
    // But, we do not want to call String.createUTF8 on the path
    // because we're intending to pass it to writer.print()
    // which will convert it back into UTF*.
    const that = this.withoutPath().toShellSystemError();
    return that.fmtWithPath(stringViewBorrowUtf8(this.path), f);
  }

  errNameName(this: Pinned<SysErrorError>): Bytes {
    return this.getName();
  }

  asSysErrInfo(this: Pinned<SysErrorError>): SysErrInfo | null {
    "use inline";
    return new SysErrInfo(this.getName(), this.errno, FromFrom(this.syscall));
  }
}

function name(self: Pinned<SysErrorError>): Bytes {
  return self.getName();
}

function asSysErrInfo(self: Pinned<SysErrorError>): SysErrInfo | null {
  return self.asSysErrInfo();
}

export class ThrownSysErrorError {
  constructor(readonly error: Pinned<SysErrorError>) {}
}

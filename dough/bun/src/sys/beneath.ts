"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../rust/bytes.ts";
import { caught, failureOf } from "../../rust/core.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { trimLeft, trimRight } from "../bun-alloc/index.ts";
import { contains, immutableCountChar, immutableLastIndexOfChar, indexOfCharUsize, split } from "../bun-core/string/immutable.ts";
import { type Fd, MAX_PATH_BYTES, zStrFromSliceWithNul, zStrLen, zStrNulTerminate } from "../bun-core/util.ts";
import { ThrownI32 } from "../common/records.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import {
  RESOLVE_FLAGS_BENEATH,
  RESOLVE_FLAGS_IN_ROOT,
  RESOLVE_FLAGS_NO_MAGICLINKS,
  RESOLVE_FLAGS_NO_SYMLINKS,
  resolveFlagsBitor,
} from "../model/rustix/backend/fs/types.ts";
import { lutimensat } from "../model/sys/posix-impl.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { Dir } from "./dir.ts";
import { SysErrorError, ThrownSysErrorError } from "./error.ts";
import {
  CREAT,
  DIRECTORY,
  EXCL,
  NOFOLLOW,
  PATH,
  TAG_mkdir,
  TAG_open,
  TAG_symlinkat,
  TAG_unlink,
  TAG_utimensat,
  type Tag,
  type TimeLike,
  mkdirRecursiveWith,
  mkdirat as sysMkdirat,
  openat as sysOpenat,
  openat2IfAvailable,
  openatA,
  readlinkat,
  symlinkat as sysSymlinkat,
  unlinkat as sysUnlinkat,
} from "./index.ts";

export const enum Symlinks {
  /** No constraint and no cost, for a `dir` that holds no symlink. */
  Follow,
  /** Followed while relative and in `dir`. */
  FollowInside,
  /** Followed as if `dir` were `/`, which is also its own parent. */
  FollowAsRoot,
  Refuse,
}

/** Enough to look names up in a directory that its archive made unreadable. */
const SEARCH: i32 = PATH | DIRECTORY;

/** As many as the kernel follows for one path. */
const SYMLINKS_LIMIT: u32 = 40;

/** How many names are looked up for one path where the kernel does not follow the symlinks. Each takes all in front of it along. */
const LOOKUPS_LIMIT: usize = 1 << 16;

/** A `path` that would leave `dir` is `EXDEV`, and a symlink that is not followed `ELOOP` or `ENOTDIR`. */
export function openat(dir: Fd, path: Bytes, flags: i32, mode: u32, symlinks: Symlinks): Fd {
  if (symlinks === Symlinks.Follow) return sysOpenat(dir, path, flags, mode);
  refuseAbsoluteAndDotDot(path, TAG_open);
  const err = openatByKernel(dir, path, flags, mode, symlinks);
  done: {
    if (err !== null && err instanceof ThrownSysErrorError) {
      const err2 = err.error;
      if (err2.getErrno() === SystemErrno.EAGAIN) break done;
    }
    done2: {
      if (err !== null && err instanceof ThrownSysErrorError) {
        const err2 = err.error;
        if ((symlinks as Symlinks) === Symlinks.FollowAsRoot && err2.getErrno() === SystemErrno.EXDEV) break done2;
      }
      if (err !== null) {
        // `O_RESOLVE_BENEATH` opens what `RESOLVE_IN_ROOT` would, except where it refuses to leave `dir`.
        const result = err;
        if (result instanceof ThrownSysErrorError) throw result;
        return result;
      }
    }
  }
  const result = caught(() => openWithoutSymlinks(dir, path, flags, mode), ThrownSysErrorError);
  done2: {
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if ((symlinks as Symlinks) !== Symlinks.Refuse) {
        const errno = err.getErrno();
        if (errno === SystemErrno.ELOOP || errno === SystemErrno.ENOTDIR || errno === SystemErrno.EMLINK) break done2;
      }
    }
    const result2 = result as i32 | ThrownSysErrorError;
    if (result2 instanceof ThrownSysErrorError) throw result2;
    return result2;
  }
  const resolved = pinned(resolveSymlinks(dir, path, flags, symlinks, Missing.Last));
  try {
    return openWithoutSymlinks(dir, zStrFromSliceWithNul(resolved.bytes()), flags, mode);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(e.error.withPath(path));
  }
}

function openWithoutSymlinks(dir: Fd, path: Bytes, flags: i32, mode: u32): Fd {
  return openComponentByComponent(dir, path, flags, mode);
}

/** `null` where the kernel cannot do this. */
function openatByKernel(dir: Fd, path: Bytes, flags: i32, mode: u32, symlinks: Symlinks): Fd | ThrownSysErrorError | null {
  const resolve = resolveFlagsBitor(
    RESOLVE_FLAGS_NO_MAGICLINKS,
    symlinks === Symlinks.FollowAsRoot
      ? RESOLVE_FLAGS_IN_ROOT
      : symlinks === Symlinks.Refuse
        ? resolveFlagsBitor(RESOLVE_FLAGS_BENEATH, RESOLVE_FLAGS_NO_SYMLINKS)
        : RESOLVE_FLAGS_BENEATH,
  );
  const result = openat2IfAvailable(dir, path, flags, mode, resolve);
  if (result === null) return null;
  try {
    let e: ThrownI32;
    if (result instanceof ThrownI32) {
      e = result;
      throw new ThrownSysErrorError(SysErrorError.fromCodeInt(e.error, TAG_open).withPath(path));
    }
    return result;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return e;
  }
}

/** To look names up in. */
export function openDir(dir: Fd, path: Bytes, symlinks: Symlinks): Pinned<Dir> {
  return Dir.fromFd(openat(dir, path, SEARCH, 0, symlinks));
}

export function mkdirat(dir: Fd, path: Bytes, mode: u32, symlinks: Symlinks): void {
  "use inline";
  inParent(dir, path, symlinks, TAG_mkdir, (parent, name) => {
    sysMkdirat(parent, name, mode);
  });
}

function symlinkat(target: Bytes, dir: Fd, path: Bytes, symlinks: Symlinks): void {
  inParent(dir, path, symlinks, TAG_symlinkat, (parent, name) => {
    // No kernel makes `a/l` of `a/l/`, and a caller that checked the target took the link to be in `a/l`.
    if (path.length > 0 && path[path.length - 1] === ch("/"))
      throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENOENT, TAG_symlinkat).withPath(path));
    sysSymlinkat(target, parent, name);
  });
}

/** Follows the symlinks that lead to `path` while they stay in `dir`, and then asks `isSafe` about the path without them, which is where the new one will be. */
export function symlinkatWhereSafe(target: Bytes, dir: Fd, path: Bytes, isSafe: (a: Bytes) => boolean): void {
  const result = failureOf(() => symlinkat(target, dir, path, Symlinks.Refuse), ThrownSysErrorError);
  const slash = immutableLastIndexOfChar(path, ch("/"));
  if (!(result instanceof ThrownSysErrorError && slash !== null)) {
    if (result instanceof ThrownSysErrorError) throw result;
    return;
  }
  const err = result.error;
  const errno = err.getErrno();
  if (!(errno === SystemErrno.ELOOP || errno === SystemErrno.ENOTDIR || errno === SystemErrno.EMLINK)) {
    if (result instanceof ThrownSysErrorError) throw result;
    return;
  }
  const parent = z(path.subarray(0, slash), TAG_symlinkat);
  const resolved = pinned(resolveSymlinks(dir, parent.asSlice(), 0, Symlinks.FollowInside, Missing.Last));
  if (resolved.length > 0) resolved.pop();
  const resolved2 = pinned(GenericPath.join([resolved.bytes(), path.subarray(slash + 1)]));
  if (!isSafe(resolved2.asSlice())) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EXDEV, TAG_symlinkat).withPath(path));
  try {
    symlinkat(target, dir, resolved2.asSlice(), Symlinks.Refuse);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(e.error.withPath(path));
  }
}

export function unlinkat(dir: Fd, path: Bytes, symlinks: Symlinks): void {
  inParent(dir, path, symlinks, TAG_unlink, sysUnlinkat);
}

/** Of a symlink, and not of what it leads to. */
export function lutimens(dir: Fd, path: Bytes, atime: TimeLike, mtime: TimeLike): void {
  "use inline";
  inParent(dir, path, Symlinks.FollowInside, TAG_utimensat, (parent, name) => {
    lutimensat(parent, name, atime, mtime);
  });
}

/** `mkdir -p` */
export function makePath(dir: Fd, path: Bytes, symlinks: Symlinks): void {
  "use inline";
  mkdirRecursiveWith(path, prefix => {
    mkdirat(dir, prefix, 493, symlinks);
  });
}

/** No flag constrains how `f` resolves a path, and macOS follows a name that ends in `/`. */
function inParent(dir: Fd, path: Bytes, symlinks: Symlinks, tag: Tag, f: (a: Fd, b: Bytes) => void): void {
  if (symlinks === Symlinks.Follow) {
    const self = z(path, tag);
    f(dir, self.asSlice());
    return;
  }
  refuseAbsoluteAndDotDot(path, tag);
  const path2 = trimRight(path, letters("/"));
  const slash = immutableLastIndexOfChar(path2, ch("/"));
  if (slash === null) {
    const self = z(path2, tag);
    f(dir, self.asSlice());
    return;
  }
  const self = z(path2.subarray(0, slash), tag);
  using parent = openDir(dir, self.asSlice(), symlinks);
  try {
    const fd = parent.fd;
    const self2 = z(path2.subarray(slash + 1), tag);
    f(fd, self2.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(e.error.withPath(path2));
  }
}

/** `O_NOFOLLOW` covers only the last component, so each one is opened by a call of its own. */
function openComponentByComponent(dir: Fd, path: Bytes, flags: i32, mode: u32): Fd {
  const withPath = (e: Pinned<SysErrorError>): Pinned<SysErrorError> => e.withPath(path);
  const iterator = split(path, letters("/"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length === 0) continue;
    all.push(next);
  }
  let names = all.all();
  let opened: Pinned<Dir> | null = null;
  try {
    for (;;) {
      const left = names;
      if (left.length > 0) names = subarray(left, 1);
      if (left.length === 0) break;
      const name = left[0];
      const current = opened !== null ? opened.fd : dir;
      if (names.length === 0) {
        // `names` drops a last `/`, which the kernel takes to name a directory.
        if (path.length > 0 && path[path.length - 1] === ch("/") && (flags & CREAT) !== 0)
          throw new ThrownSysErrorError(withPath(SysErrorError.fromCode(SystemErrno.EISDIR, TAG_open)));
        const flags2 = path.length > 0 && path[path.length - 1] === ch("/") ? flags | DIRECTORY : flags;
        try {
          return openatA(current, name, flags2 | NOFOLLOW, mode);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownSysErrorError(withPath(e.error));
        }
      }
      let next2: Fd;
      try {
        next2 = openatA(current, name, SEARCH | NOFOLLOW, 0);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(withPath(e.error));
      }
      const next = Dir.fromFd(next2);
      if (opened !== null) opened.drop();
      opened = next;
    }
    throw new ThrownSysErrorError(withPath(SysErrorError.fromCode(SystemErrno.ENOENT, TAG_open)));
  } finally {
    if (opened !== null) opened.drop();
  }
}

/** Where `makePath` would make `path`, as long as the disk does not change. `.` for `dir` itself. */
export function realPath(dir: Fd, path: Bytes): Buf {
  const path2 = z(path, TAG_open);
  const resolved = pinned(resolveSymlinks(dir, path2.asSlice(), 0, Symlinks.FollowInside, Missing.Any));
  if (resolved.length > 0) resolved.pop();
  return resolved.moved();
}

/** Which names need not exist. */
const enum Missing {
  Last,
  Any,
}

const enum BeneathTail {
  Nothing,
  Slash,
  Dot,
}

/** `path` without its symlinks and with a NUL. Only what refuses symlinks may use it: the disk can change after this has read it. */
function resolveSymlinks(dir: Fd, path: Bytes, flags: i32, symlinks: Symlinks, missing: Missing): Buf {
  let lookups: usize = 0;
  const readLink = (path: Pinned<Buf>, target: Bytes): usize => {
    const more = immutableCountChar(path.bytes(), ch("/")) + 1;
    lookups += more;
    if (lookups > LOOKUPS_LIMIT) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ELOOP, TAG_open));
    const len = path.length;
    path.push(0);
    const result: usize | ThrownSysErrorError = caught(
      (): usize => readlinkat(dir, zStrNulTerminate(path.bytes(), len), target),
      ThrownSysErrorError,
    );
    if (path.length > 0) path.pop();
    if (result instanceof ThrownSysErrorError) throw result;
    return result;
  };
  const withPath = (e: Pinned<SysErrorError>): Pinned<SysErrorError> => e.withPath(path);
  const fail = (e: SystemErrno): Pinned<Buf> => {
    throw new ThrownSysErrorError(withPath(SysErrorError.fromCode(e, TAG_open)));
  };
  const exclusive = (flags & (CREAT | EXCL)) === (CREAT | EXCL);
  const targetBuf = pinned(pathBufferPoolGet());
  try {
    const resolved = pinned(new Buf(zStrLen(path) + 3));
    let tail = BeneathTail.Nothing;
    let rest = path;
    let followed: u32 = 0;
    let spliced: Pinned<Buf>;
    for (;;) {
      rest = trimLeft(rest, letters("/"));
      const at = indexOfCharUsize(rest, ch("/")) ?? rest.length;
      const name = rest.subarray(0, at);
      const after = rest.subarray(at);
      const parent = resolved.length;
      if (name.length === 0) break;
      if ((name.length === 1 && name[0] === ch(".")) || isText(name, "..")) {
        // The kernel looks these up in a directory, and `EINVAL` says that `x/.` is one.
        if (resolved.length !== 0 && tail !== BeneathTail.Dot) {
          resolved.addShort(0x2e2fn, 2);
          const result: usize | ThrownSysErrorError = caught((): usize => readLink(resolved, targetBuf.buf), ThrownSysErrorError);
          resolved.truncate(parent);
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            if (err.getErrno() !== SystemErrno.EINVAL) throw new ThrownSysErrorError(withPath(err));
          }
        }
        // Only the target of a symlink has one.
        if (isText(name, "..")) {
          if (resolved.length === 0 && symlinks !== Symlinks.FollowAsRoot) return fail(SystemErrno.EXDEV).moved();
          resolved.truncate(immutableLastIndexOfChar(resolved.bytes(), ch("/")) ?? 0);
        }
        tail = BeneathTail.Dot;
        rest = after;
        continue;
      }
      if (resolved.length !== 0) resolved.push(ch("/"));
      resolved.add(name);
      const last = trimLeft(after, letters("/")).length === 0;
      const mayBeMissing = last || missing === Missing.Any;
      const len2: usize | ThrownSysErrorError = caught((): usize => readLink(resolved, targetBuf.buf), ThrownSysErrorError);
      let len: usize;
      if (!(len2 instanceof ThrownSysErrorError) && !(last && exclusive)) {
        // `O_EXCL` is about the symlink itself.
        len = len2;
      } else {
        if (len2 instanceof ThrownSysErrorError) {
          const err = len2.error;
          if (err.getErrno() !== SystemErrno.EINVAL && !(mayBeMissing && err.getErrno() === SystemErrno.ENOENT))
            throw new ThrownSysErrorError(withPath(err));
        }
        tail = after.length === 0 ? BeneathTail.Nothing : BeneathTail.Slash;
        rest = after;
        continue;
      }
      resolved.truncate(parent);
      followed = (followed + 1) >>> 0;
      if (followed > SYMLINKS_LIMIT) return fail(SystemErrno.ELOOP).moved();
      if (!(len > 0)) return fail(SystemErrno.ENOENT).moved();
      if (len > 0 && targetBuf.buf[0] === ch("/") && symlinks === Symlinks.FollowAsRoot) resolved.length = 0;
      else if (len > 0 && targetBuf.buf[0] === ch("/")) return fail(SystemErrno.EXDEV).moved();
      const next = pinned(new Buf(len + after.length));
      next.add(targetBuf.buf.subarray(0, len));
      next.add(after);
      spliced = next;
      rest = spliced.bytes();
    }
    if (resolved.length === 0) {
      resolved.push(ch("."));
    } else {
      let bytes: Bytes;
      switch (tail) {
        case BeneathTail.Nothing:
          bytes = NOTHING;
          break;
        case BeneathTail.Slash:
          bytes = letters("/");
          break;
        default:
          bytes = letters("/.");
          break;
      }
      resolved.add(bytes);
    }
    resolved.push(0);
    return resolved.moved();
  } finally {
    targetBuf.drop();
  }
}

function refuseAbsoluteAndDotDot(path: Bytes, tag: Tag): void {
  let holds: boolean = path.length > 0 && path[0] === ch("/");
  if (!holds) {
    let pathContains = contains(path, letters(".."));
    if (pathContains) {
      const iterator = split(path, letters("/"));
      let found: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (isText(next, "..")) {
          found = true;
          break;
        }
      }
      pathContains = found;
    }
    holds = pathContains;
  }
  if (holds) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EXDEV, tag).withPath(path));
}

/** The kernel's limit also holds where the components are opened one by one. */
function z(path: Bytes, tag: Tag): Pinned<GenericPath<Pinned<HeapBackend>>> {
  if (path.length >= MAX_PATH_BYTES) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, tag).withPath(path));
  return GenericPath.fromU8(path);
}

"use on demand";
"use among threads";
import { Buf, bytesOf32, bytesOf64, oneByte, orderOfBytes, stripPrefix, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiDigit, isAsciiGraphic, isSame, isText, kept, startsWith } from "../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, load32, load64, u64, wrapI64, wrapU64 } from "dough";
import { DeferredSymlink, createDeferredSymlinks, isSymlinkTargetSafe } from "../archive/index.ts";
import {
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  fmtDurationOneDecimal,
  itoaZ,
  size,
  sizeFormatterOptionsDefault,
} from "../bun-core/fmt.ts";
import { timerRead, timerStart } from "../bun-core/index.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import {
  contains,
  containsAny,
  containsChar,
  immutableCountChar,
  indexOfCharPos,
  indexOfCharUsize,
  lastIndexOf,
  split,
} from "../bun-core/string/immutable.ts";
import {
  type Fd,
  FileKind,
  fdCwd,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrIsEmpty,
  zStrNulTerminate,
  zStrToZbox,
} from "../bun-core/util.ts";
import { sortSliceBy2 } from "../collections/index-sort.ts";
import { dropTmpfileZBoxFd, dropWalker } from "../common/members.ts";
import { ThrownNameTooLong, ThrownPackageNameError } from "../common/records.ts";
import { ownDrop_2, ownFmt } from "../common/traits.ts";
import { SYSTEM_ERRNO_EOPNOTSUPP, SystemErrno } from "../errno/linux-errno.ts";
import { createIndexLink as installCachePublishCreateIndexLink } from "./cache-publish.ts";
import { isSafeLockfilePackageName, isScopedPackageName } from "./dependency.ts";
import { tagIsSupported } from "./integrity.ts";
import { multiArrayListItemsMeta, multiArrayListItemsName, multiArrayListItemsResolution } from "./lockfile/package.ts";
import { Options, packages } from "./lockfile/reachable.ts";
import {
  computeCacheDirAndSubpath,
  isPackageInCacheAt,
  packageManagerGetCacheDirectory,
  packageManagerGetTemporaryDirectory,
} from "./package-manager/package-manager-directories.ts";
import { LogLevel } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { isSafeResolvedTag } from "./repository.ts";
import { TAG_Git, TAG_Github, TAG_LocalTarball, TAG_Npm, TAG_RemoteTarball, type Tag, tagIsTarball } from "./resolution.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { exit } from "../model/core.ts";
import { flush } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { borrow as sysDirBorrow } from "../model/sys/dir.ts";
import { borrow as sysFileBorrow } from "../model/sys/file.ts";
import { renameat2 } from "../model/sys/posix-impl.ts";
import { basename as pathsBasename, dirname } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable } from "../paths/portable.ts";
import { ThrownResolverErrorError } from "../resolver/error.ts";
import { FileSystem } from "../resolver/index.ts";
import { Dir, OpenDirOptions } from "../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  CREAT,
  EXCL,
  NOFOLLOW,
  O_CLOEXEC,
  RDONLY,
  RemoveOnDrop,
  RenameMode,
  Tmpfile,
  WRONLY,
  convertedSpelling,
  getFileSize,
  mkdirat,
  mkdirat_Dir,
  openat,
  openatOsPath,
  pread,
  readlinkat,
  renameat,
  typedSpelling,
} from "../sys/index.ts";
import { type WalkerEntry, walk } from "../sys/walker-skippable.ts";
import { Wyhash } from "../wyhash/index.ts";

/**
 * Followed by records, little endian: u8 kind | u32 path_len | path | u32 mode | u64 size | size
 * bytes.
 */
const MAGIC: Bytes = bytesOf("BUNCACHEPACK\u0000v1\n");

const KIND_END: u8 = 0;

/**
 * The path is the cache folder's name, in ascending order. The bytes are the package's records:
 * any number of kinds 2, 3 and 4, then one kind 5.
 */
const KIND_PACKAGE: u8 = 1;

const KIND_FILE: u8 = 2;

const KIND_SYMLINK: u8 = 3;

/** Comes before everything inside it. */
const KIND_DIRECTORY: u8 = 4;

/** bytes = u64 wyhash of the folder name, then of the package's bytes up to here. */
const KIND_CHECKSUM: u8 = 5;

/**
 * The longest allowed record path or symlink target. With its NUL terminator, it fits in a
 * `PathBuffer`.
 */
const MAX_PACK_PATH_LEN: usize = 0xfff;

const IO_BUFFER_LEN: usize = 1 << 20;

class PackSummary implements Value {
  constructor(
    public packages: u32,
    public files: u64,
    public bytes: u64,
    /** Expected on this platform, but not (or not completely) in the cache. */
    public missing: u32,
  ) {}

  moved(): PackSummary {
    return new PackSummary(this.packages, this.files, this.bytes, this.missing);
  }

  static default(): PackSummary {
    return new PackSummary(/* packages */ 0, /* files */ 0n, /* bytes */ 0n, /* missing */ 0);
  }
}

class UnpackSummary implements Value {
  constructor(
    public packages: u32,
    public created: u32,
    public alreadyCached: u32,
    /**
     * Entries where something that the installer wouldn't accept already exists under that name.
     * They're left alone.
     */
    public incomplete: u32,
    public bytes: u64,
  ) {}

  moved(): UnpackSummary {
    return new UnpackSummary(this.packages, this.created, this.alreadyCached, this.incomplete, this.bytes);
  }

  static default(): UnpackSummary {
    return new UnpackSummary(/* packages */ 0, /* created */ 0, /* alreadyCached */ 0, /* incomplete */ 0, /* bytes */ 0n);
  }
}

const enum ErrorKind {
  Sys,
  /** The file isn't something that `pack` wrote: it's damaged, truncated or malicious. */
  Pack,
  /** The cache holds something `unpack` would refuse. */
  Entry,
}
type CachePackError =
  | { readonly kind: ErrorKind.Sys; readonly value: Pinned<SysErrorError> }
  | { readonly kind: ErrorKind.Pack; readonly reason: string; readonly record: u64; readonly path: Bytes }
  | { readonly kind: ErrorKind.Entry; readonly reason: string; readonly path: Bytes };

function errorFrom(err: Pinned<SysErrorError>): CachePackError {
  return { kind: ErrorKind.Sys, value: err };
}

function errorFmt(self: CachePackError, f: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.Sys: {
      const err = self.value;
      f.add(formatted(f => escapeControlCharsFmt(err, f, ownFmt)));
      return true;
    }
    case ErrorKind.Pack: {
      const { reason, record, path } = self;
      f.add(`${reason} (record #${record}`);
      if (path.length !== 0) {
        f.add(`: "${formatted(f => escapeControlCharsFmt_BStr(path, f))}"`);
      }
      f.add(")");
      return true;
    }
    case ErrorKind.Entry: {
      const { reason, path } = self;
      f.add(`${reason}: "${formatted(f => escapeControlCharsFmt_BStr(path, f))}"`);
      return true;
    }
  }
}

/**
 * The check that every path in a pack goes through: joined to a directory, the path has to stay
 * below that directory.
 */
function isSafeRelativePath(path: Bytes): boolean {
  if (!(path.length !== 0 && !containsAny(path, letters("\\\u0000")))) return false;
  const iterator = split(path, letters("/"));
  let found: boolean = true;
  for (let component = iterator.iteratorNext(); component !== null; component = iterator.iteratorNext()) {
    if (!(component.length !== 0 && !isText(component, ".") && !isText(component, ".."))) {
      found = false;
      break;
    }
  }
  return found;
}

/** `…@@@<n>` without the `@@@<n>`. */
function withoutCacheVersion(name: Bytes): Bytes | null {
  const at = lastIndexOf(name, letters("@@@"));
  if (at === null) return null;
  const version = cut(name, at + 3);
  return version.length !== 0 && version.every(x => isAsciiDigit(x)) ? cut(name, 0, at) : null;
}

function withoutHex16(s: Bytes, sigil: u8, isHex: (a: u8) => boolean): Bytes | null {
  "use inline";
  if (!(s.length > 0 && s[0] === sigil)) return s;
  return s.length > 16 && allFrom(1, 17, i => isHex(s[i])) ? cut(s, 17) : null;
}

/** `<major>.<minor>.<patch>[-<16 hex>][+<16 HEX>][@@<host>[__<16 hex>]]@@@<n>` */
function isNpmEntryVersion(s: Bytes): boolean {
  const all: Lasting<Bytes[]> = [letters("."), letters("."), NOTHING];
  for (const separator of all) {
    let count = 0;
    for (const item of s) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count === 0 || !startsWith(cut(s, count), separator)) return false;
    s = cut(s, count + separator.length);
  }
  const bytes = withoutHex16(s, ch("-"), b => {
    switch (b) {
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 97:
      case 98:
      case 99:
      case 100:
      case 101:
      case 102:
        return true;
      default:
        return false;
    }
  });
  const name =
    bytes !== null
      ? withoutHex16(bytes, ch("+"), b => {
          switch (b) {
            case 48:
            case 49:
            case 50:
            case 51:
            case 52:
            case 53:
            case 54:
            case 55:
            case 56:
            case 57:
            case 65:
            case 66:
            case 67:
            case 68:
            case 69:
            case 70:
              return true;
            default:
              return false;
          }
        })
      : null;
  const s2 = name !== null ? withoutCacheVersion(name) : null;
  if (s2 === null) return false;
  const host = stripPrefix(s2, "@@");
  if (host !== null) return host.length !== 0 && !containsAny(host, letters("@/"));
  return s2.length === 0;
}

/**
 * Matches `[@scope/]name`. A second `@` isn't allowed, so that the scope can't be a `@T@…`, `@G@…`
 * or `@GH@…` entry.
 */
function isNpmEntryPackageName(name: Bytes): boolean {
  if (!(isSafeLockfilePackageName(name) && name[0] !== ch(".") && !contains(name, letters("/.")))) return false;
  const result = caught(() => isScopedPackageName(name), ThrownPackageNameError);
  return !(result instanceof ThrownPackageNameError) && immutableCountChar(name, ch("/")) === bitOf(result);
}

/** `Some` for the shapes `cached_*_folder_name_print` give unpatched entries, and nothing else. */
function entryTag(name: Bytes): Tag | null {
  // Also what every file system can hold, so that no rename into the cache fails on the name.
  if (!isSafeRelativePath(name) || !name.every(x => isAsciiGraphic(x))) return null;
  const iterator = split(name, letters("/"));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length > 255) {
      found = true;
      break;
    }
  }
  if (found) return null;
  const rest = stripPrefix(name, "@T@");
  let tag: u8;
  let id: Bytes;
  if (rest !== null) {
    const x = TAG_RemoteTarball;
    const cacheVersion = withoutCacheVersion(rest);
    if (cacheVersion === null) return null;
    tag = x;
    id = cacheVersion;
  } else {
    const rest = stripPrefix(name, "@GH@");
    if (rest !== null) {
      const x = TAG_Github;
      const cacheVersion = withoutCacheVersion(rest);
      if (cacheVersion === null) return null;
      tag = x;
      id = cacheVersion;
    } else {
      const rest = stripPrefix(name, "@G@");
      if (rest !== null) {
        tag = TAG_Git;
        id = rest;
      } else {
        const at = indexOfCharPos(name, ch("@"), 1);
        if (at === null) return null;
        return isNpmEntryPackageName(cut(name, 0, at)) && isNpmEntryVersion(cut(name, at + 1)) ? TAG_Npm : null;
      }
    }
  }
  return isSafeResolvedTag(id) ? tag : null;
}

class LockfileEntry implements Value {
  constructor(
    public name: Bytes,
    public tag: Tag,
    /** For this os / cpu / libc, so its absence from the cache deserves a warning. */
    public expected: boolean,
  ) {}

  moved(): LockfileEntry {
    return new LockfileEntry(this.name, this.tag, this.expected);
  }

  become(this: Pinned<LockfileEntry>, other: LockfileEntry): void {
    this.name = other.name;
    this.tag = other.tag;
    this.expected = other.expected;
  }
}

/**
 * Returns the unpatched names, because both linkers look those up first and create the
 * `_patch_hash=` copy from them.
 */
function lockfileEntries(pm: PackageManager): Records<LockfileEntry> {
  // A bundled dependency ships inside its parent's entry and doesn't have its own.
  const base = Options.all(0);
  const anywhere = pinned(
    new Options(base.root, base.dev, base.optional, base.peer, base.optionalPeer, /* bundled */ false, base.platform),
  );
  const here = pinned(
    new Options(
      anywhere.root,
      anywhere.dev,
      anywhere.optional,
      anywhere.peer,
      anywhere.optionalPeer,
      anywhere.bundled,
      /* platform */ [pm.options.cpu, pm.options.os, pm.options.libc],
    ),
  );
  const resolutions = pm.lockfile.buffers.resolutions.all();
  const wanted = pinned(packages(pm.lockfile, resolutions, anywhere));
  const expected = pinned(packages(pm.lockfile, resolutions, here));
  const entries = pinned(new Records<LockfileEntry>());
  using pathBuf = pinned(pathBufferPoolGet());
  const end = pm.lockfile.packages.len;
  for (let i = 0; i < end; i++) {
    const resolution = pinned(multiArrayListItemsResolution(pm.lockfile.packages)[i].copy());
    if (
      !wanted.isSet(i) ||
      !(
        resolution.tag === TAG_Npm ||
        resolution.tag === TAG_Git ||
        resolution.tag === TAG_Github ||
        resolution.tag === TAG_LocalTarball ||
        resolution.tag === TAG_RemoteTarball
      )
    )
      continue;
    const integrity = pinned(multiArrayListItemsMeta(pm.lockfile.packages)[i].integrity.copy());
    // It has no entry name until an install records what it extracted.
    if (tagIsTarball(resolution.tag) && !tagIsSupported(integrity.tag)) continue;
    const name = pinned(Buf.of(pm.lockfile.str(multiArrayListItemsName(pm.lockfile.packages)[i])));
    const subpath = computeCacheDirAndSubpath(pm, name.bytes(), resolution, integrity, pathBuf.buf, null).cacheDirSubpath;
    entries.push(new LockfileEntry(zStrToZbox(subpath), resolution.tag, expected.isSet(i)));
  }
  sortSliceBy2(entries.all(), (a: Pinned<LockfileEntry>, b: Pinned<LockfileEntry>): int => {
    const order = orderOfBytes(zBoxAsBytes(a.name), zBoxAsBytes(b.name));
    return order !== 0 ? order : bitOf(b.expected) - bitOf(a.expected);
  });
  entries.dedupAt((i, k) => isSame(zBoxAsBytes(entries.room[i].name), zBoxAsBytes(entries.room[k].name)));
  return entries.moved();
}

function tmpname(prefix: Bytes): Bytes {
  const buf = pinned(pathBufferPoolGet());
  try {
    const name = caught(() => FileSystem.tmpname(prefix, buf.buf, fastRandom()), ThrownResolverErrorError);
    let zStr: Bytes;
    try {
      if (name instanceof ThrownResolverErrorError) throw name;
      zStr = name;
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      unreachable();
    }
    return zStrToZbox(zStr);
  } finally {
    buf.drop();
  }
}

/**
 * Written next to the destination and then renamed over it. Removed on drop if the rename didn't
 * happen.
 */
class TempOutput implements Value {
  constructor(
    readonly tmp: Tmpfile<Bytes, Fd>,
    /** After `tmp`, which is in it. */
    readonly dir: Pinned<Dir>,
  ) {}

  dropSelf(): void {
    dropTmpfileZBoxFd(this.tmp);
    this.dir.drop();
  }

  static create(destination: Bytes): TempOutput {
    const made = Dir.cwd();
    let dir: Pinned<Dir>;
    try {
      dir = made.makeOpenPath(dirname(destination) ?? letters("."), OpenDirOptions.default());
    } finally {
      made.drop();
    }
    let xLives = true;
    try {
      const tmp = Tmpfile.open_2(dir.fd, tmpname(letters("pack")), WRONLY | CREAT | EXCL | O_CLOEXEC, 420);
      xLives = false;
      return new TempOutput(tmp, dir);
    } finally {
      if (xLives) dir.drop();
    }
  }

  commit(destination: Bytes): void {
    let tempOutputPartLives = true;
    try {
      const basename = zBoxFromBytes(pathsBasename(destination));
      // Windows requires the file to be closed before it's renamed.
      tempOutputPartLives = false;
      this.tmp.close(ownDrop_2).renameTo(this.dir, zBoxAsZstr(basename));
      return;
    } finally {
      if (tempOutputPartLives) dropTmpfileZBoxFd(this.tmp);
      this.dir.drop();
    }
  }
}

class Writer implements Value {
  constructor(
    /** `null` for `--dry-run`, which still reads and checks every package but writes no pack. */
    readonly file: Pinned<File> | null,
    readonly buf: Bytes,
    public len: usize,
    /**
     * The number of bytes already written to `file`. Writes pass an explicit offset, so that
     * `patchU64` doesn't move the file position.
     */
    public flushed: u64,
    readonly hasher: Inline<Pinned<Wyhash>>,
  ) {}

  static new(file: Pinned<File> | null): Writer {
    "use inline";
    const buffer = pinned(Buf.filled(IO_BUFFER_LEN, 0));
    return new Writer(file, buffer.bytes(), /* len */ 0, /* flushed */ 0n, /* hasher */ Wyhash.init(0n).moved());
  }

  pos(this: Pinned<Writer>): u64 {
    return wrapU64(this.flushed + u64(this.len));
  }

  flush(this: Pinned<Writer>): void {
    const file = this.file;
    if (file !== null) file.pwriteAll(cut(this.buf, 0, this.len), wrapI64(this.flushed));
    this.flushed = wrapU64(this.flushed + u64(this.len));
    this.len = 0;
  }

  write(this: Pinned<Writer>, bytes: Bytes): void {
    this.hasher.update(bytes);
    while (bytes.length !== 0) {
      if (this.len === this.buf.length) this.flush();
      const n = Math.min(bytes.length, this.buf.length - this.len);
      this.buf.set(cut(bytes, 0, n), this.len);
      this.len += n;
      bytes = cut(bytes, n);
    }
  }

  header(this: Pinned<Writer>, kind: u8, path: Bytes, mode: u32, size: u64): void {
    "use inline";
    this.write(oneByte(kind));
    this.write(bytesOf32(path.length >>> 0));
    this.write(path);
    this.write(bytesOf32(mode));
    this.write(bytesOf64(size));
  }

  /** Returns false if `file` ended before `size` bytes were read. */
  copyFrom(this: Pinned<Writer>, file: Pinned<File>, size: u64): boolean {
    while (size > 0n) {
      if (this.len === this.buf.length) this.flush();
      const room = Math.min(this.buf.length - this.len, usizeOf(size));
      const n = file.read(cut(this.buf, this.len, this.len + room));
      if (n === 0) return false;
      this.hasher.update(cut(this.buf, this.len, this.len + n));
      this.len += n;
      size = wrapU64(size - u64(n));
    }
    return true;
  }

  patchU64(this: Pinned<Writer>, at: u64, value: u64): void {
    const bytes = bytesOf64(value);
    if (at >= this.flushed) {
      const i = usizeOf(wrapU64(at - this.flushed));
      this.buf.set(bytes, i);
      return;
    }
    this.flush();
    const file = this.file;
    if (file !== null) file.pwriteAll(bytes, wrapI64(at));
  }
}

function packEntry(w: Pinned<Writer>, cacheDir: Fd, name: Bytes, summary: Pinned<PackSummary>): void {
  let dir2: Pinned<Dir>;
  try {
    dir2 = sysDirBorrow(cacheDir).openAt(name);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownCachePackError(errorFrom(e.error));
  }
  using dir: Pinned<Dir> = dir2;
  viaSysError(() => w.header(KIND_PACKAGE, name, 0, 0n));
  const body = w.pos();
  w.hasher.become(Wyhash.init(0n));
  w.hasher.update(name);
  const walker = walk(dir2.fd, [], []);
  try {
    walker.resolveUnknownEntryTypes = true;
    const targetBuf = pinned(pathBufferPoolGet());
    try {
      for (;;) {
        const via$cachePackErrorFrom$ThrownSysErrorError2: WalkerEntry | null = viaSysError(() => walker.next());
        if (via$cachePackErrorFrom$ThrownSysErrorError2 === null) break;
        const entry = via$cachePackErrorFrom$ThrownSysErrorError2;
        const rel = entry.path;
        if (rel.length > MAX_PACK_PATH_LEN || !isSafeRelativePath(rel)) {
          const reason = "cache entry path cannot be packed" as string;
          const path = pinned(Buf.of(name));
          path.push(ch("/"));
          path.add(rel);
          throw new ThrownCachePackError({ kind: ErrorKind.Entry, reason, path: path.bytes() });
        }
        // sockets, fifos, devices
        switch (entry.kind) {
          case FileKind.Directory:
            viaSysError(() => w.header(KIND_DIRECTORY, rel, 493, 0n));
            break;
          case FileKind.File: {
            const file = pinned(File.fromFd(viaSysError(() => openatOsPath(entry.dir, entry.basename, RDONLY | O_CLOEXEC, 0))));
            try {
              const stat2: Pinned<Stat> = viaSysError(() => file.stat());
              const size: u64 = stat2.stSize >= 0n ? wrapU64(stat2.stSize) : 0n;
              viaSysError(() => w.header(KIND_FILE, rel, stat2.stMode & 0x1ff, size));
              if (!viaSysError(() => w.copyFrom(file, size))) {
                const reason = "file changed while packing" as string;
                const path = pinned(Buf.of(name));
                path.push(ch("/"));
                path.add(rel);
                throw new ThrownCachePackError({ kind: ErrorKind.Entry, reason, path: path.bytes() });
              }
              summary.files = wrapU64(summary.files + 1n);
              summary.bytes = wrapU64(summary.bytes + size);
            } finally {
              file.drop();
            }
            break;
          }
          case FileKind.SymLink: {
            const len: usize = viaSysError(() => readlinkat(entry.dir, entry.basename, targetBuf.buf));
            const target: Bytes = zStrNulTerminate(targetBuf.buf, len);
            if (len > MAX_PACK_PATH_LEN || !isSymlinkTargetSafe(rel, target)) {
              const reason = "cache entry has symlink that may point outside it" as string;
              const path = pinned(Buf.of(name));
              path.push(ch("/"));
              path.add(rel);
              throw new ThrownCachePackError({ kind: ErrorKind.Entry, reason, path: path.bytes() });
            }
            viaSysError(() => w.header(KIND_SYMLINK, rel, 0x1ff, u64(len)));
            viaSysError(() => w.write(target));
            break;
          }
        }
      }
      viaSysError(() => w.header(KIND_CHECKSUM, NOTHING, 0, 8n));
      const checksum = w.hasher.final();
      viaSysError(() => w.write(bytesOf64(checksum)));
      viaSysError(() => w.patchU64(wrapU64(body - 8n), wrapU64(w.pos() - body)));
      summary.packages = (summary.packages + 1) >>> 0;
      return;
    } finally {
      targetBuf.drop();
    }
  } finally {
    dropWalker(walker);
  }
  unreachable();
}

/** Write every cache entry the loaded lockfile needs, and the cache has, to `destination`. */
function pack(pm: PackageManager, destination: Bytes): PackSummary {
  const entries = pinned(lockfileEntries(pm));
  const cacheDir = packageManagerGetCacheDirectory(pm).handle.fd;
  const output: TempOutput | null = pm.options.dryRun ? null : viaSysError(() => TempOutput.create(destination));
  let outputLives = true;
  try {
    const summary = pinned(PackSummary.default());
    const w = pinned(Writer.new(output !== null ? sysFileBorrow(output.tmp.file.value) : null));
    viaSysError(() => w.write(MAGIC));
    for (const entry of entries.all()) {
      if (entryTag(zBoxAsBytes(entry.name)) === null) {
        throw new ThrownCachePackError({
          kind: ErrorKind.Entry,
          reason: "cache entry name cannot be packed",
          path: kept(zBoxAsBytes(entry.name)),
        });
      }
      if (!isPackageInCacheAt(cacheDir, zBoxAsZstr(entry.name), entry.tag)) {
        summary.missing = (summary.missing + bitOf(entry.expected)) >>> 0;
        continue;
      }
      packEntry(w, cacheDir, zBoxAsZstr(entry.name), summary);
    }
    viaSysError(() => w.header(KIND_END, NOTHING, 0, 0n));
    viaSysError(() => w.flush());
    if (output !== null) {
      outputLives = false;
      let output3Lives = true;
      try {
        try {
          output3Lives = false;
          output.commit(destination);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownCachePackError(errorFrom(e.error));
        }
      } finally {
        if (output3Lives) output.dropSelf();
      }
    }
    return summary.moved();
  } finally {
    if (outputLives) {
      if (output !== null) output.dropSelf();
    }
  }
}

class Header implements Value {
  constructor(
    readonly kind: u8,
    readonly mode: u32,
    readonly size: u64,
  ) {}
}

class Reader implements Value {
  constructor(
    readonly file: Inline<Pinned<File>>,
    /** Size of the pack. No length field is believed beyond it. */
    readonly len: u64,
    /** Offset of the next unread byte, which is `buf[start]` if `start < end`. */
    public pos: u64,
    public buf: Bytes,
    public start: usize,
    public end: usize,
    readonly hasher: Inline<Pinned<Wyhash>>,
    public record: u64,
  ) {}

  moved(): Reader {
    return new Reader(this.file.moved(), this.len, this.pos, this.buf, this.start, this.end, this.hasher.copy(), this.record);
  }

  dropSelf(this: Pinned<Reader>): void {
    this.file.drop();
  }

  static open(path: Bytes): Reader {
    const file: Pinned<File> = viaSysError(() => File.openat(fdCwd(), path, RDONLY | O_CLOEXEC, 0));
    let xLives = true;
    try {
      const len: u64 = viaSysError(() => getFileSize(file.handle));
      xLives = false;
      const buffer = pinned(Buf.filled(IO_BUFFER_LEN, 0));
      const reader = pinned(
        new Reader(
          file.moved(),
          len,
          /* pos */ 0n,
          buffer.bytes(),
          /* start */ 0,
          /* end */ 0,
          /* hasher */ Wyhash.init(0n).moved(),
          /* record */ 0n,
        ),
      );
      let readerLives = true;
      try {
        const magic = zeros(16);
        const result = failureOf(() => reader.readExact(magic), ThrownCachePackError);
        if (result instanceof ThrownCachePackError || !isSame(magic, MAGIC))
          throw new ThrownCachePackError(reader.refuse("not a bun cache pack", NOTHING));
        readerLives = false;
        return reader.moved();
      } finally {
        if (readerLives) reader.dropSelf();
      }
    } finally {
      if (xLives) file.drop();
    }
  }

  refuse(this: Pinned<Reader>, reason: string, path: Bytes): CachePackError {
    "use inline";
    return { kind: ErrorKind.Pack, reason, record: this.record, path: kept(path) };
  }

  /** Returns the next unread bytes, at most `max` of them. They're hashed and consumed. */
  nextChunk(this: Pinned<Reader>, max: u64): Bytes {
    if (this.start === this.end) {
      const n: usize = viaSysError(() => pread(this.file.handle, this.buf, wrapI64(this.pos)));
      if (n === 0) throw new ThrownCachePackError(this.refuse("truncated pack file", NOTHING));
      this.start = 0;
      this.end = n;
    }
    const n = Math.min(this.end - this.start, usizeOf(max));
    const chunk = cut(this.buf, this.start, this.start + n);
    this.hasher.update(chunk);
    this.start += n;
    this.pos = wrapU64(this.pos + u64(n));
    return chunk;
  }

  readExact(this: Pinned<Reader>, out: Bytes): void {
    "use inline";
    let filled: usize = 0;
    while (filled < out.length) {
      const chunk = this.nextChunk(u64(out.length - filled));
      out.set(chunk, filled);
      filled += chunk.length;
    }
  }

  copyTo(this: Pinned<Reader>, file: Pinned<File>, size: u64): void {
    while (size > 0n) {
      const chunk = this.nextChunk(size);
      viaSysError(() => file.writeAll(chunk));
      size = wrapU64(size - u64(chunk.length));
    }
  }

  /** `size <= len - pos`, as `header` has checked. Reads nothing. */
  skip(this: Pinned<Reader>, size: u64): void {
    "use inline";
    const buffered = u64(this.end - this.start);
    if (size < buffered) this.start += usizeOf(size);
    else this.start = this.end;
    this.pos = wrapU64(this.pos + size);
  }

  /** Reads `len` bytes into `buf`. */
  readZ(this: Pinned<Reader>, buf: Pinned<Buf>, len: usize): Bytes {
    buf.length = 0;
    buf.resize(len + 1, 0);
    const buf2 = buf.bytes();
    this.readExact(cut(buf2, 0, len));
    return zStrNulTerminate(buf2, len);
  }

  /** Reads the record's path into `buf`. */
  header(this: Pinned<Reader>, buf: Pinned<Buf>): [Header, Bytes] {
    this.record = wrapU64(this.record + 1n);
    const head = zeros(5);
    this.readExact(head);
    const kind = head[0];
    const pathLen = kept(cut(head, 1, 5));
    const pathLen2 = load32(pathLen, 0);
    if (pathLen2 > MAX_PACK_PATH_LEN) throw new ThrownCachePackError(this.refuse("path is too long", NOTHING));
    const path = this.readZ(buf, pathLen2);
    const mode = zeros(4);
    this.readExact(mode);
    const size = zeros(8);
    this.readExact(size);
    const size2 = load64(size, 0);
    if (size2 > saturatingSubU64(this.len, this.pos)) throw new ThrownCachePackError(this.refuse("truncated pack file", path));
    const mode2 = load32(mode, 0);
    return [new Header(kind, mode2, size2), path];
  }
}

function stagedName(buf: Bytes, n: usize): Bytes {
  return itoaZ(buf, u64(n));
}

/** Read the `size` bytes of package `name` into the new directory `staging`/`staged`. */
function unpackPackage(
  r: Pinned<Reader>,
  staging: Fd,
  staged: Bytes,
  name: Bytes,
  tag: Tag,
  size: u64,
  summary: Pinned<UnpackSummary>,
): void {
  viaSysError(() => mkdirat(staging, staged, 493));
  let dir: Pinned<Dir>;
  try {
    dir = sysDirBorrow(staging).openAt(staged);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownCachePackError(errorFrom(e.error));
  }
  let xLives = true;
  try {
    const end = wrapU64(r.pos + size);
    r.hasher.become(Wyhash.init(0n));
    r.hasher.update(name);
    const path = pinned(new Buf());
    const target = pinned(new Buf());
    // Symlinks are created last, so that no path can go through one while files are being written.
    const links = pinned(new Vec<DeferredSymlink>());
    for (;;) {
      const [header, rel] = r.header(path);
      if (r.pos > end || header.size > wrapU64(end - r.pos))
        throw new ThrownCachePackError(r.refuse("record runs past end of package", rel));
      if (header.kind === KIND_CHECKSUM) {
        const computed = r.hasher.final();
        const stored = zeros(8);
        if (!zStrIsEmpty(rel) || header.size !== 8n || wrapU64(end - r.pos) !== 8n)
          throw new ThrownCachePackError(r.refuse("malformed checksum record", name));
        r.readExact(stored);
        if (load64(stored, 0) !== computed) throw new ThrownCachePackError(r.refuse("checksum mismatch", name));
        break;
      }
      if (!isSafeRelativePath(rel)) throw new ThrownCachePackError(r.refuse("unsafe path", rel));
      switch (header.kind) {
        case KIND_FILE: {
          let fd: Fd;
          try {
            fd = openat(dir.fd, rel, WRONLY | CREAT | EXCL | O_CLOEXEC | NOFOLLOW, (header.mode & 493) | 0x180);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownCachePackError(errorFrom(e.error));
          }
          using file = pinned(File.fromFd(fd));
          r.copyTo(file, header.size);
          summary.bytes = wrapU64(summary.bytes + header.size);
          break;
        }
        case KIND_DIRECTORY:
          if (header.size !== 0n) throw new ThrownCachePackError(r.refuse("directory record with contents", rel));
          try {
            mkdirat(dir.fd, rel, 493);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownCachePackError(errorFrom(e.error));
          }
          break;
        case KIND_SYMLINK: {
          // Tarball extraction makes none here either, so no pack made here has one.
          if (header.size > u64(MAX_PACK_PATH_LEN)) throw new ThrownCachePackError(r.refuse("symlink target is too long", rel));
          const target2 = r.readZ(target, usizeOf(header.size));
          if (containsChar(target2, 0) || !isSymlinkTargetSafe(rel, target2))
            throw new ThrownCachePackError(r.refuse("unsafe symlink target", rel));
          links.push(DeferredSymlink.new(rel, target2));
          break;
        }
        default:
          throw new ThrownCachePackError(r.refuse("unknown kind of record", rel));
      }
    }
    if (createDeferredSymlinks(dir.fd, links.all(), false) !== links.length)
      throw new ThrownCachePackError(r.refuse("symlink collides with another entry", name));
    // Windows requires the directory to be closed before it's renamed.
    xLives = false;
    dir.drop();
    if (!isPackageInCacheAt(staging, staged, tag)) throw new ThrownCachePackError(r.refuse("package is incomplete", name));
    return;
  } finally {
    if (xLives) dir.drop();
  }
}

/** Returns false if something already exists at `to`. It's left alone. */
function renameNoReplace(fromDir: Fd, from: Bytes, toDir: Fd, to: Bytes): boolean {
  const result = failureOf(() => renameat2(fromDir, from, toDir, to, RenameMode.NoReplace), ThrownSysErrorError);
  let result2: true | ThrownSysErrorError;
  done: {
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (
        err.getErrno() === SystemErrno.ENOSYS ||
        err.getErrno() === SystemErrno.EINVAL ||
        err.getErrno() === SystemErrno.ENOTSUP ||
        err.getErrno() === SYSTEM_ERRNO_EOPNOTSUPP
      ) {
        // This platform doesn't have the flag, but rename(2) itself never replaces a directory that
        // isn't empty.
        const result = failureOf(() => renameat<Fd, Fd>(fromDir, from, toDir, to), ThrownSysErrorError);
        result2 = result;
        break done;
      }
    }
    result2 = result;
  }
  if (!(result2 instanceof ThrownSysErrorError)) return true;
  if (result2 instanceof ThrownSysErrorError) {
    const err = result2.error;
    const errno = err.getErrno();
    if (errno === SystemErrno.EEXIST || errno === SystemErrno.ENOTEMPTY) return false;
  }
  if (!(result2 instanceof ThrownSysErrorError)) unreachable();
  const err = result2.error;
  throw new ThrownSysErrorError(err);
}

function createIndexLink(cacheDir: Fd, cacheDirPath: Bytes, entry: Bytes): void {
  const nameLen = indexOfCharPos(entry, ch("@"), 1);
  if (nameLen === null) return;
  const from = nameLen + 1;
  const self = pinned(GenericPath.resolve([cacheDirPath, entry]));
  installCachePublishCreateIndexLink(cacheDir, cacheDirPath, cut(entry, 0, nameLen), cut(entry, from), self.asSlice());
}

/** Restore the entries of the pack at `packPath` that the cache does not have. */
function unpack(pm: PackageManager, packPath: Bytes): UnpackSummary {
  const r = pinned(Reader.open(packPath));
  try {
    const cache = packageManagerGetCacheDirectory(pm);
    const cacheDir = cache.handle.fd;
    const tmpdir = packageManagerGetTemporaryDirectory(pm).handle;
    const stagingName = tmpname(letters("unpack"));
    viaSysError(() => mkdirat_Dir(tmpdir, zBoxAsZstr(stagingName), 448));
    const stagingName2 = RemoveOnDrop.new<Bytes, Pinned<Dir>>(tmpdir, stagingName, true);
    try {
      // The `n`th new package is staged in it as `<n>`.
      let staging2: Pinned<Dir>;
      try {
        const zBox = stagingName2.name;
        if (zBox === null) unreachable();
        staging2 = tmpdir.openAt(zBoxAsZstr(zBox));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownCachePackError(errorFrom(e.error));
      }
      using staging: Pinned<Dir> = staging2;
      const summary = pinned(UnpackSummary.default());
      const staged = pinned(new Vec<[Bytes, u8]>());
      const stagedBuf = zeros(21);
      const path = pinned(new Buf());
      const previous = pinned(new Buf());
      outer: for (;;) {
        const [header, name] = r.header(path);
        matched: {
          if (header.mode !== 0) throw new ThrownCachePackError(r.refuse("malformed record", name));
          switch (header.kind) {
            case KIND_PACKAGE:
              break matched;
            case KIND_END:
              if (zStrIsEmpty(name) && r.pos === r.len) break outer;
              throw new ThrownCachePackError(r.refuse("trailing bytes after pack", NOTHING));
          }
          throw new ThrownCachePackError(r.refuse("record outside of a package", name));
        }
        const tag = entryTag(name);
        if (tag === null) throw new ThrownCachePackError(r.refuse("invalid cache entry name", name));
        if (orderOfBytes(name, previous.bytes()) <= 0) throw new ThrownCachePackError(r.refuse("packages out of order", name));
        previous.length = 0;
        previous.add(name);
        summary.packages = (summary.packages + 1) >>> 0;
        if (isPackageInCacheAt(cacheDir, name, tag)) {
          summary.alreadyCached = (summary.alreadyCached + 1) >>> 0;
          r.skip(header.size);
        } else {
          unpackPackage(r, staging2.fd, stagedName(stagedBuf, staged.length), name, tag, header.size, summary);
          staged.push([zStrToZbox(name), tag]);
        }
      }
      // The whole pack is verified by now and the cache is untouched.
      if (pm.options.dryRun) {
        summary.created = staged.length;
        return summary.moved();
      }
      const all = staged.all();
      for (let n = 0; n < all.length; n++) {
        const [name, tag] = all[n];
        const from = stagedName(stagedBuf, n);
        let created: boolean;
        try {
          let result: boolean | ThrownSysErrorError;
          try {
            result = renameNoReplace(staging2.fd, from, cacheDir, zBoxAsZstr(name));
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          done: {
            if (result instanceof ThrownSysErrorError) {
              const err = result.error;
              if (err.getErrno() === SystemErrno.ENOENT) {
                let scopeLen: usize;
                try {
                  const index = indexOfCharUsize(zBoxAsBytes(name), ch("/"));
                  if (index === null) throw new ThrownSysErrorError(err);
                  scopeLen = index;
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  throw new ThrownCachePackError(errorFrom(e.error));
                }
                try {
                  sysDirBorrow(cacheDir).makePath(cut(zBoxAsBytes(name), 0, scopeLen));
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  throw new ThrownCachePackError(errorFrom(e.error));
                }
                created = renameNoReplace(staging2.fd, from, cacheDir, zBoxAsZstr(name));
                break done;
              }
            }
            if (result instanceof ThrownSysErrorError) throw result;
            created = result;
          }
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownCachePackError(errorFrom(e.error));
        }
        if (!created) {
          // Only checked now, so that an entry another process published in the meantime is
          // found, and is complete.
          if (isPackageInCacheAt(cacheDir, zBoxAsZstr(name), tag)) summary.alreadyCached = (summary.alreadyCached + 1) >>> 0;
          else summary.incomplete = (summary.incomplete + 1) >>> 0;
          continue;
        }
        summary.created = (summary.created + 1) >>> 0;
        if (tag === TAG_Npm) createIndexLink(cacheDir, zBoxAsZstr(cache.path), zBoxAsZstr(name));
      }
      return summary.moved();
    } finally {
      stagingName2.drop_5();
    }
  } finally {
    r.dropSelf();
  }
  unreachable();
}

function plural(n: u64): string {
  "use inline";
  if (n === 1n) return "";
  return "s";
}

/**
 * `positionals` is `["cache", "pack" | "unpack", ...]`. For `pack`, the lockfile is already
 * loaded.
 */
export function exec(pm: PackageManager, originalCwd: Bytes): never {
  const verb = pm.options.positionals[1];
  const isPack = isText(pm.options.positionals[1], "pack");
  let file: Bytes;
  done: {
    if (pm.options.positionals.length - 2 === 1) {
      const pmFile = pm.options.positionals[2];
      if (pmFile.length !== 0) {
        file = pmFile;
        break done;
      }
    }
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} expected exactly one <file>\n${c.d}usage:${c.r} bun pm cache ${asUtf8(verb)} <file>\n`,
    );
    exit(1);
  }
  // `PackageManager.init` has changed directory since it was typed.
  const spelling = isPack ? convertedSpelling(file, fromPortable) : typedSpelling(originalCwd, file, fromPortable);
  const absFile = pinned(GenericPath.resolve([originalCwd, cowDeref_U8s(spelling)]));
  absFile.copyTrailingSepFrom(file);
  const absFile2 = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => absFile.checkLen(), ThrownNameTooLong);
  if (!!(absFile2 instanceof ThrownNameTooLong)) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} <file> is too long\n`);
    exit(1);
  }
  const quiet = pm.options.logLevel === LogLevel.Silent;
  const dryRun = pm.options.dryRun;
  const timer = timerStart();
  let result2: true | ThrownCachePackError;
  if (isPack) {
    try {
      const summary = pinned(pack(pm, absFile2.asSlice()));
      if (!quiet) {
        const p = dryRun ? "Would pack" : "Packed";
        const p2 = plural(u64(summary.packages));
        const p3 = plural(summary.files);
        const p4 = size(usizeOf(summary.bytes), sizeFormatterOptionsDefault());
        const p5 = file;
        const p6 = fmtDurationOneDecimal(timerRead(timer));
        const { packages: p7, files: p8 } = summary;
        printTintedTo(
          Destination.Stdout,
          c =>
            `${c.green}${p}${c.r} ${p7} package${p2} (${p8} file${p3}, ${displayed(p4)}) into ${c.b}${formatted(f => escapeControlCharsFmt_BStr(p5, f))}${c.r} ${c.d}[${displayed(p6)}]${c.r}\n`,
        );
      }
      if (summary.missing > 0) {
        const p = plural(u64(summary.missing));
        const summaryP = summary.missing;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.yellow}warn${c.r}: skipping ${summaryP} package${p} not in cache (run ${c.b}bun install${c.r} first)\n`,
        );
      }
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownCachePackError)) throw e;
      result2 = e;
    }
  } else {
    try {
      const summary = pinned(unpack(pm, absFile2.asSlice()));
      if (!quiet) {
        const p = dryRun ? "Would unpack" : "Unpacked";
        const p2 = plural(u64(summary.packages));
        const p3 = size(usizeOf(summary.bytes), sizeFormatterOptionsDefault());
        const p4 = fmtDurationOneDecimal(timerRead(timer));
        const { packages: p5, created: p6, alreadyCached: p7 } = summary;
        printTintedTo(
          Destination.Stdout,
          c =>
            `${c.green}${p}${c.r} ${p5} package${p2} (${p6} new, ${p7} already cached, ${displayed(p3)}) ${c.d}[${displayed(p4)}]${c.r}\n`,
        );
      }
      if (summary.incomplete > 0) {
        const p = summary.incomplete === 1 ? "y" : "ies";
        const p2 = summary.incomplete === 1 ? "it" : "them";
        const summaryP = summary.incomplete;
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.yellow}warn${c.r}: ignoring ${summaryP} incomplete cache entr${p}, ${c.b}bun install${c.r} will re-download ${p2}\n`,
        );
      }
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownCachePackError)) throw e;
      result2 = e;
    }
  }
  if (result2 instanceof ThrownCachePackError) {
    const err = result2.error;
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} bun pm cache ${asUtf8(verb)} failed: ${formatted(f => errorFmt(err, f))}\n`,
    );
    exit(1);
  }
  flush();
  exit(0);
}

class ThrownCachePackError {
  constructor(readonly error: CachePackError) {}
}

function viaSysError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownCachePackError(errorFrom(e.error));
  }
}

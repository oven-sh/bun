"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isText, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, orNull, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { maxU64, minU64, usizeOf, usizeOfInt } from "../../rust/integers.ts";
import { type Aim, ToItem, aimed } from "../../rust/pointers.ts";
import { nanoseconds } from "../../rust/system.ts";
import { loadWord, makeOnce, updateWord } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Atomic, Ordered, Relaxed, addressOfBytes, catchUp, int, letters, u64 } from "dough";
import { Loader, loaderFromString } from "../ast/loader.ts";
import {
  type IndexType,
  ItemStatus,
  NOT_FOUND,
  type Result,
  UNASSIGNED,
  indexTypeIndex,
  newIndexType,
  rangeOfSliceInBuffer,
  u8sCopyInto,
  u8ssCopyInto,
} from "../bun-alloc/index.ts";
import { BUN_TMPDIR, TEMP, TMP, TMPDIR } from "../bun-core/env-var.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { STORE_FILE_DESCRIPTORS } from "../bun-core/feature-flags.ts";
import { bufPrintZ } from "../bun-core/fmt.ts";
import { intoRaw } from "../bun-core/global.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { indexOf } from "../bun-core/string/immutable.ts";
import { FD_INVALID, type Fd, FileKind, fdFmt, fdIsValid, getcwd, kindFromMode, newRacyCell } from "../bun-core/util.ts";
import type { StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { dropMaybeOwnedFile } from "../common/members.ts";
import { ThrownSystemTimeError } from "../common/records.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { AccessorDirEntry } from "../glob/glob-walker.ts";
import {
  type BSSMapInner,
  type BSSStringList,
  bssHeapInit,
  bssMapInnerDefault_EntriesOption2048True,
  bssStringListDefault_4096129,
  bssStringListPtrAppend,
  bssStringListPtrAppendLowerCase,
  bssStringListPtrAsInterned,
  bssStringListPtrFromRaw,
  bssStringListPtrPrint,
} from "../model/alloc.ts";
import { allocSliceCopy2, allocSliceFillCopy_U8 } from "../model/alloc/mimalloc-arena.ts";
import { setTopLevelDir, topLevelDir as coreTopLevelDir } from "../model/core.ts";
import { newOnce } from "../model/core/util.ts";
import type { Iter } from "../model/hashbrown/map.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { DirEntry } from "../model/resolver/fs-full.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import { UNIX_EPOCH } from "../model/std/time.ts";
import { borrow as sysDirBorrow } from "../model/sys/dir.ts";
import { borrow as sysFileBorrow } from "../model/sys/file.ts";
import { getrlimit, setrlimit } from "../model/sys/posix.ts";
import { FileSystem as PathsFileSystem, Path, basename, isAbsolute, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { type PoolGuard, pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { INTERNED_EMPTY } from "../ptr/index.ts";
import {
  ErrorKind,
  type ResolverErrorError,
  ThrownResolverErrorError,
  equalsError,
  errorFromSysErrorError,
  errorIntoCore,
  viaError,
  viaSysError,
} from "./error.ts";
import {
  type ByteOrderMark,
  type Entry,
  EntryCache,
  EntryKind,
  type EntryLookup,
  Err,
  FilenameStoreAppender,
  dirEntryAddEntryWithStore,
  dirEntryIsStaleFor,
  entryStoreBacking,
  fsFullFilenameStoreBacking,
  joinDirEntry,
  readFileContents,
  readFileContentsInArena,
} from "./fs.ts";
import { Resolver } from "./resolver.ts";
import { JsonCache } from "./tsconfig-json.ts";
import type { Scanner } from "../runtime/cli/test/scanner.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File, type MaybeOwnedFile, MaybeOwnedFileKind } from "../sys/file.ts";
import {
  CloseOnDrop,
  DIRECTORY,
  type IteratorResult,
  NOCTTY,
  OPEN_FLAGS_READ_ONLY,
  PATH,
  RDONLY,
  RlimitResource,
  getFdPath,
  iterateDir,
  lseek,
  lstat,
  lstatat,
  open,
  openA,
  openFile,
  openFileAbsoluteZ,
  stat,
} from "../sys/index.ts";
import { Mutex, mutexGuardDrop } from "../threading/mutex.ts";

const AT_FIRST: EntriesOption | null = null;

let TEMP_ENTRIES_OPTION_HERE: PerThread<Pinned<LocalKey<EntriesOption | null>> | null> = null;

function TEMP_ENTRIES_OPTION(): Pinned<LocalKey<EntriesOption | null>> {
  return (TEMP_ENTRIES_OPTION_HERE ??= pinned(new LocalKey<EntriesOption | null>(AT_FIRST)));
}

export function getValueOfEntriesOption(entriesOption: EntriesOption): Err {
  switch (entriesOption.kind) {
    case EntriesOptionKind.Err:
      return entriesOption.value;
    default:
      unreachable();
  }
}

export function dirnameStoreInstance(): void {
  "use inline";
}

export function filenameStoreInstance(): void {
  "use inline";
}

export function dirnameStoreAppendSlice(self: true, value: Bytes): Bytes {
  "use inline";
  return bssStringListPtrAppend<4096, 129, Bytes>(fsDirnameStoreBacking(), value, u8sCopyInto);
}

export function filenameStoreAppendSlice(self: true, value: Bytes): Bytes {
  "use inline";
  return bssStringListPtrAppend<8192, 65, Bytes>(fsFullFilenameStoreBacking(), value, u8sCopyInto);
}

export function dirnameStoreAppendParts(self: true, parts: Lasting<Bytes[]>): Bytes {
  "use inline";
  return bssStringListPtrAppend<4096, 129, Lasting<Bytes[]>>(fsDirnameStoreBacking(), parts, u8ssCopyInto);
}

/** Format directly into the store's tail; no intermediate `String`. */
export function dirnameStorePrint(self: true, args: string): Bytes {
  "use inline";
  return bssStringListPtrPrint(fsDirnameStoreBacking(), args);
}

/** `value` with the store's lifetime, if it already points into the store. */
function dirnameStoreAsInterned(self: true, value: Bytes): Bytes | null {
  "use inline";
  return bssStringListPtrAsInterned<4096, 129>(fsDirnameStoreBacking(), value);
}

/** `value` with the store's lifetime, if it already points into the store. */
export function filenameStoreAsInterned(self: true, value: Bytes): Bytes | null {
  "use inline";
  return bssStringListPtrAsInterned<8192, 65>(fsFullFilenameStoreBacking(), value);
}

/**
 * Interns `value` into the never-freed backing store and
 * returns the `'static` copy.
 */
export function dirnameStoreAppend(self: true, value: Bytes): Bytes {
  "use inline";
  return bssStringListPtrAppend<4096, 129, Bytes>(fsDirnameStoreBacking(), value, u8sCopyInto);
}

/**
 * Interns `value` into the never-freed backing store and
 * returns the `'static` copy.
 */
export function filenameStoreAppend(self: true, value: Bytes): Bytes {
  "use inline";
  return bssStringListPtrAppend<8192, 65, Bytes>(fsFullFilenameStoreBacking(), value, u8sCopyInto);
}

/**
 * Like `append`, but ASCII-lowercases `value` while copying
 * it into the store.
 */
export function dirnameStoreAppendLowerCase(self: true, value: Bytes): Bytes {
  "use inline";
  return bssStringListPtrAppendLowerCase(fsDirnameStoreBacking(), value);
}

/**
 * Process-global filesystem facade for the resolver. Wraps the real-FS
 * backend and the dirname/filename interning stores.
 */
export class FileSystem implements Value {
  constructor(
    readonly fs: Inline<Pinned<RealFS>>,
    readonly dirnameStore: true,
    readonly filenameStore: true,
  ) {}

  /**
   * Generates a unique NUL-terminated temp filename into `buf` from
   * `extname`, `hash`, a per-process counter, and the current time.
   */
  static tmpname(extname: Bytes, buf: Bytes, hash: u64): Bytes {
    // bun_core has no `time` module yet; use std directly.
    const wide = new Wide(0n, 0n);
    let nanos: Wide;
    try {
      const falseNanoseconds = nanoseconds(false);
      if (!(falseNanoseconds >= UNIX_EPOCH)) throw new ThrownSystemTimeError(true);
      nanos = new Wide(falseNanoseconds - UNIX_EPOCH, 0n);
    } catch (e) {
      if (!(e instanceof ThrownSystemTimeError)) throw e;
      nanos = wide;
    }
    const hexValue: u64 = hash ^ nanos.low;
    const given = 1;
    const old = int(updateWord(TMPNAME_ID_NUMBER, it => u64((int(it & 4294967295n) + given) >>> 0)) & 4294967295n);
    const printZ = bufPrintZ(buf, `.${hexValue.toString(16)}-${old.toString(16).toUpperCase()}.${asUtf8(extname)}`);
    if (printZ === null) throw new ThrownResolverErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENOSPC });
    return printZ;
  }

  /** Only for `RealFS.entries`, whose methods take `&mut self`; otherwise use `get`. */
  static instance(): Pinned<FileSystem> {
    return INSTANCE.value!;
  }

  /**
   * Shared-ref accessor for the process-lifetime singleton. Prefer this
   * over `instance` for read-only access (e.g. `top_level_dir`,
   * `dirnameStore`): the resolver runs on a thread pool and a `&'static`
   * is the only sound shape for concurrent readers.
   *
   * # Panics (debug)
   * If `init()` has not been called yet.
   */
  static get(): Pinned<FileSystem> {
    return INSTANCE.value!;
  }

  /**
   * First call writes the
   * global `INSTANCE`; subsequent calls return it untouched. Delegates
   * `Implementation` construction to `RealFS.init` so the process
   * RLIMIT_NOFILE is raised and `fileLimit`/`file_quota` carry the
   * real fd budget — `needToCloseFiles` depends on that to enable
   * directory-fd caching.
   */
  static init(topLevelDir: Bytes | null): Pinned<FileSystem> | null {
    return FileSystem.initWithForce(topLevelDir);
  }

  /**
   * When `FORCE`, re-seeds
   * the singleton even if already loaded — used by the router test
   * harness which `chdir`s between fixtures and needs a fresh
   * `top_level_dir`.
   */
  static initWithForce(topLevelDir: Bytes | null): Pinned<FileSystem> | null {
    if (Ordered.load(INSTANCE_LOADED, 0) && !false) return INSTANCE.value;
    let cwd: Bytes;
    if (topLevelDir !== null) {
      // intern into the process-lifetime `DirnameStore` so
      // callers may pass a borrowed path without leaking it themselves
      // (the singleton outlives every caller).
      dirnameStoreInstance();
      cwd = dirnameStoreAppendSlice(true, topLevelDir);
    } else {
      const buf = pinned(pathBufferPoolGet());
      try {
        dirnameStoreInstance();
        cwd = dirnameStoreAppendSlice(
          true,
          viaError(() => getcwd(buf.buf)),
        );
      } finally {
        buf.drop();
      }
    }
    // Seed the lower-tier `FileSystem` singleton with the
    // same cwd. In debug builds `Path.fromTopLevelDir` needs `bun_paths::fs::FileSystem::
    // instance()` (a strict `OnceLock` — panics if unset), and the
    // doc-comment on that `init` names this as the intended seeding
    // point. This keeps both halves in lockstep.
    // The call is a no-op on subsequent inits (`OnceLock::set` returns
    // `Err`). `cwd` is passed as raw bytes — POSIX paths are not
    // guaranteed UTF-8, and the lower tier stores/serves bytes.
    PathsFileSystem.init(cwd);
    setTopLevelDir(cwd);
    const init = pinned(RealFS.init());
    dirnameStoreInstance();
    filenameStoreInstance();
    INSTANCE.value = new FileSystem(init.moved(), true, true);
    Relaxed.store(INSTANCE_LOADED, 0, true);
    // Spec `Implementation.init` calls `DirEntry.EntryStore.init`;
    // touch the singleton so it's initialized before any resolver
    // worker hits it.
    entryStoreBacking();
    return INSTANCE.value;
  }

  /**
   * Records `_fd` as the highest file descriptor seen so far
   * (POSIX-only; no-op on Windows).
   */
  static setMaxFd(fd: i32): void {
    "use inline";
    if (!STORE_FILE_DESCRIPTORS) return;
    const old = (int(updateWord(MAX_FD, it => u64(Math.max((int(it & 4294967295n) << 0) >> 0, fd) >>> 0)) & 4294967295n) << 0) >> 0;
  }

  /** Highest fd seen via `setMaxFd`. */
  static maxFd(): i32 {
    "use inline";
    return (int(loadWord(MAX_FD) & 4294967295n) << 0) >> 0;
  }

  /** Returns the process cwd. `process.chdir()` on any thread replaces it. */
  topLevelDir(this: Pinned<FileSystem>): Bytes {
    return coreTopLevelDir();
  }

  /**
   * `dir` must be `'static` and never written again (interned in
   * `DirnameStore` or a process-lifetime buffer like `cwdBuf`).
   */
  setTopLevelDir(this: Pinned<FileSystem>, dir: Bytes): void {
    setTopLevelDir(dir);
  }

  /**
   * `top_level_dir` with any trailing separator stripped (root `/` is
   * left intact).
   */
  topLevelDirWithoutTrailingSlash(this: Pinned<FileSystem>): Bytes {
    return withoutTrailingSep(this.topLevelDir());
  }

  /**
   * `BUN_TMPDIR` or the
   * platform fallback. Process-static once-computed.
   */
  static getDefaultTempDir(): Bytes {
    return RealFS.getDefaultTempDir();
  }

  /**
   * Returns the cached
   * `*EntriesOption` slot owned by the resolver's BSSMap singleton
   * (process-lifetime).
   */
  readDirectory(this: Pinned<FileSystem>, dir: Bytes, generation: u16, storeFd: boolean): EntriesOption {
    return this.fs.readDirectory(dir, null, generation, storeFd);
  }
}

const INSTANCE: Gc<Ref<Pinned<FileSystem> | null>> = new Ref<Pinned<FileSystem> | null>(newRacyCell<Pinned<FileSystem> | null>(null));

const INSTANCE_LOADED: Lasting<boolean[]> = only<boolean>(false);

const MAX_FD = new Atomic(u64(0 >>> 0));

const TMPNAME_ID_NUMBER = new Atomic(u64(0));

/**
 * `value` with the stores' lifetime, if it already points into the
 * process-lifetime `DirnameStore` or `FilenameStore`. Only their fixed
 * backing buffers are checked; a path that spilled into an overflow
 * allocation reads as not interned.
 */
export function asInternedPath(value: Bytes): Bytes | null {
  "use inline";
  dirnameStoreInstance();
  const interned = dirnameStoreAsInterned(true, value);
  if (interned !== null) return interned;
  filenameStoreInstance();
  return filenameStoreAsInterned(true, value);
}

/**
 * Intern a `Path.namespace` for `dupe_alloc`. The common `file`/empty
 * namespace is a static literal (no allocation); anything else is interned
 * into the process-lifetime `FilenameStore`.
 */
function dupeNamespace(namespace: Bytes): Bytes {
  "use inline";
  if (namespace.length === 0 || isText(namespace, "file")) return letters("file");
  filenameStoreInstance();
  return filenameStoreAppendSlice(true, namespace);
}

/**
 * Interns `text`/`pretty` into the
 * process-static `FilenameStore`, or copies them into `alloc`.
 *
 * Short-circuit: if `text` (and, where relevant,
 * `pretty`) already points into a process-lifetime store
 * (`FilenameStore` or `DirnameStore`), the slices are already `'static`
 * and we return the path unchanged instead of appending a duplicate.
 * Skipping this check makes the append-only `FilenameStore` grow without
 * bound across repeated in-process `Bun.build()` calls, eventually
 * tripping the overflow-block cap (index-out-of-bounds panic).
 */
function pathDupeAlloc(self: Pinned<Path>): Path {
  if (addressOfBytes(self.text) === addressOfBytes(self.pretty) && self.text.length === self.pretty.length) {
    const text = asInternedPath(self.text);
    if (text !== null) {
      const ns = self.namespace;
      const namespace = ns.length === 0 ? NOTHING : isText(ns, "file") ? letters("file") : (asInternedPath(ns) ?? allocSliceCopy2(ns));
      return new Path(/* pretty */ text, text, namespace, self.isDisabled, self.isSymlink);
    }
    // `Path.init` sets `pretty == text`, matching the aliased input.
    filenameStoreInstance();
    const text2 = filenameStoreAppendSlice(true, self.text);
    const newPath = pinned(Path.init(text2));
    newPath.namespace = dupeNamespace(self.namespace);
    newPath.isSymlink = self.isSymlink;
    newPath.isDisabled = self.isDisabled;
    return newPath.copy();
  }
  if (self.pretty.length === 0) {
    const text = asInternedPath(self.text);
    if (text !== null) {
      const ns = self.namespace;
      const namespace = ns.length === 0 ? NOTHING : isText(ns, "file") ? letters("file") : (asInternedPath(ns) ?? allocSliceCopy2(ns));
      return new Path(/* pretty */ NOTHING, text, namespace, self.isDisabled, self.isSymlink);
    }
    filenameStoreInstance();
    const text2 = filenameStoreAppendSlice(true, self.text);
    const newPath = pinned(Path.init(text2));
    newPath.pretty = NOTHING;
    newPath.namespace = dupeNamespace(self.namespace);
    newPath.isSymlink = self.isSymlink;
    newPath.isDisabled = self.isDisabled;
    return newPath.copy();
  }
  const range = rangeOfSliceInBuffer(self.pretty, self.text);
  if (range !== null) {
    const [offset, len] = range;
    // `pretty` is a sub-slice of `text`.
    const text = asInternedPath(self.text);
    if (text !== null) {
      const pretty = text.subarray(offset, offset + len);
      const ns = self.namespace;
      const namespace = ns.length === 0 ? NOTHING : isText(ns, "file") ? letters("file") : (asInternedPath(ns) ?? allocSliceCopy2(ns));
      return new Path(pretty, text, namespace, self.isDisabled, self.isSymlink);
    }
    filenameStoreInstance();
    const text2 = filenameStoreAppendSlice(true, self.text);
    const newPath = pinned(Path.init(text2));
    newPath.pretty = text2.subarray(offset, offset + len);
    newPath.namespace = dupeNamespace(self.namespace);
    newPath.isSymlink = self.isSymlink;
    newPath.isDisabled = self.isDisabled;
    return newPath.copy();
  }
  const text = asInternedPath(self.text);
  const pretty = asInternedPath(self.pretty);
  if (text !== null && pretty !== null) {
    const ns = self.namespace;
    const namespace = ns.length === 0 ? NOTHING : isText(ns, "file") ? letters("file") : (asInternedPath(ns) ?? allocSliceCopy2(ns));
    return new Path(pretty, text, namespace, self.isDisabled, self.isSymlink);
  }
  const offset = indexOf(self.text, self.pretty);
  if (offset === null) {
    const internedPath = asInternedPath(self.text);
    let bytes: Bytes;
    if (internedPath !== null) {
      bytes = internedPath;
    } else {
      const s = self.text;
      const buf = allocSliceFillCopy_U8(s.length + 1, 0);
      buf.set(s);
      bytes = buf.subarray(0, s.length);
    }
    const p = pinned(Path.init(bytes));
    const s = self.pretty;
    const buf = allocSliceFillCopy_U8(s.length + 1, 0);
    buf.set(s);
    p.pretty = buf.subarray(0, s.length);
    const ns = self.namespace;
    let namespace: Bytes;
    if (ns.length === 0 || isText(ns, "file")) {
      namespace = letters("file");
    } else {
      const internedPath = asInternedPath(ns);
      if (internedPath !== null) {
        namespace = internedPath;
      } else {
        // Disjoint `text`/`pretty`: a file outside `top_level_dir`
        // (`pretty` starts with `../`) or a plugin module in a
        // non-`file` namespace (`pretty` is `<ns>:<text>`). `pretty` is
        // recomputed every build, and so are `text`/`namespace` unless
        // the resolver already interned them, so they go in the
        // per-build arena rather than growing the append-only stores
        // on every `Bun.build()`. Holders that outlive the bundle (the
        // file watcher) copy.
        const buf2 = allocSliceFillCopy_U8(ns.length + 1, 0);
        buf2.set(ns);
        namespace = buf2.subarray(0, ns.length);
      }
    }
    p.namespace = namespace;
    p.isSymlink = self.isSymlink;
    p.isDisabled = self.isDisabled;
    return p.copy();
  }
  // `text` contains `pretty`; re-slice the interned copy.
  const text2 = asInternedPath(self.text);
  let newPath: Pinned<Path>;
  let text3: Bytes;
  if (text2 !== null) {
    text3 = text2;
  } else {
    filenameStoreInstance();
    text3 = filenameStoreAppendSlice(true, self.text);
  }
  const p = pinned(Path.init(text3));
  p.pretty = text3.subarray(offset, offset + self.pretty.length);
  newPath = p.copy();
  newPath.namespace = dupeNamespace(self.namespace);
  newPath.isSymlink = self.isSymlink;
  newPath.isDisabled = self.isDisabled;
  return newPath.copy();
}

export function pathDupeAllocFixPretty(self: Pinned<Path>): Path {
  "use inline";
  // If `pretty` contains no backslashes it is already POSIX-style.
  // Short-circuiting preserves the `pretty.ptr == text.ptr` aliasing
  // optimisation inside `dupe_alloc` and avoids a fresh FilenameStore alloc.
  // The posix-normalized
  // display path goes into the per-build arena, not the
  // process-lifetime `FilenameStore` (it is recomputed each build).
  return pathDupeAlloc(self);
}

export function pathLoader(self: Pinned<Path>, loaders: Pinned<StringArrayHashMap<Loader>>): Loader | null {
  if (self.isDataUrl()) return Loader.Dataurl;
  const name = self.getName();
  const ext = name.ext;
  const result = loaders.get(ext) ?? loaderFromString(ext);
  if (result === null || result === Loader.Json) {
    const str = name.filename;
    if (isText(str, "package.json") || isText(str, "bun.lock")) return Loader.Jsonc;
    if (endsWithText(str, ".jsonc")) return Loader.Jsonc;
    if (startsWithText(str, "tsconfig.") || startsWithText(str, "jsconfig.")) {
      if (endsWithText(str, ".json")) return Loader.Jsonc;
    }
  }
  return result;
}

function tempEntriesOptionWrite(value: EntriesOption): EntriesOption {
  "use inline";
  const localkey = TEMP_ENTRIES_OPTION();
  localkey.value = value;
  return localkey.value;
}

export const enum EntriesOptionKind {
  Entries,
  Err,
}
export type EntriesOption =
  | { readonly kind: EntriesOptionKind.Entries; readonly value: Pinned<DirEntry> }
  | { readonly kind: EntriesOptionKind.Err; readonly value: Err };

/** The listing, or the error that reading the directory gave. */
export function entriesOptionTryEntries(self: EntriesOption): Pinned<DirEntry> {
  "use inline";
  if (self.kind === EntriesOptionKind.Entries) return self.value;
  const err = self.value;
  throw new ThrownResolverErrorError(err.canonicalError);
}

export function entriesOptionAsEntries(self: EntriesOption): Pinned<DirEntry> | null {
  "use inline";
  if (self.kind === EntriesOptionKind.Entries) return self.value;
  return null;
}

/**
 * Probe the cached listing for `query` and return the lookup plus the
 * listing fd, in one `entriesMutex` critical section. A
 * stale-generation re-read rewrites the slot's `DirEntry` (and frees
 * the old map's buckets) in place under that lock, so the map must
 * not be walked after unlock; the returned entry is
 * EntryStore-owned and stays valid. The caller must NOT already hold
 * `entriesMutex` (it is non-recursive).
 */
export function entriesOptionLookup(self: EntriesOption, query: Bytes): [EntryLookup | null, Fd] {
  const lock = FileSystem.get().fs.entriesMutex.lockGuard();
  try {
    if (self.kind === EntriesOptionKind.Entries) {
      const entries = self.value;
      return [entries.get(query), entries.fd];
    }
    return [null, FD_INVALID];
  } finally {
    mutexGuardDrop(lock);
  }
}

/**
 * Listing dir snapshot under `entriesMutex` (watch
 * registration); `null` when the slot holds a read error.
 */
export function entriesOptionDir(self: EntriesOption): Bytes | null {
  const lock = FileSystem.get().fs.entriesMutex.lockGuard();
  try {
    if (self.kind === EntriesOptionKind.Entries) return self.value.dir;
    return null;
  } finally {
    mutexGuardDrop(lock);
  }
}

/**
 * Module-private: only `RealFS.init` may construct the singleton handle.
 * Widening this to `pub` re-opens the aliased-`&mut` hazard described on
 * the struct.
 */
function newEntriesMap(): void {
  "use inline";
}

export function entriesMapInner(self: true): Pinned<BSSMapInner<EntriesOption>> {
  "use inline";
  return entriesOptionMap()!;
}

export function entriesMapGetOrPut(self: true, key: Bytes): Result {
  "use inline";
  return entriesMapInner(true).getOrPut(key);
}

export function entriesMapPut(entriesMap: true, result: Ref<Result>, value: EntriesOption): Aim<EntriesOption> | null {
  // `BSSMapInner.put` mutates `result.index` to record placement; callers
  // (e.g. `dirInfoCachedMaybeLog`) re-read `result.index` post-`put`, so the
  // mutation must be visible — pass through directly.
  const self = entriesMapInner(true);
  if (result.value.index === NOT_FOUND || result.value.index === UNASSIGNED) {
    result.value = result.value.withIndex(newIndexType(self.values.length, false));
    self.values.push(value);
  } else {
    const at = indexTypeIndex(result.value.index);
    self.values.room[at] = value;
  }
  self.set(result.value.hash, result.value.index);
  const at = indexTypeIndex(result.value.index);
  return new ToItem<EntriesOption>(self.values, at);
}

export function entriesMapMarkNotFound(self: true, result: Result): void {
  "use inline";
  entriesMapInner(true).markNotFound(result);
}

function entriesMapRemove(self: true, key: Bytes): boolean {
  "use inline";
  return entriesMapInner(true).remove(key);
}

/**
 * Real-filesystem backend: directory-entry cache plus fd-limit
 * bookkeeping.
 */
export class RealFS implements Value {
  constructor(
    readonly entriesMutex: Inline<Pinned<Mutex>>,
    /**
     * Port of `entries: *EntriesOption.Map`. The resolver body addresses
     * this directly (`rfs.entries.getOrPut(..)`); modeled as the wrapper
     * `EntriesMap` (bun_alloc has no BSSMap equivalent).
     */
    readonly entries: true,
    readonly fileLimit: usize,
  ) {}

  moved(): RealFS {
    return new RealFS(this.entriesMutex.moved(), this.entries, this.fileLimit);
  }

  /**
   * Raise RLIMIT_NOFILE and
   * record the resulting fd budget so `needToCloseFiles` can decide
   * whether to cache directory fds.
   */
  static init(): RealFS {
    "use inline";
    const fileLimit = RealFS.adjustUlimit();
    newEntriesMap();
    return new RealFS(Mutex.default2().moved(), true, fileLimit);
  }

  /**
   * Port of `RealFS.adjustUlimit` — always try to max out how many
   * files we can keep open. Returns 0 when the limit cannot be read:
   * `needToCloseFiles` is then always true and no fd stays cached.
   * `--watch`/`--hot` register an imported module through its cached
   * fd, so they then only see the entry point.
   */
  static adjustUlimit(): usize {
    // Node ignores a failed getrlimit(RLIMIT_NOFILE) too (`PlatformInit`).
    const result = caught(() => getrlimit(RlimitResource.NOFILE), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) return 0;
    let lim = result;
    // Cap at 1<<20 to match Node.js. On macOS the hard limit defaults to
    // RLIM_INFINITY; raising soft anywhere near INT_MAX breaks child processes
    // that read the limit into an int.
    // musl has extremely low defaults, so ensure at least 163840 there.
    const max = lim.max;
    const target = minU64(max, 0x100000n);
    if (lim.cur < target) {
      let raised = lim;
      raised = raised.withCur(target);
      // Don't lower the hard limit (Node only touches rlim_cur). The @max
      // is for the musl branch above, which may raise past the current hard.
      raised = raised.withMax(maxU64(lim.max, target));
      let result: true | ThrownSysErrorError;
      try {
        setrlimit(RlimitResource.NOFILE, raised);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError)) lim = lim.withCur(raised.cur);
    }
    return usizeOf(lim.cur);
  }

  /** `open(path, O_DIRECTORY)`. */
  openDir(this: Pinned<RealFS>, unsafeDirString: Bytes): Fd {
    // NtCreateFile with FILE_DIRECTORY_FILE/FILE_LIST_DIRECTORY so
    // the resulting handle is iterable for `readdir`.
    // `open(path, O_DIRECTORY)`; route through
    // `openA` for the NUL-termination handling.
    return viaSysError(() => openA(unsafeDirString, DIRECTORY, 0));
  }

  /**
   * Iterate `handle` and populate a
   * fresh `DirEntry` (re-using `prevMap` Entry slots where the name matches).
   */
  readdir(
    this: Pinned<RealFS>,
    prevMap: Pinned<StringHashMap<Pinned<Entry>, Vec<Pinned<Entry>>, typeof OfBytes3>> | null,
    dir_: Bytes,
    generation: u16,
    handle: Pinned<Dir>,
    iterator: Pinned<Scanner>,
  ): DirEntry {
    const iter = pinned(iterateDir(handle.fd));
    const dir = pinned(DirEntry.init(dir_, generation));
    const filenameStore = pinned(FilenameStoreAppender.new());
    for (;;) {
      const via$resolverErrorErrorFromSysErrorError$ThrownSysErrorError2: Pinned<IteratorResult> | null = viaSysError(() => iter.next());
      if (via$resolverErrorErrorFromSysErrorError$ThrownSysErrorError2 === null) break;
      const entry_ = via$resolverErrorErrorFromSysErrorError$ThrownSysErrorError2;
      // debug("readdir entry {}", BStr::new(entry_.name.slice()));
      const entry = dirEntryAddEntryWithStore(dir, prevMap, entry_, filenameStore);
      if (entry !== null) iterator.next(this, entry);
    }
    // debug("readdir({}, {}) = {}", handle, dir_, dir.data.count());
    return dir.moved();
  }

  /**
   * Iterate `handle` and populate a
   * fresh `DirEntry` (re-using `prevMap` Entry slots where the name matches).
   */
  readdir_2(
    this: Pinned<RealFS>,
    prevMap: Pinned<StringHashMap<Pinned<Entry>, Vec<Pinned<Entry>>, typeof OfBytes3>> | null,
    dir_: Bytes,
    generation: u16,
    handle: Pinned<Dir>,
    iterator: true,
  ): DirEntry {
    const iter = pinned(iterateDir(handle.fd));
    const dir = pinned(DirEntry.init(dir_, generation));
    const filenameStore = pinned(FilenameStoreAppender.new());
    for (;;) {
      const via$resolverErrorErrorFromSysErrorError$ThrownSysErrorError2: Pinned<IteratorResult> | null = viaSysError(() => iter.next());
      if (via$resolverErrorErrorFromSysErrorError$ThrownSysErrorError2 === null) break;
      const entry_ = via$resolverErrorErrorFromSysErrorError$ThrownSysErrorError2;
      // debug("readdir entry {}", BStr::new(entry_.name.slice()));
      const entry = dirEntryAddEntryWithStore(dir, prevMap, entry_, filenameStore);
    }
    // debug("readdir({}, {}) = {}", handle, dir_, dir.data.count());
    return dir.moved();
  }

  /**
   * Cache (or threadlocal-
   * stash) an `EntriesOption.Err` for `dir` and hand back its address.
   */
  readDirectoryError(this: Pinned<RealFS>, dir: Bytes, err: ResolverErrorError): EntriesOption {
    let getOrPutResult = entriesMapGetOrPut(true, dir);
    if (equalsError(err, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT })) {
      entriesMapMarkNotFound(true, getOrPutResult);
      return tempEntriesOptionWrite({ kind: EntriesOptionKind.Err, value: new Err(err, err) });
    }
    const ref = new Ref<Result>(getOrPutResult);
    let given: Aim<EntriesOption> | null;
    try {
      given = entriesMapPut(true, ref, { kind: EntriesOptionKind.Err, value: new Err(err, err) });
    } finally {
      getOrPutResult = ref.value;
    }
    return aimed<EntriesOption>(given!);
  }

  /** A missing directory's `Err` is this thread's scratch slot; read it before the next call. */
  readDirectory(this: Pinned<RealFS>, dir_: Bytes, handle_: Fd | null, generation: u16, storeFd: boolean): EntriesOption {
    return this.readDirectoryWithIterator_2(dir_, handle_, generation, storeFd, true);
  }

  readDirectoryWithIterator(
    this: Pinned<RealFS>,
    dirMaybeTrailSlash: Bytes,
    maybeHandle: Fd | null,
    generation: u16,
    storeFd: boolean,
    iterator: Pinned<Scanner>,
  ): EntriesOption {
    const dir = withoutTrailingSep(dirMaybeTrailSlash);
    Resolver.assertValidCacheKey(dir);
    const unlockGuard = this.entriesMutex.lockGuard();
    try {
      let inPlace: Pinned<DirEntry> | null | undefined = undefined;
      let cacheResult = entriesMapGetOrPut(true, dir);
      if (cacheResult.hasCheckedIfExists()) {
        const index = cacheResult.index;
        const self = entriesMapInner(true);
        let entriesOption: Aim<EntriesOption> | null;
        if (index === NOT_FOUND || index === UNASSIGNED) {
          entriesOption = null;
        } else {
          const at = indexTypeIndex(index);
          entriesOption = new ToItem<EntriesOption>(self.values, at);
        }
        if (entriesOption !== null) {
          const cachedResult = entriesOption as Aim<EntriesOption>;
          // erase to raw immediately so the early-return reborrow
          // doesn't conflict with the `&mut this.entries` borrow above.
          const e = aimed<EntriesOption>(cachedResult);
          if (e.kind === EntriesOptionKind.Entries && dirEntryIsStaleFor(e.value, generation)) inPlace = e.value;
          else return aimed<EntriesOption>(cachedResult);
        } else if (cacheResult.status === ItemStatus.NotFound && generation === 0) {
          return tempEntriesOptionWrite({
            kind: EntriesOptionKind.Err,
            value: new Err({ kind: ErrorKind.Sys, value: SystemErrno.ENOENT }, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT }),
          });
        }
      }
      const hadHandle = maybeHandle !== null;
      let opened: Pinned<Dir> | null = null;
      let openedLives = true;
      try {
        let handle: Pinned<Dir>;
        if (maybeHandle !== null) {
          handle = sysDirBorrow(maybeHandle);
        } else {
          const result = caught(() => this.openDir(dir), ThrownResolverErrorError);
          if (!(result instanceof ThrownResolverErrorError)) {
            const fd = result as i32;
            opened = Dir.fromFd(fd);
            handle = opened!;
          } else {
            const err = result.error;
            return this.readDirectoryError(dir, err);
          }
        }
        // if we get this far, it's a real directory, so we can just store the dir name.
        // An in-place refresh always keeps the slot's existing interned name: callers
        // spell the same directory with and without a trailing slash, and rewriting
        // `dir` to the other spelling races every unlocked `Entry.dir()` reader.
        const existing: Pinned<DirEntry> | null | undefined = inPlace;
        let dir2: Bytes;
        if (existing !== undefined) {
          dir2 = existing.dir;
        } else if (!hadHandle) {
          // Intern into DirnameStore so the cache entry never dangles —
          // `appendSlice` is a bump-pointer copy, cost is bounded.
          dirnameStoreInstance();
          dir2 = dirnameStoreAppendSlice(true, dirMaybeTrailSlash);
        } else {
          dirnameStoreInstance();
          dir2 = dirnameStoreAppendSlice(true, dir);
        }
        // Cache miss: read the directory entries
        const p2: Pinned<DirEntry> | null | undefined = inPlace;
        const prev = p2 !== undefined ? p2.filled().data : null;
        let entries: Pinned<DirEntry> | ThrownResolverErrorError;
        try {
          entries = this.readdir(prev, dir2, generation, handle, iterator);
        } catch (e) {
          if (!(e instanceof ThrownResolverErrorError)) throw e;
          entries = e;
        }
        if (entries instanceof ThrownResolverErrorError) {
          const err = entries.error;
          const existing: Pinned<DirEntry> | null | undefined = inPlace;
          if (existing !== undefined) existing.filled().data.inner.clear();
          return this.readDirectoryError(dir2, err);
        }
        // `EntriesOption.Entries` here holds an unbounded `&mut DirEntry` (raw, BSSMap-stored
        // pointer), so a fresh slot is a leaked `Box<DirEntry>` whose lifetime is the
        // `entriesOptionMap()` singleton (process-static).
        const p: Pinned<DirEntry> | null | undefined = inPlace;
        const entriesPtr: Pinned<DirEntry> | null = p !== undefined ? p : intoRaw<Pinned<DirEntry>>(DirEntry.init(dir2, generation));
        const original: Pinned<DirEntry> | null | undefined = inPlace;
        if (original !== undefined) original!.filled().data.inner.clear();
        openedLives = false;
        const dir3 = opened;
        let dir4: Pinned<Dir> | null;
        if (dir3 !== null) {
          if (storeFd && !this.needToCloseFiles()) {
            dir4 = dir3;
          } else {
            dir3.drop();
            dir4 = null;
          }
        } else {
          dir4 = null;
        }
        if (dir4 !== null) {
          const opened = dir4 as Pinned<Dir>;
          entries.fd = opened.intoRaw();
          FileSystem.setMaxFd(entries.fd);
        }
        entriesPtr!.become(entries);
        const entriesOption: EntriesOption = { kind: EntriesOptionKind.Entries, value: entriesPtr! };
        const ref = new Ref<Result>(cacheResult);
        let given: Aim<EntriesOption> | null;
        try {
          given = entriesMapPut(true, ref, entriesOption);
        } finally {
          cacheResult = ref.value;
        }
        return aimed<EntriesOption>(given!);
      } finally {
        if (openedLives) {
          if (opened !== null) opened.drop();
        }
      }
    } finally {
      mutexGuardDrop(unlockGuard);
    }
  }

  readDirectoryWithIterator_2(
    this: Pinned<RealFS>,
    dirMaybeTrailSlash: Bytes,
    maybeHandle: Fd | null,
    generation: u16,
    storeFd: boolean,
    iterator: true,
  ): EntriesOption {
    const dir = withoutTrailingSep(dirMaybeTrailSlash);
    Resolver.assertValidCacheKey(dir);
    const unlockGuard = this.entriesMutex.lockGuard();
    try {
      let inPlace: Pinned<DirEntry> | null | undefined = undefined;
      let cacheResult = entriesMapGetOrPut(true, dir);
      if (cacheResult.hasCheckedIfExists()) {
        const index = cacheResult.index;
        const self = entriesMapInner(true);
        let entriesOption: Aim<EntriesOption> | null;
        if (index === NOT_FOUND || index === UNASSIGNED) {
          entriesOption = null;
        } else {
          const at = indexTypeIndex(index);
          entriesOption = new ToItem<EntriesOption>(self.values, at);
        }
        if (entriesOption !== null) {
          const cachedResult = entriesOption as Aim<EntriesOption>;
          // erase to raw immediately so the early-return reborrow
          // doesn't conflict with the `&mut this.entries` borrow above.
          const e = aimed<EntriesOption>(cachedResult);
          if (e.kind === EntriesOptionKind.Entries && dirEntryIsStaleFor(e.value, generation)) inPlace = e.value;
          else return aimed<EntriesOption>(cachedResult);
        } else if (cacheResult.status === ItemStatus.NotFound && generation === 0) {
          return tempEntriesOptionWrite({
            kind: EntriesOptionKind.Err,
            value: new Err({ kind: ErrorKind.Sys, value: SystemErrno.ENOENT }, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT }),
          });
        }
      }
      const hadHandle = maybeHandle !== null;
      let opened: Pinned<Dir> | null = null;
      let openedLives = true;
      try {
        let handle: Pinned<Dir>;
        if (maybeHandle !== null) {
          handle = sysDirBorrow(maybeHandle);
        } else {
          const result = caught(() => this.openDir(dir), ThrownResolverErrorError);
          if (!(result instanceof ThrownResolverErrorError)) {
            const fd = result as i32;
            opened = Dir.fromFd(fd);
            handle = opened!;
          } else {
            const err = result.error;
            return this.readDirectoryError(dir, err);
          }
        }
        // if we get this far, it's a real directory, so we can just store the dir name.
        // An in-place refresh always keeps the slot's existing interned name: callers
        // spell the same directory with and without a trailing slash, and rewriting
        // `dir` to the other spelling races every unlocked `Entry.dir()` reader.
        const existing: Pinned<DirEntry> | null | undefined = inPlace;
        let dir2: Bytes;
        if (existing !== undefined) {
          dir2 = existing.dir;
        } else if (!hadHandle) {
          // Intern into DirnameStore so the cache entry never dangles —
          // `appendSlice` is a bump-pointer copy, cost is bounded.
          dirnameStoreInstance();
          dir2 = dirnameStoreAppendSlice(true, dirMaybeTrailSlash);
        } else {
          dirnameStoreInstance();
          dir2 = dirnameStoreAppendSlice(true, dir);
        }
        // Cache miss: read the directory entries
        const p2: Pinned<DirEntry> | null | undefined = inPlace;
        const prev = p2 !== undefined ? p2.filled().data : null;
        let entries: Pinned<DirEntry> | ThrownResolverErrorError;
        try {
          entries = this.readdir_2(prev, dir2, generation, handle, true);
        } catch (e) {
          if (!(e instanceof ThrownResolverErrorError)) throw e;
          entries = e;
        }
        if (entries instanceof ThrownResolverErrorError) {
          const err = entries.error;
          const existing: Pinned<DirEntry> | null | undefined = inPlace;
          if (existing !== undefined) existing.filled().data.inner.clear();
          return this.readDirectoryError(dir2, err);
        }
        // `EntriesOption.Entries` here holds an unbounded `&mut DirEntry` (raw, BSSMap-stored
        // pointer), so a fresh slot is a leaked `Box<DirEntry>` whose lifetime is the
        // `entriesOptionMap()` singleton (process-static).
        const p: Pinned<DirEntry> | null | undefined = inPlace;
        const entriesPtr: Pinned<DirEntry> | null = p !== undefined ? p : intoRaw<Pinned<DirEntry>>(DirEntry.init(dir2, generation));
        const original: Pinned<DirEntry> | null | undefined = inPlace;
        if (original !== undefined) original!.filled().data.inner.clear();
        openedLives = false;
        const dir3 = opened;
        let dir4: Pinned<Dir> | null;
        if (dir3 !== null) {
          if (storeFd && !this.needToCloseFiles()) {
            dir4 = dir3;
          } else {
            dir3.drop();
            dir4 = null;
          }
        } else {
          dir4 = null;
        }
        if (dir4 !== null) {
          const opened = dir4 as Pinned<Dir>;
          entries.fd = opened.intoRaw();
          FileSystem.setMaxFd(entries.fd);
        }
        entriesPtr!.become(entries);
        const entriesOption: EntriesOption = { kind: EntriesOptionKind.Entries, value: entriesPtr! };
        const ref = new Ref<Result>(cacheResult);
        let given: Aim<EntriesOption> | null;
        try {
          given = entriesMapPut(true, ref, entriesOption);
        } finally {
          cacheResult = ref.value;
        }
        return aimed<EntriesOption>(given!);
      } finally {
        if (openedLives) {
          if (opened !== null) opened.drop();
        }
      }
    } finally {
      mutexGuardDrop(unlockGuard);
    }
  }

  /**
   * Evicts `filePath` from the directory-entry cache; returns whether
   * an entry was removed.
   */
  bustEntriesCache(this: Pinned<RealFS>, filePath: Bytes): boolean {
    // `entries` is the process-global
    // BSSMap singleton and `remove` mutates it; callers (transpiler /
    // hot-reloader / VM) reach this without `RESOLVER_MUTEX`, so take
    // `entriesMutex` to satisfy `EntriesMap::inner`'s aliasing
    // invariant. No caller already holds it (no re-entry from
    // `readDirectory`/`dirInfoCachedMaybeLog`).
    const g = this.entriesMutex.lockGuard();
    try {
      return entriesMapRemove(true, filePath);
    } finally {
      mutexGuardDrop(g);
    }
  }

  /**
   * lstat + (if symlink) open + fstat +
   * readlink to populate an `EntryCache`. Windows: `GetFileAttributesW` +
   * (if reparse point) `CreateFileW`-follow + `GetFinalPathNameByHandle`
   * realpath.
   */
  kind(this: Pinned<RealFS>, dir_: Bytes, base: Bytes, existingFd: Fd, storeFd: boolean): EntryCache {
    let cache: EntryCache = new EntryCache(INTERNED_EMPTY, FD_INVALID, EntryKind.File);
    const absolutePath = joinDirEntry(dir_, base);
    if (absolutePath === null) throw new ThrownResolverErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENAMETOOLONG });
    const absolutePathC = absolutePath.asSlice();
    // A Windows reparse point carries FILE_ATTRIBUTE_DIRECTORY iff
    // the link is a directory link (junctions always do; symlinks
    // do iff created with SYMBOLIC_LINK_FLAG_DIRECTORY; AppExec
    // links and file symlinks don't), so this is already the
    // correct `Entry.Kind` without following the chain.
    // For the realpath, open the path and let the kernel follow
    // every hop, then `GetFinalPathNameByHandle` (same as libuv's
    // `uv_fs_realpath`). The previous manual readlink+join loop
    // resolved relative targets against `dirname(absolutePathC)`,
    // but that path may itself contain unresolved intermediate
    // symlinks (e.g. with the isolated linker's global virtual
    // store, `node_modules/.bun/<pkg>` is a symlink into
    // `<cache>/links/`, and the dep symlinks inside point at
    // siblings via `..\..\<dep>-<hash>`). Windows resolves
    // relative reparse targets against the *real* parent, so the
    // join landed in the project-side `.bun/` instead of
    // `<cache>/links/`, the re-stat returned FileNotFound, the
    // error was swallowed at `Entry.kind`, and a directory symlink
    // was permanently misclassified as `.file` — surfacing as
    // EISDIR at module load time.
    // FILE_FLAG_BACKUP_SEMANTICS lets us open directories;
    // omitting FILE_FLAG_OPEN_REPARSE_POINT makes Windows
    // follow the full reparse chain to the final target.
    // anything else keeps the kind from the link's own directory bit
    const stat_ = viaSysError(() => lstat(absolutePathC));
    const isSymlink = kindFromMode(stat_.stMode) === FileKind.SymLink;
    let fileKind = kindFromMode(stat_.stMode);
    let symlinkBufKept: Pinned<PoolGuard> | null = null as Pinned<PoolGuard> | null;
    let symlinkBuf: Pinned<PoolGuard>;
    try {
      let symlink = NOTHING;
      if (isSymlink) {
        let opened: Pinned<CloseOnDrop> | null = null as Pinned<CloseOnDrop> | null;
        let openedLives = true;
        try {
          let file: Pinned<File>;
          if (fdIsValid(existingFd)) {
            file = sysFileBorrow(existingFd);
          } else {
            let fd: Fd | ThrownSysErrorError;
            if (storeFd) {
              try {
                fd = openFileAbsoluteZ(absolutePathC, OPEN_FLAGS_READ_ONLY).intoRaw();
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                fd = e;
              }
            } else {
              const access = PATH;
              const result2 = caught(() => open(absolutePathC, access | NOCTTY, 0), ThrownSysErrorError);
              fd = result2;
            }
            if (!(fd instanceof ThrownSysErrorError)) {
              opened = CloseOnDrop.new(fd);
              file = sysFileBorrow(opened.value);
            } else {
              if (fd instanceof ThrownSysErrorError) {
                const err = fd.error;
                if (isDanglingLinkError(err.getErrno())) {
                  cache = cache.withKind(EntryKind.Dangling);
                  return cache;
                }
              }
              if (!(fd instanceof ThrownSysErrorError)) unreachable();
              const err = fd.error;
              throw new ThrownResolverErrorError(errorFromSysErrorError(err));
            }
          }
          FileSystem.setMaxFd(file.handle);
          let fileStat: Pinned<Stat>;
          try {
            fileStat = file.stat();
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownResolverErrorError(errorFromSysErrorError(e.error));
          }
          const next = pinned(pathBufferPoolGet());
          if (symlinkBufKept !== null) symlinkBufKept.drop();
          symlinkBuf = next;
          symlinkBufKept = symlinkBuf;
          try {
            symlink = getFdPath(file.handle, symlinkBuf.buf);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownResolverErrorError(errorFromSysErrorError(e.error));
          }
          openedLives = false;
          let closeOnDrop2: Pinned<CloseOnDrop> | null;
          if (opened !== null) {
            if (storeFd && !this.needToCloseFiles()) {
              closeOnDrop2 = opened;
            } else {
              opened.drop();
              closeOnDrop2 = null;
            }
          } else {
            closeOnDrop2 = null;
          }
          const next2 = closeOnDrop2 !== null ? closeOnDrop2.intoRaw() : existingFd;
          cache = cache.withFd(next2);
          fileKind = kindFromMode(fileStat.stMode);
        } finally {
          if (openedLives) {
            if (opened !== null) opened.drop();
          }
        }
      }
      cache = cache.withKind(fileKind === FileKind.Directory ? EntryKind.Dir : EntryKind.File);
      if (symlink.length !== 0) {
        filenameStoreInstance();
        const next = filenameStoreAppendSlice(true, symlink);
        cache = cache.withSymlink(next);
      }
      return cache;
    } finally {
      if (symlinkBufKept !== null) symlinkBufKept.drop();
    }
  }

  resolveKind(this: Pinned<RealFS>, dir: Bytes, base: Bytes, existingFd: Fd, storeFd: boolean): EntryCache {
    return this.kind(dir, base, existingFd, storeFd);
  }

  /**
   * Whether cached file descriptors should be closed eagerly instead
   * of kept open (fd budget exceeded or fd-storing disabled).
   */
  needToCloseFiles(this: Pinned<RealFS>): boolean {
    "use inline";
    if (!STORE_FILE_DESCRIPTORS) return true;
    // 'false' is okay here because windows gives you a seemingly unlimited number of
    // open file handles, while posix has a lower limit. Handles are automatically
    // closed when the process exits. Handle ordering on Windows is non-monotone, so
    // MAX_FD tracking doesn't apply.
    // If we're not near the max amount of open files, don't worry about it.
    return !(this.fileLimit > 254 && this.fileLimit > (usizeOfInt(FileSystem.maxFd()) + 1) * 2);
  }

  /**
   * Index lookup with generation-check
   * re-read (open + readdir + cache replace) when the cached listing is
   * stale. The generation-stale branch drops the existing `DirEntry`
   * (and the bucket allocation behind its `data` map) in place, and
   * every `.data` reader holds `entriesMutex` for the probe, so the
   * caller must already hold it (the mutex is non-recursive).
   */
  entriesAtLocked(this: Pinned<RealFS>, index: IndexType, generation: u16): EntriesOption | null {
    // erase to raw immediately so re-borrowing `&mut self` for
    // `openDir`/`readdir`/`readDirectoryError` doesn't conflict.
    // `entriesMutex` held by the caller; sole `&mut` to this slot.
    const self = entriesMapInner(true);
    if (index === NOT_FOUND || index === UNASSIGNED) return null;
    const at = indexTypeIndex(index);
    const toItem: Aim<EntriesOption> | null = new ToItem<EntriesOption>(self.values, at);
    if (toItem === null) return null;
    const existing = aimed<EntriesOption>(toItem);
    if (existing.kind === EntriesOptionKind.Entries) {
      const existing2 = existing.value;
      if (dirEntryIsStaleFor(existing2, generation)) {
        const ePtr: Pinned<DirEntry> | null = existing2;
        const dir = ePtr.dir;
        const handle = caught(() => Dir.open(dir), ThrownSysErrorError);
        if (handle instanceof ThrownSysErrorError) {
          const err = handle.error;
          ePtr.filled().data.inner.clear();
          return orNull(() => this.readDirectoryError(dir, errorFromSysErrorError(err)), ThrownResolverErrorError);
        }
        using handle3: Pinned<Dir> = handle;
        const prev: Pinned<StringHashMap<Pinned<Entry>, Vec<Pinned<Entry>>, typeof OfBytes3>> | null = ePtr.filled().data;
        const newEntry = caught((): Pinned<DirEntry> => this.readdir_2(prev, dir, generation, handle, true), ThrownResolverErrorError);
        if (!(newEntry instanceof ThrownResolverErrorError)) {
          ePtr.filled().data.inner.clear();
          ePtr.become(newEntry);
        } else {
          const err = newEntry.error;
          ePtr.filled().data.inner.clear();
          return orNull(() => this.readDirectoryError(dir, err), ThrownResolverErrorError);
        }
      }
    }
    return aimed<EntriesOption>(toItem);
  }

  static platformTempDirCompute(): Bytes {
    // Try TMPDIR, TMP, and TEMP in that order, matching Node.js.
    // https://github.com/nodejs/node/blob/e172be269890702bf2ad06252f2f152e7604d76c/src/node_credentials.cc#L132
    const dir = TMPDIR.getNotEmpty() ?? TMP.getNotEmpty() ?? TEMP.getNotEmpty();
    if (dir !== null) return withoutTrailingSep(dir);
    // https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-gettemppathw#remarks
    // The computed path borrows env-var storage joined with a literal,
    // so it must own its buffer. This runs once for the process via
    // `Once` in `platformTempDir()`; the `OnceLock` here is
    // the allowed process-lifetime singleton (PORTING.md §Forbidden
    // exception), not a per-call leak.
    return letters("/tmp");
  }

  /** Platform temp directory, computed once per process. */
  static platformTempDir(): Bytes {
    makeOnce(ONCE, 0, () => RealFS.platformTempDirCompute());
    catchUp();
    return ONCE[0]!;
  }

  /** Non-empty `BUN_TMPDIR`, falling back to `platformTempDir`. */
  static tmpdirPath(): Bytes {
    "use inline";
    return BUN_TMPDIR.getNotEmpty() ?? RealFS.platformTempDir();
  }

  static getDefaultTempDir(): Bytes {
    "use inline";
    return BUN_TMPDIR.get() ?? RealFS.platformTempDir();
  }
}

function dirnameStoreBackingDirnameStoreBacking(): Pinned<BSSStringList<4096, 129>> | null {
  "use inline";
  // Store an 8-byte heap pointer and allocate on first call
  // (heap, process-lifetime).
  //
  // Hot path: this accessor is hit per-append/get from the resolver
  // (`DirnameStore::append`, `EntriesMap::get`, …). The previous
  // `Once.call_once` fast-path
  // is an Acquire load + cmp + branch + Relaxed load that *cannot*
  // inline across crates (it's a call into `std::sys::sync::once`).
  // Open-code the double-checked-init so the post-init path is one
  // Acquire load + null-test inlined into every caller.
  const p = Ordered.load(DIRNAME_STORE_BACKING_STORAGE, 0);
  if (p !== null) return p;
  // Cold path: first access. `#[cold]` + `#[inline(never)]` keeps
  // the mmap/init code out of the hot icache line and lets lld
  // group it with this module rather than `std::sys::sync`.
  return dirnameStoreBackingSlow();
}

function entriesOptionMap(): Pinned<BSSMapInner<EntriesOption>> | null {
  "use inline";
  // Store an 8-byte heap pointer and allocate on first call
  // (heap, process-lifetime).
  //
  // Hot path: this accessor is hit per-append/get from the resolver
  // (`DirnameStore::append`, `EntriesMap::get`, …). The previous
  // `Once.call_once` fast-path
  // is an Acquire load + cmp + branch + Relaxed load that *cannot*
  // inline across crates (it's a call into `std::sys::sync::once`).
  // Open-code the double-checked-init so the post-init path is one
  // Acquire load + null-test inlined into every caller.
  const p = Ordered.load(ENTRIES_OPTION_MAP_STORAGE, 0);
  if (p !== null) return p;
  // Cold path: first access. `#[cold]` + `#[inline(never)]` keeps
  // the mmap/init code out of the hot icache line and lets lld
  // group it with this module rather than `std::sys::sync`.
  return entriesOptionMapSlow();
}

const DIRNAME_STORE_BACKING_STORAGE: Lasting<(Pinned<BSSStringList<4096, 129>> | null)[]> = only<Pinned<BSSStringList<4096, 129>> | null>(
  null,
);

const ENTRIES_OPTION_MAP_STORAGE: Lasting<(Pinned<BSSMapInner<EntriesOption>> | null)[]> = only<Pinned<BSSMapInner<EntriesOption>> | null>(
  null,
);

export function entriesOptionEntries(self: EntriesOption): Pinned<DirEntry> {
  "use inline";
  if (self.kind === EntriesOptionKind.Entries) return self.value;
  unreachable();
}

function dirnameStoreBackingSlow(): Pinned<BSSStringList<4096, 129>> | null {
  "use cold";
  const p: Pinned<BSSStringList<4096, 129>> | null = bssHeapInit<Pinned<BSSStringList<4096, 129>>>(a => {}, bssStringListDefault_4096129);
  // Race: two threads may both reach here. The mmap'd region is
  // process-lifetime and never freed, so the loser is leaked
  // (≤ one per declare site, which in practice is single-threaded
  // — `FileSystem.init` runs once on the main thread). The CAS
  // is the publication barrier.
  const old: Pinned<BSSStringList<4096, 129>> | null = Ordered.compareExchange(DIRNAME_STORE_BACKING_STORAGE, 0, null, p);
  const winner: Pinned<BSSStringList<4096, 129>> | null | ThrownPtrBSSStringList4096129 =
    old === null ? old : new ThrownPtrBSSStringList4096129(old);
  if (!(winner instanceof ThrownPtrBSSStringList4096129)) return p;
  const winner2 = winner.error;
  return winner2;
}

function entriesOptionMapSlow(): Pinned<BSSMapInner<EntriesOption>> | null {
  "use cold";
  const p: Pinned<BSSMapInner<EntriesOption>> | null = bssHeapInit<Pinned<BSSMapInner<EntriesOption>>>(
    a => {},
    bssMapInnerDefault_EntriesOption2048True,
  );
  // Race: two threads may both reach here. The mmap'd region is
  // process-lifetime and never freed, so the loser is leaked
  // (≤ one per declare site, which in practice is single-threaded
  // — `FileSystem.init` runs once on the main thread). The CAS
  // is the publication barrier.
  const old: Pinned<BSSMapInner<EntriesOption>> | null = Ordered.compareExchange(ENTRIES_OPTION_MAP_STORAGE, 0, null, p);
  const winner: Pinned<BSSMapInner<EntriesOption>> | null | ThrownPtrBSSMapInnerEntriesOption2048True =
    old === null ? old : new ThrownPtrBSSMapInnerEntriesOption2048True(old);
  if (!(winner instanceof ThrownPtrBSSMapInnerEntriesOption2048True)) return p;
  const winner2 = winner.error;
  return winner2;
}

function fsDirnameStoreBacking(): Pinned<BSSStringList<4096, 129>> | null {
  "use inline";
  return bssStringListPtrFromRaw<4096, 129>(dirnameStoreBackingDirnameStoreBacking());
}

/**
 * Returns true for the errors that `stat()` returns for a dangling symlink or a symlink loop.
 * Other errors surface when the entry is read.
 */
function isDanglingLinkError(errno: SystemErrno): boolean {
  "use inline";
  if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR || errno === SystemErrno.ELOOP) return true;
  return false;
}

const ONCE: Lasting<(Bytes | null)[]> = only<Bytes | null>(newOnce<Bytes>());

export const NS_PER_S: Wide = new Wide(0x3b9aca00n, 0n);

export class DirEntryAccessor implements Value {
  static get ENTRY_KIND_FOLLOWS_SYMLINKS(): true {
    return true;
  }

  /** Joins `path` onto the handle's directory. */
  static fullPath(handle: DirEntryHandle, path: Bytes): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    const entry = handle.value;
    if (entry !== null && !isAbsolute(path)) return GenericPath.join([entry.dir, path]);
    return GenericPath.fromU8(path);
  }

  static statat(handle: DirEntryHandle, path_: Bytes): Stat {
    const self = pinned(DirEntryAccessor.fullPath(handle, path_));
    return stat(self.asSlice()).moved();
  }

  /** Like statat but does not follow symlinks. */
  static lstatat(handle: DirEntryHandle, path_: Bytes): Stat {
    "use inline";
    const entry = handle.value;
    if (entry !== null) return lstatat(entry.fd, path_);
    return lstat(path_).moved();
  }

  static open(path: Bytes): DirEntryHandle | ThrownSysErrorError {
    return DirEntryAccessor.openat(new DirEntryHandle(null), path);
  }

  static openat(handle: DirEntryHandle, path_: Bytes): DirEntryHandle | ThrownSysErrorError {
    const path = pinned(DirEntryAccessor.fullPath(handle, path_));
    // TODO do we want to propagate ENOTDIR through the 'Maybe' to match the SyscallAccessor?
    // The glob implementation specifically checks for this error when dealing with symlinks
    // return Err(SysError::from_code(E::NOTDIR, Syscall::Tag::open));
    let res: EntriesOption;
    try {
      res = FileSystem.instance().fs.readDirectory(path.asSlice(), null, 0, false);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      throw new ThrownErrorError(errorIntoCore(e.error));
    }
    if (res.kind === EntriesOptionKind.Entries) {
      const entry2 = res.value;
      return new DirEntryHandle(entry2);
    }
    const err = res.value;
    throw new ThrownErrorError(errorIntoCore(err.originalErr));
  }
}

export class DirEntryHandle implements Value {
  constructor(readonly value: Pinned<DirEntry> | null) {}
}

export class DirEntryDirIter implements Value {
  constructor(public value: Pinned<Iter<Bytes, Pinned<Entry>>> | null) {}

  moved(): DirEntryDirIter {
    return new DirEntryDirIter(this.value);
  }

  next(this: Pinned<DirEntryDirIter>): AccessorDirEntry | null {
    const value = this.value;
    if (value !== null) {
      const bytes = value.next();
      if (bytes === null) return null;
      const [key, entry] = bytes;
      // This iterator holds a
      // live `.data` iterator across calls, which `entriesMutex`
      // cannot cover; it is only sound on the single-threaded CLI
      // glob walk (`bun run --filter`), before any concurrent
      // resolver exists to rewrite the map.
      const kind = entry.kind(FileSystem.get().fs, true);
      let fskind: FileKind;
      switch (kind) {
        case EntryKind.File:
          fskind = FileKind.File;
          break;
        case EntryKind.Dir:
          fskind = FileKind.Directory;
          break;
        default:
          // The walker gets to apply its own broken-symlink handling.
          fskind = FileKind.SymLink;
          break;
      }
      // `Entry.kind` resolved through symlinks above; a non-empty
      // cached realpath is what records the entry as a symlink.
      const symlinkTarget = entry.getCache().symlink;
      return new AccessorDirEntry(key, fskind, symlinkTarget.length !== 0 ? symlinkTarget : null);
    }
    return null;
  }

  static iterate(dir: DirEntryHandle): DirEntryDirIter {
    "use inline";
    const entry = dir.value;
    if (entry === null) return new DirEntryDirIter(null);
    return new DirEntryDirIter(entry.filled().data.inner.iter());
  }
}

/** Bundle of the per-transpiler caches. */
export class CacheSet implements Value {
  constructor(readonly json: Inline<Pinned<JsonCache>>) {}

  moved(): CacheSet {
    return new CacheSet(this.json.moved());
  }

  become(this: Pinned<CacheSet>, other: CacheSet): void {
    this.json.become(other.json);
  }

  static init(): CacheSet {
    return new CacheSet(JsonCache.init());
  }
}

/**
 * Runs the external destructor (`function(ctx)`) on drop, for foreign-owned
 * source bytes; `NONE` when there is nothing external to free.
 */
export class ExternalFreeFunction implements Value {
  constructor(readonly function_: ((a: unknown) => void) | null) {}

  static default(): ExternalFreeFunction {
    return EXTERNAL_FREE_FUNCTION_NONE;
  }
}

export const EXTERNAL_FREE_FUNCTION_NONE: ExternalFreeFunction = new ExternalFreeFunction(null);

export class EntryU8s implements Value {
  constructor(
    public contents: Bytes,
    /** `null`: no file was read, or it is already closed. */
    public file: MaybeOwnedFile | null,
  ) {}

  moved(): EntryU8s {
    return new EntryU8s(this.contents, this.file);
  }
}

class EntryVecU8 implements Value {
  constructor(
    readonly contents: Inline<Pinned<Buf>>,
    /** `null`: no file was read, or it is already closed. */
    public file: MaybeOwnedFile | null,
  ) {}
}

/** For a caller with no use for the descriptor. */
export function fsReadFileAndClose(path: Bytes, dirnameFd: Fd): Buf {
  "use inline";
  const whole = pinned(
    fsReadFile_VecU8Fn(path, dirnameFd, null, a => {
      return readFileContents(a);
    }),
  );
  const file = whole.file;
  if (file !== null) dropMaybeOwnedFile(file);
  return whole.contents.moved();
}

export function fsReadFileIntoArena(path: Bytes, dirnameFd: Fd, fileHandle: Fd | null, byteOrderMark: ByteOrderMark): EntryU8s {
  "use inline";
  return fsReadFile(path, dirnameFd, fileHandle, file => readFileContentsInArena(file, byteOrderMark));
}

function fsReadFile(path: Bytes, dirnameFd: Fd, fileHandle: Fd | null, read: (a: Pinned<File>) => Bytes): EntryU8s {
  const willClose = FileSystem.get().fs.needToCloseFiles() && fileHandle === null;
  let file: MaybeOwnedFile;
  if (fileHandle !== null) {
    viaSysError(() => lseek(fileHandle, 0n, 0));
    file = { kind: MaybeOwnedFileKind.Borrowed, value: fileHandle };
  } else if (STORE_FILE_DESCRIPTORS && fdIsValid(dirnameFd)) {
    const file2 = caught((): Pinned<File> => File.openat(dirnameFd, basename(path), RDONLY, 0), ThrownSysErrorError);
    if (!(file2 instanceof ThrownSysErrorError)) {
      file = { kind: MaybeOwnedFileKind.Owned, value: file2 };
    } else {
      if (file2 instanceof ThrownSysErrorError && file2.error.getErrno() === SystemErrno.ENOENT) {
        const handle: Pinned<File> = viaSysError(() => openFile(path, OPEN_FLAGS_READ_ONLY));
        let result2Lives = true;
        try {
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.d}Internal error: directory mismatch for directory "${asUtf8(path)}", fd ${formatted(f => fdFmt(dirnameFd, f))}${c.r}. You don't need to do anything, but this indicates a bug.\n`,
          );
          result2Lives = false;
          file = { kind: MaybeOwnedFileKind.Owned, value: handle };
        } finally {
          if (result2Lives) handle.drop();
        }
      } else {
        if (!(file2 instanceof ThrownSysErrorError)) unreachable();
        const err = file2.error;
        throw new ThrownResolverErrorError(errorFromSysErrorError(err));
      }
    }
  } else {
    const handle: Pinned<File> = viaSysError(() => openFile(path, OPEN_FLAGS_READ_ONLY));
    file = { kind: MaybeOwnedFileKind.Owned, value: handle };
  }
  let fileLives = true;
  try {
    // skip on Windows because NTCreateFile will do it.
    let contents: Bytes;
    try {
      const maybeOwnedFileFile = file.kind === MaybeOwnedFileKind.Owned ? file.value : sysFileBorrow(file.value);
      contents = read(maybeOwnedFileFile);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      throw new ThrownResolverErrorError(e.error);
    }
    const x = STORE_FILE_DESCRIPTORS && !willClose;
    fileLives = false;
    let maybeOwnedFile: MaybeOwnedFile | null;
    if (x) {
      maybeOwnedFile = file;
    } else {
      dropMaybeOwnedFile(file);
      maybeOwnedFile = null;
    }
    return new EntryU8s(contents, maybeOwnedFile);
  } finally {
    if (fileLives) dropMaybeOwnedFile(file);
  }
}

function fsReadFile_VecU8Fn(path: Bytes, dirnameFd: Fd, fileHandle: Fd | null, read: (a: Pinned<File>) => Pinned<Buf>): EntryVecU8 {
  const willClose = FileSystem.get().fs.needToCloseFiles() && fileHandle === null;
  let file: MaybeOwnedFile;
  if (fileHandle !== null) {
    viaSysError(() => lseek(fileHandle, 0n, 0));
    file = { kind: MaybeOwnedFileKind.Borrowed, value: fileHandle };
  } else if (STORE_FILE_DESCRIPTORS && fdIsValid(dirnameFd)) {
    const file2 = caught((): Pinned<File> => File.openat(dirnameFd, basename(path), RDONLY, 0), ThrownSysErrorError);
    if (!(file2 instanceof ThrownSysErrorError)) {
      file = { kind: MaybeOwnedFileKind.Owned, value: file2 };
    } else {
      if (file2 instanceof ThrownSysErrorError && file2.error.getErrno() === SystemErrno.ENOENT) {
        const handle: Pinned<File> = viaSysError(() => openFile(path, OPEN_FLAGS_READ_ONLY));
        let result2Lives = true;
        try {
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.d}Internal error: directory mismatch for directory "${asUtf8(path)}", fd ${formatted(f => fdFmt(dirnameFd, f))}${c.r}. You don't need to do anything, but this indicates a bug.\n`,
          );
          result2Lives = false;
          file = { kind: MaybeOwnedFileKind.Owned, value: handle };
        } finally {
          if (result2Lives) handle.drop();
        }
      } else {
        if (!(file2 instanceof ThrownSysErrorError)) unreachable();
        const err = file2.error;
        throw new ThrownResolverErrorError(errorFromSysErrorError(err));
      }
    }
  } else {
    const handle: Pinned<File> = viaSysError(() => openFile(path, OPEN_FLAGS_READ_ONLY));
    file = { kind: MaybeOwnedFileKind.Owned, value: handle };
  }
  let fileLives = true;
  try {
    // skip on Windows because NTCreateFile will do it.
    let contents: Pinned<Buf>;
    try {
      const maybeOwnedFileFile = file.kind === MaybeOwnedFileKind.Owned ? file.value : sysFileBorrow(file.value);
      contents = read(maybeOwnedFileFile);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      throw new ThrownResolverErrorError(e.error);
    }
    const x = STORE_FILE_DESCRIPTORS && !willClose;
    fileLives = false;
    let maybeOwnedFile: MaybeOwnedFile | null;
    if (x) {
      maybeOwnedFile = file;
    } else {
      dropMaybeOwnedFile(file);
      maybeOwnedFile = null;
    }
    return new EntryVecU8(contents.moved(), maybeOwnedFile);
  } finally {
    if (fileLives) dropMaybeOwnedFile(file);
  }
}

class ThrownPtrBSSMapInnerEntriesOption2048True {
  constructor(readonly error: Pinned<BSSMapInner<EntriesOption>> | null) {}
}

class ThrownPtrBSSStringList4096129 {
  constructor(readonly error: Pinned<BSSStringList<4096, 129>> | null) {}
}

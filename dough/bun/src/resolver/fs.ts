"use on demand";
import { Buf, bytesOf64, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear } from "../../rust/bytes.ts";
import { Ref, caught } from "../../rust/core.ts";
import { boxed } from "../../rust/pointers.ts";
import { roomToRead } from "../../rust/system.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Wide, bytesOf128 } from "../../rust/wide.ts";
import { Ordered, Relaxed, addressOfBytes, catchUp, letters, u64, wrapU64 } from "dough";
import { u8sCopyInto } from "../bun-alloc/index.ts";
import { appendWith_U8ResultUsizeSysErrorErrorFn } from "../bun-core/index.ts";
import { copyLowercaseIfNeeded } from "../bun-core/string/immutable.ts";
import { BOM, bomDetect, bomRemoveAndConvertToUtf8AndFree } from "../bun-core/string/immutable/unicode.ts";
import { FD_INVALID, type Fd, FileKind, MAX_PATH_BYTES, zStrLen } from "../bun-core/util.ts";
import { PrehashedCaseInsensitive, type StringHashMap } from "../collections/array-hash-map.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { INIT_TABLE } from "../common/tables.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import {
  BSSList,
  type BSSStringList,
  bssHeapInit,
  bssStringListDefault_819265,
  bssStringListPtrAppend,
  bssStringListPtrFromRaw,
} from "../model/alloc.ts";
import { allocSliceFillCopy_U8, allocUninitSlice } from "../model/alloc/mimalloc-arena.ts";
import { topLevelDir } from "../model/core.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { stringOrTinyStringInitAppendIfNeeded } from "../model/core/string/immutable.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import type { DirEntry } from "../model/resolver/fs-full.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { INTERNED_EMPTY } from "../ptr/index.ts";
import { ErrorKind, type ResolverErrorError, ThrownResolverErrorError, errorFromSysErrorError, viaSysError } from "./error.ts";
import { FileSystem, NS_PER_S, type RealFS } from "./index.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import type { File } from "../sys/file.ts";
import type { IteratorResult } from "../sys/index.ts";
import { Mutex, mutexGuardDrop } from "../threading/mutex.ts";
import { hash } from "../wyhash/index.ts";

/** The absolute path of the entry `name` of `dir`. `null` if it is longer than `MAX_PATH_BYTES`. */
export function joinDirEntry(dir: Bytes, name: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const path = pinned(GenericPath.resolve([topLevelDir(), dir]));
  path.push(name);
  // `<=`: the resolver's buffers need no NUL.
  return zStrLen(path.asSlice()) <= MAX_PATH_BYTES ? path : null;
}

/**
 * Pre-resolved `FilenameStore` appender for the `readdir` hot loop.
 *
 * `FilenameStore::append` re-evaluates `filename_store_backing()`
 * (a `bss_singleton!` accessor: `Once.call_once` + `AtomicPtr::load`) on every
 * call. `addEntry` runs once per directory entry, so for the
 * @material-ui/icons-style 11,000-entry directories that's 11,000+ redundant
 * `Once` atomic checks per directory. Resolving once up front and carrying the
 * handle across the loop drops that to a single check per `readdir`.
 */
export class FilenameStoreAppender implements Value {
  constructor(public backing: Pinned<BSSStringList<8192, 65>> | null) {}

  static new(): FilenameStoreAppender {
    "use inline";
    // One `Once` check, hoisted out of the per-entry loop.
    return new FilenameStoreAppender(fsFullFilenameStoreBacking());
  }

  append(this: Pinned<FilenameStoreAppender>, s: Bytes): Bytes {
    return bssStringListPtrAppend<8192, 65, Bytes>(this.backing, s, u8sCopyInto);
  }
}

export const enum EntryKind {
  Dir,
  File,
  /**
   * A symlink whose target doesn't exist. It's treated like a missing entry, which is how
   * `stat()` reports it.
   */
  Dangling,
}

export class EntryCache implements Value {
  constructor(
    readonly symlink: Bytes,
    /**
     * Too much code expects this to be 0
     * don't make it bun.invalid_fd
     */
    readonly fd: Fd,
    readonly kind: EntryKind,
  ) {}

  withFd(value: Fd): EntryCache {
    "use inline";
    return new EntryCache(this.symlink, value, this.kind);
  }

  withSymlink(value: Bytes): EntryCache {
    "use inline";
    return new EntryCache(value, this.fd, this.kind);
  }

  withKind(value: EntryKind): EntryCache {
    "use inline";
    return new EntryCache(this.symlink, this.fd, value);
  }
}

export class Entry implements Value {
  readonly needStatAt: Inline<Lasting<boolean[]>, 1>;

  get needStat(): boolean {
    return this.needStatAt[0];
  }

  set needStat(x: boolean) {
    this.needStatAt[0] = x;
  }

  readonly absPathAt: Inline<Lasting<(Bytes | null)[]>, 1>;

  get absPath(): Bytes | null {
    return this.absPathAt[0];
  }

  set absPath(x: Bytes | null) {
    this.absPathAt[0] = x;
  }

  constructor(
    public cache: EntryCache,
    readonly dir: Bytes,
    readonly base_: Bytes,
    readonly baseLowercase_: Bytes,
    readonly mutex: Inline<Pinned<Mutex>>,
    needStat: boolean,
    absPath: Bytes | null,
  ) {
    this.needStatAt = [needStat];
    this.absPathAt = [absPath];
  }

  /**
   * Snapshot of the lazily-populated stat cache. `EntryCache` is `Copy`
   * (3 word-sized fields), so by-value return is free and avoids the
   * `&self → &interior` aliasing hazard the old `UnsafeCell` accessor had.
   */
  getCache(this: Pinned<Entry>): EntryCache {
    return this.cache;
  }

  /**
   * Update a single cache field. Read-modify-write is fine: callers hold
   * the per-entry `mutex` so no torn writes; `EntryCache` is `Copy`.
   */
  setCacheFd(this: Pinned<Entry>, fd: Fd): void {
    "use inline";
    let c = this.cache;
    c = c.withFd(fd);
    this.cache = c;
  }

  setCacheSymlink(this: Pinned<Entry>, symlink: Bytes): void {
    "use inline";
    let c = this.cache;
    c = c.withSymlink(symlink);
    this.cache = c;
  }

  base(this: Pinned<Entry>): Bytes {
    return this.base_;
  }

  baseLowercase(this: Pinned<Entry>): Bytes {
    return this.baseLowercase_;
  }

  /** `null` if it is too long. */
  buildAbsPath(this: Pinned<Entry>): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
    return joinDirEntry(this.dir, this.base());
  }

  /** Returns `Interned.EMPTY` until a fill has been published. Lock-free. */
  getAbsPath(this: Pinned<Entry>): Bytes {
    "use inline";
    const isSet = this.absPathAt[0] !== null;
    catchUp();
    return isSet ? this.absPathAt[0]! : INTERNED_EMPTY;
  }

  /**
   * Returns `absPath`, calling `fill` under `mutex` to compute it the first time.
   * Nothing else writes `absPath`, and a failed `fill` doesn't publish anything.
   */
  absPathOrTryFill(this: Pinned<Entry>, fill: () => Bytes): Bytes {
    const isSet = this.absPathAt[0] !== null;
    catchUp();
    if (isSet) {
      const p = this.absPathAt[0]!;
      return p;
    }
    const guard = this.mutex.lockGuard();
    try {
      const isSet = this.absPathAt[0] !== null;
      catchUp();
      if (isSet) {
        const p = this.absPathAt[0]!;
        return p;
      }
      const p = fill();
      makeOnce(this.absPathAt, 0, () => p);
      catchUp();
      return this.absPathAt[0]!;
    } finally {
      mutexGuardDrop(guard);
    }
  }

  /**
   * Returns `absPath`, calling `fill` under `mutex` to compute it the first time.
   * Nothing else writes `absPath`, and a failed `fill` doesn't publish anything.
   */
  absPathOrTryFillMaybeBytes(this: Pinned<Entry>, fill: () => Bytes | null): Bytes | null {
    const isSet = this.absPathAt[0] !== null;
    catchUp();
    if (isSet) {
      const p = this.absPathAt[0]!;
      return p;
    }
    const guard = this.mutex.lockGuard();
    try {
      const isSet = this.absPathAt[0] !== null;
      catchUp();
      if (isSet) {
        const p = this.absPathAt[0]!;
        return p;
      }
      const p = fill();
      if (p === null) return null;
      makeOnce(this.absPathAt, 0, () => p);
      catchUp();
      return this.absPathAt[0]!;
    } finally {
      mutexGuardDrop(guard);
    }
  }

  absPathOrFill(this: Pinned<Entry>, fill: () => Bytes): Bytes {
    "use inline";
    const p = this.absPathOrTryFill(() => fill());
    return p;
  }

  /** Stat-on-first-use. */
  kind(this: Pinned<Entry>, fs: Pinned<RealFS>, storeFd: boolean): EntryKind {
    if (Ordered.load(this.needStatAt, 0)) {
      const guard = this.mutex.lockGuard();
      try {
        // Relaxed: every write happens under `mutex`, which we hold.
        if (this.needStatAt[0]) {
          // This is technically incorrect, but we are choosing not to handle errors here
          const c = caught(() => fs.resolveKind(this.dir, this.base(), this.getCache().fd, storeFd), ThrownResolverErrorError);
          if (!(c instanceof ThrownResolverErrorError)) {
            this.cache = c;
          } else {
            Relaxed.store(this.needStatAt, 0, false);
            return this.getCache().kind;
          }
          // Clear the flag only after the `cache` write: lock-free readers
          // that observe `false` skip the mutex, so this Release store is
          // what publishes `cache` to them.
          Relaxed.store(this.needStatAt, 0, false);
        }
      } finally {
        mutexGuardDrop(guard);
      }
    }
    return this.getCache().kind;
  }

  /** See `Entry.kind`. */
  symlink(this: Pinned<Entry>, fs: Pinned<RealFS>, storeFd: boolean): Bytes {
    if (Ordered.load(this.needStatAt, 0)) {
      const guard = this.mutex.lockGuard();
      try {
        // Relaxed: every write happens under `mutex`, which we hold.
        if (this.needStatAt[0]) {
          // This error can happen if the file was deleted between the time the directory
          // was scanned and the time it was read
          const c = caught(() => fs.resolveKind(this.dir, this.base(), this.getCache().fd, storeFd), ThrownResolverErrorError);
          if (!(c instanceof ThrownResolverErrorError)) {
            this.cache = c;
          } else {
            Relaxed.store(this.needStatAt, 0, false);
            return NOTHING;
          }
          // See `Entry.kind`: Release-publish `cache` before the flag clear.
          Relaxed.store(this.needStatAt, 0, false);
        }
      } finally {
        mutexGuardDrop(guard);
      }
    }
    return this.getCache().symlink;
  }
}

export class EntryLookup implements Value {
  constructor(readonly entry: Pinned<Entry>) {}
}

/**
 * Directory-read failure: the original error plus the error for the
 * canonicalized path.
 */
export class Err implements Value {
  constructor(
    readonly originalErr: ResolverErrorError,
    readonly canonicalError: ResolverErrorError,
  ) {}
}

/** A build takes no listing but its own: another one can have run while its plugins wrote files. */
export function dirEntryIsStaleFor(self: Pinned<DirEntry>, generation: u16): boolean {
  "use inline";
  return generation !== 0 && self.generation !== generation;
}

/** Returns the stored entry, or `null` for a kind that is not kept (a device, a socket, ...). */
export function dirEntryAddEntryWithStore(
  self: Pinned<DirEntry>,
  prevMap: Pinned<StringHashMap<Pinned<Entry>, Vec<Pinned<Entry>>, typeof OfBytes3>> | null,
  entry: Pinned<IteratorResult>,
  filenameStore: Pinned<FilenameStoreAppender>,
): Pinned<Entry> | null {
  const nameSlice = entry.name;
  const kind = entry.kind;
  let foundKind: EntryKind | null;
  switch (kind) {
    case FileKind.Directory:
      foundKind = EntryKind.Dir;
      break;
    case FileKind.File:
      foundKind = EntryKind.File;
      break;
    case FileKind.SymLink:
    case FileKind.Unknown:
      // For a symlink, we will need to stat the target later
      // Some filesystems return `.unknown` from getdents() no matter the actual kind of the file
      // (often because it would be slow to look up the kind). If we get this, then code that
      // needs the kind will have to find it out later by calling stat().
      foundKind = null;
      break;
    default:
      return null;
  }
  // Lowercase the entry basename once. The same bytes drive the
  // previous-generation case-insensitive probe, the new entry's
  // lowercased key, *and* the insert into `this.data` — and the hash is
  // computed once here (`nameHash`) rather than re-derived by the probe
  // and again by the insert. A stack scratch covers the common short
  // case (matches `DirEntry.get`); only a basename longer than
  // `MAX_PATH_BYTES` — which `getdents`/`FindNextFile` can't produce —
  // would touch the heap.
  using nameLcBuf = pinned(pathBufferPoolGet());
  const nameLcHeap = nameSlice.length <= MAX_PATH_BYTES ? null : PrehashedCaseInsensitive.init(nameSlice);
  const nameLc = nameLcHeap !== null ? nameLcHeap.input : copyLowercaseIfNeeded(nameSlice, nameLcBuf.buf);
  const nameHash = self.filled().data.hashKey(nameLc);
  let stored: Pinned<Entry>;
  block: {
    if (prevMap !== null) {
      // `data` keys are the lowercased basenames, so an exact match on
      // `nameLc` is the case-insensitive match — and reuses
      // `nameHash` instead of re-hashing.
      const existing = prevMap.getHashed(nameHash, nameLc);
      if (existing !== null) {
        const guard = existing.mutex.lockGuard();
        try {
          // `dir` stays: `self` has the `dir` of the `DirEntry` that owns `map`.
          // No cache rewrite here, even when the kind changed: a
          // lock-free `kind()`/`symlink()` reader that already
          // observed `need_stat == false` reads `cache` without the
          // per-entry mutex, so overwriting it would race that read
          // (a torn 16-byte `Interned` faults in `asBytes`).
          // Publishing `need_stat = true` instead routes every later
          // reader through the mutex, where the lazy stat writes the
          // fresh cache; a reader that raced the flag sees the old
          // cache, stale but untorn.
          // Relaxed load: writes are serialized on the per-entry
          // mutex held above.
          const given = existing.needStatAt[0] || foundKind === null || foundKind !== existing.getCache().kind;
          Relaxed.store(existing.needStatAt, 0, given);
          stored = existing;
          break block;
        } finally {
          mutexGuardDrop(guard);
        }
      }
    }
    // Reserve the destination slot first so each field write below
    // lowers straight into the store —
    // avoids a ~168-byte `Entry` stack temporary + memcpy per entry.
    const base_ = stringOrTinyStringInitAppendIfNeeded(nameSlice, filenameStore);
    const baseLowercase_ =
      addressOfBytes(nameLc) === addressOfBytes(nameSlice) ? base_ : stringOrTinyStringInitAppendIfNeeded(nameLc, filenameStore);
    const dir = self.dir;
    const mutex = Mutex.new();
    const needStat = foundKind === null;
    const cache = new EntryCache(INTERNED_EMPTY, FD_INVALID, foundKind ?? EntryKind.File);
    stored = new Entry(cache, dir, base_, baseLowercase_, mutex.moved(), needStat, /* absPath */ null);
  }
  // PERF: the
  // generic `put` here would heap-box a second key copy. `baseLowercase`
  // points either into the `Entry`'s inline `StringOrTinyString` buffer
  // (≤31B names) or into the process-static `FilenameStore`; the `Entry`
  // itself lives in the process-lifetime `EntryStore` BSSList, so in
  // both cases the bytes are address-stable for the life of the process.
  const key = stored.baseLowercase();
  // `stored.baseLowercase()` equals `nameLc` byte-for-byte (a fresh
  // entry interned `nameLc`; a recycled one matched it exactly above), so
  // `nameHash` is its hash too — insert without re-hashing.
  self.filled().data.putStaticKeyHashed(nameHash, key, stored);
  return stored;
}

export class ModKey implements Value {
  constructor(
    readonly size: u64,
    readonly mtime: Wide,
  ) {}

  /**
   * Writes `basename` + `-` + the hex hash into `out` and returns the
   * written prefix.
   */
  hashName(basename: Bytes, out: Bytes): Bytes {
    const hexInt = this.hash();
    const len = out.length;
    let cursor = out;
    // `BStr`'s `Display` would
    // lossily emit U+FFFD for non-UTF-8 bytes (and 1→3 expand), so write
    // the basename verbatim via raw `io::Write`.
    const fits = Math.min(basename.length, cursor.length);
    cursor.set(basename.subarray(0, fits));
    cursor = cursor.subarray(fits);
    if (fits !== basename.length) throw new ThrownResolverErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENOSPC });
    const fits2 = Math.min(letters("-").length, cursor.length);
    cursor.set(letters("-").subarray(0, fits2));
    cursor = cursor.subarray(fits2);
    if (fits2 !== letters("-").length) throw new ThrownResolverErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENOSPC });
    const bytes = bytesNear(hexInt.toString(16));
    const fits3 = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits3));
    cursor = cursor.subarray(fits3);
    if (fits3 !== bytes.length) throw new ThrownResolverErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENOSPC });
    const written = len - cursor.length;
    return out.subarray(0, written);
  }

  hash(): u64 {
    "use inline";
    const hashBytes = zeros(32);
    // We shouldn't just read the contents of the ModKey into memory
    // The hash should be deterministic across computers and operating systems.
    // inode is non-deterministic across volumes within the same compuiter
    // so if we're not going to do a full content hash, we should use mtime and size.
    // even mtime is debatable.
    hashBytes.set(bytesOf64(this.size));
    hashBytes.set(bytesOf128(this.mtime), 8);
    hashBytes.set(bytesOf64(0n), 24);
    return hash(hashBytes);
  }

  /** Builds a `ModKey` from an open file's stat. */
  static fromFile(file: Pinned<File>): ModKey {
    const stat2: Pinned<Stat> = viaSysError(() => file.stat());
    const mtime = Wide.signed(stat2.stMtime).mul(NS_PER_S).add(Wide.signed(stat2.stMtimeNsec));
    const seconds = mtime.sdiv(NS_PER_S);
    // We can't detect changes if the file system zeros out the
    // modification time
    if (seconds.isZero() && NS_PER_S.isZero()) throw new ThrownResolverErrorError({ kind: ErrorKind.Unusable });
    // Don't generate a modification key if the file is too new
    const now = nanoTimestamp();
    const nowSeconds = now.sdiv(NS_PER_S);
    // `seconds > seconds` is always false — intentionally kept
    if (seconds.isLess(seconds) || (seconds.equals(nowSeconds) && now.isLess(mtime))) {
      throw new ThrownResolverErrorError({ kind: ErrorKind.Unusable });
    }
    return new ModKey(wrapU64(stat2.stSize), mtime);
  }
}

/**
 * Arena-backed twin of [`readFileContents`]: the returned bytes live
 * in `arena` so they are bulk-freed when the per-call `MimallocArena` is
 * `mi_heap_destroy`'d (`TranspilerJob::run` / `ParseTask`), instead of
 * round-tripping through the worker thread's *default* mimalloc heap (which
 * is never destroyed and retains the segment for the process lifetime).
 *
 * A sentinel NUL is written after the last byte.
 */
export function readFileContentsInArena(file: Pinned<File>, byteOrderMark: ByteOrderMark): Bytes {
  FileSystem.setMaxFd(file.handle);
  const initialBuf = roomToRead();
  const initialBuf2 = pinned(new BorrowedBuf<u8, Bytes>(initialBuf, 0));
  // Optimization: don't call stat() unless the file is big enough that we
  // need to dynamically allocate memory to read it.
  const initialLen: usize = viaSysError(() => file.readAllBuf(initialBuf2));
  let cap: usize;
  if (initialLen + 1 < initialBuf2.buf.length) {
    cap = initialLen;
  } else {
    const size: usize = viaSysError(() => file.getEndPos());
    if (size === 0) return NOTHING;
    // A hot reload can write the file between `stat` and `read`. What it grew by is cut off.
    cap = Math.max(size, initialLen);
  }
  const slot = allocUninitSlice(cap + 1);
  slot[cap] = 0;
  const buf = pinned(new BorrowedBuf<u8, Bytes>(slot.subarray(0, cap), 0));
  buf.appendU8(initialBuf2.buf.subarray(0, initialBuf2.filled));
  viaSysError(() => file.readAllBuf(buf));
  let total: usize = buf.filled;
  if (total < cap) buf.appendU8(INIT_TABLE);
  const contents = buf.buf.subarray(0, buf.filled);
  const isConverted = byteOrderMark === ByteOrderMark.Converted;
  const bom = bomDetect(contents.subarray(0, total));
  if (bom !== null && isConverted) {
    if (bom === BOM.Utf8) {
      const n = 3;
      contents.copyWithin(0, n, total);
      total -= n;
      contents[total] = 0;
    } else {
      // Rare path (UTF-16 source on the concurrent transpiler) —
      // re-encode via the global-heap helper, then copy into the
      // arena so the *retained* bytes still land there.
      const converted = pinned(bomRemoveAndConvertToUtf8AndFree(bom, Buf.of(contents.subarray(0, total))));
      const dst = allocSliceFillCopy_U8(converted.length + 1, 0);
      dst.set(converted.bytes());
      return dst.subarray(0, converted.length);
    }
  }
  return contents.subarray(0, total);
}

/** What becomes of a byte order mark at the start of a file that is read. */
export const enum ByteOrderMark {
  /** The bytes are handed on as they are on disk. */
  Kept,
  /** The mark goes, and UTF-16 becomes UTF-8. */
  Converted,
}

export function readFileContents(file: Pinned<File>): Buf {
  FileSystem.setMaxFd(file.handle);
  const initialBuf = roomToRead();
  const initialBuf2 = pinned(new BorrowedBuf<u8, Bytes>(initialBuf, 0));
  // Don't call stat() unless the file is too big for `initialBuf`.
  const readCount: usize = viaSysError(() => file.readAllBuf(initialBuf2));
  if (readCount + 1 < initialBuf2.buf.length) {
    // The NUL sentinel stays in the spare capacity.
    let allocation: Pinned<Buf> = new Buf(readCount + 1);
    allocation.add(initialBuf2.buf.subarray(0, initialBuf2.filled));
    allocation.push(0);
    allocation.truncate(readCount);
    const bom = bomDetect(allocation.bytes());
    if (bom !== null) allocation = bomRemoveAndConvertToUtf8AndFree(bom, allocation);
    return allocation.moved();
  }
  const initialRead: Bytes = initialBuf2.buf.subarray(0, initialBuf2.filled);
  const size: usize = viaSysError(() => file.getEndPos());
  if (size === 0) return new Buf();
  const cap = Math.max(size, initialRead.length);
  let buf: Pinned<Buf> = new Buf(cap + 1);
  buf.add(initialRead);
  const tailLen = cap + 1 - initialRead.length;
  // stick a zero at the end
  const at = tailLen - 1;
  buf.room.subarray(buf.length)[at] = 0;
  let readCount2: usize;
  try {
    readCount2 = appendWith_U8ResultUsizeSysErrorErrorFn(buf, tailLen, tail => file.readAllBuf(tail));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownResolverErrorError(errorFromSysErrorError(e.error));
  }
  const bom = bomDetect(buf.bytes());
  if (bom !== null) buf = bomRemoveAndConvertToUtf8AndFree(bom, buf);
  return buf.moved();
}

export function entryStoreBacking(): Gc<Ref<BSSList>> | null {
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
  const p = Ordered.load(ENTRY_STORE_BACKING_STORAGE, 0);
  if (p !== null) return p;
  // Cold path: first access. `#[cold]` + `#[inline(never)]` keeps
  // the mmap/init code out of the hot icache line and lets lld
  // group it with this module rather than `std::sys::sync`.
  return entryStoreBackingSlow();
}

function filenameStoreBackingFilenameStoreBacking(): Pinned<BSSStringList<8192, 65>> | null {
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
  const p = Ordered.load(FILENAME_STORE_BACKING_STORAGE, 0);
  if (p !== null) return p;
  // Cold path: first access. `#[cold]` + `#[inline(never)]` keeps
  // the mmap/init code out of the hot icache line and lets lld
  // group it with this module rather than `std::sys::sync`.
  return filenameStoreBackingSlow();
}

const ENTRY_STORE_BACKING_STORAGE: Lasting<(Gc<Ref<BSSList>> | null)[]> = only<Gc<Ref<BSSList>> | null>(null);

const FILENAME_STORE_BACKING_STORAGE: Lasting<(Pinned<BSSStringList<8192, 65>> | null)[]> = only<Pinned<BSSStringList<8192, 65>> | null>(
  null,
);

function entryStoreBackingSlow(): Gc<Ref<BSSList>> | null {
  "use cold";
  // Race: two threads may both reach here. The mmap'd region is
  // process-lifetime and never freed, so the loser is leaked
  // (≤ one per declare site, which in practice is single-threaded
  // — `FileSystem.init` runs once on the main thread). The CAS
  // is the publication barrier.
  const old = Ordered.compareExchange(ENTRY_STORE_BACKING_STORAGE, 0, null, boxed(BSSList.default()));
  const winner: Gc<Ref<BSSList>> | null | ThrownPtrBSSListFsFullEntry8192 = old === null ? old : new ThrownPtrBSSListFsFullEntry8192(old);
  if (!(winner instanceof ThrownPtrBSSListFsFullEntry8192)) return boxed<BSSList>(BSSList.default());
  const winner2 = winner.error;
  return winner2;
}

function filenameStoreBackingSlow(): Pinned<BSSStringList<8192, 65>> | null {
  "use cold";
  const p: Pinned<BSSStringList<8192, 65>> | null = bssHeapInit<Pinned<BSSStringList<8192, 65>>>(a => {}, bssStringListDefault_819265);
  // Race: two threads may both reach here. The mmap'd region is
  // process-lifetime and never freed, so the loser is leaked
  // (≤ one per declare site, which in practice is single-threaded
  // — `FileSystem.init` runs once on the main thread). The CAS
  // is the publication barrier.
  const old: Pinned<BSSStringList<8192, 65>> | null = Ordered.compareExchange(FILENAME_STORE_BACKING_STORAGE, 0, null, p);
  const winner: Pinned<BSSStringList<8192, 65>> | null | ThrownPtrBSSStringList819265 =
    old === null ? old : new ThrownPtrBSSStringList819265(old);
  if (!(winner instanceof ThrownPtrBSSStringList819265)) return p;
  const winner2 = winner.error;
  return winner2;
}

export function fsFullFilenameStoreBacking(): Pinned<BSSStringList<8192, 65>> | null {
  "use inline";
  return bssStringListPtrFromRaw<8192, 65>(filenameStoreBackingFilenameStoreBacking());
}

class ThrownPtrBSSListFsFullEntry8192 {
  constructor(readonly error: Gc<Ref<BSSList>> | null) {}
}

class ThrownPtrBSSStringList819265 {
  constructor(readonly error: Pinned<BSSStringList<8192, 65>> | null) {}
}

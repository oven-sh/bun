"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, caught } from "../../rust/core.ts";
import { type Aim, ToItem, aimed, defined } from "../../rust/pointers.ts";
import { type IndexType, NOT_FOUND, type Result, UNASSIGNED, indexTypeIndex } from "../bun-alloc/index.ts";
import { STORE_FILE_DESCRIPTORS } from "../bun-core/feature-flags.ts";
import { FD_INVALID, type Fd } from "../bun-core/util.ts";
import { ThrownOptionNonNullBSSMapInnerDirInfo2048True } from "../common/records.ts";
import { BSSMapInner } from "../model/alloc.ts";
import { atomicCellCompareExchange, newAtomicCell } from "../model/core/atomic-cell.ts";
import { slotPtrAt } from "../model/resolver/dir-info.ts";
import type { DirEntry } from "../model/resolver/fs-full.ts";
import { BackRef } from "../ptr/index.ts";
import type { EntryLookup } from "./fs.ts";
import { type EntriesOption, FileSystem, entriesMapInner, entriesOptionAsEntries } from "./index.ts";
import type { PackageJSON } from "./package-json.ts";
import type { TSConfigJSON } from "./tsconfig-json.ts";
import { mutexGuardDrop } from "../threading/mutex.ts";

type Flags = u8;

/** Wrap a raw BSSMap slot pointer. */
export function dirInfoRefFromRaw(p: Pinned<DirInfo> | null): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> {
  return BackRef.fromRawMut(p);
}

/**
 * Wrap a BSSMap slot reference. Safe: a `&mut DirInfo` obtained from
 * `BSSMapInner.atIndex`/`put` is by construction a non-null slot in the
 * process-lifetime BSSMap singleton — exactly the `fromRaw` contract.
 * Centralizes the per-site `fromRaw(ptr::from_mut(d))` open-coding at
 * every `atIndex` call.
 */
export function dirInfoRefFromSlot(slot: Pinned<DirInfo>): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> {
  return BackRef.newMut(slot);
}

export class DirInfo implements Value {
  constructor(
    public parent: IndexType,
    public enclosingBrowserScope: IndexType,
    public packageJsonForBrowserField: Pinned<PackageJSON> | null,
    public enclosingTsconfigJson: Pinned<TSConfigJSON> | null,
    /**
     * package.json used for bundling
     * it's the deepest one in the hierarchy with a "name" field
     * or, if using `bun run`, the name field is optional
     * https://github.com/oven-sh/bun/issues/229
     */
    public enclosingPackageJson: Pinned<PackageJSON> | null,
    /**
     * The nearest package.json in this directory or above it, with or without
     * a "name". The bundler takes the module type of a `.js`-like file in this
     * directory from its "type" (`finalizeResult`), as esbuild does. The
     * lookup does not stop at a "node_modules" directory, so a package with no
     * package.json of its own gets the one above it. `enclosingPackageJson`
     * skips a nameless package.json.
     */
    public packageJsonForModuleType: Pinned<PackageJSON> | null,
    public packageJsonForDependencies: Pinned<PackageJSON> | null,
    public absPath: Bytes,
    public entries: IndexType,
    /** Is there a "package.json" file? */
    public packageJson: Pinned<PackageJSON> | null,
    /** Is there a "tsconfig.json" file in this directory or a parent directory? */
    public tsconfigJson: Pinned<TSConfigJSON> | null,
    /** If non-empty, this is the real absolute path resolving any symlinks */
    public absRealPath: Bytes,
    public flags: Flags,
  ) {}

  become(this: Pinned<DirInfo>, other: DirInfo): void {
    this.parent = other.parent;
    this.enclosingBrowserScope = other.enclosingBrowserScope;
    this.packageJsonForBrowserField = other.packageJsonForBrowserField;
    this.enclosingTsconfigJson = other.enclosingTsconfigJson;
    this.enclosingPackageJson = other.enclosingPackageJson;
    this.packageJsonForModuleType = other.packageJsonForModuleType;
    this.packageJsonForDependencies = other.packageJsonForDependencies;
    this.absPath = other.absPath;
    this.entries = other.entries;
    this.packageJson = other.packageJson;
    this.tsconfigJson = other.tsconfigJson;
    this.absRealPath = other.absRealPath;
    this.flags = other.flags;
  }

  static default(): DirInfo {
    "use inline";
    return new DirInfo(
      /* parent */ NOT_FOUND,
      /* enclosingBrowserScope */ NOT_FOUND,
      /* packageJsonForBrowserField */ null,
      /* enclosingTsconfigJson */ null,
      /* enclosingPackageJson */ null,
      /* packageJsonForModuleType */ null,
      /* packageJsonForDependencies */ null,
      /* absPath */ NOTHING,
      /* entries */ 0,
      /* packageJson */ null,
      /* tsconfigJson */ null,
      /* absRealPath */ NOTHING,
      /* flags */ 0,
    );
  }

  /** Is there a "node_modules" subdirectory? */
  hasNodeModules(this: Pinned<DirInfo>): boolean {
    "use inline";
    const other = FLAGS_HasNodeModules;
    return (this.flags & other) === other;
  }

  /** Is this a "node_modules" directory? */
  isNodeModules(this: Pinned<DirInfo>): boolean {
    "use inline";
    const other = FLAGS_IsNodeModules;
    return (this.flags & other) === other;
  }

  /** Is this inside a "node_modules" directory? */
  isInsideNodeModules(this: Pinned<DirInfo>): boolean {
    "use inline";
    const other = FLAGS_InsideNodeModules;
    return (this.flags & other) === other;
  }

  getFileDescriptor(this: Pinned<DirInfo>): Fd {
    "use inline";
    if (STORE_FILE_DESCRIPTORS) {
      // Scalar field read; see `getEntriesConst` for the contract.
      const entriesConst = this.getEntriesConst();
      return entriesConst !== null ? entriesConst.fd : FD_INVALID;
    }
    return FD_INVALID;
  }

  /**
   * Generation-checked listing accessor for call sites that already hold
   * `entriesMutex` (the mutex is non-recursive); see
   * [`RealFS.entriesAtLocked`](fs::RealFS::entries_at_locked). The
   * `DirEntry` is a slot in the BSSMap-backed `EntriesOptionMap` singleton
   * (ARENA — process lifetime), so a `&'static` reborrow of the
   * `&'static` returned by `entriesAtLocked` is sound and needs no
   * `unsafe` here. The `.data` map must only be probed/iterated while the
   * lock is held; use `getEntry` for one-shot lookups.
   */
  getEntriesRefLocked(this: Pinned<DirInfo>, generation: u16): Pinned<DirEntry> | null {
    const entriesOption = FileSystem.instance().fs.entriesAtLocked(this.entries, generation);
    if (entriesOption === null) return null;
    return entriesOptionAsEntries(entriesOption);
  }

  /**
   * Generation-checked lookup of one basename in this directory's cached
   * listing, performed in a single `entriesMutex` critical section. A
   * concurrent resolver with another generation rewrites the `DirEntry` in
   * place under that lock ([`RealFS.entriesAtLocked`](fs::RealFS::entries_at_locked)
   * drops the old `data` map's buckets), so probing the map after the lock
   * is released can walk freed buckets.
   */
  getEntry(this: Pinned<DirInfo>, generation: u16, query: Bytes): EntryLookup | null {
    const filesystem = FileSystem.instance();
    const rfs = filesystem.fs;
    // `MutexGuard` stores the mutex by raw pointer, so holding it does not
    // keep `rfs` borrowed.
    const lock = rfs.entriesMutex.lockGuard();
    try {
      const entriesOption = rfs.entriesAtLocked(this.entries, generation);
      if (entriesOption === null) return null;
      const entries = entriesOptionAsEntries(entriesOption);
      if (entries === null) return null;
      return entries.get(query);
    } finally {
      mutexGuardDrop(lock);
    }
  }

  /**
   * As-cached listing access with no generation check and no locking.
   * Scalar fields (`fd`, `dir`) may be read through this unlocked; the
   * `.data` map must only be probed/iterated while `entriesMutex` is held
   * (a concurrent stale-generation re-read rewrites it in place).
   */
  getEntriesConst(this: Pinned<DirInfo>): Pinned<DirEntry> | null {
    const filesystem = FileSystem.instance();
    const index = this.entries;
    const self = entriesMapInner(true);
    if (index === NOT_FOUND || index === UNASSIGNED) return null;
    const at = indexTypeIndex(index);
    const toItem: Aim<EntriesOption> | null = new ToItem<EntriesOption>(self.values, at);
    if (toItem === null) return null;
    return entriesOptionAsEntries(aimed(toItem));
  }

  getParent(this: Pinned<DirInfo>): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    "use inline";
    return refAtIndex(this.parent);
  }

  /**
   * Handle to the enclosing browser-scope `DirInfo` slot. Frequently
   * resolves back to *this* slot, which is why a
   * `Copy` arena handle (not `&mut`) is returned — overlapping shared
   * reads through `DirInfoRef::deref` are sound.
   */
  getEnclosingBrowserScope(this: Pinned<DirInfo>): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    return refAtIndex(this.enclosingBrowserScope);
  }
}

const DIR_INFO_MAP: Gc<Ref<Pinned<BSSMapInner<Pinned<DirInfo>>> | null>> = new Ref<Pinned<BSSMapInner<Pinned<DirInfo>>> | null>(
  newAtomicCell<Pinned<BSSMapInner<Pinned<DirInfo>>> | null>(null),
);

/**
 * Raw pointer to the lazy DirInfo BSSMap singleton. Callers reborrow
 * per-access under the resolver mutex — PORTING.md §Global mutable state.
 */
export function hashMapInstance(): Pinned<BSSMapInner<Pinned<DirInfo>>> | null {
  "use inline";
  const p = DIR_INFO_MAP.value;
  if (p !== null) return p;
  return hashMapInstanceInit();
}

function hashMapInstanceInit(): Pinned<BSSMapInner<Pinned<DirInfo>>> | null {
  "use cold";
  // First access: initialize and publish. Resolver init is single-threaded
  // in practice, but use CAS so a race (if it ever happens) doesn't tear
  // the pointer; the loser's `init()` result is leaked, which is fine for
  // a process-lifetime BSS-backed singleton.
  const new_ = BSSMapInner.init();
  const result = caught(() => atomicCellCompareExchange(DIR_INFO_MAP, null, new_), ThrownOptionNonNullBSSMapInnerDirInfo2048True);
  if (!(result instanceof ThrownOptionNonNullBSSMapInnerDirInfo2048True)) return new_;
  const existing = result.error;
  return existing!;
}

/**
 * Look up a `DirInfo` slot in the process-lifetime BSSMap singleton by index
 * and wrap it as a `DirInfoRef`. Single `unsafe` deref site for
 * `hashMapInstance()` index reads; `getParent` /
 * `getEnclosingBrowserScope` route through here so callers stay safe.
 */
function refAtIndex(index: IndexType): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
  "use inline";
  const slot = hashMapInstance()!.atIndex(index);
  return slot !== null ? dirInfoRefFromSlot(slot) : null;
}

export function flagsSetPresent(self: Flags, flag: Flags, present: boolean): Flags {
  "use inline";
  if (present) self |= flag;
  else self &= ~flag & 255;
  return self;
}

/**
 * Insert `value` at `result`'s slot and return a retag-durable slot pointer
 * (see `slotPtrAt`). Takes a raw map pointer, not `&mut self`: a
 * protected `&mut` receiver would be invalidated when `slotPtrAt` goes
 * through the singleton's root tag.
 */
export function putSlot(
  map: Pinned<BSSMapInner<Pinned<DirInfo>>> | null,
  result: Ref<Result>,
  value: Pinned<DirInfo>,
): Pinned<DirInfo> | null {
  "use inline";
  map!.put(result, value);
  return defined(slotPtrAt(result.value.index));
}

/** This directory has a node_modules subdirectory */
export const FLAGS_HasNodeModules: Flags = 1 << 1;

export const FLAGS_InsideNodeModules: Flags = 1 << 2;

/** This directory is a node_modules directory */
export const FLAGS_IsNodeModules: Flags = 1 << 0;

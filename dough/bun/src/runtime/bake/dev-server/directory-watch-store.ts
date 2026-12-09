"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept, startsWithText } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { addressOfBytes, ch } from "dough";
import { Loader } from "../../../ast/loader.ts";
import { genericIndexGet } from "../../../bun-core/util.ts";
import { Graph } from "../../../bundler/bundle-v2.ts";
import { StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { dirnameOrRoot, isAbsolute, withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { FileKind } from "./index.ts";
import type { DevServer } from "./render.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { WatcherImplWatcher } from "../../../watcher/watcher.ts";

/**
 * `DevServer.DirectoryWatchStore` — sparse map of directories under watch
 * for resolution-failure recovery.
 *
 * When a file fails to import a relative path, directory watchers are added
 * so that when a matching file is created, the dependencies can be rebuilt.
 * This handles HMR cases where a user writes an import before creating the
 * file, or moves files around. Not thread-safe.
 *
 * Known gap: when the importing file fixes its resolution (the failing
 * import is removed or renamed), nothing walks this store to release the
 * now-unneeded watcher; it stays until the directory changes or the file
 * is evicted from the incremental graph.
 */
export class DirectoryWatchStore implements Value {
  constructor(
    readonly watches: Inline<Pinned<StringArrayHashMap<Entry>>>,
    readonly dependencies: Inline<Pinned<Vec<Pinned<Dep>>>>,
    /** Dependencies cannot be re-ordered. This list tracks what indexes are free. */
    readonly dependenciesFreeList: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): DirectoryWatchStore {
    return new DirectoryWatchStore(this.watches.moved(), this.dependencies.moved(), this.dependenciesFreeList.moved());
  }

  become(this: Pinned<DirectoryWatchStore>, other: DirectoryWatchStore): void {
    this.watches.become(other.watches);
    this.dependencies.become(other.dependencies);
    this.dependenciesFreeList.become(other.dependenciesFreeList);
  }

  static default(): Pinned<DirectoryWatchStore> {
    "use inline";
    return new DirectoryWatchStore(StringArrayHashMap.default2(), new Vec<Pinned<Dep>>(), new Vec<u32>());
  }

  /** Returns a dependency slot to the free list so it can be reused. */
  freeDependencyIndex(this: Pinned<DirectoryWatchStore>, index: u32): void {
    "use inline";
    // Zero out the slot so DevServer.deinit/memoryCost — which iterate
    // `dependencies` without consulting the free list — do not touch the
    // freed allocation or stale borrowed pointers.
    this.dependencies.room[index] = Dep.default();
    if (index === this.dependencies.length - 1) {
      this.dependencies.truncate(this.dependencies.length - 1);
      return;
    }
    this.dependenciesFreeList.push(index);
  }

  /**
   * Appends a dependency into the first free slot, returning its index.
   * Capacity for one element must already be ensured.
   */
  appendDepAssumeCapacity(this: Pinned<DirectoryWatchStore>, dep: Pinned<Dep>): u32 {
    const index = this.dependenciesFreeList.length > 0 ? this.dependenciesFreeList.pop() : null;
    if (index !== null) {
      this.dependencies.room[index] = dep;
      return index;
    }
    const index2 = this.dependencies.length;
    this.dependencies.push(dep);
    return index2;
  }
}

/** Expects dependency list to be already freed. */
export function freeDirectoryWatch(self: DevServer, entryIndex: usize): void {
  const store = self.directoryWatchers;
  const entry = store.watches.inner.getValues<Entry, Vec<Entry>, Entry>()[entryIndex];
  self.bunWatcher.value.removeAtIndex(entry.watchIndex);
  // The Box key drops on swap_remove_at.
  store.watches.inner.swapRemoveAtVec(entryIndex);
  if (store.watches.inner.len() === 0) {
    // Every remaining dependency slot must be in the free list.
    store.dependencies.length = 0;
    store.dependenciesFreeList.length = 0;
  }
}

/** `DirectoryWatchStore.Entry` — per-watched-directory state. */
export class Entry implements Value {
  constructor(
    /** `Dep.Index` — head of the singly-linked dep chain for this dir. */
    readonly firstDep: u32,
    /** To pass to `Watcher.removeAtIndex`. */
    readonly watchIndex: u32,
  ) {}

  withFirstDep(value: u32): Entry {
    "use inline";
    return new Entry(value, this.watchIndex);
  }

  static default(): Entry {
    return Entry.default2();
  }

  static default2(): Entry {
    return new Entry(0, 0);
  }
}

/** `DirectoryWatchStore.Dep` — one resolution-failure to retry on dir change. */
export class Dep implements Value {
  constructor(
    public next: u32 | null,
    /**
     * The file used. BORROWED slice into `IncrementalGraph.bundledFiles`
     * key storage; compared by *pointer identity*. The graph calls
     * `removeDependenciesForFile` before freeing the key, so the slice
     * outlives every read — `RawSlice` invariant.
     */
    readonly sourceFilePath: Bytes,
    /** The specifier that failed. Allocated memory. */
    readonly specifier: Bytes,
  ) {}

  static default(): Pinned<Dep> {
    return new Dep(null, OF_TEXT_TABLE, NOTHING);
  }
}

/**
 * Registers a directory watch so that a failed import resolution is
 * retried when the containing directory changes. Takes a `pathOfSpecifier`.
 */
export function trackResolutionFailure(self: DevServer, importSource: Bytes, specifier: Bytes, renderer: Graph, loader: Loader): void {
  // When it does not resolve to a file path, there is nothing to track.
  if (specifier.length === 0) return;
  if (!isAbsolute(importSource)) return;
  // Imports in CSS can resolve to relative files without './'
  // Imports in HTML can resolve to project-relative paths by
  // prefixing with '/', but that is done in HTMLScanner.
  // Multiple parts of DevServer rely on the fact that these
  // loaders do not depend on importing other files.
  switch (loader) {
    case Loader.Tsx:
    case Loader.Ts:
    case Loader.Jsx:
    case Loader.Js:
      if (!(startsWithText(specifier, "./") || startsWithText(specifier, "../"))) return;
      break;
    case Loader.Css:
    case Loader.Html:
      break;
  }
  const joined = pinned(GenericPath.resolve([dirnameOrRoot(importSource), specifier]));
  // The `importSource` parameter is not a stable string. Since the
  // import source will be added to IncrementalGraph anyways, this is a
  // great place to share memory.
  const dir = withoutTrailingSep(dirnameOrRoot(joined.asSlice()));
  const ownedFilePath =
    renderer === Graph.Client
      ? self.graphs.client.insertEmpty(importSource, FileKind.Unknown).key
      : self.graphs.server.insertEmpty(importSource, FileKind.Unknown).key;
  insertDirectoryWatch(self, dir, ownedFilePath, specifier);
}

/**
 * `dirNameToWatch` is cloned; `filePath` must outlive the watch;
 * `specifier` is cloned.
 */
function insertDirectoryWatch(self: DevServer, dirNameToWatch: Bytes, filePath: Bytes, specifier: Bytes): void {
  // TODO: watch the parent dir too.
  const store = self.directoryWatchers;
  if (store.dependenciesFreeList.length === 0) store.dependencies.reserve(1);
  const gop = pinned(store.watches.getOrPutVec(dirNameToWatch, Entry));
  const { index: gopIndex, foundExisting } = gop;
  let specifierCloned: Bytes;
  if (specifier[0] === ch(".") || isAbsolute(specifier)) {
    specifierCloned = kept(specifier);
  } else {
    const v = pinned(new Buf(2 + specifier.length));
    v.addShort(0x2f2en, 2);
    v.add(specifier);
    specifierCloned = v.bytes();
  }
  // errdefer free(specifier_cloned) — handled by Drop on `?` paths.
  if (foundExisting) {
    const prevFirst: u32 | null = store.watches.inner.getValues<Entry, Vec<Entry>, Entry>()[gopIndex].firstDep;
    // Every rebuild of a file reports its failed imports again.
    let index: u32 | null = prevFirst;
    for (;;) {
      if (index === null) break;
      const dep: Pinned<Dep> = store.dependencies.room[index];
      if (addressOfBytes(dep.sourceFilePath) === addressOfBytes(filePath) && isSame(dep.specifier, specifierCloned)) return;
      index = dep.next;
    }
    const dep = store.appendDepAssumeCapacity(new Dep(prevFirst, filePath, specifierCloned));
    const all = store.watches.inner.valuesMut();
    all[gopIndex] = all[gopIndex].withFirstDep(dep);
    return;
  }
  const result = caught(
    () => self.bunWatcher.value.addDirectory(dirNameToWatch, WatcherImplWatcher.getHash(dirNameToWatch)),
    ThrownSysErrorError,
  );
  if (!!(result instanceof ThrownSysErrorError)) {
    // TODO: watch the parent of a directory that does not exist yet (BUN-10968).
    store.watches.inner.swapRemoveAtVec(gopIndex);
    // ignoring watch errors.
    return;
  }
  const watchIndex = result as u32;
  const dep = store.appendDepAssumeCapacity(new Dep(null, filePath, specifierCloned));
  const next = new Entry(dep, watchIndex);
  store.watches.inner.valuesMut()[gopIndex] = next;
}

/**
 * Removes all dependencies whose `sourceFilePath` is the exact slice
 * of `file`'s key, compared by *pointer identity* since the slice is shared
 * with `IncrementalGraph.bundledFiles`. Called before IncrementalGraph
 * frees a file's key string so no `Dep` is left holding a dangling pointer.
 */
export function removeDependenciesForFile(self: DevServer, file: u32): void {
  if (self.directoryWatchers.watches.inner.count() === 0) return;
  const filePath = self.graphs.client.bundledFiles.inner.getKeys()[genericIndexGet<u32>(file)];
  // Iterate in reverse since `freeDirectoryWatch` uses `swapRemoveAt`.
  let watchIndex: usize = self.directoryWatchers.watches.inner.count();
  while (watchIndex > 0) {
    watchIndex--;
    const store = self.directoryWatchers;
    let newChain: u32 | null = null as u32 | null;
    let it: u32 | null = store.watches.inner.getValues<Entry, Vec<Entry>, Entry>()[watchIndex].firstDep;
    for (;;) {
      const index: u32 | null = it;
      if (index === null) break;
      const depNext: u32 | null = store.dependencies.room[index].next;
      const depPath = store.dependencies.room[index].sourceFilePath;
      it = depNext;
      // Pointer-identity comparison.
      if (addressOfBytes(depPath) === addressOfBytes(filePath)) {
        store.freeDependencyIndex(index);
      } else {
        store.dependencies.room[index].next = newChain;
        newChain = index as u32 | null;
      }
    }
    if (newChain !== null) {
      const all = store.watches.inner.valuesMut();
      all[watchIndex] = all[watchIndex].withFirstDep(newChain);
    } else {
      freeDirectoryWatch(self, watchIndex);
    }
  }
}

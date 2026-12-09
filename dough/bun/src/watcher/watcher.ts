"use on demand";
import { Buf, listed } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray } from "dough";
import { trimRight } from "../bun-alloc/index.ts";
import { ATOMIC_FILE_WATCHER, WATCH_DIRECTORIES } from "../bun-core/feature-flags.ts";
import { contains } from "../bun-core/string/immutable.ts";
import { MultiArrayListWatchItem } from "../collections/index.ts";
import { sortSliceBy } from "../collections/index-sort.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { newAtomicCell } from "../model/core/atomic-cell.ts";
import { BoundedArrayAligned } from "../model/core/bounded-array.ts";
import { dirWithTrailingSlash } from "../model/paths/fs.ts";
import { wake } from "../model/watcher/watcher-impl.ts";
import { PathName } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import type { File } from "../sys/file.ts";
import { CloseOnDrop, O_CLOEXEC, RDONLY, openDirAbsolute } from "../sys/index.ts";
import { GuardedBy } from "../threading/guarded.ts";
import { INotifyWatcher } from "./inotify-watcher.ts";
import { init, writeEvents } from "./watcher-trace.ts";
import { hash } from "../wyhash/index.ts";

export abstract class WatcherContext {
  abstract onFileUpdate(
    a: Lasting<WatchEvent[]>,
    b: Lasting<Bytes[]>,
    c: Pinned<MultiArrayListWatchItem>,
    d: Pinned<BoundedArrayAligned<u32, 8096>>,
  ): void;
}

const APPEND_DIRECTORY_ASSUME_CAPACITY_TABLE: Bytes = listed([0, ch("/")]);

export type Op = u8;

export const MAX_COUNT: usize = 128;
export const REQUIRES_FILE_DESCRIPTORS: boolean = false;

/**
 * True if events match watch items by path, so an item keeps working after its file is deleted
 * and recreated.
 */
export const WATCHES_BY_PATH: boolean = false;

function internalBitFlagsDefault(): u8 {
  return 0;
}

export const WATCH_OPEN_FLAGS: i32 = RDONLY | O_CLOEXEC;
const NO_WATCH_ITEM: u32 = 0xffffffff;

/** What the watcher thread shares with the threads that add files. */
export class WatcherImplWatcher implements Value {
  constructor(
    readonly platform: INotifyWatcher,
    /** Locked while a `WatcherContext` method runs. */
    readonly state: Inline<Pinned<GuardedBy<Pinned<State>, State>>>,
    readonly cwd: Bytes,
    /** Cleared when the `OwnedWatcher` drops, polled by `watch_loop`. */
    public running: boolean,
  ) {}

  /** Does not start the watcher thread. */
  static init(ctx: WatcherContext, topLevelDir: Bytes): Pinned<OwnedWatcher> {
    const thread = pinned(new WatcherThread(new Array<WatchEvent>(128).fill(WatchEvent.default()), ctx));
    // Changes made before the first read are not reported. `watch_loop` retries and reports a failure.
    const this_ = pinned(
      new WatcherImplWatcher(
        /* platform */ INotifyWatcher.new(topLevelDir),
        GuardedBy.newState(State.new(thread)).moved(),
        /* cwd */ topLevelDir,
        /* running */ newAtomicCell<boolean>(true),
      ),
    );
    // Initialize trace file if BUN_WATCHER_TRACE env var is set
    init();
    return new OwnedWatcher(this_);
  }

  /** Hands `watch_events[..event_count]` to the trace writer and to `onFileUpdate`. */
  dispatchFileUpdates(
    this: Pinned<WatcherImplWatcher>,
    thread: Pinned<WatcherThread>,
    eventCount: usize,
    changedFiles: Lasting<Bytes[]>,
  ): void {
    using made = this.state.lock();
    const state = made.unsynchronizedValue;
    if (!this.running) return;
    const events = subarray(thread.watchEvents, 0, eventCount);
    writeEvents(state.watchlist, events, changedFiles);
    thread.ctx.onFileUpdate(events, changedFiles, state.watchlist, state.evictions);
    this.flushEvictions(state);
  }

  static getHash(filepath: Bytes): u32 {
    return int(hash(filepath) & 0xffffffffn);
  }

  flushEvictions(this: Pinned<WatcherImplWatcher>, state: Pinned<State>): void {
    const evictions = state.evictions;
    if (evictions.constSlice().length === 0) return;
    const watchlist = state.watchlist;
    // swapRemove messes up the order
    // But, it only messes up the order if any elements in the list appear after the item being removed
    // So if we just sort the list by the biggest index first, that should be fine
    sortSliceBy<u32>(evictions.slice(), (a, b) => orderOf(b, a));
    let lastItem: u32 = NO_WATCH_ITEM;
    for (const item of evictions.constSlice()) {
      // Stale udata from a kevent can point past the compacted watchlist.
      if (item === lastItem || watchlist.len <= item) continue;
      const watchItem = pinned(
        new WatchItem(
          watchlist.filePath.room[item],
          watchlist.hash.room[item],
          watchlist.file.room[item],
          watchlist.parentHash.room[item],
          watchlist.kind.room[item],
          watchlist.eventlistIndex.room[item],
        ),
      );
      watchlist.filePath.swapRemove(item);
      watchlist.hash.swapRemove(item);
      watchlist.file.swapRemove(item);
      watchlist.parentHash.swapRemove(item);
      watchlist.kind.swapRemove(item);
      watchlist.eventlistIndex.swapRemove(item);
      watchlist.len--;
      watchItem.dropSelf();
      // swapRemove put a different entry at `item`, but its kqueue registration still
      // carries its old `udata` (= pre-swap index). Rewrite it so subsequent kevents
      // route to the right module; EV_ADD on an existing (ident, filter) replaces in
      // place. See #29524.
      lastItem = item;
    }
    evictions.clear();
  }

  appendFileAssumeCapacity(
    this: Pinned<WatcherImplWatcher>,
    watchlist: Pinned<MultiArrayListWatchItem>,
    file: Pinned<CloseOnDrop> | null,
    filePath: Bytes,
    toStatic: (a: Bytes) => Cow<Bytes, Pinned<Buf>>,
    hash: u32,
    parentHash: u32,
  ): void {
    let fileLives = true;
    try {
      // on windows we can only watch items that are in the directory tree of the top level dir
      const self = pinned(GenericPath.fromU8(filePath));
      const eventlistIndex = this.platform.watchPath(self.asSlice());
      const cow = toStatic(filePath);
      fileLives = false;
      const row = pinned(new WatchItem(/* filePath */ cow, hash, file, parentHash, WatchItemKind.File, eventlistIndex));
      watchlist.filePath.push(row.filePath);
      watchlist.hash.push(row.hash);
      watchlist.file.push(row.file);
      watchlist.parentHash.push(row.parentHash);
      watchlist.kind.push(row.kind);
      watchlist.eventlistIndex.push(row.eventlistIndex);
      watchlist.len++;
      return;
    } finally {
      if (fileLives && file !== null) file.drop();
    }
  }

  appendDirectoryAssumeCapacity(
    this: Pinned<WatcherImplWatcher>,
    watchlist: Pinned<MultiArrayListWatchItem>,
    filePath: Bytes,
    toStatic: (a: Bytes) => Cow<Bytes, Pinned<Buf>>,
    hash: u32,
  ): u32 {
    const dir = pinned(CloseOnDrop.new(openDirAbsolute(filePath)));
    let dirLives = true;
    try {
      // On Windows `O.DIRECTORY` also asks for `FILE_TRAVERSE`.
      const parentHash = WatcherImplWatcher.getHash(dirWithTrailingSlash(PathName.init(filePath)));
      const trimmed = filePath.length > 1 ? trimRight(filePath, APPEND_DIRECTORY_ASSUME_CAPACITY_TABLE) : filePath;
      let eventlistIndex: i32;
      try {
        const self = pinned(GenericPath.fromU8(trimmed));
        eventlistIndex = this.platform.watchDir(self.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(e.error.withPath(filePath));
      }
      const cow = toStatic(filePath);
      dirLives = false;
      const row = pinned(new WatchItem(/* filePath */ cow, hash, /* file */ dir, parentHash, WatchItemKind.Directory, eventlistIndex));
      watchlist.filePath.push(row.filePath);
      watchlist.hash.push(row.hash);
      watchlist.file.push(row.file);
      watchlist.parentHash.push(row.parentHash);
      watchlist.kind.push(row.kind);
      watchlist.eventlistIndex.push(row.eventlistIndex);
      watchlist.len++;
      return (watchlist.len - 1) >>> 0;
    } finally {
      if (dirLives) dir.drop();
    }
  }

  appendFile(
    this: Pinned<WatcherImplWatcher>,
    watchlist: Pinned<MultiArrayListWatchItem>,
    file: Pinned<CloseOnDrop> | null,
    filePath: Bytes,
    toStatic: (a: Bytes) => Cow<Bytes, Pinned<Buf>>,
    hash: u32,
  ): void {
    let fileLives = true;
    try {
      const pathname = PathName.init(filePath);
      const parentDir = dirWithTrailingSlash(pathname);
      const parentDirHash = WatcherImplWatcher.getHash(parentDir);
      const appendParentDir = WATCH_DIRECTORIES && this.isEligibleDirectory(parentDir) && indexOf(watchlist, parentDirHash) === null;
      // Abort on OOM:
      // `MultiArrayList.ensureUnusedCapacity` returns `Err(AllocError)` on
      // allocation failure (does NOT abort), so discarding it would let the
      // following `appendAssumeCapacity` write past capacity.
      const more = 1 + bitOf(appendParentDir);
      watchlist.filePath.reserve(more);
      watchlist.hash.reserve(more);
      watchlist.file.reserve(more);
      watchlist.parentHash.reserve(more);
      watchlist.kind.reserve(more);
      watchlist.eventlistIndex.reserve(more);
      if (appendParentDir) {
        let result: u32;
        try {
          result = this.appendDirectoryAssumeCapacity(watchlist, parentDir, toStatic, parentDirHash);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownSysErrorError(e.error.withPath(parentDir));
        }
      }
      try {
        fileLives = false;
        this.appendFileAssumeCapacity(watchlist, file, filePath, toStatic, hash, parentDirHash);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(e.error.withPath(filePath));
      }
      return;
    } finally {
      if (fileLives && file !== null) file.drop();
    }
  }

  isEligibleDirectory(this: Pinned<WatcherImplWatcher>, dir: Bytes): boolean {
    "use inline";
    return contains(dir, this.cwd) && !contains(dir, letters("node_modules"));
  }

  addDirectory(this: Pinned<WatcherImplWatcher>, filePath: Bytes, hash: u32): u32 {
    return this.addDirectoryWith(filePath, copyPath, hash);
  }

  addDirectoryWith(this: Pinned<WatcherImplWatcher>, filePath: Bytes, toStatic: (a: Bytes) => Cow<Bytes, Pinned<Buf>>, hash: u32): u32 {
    using made = this.state.lock();
    const watchlist = made.unsynchronizedValue.watchlist;
    const idx = indexOf(watchlist, hash);
    if (idx !== null) return idx >>> 0;
    watchlist.filePath.reserve(1);
    watchlist.hash.reserve(1);
    watchlist.file.reserve(1);
    watchlist.parentHash.reserve(1);
    watchlist.kind.reserve(1);
    watchlist.eventlistIndex.reserve(1);
    return this.appendDirectoryAssumeCapacity(watchlist, filePath, toStatic, hash);
  }

  /**
   * Lazily watch a file by path (slow path).
   *
   * This function is used when a file needs to be watched but was not
   * encountered during the normal import graph traversal. On macOS, it
   * opens a file descriptor with O_EVTONLY to obtain an inode reference.
   *
   * Thread-safe: uses internal locking to prevent race conditions.
   *
   * Returns:
   * - true if the file is successfully added to the watchlist or already watched
   * - false if the file cannot be opened or added to the watchlist
   */
  addFileByPathSlow(this: Pinned<WatcherImplWatcher>, filePath: Bytes): boolean {
    if (filePath.length === 0) return false;
    const hash = WatcherImplWatcher.getHash(filePath);
    const made = this.state.lock();
    let holds: boolean;
    try {
      holds = indexOf(made.unsynchronizedValue.watchlist, hash) !== null;
    } finally {
      made.drop();
    }
    if (holds) return true;
    // Only open fd if we might need it
    const file: Pinned<File> | null = null as Pinned<File> | null;
    let fileLives = true;
    try {
      let result: true | ThrownSysErrorError;
      try {
        fileLives = false;
        this.addFile(file, filePath, hash);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      return !(result instanceof ThrownSysErrorError);
    } finally {
      if (fileLives && file !== null) file.drop();
    }
  }

  /** Closes `file` unless the watchlist keeps it. */
  addFile(this: Pinned<WatcherImplWatcher>, file: Pinned<File> | null, filePath: Bytes, hash: u32): void {
    "use inline";
    this.addFileWith(file, filePath, copyPath, hash);
  }

  /** `addFile` without the copy of the path. */
  addFileStatic(this: Pinned<WatcherImplWatcher>, file: Pinned<File> | null, filePath: Bytes, hash: u32): void {
    "use inline";
    this.addFileWith(
      file,
      filePath,
      a => {
        return { kind: CowKind.Borrowed, value: a };
      },
      hash,
    );
  }

  addFileWith(
    this: Pinned<WatcherImplWatcher>,
    file: Pinned<File> | null,
    filePath: Bytes,
    toStatic: (a: Bytes) => Cow<Bytes, Pinned<Buf>>,
    hash: u32,
  ): void {
    const file2: Pinned<CloseOnDrop> | null = file !== null ? CloseOnDrop.from(file) : null;
    let file2Lives = true;
    try {
      using made = this.state.lock();
      const watchlist = made.unsynchronizedValue.watchlist;
      const index = indexOf(watchlist, hash);
      if (index !== null) {
        if (ATOMIC_FILE_WATCHER) {
          // Upgrade a path-only entry (`addFileByPathSlow` inserts
          // fd-less, e.g. the `--hot` entrypoint) so `hot_reloader`'s
          // directory-event recovery sees a valid fd. A valid stored fd
          // is never replaced.
          const all = multiArrayListItemsFileMut(watchlist);
          if (all[index] === null) {
            file2Lives = false;
            all[index] = file2;
          }
        }
        return;
      }
      file2Lives = false;
      this.appendFile(watchlist, file2, filePath, toStatic, hash);
      return;
    } finally {
      if (file2Lives && file2 !== null) file2.drop();
    }
  }

  /** Queues `index` for the next `flushEvictions`. */
  removeAtIndex(this: Pinned<WatcherImplWatcher>, index: u32): void {
    using made = this.state.lock();
    made.unsynchronizedValue.evictions.appendAssumeCapacity(index);
  }

  onMaybeWatchDirectory(this: Pinned<WatcherImplWatcher>, filePath: Bytes): void {
    // We don't want to watch:
    // - Directories outside the root directory
    // - Directories inside node_modules
    if (!contains(filePath, letters("node_modules")) && contains(filePath, this.cwd)) {
      const hash = WatcherImplWatcher.getHash(filePath);
      let result: u32 | ThrownSysErrorError;
      try {
        result = this.addDirectoryWith(
          filePath,
          a => {
            return { kind: CowKind.Borrowed, value: a };
          },
          hash,
        );
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
    }
  }
}

/** Ends the watcher thread when it drops. The context is not called after that. */
export class OwnedWatcher implements Value {
  constructor(public value: Pinned<WatcherImplWatcher>) {}

  moved(): OwnedWatcher {
    return new OwnedWatcher(this.value);
  }

  become(this: Pinned<OwnedWatcher>, other: OwnedWatcher): void {
    this.value = other.value;
  }

  drop(this: Pinned<OwnedWatcher>): void {
    "use inline";
    using state = this.value.state.lock();
    this.value.running = false;
    wake(this.value);
  }

  [Symbol.dispose](this: Pinned<OwnedWatcher>): void {
    "use inline";
    this.drop();
  }
}

export class State implements Value {
  constructor(
    readonly watchlist: Inline<Pinned<MultiArrayListWatchItem>>,
    readonly evictions: Inline<Pinned<BoundedArrayAligned<u32, 8096>>>,
    /** `Some` until `thread_main` takes it. */
    public thread: Pinned<WatcherThread> | null,
  ) {}

  moved(): State {
    return new State(this.watchlist.moved(), this.evictions.moved(), this.thread);
  }

  static new(thread: Pinned<WatcherThread>): Pinned<State> {
    return new State(
      new MultiArrayListWatchItem(
        /* filePath */ new Vec<Cow<Bytes, Pinned<Buf>>>(),
        /* hash */ new Vec<u32>(),
        /* file */ new Vec<Pinned<CloseOnDrop> | null>(),
        /* parentHash */ new Vec<u32>(),
        new Vec<WatchItemKind>(),
        /* eventlistIndex */ new Vec<i32>(),
        /* len */ 0,
      ),
      BoundedArrayAligned.new(8096),
      thread,
    );
  }
}

/** What only the watcher thread uses. */
export class WatcherThread implements Value {
  constructor(
    readonly watchEvents: Inline<Lasting<WatchEvent[]>, 128>,
    readonly ctx: WatcherContext,
  ) {}
}

export const OP_CREATE: Op = 1 << 5;
export const OP_DELETE: Op = 1 << 0;
const OP_METADATA: Op = 1 << 1;
export const OP_MOVE_TO: Op = 1 << 4;
export const OP_RENAME: Op = 1 << 2;
export const OP_WRITE: Op = 1 << 3;

function indexOf(watchlist: Pinned<MultiArrayListWatchItem>, hash: u32): usize | null {
  "use inline";
  const all = multiArrayListItemsHash(watchlist);
  return positionFrom(0, all.length, i => all[i] === hash);
}

function copyPath(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Owned, value: pinned(Buf.of(path)) };
}

export class WatchEvent implements Value {
  constructor(
    readonly index: u32,
    readonly op: Op,
    readonly nameOff: u8,
    readonly nameLen: u8,
  ) {}

  withNameOff(value: u8): WatchEvent {
    "use inline";
    return new WatchEvent(this.index, this.op, /* nameOff */ value, this.nameLen);
  }

  withNameLen(value: u8): WatchEvent {
    "use inline";
    return new WatchEvent(this.index, this.op, this.nameOff, /* nameLen */ value);
  }

  withOp(value: Op): WatchEvent {
    "use inline";
    return new WatchEvent(this.index, /* op */ value, this.nameOff, this.nameLen);
  }

  static default(): WatchEvent {
    return new WatchEvent(/* index */ 0, /* op */ internalBitFlagsDefault(), /* nameOff */ 0, /* nameLen */ 0);
  }

  /** Names of the changed files inside a watched directory. Only inotify reports them. */
  names(buf: Lasting<Bytes[]>): Lasting<Bytes[]> {
    "use inline";
    if (this.nameLen === 0) return [];
    return subarray(buf, this.nameOff, this.nameOff + this.nameLen);
  }

  static sortByIndex(event: WatchEvent, rhs: WatchEvent): int {
    return orderOf(event.index, rhs.index);
  }

  merge(other: WatchEvent): WatchEvent {
    "use inline";
    let self: WatchEvent = this;
    self = self.withNameLen((self.nameLen + other.nameLen) & 255);
    self = self.withOp(opMerge(self.op, other.op));
    return self;
  }
}

function opMerge(before: Op, after: Op): Op {
  return before | after;
}

/** Lowercase name mapping for `Op` flags (used for trace output). */
export const OP_NAMES: Lasting<[Op, string][]> = [
  [OP_DELETE, "delete"],
  [OP_METADATA, "metadata"],
  [OP_RENAME, "rename"],
  [OP_WRITE, "write"],
  [OP_MOVE_TO, "move_to"],
  [OP_CREATE, "create"],
];

class WatchItem implements Value {
  constructor(
    readonly filePath: Cow<Bytes, Pinned<Buf>>,
    public hash: u32,
    /** Closing it ends a kqueue watch. */
    readonly file: Pinned<CloseOnDrop> | null,
    readonly parentHash: u32,
    readonly kind: WatchItemKind,
    readonly eventlistIndex: i32,
  ) {}

  dropSelf(this: Pinned<WatchItem>): void {
    const file = this.file;
    if (file !== null) file.drop();
  }
}

export const enum WatchItemKind {
  File,
  Directory,
}

export function multiArrayListItemsFilePath(self: Pinned<MultiArrayListWatchItem>): Lasting<Cow<Bytes, Pinned<Buf>>[]> {
  return self.filePath.all();
}

export function multiArrayListItemsHash(self: Pinned<MultiArrayListWatchItem>): Lasting<u32[]> {
  return self.hash.all();
}

export function multiArrayListItemsFile(self: Pinned<MultiArrayListWatchItem>): Lasting<(Pinned<CloseOnDrop> | null)[]> {
  return self.file.all();
}

function multiArrayListItemsFileMut(self: Pinned<MultiArrayListWatchItem>): Lasting<(Pinned<CloseOnDrop> | null)[]> {
  return self.file.all();
}

export function multiArrayListItemsParentHash(self: Pinned<MultiArrayListWatchItem>): Lasting<u32[]> {
  return self.parentHash.all();
}

export function multiArrayListItemsKind(self: Pinned<MultiArrayListWatchItem>): Lasting<WatchItemKind[]> {
  return self.kind.all();
}

export function multiArrayListItemsEventlistIndex(self: Pinned<MultiArrayListWatchItem>): Lasting<i32[]> {
  return self.eventlistIndex.all();
}

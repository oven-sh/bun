"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../rust/bytes.ts";
import { USIZE_MAX, caught, failureOf, orNull, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, aimed, boxed } from "../../rust/pointers.ts";
import { absent } from "../../rust/system.ts";
import { Vec, filled, only, pinned } from "../../rust/vec.ts";
import { Relaxed, ch, subarray } from "dough";
import { ThrownResolverErrorError } from "../ahead.ts";
import { Level, levelAtLeast } from "../ast/index.ts";
import { Loader } from "../ast/loader.ts";
import { IS_KQUEUE } from "../bun-core/env.ts";
import { handleOom, handleOom2 } from "../bun-core/global.ts";
import { Destination, enableAnsiColorsStdout, printTintedTo } from "../bun-core/output.ts";
import { FD_INVALID, fdCwd, zBoxAsZstr } from "../bun-core/util.ts";
import type { Transpiler } from "../bundler/transpiler.ts";
import { type StringArrayHashMap, StringHashMap, StringSet } from "../collections/array-hash-map.ts";
import type { MultiArrayListWatchItem } from "../collections/index.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { CONTEXT_ID_NONE, type ContextId } from "../event-loop/concurrent-task.ts";
import type { VirtualMachine } from "./virtual-machine.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { exit } from "../model/core.ts";
import type { BoundedArrayAligned } from "../model/core/bounded-array.ts";
import { flush } from "../model/core/output.ts";
import { reloadProcess } from "../model/core/util.ts";
import { armWatchReloadGraceTimer } from "../model/jsc/hot-reloader.ts";
import { persistNow } from "../model/jsc/node-compile-cache.ts";
import { watchKillSignalHasListeners } from "../model/jsc/posix-signal-handle.ts";
import { vmHandlePost_HotReloadTask } from "../model/jsc/vm-handle.ts";
import type { DirEntry } from "../model/resolver/fs-full.ts";
import { bustDirCacheIn } from "../model/resolver/resolver.ts";
import { start } from "../model/watcher/watcher-impl.ts";
import { HotReload } from "../options-types/context.ts";
import { PathName, basename, dirname } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { BackRef } from "../ptr/index.ts";
import type { EntryLookup } from "../resolver/fs.ts";
import {
  type EntriesOption,
  EntriesOptionKind,
  FileSystem,
  type RealFS,
  entriesMapInner,
  entriesOptionTryEntries,
} from "../resolver/index.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { access, exists } from "../sys/index.ts";
import { mutexGuardDrop } from "../threading/mutex.ts";
import { runRemovableBody2 } from "../trim/removable-features/index.ts";
import { ThrownWatcherErrorError, errorName } from "../watcher/error.ts";
import {
  OP_DELETE,
  OP_RENAME,
  OP_WRITE,
  type OwnedWatcher,
  WATCHES_BY_PATH,
  type WatchEvent,
  WatchItemKind,
  WatcherContext,
  WatcherImplWatcher,
  multiArrayListItemsFile,
  multiArrayListItemsFilePath,
  multiArrayListItemsHash,
  multiArrayListItemsKind,
  multiArrayListItemsParentHash,
} from "../watcher/watcher.ts";

class HotReloaderAsWatcherContext extends WatcherContext {
  constructor(readonly it: Pinned<HotReloader>) {
    super();
  }

  onFileUpdate(
    a: Lasting<WatchEvent[]>,
    b: Lasting<Bytes[]>,
    c: Pinned<MultiArrayListWatchItem>,
    d: Pinned<BoundedArrayAligned<u32, 8096>>,
  ): void {
    this.it.onFileUpdate(a, b, c, d);
  }
}

/** `bun run` and `bun test` with `--hot` or `--watch`. */
export function enableHotModuleReloading(vm: VirtualMachine, entryPath: Bytes | null, triggerFile: Bytes | null): void {
  if (vm.isWatcherEnabled()) return;
  const reloadImmediately = vm.hotReload === HotReload.Watch;
  const logRef = vm.logRef();
  const base = HotReloader.new(vm.transpiler);
  const reloader = pinned(
    new HotReloader(
      reloadImmediately,
      base.clearScreen,
      base.loaders.moved(),
      /* verbose */ logRef !== null && levelAtLeast(logRef.level, Level.Info),
      MainFile.init(entryPath ?? NOTHING).moved(),
      base.tombstones.moved(),
      new ChangedPaths(triggerFile, StringSet.default()),
    ),
  );
  const watcher = reloader.start();
  vm.transpiler.resolver.watcher = watcher.value;
  const old = vm.bunWatcher;
  vm.bunWatcher = watcher;
  if (old !== null) old.drop();
}

/** `bun build --watch`. */
export function enableHotModuleReloadingForBundler(transpiler: Transpiler): Pinned<OwnedWatcher> {
  "use inline";
  const watcher = HotReloader.new(transpiler).start();
  transpiler.resolver.watcher = watcher.value;
  return watcher;
}

/** `bun test --changed --watch` reruns for these only, not for every change git knows of. */
class ChangedPaths implements Value {
  constructor(
    /** The restarted process reads and deletes it. Nothing is recorded without one. */
    readonly triggerFile: Bytes | null,
    readonly paths: Inline<Pinned<StringSet>>,
  ) {}

  moved(): ChangedPaths {
    return new ChangedPaths(this.triggerFile, this.paths.moved());
  }

  static default(): Pinned<ChangedPaths> {
    return new ChangedPaths(null, StringSet.default());
  }

  record(this: Pinned<ChangedPaths>, path: Bytes): void {
    "use inline";
    if (this.triggerFile !== null && path.length !== 0) {
      this.paths.insert(path);
      handleOom2(true);
    }
  }

  /** Best-effort: if the write fails, the new process falls back to querying git. */
  writeTriggerFile(this: Pinned<ChangedPaths>): void {
    const triggerFile = this.triggerFile;
    if (triggerFile === null) return;
    if (this.paths.isEmpty()) return;
    const buf = pinned(new Buf());
    for (const p of this.paths.keys()) {
      buf.reserve(p.length + 1);
      buf.add(p);
      buf.push(10);
    }
    failureOf(() => File.writeFileFd(fdCwd(), zBoxAsZstr(triggerFile), buf.bytes()), ThrownSysErrorError);
  }
}

class HotReloader implements Value {
  constructor(
    /** Replace the process instead of evaluating the entry point again. */
    readonly reloadImmediately: boolean,
    readonly clearScreen: boolean,
    /** A copy for the watcher thread: the transpiler belongs to another one. */
    readonly loaders: Inline<Pinned<StringArrayHashMap<Loader>>>,
    readonly verbose: boolean,
    readonly main: Inline<Pinned<MainFile>>,
    readonly tombstones: Inline<
      Pinned<StringHashMap<BackRef<EntriesOption, Aim<EntriesOption>>, Vec<BackRef<EntriesOption, Aim<EntriesOption>>>, typeof OfBytes3>>
    >,
    readonly changedPaths: Inline<Pinned<ChangedPaths>>,
  ) {}

  reload(this: Pinned<HotReloader>): void {
    // With --watch-kill-signal listeners registered, reload via the event
    // loop so the JS thread emits them before execve (node runs the child's
    // handlers on kill); otherwise execve immediately (node's default kill).
    if (this.reloadImmediately && !watchKillSignalHasListeners()) {
      persistNow();
      flush();
      this.changedPaths.writeTriggerFile();
      runRemovableBody2(
        () => {
          reloadProcess(this.clearScreen, false);
        },
        () => {
          absent("bun_removable_features::state::abort_for_removed_feature");
        },
        293,
      );
      unreachable();
    }
    const old = Relaxed.add(PENDING_RELOADS, 0, 1);
    vmHandlePost_HotReloadTask(boxed(new HotReloadTask()));
    // The JS thread emits kill-signal listeners then execve; if it's stuck in sync code it
    // never drains the posted task. Arm a one-shot timer that forces the reload after a
    // bounded window (node's watcher SIGKILLs an unresponsive child after its grace period).
    if (this.reloadImmediately) armWatchReloadGraceTimer(this.clearScreen);
  }

  static debug(args: string): void {
    printTintedTo(Destination.Stderr, c => `${c.cyan}watcher${c.r}${c.d}:${c.r} ${args}\n`);
  }

  static new(transpiler: Transpiler): Pinned<HotReloader> {
    return new HotReloader(
      /* reloadImmediately */ true,
      /* clearScreen */ !transpiler.env!.hasSetNoClearTerminalOnReload(!enableAnsiColorsStdout()),
      handleOom<Pinned<StringArrayHashMap<Loader>>>(transpiler.options.loaders.clone()).moved(),
      /* verbose */ false,
      MainFile.default().moved(),
      /* tombstones */ StringHashMap.default2(OfBytes3),
      ChangedPaths.default().moved(),
    );
  }

  start(this: Pinned<HotReloader>): Pinned<OwnedWatcher> {
    const result = caught(
      () => WatcherImplWatcher.init(new HotReloaderAsWatcherContext(this), FileSystem.get().topLevelDir()),
      ThrownWatcherErrorError,
    );
    if (result instanceof ThrownWatcherErrorError) {
      const err = result.error;
      const p = errorName(err);
      printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}${c.d}:${c.r} Failed to enable File Watcher: ${p}\n`);
      flush();
      exit(1);
    }
    const w = result;
    let watcherLives = true;
    try {
      const result = failureOf(() => start(w.value), ThrownWatcherErrorError);
      if (result instanceof ThrownWatcherErrorError) {
        const err = result.error;
        const p = errorName(err);
        printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}${c.d}:${c.r} Failed to start File Watcher: ${p}\n`);
        flush();
        exit(1);
      }
      watcherLives = false;
      return w;
    } finally {
      if (watcherLives) w.drop();
    }
  }

  putTombstone(this: Pinned<HotReloader>, key: Bytes, value: BackRef<EntriesOption, Aim<EntriesOption>>): void {
    this.tombstones.put<typeof OfBytes3>(key, value);
  }

  getTombstone(this: Pinned<HotReloader>, key: Bytes): BackRef<EntriesOption, Aim<EntriesOption>> | null {
    return this.tombstones.inner.get(key);
  }

  /**
   * Returns `key`'s cached listing, or `null` if it isn't cached or the cached result is a read error.
   * Resolver threads rewrite the cache under `entriesMutex`. The slot is never freed.
   */
  static cachedDirEntry(rfs: Pinned<RealFS>, key: Bytes): BackRef<EntriesOption, Aim<EntriesOption>> | null {
    const entriesLock = rfs.entriesMutex.lockGuard();
    try {
      const existing = entriesMapInner(true).get(key);
      if (existing !== null && aimed<EntriesOption>(existing).kind === EntriesOptionKind.Entries)
        return BackRef.newEntriesOption(aimed(existing));
      return null;
    } finally {
      mutexGuardDrop(entriesLock);
    }
  }

  onFileUpdate(
    this: Pinned<HotReloader>,
    events: Lasting<WatchEvent[]>,
    changedFiles: Lasting<Bytes[]>,
    watchlist: Pinned<MultiArrayListWatchItem>,
    evictions: Pinned<BoundedArrayAligned<u32, 8096>>,
  ): void {
    const filePaths = multiArrayListItemsFilePath(watchlist);
    const kinds = multiArrayListItemsKind(watchlist);
    const hashes = multiArrayListItemsHash(watchlist);
    const parents = multiArrayListItemsParentHash(watchlist);
    const files = multiArrayListItemsFile(watchlist);
    let changed: boolean = false;
    const fs = FileSystem.instance();
    const topLevelDir = fs.topLevelDir();
    const rfs = fs.fs;
    const changedPath = pinned(GenericPath.new());
    for (const event of events) {
      // Stale udata: kevent.udata can outlive a swapRemove in flushEvictions.
      if (event.index >= filePaths.length) continue;
      const filePath = cowDeref_U8s(filePaths[event.index]);
      const kind = kinds[event.index];
      // so it's consistent with the rest
      // if we use .extname we might run into an issue with whether or not the "." is included.
      // let path = Fs::PathName::init(file_path);
      const currentHash = hashes[event.index];
      if (kind === WatchItemKind.File) {
        if (!WATCHES_BY_PATH && ((event.op & OP_DELETE) === OP_DELETE || ((event.op & OP_RENAME) === OP_RENAME && IS_KQUEUE)))
          evictions.appendAssumeCapacity(event.index);
        if (this.verbose) {
          const self = pinned(GenericPath.relative(topLevelDir, filePath));
          HotReloader.debug(`File changed: ${asUtf8(self.asSlice())}`);
        }
        if ((event.op & (OP_WRITE | OP_DELETE | OP_RENAME)) !== 0) {
          this.changedPaths.record(filePath);
          if (IS_KQUEUE) {
            if ((event.op & OP_RENAME) === OP_RENAME) {
              // Special case for entrypoint: defer reload until we get
              // a directory write event confirming the file exists.
              // This handles vim's save process which renames the old file
              // before the new file is re-created with a different inode.
              if (this.main.hash === currentHash && !this.reloadImmediately) {
                this.main.isWaitingForDirChange = true;
                continue;
              }
            }
            // If we got a write event after rename, the file is back - proceed with reload
            if (this.main.isWaitingForDirChange && this.main.hash === currentHash) this.main.isWaitingForDirChange = false;
          }
          changed = true;
        }
      } else {
        // on windows we receive file events for all items affected by a directory change
        // so we only need to clear the directory cache. all other effects will be handled
        // by the file events
        const affectedBuf = filled(128, NOTHING);
        let entriesOption: BackRef<EntriesOption, Aim<EntriesOption>> | null = null;
        let bytess: Lasting<Bytes[]>;
        if (IS_KQUEUE) {
          const existing = HotReloader.cachedDirEntry(rfs, filePath);
          if (existing !== null) {
            this.putTombstone(filePath, existing);
            entriesOption = existing as BackRef<EntriesOption, Aim<EntriesOption>> | null;
          } else {
            const existing = this.getTombstone(filePath);
            if (existing !== null) entriesOption = existing as BackRef<EntriesOption, Aim<EntriesOption>> | null;
          }
          if ((event.op & OP_WRITE) === OP_WRITE) {
            // An atomic save (vim) renames the entrypoint away, then creates it again.
            if (this.main.isWaitingForDirChange && this.main.dirHash === currentHash && files[event.index] !== null) {
              this.main.isWaitingForDirChange = false;
              this.changedPaths.record(this.main.file);
              changed = true;
            }
          }
          let affectedI: usize = 0;
          // if a file descriptor is stale, we need to close it
          if ((event.op & OP_DELETE) === OP_DELETE && entriesOption !== null) {
            for (let entryId = 0; entryId < parents.length; entryId++) {
              const parentHash = parents[entryId];
              if (parentHash === currentHash) {
                const affectedPath = cowDeref_U8s(filePaths[entryId]);
                const path = pinned(GenericPath.fromU8(affectedPath));
                if (!(failureOf(() => access(path.asSlice(), 0), ThrownSysErrorError) instanceof ThrownSysErrorError)) continue;
                affectedBuf[affectedI] = affectedPath.subarray(filePath.length);
                affectedI++;
                if (affectedI >= 128) break;
              }
            }
          }
          bytess = subarray(affectedBuf, 0, affectedI);
        } else {
          bytess = event.names(changedFiles);
        }
        if (bytess.length !== 0 && !IS_KQUEUE) {
          const existing = HotReloader.cachedDirEntry(rfs, filePath);
          if (existing !== null) {
            this.putTombstone(filePath, existing);
            entriesOption = existing as BackRef<EntriesOption, Aim<EntriesOption>> | null;
          } else {
            const existing = this.getTombstone(filePath);
            if (existing !== null) entriesOption = existing as BackRef<EntriesOption, Aim<EntriesOption>> | null;
          }
        }
        bustDirCacheIn(rfs, filePath);
        // The watched entrypoint has a per-file inotify watch on its inode.
        // An atomic rename (`rename(tmp, entrypoint)`) or a rm+recreate over
        // the entrypoint replaces that inode, so the kernel drops the
        // per-file watch (IN_DELETE_SELF + IN_IGNORED). When the file event
        // and this directory event land in separate inotify-read batches,
        // `flushEvictions` runs in between and the entry is gone from the
        // watchlist before the recreated file is seen below — so the reload
        // for the recreated entrypoint would be dropped and `--hot` would
        // deadlock waiting for a reload that never happens.
        //
        // Recover the same way the kqueue path does (see
        // `isWaitingForDirChange` above): if this directory event names
        // the entrypoint and the file now exists, enqueue an entrypoint
        // reload unconditionally — `main.hash` is a stored field, independent
        // of whether the per-file watchlist entry survived. The per-file
        // watch itself is re-armed on the JS thread by
        // `VirtualMachine.addMainToWatcherIfNeeded` after the reload.
        if (!IS_KQUEUE && this.main.hash !== 0 && this.main.dirHash === currentHash) {
          const mainBasename = basename(this.main.file);
          for (const changedName of bytess) {
            if (!isSame(changedName, mainBasename)) continue;
            if (exists(this.main.file)) {
              this.changedPaths.record(this.main.file);
              changed = true;
            }
            break;
          }
        }
        const dirEnt: BackRef<EntriesOption, Aim<EntriesOption>> | null = entriesOption;
        if (dirEnt !== null) {
          let lastFileHash: u32 = 0xffffffff;
          for (const changedName of bytess) {
            if (changedName.length === 0 || changedName[0] === ch("~") || changedName[0] === ch(".")) continue;
            const loader = this.loaders.get(PathName.findExtname(changedName)) ?? Loader.File;
            // Note: the post-assignment `_ = prev_entry_id`
            // below documents the intentional dead store.
            let prevEntryId: usize = USIZE_MAX;
            if (loader !== Loader.File) {
              let pathString: Bytes;
              let fileHash: u32;
              // Both arms of `'brk` assign these before
              // any read.
              let absPath: Bytes;
              // Probe `.data` under `entriesMutex`; a
              // resolver at a newer generation rewrites
              // the map in place under that lock. The
              // entry stays valid after unlock
              // (EntryStore-owned).
              const entriesLock = rfs.entriesMutex.lockGuard();
              let lookedUp: EntryLookup | null;
              try {
                const result: Pinned<DirEntry> | null = orNull(
                  () => entriesOptionTryEntries(dirEnt.getEntriesOption()),
                  ThrownResolverErrorError,
                );
                lookedUp = result !== null ? result.get(changedName) : null;
              } finally {
                mutexGuardDrop(entriesLock);
              }
              if (lookedUp !== null) {
                // reset the file descriptor
                const ent = lookedUp.entry;
                // Every cached-`Entry` rewrite takes
                // the per-entry mutex.
                const entryGuard = ent.mutex.lockGuard();
                try {
                  ent.setCacheFd(FD_INVALID);
                  Relaxed.store(ent.needStatAt, 0, true);
                } finally {
                  mutexGuardDrop(entryGuard);
                }
                pathString = ent.getAbsPath();
                fileHash = WatcherImplWatcher.getHash(pathString);
                for (let entryId = 0; entryId < hashes.length; entryId++) {
                  const hash = hashes[entryId];
                  if (hash === fileHash) {
                    if (files[entryId] !== null) {
                      if (prevEntryId !== entryId) {
                        this.changedPaths.record(pathString);
                        changed = true;
                        if (this.verbose) {
                          HotReloader.debug(`Removing file: ${asUtf8(pathString)}`);
                        }
                        evictions.appendAssumeCapacity(entryId >>> 0);
                      }
                    }
                    prevEntryId = entryId;
                    break;
                  }
                }
                absPath = pathString;
              } else {
                changedPath.setHeapBackend(filePath);
                changedPath.push(changedName);
                fileHash = WatcherImplWatcher.getHash(changedPath.asSlice());
                absPath = changedPath.asSlice();
              }
              // skip consecutive duplicates
              if (lastFileHash === fileHash) continue;
              lastFileHash = fileHash;
              if (this.verbose) {
                const self = pinned(GenericPath.relative(topLevelDir, absPath));
                HotReloader.debug(`File change: ${asUtf8(self.asSlice())}`);
              }
            }
          }
        }
        if (this.verbose) {
          const self = pinned(GenericPath.relative(topLevelDir, filePath));
          HotReloader.debug(`Dir change: ${asUtf8(self.asSlice())} (affecting ${bytess.length})`);
        }
      }
    }
    flush();
    if (changed) this.reload();
  }
}

class MainFile implements Value {
  constructor(
    /** Hash of the directory path, with its trailing `/`. */
    public dirHash: u32,
    readonly file: Bytes,
    readonly hash: u32,
    /**
     * On macOS, vim's atomic save triggers a race condition:
     * 1. Old file gets NOTE_RENAME (file renamed to temp name: a.js -> a.js~)
     * 2. We receive the event and would normally trigger reload immediately
     * 3. But the new file hasn't been created yet - reload fails with ENOENT
     * 4. New file gets created and written (a.js)
     * 5. Parent directory gets NOTE_WRITE
     *
     * To fix this: when the entrypoint gets NOTE_RENAME, we set this flag
     * and skip the reload. Then when the parent directory gets NOTE_WRITE,
     * we check if the file exists and trigger the reload.
     */
    public isWaitingForDirChange: boolean,
  ) {}

  moved(): MainFile {
    return new MainFile(this.dirHash, this.file, this.hash, this.isWaitingForDirChange);
  }

  static default(): Pinned<MainFile> {
    return new MainFile(/* dirHash */ 0, /* file */ NOTHING, /* hash */ 0, /* isWaitingForDirChange */ false);
  }

  static init(file: Bytes): Pinned<MainFile> {
    const main = pinned(
      new MainFile(/* dirHash */ 0, file, file.length !== 0 ? WatcherImplWatcher.getHash(file) : 0, /* isWaitingForDirChange */ false),
    );
    const dir = dirname(file);
    if (dir !== null) main.dirHash = WatcherImplWatcher.getHash(file.subarray(0, dir.length + 1));
    return main;
  }
}

/** Reloads that the watcher thread asked for and the JS thread has not started. */
const PENDING_RELOADS: Lasting<u32[]> = only<u32>(0);

/** Posted by the watcher thread. `--watch` posts it only if `--watch-kill-signal` has listeners. */
export class HotReloadTask implements Value {
  static get TAG(): 28 {
    return 28;
  }

  /** Reloads the realm. */
  context(): ContextId {
    return CONTEXT_ID_NONE;
  }

  static run(vm: VirtualMachine): void {
    "use inline";
    // Since we rely on the event loop for hot reloads, there can be
    // a delay before the next reload begins. In the time between the
    // last reload and the next one, we shouldn't schedule any more
    // hot reloads. Since we reload literally everything, we don't
    // need to worry about missing any changes.
    //
    // Note that we set the count _before_ we reload, so that if we
    // get another hot reload request while we're reloading, we'll
    // still enqueue it.
    while (Relaxed.exchange(PENDING_RELOADS, 0, 0) > 0) vm.reload();
  }
}

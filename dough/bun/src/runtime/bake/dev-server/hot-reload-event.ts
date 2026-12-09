"use on demand";
import { Buf, listed } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught, failureOf } from "../../../../rust/core.ts";
import { displayed, formatted } from "../../../../rust/formatting.ts";
import type { Aim } from "../../../../rust/pointers.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Ordered } from "dough";
import { ImportKind } from "../../../ast/index.ts";
import { IS_MAC } from "../../../bun-core/env.ts";
import { fmtSlice } from "../../../bun-core/fmt.ts";
import { handleOom, handleOom2, handleOom_UnitRuntimeErrorError } from "../../../bun-core/global.ts";
import { Destination, _LowerTagFmt, printTintedTo, scopedUseAnsi } from "../../../bun-core/output.ts";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type GetOrPutResult, StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { CONTEXT_ID_NONE, type ContextId } from "../../../event-loop/concurrent-task.ts";
import { flush } from "../../../model/core/output.ts";
import { asBytesWithNul } from "../../../model/core/util.ts";
import { guard as scopeguardGuard } from "../../../model/scopeguard.ts";
import type { Instant } from "../../../model/std/time.ts";
import { dirnameOrRoot, withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { ThrownResolverErrorError } from "../../../resolver/error.ts";
import type { Result } from "../../../resolver/result.ts";
import { EntryPointList, type TestingBatch, startAsyncBundle } from "./bundle.ts";
import { type Dep, type Entry, freeDirectoryWatch } from "./directory-watch-store.ts";
import { publish } from "./hmr-socket.ts";
import { DevServer as DevServerDevServer, FileKind, PluginState, TestingBatchEventsKind } from "./index.ts";
import { HmrTopic, MessageId } from "./protocol.ts";
import type { DevServer as RenderDevServer } from "./render.ts";
import { ThrownRuntimeErrorError } from "../../error.ts";
import { GuardedBy } from "../../../threading/guarded.ts";
import { Opcode } from "../../../websocket/frame.ts";

const RUN_TABLE_5: Bytes = listed([MessageId.TestingWatchSynchronization, 1]);

/** `DevServer.HotReloadEvent` — produced by the watcher thread. */
export class HotReloadEvent implements Value {
  constructor(
    readonly files: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly dirs: Inline<Pinned<StringArrayHashMap<true>>>,
    /** NUL-joined absolute paths. */
    readonly extraFiles: Inline<Pinned<Buf>>,
  ) {}

  moved(): HotReloadEvent {
    return new HotReloadEvent(this.files.moved(), this.dirs.moved(), this.extraFiles.moved());
  }

  become(this: Pinned<HotReloadEvent>, other: HotReloadEvent): void {
    this.files.become(other.files);
    this.dirs.become(other.dirs);
    this.extraFiles.become(other.extraFiles);
  }

  swapWith(this: Pinned<HotReloadEvent>, other: Pinned<HotReloadEvent>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default(): Pinned<HotReloadEvent> {
    return new HotReloadEvent(StringArrayHashMap.default2(), StringArrayHashMap.default2(), new Buf());
  }

  isEmpty(this: Pinned<HotReloadEvent>): boolean {
    "use inline";
    return this.files.inner.count() + this.dirs.inner.count() === 0;
  }

  /** Invalidates items in IncrementalGraph, appending all new items to `entryPoints`. */
  processFileList(this: Pinned<HotReloadEvent>, dev: RenderDevServer, entryPoints: Pinned<EntryPointList>): void {
    // RAII: `ThreadLockGuard` stores a raw `*const ThreadLock` and unlocks on
    // drop, so it does not hold a borrow of `dev` for the scope.
    // First handle directories, because this may mutate `event.files`
    if (dev.directoryWatchers.watches.inner.count() > 0) {
      for (const changedDirWithSlash of this.dirs.inner.getKeys()) {
        const changedDir = withoutTrailingSep(changedDirWithSlash);
        // Bust resolution cache, but since Bun does not watch all
        // directories in a codebase, this only targets the following resolutions
        dev.serverTranspiler.resolver.bustDirCache(changedDir);
        // if a directory watch exists for resolution failures, check those now.
        const watcherIndex = dev.directoryWatchers.watches.getIndex(changedDir);
        if (watcherIndex !== null) {
          let newChain: u32 | null = null as u32 | null;
          let it: u32 | null = dev.directoryWatchers.watches.inner.getValues<Entry, Vec<Entry>, Entry>()[watcherIndex].firstDep;
          for (;;) {
            const index: u32 | null = it;
            if (index === null) break;
            const dep: Pinned<Dep> = dev.directoryWatchers.dependencies.room[index];
            const sourceFilePath = dep.sourceFilePath;
            it = dep.next;
            // Like an import statement, but it takes a path.
            const result = caught(
              (): Pinned<Result> =>
                dev.serverTranspiler.resolver.resolve(dirnameOrRoot(sourceFilePath), dep.specifier, ImportKind.EntryPointBuild),
              ThrownResolverErrorError,
            );
            const resolved = !(result instanceof ThrownResolverErrorError);
            if (resolved) {
              // this resolution result is not preserved as passing it
              // into BundleV2 is too complicated. the resolution is
              // cached, anyways.
              // Note: inlined `appendFile` body for disjoint borrow
              // (`this.dirs.keys()` is held immutably across this loop).
              handleOom<Pinned<GetOrPutResult<Bytes, true, Aim<Bytes>, true>>>(this.files.getOrPutTrue(sourceFilePath));
              dev.directoryWatchers.freeDependencyIndex(index);
            } else {
              // rebuild a new linked list for unaffected files
              dev.directoryWatchers.dependencies.room[index].next = newChain;
              newChain = index as u32 | null;
            }
          }
          if (newChain !== null) {
            const valuesMut = dev.directoryWatchers.watches.inner.valuesMut();
            valuesMut[watcherIndex] = valuesMut[watcherIndex].withFirstDep(newChain);
          } else {
            // without any files to depend on this watcher is freed
            freeDirectoryWatch(dev, watcherIndex);
          }
        }
      }
    }
    let restExtra = this.extraFiles.bytes();
    for (;;) {
      const strIdx = indexOfCharUsize(restExtra, 0);
      if (strIdx === null) break;
      this.files.putTrue(restExtra.subarray(0, strIdx), true);
      handleOom2(true);
      restExtra = restExtra.subarray(strIdx + 1);
    }
    if (restExtra.length !== 0) {
      this.files.putTrue(restExtra, true);
      handleOom2(true);
    }
    const changedFilePaths = this.files.inner.getKeys();
    handleOom_UnitRuntimeErrorError(failureOf(() => dev.graphs.server.invalidate(changedFilePaths, entryPoints), ThrownRuntimeErrorError));
    const result = failureOf(() => dev.graphs.client.invalidate(changedFilePaths, entryPoints), ThrownRuntimeErrorError);
    handleOom_UnitRuntimeErrorError(result);
    if (entryPoints.set.inner.count() === 0) {
      if (IS_MAC) {
        printTintedTo(Destination.Stderr, c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} nothing to bundle\n`);
        flush();
      }
      if (changedFilePaths.length !== 0) {
        if (IS_MAC) {
          const p = fmtSlice(changedFilePaths, ", ");
          printTintedTo(Destination.Stderr, c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} modified files: ${displayed(p)}\n`);
          flush();
        }
      }
      if (this.dirs.inner.count() > 0) {
        if (IS_MAC) {
          const p = fmtSlice(this.dirs.inner.getKeys(), ", ");
          printTintedTo(Destination.Stderr, c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} modified dirs: ${displayed(p)}\n`);
          flush();
        }
      }
      publish(dev, HmrTopic.TestingWatchSynchronization, RUN_TABLE_5, Opcode.Binary);
      return;
    }
    const map = dev.hasTailwindPluginHack;
    if (map !== null) {
      for (const absPath of map.getKeys()) {
        const file = dev.graphs.client.bundledFiles.get(absPath);
        if (file === null) continue;
        if (file.kind === FileKind.Css) {
          const result = failureOf(() => entryPoints.appendCss(absPath), ThrownRuntimeErrorError);
          handleOom_UnitRuntimeErrorError(result);
        }
      }
    }
  }

  reset(this: Pinned<HotReloadEvent>): void {
    this.files.inner.clearRetainingCapacity();
    this.dirs.inner.clearRetainingCapacity();
    this.extraFiles.length = 0;
  }

  /** Records a changed file path in the pending hot-reload event (deduplicated). */
  appendFile(this: Pinned<HotReloadEvent>, filePath: Bytes): void {
    "use inline";
    handleOom<Pinned<GetOrPutResult<Bytes, true, Aim<Bytes>, true>>>(this.files.getOrPutTrue(filePath));
  }

  /**
   * Records a changed directory (and, when present, the changed entry
   * within it) in the pending hot-reload event (deduplicated).
   */
  appendDir(this: Pinned<HotReloadEvent>, dirPath: Bytes, maybeSubPath: Bytes | null): void {
    if (dirPath.length === 0) return;
    handleOom<Pinned<GetOrPutResult<Bytes, true, Aim<Bytes>, true>>>(this.dirs.getOrPutTrue(dirPath));
    if (maybeSubPath === null) return;
    if (maybeSubPath.length === 0) return;
    const path = pinned(GenericPath.fromParts([dirPath, maybeSubPath]));
    this.extraFiles.add(asBytesWithNul(path.asSlice()));
  }
}

/** Hands changes from the watcher thread to the JS thread. */
export class PendingReloadEvent implements Value {
  readonly ownerAt: Inline<Lasting<(RenderDevServer | null)[]>, 1>;

  get owner(): RenderDevServer | null {
    return this.ownerAt[0];
  }

  set owner(x: RenderDevServer | null) {
    this.ownerAt[0] = x;
  }

  constructor(
    /** Null once the `DevServer` is dropped. */
    owner: RenderDevServer | null,
    readonly state: Inline<Pinned<GuardedBy<Pinned<PendingState>, PendingState>>>,
  ) {
    this.ownerAt = [owner];
  }

  static get TAG(): 1 {
    return 1;
  }

  /** The dev server is the realm's. */
  static context(given: Pinned<PendingReloadEvent>): ContextId {
    return CONTEXT_ID_NONE;
  }

  static new(owner: RenderDevServer | null): Pinned<PendingReloadEvent> {
    "use inline";
    return new PendingReloadEvent(
      owner,
      GuardedBy.new<Pinned<PendingState>, PendingState>(
        new PendingState(HotReloadEvent.default().moved(), nanoseconds(true), false),
      ).moved(),
    );
  }

  detach(this: Pinned<PendingReloadEvent>): void {
    Ordered.store(this.ownerAt, 0, null);
  }

  run(this: Pinned<PendingReloadEvent>): void {
    const dev = Ordered.load(this.ownerAt, 0);
    if (dev === null) return;
    const guard = pinned(
      scopeguardGuard<true>(true, given => {
        if (IS_MAC && DevServerDevServer.isVisible()) {
          if (scopedUseAnsi()) {
            DevServerDevServer.log(
              `\u001b[0m\u001b[2m[${formatted(f => _LowerTagFmt(DevServerDevServer.tagname, f))}]\u001b[0m HMR Task end\n`,
            );
          } else {
            DevServerDevServer.log(`[${formatted(f => _LowerTagFmt(DevServerDevServer.tagname, f))}] HMR Task end\n`);
          }
        }
      }),
    );
    try {
      if (dev.currentBundle !== null || dev.pluginState === PluginState.Pending) {
        dev.nextBundle.hasReloadEvent = true;
        return;
      }
      const entryPoints = EntryPointList.default();
      const timer = processReloadEvents(dev, entryPoints);
      if (entryPoints.set.inner.count() === 0) return;
      const testingBatchEvents = dev.testingBatchEvents;
      matched: {
        let ev: Pinned<TestingBatch>;
        switch (testingBatchEvents.kind) {
          case TestingBatchEventsKind.Disabled:
            break matched;
          case TestingBatchEventsKind.Enabled:
            ev = testingBatchEvents.value;
            break;
          case TestingBatchEventsKind.ReleaseAfterBundle:
            ev = testingBatchEvents.value;
            break;
          case TestingBatchEventsKind.EnableAfterBundle:
            break matched;
        }
        let result: true | ThrownRuntimeErrorError;
        try {
          ev.append(entryPoints);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownRuntimeErrorError)) throw e;
          result = e;
        }
        handleOom_UnitRuntimeErrorError(result);
        publish(dev, HmrTopic.TestingWatchSynchronization, RUN_TABLE_5, Opcode.Binary);
        return;
      }
      if (failureOf(() => startAsyncBundle(dev, entryPoints, true, timer), ThrownRuntimeErrorError) instanceof ThrownRuntimeErrorError)
        return;
      return;
    } finally {
      guard.drop_5();
    }
  }
}

export class PendingState implements Value {
  constructor(
    readonly event: Inline<Pinned<HotReloadEvent>>,
    /** When the first change in `event` was seen. */
    public timer: Instant,
    /** No task is posted while set. `processReloadEvents` clears it once `event` is empty. */
    public scheduled: boolean,
  ) {}

  moved(): PendingState {
    return new PendingState(this.event.moved(), this.timer, this.scheduled);
  }
}

/** Returns the time of the first change. */
export function processReloadEvents(self: RenderDevServer, entryPoints: Pinned<EntryPointList>): Instant {
  const event = pinned(self.spareReloadEvent.moved());
  self.spareReloadEvent.become(HotReloadEvent.default());
  let firstSeen: Instant | null = null;
  for (;;) {
    {
      using pending = self.pendingReloadEvent.state.lock();
      if (firstSeen === null) firstSeen = pending.unsynchronizedValue.timer;
      if (pending.unsynchronizedValue.event.isEmpty()) {
        pending.unsynchronizedValue.scheduled = false;
        self.spareReloadEvent.become(event);
        return firstSeen;
      }
      pending.unsynchronizedValue.event.swapWith(event);
    }
    event.processFileList(self, entryPoints);
    event.reset();
  }
}

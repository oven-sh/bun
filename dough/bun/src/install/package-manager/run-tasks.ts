"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { type Aim, ToPlace, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, only, pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { Ordered, Relaxed, letters, u64 } from "dough";
import { LOC_EMPTY, type Msg, type Source } from "../../ast/index.ts";
import { CI_ASSERT } from "../../bun-core/env.ts";
import { BUN_INTERNAL_BUNX_HAS_COPY, BUN_INTERNAL_BUNX_INSTALL } from "../../bun-core/env-var.ts";
import {
  PathSep,
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  forTerminal,
  redactedFmt,
  redactedNpmUrl,
} from "../../bun-core/fmt.ts";
import { crash, extractedPackagesInc, handleOom } from "../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import { Destination, ENABLE_ANSI_COLORS_STDERR, printElapsed, printTintedTo, printTo } from "../../bun-core/output.ts";
import { NS_PER_MS, fdCwd, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import {
  identityContextCtxEql_Id,
  identityContextCtxEql_U64,
  identityContextCtxHash_Id,
  identityContextCtxHash_U64,
} from "../../collections/identity-context.ts";
import { autoHashContextCtxEql_Id, autoHashContextCtxHash_Id } from "../../collections/zig-hash-map.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { type AsyncHTTP, MAX_SIMULTANEOUS_REQUESTS } from "../../http/async-http.ts";
import { ErrorKind as HttpErrorErrorKind, type HttpErrorError } from "../../http/error.ts";
import { INBOX as HTTPTHREAD_INBOX, isInitialized } from "../../http/httpthread.ts";
import { HTTPClientResult, type HTTPResponseMetadata } from "../../http/index.ts";
import { INVALID_PACKAGE_ID, PreinstallState, type Repository, behaviorIsRequired } from "../../install-types/resolver-hooks.ts";
import {
  ErrorKind as InstallErrorErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromHttpErrorError,
  errorName,
  fromError,
} from "../error.ts";
import { ExtractTarball, usesStreamingExtraction } from "../extract-tarball.ts";
import { enqueueGitTask, startGitTasks } from "../git-runner.ts";
import { type TaskCallbackContext, TaskCallbackContextKind } from "../index.ts";
import {
  CompleteState,
  type Installer,
  type Result,
  ResultKind,
  type Task as IsolatedInstallInstallerTask,
  type TaskError,
  TaskErrorKind,
} from "../isolated-install/installer.ts";
import {
  multiArrayListItemsDepId,
  multiArrayListItemsNodeId,
  multiArrayListItemsPkgId,
  multiArrayListItemsStep,
  newIdGet,
} from "../isolated-install/store.ts";
import { ALIVE_COUNT, InstallCtxKind } from "../lifecycle-script-runner.ts";
import {
  type Package,
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsResolution,
} from "../lockfile/package.ts";
import {
  Authorization,
  CallbackKind as InstallNetworkTaskCallbackKind,
  DedupeMapEntry,
  ForTarballError,
  ManifestOrigin,
  NetworkTask,
  ThrownForManifestError,
  ThrownForTarballError,
  addErrorOrWarning,
  errorFromForManifestError,
  storedString,
  withLoadedManifestOfCallback,
} from "../network-task.ts";
import { type ManifestCacheKey, type PackageManifest, type Scope, manifestExpiry } from "../npm.ts";
import type { PackageInstaller } from "../package-installer.ts";
import {
  FailureReport,
  INBOX as PACKAGE_MANAGER_INBOX,
  ManifestFailure,
  RemoteTurn,
  Subcommand,
  THREAD_POOL,
  logMut,
  packageManagerEnv,
  verboseInstall,
} from "../package-manager.ts";
import {
  type Id,
  JobKind,
  Status,
  type Subject,
  SubjectKind,
  TarballSourceKind,
  type Task as InstallPackageManagerTaskTask,
  getNetworkOfJob,
  getSourceOfJob,
  getValueOfTarballSource,
  idForGitCheckout,
  idForManifest,
  subjectDependency,
  subjectPackage,
  subjectStaysUnpinned,
  withManifestOfJob,
} from "../package-manager-task.ts";
import {
  type TemporaryDirectory,
  ThrownDirectoryError,
  exitOrLog,
  folderCacheKey,
  manifestCacheTemporaryDirectory,
  tryGetTemporaryDirectory,
} from "./package-manager-directories.ts";
import {
  advance,
  createExtractTaskForStreaming,
  enqueueExtractNpmPackage,
  enqueueGitCheckout,
  enqueueNetworkTask,
  enqueueParseNpmPackage,
  hasLinkableWorkspace,
  isPackageRequired,
  keepManifestFailure,
  nameResolvedRow,
  offlineMiss,
} from "./package-manager-enqueue.ts";
import { setPreinstallState, spawnPackageLifecycleScripts } from "./package-manager-lifecycle.ts";
import {
  DO_INSTALL_PACKAGES,
  DO_SAVE_LOCKFILE,
  DO_SAVE_YARN_LOCK,
  type LogLevel,
  OfflineMode,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "./package-manager-options.ts";
import { scopeForPackageName } from "./package-manager-resolution.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import {
  PROGRESS_STRINGS_DOWNLOAD_EMOJI,
  PROGRESS_STRINGS_EXTRACT_EMOJI,
  downloadsNode,
  setNodeName,
  startProgressBarIfNone,
} from "./progress-strings.ts";
import { ValueKind, valueManifest } from "../package-manifest-map.ts";
import { CallbackKind as InstallPatchInstallCallbackKind, type PatchTask } from "../patch-install.ts";
import { type ResolutionFormatterU64, type ResolutionType, TAG_Github, TAG_Npm, TAG_RemoteTarball } from "../resolution.ts";
import { arm } from "../retry-timer.ts";
import { TarballStream } from "../tarball-stream.ts";
import { appendTo } from "../../model/ast.ts";
import { fallbackPut, fallbackPut_PackageManagerTaskTask64 } from "../../model/collections/hive-array.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { eventLoopHandleIterationNumber } from "../../model/event-loop/any-event-loop.ts";
import { wakeup } from "../../model/http/http-thread.ts";
import { saveAsync } from "../../model/install/npm/package-manifest.ts";
import { intoBatch } from "../../model/install/package-manager-task.ts";
import { Batch as ThreadingThreadPoolBatch, threadPoolSchedule } from "../../model/threading/thread-pool.ts";
import {
  type Batch as UnboundedQueueBatch,
  unboundedQueuePopBatch,
  unboundedQueuePush_BoxAsyncHTTP,
} from "../../model/threading/unbounded-queue.ts";
import { dirname, isAbsolute, withoutTrailingSep } from "../../paths/index.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { uniqueAsPtr, uniqueIntoRaw } from "../../ptr/index.ts";
import { FileSystem, dirnameStoreAppend } from "../../resolver/index.ts";
import { builderStringHash } from "../../semver/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { realpath } from "../../sys/index.ts";

/** Who runs the tasks, which decides where their results go. */
export const enum CallerKind {
  /** Resolves dependencies for a command. */
  Resolver,
  /** Resolves the dependency of an import that blocks the runtime's thread. */
  BlockedImport,
  /** Fills the manifest cache. */
  ManifestCache,
  HoistedLinker,
  IsolatedLinker,
}
export type Caller =
  | { readonly kind: CallerKind.Resolver }
  | { readonly kind: CallerKind.BlockedImport }
  | { readonly kind: CallerKind.ManifestCache }
  | { readonly kind: CallerKind.HoistedLinker; readonly value: Pinned<PackageInstaller> }
  | { readonly kind: CallerKind.IsolatedLinker; readonly value: Installer };

function callerIsLinker(self: Caller): boolean {
  "use inline";
  if (self.kind === CallerKind.HoistedLinker || self.kind === CallerKind.IsolatedLinker) return true;
  return false;
}

/**
 * Marks the task as failed, so that a later enqueue fails fast. Returns `Some(isRequired)` if
 * the caller has to report the error.
 */
function callerDispatchTarballError(
  self: Ref<Caller>,
  manager: PackageManager,
  taskId: Id,
  subject: Subject,
  name: Bytes,
  resolution: Pinned<ResolutionType<u64>>,
  err: InstallErrorError,
  url: Bytes,
): boolean | null {
  markNetworkTaskFailed(manager, taskId);
  // A linker queues a tarball once, for the first dependency that reaches it.
  const isRequired = callerIsLinker(self.value)
    ? isPackageRequired(manager, subjectDependency(subject), subjectPackage(subject, manager.lockfile))
    : isNetworkTaskRequired(manager, taskId);
  const x = self.value;
  if (x.kind === CallerKind.IsolatedLinker) {
    const installer = x.value;
    if (isRequired) {
      installer.onPackageDownloadError(taskId, name, resolution, err, url);
      return null;
    }
  }
  if (x.kind === CallerKind.IsolatedLinker) {
    x.value.onOptionalPackageDownloadError(taskId);
    return false;
  }
  return isRequired;
}

/** The cleanup that runs however `runTasks` exits. */
class FinishPass implements Value {
  constructor(
    readonly manager: PackageManager,
    public countsTasks: boolean,
    readonly logLevel: LogLevel,
    readonly hasUpdatedThisRun: Aim<boolean>,
  ) {}

  drop(this: Pinned<FinishPass>): void {
    const manager = this.manager;
    drainDependencyList(manager);
    if (logLevelShowProgress(this.logLevel)) {
      startProgressBarIfNone(manager);
      if (this.countsTasks) {
        const completedItems = (manager.totalTasks - pendingTaskCount(manager)) >>> 0;
        const node = manager.progress.node(downloadsNode(manager));
        if (completedItems !== node.completedItems || aimed<boolean>(this.hasUpdatedThisRun)) {
          node.completedItems = completedItems;
          node.estimatedTotalItems = manager.totalTasks;
        }
      }
      // The progress bar shows the node that was activated last, so the downloads node is
      // only activated once there is something to download.
      if (manager.totalTasks > 0) manager.progress.activate(downloadsNode(manager));
      manager.progress.maybeRefresh();
    }
  }

  [Symbol.dispose](this: Pinned<FinishPass>): void {
    "use inline";
    this.drop();
  }
}

/** Returns the task, and its network task if it has one, to their pools. */
class ReturnResolveTask implements Value {
  constructor(
    readonly manager: PackageManager,
    public task: InstallPackageManagerTaskTask,
  ) {}

  drop(this: Pinned<ReturnResolveTask>): void {
    const job = this.task.job;
    if (
      job.kind === JobKind.PackageManifest ||
      (job.kind === JobKind.Extract && job.source.kind === TarballSourceKind.Network && job.source.value !== null)
    ) {
      const network =
        job.kind === JobKind.PackageManifest
          ? getNetworkOfJob(job)
          : job.kind === JobKind.Extract && job.source.kind === TarballSourceKind.Network && job.source.value !== null
            ? getValueOfTarballSource(getSourceOfJob(job))!
            : unreachable();
      fallbackPut(uniqueAsPtr(network));
    }
    fallbackPut_PackageManagerTaskTask64(uniqueAsPtr(this.task));
  }

  [Symbol.dispose](this: Pinned<ReturnResolveTask>): void {
    "use inline";
    this.drop();
  }
}

function returnNetworkTask(manager: PackageManager, task: Pinned<NetworkTask>): void {
  fallbackPut(uniqueIntoRaw(task));
}

/**
 * Resolves the dependencies that waited for `taskId` to `pkg`, and fills in the package's name
 * where a dependency did not know it. Entries that a linker queued stay in the task's list.
 */
export function resolveWaitersOfAppendedPackage(
  manager: PackageManager,
  taskId: Id,
  pkg: Pinned<Package<u64>>,
  installPeer: boolean,
): true | ThrownInstallErrorError {
  // Recorded for a dependency that's enqueued on the same task later. See
  // `AppendedTaskPackageMap`.
  manager.appendedTaskPackages.insert_2(taskId, pkg.meta.id, autoHashContextCtxEql_Id);
  const entry = manager.taskQueue.getMut(taskId);
  if (entry === null) return true;
  let result: true | ThrownInstallErrorError = true;
  for (const dep of entry.taken().all()) {
    if (dep.kind === TaskCallbackContextKind.Dependency || dep.kind === TaskCallbackContextKind.RootDependency) {
      const id = dep.value;
      manager.lockfile.buffers.dependencies.room[id].version = nameResolvedRow(
        manager.lockfile.buffers.dependencies.room[id].version,
        pkg.name,
        pkg.resolution,
      );
      result = manager.processDependencyListItem(dep, installPeer);
      if (result instanceof ThrownInstallErrorError) break;
    } else {
      // if it's a node_module folder to install, handle that after we process all the dependencies.
      manager.taskQueue.getMut(taskId)!.push(dep);
    }
  }
  return result as true | ThrownInstallErrorError;
}

export function runTasks(
  manager: PackageManager,
  caller: Caller,
  installPeer: boolean,
  logLevel: LogLevel,
): true | ThrownInstallErrorError {
  // `Cell<bool>` so `FinishPass` below can read it via `&self`
  // while the loop body sets it — no raw-ptr provenance dance needed.
  const hasUpdatedThisRun: Gc<Ref<boolean>> = new Ref<boolean>(false);
  let hasNetworkError: boolean = false as boolean;
  using finishPass = pinned(
    new FinishPass(
      manager,
      /* countsTasks */ !callerIsLinker(caller) && caller.kind !== CallerKind.BlockedImport,
      logLevel,
      new ToRef<boolean>(hasUpdatedThisRun),
    ),
  );
  const finishPassManager = finishPass.manager;
  const iterator: Pinned<UnboundedQueueBatch<PatchTask>> = pinned(unboundedQueuePopBatch(PACKAGE_MANAGER_INBOX.patchTasks));
  for (let ptask: PatchTask | null = iterator.next(); ptask !== null; ptask = iterator.next()) {
    PACKAGE_MANAGER_INBOX.decrementPendingTasks();
    const result = ptask.runFromMainThread(finishPassManager, logLevel);
    if (result instanceof ThrownInstallErrorError) return result;
    const callback = ptask.callback;
    if (callback.kind === InstallPatchInstallCallbackKind.Apply) {
      const apply = callback.value;
      if (apply.logger.errors === 0) {
        const caller2 = caller as Caller;
        if (caller2.kind === CallerKind.HoistedLinker) {
          const installer = caller2.value;
          if (apply.taskId === null) {
            const ctx = apply.installContext;
            if (ctx !== null) {
              // The hoisted loop runs tasks in the middle of a tree.
              using installer2 = pinned(installer.leaveTree());
              const x = pinned(ctx.path.taken());
              installer2.target.nodeModules.path.become(x);
              installer2.target.nodeModules.treeId = ctx.treeId;
              const pkgId = apply.pkgId;
              const resolution = multiArrayListItemsResolution(finishPassManager.lockfile.packages)[pkgId];
              // Downloaded, so already known to need an install.
              installer2.target.installPackageWithNameAndResolution(
                ctx.dependencyId,
                pkgId,
                logLevel,
                apply.pkgname,
                resolution,
                false,
                false,
              );
            }
          }
        }
      } else {
        // Patch application failed - propagate error to cause install failure
        return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.InstallFailed });
      }
    }
  }
  const caller2 = caller as Caller;
  if (caller2.kind === CallerKind.IsolatedLinker) {
    const installer = caller2.value;
    const installerPtr: Installer | null = installer;
    const iterator: Pinned<UnboundedQueueBatch<IsolatedInstallInstallerTask | null>> = pinned(unboundedQueuePopBatch(installer.taskQueue));
    for (let task: IsolatedInstallInstallerTask | null | undefined = iterator.next_2(); task !== undefined; task = iterator.next_2()) {
      const task2 = task!;
      switch (task2.result.kind) {
        case ResultKind.None:
          if (CI_ASSERT) unreachable();
          installer.onTaskComplete(task2.entryId, CompleteState.Success);
          break;
        case ResultKind.Err: {
          // Move the error out: `onTaskFail` takes `&mut installer`, which owns `task`.
          const old = task2.result;
          task2.result = { kind: ResultKind.None } as Result;
          const err = old as Result;
          if (err.kind !== ResultKind.Err) unreachable();
          const err2: TaskError = err.value;
          installer.onTaskFail(task2.entryId, err2);
          break;
        }
        case ResultKind.Blocked:
          installer.onTaskBlocked(task2.entryId);
          break;
        case ResultKind.RunScripts:
          installer.pendingLifecycleScripts.all.push(task2.entryId);
          break;
        case ResultKind.Done:
          if (CI_ASSERT) {
            // .monotonic is okay because we should have already synchronized with the
            // completed task thread by virtue of popping from the `UnboundedQueue`.
            const at = newIdGet(task2.entryId);
            const step = multiArrayListItemsStep(installer.store.entries)[at];
            if (step !== 7) unreachable();
          }
          installer.onTaskComplete(task2.entryId, CompleteState.Success);
          break;
      }
    }
    // Relaxed is enough, because scripts are spawned and reaped on this thread.
    while (ALIVE_COUNT[0] < finishPassManager.options.maxConcurrentLifecycleScripts) {
      const entryId: u32 | null = installer.pendingLifecycleScripts.popFront();
      if (entryId === null) break;
      const nodeId = multiArrayListItemsNodeId(installer.store.entries)[newIdGet(entryId)];
      const depId = multiArrayListItemsDepId(installer.store.nodes)[newIdGet(nodeId)];
      const pkgId = multiArrayListItemsPkgId(installer.store.nodes)[newIdGet(nodeId)];
      const optional = !isPackageRequired(finishPassManager, depId, pkgId);
      const at = newIdGet(entryId);
      const listVal = pinned(installer.tasks[at].scripts!.clone());
      const spawnRes: true | ThrownInstallErrorError = spawnPackageLifecycleScripts(finishPassManager, listVal, optional, false, {
        kind: InstallCtxKind.Isolated,
        entryId,
        installer: installerPtr,
      });
      if (spawnRes instanceof ThrownInstallErrorError) {
        const err: InstallErrorError = spawnRes.error;
        // Relaxed is enough, because the task was popped from the queue and isn't running
        // anymore.
        const at = newIdGet(entryId);
        multiArrayListItemsStep(installer.store.entries)[at] = 7;
        installer.onTaskFail(entryId, { kind: TaskErrorKind.RunScripts, value: err });
      }
    }
  }
  const iterator2: Pinned<UnboundedQueueBatch<Pinned<NetworkTask>>> = pinned(unboundedQueuePopBatch(PACKAGE_MANAGER_INBOX.networkTasks));
  for (let next: Pinned<NetworkTask> | null = iterator2.next(); next !== null; next = iterator2.next()) {
    const networkTask: Pinned<NetworkTask> = next as Pinned<NetworkTask>;
    PACKAGE_MANAGER_INBOX.decrementPendingTasks();
    // We cannot free the network task at the end of this scope.
    // It may continue to be referenced in a future task.
    const callback = networkTask.callback;
    if (callback.kind === InstallNetworkTaskCallbackKind.PackageManifest) {
      let loadedManifest: Pinned<PackageManifest> | null = callback.loadedManifest;
      const storedName: Bytes = callback.name;
      const isExtendedManifest: boolean = callback.isExtendedManifest;
      const registry: ManifestCacheKey = callback.registry;
      if (logLevelShowProgress(logLevel)) {
        const old = hasUpdatedThisRun.value;
        hasUpdatedThisRun.value = true;
        if (!old) setNodeName(finishPassManager, downloadsNode(finishPassManager), storedName, bytesNear(DOWNLOAD));
      }
      // Headers can arrive and the connection still die before the
      // body does; for a 2xx/3xx that is a failed download too (an
      // error status keeps its own handling below).
      const [downloadFailed, retry]: [boolean, boolean] = downloadOutcome(
        networkTask.response,
        finishPassManager.options.runtimeAutoInstall,
      );
      if (downloadFailed && networkTask.retried > 0) {
        const ref = new Ref<boolean>(hasNetworkError);
        throttleAfterNetworkError(finishPassManager, ref);
        hasNetworkError = ref.value;
      }
      const source: HttpErrorError | null = networkTask.response.fail;
      const err: InstallErrorError = source !== null ? errorFromHttpErrorError(source) : { kind: InstallErrorErrorKind.HTTPError };
      // Handle retry-able errors.
      if (retry) {
        if (networkTask.retried < manifestRetryCount(finishPassManager, networkTask.taskId, storedName, networkTask.response.fail)) {
          networkTask.retried = (networkTask.retried + 1) & 0xffff;
          const armed = arm(finishPassManager, networkTask.retried, networkTask.response);
          // `notify` keeps the metadata it finds here if the next attempt gets none.
          networkTask.response.become(HTTPClientResult.default());
          if (logLevelIsVerbose(finishPassManager.options.logLevel)) {
            if (ENABLE_ANSI_COLORS_STDERR[0]) {
              const mut = logMut(finishPassManager);
              mut.addWarningFmt(
                null,
                LOC_EMPTY,
                `${errorName(err)} downloading package manifest \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(storedName, f))}\u001b[0m. Retry ${networkTask.retried}/${finishPassManager.options.maxRetryCount} in ${new Wide(armed.wait / 0xf4240n, 0n).text()}ms...`,
              );
            } else {
              const mut = logMut(finishPassManager);
              mut.addWarningFmt(
                null,
                LOC_EMPTY,
                `${errorName(err)} downloading package manifest ${formatted(f => escapeControlCharsFmt_BStr(storedName, f))}. Retry ${networkTask.retried}/${finishPassManager.options.maxRetryCount} in ${new Wide(armed.wait / 0xf4240n, 0n).text()}ms...`,
              );
            }
          }
          armed.enqueue(finishPassManager, networkTask);
          continue;
        }
        // Try once more, because the full document was only requested for `libc`.
        if (isExtendedManifest && finishPassManager.options.minimumReleaseAgeMs === null) {
          const scope = scopeForPackageName(finishPassManager, storedName);
          const isOptional = !isNetworkTaskRequired(finishPassManager, networkTask.taskId);
          try {
            networkTask.retryWithAbbreviatedManifest(finishPassManager, scope, isOptional);
          } catch (e) {
            if (!(e instanceof ThrownForManifestError)) throw e;
            return new ThrownInstallErrorError(errorFromForManifestError(e.error));
          }
          enqueueNetworkTask(finishPassManager, networkTask);
          continue;
        }
      }
      const metadata: HTTPResponseMetadata | null = networkTask.response.metadata;
      if (!(metadata !== null && !downloadFailed)) {
        // Handle non-retry-able errors.
        // The dependency that reports it decides between error and warning.
        const isRequired =
          isNetworkTaskRequired(finishPassManager, networkTask.taskId) ||
          finishPassManager.taskQueue.containsKey(networkTask.taskId, autoHashContextCtxHash_Id);
        const logMark = logMut(finishPassManager).msgs.length;
        if (isRequired) {
          if (ENABLE_ANSI_COLORS_STDERR[0]) {
            const mut = logMut(finishPassManager);
            mut.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading package manifest \u001b[1m${asUtf8(storedName)}\u001b[0m`,
            );
          } else {
            const mut = logMut(finishPassManager);
            mut.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading package manifest ${asUtf8(storedName)}`,
            );
          }
        } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
          const mut = logMut(finishPassManager);
          mut.addWarningFmt(
            null,
            LOC_EMPTY,
            `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading package manifest \u001b[1m${asUtf8(storedName)}\u001b[0m`,
          );
        } else {
          logMut(finishPassManager).addWarningFmt(
            null,
            LOC_EMPTY,
            `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading package manifest ${asUtf8(storedName)}`,
          );
        }
        const failure = pinned(
          new ManifestFailure(
            new Vec<Msg>(),
            /* isMissing */ false,
            /* isUnanswered */ true,
            /* sparesOptional */ true,
            /* reported */ FailureReport.NotYet,
          ),
        );
        const leaveFailure = leaveFailureToDependencies(finishPassManager, installPeer, networkTask.taskId, logMark, failure);
        if (leaveFailure instanceof ThrownInstallErrorError) return leaveFailure;
        if (!leaveFailure) failUpdateRequests(finishPassManager, networkTask.taskId, storedName, null, isRequired);
        returnNetworkTask(finishPassManager, networkTask);
        continue;
      }
      if (metadata.response.statusCode > 399) {
        if (metadata.response.statusCode === 404) {
          const i: usize | null = finishPassManager.networkDedupeMap.getIndex(
            networkTask.taskId,
            identityContextCtxHash_Id,
            identityContextCtxEql_Id,
          );
          let dedupeMapEntry: Aim<DedupeMapEntry> | null;
          if (i !== null) {
            dedupeMapEntry =
              finishPassManager.networkDedupeMap.slots.room[i] !== null
                ? new ToPlace<DedupeMapEntry>(
                    () => finishPassManager.networkDedupeMap.slots.room[i]![1],
                    dedupeMapEntry2 => {
                      finishPassManager.networkDedupeMap.slots.room[i] = [
                        finishPassManager.networkDedupeMap.slots.room[i]![0],
                        dedupeMapEntry2,
                      ];
                    },
                  )
                : null;
          } else {
            dedupeMapEntry = null;
          }
          if (dedupeMapEntry !== null) {
            const next = manifestExpiry(metadata);
            aim<DedupeMapEntry>(dedupeMapEntry, aimed<DedupeMapEntry>(dedupeMapEntry).withMissingUntil(next));
          }
        }
        // A dist-tag on the name of an unpublished workspace links the workspace, once
        // `getOrPutResolvedPackage` sees that the task has failed.
        if (
          metadata.response.statusCode === 404 &&
          caller.kind !== CallerKind.ManifestCache &&
          hasLinkableWorkspace(finishPassManager, builderStringHash(storedName))
        ) {
          markNetworkTaskFailed(finishPassManager, networkTask.taskId);
          if (!finishPassManager.taskQueue.containsKey(networkTask.taskId, autoHashContextCtxHash_Id)) {
            returnNetworkTask(finishPassManager, networkTask);
            continue;
          }
        }
        // The dependency that reports it decides between error and warning.
        const isRequired =
          isNetworkTaskRequired(finishPassManager, networkTask.taskId) ||
          finishPassManager.taskQueue.containsKey(networkTask.taskId, autoHashContextCtxHash_Id);
        const logMark = logMut(finishPassManager).msgs.length;
        if (isRequired) {
          if (ENABLE_ANSI_COLORS_STDERR[0]) {
            const mut = logMut(finishPassManager);
            mut.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `\u001b[0m\u001b[31m\u001b[1mGET\u001b[0m\u001b[31m ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))}\u001b[2m - ${metadata.response.statusCode}\u001b[0m`,
            );
          } else {
            logMut(finishPassManager).addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `GET ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))} - ${metadata.response.statusCode}`,
            );
          }
        } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
          const mut = logMut(finishPassManager);
          mut.addWarningFmt(
            null,
            LOC_EMPTY,
            `\u001b[0m\u001b[33m\u001b[1mGET\u001b[0m\u001b[33m ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))}\u001b[2m - ${metadata.response.statusCode}\u001b[0m`,
          );
        } else {
          logMut(finishPassManager).addWarningFmt(
            null,
            LOC_EMPTY,
            `GET ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))} - ${metadata.response.statusCode}`,
          );
        }
        const failure = pinned(
          new ManifestFailure(
            new Vec<Msg>(),
            /* isMissing */ metadata.response.statusCode === 404,
            /* isUnanswered */ retry,
            /* sparesOptional */ true,
            /* reported */ FailureReport.NotYet,
          ),
        );
        const leaveFailure = leaveFailureToDependencies(finishPassManager, installPeer, networkTask.taskId, logMark, failure);
        if (leaveFailure instanceof ThrownInstallErrorError) return leaveFailure;
        if (!leaveFailure) {
          const isUnanswered = isRequired && retry;
          failUpdateRequests(finishPassManager, networkTask.taskId, storedName, null, isUnanswered);
        }
        returnNetworkTask(finishPassManager, networkTask);
        continue;
      }
      if (logLevelIsVerbose(logLevel)) {
        printTo(Destination.Stderr, "    ");
        const http: AsyncHTTP | null = networkTask.http;
        printElapsed(Number(http !== null ? http.elapsed : 0n) / Number(NS_PER_MS));
        printTintedTo(Destination.Stderr, c => `\n${c.d}Downloaded ${c.r}${c.green}${asUtf8(storedName)}${c.r} versions\n`);
        flush();
      }
      if (metadata.response.statusCode === 304) {
        // The HTTP request was cached
        const manifest2: Pinned<PackageManifest> | null = loadedManifest;
        loadedManifest = null as Pinned<PackageManifest> | null;
        networkTask.callback = withLoadedManifestOfCallback(networkTask.callback, loadedManifest);
        if (manifest2 !== null) {
          // If we requested extended manifest but we somehow got an abbreviated one, this is a bug
          manifest2.pkg.publicMaxAge = manifestExpiry(metadata);
          const nameHash = manifest2.pkg.name.hash;
          finishPassManager.manifests.hashMap.insert(nameHash, { kind: ValueKind.Manifest, value: manifest2 });
          finishPassManager.lookAhead.arrived.push(networkTask.taskId);
          const tempDir: TemporaryDirectory | null = manifestCacheTemporaryDirectory(finishPassManager);
          if (tempDir !== null)
            saveAsync(
              valueManifest(finishPassManager.manifests.hashMap.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64)!),
              registry,
              tempDir,
            );
          // A task that `populateManifestCache` started has no entry.
          const dependencyListEntry: Pinned<Vec<TaskCallbackContext>> | null = finishPassManager.taskQueue.getMut(networkTask.taskId);
          if (dependencyListEntry !== null) {
            const dependencyList = pinned(dependencyListEntry.taken());
            const processDependencyList2 = processDependencyList(finishPassManager, dependencyList, installPeer);
            if (processDependencyList2 instanceof ThrownInstallErrorError) return processDependencyList2;
          }
          returnNetworkTask(finishPassManager, networkTask);
          continue;
        }
      }
      const id = networkTask.taskId;
      const queued = enqueueParseNpmPackage(finishPassManager, id, storedName, networkTask);
      finishPassManager.taskBatch.push(intoBatch(queued));
    } else if (callback.kind === InstallNetworkTaskCallbackKind.Extract) {
      // A committed stream publishes its result through the extract
      // Task, except when the connection failed mid-body:
      // `TarballStream.finish()` then un-commits and sends the
      // NetworkTask back here to be retried like any failed download.
      const [downloadFailed, retry]: [boolean, boolean] = downloadOutcome(
        networkTask.response,
        finishPassManager.options.runtimeAutoInstall,
      );
      if (downloadFailed && networkTask.retried > 0) {
        const ref = new Ref<boolean>(hasNetworkError);
        throttleAfterNetworkError(finishPassManager, ref);
        hasNetworkError = ref.value;
      }
      const source: HttpErrorError | null = networkTask.response.fail;
      const err: InstallErrorError =
        source !== null ? errorFromHttpErrorError(source) : { kind: InstallErrorErrorKind.TarballFailedToDownload };
      if (retry) {
        if (networkTask.retried < finishPassManager.options.maxRetryCount) {
          networkTask.retried = (networkTask.retried + 1) & 0xffff;
          const armed = arm(finishPassManager, networkTask.retried, networkTask.response);
          networkTask.resetStreamingForRetry();
          if (logLevelIsVerbose(finishPassManager.options.logLevel)) {
            const extract = networkTask.tarball();
            if (ENABLE_ANSI_COLORS_STDERR[0]) {
              const mut = logMut(finishPassManager);
              mut.addWarningFmt(
                null,
                LOC_EMPTY,
                `${errorName(err)} downloading tarball \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(extract.name), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(extract.resolution.fmt(finishPassManager.lockfile.buffers.stringBytes.bytes(), PathSep.Auto)), f, redactedFmt))}\u001b[0m. Retrying ${networkTask.retried}/${finishPassManager.options.maxRetryCount} in ${new Wide(armed.wait / 0xf4240n, 0n).text()}ms...`,
              );
            } else {
              const mut = logMut(finishPassManager);
              mut.addWarningFmt(
                null,
                LOC_EMPTY,
                `${errorName(err)} downloading tarball ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(extract.name), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(extract.resolution.fmt(finishPassManager.lockfile.buffers.stringBytes.bytes(), PathSep.Auto)), f, redactedFmt))}. Retrying ${networkTask.retried}/${finishPassManager.options.maxRetryCount} in ${new Wide(armed.wait / 0xf4240n, 0n).text()}ms...`,
              );
            }
          }
          armed.enqueue(finishPassManager, networkTask);
          continue;
        }
      }
      // Past this point we will not retry. If streaming state was
      // allocated but never scheduled, release it now so the
      // pre-created Task goes back to the pool and the stream
      // buffers are freed. The buffered `enqueueExtractNPMPackage`
      // path below allocates its own Task.
      networkTask.discardUnusedStreamingState(finishPassManager);
      const extract = networkTask.tarball();
      const metadata: HTTPResponseMetadata | null = networkTask.response.metadata;
      if (!(metadata !== null && !downloadFailed)) {
        const ref = new Ref<Caller>(caller);
        const isRequired2 = callerDispatchTarballError(
          ref,
          finishPassManager,
          networkTask.taskId,
          extract.subject,
          extract.name,
          extract.resolution,
          err,
          networkTask.urlBuf,
        );
        caller = ref.value;
        if (isRequired2 === null) continue;
        if (isRequired2) {
          if (ENABLE_ANSI_COLORS_STDERR[0]) {
            const mut = logMut(finishPassManager);
            mut.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading tarball \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(extract.name), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(extract.resolution.fmt(finishPassManager.lockfile.buffers.stringBytes.bytes(), PathSep.Auto)), f, redactedFmt))}\u001b[0m`,
            );
          } else {
            const mut = logMut(finishPassManager);
            mut.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading tarball ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(extract.name), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(extract.resolution.fmt(finishPassManager.lockfile.buffers.stringBytes.bytes(), PathSep.Auto)), f, redactedFmt))}`,
            );
          }
        } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
          const mut = logMut(finishPassManager);
          mut.addWarningFmt(
            null,
            LOC_EMPTY,
            `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading tarball \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(extract.name), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(extract.resolution.fmt(finishPassManager.lockfile.buffers.stringBytes.bytes(), PathSep.Auto)), f, redactedFmt))}\u001b[0m`,
          );
        } else {
          const mut = logMut(finishPassManager);
          mut.addWarningFmt(
            null,
            LOC_EMPTY,
            `${displayed(new DownloadFailure(errorName(err), networkTask.response))} downloading tarball ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(extract.name), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(extract.resolution.fmt(finishPassManager.lockfile.buffers.stringBytes.bytes(), PathSep.Auto)), f, redactedFmt))}`,
          );
        }
        // The manifest just listed this version, so an error status for its tarball
        // counts as no response. It says nothing about the package's other
        // versions.
        failUpdateRequests(finishPassManager, networkTask.taskId, extract.name, extract.subject, isRequired2);
        finishPassManager.taskQueue.remove(networkTask.taskId);
        continue;
      }
      if (metadata.response.statusCode > 399) {
        const taskId: Id = networkTask.taskId;
        const subject: Subject = extract.subject;
        let err: InstallErrorError;
        matched: {
          switch (metadata.response.statusCode) {
            case 400:
              err = { kind: InstallErrorErrorKind.TarballHTTP400 };
              break matched;
            case 401:
              err = { kind: InstallErrorErrorKind.TarballHTTP401 };
              break matched;
            case 402:
              err = { kind: InstallErrorErrorKind.TarballHTTP402 };
              break matched;
            case 403:
              err = { kind: InstallErrorErrorKind.TarballHTTP403 };
              break matched;
            case 404:
              err = { kind: InstallErrorErrorKind.TarballHTTP404 };
              break matched;
          }
          if (metadata.response.statusCode >= 405 && metadata.response.statusCode <= 499) {
            err = { kind: InstallErrorErrorKind.TarballHTTP4xx };
            break matched;
          }
          err = { kind: InstallErrorErrorKind.TarballHTTP5xx };
        }
        const ref = new Ref<Caller>(caller);
        const isRequired2 = callerDispatchTarballError(
          ref,
          finishPassManager,
          taskId,
          subject,
          extract.name,
          extract.resolution,
          err,
          networkTask.urlBuf,
        );
        caller = ref.value;
        if (isRequired2 === null) continue;
        if (isRequired2) {
          if (ENABLE_ANSI_COLORS_STDERR[0]) {
            const mut = logMut(finishPassManager);
            mut.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `\u001b[0m\u001b[31m\u001b[1mGET\u001b[0m\u001b[31m ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))}\u001b[2m - ${metadata.response.statusCode}\u001b[0m`,
            );
          } else {
            logMut(finishPassManager).addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `GET ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))} - ${metadata.response.statusCode}`,
            );
          }
        } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
          const mut = logMut(finishPassManager);
          mut.addWarningFmt(
            null,
            LOC_EMPTY,
            `\u001b[0m\u001b[33m\u001b[1mGET\u001b[0m\u001b[33m ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))}\u001b[2m - ${metadata.response.statusCode}\u001b[0m`,
          );
        } else {
          logMut(finishPassManager).addWarningFmt(
            null,
            LOC_EMPTY,
            `GET ${formatted(f => redactedNpmUrl(metadata.getUrl()).fmt2(f))} - ${metadata.response.statusCode}`,
          );
        }
        failUpdateRequests(finishPassManager, networkTask.taskId, extract.name, extract.subject, isRequired2);
        finishPassManager.taskQueue.remove(networkTask.taskId);
        continue;
      }
      if (logLevelIsVerbose(logLevel)) {
        printTo(Destination.Stderr, "    ");
        const http = networkTask.http;
        printElapsed(Number(http !== null ? http.elapsed : 0n) / Number(NS_PER_MS));
        const p = forTerminal(extract.name);
        printTintedTo(
          Destination.Stderr,
          c => `${c.d} Downloaded ${c.r}${c.green}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r} tarball\n`,
        );
        flush();
      }
      if (logLevelShowProgress(logLevel)) {
        const old = hasUpdatedThisRun.value;
        hasUpdatedThisRun.value = true;
        if (!old) setNodeName(finishPassManager, downloadsNode(finishPassManager), extract.name, bytesNear(EXTRACT));
      }
      const queued = enqueueExtractNpmPackage(finishPassManager, networkTask);
      finishPassManager.taskBatch.push(intoBatch(queued));
    } else {
      unreachable();
    }
  }
  const iterator3 = pinned(unboundedQueuePopBatch(PACKAGE_MANAGER_INBOX.resolveTasks));
  for (let task: InstallPackageManagerTaskTask | null = iterator3.next(); task !== null; task = iterator3.next()) {
    using guard = pinned(new ReturnResolveTask(finishPassManager, task));
    const { manager, task: task2 } = guard;
    PACKAGE_MANAGER_INBOX.decrementPendingTasks();
    // An error in a manifest is reported by the dependency that needs it, if there is one.
    const holdsLog = task2.job.kind === JobKind.PackageManifest && task2.status === Status.Fail;
    if (task2.log.msgs.length !== 0 && !holdsLog) {
      if (task2.log.print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
      if (task2.log.errors > 0) manager.anyFailedToInstall = true;
      task2.log.reset();
    }
    const job = task2.job;
    switch (job.kind) {
      case JobKind.PackageManifest: {
        const name = job.name;
        let manifest: Pinned<PackageManifest> | null = job.manifest;
        const manifest2 = manifest;
        manifest = null as Pinned<PackageManifest> | null;
        task2.job = withManifestOfJob(task2.job, manifest);
        if (manifest2 === null) {
          const logMark = logMut(manager).msgs.length;
          if (holdsLog) appendTo(task2.log, logMut(manager));
          const err2 = task2.err;
          const err: InstallErrorError = err2 !== null ? err2 : { kind: InstallErrorErrorKind.Failed };
          if (ENABLE_ANSI_COLORS_STDERR[0]) {
            logMut(manager).addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `${errorName(err)} parsing package manifest for \u001b[1m${asUtf8(name)}\u001b[0m`,
            );
          } else {
            logMut(manager).addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `${errorName(err)} parsing package manifest for ${asUtf8(name)}`,
            );
          }
          const failure = pinned(
            new ManifestFailure(
              new Vec<Msg>(),
              /* isMissing */ false,
              /* isUnanswered */ false,
              /* sparesOptional */ false,
              /* reported */ FailureReport.NotYet,
            ),
          );
          const leaveFailure = leaveFailureToDependencies(manager, installPeer, task2.id, logMark, failure);
          if (leaveFailure instanceof ThrownInstallErrorError) return leaveFailure;
          continue;
        }
        const nameHash = manifest2.pkg.name.hash;
        const progressName: Pinned<Buf> | null =
          logLevelShowProgress(logLevel) && !hasUpdatedThisRun.value && caller.kind !== CallerKind.ManifestCache
            ? Buf.of(manifest2.getName())
            : null;
        manager.manifests.insert(nameHash, manifest2);
        manager.lookAhead.arrived.push(task2.id);
        const i = manager.networkDedupeMap.getIndex(task2.id, identityContextCtxHash_Id, identityContextCtxEql_Id);
        let dedupeMapEntry: Aim<DedupeMapEntry> | null;
        if (i !== null) {
          dedupeMapEntry =
            manager.networkDedupeMap.slots.room[i] !== null
              ? new ToPlace<DedupeMapEntry>(
                  () => manager.networkDedupeMap.slots.room[i]![1],
                  dedupeMapEntry2 => {
                    manager.networkDedupeMap.slots.room[i] = [manager.networkDedupeMap.slots.room[i]![0], dedupeMapEntry2];
                  },
                )
              : null;
        } else {
          dedupeMapEntry = null;
        }
        if (dedupeMapEntry !== null) {
          aim<DedupeMapEntry>(dedupeMapEntry, aimed<DedupeMapEntry>(dedupeMapEntry).withManifest(ManifestOrigin.Registry));
        }
        // A task that `populateManifestCache` started has no entry.
        const dependencyListEntry = manager.taskQueue.getMut(task2.id);
        if (dependencyListEntry !== null) {
          const dependencyList = pinned(dependencyListEntry.taken());
          const managerProcessDependencyList = processDependencyList(manager, dependencyList, installPeer);
          if (managerProcessDependencyList instanceof ThrownInstallErrorError) return managerProcessDependencyList;
        }
        if (progressName !== null) {
          // The progress bar shows the name of the first task in each pass.
          setNodeName(manager, downloadsNode(manager), progressName.bytes(), bytesNear(PROGRESS_STRINGS_DOWNLOAD_EMOJI));
          hasUpdatedThisRun.value = true;
        }
        break;
      }
      case JobKind.Extract: {
        const tarball = job.tarball;
        const source = job.source;
        const data = job.data;
        const subject = tarball.subject;
        let packageId: u32 = subjectPackage(subject, manager.lockfile);
        const { name: alias, resolution } = tarball;
        if (data === null) {
          const err2 = task2.err;
          const err: InstallErrorError = err2 !== null ? err2 : { kind: InstallErrorErrorKind.TarballFailedToExtract };
          const failUrl: Bytes =
            source.kind === TarballSourceKind.Network && source.value !== null ? getValueOfTarballSource(source)!.urlBuf : tarball.url;
          // A linker's task for a local tarball is not in the map, so it gets no mark.
          const ref = new Ref<Caller>(caller);
          const isRequired2 = callerDispatchTarballError(ref, manager, task2.id, subject, alias, resolution, err, failUrl);
          caller = ref.value;
          if (isRequired2 === null) continue;
          if (isRequired2) {
            if (ENABLE_ANSI_COLORS_STDERR[0]) {
              const mut = logMut(manager);
              mut.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `${errorName(err)} extracting tarball from \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(alias), f))}\u001b[0m`,
              );
            } else {
              const mut = logMut(manager);
              mut.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `${errorName(err)} extracting tarball from ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(alias), f))}`,
              );
            }
          } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
            const mut = logMut(manager);
            mut.addWarningFmt(
              null,
              LOC_EMPTY,
              `${errorName(err)} extracting tarball from \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(alias), f))}\u001b[0m`,
            );
          } else {
            const mut = logMut(manager);
            mut.addWarningFmt(
              null,
              LOC_EMPTY,
              `${errorName(err)} extracting tarball from ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(alias), f))}`,
            );
          }
          failUpdateRequests(manager, task2.id, alias, subject, false);
          // Resolve phase: drain the
          // `taskQueue` entry too so a later install-phase
          // `enqueueDownload` doesn't wedge on `foundExisting`.
          manager.taskQueue.remove(task2.id);
          continue;
        }
        manager.extractedCount = (manager.extractedCount + 1) >>> 0;
        extractedPackagesInc();
        const caller2 = caller;
        if (caller2.kind === CallerKind.HoistedLinker) {
          const installer = caller2.value;
          installer.fixCachedLockfilePackageSlices();
          installer.installEnqueuedPackagesAfterExtraction(task2.id, subject, data, logLevel);
        } else {
          const caller2 = caller;
          if (caller2.kind === CallerKind.IsolatedLinker) {
            caller2.value.onPackageExtracted(task2.id, data);
          } else {
            if (manager.defersRemotePackage(task2.id, resolution)) {
              manager.keepArrivedPackage(task2.id, resolution, data);
              if (logLevelShowProgress(logLevel)) {
                const old = hasUpdatedThisRun.value;
                hasUpdatedThisRun.value = true;
                if (!old) setNodeName(manager, downloadsNode(manager), alias, bytesNear(EXTRACT));
              }
              continue;
            }
            const ref = new Ref<u32>(packageId);
            const pkg = manager.processExtractedTarballPackage(ref, resolution, data, logLevel);
            packageId = ref.value;
            if (pkg !== null) {
              const waitersOfAppendedPackage = resolveWaitersOfAppendedPackage(manager, task2.id, pkg, installPeer);
              if (waitersOfAppendedPackage instanceof ThrownInstallErrorError) return waitersOfAppendedPackage;
            } else {
              const dependencyListEntry = manager.taskQueue.getMut(
                idForManifest(manager.lockfile.str(multiArrayListItemsName(manager.lockfile.packages)[packageId])),
              );
              if (dependencyListEntry !== null) {
                // Peer dependencies do not initiate any downloads of their own, thus need to be resolved here instead
                const dependencyList = pinned(dependencyListEntry.taken());
                const managerProcessDependencyList = processDependencyList(manager, dependencyList, installPeer);
                if (managerProcessDependencyList instanceof ThrownInstallErrorError) return managerProcessDependencyList;
              }
            }
          }
        }
        setPreinstallState(manager, packageId, PreinstallState.Done);
        if (logLevelShowProgress(logLevel)) {
          const old = hasUpdatedThisRun.value;
          hasUpdatedThisRun.value = true;
          if (!old) setNodeName(manager, downloadsNode(manager), alias, bytesNear(EXTRACT));
        }
        break;
      }
      case JobKind.GitClone: {
        const clone = job.request;
        const { name, url } = clone;
        if (task2.status === Status.Fail) {
          const err2 = task2.err;
          const err: InstallErrorError = err2 !== null ? err2 : { kind: InstallErrorErrorKind.Failed };
          const isRequired = isNetworkTaskRequired(manager, task2.id);
          const waiters = pinned(forgetFailedGitTask(manager, task2.id, name));
          const caller2 = caller;
          if (caller2.kind === CallerKind.IsolatedLinker) {
            const installer = caller2.value;
            // The isolated installer queued its entry contexts
            // under `checkoutId`, not `cloneId`. A failed clone
            // never reaches checkout, so drain every waiting
            // checkout for this repo or the install loop blocks
            // forever on the entry's pending-task slot.
            for (const waiter of waiters.all()) {
              if (waiter.kind !== TaskCallbackContextKind.GitCheckout) continue;
              const packageId = waiter.packageId;
              const res = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[packageId].copy());
              const git = res.git();
              const checkoutId = idForGitCheckout(manager.lockfile.str(git.repo), manager.lockfile.str(git.resolved));
              if (isRequired) installer.onPackageDownloadError(checkoutId, name, res, err, url);
              else installer.onOptionalPackageDownloadError(checkoutId);
            }
          }
          // If the dependency that requires it joined later, git's own output was only
          // logged as warnings, so report the error here.
          if (!isRequired || caller.kind !== CallerKind.IsolatedLinker) {
            if (isRequired) {
              if (ENABLE_ANSI_COLORS_STDERR[0]) {
                const mut = logMut(manager);
                mut.addErrorFmt<Pinned<Source> | null>(
                  null,
                  LOC_EMPTY,
                  `${errorName(err)} cloning repository for \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}\u001b[0m`,
                );
              } else {
                const mut = logMut(manager);
                mut.addErrorFmt<Pinned<Source> | null>(
                  null,
                  LOC_EMPTY,
                  `${errorName(err)} cloning repository for ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}`,
                );
              }
            } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
              const mut = logMut(manager);
              mut.addWarningFmt(
                null,
                LOC_EMPTY,
                `${errorName(err)} cloning repository for \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}\u001b[0m`,
              );
            } else {
              const mut = logMut(manager);
              mut.addWarningFmt(
                null,
                LOC_EMPTY,
                `${errorName(err)} cloning repository for ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}`,
              );
            }
          }
          continue;
        }
        manager.gitRepositories.insertTrue(task2.id, true, autoHashContextCtxEql_Id);
        // `bun pm fetch` has no installer, but like an installer, it queues its checkouts
        // on the clone task.
        let hasCheckoutWaiters: boolean = callerIsLinker(caller);
        if (!hasCheckoutWaiters) {
          const waiters = manager.taskQueue.get(task2.id, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
          let holds: boolean;
          if (waiters !== null) {
            holds = waiters.all().some(x => {
              return x.kind === TaskCallbackContextKind.GitCheckout;
            });
          } else {
            holds = false;
          }
          hasCheckoutWaiters = holds;
        }
        if (hasCheckoutWaiters) {
          // Installing! The clone task is shared by every dependency on
          // this repo URL; enqueue a checkout per waiter, not just one.
          const waiters = manager.taskQueue.remove(task2.id);
          if (waiters === null) continue;
          for (const waiter of waiters.all()) {
            if (waiter.kind !== TaskCallbackContextKind.GitCheckout) continue;
            const { dependencyId: depId, packageId } = waiter;
            const dep = manager.lockfile.buffers.dependencies.room[depId];
            const isRequired = behaviorIsRequired(dep.behavior);
            const depNameHandle = dep.name;
            const res = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[packageId].copy());
            const git = res.git();
            const checkoutId = idForGitCheckout(manager.lockfile.str(git.repo), manager.lockfile.str(git.resolved));
            if (hasCreatedNetworkTask(manager, checkoutId, isRequired)) continue;
            const resolved = storedString(manager.lockfile.str(git.resolved));
            const queued = enqueueGitCheckout(
              manager,
              checkoutId,
              { kind: SubjectKind.Package, id: packageId, reachedBy: depId },
              depNameHandle,
              res,
              resolved,
              null,
            );
            enqueueGitTask(manager, queued);
          }
        } else {
          // Resolving!
          const dependencyList = manager.taskQueue.remove(task2.id)!;
          const managerProcessDependencyList = processDependencyList(manager, dependencyList, installPeer);
          if (managerProcessDependencyList instanceof ThrownInstallErrorError) return managerProcessDependencyList;
        }
        if (logLevelShowProgress(logLevel)) {
          const old = hasUpdatedThisRun.value;
          hasUpdatedThisRun.value = true;
          if (!old) setNodeName(manager, downloadsNode(manager), name, bytesNear(DOWNLOAD));
        }
        break;
      }
      case JobKind.GitCommit: {
        const commit = job.request;
        const sha = job.sha;
        const name = commit.name;
        // Pending while it ran, but not one of the N downloads the summary prints.
        manager.totalTasks = (manager.totalTasks - 1) >>> 0;
        if (task2.status === Status.Fail) {
          const isRequired = isNetworkTaskRequired(manager, task2.id);
          // The repository (with `--offline`, its cached clone) has no such commit.
          for (const waiter of forgetFailedGitTask(manager, task2.id, name).all()) {
            if (waiter.kind === TaskCallbackContextKind.Dependency) {
              const id = waiter.value;
              manager.lockfile.unbindRefreshing(id);
            }
          }
          const log = logMut(manager);
          addErrorOrWarning(
            log,
            isRequired,
            `no commit matching "${formatted(f => escapeControlCharsFmt_BStr(commit.committish, f))}" found for "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}" (but repository exists)`,
          );
          continue;
        }
        const id = task2.id;
        const x = pinned(sha.taken());
        manager.gitCommits.insert_5(id, x);
        // Each waiter re-enters the enqueue path and now finds the commit.
        const dependencyList = manager.taskQueue.remove(task2.id)!;
        const managerProcessDependencyList = processDependencyList(manager, dependencyList, installPeer);
        if (managerProcessDependencyList instanceof ThrownInstallErrorError) return managerProcessDependencyList;
        break;
      }
      case JobKind.GitCheckout: {
        const gitCheckout = job.request;
        const data = job.data;
        const { name: alias, resolution } = gitCheckout;
        let packageId: u32 = INVALID_PACKAGE_ID;
        if (data === null) {
          const err2 = task2.err;
          const err: InstallErrorError = err2 !== null ? err2 : { kind: InstallErrorErrorKind.Failed };
          const caller2 = caller;
          if (caller2.kind === CallerKind.IsolatedLinker) {
            const installer = caller2.value;
            const repo = resolution.git().repo;
            installer.onPackageDownloadError(task2.id, alias, resolution, err, manager.lockfile.str(repo));
          } else {
            if (ENABLE_ANSI_COLORS_STDERR[0]) {
              const mut = logMut(manager);
              mut.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `${errorName(err)} checking out repository for \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(alias), f))}\u001b[0m`,
              );
            } else {
              const mut = logMut(manager);
              mut.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `${errorName(err)} checking out repository for ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(alias), f))}`,
              );
            }
            pinned(forgetFailedGitTask(manager, task2.id, alias));
          }
          continue;
        }
        manager.extractedCount = (manager.extractedCount + 1) >>> 0;
        extractedPackagesInc();
        // A linker has the package in memory already, so it enqueues no dependencies.
        const caller2 = caller;
        if (caller2.kind === CallerKind.HoistedLinker) {
          const installer = caller2.value;
          // TODO(dylan-conway) most likely not needed now that the package isn't appended
          installer.fixCachedLockfilePackageSlices();
          installer.installEnqueuedPackagesAfterExtraction(task2.id, gitCheckout.subject, data, logLevel);
        } else {
          const caller2 = caller;
          if (caller2.kind === CallerKind.IsolatedLinker) {
            caller2.value.onPackageExtracted(task2.id, data);
          } else if (manager.defersRemotePackage(task2.id, resolution)) {
            manager.keepArrivedPackage(task2.id, resolution, data);
          } else {
            const ref = new Ref<u32>(packageId);
            const pkg = manager.processExtractedTarballPackage(ref, resolution, data, logLevel);
            packageId = ref.value;
            if (pkg !== null) {
              const waitersOfAppendedPackage = resolveWaitersOfAppendedPackage(manager, task2.id, pkg, installPeer);
              if (waitersOfAppendedPackage instanceof ThrownInstallErrorError) return waitersOfAppendedPackage;
            }
          }
        }
        if (logLevelShowProgress(logLevel)) {
          const old = hasUpdatedThisRun.value;
          hasUpdatedThisRun.value = true;
          if (!old) setNodeName(manager, downloadsNode(manager), alias, bytesNear(DOWNLOAD));
        }
        break;
      }
    }
  }
  return true;
}

const DOWNLOAD: string = PROGRESS_STRINGS_DOWNLOAD_EMOJI;

const EXTRACT: string = PROGRESS_STRINGS_EXTRACT_EMOJI;

/**
 * Returns `(failed, retry)`. `failed` means the connection died before a response, or during a 2xx
 * or 3xx response. `blocking` means the caller blocks on this one request, so it isn't retried
 * after a timeout or a 501 (Not Implemented).
 */
export function downloadOutcome(response: Pinned<HTTPClientResult>, blocking: boolean): [boolean, boolean] {
  const proxyConnectResponse = response.proxyConnectResponse;
  const proxyStatus = proxyConnectResponse !== null ? proxyConnectResponse.value.response.statusCode : null;
  const m = response.metadata;
  const failed = m === null ? proxyStatus === null : response.fail !== null && m.response.statusCode < 400;
  const metadata = response.metadata;
  const status = metadata !== null ? metadata.response.statusCode : proxyStatus;
  const fail = response.fail;
  const isFinal =
    fail !== null &&
    (fail.kind === HttpErrorErrorKind.Cert ||
      fail.kind === HttpErrorErrorKind.ERR_TLS_CERT_ALTNAME_INVALID ||
      fail.kind === HttpErrorErrorKind.TooManyRedirects);
  // Another attempt would fail in the same way.
  const responseFail = response.fail;
  const silence =
    (responseFail !== null && responseFail.kind === HttpErrorErrorKind.Timeout) || response.connectErrno === SystemErrno.ETIMEDOUT;
  const retry =
    !isFinal &&
    !(blocking && (silence || status === 501)) &&
    (failed || (status !== null && (status > 499 || status === 429 || status === 408)));
  return [failed, retry];
}

/** `ProxyConnectFailed (407)`: a refused CONNECT is reported with the proxy's status. */
class DownloadFailure implements Value {
  constructor(
    readonly first: string,
    readonly second: Pinned<HTTPClientResult>,
  ) {}

  fmt(f: Formatter): true | null {
    "use inline";
    f.add(this.first);
    const reply = this.second.proxyConnectResponse;
    if (reply !== null) {
      f.add(` (${reply.value.response.statusCode})`);
      return true;
    }
    return true;
  }
}

export function pendingTaskCount(self: PackageManager): u32 {
  "use inline";
  return (Ordered.load(PACKAGE_MANAGER_INBOX.pendingTasksAt, 0) + (self.retryQueue.len() >>> 0)) >>> 0;
}

export function incrementPendingTasks(self: PackageManager, count: u32): void {
  "use inline";
  self.totalTasks = (self.totalTasks + count) >>> 0;
  // Relaxed is enough, because starting a task has no side effects that other threads depend
  // on.
  const old = Relaxed.add(PACKAGE_MANAGER_INBOX.pendingTasksAt, 0, count);
}

export function flushNetworkQueue(this_: PackageManager): void {
  for (;;) {
    const networkTask = this_.networkTaskFifo.readItemNetworkTask() ?? this_.retryQueue.popDue();
    if (networkTask === null) break;
    const batch =
      networkTask.callback.kind === InstallNetworkTaskCallbackKind.Extract ? this_.networkTarballBatch : this_.networkResolveBatch;
    batch.push(NetworkTask.intoRequest(networkTask));
  }
}

function flushDependencyQueue(this_: PackageManager): void {
  let lastCount: u32 = this_.totalTasks;
  for (;;) {
    flushNetworkQueue(this_);
    advance(this_);
    flushNetworkQueue(this_);
    const old = pinned(this_.patchBatch.moved());
    this_.patchBatch.become(ThreadingThreadPoolBatch.default());
    this_.taskBatch.push(old);
    if (this_.totalTasks === lastCount) return;
    lastCount = this_.totalTasks;
  }
}

export function scheduleTasks(manager: PackageManager): usize {
  const count = manager.taskBatch.len + manager.networkResolveBatch.length + manager.networkTarballBatch.length;
  incrementPendingTasks(manager, count);
  THREAD_POOL.derefTrue();
  const old = pinned(manager.taskBatch.moved());
  manager.taskBatch.become(ThreadingThreadPoolBatch.default());
  threadPoolSchedule(old);
  const all = manager.networkResolveBatch.drain(0, manager.networkResolveBatch.length).all();
  const drain = manager.networkTarballBatch.drain(0, manager.networkTarballBatch.length).all();
  let any_: boolean = false;
  for (const http of all) {
    unboundedQueuePush_BoxAsyncHTTP(HTTPTHREAD_INBOX.tasks, http);
    any_ = true;
  }
  for (const http of drain) {
    unboundedQueuePush_BoxAsyncHTTP(HTTPTHREAD_INBOX.tasks, http);
    any_ = true;
  }
  if (any_) {
    if (!isInitialized()) unreachable();
    wakeup();
  }
  // Git tasks were counted as pending when they were queued.
  startGitTasks(manager);
  return count;
}

export function allocGithubUrlForRef(this_: PackageManager, repository: Repository, committish: Bytes): Buf {
  let githubApiUrl = letters("https://api.github.com");
  const url = packageManagerEnv(this_).get(letters("GITHUB_API_URL"));
  if (url !== null) {
    if (url.length !== 0) githubApiUrl = url;
  }
  const owner = this_.lockfile.str(repository.owner);
  const repo = this_.lockfile.str(repository.repo);
  const out = pinned(new Buf());
  // repo might be empty if dep is https://github.com/... style
  addAsUtf8(out, withoutTrailingSlash(githubApiUrl));
  out.addShort(0x2f736f7065722fn, 7);
  addAsUtf8(out, owner);
  out.push(47);
  addAsUtf8(out, repo);
  out.addText(repo.length !== 0 ? "/" : "");
  out.addShort(0x2f6c6c6162726174n, 8);
  addAsUtf8(out, committish);
  return out.moved();
}

/** A later dependency that joins an entry left in `taskQueue` waits forever. Returns the waiters. */
function forgetFailedGitTask(this_: PackageManager, taskId: Id, name: Bytes): Vec<TaskCallbackContext> {
  "use inline";
  failUpdateRequests(this_, taskId, name, null, false);
  this_.networkDedupeMap.remove(taskId);
  return (this_.taskQueue.remove(taskId) ?? pinned(new Vec<TaskCallbackContext>())).moved();
}

/**
 * How often a failed manifest request is retried. When `bunx` already has a copy of the tool, it
 * only asks once whether that copy is the latest, and runs the copy if it gets no answer.
 */
function manifestRetryCount(manager: PackageManager, taskId: Id, name: Bytes, fail: HttpErrorError | null): u16 {
  if (BUN_INTERNAL_BUNX_HAS_COPY.get() === true && isBunxInstall() && manager.updateRequests.some(x => isSame(x.name, name))) return 0;
  // No dependency is waiting for this manifest. It's only nice to have, for example for the bins
  // of a migrated lockfile, so without a network connection it isn't retried.
  // `FailedToOpenSocket` means that `connect(2)` itself failed, as it does on macOS for a closed
  // loopback port.
  if (
    fail !== null &&
    (fail.kind === HttpErrorErrorKind.ConnectionRefused ||
      fail.kind === HttpErrorErrorKind.DNSResolveFailed ||
      fail.kind === HttpErrorErrorKind.FailedToOpenSocket) &&
    !isNetworkTaskRequired(manager, taskId) &&
    !manager.taskQueue.containsKey(taskId, autoHashContextCtxHash_Id)
  )
    return 0;
  return manager.options.maxRetryCount;
}

/**
 * Set when a download for a package named on the command line ran out of attempts, and no attempt
 * got an answer about the package.
 */
const REQUEST_GOT_NO_ANSWER: Lasting<boolean[]> = only<boolean>(false);

/**
 * The exit code (`EX_TEMPFAIL`) that tells `bunx` that the `bun add` it spawned couldn't reach the
 * registry, and that it linked and saved nothing.
 */
export const BUNX_REGISTRY_UNREACHABLE: u32 = 75;

/**
 * Returns true if `dir`, the directory of the root package.json, is where `bunx` spawned its `bun
 * add`. A command that merely inherits the environment variable runs in another directory and gets
 * no special treatment.
 */
export function isBunxTree(dir: Bytes): boolean {
  const tree = BUN_INTERNAL_BUNX_INSTALL.get();
  if (tree === null) return false;
  if (!isAbsolute(tree)) return false;
  const tree2 = withoutTrailingSep(tree);
  const dir2 = withoutTrailingSep(dir);
  if (isSame(tree2, dir2)) return true;
  // `dir` comes from `getcwd`, which resolves the symlinks in the path that `bunx` passed.
  const realTree = pinned(pathBufferPoolGet());
  try {
    const realDir = pinned(pathBufferPoolGet());
    try {
      const tree = caught(() => realpath(zBoxAsZstr(zBoxFromBytes(tree2)), realTree.buf), ThrownSysErrorError);
      const dir = caught(() => realpath(zBoxAsZstr(zBoxFromBytes(dir2)), realDir.buf), ThrownSysErrorError);
      if (!(tree instanceof ThrownSysErrorError) && !(dir instanceof ThrownSysErrorError)) return isSame(tree, dir);
      return false;
    } finally {
      realDir.drop();
    }
  } finally {
    realTree.drop();
  }
}

function isBunxInstall(): boolean {
  "use inline";
  return isBunxTree(FileSystem.get().topLevelDir());
}

/** The error that a command returns when a request failed before it linked or saved anything. */
export function failedRequestError(): InstallErrorError {
  "use inline";
  if (REQUEST_GOT_NO_ANSWER[0] && isBunxInstall()) exit(BUNX_REGISTRY_UNREACHABLE);
  return { kind: InstallErrorErrorKind.InstallFailed };
}

/**
 * The contents of the package.json in `bunx`'s install directory while packages are being linked.
 * If `bunx` finds this content later, the install didn't finish.
 */
export const BUNX_UNFINISHED_PACKAGE_JSON: Bytes = bytesOf("{}\n");

/**
 * Called right before anything is linked. Up to this point the copy that `bunx` already has is
 * untouched and still usable, so an install with errors stops here.
 */
export function beginLinkingForBunx(rootPackageJsonPath: Bytes, hadErrors: boolean): void {
  const dir = dirname(rootPackageJsonPath);
  if (!(dir !== null && isBunxTree(dir))) return;
  if (hadErrors) crash();
  failureOf(() => File.writeFileFd(fdCwd(), rootPackageJsonPath, BUNX_UNFINISHED_PACKAGE_JSON), ThrownSysErrorError);
}

/**
 * `bun add` and `bun update <name>` exit 1 and save nothing when a download for the request fails.
 * `unanswered` means the download is required, and no attempt got a response about the package.
 */
export function failUpdateRequests(
  this_: PackageManager,
  taskId: Id,
  packageName: Bytes,
  tarball: Subject | null,
  unanswered: boolean,
): void {
  if (this_.subcommand === Subcommand.Remove) return;
  // Every package in `bunx`'s install directory is there for the one tool that it was asked to
  // run.
  const forBunx = unanswered && isBunxInstall();
  const lockfile = this_.lockfile;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const dependencies = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const taskCallbackContexts = this_.taskQueue.get(taskId, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
  const waiters: Lasting<TaskCallbackContext[]> = taskCallbackContexts !== null ? taskCallbackContexts.all() : [];
  // An npm tarball task has no waiters: the dependencies it was for already resolved to its package.
  // A dependency that is refreshed still has the package of bun.lock, which the task was not for.
  let packageId: u32 | null;
  if (tarball !== null) {
    let x: u32 | null;
    switch (tarball.kind) {
      case SubjectKind.Dependency: {
        if (lockfile.isRefreshing(tarball.value)) {
          x = null;
          break;
        }
        const id = tarball.value;
        x = id < resolutions.length && resolutions[id] !== INVALID_PACKAGE_ID ? resolutions[id] : null;
        break;
      }
      case SubjectKind.Package:
        x = tarball.id;
        break;
    }
    packageId = x;
  } else {
    packageId = null;
  }
  const pending = this_.pendingFilteredWrite;
  let anyFailed: boolean = false;
  for (const request of this_.updateRequests) {
    // A request names a package.json key, which an `npm:` alias or an override spells differently from `packageName`.
    const workspacesOfUpdateRequest = lockfile.workspacesOfUpdateRequest(pending, this_.workspaceNameHash, request).all();
    let found: boolean = false;
    for (const item of workspacesOfUpdateRequest) {
      const lists = multiArrayListItemsDependencies(lockfile.packages);
      if (item < lists.length) {
        const list = lists[item];
        const lent: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([list.off, (list.off + list.len) >>> 0]);
        const from = lent.value[0];
        const end = lent.value[1];
        let holds: boolean = false;
        for (let item = from; item < end; item++) {
          if (item < dependencies.length && request.matches(dependencies[item], stringBuf)) {
            let holds2: boolean = packageId !== null && item < resolutions.length && resolutions[item] === packageId;
            if (!holds2) {
              let holds: boolean = false;
              for (const waiter of waiters) {
                const holds2 =
                  waiter.kind === TaskCallbackContextKind.Dependency && waiter.value === item
                    ? true
                    : waiter.kind === TaskCallbackContextKind.RootDependency && waiter.value === item
                      ? true
                      : false;
                if (holds2) {
                  holds = true;
                  break;
                }
              }
              holds2 = holds;
            }
            if (holds2) {
              holds = true;
              break;
            }
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
    }
    if (forBunx || found || isSame(request.name, packageName)) {
      request.failed = true;
      anyFailed = true;
    }
  }
  if (anyFailed) {
    this_.options.do_ = this_.options.do_ & (~(DO_SAVE_LOCKFILE | DO_SAVE_YARN_LOCK | DO_INSTALL_PACKAGES) & 0xffff);
    if (unanswered) REQUEST_GOT_NO_ANSWER[0] = true;
  }
}

/** Runs once per pass. Skipped for auto-install, because the limit also applies to `fetch()`. */
function throttleAfterNetworkError(manager: PackageManager, hasNetworkError: Ref<boolean>): void {
  if (manager.options.runtimeAutoInstall) return;
  const old = hasNetworkError.value;
  hasNetworkError.value = true;
  if (old) return;
  const min = manager.options.minSimultaneousRequests;
  const max = MAX_SIMULTANEOUS_REQUESTS[0];
  if (max > min) {
    const lowered = Math.max(min, max - Math.trunc(max / 4));
    MAX_SIMULTANEOUS_REQUESTS[0] = lowered;
    if (logLevelIsVerbose(manager.options.logLevel)) {
      if (ENABLE_ANSI_COLORS_STDERR[0]) {
        logMut(manager).addWarningFmt(null, LOC_EMPTY, `request failed twice, limiting to ${lowered} concurrent requests`);
      } else {
        logMut(manager).addWarningFmt(null, LOC_EMPTY, `request failed twice, limiting to ${lowered} concurrent requests`);
      }
    }
  }
}

export function generateNetworkTaskForTarball(
  this_: PackageManager,
  taskId: Id,
  githubUrl: Bytes | null,
  isRequired: boolean,
  subject: Subject,
  package_: Pinned<Package<u64>>,
): Pinned<NetworkTask> | null {
  // Only reached when the tarball is not already extracted in the cache.
  if (this_.options.offline === OfflineMode.Offline) {
    offlineMiss(this_, taskId, "", package_.name, isRequired);
    throw new ThrownForTarballError(ForTarballError.Offline);
  }
  if (hasCreatedNetworkTask(this_, taskId, isRequired)) return null;
  const tempDir = caught(() => tryGetTemporaryDirectory(this_), ThrownDirectoryError);
  if (tempDir instanceof ThrownDirectoryError) {
    const why = tempDir.error;
    exitOrLog(this_, why);
    markNetworkTaskFailed(this_, taskId);
    // No task was started, so the entry is removed. Otherwise a later enqueue would wait
    // for a task that never runs.
    this_.taskQueue.remove(taskId);
    throw new ThrownForTarballError(ForTarballError.AlreadyFailed);
  }
  const networkTask = NetworkTask.create(this_, taskId);
  const pkgName = this_.lockfile.str(package_.name);
  const url =
    githubUrl ??
    (githubUrl === null && package_.resolution.tag === TAG_Npm
      ? this_.lockfile.str(package_.resolution.npm().url)
      : this_.lockfile.str(package_.resolution.remoteTarball()));
  let scope: Pinned<Scope>;
  let authorization: Authorization;
  if (package_.resolution.tag === TAG_Npm) {
    scope = scopeForPackageName(this_, pkgName);
    authorization = Authorization.AllowAuthorization;
  } else if (package_.resolution.tag === TAG_RemoteTarball && this_.lockfile.isTarballUrlOfProject(url)) {
    // One download serves every name that the URL is listed under, so the name picks no scope.
    scope = this_.options.scope;
    authorization = Authorization.AllowAuthorization;
  } else {
    scope = scopeForPackageName(this_, pkgName);
    authorization = Authorization.NoAuthorization;
  }
  const registry = folderCacheKey(this_, scope);
  const name = storedString(pkgName);
  const x = pinned(package_.resolution.copy());
  const inTrustedDependencies = this_.lockfile.inTrustedDependencies(pkgName);
  const x2 = pinned(package_.meta.integrity.copy());
  const unpinned = subjectStaysUnpinned(subject, this_);
  const urlStoredString = storedString(url);
  let githubResolved: Bytes = NOTHING;
  if (package_.resolution.tag === TAG_Github) {
    const resolved = this_.lockfile.str(package_.resolution.github().resolved);
    if (resolved.length >= 1) {
      // Copied here: extract workers must not read lockfile buffers.
      FileSystem.get().dirnameStore;
      githubResolved = handleOom(dirnameStoreAppend(true, resolved));
    }
  }
  const extractTarball = pinned(
    new ExtractTarball(
      name,
      /* resolution */ x.moved(),
      tempDir,
      subject,
      /* skipVerify */ false,
      inTrustedDependencies,
      /* integrity */ x2.moved(),
      unpinned,
      urlStoredString,
      githubResolved,
      registry,
    ),
  );
  let result2: true | ThrownForTarballError;
  try {
    networkTask.forTarball(this_, extractTarball, scope, authorization);
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownForTarballError)) throw e;
    result2 = e;
  }
  if (result2 instanceof ThrownForTarballError) {
    const err = result2.error;
    // No task will ever complete the dedupe entry, so a later enqueue would wait forever.
    markNetworkTaskFailed(this_, taskId);
    throw new ThrownForTarballError(err);
  }
  if (usesStreamingExtraction()) {
    // Pre-create the extract Task and streaming state here on the
    // main thread: `preallocated_resolve_tasks` is not thread-safe,
    // and the streaming extractor needs a stable `Task` pointer so
    // it can push the result onto `resolveTasks` when it finishes.
    const extractTask = uniqueIntoRaw(createExtractTaskForStreaming(this_, networkTask));
    networkTask.streamingExtractTask = extractTask;
    networkTask.tarballStream = TarballStream.init(extractTask, uniqueAsPtr(networkTask));
  }
  return networkTask;
}

export function drainDependencyList(self: PackageManager): void {
  for (;;) {
    // Step 2. If there were cached dependencies, go through all of those but don't download
    // the devDependencies for them.
    flushDependencyQueue(self);
    if (verboseInstall()) flush();
    // It's only network requests here because we don't store tarballs.
    scheduleTasks(self);
    // With no task left to finish, nothing would ever try the dependency at the front of
    // the queue again. It stays unresolved, so that the ones behind it get their turn.
    if (pendingTaskCount(self) > 0) return;
    const queue = self.lockfile.scratch.dependencyListQueue;
    const head = queue.head();
    if (head === null) {
      // A package can be downloaded while the one whose turn comes first has failed in
      // a way that left its dependency waiting. Nothing else arrives, so it is added now.
      if (self.appendNextRemotePackage(RemoteTurn.NothingElseArrives)) continue;
      return;
    }
    // However a request ends, it leaves a manifest or a `ManifestFailure` for `bindRow` to
    // find. A dependency that still waits here has been forgotten by one of those paths.
    if (CI_ASSERT) unreachable();
    queue.finishRowsBefore(head, (head.rows.off + 1) >>> 0);
    queue.waitsFor = null;
  }
}

export function hasCreatedNetworkTask(self: PackageManager, taskId: Id, isRequired: boolean): boolean {
  "use inline";
  const gpe = self.networkDedupeMap.getOrPut(taskId, DedupeMapEntry.default2);
  // if there's an existing network task that is optional, we want to make it non-optional if this one would be required
  const to = gpe.valuePtr;
  aim<DedupeMapEntry>(
    to,
    aimed<DedupeMapEntry>(to).withIsRequired(
      !gpe.foundExisting ? isRequired : aimed<DedupeMapEntry>(gpe.valuePtr).isRequired || isRequired,
    ),
  );
  return gpe.foundExisting;
}

export function isNetworkTaskRequired(self: PackageManager, taskId: Id): boolean {
  "use inline";
  const v = self.networkDedupeMap.get(taskId, identityContextCtxHash_Id, identityContextCtxEql_Id);
  if (v !== null) return v.isRequired;
  return true;
}

export function markNetworkTaskFailed(self: PackageManager, taskId: Id): void {
  const turn = eventLoopHandleIterationNumber(self.eventLoop);
  const i = self.networkDedupeMap.getIndex(taskId, identityContextCtxHash_Id, identityContextCtxEql_Id);
  let dedupeMapEntry: Aim<DedupeMapEntry> | null;
  if (i !== null) {
    dedupeMapEntry =
      self.networkDedupeMap.slots.room[i] !== null
        ? new ToPlace<DedupeMapEntry>(
            () => self.networkDedupeMap.slots.room[i]![1],
            dedupeMapEntry2 => {
              self.networkDedupeMap.slots.room[i] = [self.networkDedupeMap.slots.room[i]![0], dedupeMapEntry2];
            },
          )
        : null;
  } else {
    dedupeMapEntry = null;
  }
  if (dedupeMapEntry !== null) {
    aim<DedupeMapEntry>(dedupeMapEntry, aimed<DedupeMapEntry>(dedupeMapEntry).withFailed(true));
    aim<DedupeMapEntry>(dedupeMapEntry, aimed<DedupeMapEntry>(dedupeMapEntry).withMissedIn(turn));
  }
}

export function networkTaskHasFailed(self: PackageManager, taskId: Id): boolean {
  "use inline";
  const dedupeMapEntry = self.networkDedupeMap.get(taskId, identityContextCtxHash_Id, identityContextCtxEql_Id);
  return dedupeMapEntry !== null && dedupeMapEntry.failed;
}

export function allocGithubUrl(self: PackageManager, repository: Repository): Buf {
  "use inline";
  const committish = self.lockfile.str(repository.committish);
  return allocGithubUrlForRef(self, repository, committish);
}

/**
 * A manifest request ended without a manifest, and the messages logged since `logMark` say why.
 * Removes them from the log, because each dependency that needs the manifest reports the failure
 * when it's resolved. If no dependency asked for the manifest, `populateManifestCache` did, and
 * its caller reads the log. In that case this returns false and leaves the log alone.
 */
function leaveFailureToDependencies(
  manager: PackageManager,
  installPeer: boolean,
  taskId: Id,
  logMark: usize,
  failure: Pinned<ManifestFailure>,
): boolean | ThrownInstallErrorError {
  const mut = manager.taskQueue.getMut(taskId);
  const waiting = mut !== null ? pinned(mut.taken()) : null;
  if (waiting === null) {
    manager.manifestFailures.insert(taskId, pinned(ManifestFailure.alreadyReported()));
    return false;
  }
  keepManifestFailure(manager, taskId, logMark, failure);
  // `advance` tries the queued dependencies again. Only imports of the runtime wait in this list.
  const result = processDependencyList(manager, waiting, installPeer);
  if (result instanceof ThrownInstallErrorError) return result;
  return true;
}

/** Resolves the rows that waited for a task. */
function processDependencyList(
  manager: PackageManager,
  dependencyList: Pinned<Vec<TaskCallbackContext>>,
  installPeer: boolean,
): true | ThrownInstallErrorError {
  "use inline";
  for (const item of dependencyList.all()) {
    const result = manager.processDependencyListItem(item, installPeer);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  return true;
}

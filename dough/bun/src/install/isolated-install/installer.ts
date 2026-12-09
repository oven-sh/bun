"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orNull, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed, boxed, oneOf } from "../../../rust/pointers.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Ordered, Relaxed, bitOf, catchUp, ch, int, lastingOf, letters, u64 } from "dough";
import { scriptsGetList } from "../../ahead.ts";
import { AddErrorOptions, LOC_EMPTY, Log } from "../../ast/index.ts";
import { CI_ASSERT } from "../../bun-core/env.ts";
import {
  type FormatUTF8,
  FormatUTF8AsDisplay,
  PathFormatOptions,
  PathSep,
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedResolutionFormatterU642,
  fmtOsPath,
  forTerminal,
  quote,
  redactedFmt,
  redactedNpmUrl,
} from "../../bun-core/fmt.ts";
import { NodeId, handleOom2 } from "../../bun-core/global.ts";
import { Destination, err as outputErr, errGeneric, errSys, printTintedTo, printTo } from "../../bun-core/output.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { type Fd, fdCwd, zBoxAsBytes, zBoxAsZstr, zStrFromSliceWithNul, zStrLen } from "../../bun-core/util.ts";
import { ArrayHashMap, AutoContext, MapEntryKind, StringHashMap } from "../../collections/array-hash-map.ts";
import type { DynamicBitSet } from "../../collections/bit-set.ts";
import { ArrayIdentityContext } from "../../collections/identity-context.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { atomEq, u32Hash } from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { dropFileCopier, dropHardlinker } from "../../common/members.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { ownDrop, ownEql2, ownHash3 } from "../../common/traits.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import {
  type Dependency,
  ExternalSlice,
  behaviorIsBundled,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsWorkspace,
} from "../../install-types/resolver-hooks.ts";
import { BStrAsDisplay } from "../behind.ts";
import { LinkOrder, Linker, Tag as BinTag, binTargetEscapesPackageDir } from "../bin.ts";
import { RenameError, ThrownRenameError, renameRetryRename } from "../cache-publish.ts";
import { isLinkPath } from "../dependency.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorErrNameName,
  errorFromSysErrorError,
  errorName,
} from "../error.ts";
import { type ExtractData, TaskCallbackContextKind, buntaghashbufMake, invalid_dependency_id } from "../index.ts";
import { type Integrity, tagIsSupported } from "../integrity.ts";
import { folderIsInsidePackage } from "../isolated-install.ts";
import { FileCopier } from "./file-copier.ts";
import { Hardlinker } from "./hardlinker.ts";
import {
  type DependenciesItem,
  type Store,
  fmtGlobalStorePath,
  fmtStorePath,
  multiArrayListEntryColumnsItemsDependencies,
  multiArrayListItemsDepId,
  multiArrayListItemsEntryHash,
  multiArrayListItemsHoisted,
  multiArrayListItemsNestedFolder,
  multiArrayListItemsNodeId,
  multiArrayListItemsParents,
  multiArrayListItemsPkgId,
  multiArrayListItemsStep,
  newIdEq,
  newIdFrom,
  newIdGet,
} from "./store.ts";
import { Strategy, Symlinker } from "./symlinker.ts";
import type { Lockfile } from "../lockfile.ts";
import {
  multiArrayListItemsBin,
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
  multiArrayListItemsScripts,
} from "../lockfile/package.ts";
import type { List, Scripts } from "../lockfile/package/scripts.ts";
import {
  BUN_TAG,
  Method,
  type Staging,
  StagingKind,
  StagingLock,
  StagingPath,
  type Summary,
  layFolderLinks,
  methodFromU8,
  renameStagingIntoPlace,
} from "../package-install.ts";
import { INBOX, logMut, verboseInstall } from "../package-manager.ts";
import type { Id } from "../package-manager-task.ts";
import {
  cacheDirectoryIfOpen,
  cachedGitFolderName,
  cachedGithubFolderName,
  cachedNpmPackageFolderName,
  cachedTarballFolderName,
} from "../package-manager/package-manager-directories.ts";
import { isPackageRequired } from "../package-manager/package-manager-enqueue.ts";
import {
  DO_RUN_SCRIPTS,
  ENABLE_FORCE_SAVE_LOCKFILE,
  OfflineMode,
  enableFailEarly,
  enableForceInstall,
  logLevelIsSilent,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "../package-manager/package-manager-options.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { incrementPendingTasks, pendingTaskCount } from "../package-manager/run-tasks.ts";
import { linksBinsGlobally } from "../package-manager/update-request.ts";
import { CallbackKind, PatchTask } from "../patch-install.ts";
import { PkgInfo, PostinstallOptimizer, postinstallOptimizerGetNativeBinlinkReplacementPackageId } from "../postinstall-optimizer.ts";
import { LinkedNodeModules, removeEntriesMissingFrom, removePlantedLink, removePlantedLinks } from "../prune.ts";
import {
  type ResolutionType,
  TAG_Folder,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_Npm,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_Symlink,
  TAG_Workspace,
  type Tag as InstallResolutionTag,
  tagCanEnqueueInstallTask,
  tagIsGit,
} from "../resolution.ts";
import type { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { appendTo } from "../../model/ast.ts";
import { exit } from "../../model/core.ts";
import type { Display } from "../../model/core/fmt.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { fastRandom } from "../../model/core/util.ts";
import { link } from "../../model/install/isolated-install/hardlinker.ts";
import { printLinkError as isolatedInstallInstallerPrintLinkError, startTask } from "../../model/install/isolated-install/installer.ts";
import { wake } from "../../model/install/package-manager-real.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { borrow } from "../../model/sys/dir.ts";
import { renameat2 } from "../../model/sys/posix-impl.ts";
import { unboundedQueuePush } from "../../model/threading/unbounded-queue.ts";
import { waitGroupWait } from "../../model/threading/wait-group.ts";
import { bunPathsComponents, dirname, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath, type ResetScope } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { hasDotDot } from "../../paths/portable.ts";
import type { BackRef } from "../../ptr/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { type SemverStringString, builderStringHash, stringSlice } from "../../semver/index.ts";
import { Dir, fdMakePath } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { fdDeleteTree } from "../../sys/fd.ts";
import {
  RemoveOnDrop,
  RenameMode,
  TAG_link,
  TAG_symlink,
  directoryExistsAt,
  lstat,
  readlink,
  renameat,
  sIslnk,
  setFileOffset,
  stat,
  symlink,
  unlink,
} from "../../sys/index.ts";
import type { CountedTask, Task as ThreadingThreadPoolTask } from "../../threading/thread-pool.ts";

export class Installer {
  readonly stagingLockAt: Inline<Lasting<(StagingLock | null)[]>, 1>;

  get stagingLock(): StagingLock | null {
    return this.stagingLockAt[0];
  }

  set stagingLock(x: StagingLock | null) {
    this.stagingLockAt[0] = x;
  }

  readonly supportedBackendAt: Inline<Bytes, 1> = new Uint8Array(1);

  get supportedBackend(): u8 {
    return this.supportedBackendAt[0];
  }

  set supportedBackend(x: u8) {
    this.supportedBackendAt[0] = x;
  }

  constructor(
    /** BACKREF, as `manager`. */
    readonly lockfile: Lockfile | null,
    readonly summary: Inline<Pinned<Summary>>,
    readonly installed: Inline<Pinned<DynamicBitSet>>,
    readonly isNewBunModules: boolean,
    /** Set when the project's root `node_modules` is a symlink. */
    readonly linked: LinkedNodeModules | null,
    /** Taken by the first task that links a project-local package. */
    stagingLock: StagingLock | null,
    /** BACKREF, never null; not `&'a mut`: the tasks on the thread pool all read through it. */
    readonly manager: PackageManager | null,
    readonly store: Store,
    readonly taskQueue: Inline<Pinned<Vec<Task | null>>>,
    public tasks: Lasting<Task[]>,
    /** An `InstallMethod`. */
    supportedBackend: u8,
    /** Built before tasks spawn and only read concurrently afterwards. */
    readonly trustedDependenciesFromUpdateRequests: Inline<Pinned<ArrayHashMap<u32, true>>>,
    /** `<cache_dir>/links`: the global virtual store; `node_modules/.bun/<storepath>` links to it. */
    readonly globalStorePath: Bytes | null,
    /** An entry is built in `<cache>/links/<storepath>-<hash>.tmp-<this>/`, renamed when complete. */
    readonly globalStoreTmpSuffix: u64,
    /** Main-thread only: `waiters_head[dep]` starts the intrusive list of blocked entries waiting on `dep`, linked through `nextWaiter`. */
    readonly waitersHead: Lasting<u32[]>,
    readonly nextWaiter: Lasting<u32[]>,
    /** Main-thread only: see `releaseMembers`. */
    public heldMembers: Pinned<Vec<u32>> | null,
    /** Main-thread only: see `leaveOutEntry`. */
    readonly leftOutEntries: Inline<Pinned<Vec<u32>>>,
    /** Main-thread only: entries that returned `Result.RunScripts`, in that order. */
    readonly pendingLifecycleScripts: Inline<Pinned<VecDeque<u32>>>,
  ) {
    this.stagingLockAt = [stagingLock];
    this.supportedBackendAt[0] = supportedBackend;
  }

  dropSelf(): void {
    "use inline";
    waitGroupWait();
  }

  resolution(entryId: u32): Pinned<ResolutionType<u64>> {
    return multiArrayListItemsResolution(this.lockfile!.packages)[this.store.ids(entryId).pkgId];
  }

  pkgName(entryId: u32): Bytes {
    const pkgId = this.store.ids(entryId).pkgId;
    return this.lockfile!.str(multiArrayListItemsName(this.lockfile!.packages)[pkgId]);
  }

  /**
   * Only called on the main thread while the entry's task isn't running, so relaxed ordering is
   * enough.
   */
  setStep(entryId: u32, step: Step): void {
    "use inline";
    const at = newIdGet(entryId);
    multiArrayListItemsStep(this.store.entries)[at] = step;
  }

  /** Called from main thread, for an existing project-local store entry. */
  startRelinkTask(entryId: u32): void {
    const newlyTrusted = this.isNewlyTrusted(entryId);
    const at = newIdGet(entryId);
    const task = this.tasks[at];
    task.relink = Relink.Pending;
    task.newlyTrusted = newlyTrusted;
    this.setStep(entryId, Step.SymlinkDependencies);
    startTask(this, entryId);
  }

  /**
   * Like the hoisted linker, runs a `link:` dependency's scripts if no dependent links to
   * `target` yet. Call this before the dependents' tasks start, because they create those links.
   */
  startLinkTask(entryId: u32, target: Bytes): void {
    const linked = !enableForceInstall(this.manager!.options.enable) && this.hasLinkFromDependent(entryId, target);
    if (linked && !this.isNewlyTrusted(entryId)) {
      this.setStep(entryId, Step.Done);
      this.onTaskComplete(entryId, CompleteState.Skipped);
      return;
    }
    if (linked) this.tasks[newIdGet(entryId)].relink = Relink.Unchanged as Relink;
    this.setStep(entryId, Step.RunPreinstall);
    startTask(this, entryId);
  }

  hasLinkFromDependent(entryId: u32, target: Bytes): boolean {
    const result = caught(() => stat(target), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) return false;
    const target2 = pinned(result.copy());
    const entryDependencies = multiArrayListEntryColumnsItemsDependencies(this.store.entries);
    const dependents = multiArrayListItemsParents(this.store.entries)[newIdGet(entryId)];
    const all = dependents.all();
    let found: boolean = false;
    for (const item of all) {
      const dependenciesItems = entryDependencies[newIdGet(item)].slice();
      let holds: boolean = false;
      for (const dependenciesItem of dependenciesItems) {
        if (!newIdEq(dependenciesItem.entryId, entryId)) continue;
        const st = caught(() => stat(this.absDependencyLinkPath(item, dependenciesItem.depId).asSlice()), ThrownSysErrorError);
        if (!(st instanceof ThrownSysErrorError)) {
          if (st.stIno === target2.stIno && st.stDev === target2.stDev) {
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
    return found;
  }

  /**
   * Returns true if an earlier install blocked the entry's scripts and the package may be
   * trusted now. `Step.RunPreinstall` checks the trust and runs them.
   */
  isNewlyTrusted(entryId: u32): boolean {
    const ids = this.store.ids(entryId);
    const { depId, pkgId } = ids;
    if (this.trustedDependenciesFromUpdateRequests.containsU32(pkgId)) return true;
    const added = this.manager!.summary.addedTrustedDependencies;
    if (added.count() === 0 || depId === invalid_dependency_id) return false;
    const lockfile = this.lockfile!;
    const dep = lockfile.buffers.dependencies.room[depId];
    const pkgs = lockfile.packages;
    const trustedName = multiArrayListItemsResolution(pkgs)[pkgId].trustedName<[SemverStringString, u64]>(
      [dep.name, dep.nameHash],
      [multiArrayListItemsName(pkgs)[pkgId], multiArrayListItemsNameHash(pkgs)[pkgId]],
    );
    const [name, nameHash] = trustedName;
    const arrayIdentityContext = added.getArrayIdentityContext(int(nameHash & 0xffffffffn));
    return arrayIdentityContext !== null && isSame(arrayIdentityContext, stringSlice(name, lockfile.buffers.stringBytes.bytes()));
  }

  onPackageExtracted(taskId: Id, data: Pinned<ExtractData>): void {
    const removed = this.manager!.taskQueue.remove(taskId);
    if (removed === null) return;
    for (const installCtx of removed.all()) {
      if (installCtx.kind !== TaskCallbackContextKind.IsolatedPackageInstallContext) continue;
      const entryId = installCtx.value;
      const pkgId = this.store.ids(entryId).pkgId;
      if (tagIsSupported(data.integrity.tag)) this.recordExtractedIntegrity(pkgId, data.integrity);
      let patched: true | ThrownTaskError;
      try {
        const patchInfo = this.packagePatchInfo(pkgId);
        this.applyPackagePatch(entryId, patchInfo);
        patched = true;
      } catch (e) {
        if (!(e instanceof ThrownTaskError)) throw e;
        patched = e;
      }
      if (!(patched instanceof ThrownTaskError)) {
        startTask(this, entryId);
      } else {
        const err = patched.error;
        this.onTaskFail(entryId, err);
      }
    }
  }

  /**
   * Called on the main thread before the package's tasks start, because they use the integrity
   * to name a tarball's cache entry.
   */
  recordExtractedIntegrity(pkgId: u32, integrity: Pinned<Integrity>): void {
    const pkgs = this.lockfile!.packages;
    if (pkgId >= pkgs.len) unreachable();
    const recorded: Pinned<Integrity> | null = pkgs.meta.room[pkgId].integrity;
    if (tagIsSupported(recorded.tag)) return;
    recorded.become(integrity);
    this.manager!.options.enable = this.manager!.options.enable | ENABLE_FORCE_SAVE_LOCKFILE;
  }

  /**
   * Called from main thread when a tarball download or extraction fails.
   * Without this, the upfront pending-task slot for each waiting entry is
   * never released and the install loop blocks forever on
   * `pendingTaskCount() == 0`.
   */
  onPackageDownloadError(taskId: Id, name: Bytes, resolution: Pinned<ResolutionType<u64>>, err: InstallErrorError, url: Bytes): void {
    const callbacks = this.manager!.taskQueue.remove(taskId);
    if (callbacks === null) {
      // No waiting entry — still surface the error so it isn't lost.
      const stringBuf = this.lockfile!.buffers.stringBytes.bytes();
      errGeneric("failed to download <b>{}@{}<r>: {}\n  <d>{}<r>", [
        formatted(f => escapeControlCharsFmt_BStr(name, f)),
        formatted(f => escapeControlCharsFmt(forTerminal(resolution.fmt(stringBuf, PathSep.Auto)), f, redactedFmt)),
        asUtf8(downloadErrorReason(err)),
        formatted(f => redactedNpmUrl(url).fmt2(f)),
      ]);
      flush();
      return;
    }
    for (const installCtx of callbacks.all()) {
      if (installCtx.kind === TaskCallbackContextKind.IsolatedPackageInstallContext) {
        const entryId = installCtx.value;
        const url2 = kept(url);
        this.onTaskFail(entryId, { kind: TaskErrorKind.Download, err, url: url2 });
      }
    }
  }

  onOptionalPackageDownloadError(taskId: Id): void {
    const callbacks = this.manager!.taskQueue.remove(taskId);
    if (callbacks === null) return;
    for (const installCtx of callbacks.all()) {
      if (installCtx.kind === TaskCallbackContextKind.IsolatedPackageInstallContext) {
        const entryId = installCtx.value;
        this.leaveOutEntry(entryId);
      }
    }
  }

  /** Main thread. Reported by whoever saw the download fail, or by `reportOfflineMisses`. */
  onDownloadNotQueued(entryId: u32): void {
    const ids = this.store.ids(entryId);
    const { depId, pkgId } = ids;
    const offline = this.manager!.options.offline === OfflineMode.Offline;
    if (offline) this.summary.offlineMisses.push(pkgId);
    if (!isPackageRequired(this.manager!, depId, pkgId)) {
      this.leaveOutEntry(entryId);
      return;
    }
    this.setStep(entryId, Step.Done);
    this.onTaskComplete(entryId, offline ? CompleteState.Skipped : CompleteState.Fail);
  }

  applyPackagePatch(entryId: u32, patchInfo: PatchInfo): void {
    if (patchInfo.kind !== PatchInfoKind.Patch) return;
    const patch = patchInfo.value;
    const patchTask = PatchTask.newApplyPatchHash(
      this.manager!,
      this.store.ids(entryId).pkgId,
      patch.contentsHash,
      patch.nameAndVersionHash,
    );
    // Every peer variant shares one patched cache dir (named by the patch
    // contents hash, not the peer set). Once it exists, reuse it: rebuilding
    // it replaces the directory under earlier entries' running hardlink tasks.
    const callback = patchTask.callback;
    if (callback.kind === CallbackKind.Apply) {
      const apply = callback.value;
      let result: boolean;
      try {
        result = directoryExistsAt(apply.cacheDir, zBoxAsZstr(apply.cacheDirSubpath));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = false;
      }
      if (result) return;
    }
    patchTask.getApply();
    handleOom2(true);
    const patchTaskCallback = patchTask.callback;
    if (patchTaskCallback.kind === CallbackKind.Apply) {
      const apply = patchTaskCallback.value;
      if (apply.logger.hasErrors()) {
        const log = Log.init();
        appendTo(apply.logger, log);
        throw new ThrownTaskError({ kind: TaskErrorKind.Patching, value: log });
      }
      apply.logger.print(errorWriter());
    }
  }

  /** Called from main thread */
  onTaskFail(entryId: u32, err: TaskError): void {
    this.setStep(entryId, Step.Done);
    const stringBuf = this.lockfile!.buffers.stringBytes.bytes();
    const pkgRes = this.resolution(entryId);
    const pkgName = this.pkgName(entryId);
    const pkgResFmt = forTerminal(pkgRes.fmt(stringBuf, PathSep.Auto));
    switch (err.kind) {
      case TaskErrorKind.LinkPackage: {
        const err2 = err.value;
        errSys(err2.clone(), "failed to link package: {}@{}", [
          formatted(f => escapeControlCharsFmt_BStr(pkgName, f)),
          formatted(f => escapeControlCharsFmt_RedactedResolutionFormatterU642(pkgResFmt, f)),
        ]);
        break;
      }
      case TaskErrorKind.SymlinkDependencies: {
        const err2 = err.value;
        errSys(err2.clone(), "failed to symlink dependencies for package: {}@{}", [
          formatted(f => escapeControlCharsFmt_BStr(pkgName, f)),
          formatted(f => escapeControlCharsFmt_RedactedResolutionFormatterU642(pkgResFmt, f)),
        ]);
        break;
      }
      case TaskErrorKind.Patching: {
        const patchLog = err.value;
        errGeneric("failed to patch package: {}@{}", [
          formatted(f => escapeControlCharsFmt_BStr(pkgName, f)),
          formatted(f => escapeControlCharsFmt_RedactedResolutionFormatterU642(pkgResFmt, f)),
        ]);
        patchLog.print(errorWriter());
        break;
      }
      case TaskErrorKind.Binaries: {
        const err2 = err.value;
        outputErr(errorErrNameName(err2), "failed to link binaries for package: {}@{}", [
          formatted(f => escapeControlCharsFmt_BStr(pkgName, f)),
          formatted(f => escapeControlCharsFmt_RedactedResolutionFormatterU642(pkgResFmt, f)),
        ]);
        break;
      }
      case TaskErrorKind.DependencyBinaries: {
        const depErrs = err.value;
        for (const [depEntryId, depErr] of depErrs) {
          outputErr(errorErrNameName(depErr), "failed to link binaries of dependency {}@{} for package: {}@{}", [
            asUtf8(this.pkgName(depEntryId)),
            formatted(f => escapeControlCharsFmt(forTerminal(this.resolution(depEntryId).fmt(stringBuf, PathSep.Auto)), f, redactedFmt)),
            formatted(f => escapeControlCharsFmt_BStr(pkgName, f)),
            formatted(f => escapeControlCharsFmt(pkgResFmt, f, redactedFmt)),
          ]);
        }
        break;
      }
      case TaskErrorKind.Download: {
        const { err: err2, url } = err;
        errGeneric("failed to download <b>{}@{}<r>: {}\n  <d>{}<r>", [
          formatted(f => escapeControlCharsFmt_BStr(pkgName, f)),
          formatted(f => escapeControlCharsFmt(pkgResFmt, f, redactedFmt)),
          asUtf8(downloadErrorReason(err2)),
          formatted(f => redactedNpmUrl(url).fmt2(f)),
        ]);
        break;
      }
      case TaskErrorKind.RunScripts: {
        const err2 = err.value;
        outputErr(errorErrNameName(err2), "failed to run lifecycle scripts for package: {}@{}", [
          formatted(f => escapeControlCharsFmt_BStr(pkgName, f)),
          formatted(f => escapeControlCharsFmt_RedactedResolutionFormatterU642(pkgResFmt, f)),
        ]);
        // The package is at its final path, so the next install would treat it as
        // installed.
        this.deleteStoreCopy(entryId);
        break;
      }
    }
    flush();
    // Clean up the staging directory so a half-built global-store entry
    // doesn't leak in the cache (it would never be reused — the suffix is
    // random — but it's wasted disk).
    if (this.entryUsesGlobalStore(entryId)) {
      // A staged link that failed only wrote to the staging directory.
      let result: true | ThrownSysErrorError;
      try {
        const globalStoreEntryPath = pinned(this.globalStoreEntryPath(entryId, Which.Staging));
        fdDeleteTree(fdCwd(), globalStoreEntryPath.asSlice());
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
    } else {
      const isSet = this.stagingLockAt[0] !== null;
      catchUp();
      if (isSet) {
        const lock = this.stagingLockAt[0]!;
        if (pkgRes.canEnqueueInstallTask()) {
          let result: true | ThrownSysErrorError;
          try {
            const localStagingPath = pinned(this.localStagingPath(entryId, lock.mode));
            fdDeleteTree(fdCwd(), localStagingPath.asSlice());
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
        }
      }
    }
    // Like the hoisted linker, exit without saving the lockfile when a patch does not apply.
    if (enableFailEarly(this.manager!.options.enable) || err.kind === TaskErrorKind.Patching) exit(1);
    // Remove the symlinks to this `link:` dependency. Otherwise `startLinkTask` in the next
    // install would consider it already linked and never run its scripts.
    if (pkgRes.tag === TAG_Symlink && this.isTrusted(entryId)) this.leftOutEntries.push(entryId);
    this.summary.fail = (this.summary.fail + 1) >>> 0;
    INBOX.decrementPendingTasks();
    this.resumeUnblockedTasks(entryId);
  }

  /** Called from main thread */
  onTaskBlocked(entryId: u32): void {
    // race condition (fixed now): task decides it is blocked because one of its dependencies
    // has not finished. before the task can mark itself as blocked, the dependency finishes its
    // install, causing the task to never finish because resumeUnblockedTasks is called before
    // its state is set to blocked.
    //
    // fix: check if the task is unblocked after the task returns blocked, and only set/unset
    // blocked from the main thread.
    if (this.isMember(entryId)) {
      const held = this.heldMembers;
      if (held !== null) {
        held.push(entryId);
        this.setStep(entryId, Step.Blocked);
        return;
      }
    }
    const blockedOn = this.isTaskBlocked(entryId, pinned(ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext)));
    if (blockedOn === null) {
      this.setStep(entryId, Step.SymlinkDependencyBinaries);
      startTask(this, entryId);
      return;
    }
    this.setStep(entryId, Step.Blocked);
    this.pushWaiter(blockedOn, entryId);
  }

  /**
   * Called on the main thread. Resumes the workspaces once they're the only tasks left, so that
   * their scripts see the finished install.
   */
  releaseMembers(): void {
    const pending = pendingTaskCount(this.manager!);
    const held = this.heldMembers;
    if (held !== null && held.length !== 0 && held.length === pending) {
      const old = this.heldMembers;
      this.heldMembers = null;
      for (const entryId of (old ?? pinned(new Vec<u32>())).all()) this.onTaskBlocked(entryId);
    }
  }

  isMember(entryId: u32): boolean {
    return this.resolution(entryId).tag === TAG_Workspace;
  }

  /** Main thread, once every task is done. A member's scripts can write the files of its bins. */
  relinkBinsOfMembersWithScripts(): void {
    const store = this.store;
    const pkgBins = multiArrayListItemsBin(this.lockfile!.packages);
    const members = pinned(new Vec<u32>());
    for (const task of this.tasks) {
      const entryId = task.entryId;
      if (
        task.scripts !== null &&
        this.isMember(entryId) &&
        pkgBins[store.ids(entryId).pkgId].tag !== BinTag.None &&
        !this.leftOutEntries.all().some(other => newIdEq(other, entryId))
      )
        members.push(store.ids(entryId).pkgId);
    }
    if (members.length === 0) return;
    // Compare by package, because a `workspace:` dependency on a workspace can have its own
    // entry.
    const dependencies = multiArrayListEntryColumnsItemsDependencies(store.entries);
    const dependents = pinned(new Vec<u32>());
    for (let item = 0; item < dependencies.length; item++) {
      const deps = dependencies[item];
      if (
        !deps.slice().some(x => {
          const pkgId = store.ids(x.entryId).pkgId;
          return members.all().includes(pkgId);
        })
      ) {
        continue;
      }
      dependents.push(newIdFrom(item >>> 0));
    }
    for (const dependent of dependents.all()) {
      // It depends on a workspace, so its `Which.Staging` is where it is.
      const result = failureOf(() => this.linkDependencyBins(dependent), ThrownTaskError);
      if (result instanceof ThrownTaskError) {
        const err = result.error;
        incrementPendingTasks(this.manager!, 1);
        this.onTaskFail(dependent, err);
      }
    }
  }

  /** Main thread only. */
  pushWaiter(dep: u32, waiter: u32): void {
    "use inline";
    const at = newIdGet(dep);
    this.nextWaiter[newIdGet(waiter)] = this.waitersHead[at];
    this.waitersHead[at] = waiter;
  }

  /** Returns the first unfinished non-cyclic dependency; runs on main and task threads, so `parentDedupe` must not be shared. */
  isTaskBlocked(entryId: u32, parentDedupe: Pinned<ArrayHashMap<u32, true>>): u32 | null {
    const entries = this.store.entries;
    const entryDeps = multiArrayListEntryColumnsItemsDependencies(entries);
    const entrySteps = multiArrayListItemsStep(entries);
    const deps = entryDeps[newIdGet(entryId)];
    for (const dep of deps.slice()) {
      if (Ordered.load(entrySteps, newIdGet(dep.entryId)) !== 7) {
        // See `releaseMembers`.
        if (this.isMember(dep.entryId) && !this.isMember(entryId)) continue;
        parentDedupe.clearRetainingCapacity();
        if (this.store.isCycle(entryId, dep.entryId, parentDedupe)) continue;
        return dep.entryId;
      }
    }
    return null;
  }

  /** Called from main thread */
  onTaskComplete(entryId: u32, state: CompleteState): void {
    INBOX.decrementPendingTasks();
    this.resumeUnblockedTasks(entryId);
    const manager = this.manager!;
    if (logLevelShowProgress(manager.options.logLevel)) manager.progress.completeOne(NodeId.Install);
    const ids = this.store.ids(entryId);
    const { depId, pkgId } = ids;
    const dependencies = this.lockfile!.buffers.dependencies.all();
    const relink = this.tasks[newIdGet(entryId)].relink;
    const state2 =
      relink === Relink.Unchanged ||
      relink === Relink.ChangedOptional ||
      depId === invalid_dependency_id ||
      behaviorIsWorkspace(dependencies[depId].behavior) ||
      this.isMember(entryId)
        ? CompleteState.Skipped
        : state;
    switch (state2) {
      case CompleteState.Success:
        break;
      case CompleteState.Skipped:
        this.summary.skipped = (this.summary.skipped + 1) >>> 0;
        return;
      default:
        this.summary.fail = (this.summary.fail + 1) >>> 0;
        return;
    }
    const isDuplicate = this.installed.isSet(pkgId);
    this.summary.success = (this.summary.success + bitOf(!isDuplicate)) >>> 0;
    this.installed.set(pkgId);
    // Count once per package, like `success`. A package has one store entry per set of peers.
    const blockedScripts = this.tasks[newIdGet(entryId)].blockedScripts;
    if (blockedScripts > 0 && !isDuplicate) {
      const entryAutoContext = this.summary.packagesWithBlockedScripts.entryAutoContext(
        int(dependencies[depId].nameHash & 0xffffffffn),
        u32Hash,
        atomEq,
      );
      let x: Aim<usize>;
      if (entryAutoContext.kind === MapEntryKind.Occupied) {
        const o = entryAutoContext.value;
        const at = o.idx;
        x = oneOf(o.map.values.room, at);
      } else {
        const v = entryAutoContext.value;
        const i = v.map.pushEntryUsize(v.key, 0, v.hash);
        x = oneOf(v.map.values.room, i);
      }
      aim<usize>(x, aimed<usize>(x) + blockedScripts);
    }
  }

  /** Called from main thread; dependents finish without the entry. Returns `deleteStoreCopy`. */
  leaveOutEntry(entryId: u32): boolean {
    // Delete it first, so that the dependents that resume don't link its binaries.
    const deleted = this.deleteStoreCopy(entryId);
    this.leftOutEntries.push(entryId);
    const at = newIdGet(entryId);
    Relaxed.store(multiArrayListItemsStep(this.store.entries), at, 7);
    this.onTaskComplete(entryId, CompleteState.Skipped);
    return deleted;
  }

  /** False without a copy in this project's store: other entries are the user's own folders. */
  deleteStoreCopy(entryId: u32): boolean {
    const tag = this.resolution(entryId).tag;
    const isStoreCopy = !this.entryUsesGlobalStore(entryId) && (tagCanEnqueueInstallTask(tag) || tag === TAG_Folder);
    if (
      isStoreCopy &&
      !(failureOf(() => this.removePlantedLinksIn(entryId, Installer.storePathLen()), ThrownSysErrorError) instanceof ThrownSysErrorError)
    ) {
      if (tag === TAG_Folder) {
        // Nothing cleans up a staging path next to a folder, so delete it in place.
        this.deleteLocalStorePackageInPlace(entryId);
      } else {
        makeOnce(this.stagingLockAt, 0, () => StagingLock.acquire());
        catchUp();
        const staging = this.stagingLockAt[0]!.mode;
        // Don't wait, because a running script keeps its package open on Windows. Whatever
        // the error, nothing is left installed.
        failureOf(() => this.clearLocalStorePackage(entryId, staging, false), ThrownSysErrorError);
      }
    }
    return isStoreCopy;
  }

  /** Deletes the `installedMarker` file first, because `deleteTree` can stop midway. */
  deleteLocalStorePackageInPlace(entryId: u32): void {
    const path = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => this.absStorePath(entryId), ThrownSysErrorError);
    if (!!(path instanceof ThrownSysErrorError)) return;
    if (isLink(path.asSlice()) === false) {
      const patchInfo = caught(() => this.packagePatchInfo(this.store.ids(entryId).pkgId), ThrownTaskError);
      if (!(patchInfo instanceof ThrownTaskError)) {
        const hashBuf = zeros(26);
        const tag = this.resolution(entryId).tag;
        const marker = installedMarker(tag, patchInfo, hashBuf);
        let kept: Pinned<ResetScope<Pinned<HeapBackend>>> | null = null;
        let x: true | ThrownSysErrorError;
        try {
          try {
            const made = pinned(path.pushScoped(marker));
            kept = made;
            unlink(made.path.asSlice());
            x = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            x = e;
          }
        } finally {
          if (kept !== null) kept.drop();
        }
      }
    }
    failureOf(() => fdDeleteTree(fdCwd(), path.asSlice()), ThrownSysErrorError);
  }

  /** Of `<project>/node_modules/.bun`, which `installIsolatedPackages` looked at. */
  static storePathLen(): usize {
    const store = pinned(GenericPath.fromTopLevelDir());
    store.push(letters("node_modules/.bun"));
    return zStrLen(store.asSlice());
  }

  /**
   * Call before anything in the entry is written or deleted. `realLen` is the length of the
   * part that was already checked.
   */
  removePlantedLinksIn(entryId: u32, realLen: usize): void {
    if (this.isNewBunModules) return;
    const bin = pinned(this.absStoreNodeModulesPath(entryId));
    const nodeModulesLen = zStrLen(bin.asSlice());
    bin.push(letters(".bin"));
    removePlantedLinks(bin.asSlice(), realLen);
    const package_ = pinned(this.absStorePath(entryId));
    // A cached package replaces whatever is at its path. A folder's files are linked into
    // the existing directory.
    removePlantedLinks(
      this.resolution(entryId).canEnqueueInstallTask() ? (package_.dirname() ?? NOTHING) : package_.asSlice(),
      nodeModulesLen,
    );
  }

  /**
   * Called on the main thread. An entry that stays at its final path counts as installed, so its
   * scripts would never run.
   */
  discardEntriesWithUnfinishedScripts(failed: u32): void {
    // A task that still runs would put its entry in place after this has looked at it.
    waitGroupWait();
    const all = multiArrayListItemsStep(this.store.entries);
    for (let index = 0; index < all.length; index++) {
      const entryId = newIdFrom(index >>> 0);
      // Every unfinished trusted entry is discarded, because it is not known yet whether it
      // has scripts: a bun.lock written by an older Bun does not record that.
      if (newIdEq(entryId, failed) || (Ordered.load(all, index) !== 7 && this.isTrusted(entryId))) {
        this.deleteStoreCopy(entryId);
        // Also remove the symlinks to a `link:` dependency, because `startLinkTask` takes
        // them to mean that its scripts already ran.
        if (this.resolution(entryId).tag === TAG_Symlink) this.leftOutEntries.push(entryId);
      }
    }
    this.unlinkLeftOutEntries();
  }

  /**
   * Returns true if the scripts of a dependency's entry may run. Called on the main thread and
   * on task threads.
   */
  isTrusted(entryId: u32): boolean {
    const ids = this.store.ids(entryId);
    const { depId, pkgId } = ids;
    if (depId === invalid_dependency_id) return false;
    const lockfile = this.lockfile!;
    return (
      this.trustedDependenciesFromUpdateRequests.containsU32(pkgId) ||
      lockfile.hasTrustedDependency(
        this.manager!.options,
        lockfile.str(lockfile.buffers.dependencies.room[depId].name),
        this.pkgName(entryId),
        this.resolution(entryId),
      )
    );
  }

  /** Main thread, once no task runs: tasks read `lockfile.trustedDependencies` without a lock. */
  recordUpdateRequestTrust(): void {
    if (this.trustedDependenciesFromUpdateRequests.isEmpty()) return;
    const lockfile = this.lockfile!;
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const pkgNames = multiArrayListItemsName(lockfile.packages);
    const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
    const entries = this.store.entries;
    const names = pinned(new Vec<Bytes>());
    const all = this.tasks;
    const nodeId = multiArrayListItemsNodeId(entries);
    const count = Math.min(all.length, nodeId.length);
    for (let i = 0; i < count; i++) {
      const task = all[i];
      const nodeId2 = nodeId[i];
      const pkgId = multiArrayListItemsPkgId(this.store.nodes)[newIdGet(nodeId2)];
      if (task.scripts === null || !this.trustedDependenciesFromUpdateRequests.containsU32(pkgId)) continue;
      const depId = multiArrayListItemsDepId(this.store.nodes)[newIdGet(nodeId2)];
      const name = pkgResolutions[pkgId].trustedName(lockfile.buffers.dependencies.room[depId].name, pkgNames[pkgId]);
      names.push(kept(stringSlice(name, stringBuf)));
    }
    if (names.length === 0) return;
    const manager = this.manager!;
    if (manager.lockfile.trustedDependencies === null)
      manager.lockfile.trustedDependencies = ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(
        ArrayIdentityContext,
      );
    const trusted = manager.lockfile.trustedDependencies;
    for (const name of names.all()) trusted.insertU32(int(builderStringHash(name) & 0xffffffffn), kept(name), ownHash3, ownEql2);
    manager.trustedDepsToAddToPackageJson.add(names.all());
    names.length = 0;
  }

  /** Main thread only: `completed` just reached `Step.Done`; re-check every entry waiting on it. */
  resumeUnblockedTasks(completed: u32): void {
    const entrySteps = multiArrayListItemsStep(this.store.entries);
    if (CI_ASSERT) {
      if (entrySteps[newIdGet(completed)] !== 7) unreachable();
    }
    const parentDedupe = pinned(ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext));
    const at = newIdGet(completed);
    const old = this.waitersHead[at];
    this.waitersHead[at] = 0xffffffff;
    let waiter: u32 = old;
    while (!newIdEq(waiter, 0xffffffff)) {
      const entryId = waiter;
      const at = newIdGet(entryId);
      const old = this.nextWaiter[at];
      this.nextWaiter[at] = 0xffffffff;
      waiter = old;
      if (CI_ASSERT) {
        if (entrySteps[newIdGet(entryId)] !== 8) unreachable();
      }
      const blockedOn = this.isTaskBlocked(entryId, parentDedupe);
      if (blockedOn !== null) {
        this.pushWaiter(blockedOn, entryId);
        continue;
      }
      this.setStep(entryId, Step.SymlinkDependencyBinaries);
      startTask(this, entryId);
    }
  }

  /** A patch entry without a hash is an error, not `PatchInfo.None`. */
  packagePatchInfo(pkgId: u32): PatchInfo {
    const lockfile = this.lockfile!;
    if (lockfile.patchedDependencies.len() === 0 && this.manager!.patchedDependenciesToRemove.len() === 0) {
      return { kind: PatchInfoKind.None };
    }
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const pkgs = lockfile.packages;
    const pkgName = stringSlice(multiArrayListItemsName(pkgs)[pkgId], stringBuf);
    const pkgNameHash = multiArrayListItemsNameHash(pkgs)[pkgId];
    const pkgRes = multiArrayListItemsResolution(pkgs)[pkgId];
    const versionBuf = pinned(new Buf());
    addAsUtf8(versionBuf, pkgName);
    versionBuf.push(64);
    if (pkgRes.tag === TAG_Workspace) {
      const workspaceVersion = lockfile.workspaceVersions.get_2(pkgNameHash, ownHash3, ownEql2);
      if (workspaceVersion !== null) versionBuf.addText(formatted(f => workspaceVersion.fmt(stringBuf).fmt(f)));
    } else {
      versionBuf.addText(formatted(f => pkgRes.fmt(stringBuf, PathSep.Posix).fmt(f)));
    }
    const nameAndVersionHash = builderStringHash(versionBuf.bytes());
    const patch = lockfile.patchedDependencies.get_2(nameAndVersionHash, ownHash3, ownEql2);
    if (patch !== null) {
      const contentsHash = patch.patchfileHash();
      if (contentsHash === null) {
        const log = Log.init();
        log.addErrorFmtOpts(
          `the hash of patch file ${displayed(quote(stringSlice(patch.path, stringBuf)))} was not calculated before install, this is a bug in Bun`,
          AddErrorOptions.default(),
        );
        throw new ThrownTaskError({ kind: TaskErrorKind.Patching, value: log });
      }
      return { kind: PatchInfoKind.Patch, value: new PatchInfoPatch(nameAndVersionHash, contentsHash) };
    }
    if (this.manager!.patchedDependenciesToRemove.containsKeyAutoContext(nameAndVersionHash)) return { kind: PatchInfoKind.Remove };
    return { kind: PatchInfoKind.None };
  }

  /**
   * Returns the name of the entry's folder in the cache. It's empty for a tarball whose
   * integrity isn't known yet.
   */
  cachedFolderName(buf: Bytes, entryId: u32, patchHash: u64 | null): Bytes {
    const manager = this.manager!;
    const pkgRes = this.resolution(entryId);
    if (pkgRes.tag === TAG_Npm) return cachedNpmPackageFolderName(manager, buf, this.pkgName(entryId), pkgRes.npm().version, patchHash);
    if (pkgRes.tag === TAG_Git) return cachedGitFolderName(manager, buf, pkgRes.git(), patchHash);
    if (pkgRes.tag === TAG_Github) return cachedGithubFolderName(manager, buf, pkgRes.github(), patchHash);
    if (pkgRes.tag === TAG_LocalTarball || pkgRes.tag === TAG_RemoteTarball) {
      const pkgId = this.store.ids(entryId).pkgId;
      return cachedTarballFolderName(manager, buf, multiArrayListItemsMeta(this.lockfile!.packages)[pkgId].integrity, pkgRes, patchHash);
    }
    unreachable();
  }

  /**
   * Runs `Step.LinkPackage` for a folder dependency, on a task thread. Returns the warnings to
   * store in `Task.leftOutLinks`.
   */
  linkFolder(entryId: u32): Vec<Bytes> {
    const skipDirnames: Lasting<Bytes[]> = [Z];
    const path = this.lockfile!.str(this.resolution(entryId).folder());
    // The folder isn't in the cache, so whether it's on another device is checked for each
    // folder dependency.
    // Windows lists the folder through a handle and reads its files by `absPath`.
    const absPath = pinned(GenericPath.resolve([FileSystem.get().topLevelDir(), path]));
    using folderDir = Dir.open(path);
    this.removePlantedLinksIn(entryId, Installer.storePathLen());
    // The hardlink and copy walks below only visit what the folder contains now. First remove
    // what it no longer has from the old copy, and any symlink that they would write through.
    const copy_ = pinned(this.storePath(entryId));
    const result = caught(() => Dir.open(path), ThrownSysErrorError);
    const result2 = caught(() => Dir.open(copy_.asSlice()), ThrownSysErrorError);
    const held: [Pinned<Dir> | ThrownSysErrorError, Pinned<Dir> | ThrownSysErrorError] = [result, result2];
    let held2PartLives = true;
    let held2PartLives2 = true;
    try {
      if (!(held[0] instanceof ThrownSysErrorError) && !(held[1] instanceof ThrownSysErrorError)) {
        const src = held[0];
        const dest = held[1];
        held2PartLives = false;
        held2PartLives2 = false;
        try {
          try {
            removeEntriesMissingFrom(src, dest);
          } finally {
            dest.drop();
          }
        } finally {
          src.drop();
        }
      }
    } finally {
      if (held2PartLives) {
        const gone = held[0];
        if (!(gone instanceof ThrownSysErrorError)) gone.drop();
      }
      if (held2PartLives2) {
        const gone = held[1];
        if (!(gone instanceof ThrownSysErrorError)) gone.drop();
      }
    }
    const src = pinned(longOsPath(absPath.asSlice()));
    const dest = pinned(GenericPath.fromU8(copy_.asSlice()));
    const hardlinker = pinned(Hardlinker.init(folderDir.fd, src, dest, skipDirnames));
    let hardlinked: boolean;
    try {
      const result = failureOf(() => link(hardlinker), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        hardlinked = true;
      } else {
        if (result instanceof ThrownSysErrorError && needsCopy(result.error)) {
          hardlinked = false;
        } else {
          if (!(result instanceof ThrownSysErrorError)) unreachable();
          const err = result.error;
          isolatedInstallInstallerPrintLinkError(
            "hardlink package folder",
            err,
            new FormatUTF8AsDisplay(boxed(osPath(hardlinker.src.asSlice()))),
            hardlinker.dest.asSlice(),
          );
          throw new ThrownSysErrorError(err);
        }
      }
    } finally {
      dropHardlinker(hardlinker);
    }
    if (!hardlinked) {
      // rewind the dir cursor the hardlink walk consumed (Windows restarts the scan itself)
      setFileOffset(folderDir.fd, 0n);
      const fileCopier = pinned(
        FileCopier.init(folderDir.fd, longOsPath(absPath.asSlice()), GenericPath.fromU8(copy_.asSlice()), skipDirnames),
      );
      try {
        const result = failureOf(() => fileCopier.copy(), ThrownSysErrorError);
        if (result instanceof ThrownSysErrorError) {
          const err = result.error;
          isolatedInstallInstallerPrintLinkError(
            "copy package",
            err,
            new FormatUTF8AsDisplay(boxed(osPath(fileCopier.srcPath.asSlice()))),
            fileCopier.destSubpath.asSlice(),
          );
          throw new ThrownSysErrorError(err);
        }
      } finally {
        dropFileCopier(fileCopier);
      }
    }
    const pkgId = this.store.ids(entryId).pkgId;
    if (this.lockfile!.isTrustedFolderPackage(pkgId)) {
      const result = caught(() => Dir.open(copy_.asSlice()), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        using dest = result;
        return layFolderLinks(path, dest);
      }
    }
    return new Vec<Bytes>();
  }

  /** `Relaxed`: an optimization, it's okay if another thread doesn't see the update "in time". */
  setBackend(method: Method): Method {
    "use inline";
    this.supportedBackendAt[0] = method;
    return method;
  }

  /** Task thread. True: the entry had no directory before. */
  linkCachedPackage(entryId: u32): boolean {
    const patchInfo = this.packagePatchInfo(this.store.ids(entryId).pkgId);
    const buf = pinned(pathBufferPoolGet());
    let subpath: Pinned<GenericPath<Pinned<HeapBackend>>>;
    try {
      const name = this.cachedFolderName(buf.buf, entryId, patchInfoContentsHash(patchInfo));
      // `fromParts` writes native separators.
      subpath = GenericPath.fromParts([name]);
    } finally {
      buf.drop();
    }
    const cache = cacheDirectoryIfOpen()!;
    const cacheDirPath = zBoxAsBytes(cache.path);
    const cacheDir = cache.handle.fd;
    const usesGlobalStore = this.entryUsesGlobalStore(entryId);
    let staging: Staging;
    if (usesGlobalStore) {
      // Clear any leftover staging directory from a crashed earlier run with the same suffix.
      let staging2: Pinned<GenericPath<Pinned<HeapBackend>>>;
      try {
        staging2 = this.globalStoreEntryPath(entryId, Which.Staging);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: e.error });
      }
      let result: true | ThrownSysErrorError;
      try {
        fdDeleteTree(fdCwd(), staging2.asSlice());
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      staging = { kind: StagingKind.Off };
    } else {
      makeOnce(this.stagingLockAt, 0, () => StagingLock.acquire());
      catchUp();
      staging = this.stagingLockAt[0]!.mode;
    }
    let linkInPlace: boolean = false;
    let madeEntry: boolean = false;
    for (;;) {
      // If this install created `node_modules/.bun`, nothing from this entry is in there yet.
      if (!usesGlobalStore && (!this.isNewBunModules || linkInPlace)) {
        // An entry that lost global-store eligibility is still a link into that store.
        let staging2: Pinned<GenericPath<Pinned<HeapBackend>>>;
        try {
          staging2 = this.absLocalStoreEntryPath(entryId);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: e.error });
        }
        const isStaleLink = isLink(staging2.asSlice());
        if (isStaleLink === true) {
          let result: true | ThrownSysErrorError;
          try {
            removeLink(staging2.asSlice());
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            if (err.getErrno() !== SystemErrno.ENOENT) {
              // Do NOT proceed: the backend below would write *through* the live symlink.
              throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: err });
            }
          }
        }
        madeEntry ||= isStaleLink !== false;
        if (isStaleLink === false) {
          try {
            this.removePlantedLinksIn(entryId, zStrLen(staging2.asSlice()));
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: e.error });
          }
          let result: true | ThrownSysErrorError;
          try {
            this.clearLocalStorePackage(entryId, staging, true);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          linkInPlace ||= result instanceof ThrownSysErrorError;
        }
      }
      let backend = methodFromU8(this.supportedBackendAt[0]);
      let linked: true | ThrownSysErrorError;
      for (;;) {
        // Rebuilt per iteration; this only re-runs once on an EXDEV/OPNOTSUPP retry.
        let dest: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownSysErrorError;
        if (usesGlobalStore || linkInPlace) {
          dest = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => this.realStorePath(entryId, Which.Staging), ThrownSysErrorError);
        } else {
          try {
            dest = this.localStagingPath(entryId, staging);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            dest = e;
          }
        }
        if (dest instanceof ThrownSysErrorError) {
          const err = dest.error;
          linked = new ThrownSysErrorError(err);
          break;
        }
        const destSubpath = GenericPath.fromU8(dest.asSlice());
        if (backend === Method.Clonefile) {
          backend = this.setBackend(Method.Hardlink);
          continue;
        }
        if (backend === Method.Hardlink) {
          let result: Pinned<Dir> | ThrownSysErrorError;
          try {
            result = borrow(cacheDir).openAt(subpath.asSlice());
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            if (verboseInstall()) {
              const p = subpath.asSlice();
              printTo(Destination.Stderr, `Failed to open cache directory for hardlink: ${asUtf8(p)}\n`);
              flush();
            }
            throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: err });
          }
          const dir = result;
          using dir3: Pinned<Dir> = dir;
          const fd = dir.fd;
          const self = pinned(GenericPath.join([cacheDirPath, subpath.asSlice()]));
          const hardlinker = pinned(Hardlinker.init(fd, longOsPath(self.asSlice()), destSubpath, []));
          try {
            const result = failureOf(() => link(hardlinker), ThrownSysErrorError);
            if (!(result instanceof ThrownSysErrorError)) {
              linked = true;
              break;
            }
            const err = result.error;
            if (needsCopy(err)) {
              backend = this.setBackend(Method.Copyfile);
              continue;
            }
            isolatedInstallInstallerPrintLinkError(
              "hardlink package",
              err,
              new BStrAsDisplay(lastingOf(1, subpath.asSlice())),
              hardlinker.dest.asSlice(),
            );
            linked = new ThrownSysErrorError(err);
            break;
          } finally {
            dropHardlinker(hardlinker);
          }
        }
        let dir2: Pinned<Dir>;
        try {
          try {
            dir2 = borrow(cacheDir).openAt(subpath.asSlice());
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            isolatedInstallInstallerPrintLinkError(
              "open cache directory for copyfile",
              e.error,
              new BStrAsDisplay(lastingOf(1, subpath.asSlice())),
              destSubpath.asSlice(),
            );
            throw new ThrownSysErrorError(e.error);
          }
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: e.error });
        }
        using dir: Pinned<Dir> = dir2;
        const fileCopier = pinned(FileCopier.init(dir2.fd, GenericPath.fromParts([cacheDirPath, subpath.asSlice()]), destSubpath, []));
        try {
          const result = failureOf(() => fileCopier.copy(), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            linked = true;
            break;
          }
          const err = result.error;
          isolatedInstallInstallerPrintLinkError(
            "copy package",
            err,
            new BStrAsDisplay(lastingOf(1, subpath.asSlice())),
            fileCopier.destSubpath.asSlice(),
          );
          linked = new ThrownSysErrorError(err);
          break;
        } finally {
          dropFileCopier(fileCopier);
        }
      }
      if (linked instanceof ThrownSysErrorError) {
        const err = linked.error;
        if (!usesGlobalStore && !linkInPlace && err.getErrno() === SystemErrno.ENAMETOOLONG) {
          // The staging name can be longer than the package's name.
          linkInPlace = true;
          continue;
        }
        // Whatever is at the final path counts as installed.
        if (linkInPlace) this.deleteStoreCopy(entryId);
        throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: err });
      }
      if (usesGlobalStore || linkInPlace || this.commitLocalStorePackage(entryId, staging)) return madeEntry;
      // The rename was refused: link again, in place.
      linkInPlace = true;
    }
  }

  linkToHiddenNodeModules(entryId: u32): void {
    const store = this.store;
    const lockfile = this.lockfile!;
    const x = multiArrayListItemsHoisted(store.entries)[newIdGet(entryId)] ? store.ids(entryId).depId : null;
    const all: Lasting<u32[]> = x !== null ? [x] : [];
    const dependenciesItems = store.hiddenHoistKeys.all();
    for (const name of all) {
      const lockfileName = lockfile.str(lockfile.buffers.dependencies.room[name].name);
      const store = this.store;
      const lockfile2 = this.lockfile!;
      caught(() => Installer.linkHiddenName(store, lockfile2, entryId, lockfileName, this.isNewBunModules), ThrownSysErrorError);
    }
    for (const name of dependenciesItems) {
      if (!newIdEq(name.entryId, entryId)) continue;
      const lockfileName = lockfile.str(lockfile.buffers.dependencies.room[name.depId].name);
      const store = this.store;
      const lockfile2 = this.lockfile!;
      caught(() => Installer.linkHiddenName(store, lockfile2, entryId, lockfileName, this.isNewBunModules), ThrownSysErrorError);
    }
  }

  /** `entryId` must be the entry of a package whose resolution `canEnqueueInstallTask`. */
  static linkHiddenName(store: Store, lockfile: Lockfile, entryId: u32, name: Bytes, isNewBunModules: boolean): boolean {
    const pkgId = store.ids(entryId).pkgId;
    const pkgName = lockfile.str(multiArrayListItemsName(lockfile.packages)[pkgId]);
    const storePath = fmtStorePath(entryId, store, lockfile);
    const dest = pinned(GenericPath.fromParts([HIDDEN_NODE_MODULES, name]));
    const target = pinned(
      buildPath(path => {
        path.push(letters(".."));
        if (containsChar(name, ch("/"))) path.push(letters(".."));
        path.pushFmt(`${displayed(storePath)}/node_modules/${asUtf8(pkgName)}`);
      }),
    );
    // `installIsolatedPackages` already removed planted links up to here.
    const symlinker = pinned(
      new Symlinker(
        dest.asSlice(),
        target.asSlice(),
        /* realLen */ isNewBunModules ? zStrLen(dest.asSlice()) : HIDDEN_NODE_MODULES.length,
        /* nodeModulesLen */ 0,
        /* isBehindLink */ false,
        /* isAbsolute */ false,
      ),
    );
    // symlinks won't exist if node_modules/.bun is new
    const linkStrategy = isNewBunModules ? Strategy.ExpectMissing : Strategy.ExpectExisting;
    return symlinker.ensureSymlink(linkStrategy);
  }

  maybeReplaceNodeModulesPath(pkgId: u32): u32 | null {
    const manager = this.manager!;
    const lockfile = this.lockfile!;
    if (!manager.postinstallOptimizer.isNativeBinlinkEnabled()) return null;
    const pkgs = lockfile.packages;
    const nameHash = multiArrayListItemsNameHash(pkgs)[pkgId];
    const pkgInfo = pinned(new PkgInfo(nameHash, null, NOTHING));
    const postinstallOptimizer = manager.postinstallOptimizer.get(pkgInfo);
    if (!(postinstallOptimizer !== null && postinstallOptimizer === PostinstallOptimizer.NativeBinlink)) return null;
    const replacementPkgId = postinstallOptimizerGetNativeBinlinkReplacementPackageId(
      multiArrayListItemsResolutions(pkgs)[pkgId].get<u32>(lockfile.buffers.resolutions.all()),
      multiArrayListItemsMeta(pkgs),
      manager.options.cpu,
      manager.options.os,
      manager.options.libc,
    );
    if (replacementPkgId === null) return null;
    const nodePkgIds = multiArrayListItemsPkgId(this.store.nodes);
    const all = multiArrayListItemsNodeId(this.store.entries);
    const newEntryId = positionFrom(0, all.length, i => nodePkgIds[newIdGet(all[i])] === replacementPkgId);
    if (newEntryId === null) return null;
    return newIdFrom(newEntryId >>> 0);
  }

  /** Which dependency links of the entry were written: `Unchanged`, `ChangedOptional`, `Changed`. */
  symlinkDependencies(entryId: u32, strategy: Strategy, madeEntry: boolean): Relink {
    const result = caught(() => this.symlinkDependenciesBehind(null, entryId, strategy, madeEntry), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.getErrno() === SystemErrno.ELOOP && this.resolution(entryId).tag === TAG_Workspace) {
        // `ELOOP` means the workspace's `node_modules` is a symlink (see
        // `Symlinker.nodeModulesLen`). Try again with that symlink resolved.
        const nodeModules = pinned(this.absStoreNodeModulesPath(entryId));
        const linked = LinkedNodeModules.at(nodeModules.asSlice());
        if (linked === null) throw new ThrownSysErrorError(err);
        return this.symlinkDependenciesBehind(linked, entryId, strategy, madeEntry);
      }
    }
    if (result instanceof ThrownSysErrorError) throw result;
    return result;
  }

  /** `own` is set when the entry is a workspace whose own `node_modules` is a symlink. */
  symlinkDependenciesBehind(own: LinkedNodeModules | null, entryId: u32, strategy: Strategy, madeEntry: boolean): Relink {
    const lockfile = this.lockfile!;
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const dependencies = lockfile.buffers.dependencies.all();
    const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
    const pkgId = this.store.ids(entryId).pkgId;
    const pkgRes = pkgResolutions[pkgId];
    const entryNodeModulesName = this.entryStoreNodeModulesPackageName(entryId);
    const usesGlobalStore = this.entryUsesGlobalStore(entryId);
    let dest: Pinned<GenericPath<Pinned<HeapBackend>>> = this.absRealStoreNodeModulesPath(entryId, Which.Staging);
    // A relative symlink is resolved from its real location, so `dest` needs its real path when
    // `node_modules` or the workspace's directory is itself a symlink.
    const path = dest;
    const linked = this.linked;
    const all: Lasting<LinkedNodeModules[]> = linked !== null ? [linked] : [];
    const linkedNodeModuless: Lasting<LinkedNodeModules[]> = own !== null ? [own] : [];
    let found: boolean = false;
    outer: {
      for (const item of all) {
        if (item.resolve(path)) {
          found = true;
          break outer;
        }
      }
      for (const item of linkedNodeModuless) {
        if (item.resolve(path)) {
          found = true;
          break outer;
        }
      }
    }
    if (!found && pkgRes.tag === TAG_Workspace) {
      const path = lockfile.str(pkgRes.workspace());
      const linkedMember = lockfile.linkedMembers.get(path);
      if (linkedMember !== null) dest = GenericPath.fromParts([linkedMember.realPath, letters("node_modules")]);
    }
    const baseLen = zStrLen(dest.asSlice());
    // The links go directly into the symlinked `node_modules` of the project or of a workspace.
    // Not even a first install clears that directory, so it can contain anything.
    const isBehindLink = found && (pkgRes.tag === TAG_Root || pkgRes.tag === TAG_Workspace);
    // `LinkedNodeModules.resolve` explains why Windows needs absolute links here.
    // See `Symlinker.realLen`. A first install with `--filter` doesn't clear the workspaces'
    // `node_modules`.
    const allReal = madeEntry || usesGlobalStore || (this.isNewBunModules && pkgRes.tag !== TAG_Workspace && !isBehindLink);
    let realLen: usize =
      pkgRes.tag === TAG_Root || strategy === Strategy.ExpectMissing ? baseLen : isBehindLink ? baseLen : baseLen - "/node_modules".length;
    const nodeModulesLen = pkgRes.tag === TAG_Workspace ? baseLen : 0;
    let realScope = NOTHING;
    let changed: Relink = Relink.Unchanged;
    for (const dep of multiArrayListEntryColumnsItemsDependencies(this.store.entries)[newIdGet(entryId)].slice()) {
      const depName = stringSlice(dependencies[dep.depId].name, stringBuf);
      dest.truncateHeapBackend(baseLen);
      appendDependencyLinkName(dest, depName, entryNodeModulesName);
      if (
        realLen > baseLen &&
        !(startsWith(depName, realScope) && holdsFor(realScope.length, at => at < depName.length && depName[at] === ch("/")))
      )
        realLen = baseLen;
      const depPkgId = this.store.ids(dep.entryId).pkgId;
      const depRes = pkgResolutions[depPkgId];
      const folderIsInsideThisPackage = depRes.tag === TAG_Folder && folderIsInsidePackage(lockfile, pkgId, depPkgId);
      const depIsNestedFolder = multiArrayListItemsNestedFolder(this.store.entries)[newIdGet(dep.entryId)];
      // `buildStore` only binds a nested folder to the packages containing it.
      let depStorePath: Pinned<GenericPath<Pinned<HeapBackend>>>;
      if (folderIsInsideThisPackage) {
        if (entryNodeModulesName === null) continue;
        const folder = stringSlice(depRes.folder(), stringBuf);
        const path = this.nestedFolderPath(entryId, entryNodeModulesName, folder);
        if (path === null) continue;
        depStorePath = path;
      } else {
        if (depIsNestedFolder) continue;
        if (usesGlobalStore) depStorePath = this.absRealStorePath(dep.entryId, Which.Final);
        else depStorePath = this.absStorePath(dep.entryId);
      }
      const dest2 = dest.asSlice();
      // Returns whether a link was written, and the `realLen` that the symlinker ended with.
      // True if the target is inside the same symlinked `node_modules` as the link, as when
      // one store entry links to another.
      let holds = found;
      if (holds) {
        const linked = this.linked;
        const linkedNodeModuless: Lasting<LinkedNodeModules[]> = linked !== null ? [linked] : [];
        const linkedNodeModuless2: Lasting<LinkedNodeModules[]> = own !== null ? [own] : [];
        let holds2: boolean = false;
        outer2: {
          for (const item of linkedNodeModuless) {
            if (item.resolve(depStorePath)) {
              holds2 = true;
              break outer2;
            }
          }
          for (const item of linkedNodeModuless2) {
            if (item.resolve(depStorePath)) {
              holds2 = true;
              break outer2;
            }
          }
        }
        holds = holds2;
      }
      const target = pinned(checkLen(GenericPath.relative(dirname(dest2) ?? NOTHING, depStorePath.asSlice())));
      const symlinker = pinned(
        new Symlinker(dest2, target.asSlice(), allReal ? zStrLen(dest2) : realLen, nodeModulesLen, isBehindLink, /* isAbsolute */ false),
      );
      const written = symlinker.ensureSymlink(strategy);
      const [written2, lookedLen]: [boolean, usize] = [written, symlinker.realLen];
      if (!allReal && lookedLen !== realLen) {
        realLen = lookedLen;
        const to = Math.max(realLen - (baseLen + 1), 0);
        realScope = to <= depName.length ? cut(depName, 0, to) : NOTHING;
      }
      if (written2) {
        const behavior = dependencies[dep.depId].behavior;
        if (!(behaviorIsOptional(behavior) || behaviorIsOptionalPeer(behavior))) changed = Relink.Changed;
        else if (changed === Relink.Unchanged) changed = Relink.ChangedOptional;
      }
    }
    // See `Lockfile.bundled_by_folder`.
    if (pkgRes.tag === TAG_Folder) {
      const folder = stringSlice(pkgRes.folder(), stringBuf);
      const buf = lockfile.buffers.stringBytes.bytes();
      const resolution = multiArrayListItemsResolution(lockfile.packages);
      const dependencies = multiArrayListItemsDependencies(lockfile.packages);
      const count = Math.min(resolution.length, dependencies.length);
      let resolutionType: [Pinned<ResolutionType<u64>>, ExternalSlice<Pinned<Dependency>>] | null = null;
      for (let i = 0; i < count; i++) {
        const resolution2 = resolution[i];
        const dependency = dependencies[i];
        if (resolution2.tag === TAG_Folder && isSame(stringSlice(resolution2.folder(), buf), folder)) {
          resolutionType = [resolution2, dependency];
          break;
        }
      }
      const dependencys: Lasting<Pinned<Dependency>[]> =
        resolutionType !== null ? resolutionType[1].get(lockfile.buffers.dependencies.all()) : [];
      for (const bundled of dependencys) {
        const name = stringSlice(bundled.name, buf);
        if (!(behaviorIsBundled(bundled.behavior) && !hasDotDot(name) && !containsChar(name, 0))) continue;
        const iterator = pinned(bunPathsComponents(name));
        let holds: boolean = false;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (!isText(next, ".")) {
            holds = true;
            break;
          }
        }
        if (!holds) continue;
        const depName = stringSlice(bundled.name, stringBuf);
        let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownSysErrorError;
        try {
          genericPath = buildAbsPath(path => {
            path.resolveInPlace([folder, letters("node_modules")]);
            path.push(depName);
          });
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          genericPath = e;
        }
        if (!!(genericPath instanceof ThrownSysErrorError)) continue;
        let holds2: boolean;
        try {
          holds2 = directoryExistsAt(fdCwd(), genericPath.asSlice());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          holds2 = false;
        }
        if (!holds2) continue;
        dest.truncateHeapBackend(baseLen);
        appendDependencyLinkName(dest, depName, entryNodeModulesName);
        const dest2 = dest.asSlice();
        const realLen2 = Math.min(realLen, baseLen);
        let holds3 = found;
        if (holds3) {
          const linked = this.linked;
          const linkedNodeModuless: Lasting<LinkedNodeModules[]> = linked !== null ? [linked] : [];
          const linkedNodeModuless2: Lasting<LinkedNodeModules[]> = own !== null ? [own] : [];
          let holds: boolean = false;
          outer2: {
            for (const item of linkedNodeModuless) {
              if (item.resolve(genericPath)) {
                holds = true;
                break outer2;
              }
            }
            for (const item of linkedNodeModuless2) {
              if (item.resolve(genericPath)) {
                holds = true;
                break outer2;
              }
            }
          }
          holds3 = holds;
        }
        const target = pinned(checkLen(GenericPath.relative(dirname(dest2) ?? NOTHING, genericPath.asSlice())));
        const symlinker = pinned(
          new Symlinker(dest2, target.asSlice(), allReal ? zStrLen(dest2) : realLen2, nodeModulesLen, isBehindLink, /* isAbsolute */ false),
        );
        const written = symlinker.ensureSymlink(strategy);
        const [written2]: [boolean, usize] = [written, symlinker.realLen];
        if (written2) changed = Relink.Changed as Relink;
      }
    }
    return changed;
  }

  /** Main thread, once every task is done: dependents may still be linking while a script fails. */
  unlinkLeftOutEntries(): void {
    if (this.leftOutEntries.length === 0) return;
    // Not `parents`: public hoisting adds root dependencies without recording a parent.
    const all = multiArrayListEntryColumnsItemsDependencies(this.store.entries);
    for (let entryIndex = 0; entryIndex < all.length; entryIndex++) {
      const entryDeps = all[entryIndex];
      const entryId = newIdFrom(entryIndex >>> 0);
      for (const dep of entryDeps.slice()) {
        // Other projects share a dependent in the global store.
        const other = dep.entryId;
        if (!this.leftOutEntries.all().some(other2 => newIdEq(other2, other)) || this.entryUsesGlobalStore(entryId)) continue;
        const dest = caught(
          (): Pinned<GenericPath<Pinned<HeapBackend>>> => this.absDependencyLinkPath(entryId, dep.depId),
          ThrownSysErrorError,
        );
        if (!(dest instanceof ThrownSysErrorError)) {
          if (isLink(dest.asSlice()) === true) failureOf(() => removeLink(dest.asSlice()), ThrownSysErrorError);
        }
      }
    }
    for (const entryId of this.leftOutEntries.all()) {
      const store = this.store;
      const lockfile = this.lockfile!;
      const x = multiArrayListItemsHoisted(store.entries)[newIdGet(entryId)] ? store.ids(entryId).depId : null;
      const all: Lasting<u32[]> = x !== null ? [x] : [];
      const dependenciesItems = store.hiddenHoistKeys.all();
      for (const name of all) {
        const lockfileName = lockfile.str(lockfile.buffers.dependencies.room[name].name);
        const hidden = pinned(GenericPath.fromParts([HIDDEN_NODE_MODULES, lockfileName]));
        const scope = hidden.dirname() ?? NOTHING;
        if (!(failureOf(() => removePlantedLinks(scope, HIDDEN_NODE_MODULES.length), ThrownSysErrorError) instanceof ThrownSysErrorError)) {
          failureOf(() => removeLink(hidden.asSlice()), ThrownSysErrorError);
        }
      }
      for (const name of dependenciesItems) {
        if (!newIdEq(name.entryId, entryId)) continue;
        const lockfileName = lockfile.str(lockfile.buffers.dependencies.room[name.depId].name);
        const hidden = pinned(GenericPath.fromParts([HIDDEN_NODE_MODULES, lockfileName]));
        const scope = hidden.dirname() ?? NOTHING;
        if (!(failureOf(() => removePlantedLinks(scope, HIDDEN_NODE_MODULES.length), ThrownSysErrorError) instanceof ThrownSysErrorError)) {
          failureOf(() => removeLink(hidden.asSlice()), ThrownSysErrorError);
        }
      }
    }
  }

  /**
   * Call on the main thread once every task is done. The warnings are logged in entry order, so
   * the output does not depend on which task finished first.
   */
  warnLeftOutLinks(): void {
    for (const part of this.tasks) {
      for (const text of part.leftOutLinks.all()) {
        logMut(this.manager!).addWarningFmt(
          null,
          LOC_EMPTY,
          formatted(f => escapeControlCharsFmt_BStr(text, f)),
        );
      }
    }
  }

  linkDependencyBins(parentEntryId: u32): void {
    const lockfile = this.lockfile!;
    const store = this.store;
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const dependencies = lockfile.buffers.dependencies.all();
    const entryDeps = multiArrayListEntryColumnsItemsDependencies(store.entries);
    const pkgs = lockfile.packages;
    const pkgBins = multiArrayListItemsBin(pkgs);
    let links: Pinned<BinLinks>;
    try {
      links = this.binLinks(parentEntryId);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownTaskError({ kind: TaskErrorKind.Binaries, value: errorFromSysErrorError(e.error) });
    }
    const failed = pinned(new Vec<[u32, InstallErrorError]>());
    const tag = this.resolution(parentEntryId).tag;
    const isImporter = tag === TAG_Root || tag === TAG_Workspace;
    // Public hoisting gives the root entry dependencies that the root package does not declare.
    const parentDependencies = isImporter
      ? multiArrayListItemsDependencies(pkgs)[store.ids(parentEntryId).pkgId]
      : ExternalSlice.default2<Pinned<Dependency>>();
    // Match by name, not by dependency id. A store entry keeps the id of whichever dependency
    // reached it first, which may be another package's peer dependency.
    const all = entryDeps[newIdGet(parentEntryId)].slice();
    const depsWithBins = pinned(new Vec<DependenciesItem>());
    for (const item of all) {
      if (pkgBins[store.ids(item.entryId).pkgId].tag === BinTag.None) continue;
      depsWithBins.push(item);
    }
    sortSliceBy(depsWithBins.all(), (a, b) => {
      const dependency = dependencies[a.depId];
      const nameHash = dependency.nameHash;
      const dependencys = parentDependencies.get(dependencies);
      const a2 = LinkOrder.new(
        dependencys.some(x => x.nameHash === nameHash && LinkOrder.declares(x.behavior)),
        this.resolution(a.entryId).tag,
        stringSlice(dependency.name, stringBuf),
      );
      const dependenciesDependency = dependencies[b.depId];
      const nameHash2 = dependenciesDependency.nameHash;
      const dependencys2 = parentDependencies.get(dependencies);
      const b2 = LinkOrder.new(
        dependencys2.some(x => x.nameHash === nameHash2 && LinkOrder.declares(x.behavior)),
        this.resolution(b.entryId).tag,
        stringSlice(dependenciesDependency.name, stringBuf),
      );
      return a2.cmp(b2);
    });
    // The `.bin` of a store entry: `removePlantedLinksIn`.
    if (depsWithBins.length !== 0 && isImporter) {
      using bin = pinned(links.nodeModulesPath.pushScoped(letters(".bin")));
      let kept: Pinned<Dir> | null = null;
      try {
        try {
          const dir = Dir.cwd();
          kept = dir;
          removePlantedLink(dir, bin.path.asSlice());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownTaskError({ kind: TaskErrorKind.Binaries, value: errorFromSysErrorError(e.error) });
        }
      } finally {
        if (kept !== null) kept.drop();
      }
    }
    for (const dep of depsWithBins.all()) {
      const pkgId = store.ids(dep.entryId).pkgId;
      const global = newIdEq(parentEntryId, 0) && this.manager!.options.global;
      // A relink task: the package was installed before this run.
      const installed = this.tasks[newIdGet(dep.entryId)].relink === Relink.Off;
      if (global && !linksBinsGlobally(this.manager!, pkgId, installed)) continue;
      const alias = stringSlice(dependencies[dep.depId].name, stringBuf);
      const linkBins = this.linkBins(links, pkgId, alias, global);
      if (linkBins instanceof ThrownInstallErrorError) {
        const err = linkBins.error;
        failed.push([dep.entryId, err]);
      }
    }
    if (failed.length === 0) return;
    throw new ThrownTaskError({ kind: TaskErrorKind.DependencyBinaries, value: failed.all() });
  }

  binLinks(entryId: u32): BinLinks {
    const nodeModulesPath = pinned(this.absRealStoreNodeModulesPath(entryId, Which.Staging));
    const linked = this.linked;
    const isLinked = linked !== null && linked.resolve(nodeModulesPath);
    const tag = this.resolution(entryId).tag;
    const isBehindLink = tag === TAG_Root ? isLinked : tag === TAG_Workspace && null;
    return new BinLinks(nodeModulesPath.moved(), isBehindLink, StringHashMap.default2(OfBytes3));
  }

  /** Links the bins of `pkgId`, which is `packageName` in `links.nodeModulesPath`. */
  linkBins(links: Pinned<BinLinks>, pkgId: u32, packageName: Bytes, global: boolean): true | ThrownInstallErrorError {
    const lockfile = this.lockfile!;
    const entryId = this.maybeReplaceNodeModulesPath(pkgId);
    let replacement: [Pinned<GenericPath<Pinned<HeapBackend>>>, Bytes] | null;
    if (entryId !== null) {
      let path: Pinned<GenericPath<Pinned<HeapBackend>>>;
      try {
        path = this.absRealStoreNodeModulesPath(entryId, Which.Final);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
      const linked = this.linked;
      if (linked !== null) linked.resolve(path);
      replacement = [path, this.pkgName(entryId)];
    } else {
      replacement = null;
    }
    // A bin link to a replacement package points outside the workspace's `node_modules`. If
    // that directory is a symlink, the relative target has to start from its real path.
    if (replacement !== null && links.isBehindLink !== false) {
      const linked = LinkedNodeModules.at(links.nodeModulesPath.asSlice());
      if (linked !== null) {
        linked.resolve(links.nodeModulesPath);
        links.isBehindLink = true as boolean | null;
      }
      if (links.isBehindLink === null) links.isBehindLink = false as boolean | null;
    }
    let targetNodeModulesPath: Bytes | null;
    let targetPackageName: Bytes;
    if (replacement !== null) {
      const [path, name] = replacement;
      targetNodeModulesPath = path.asSlice();
      targetPackageName = name;
    } else {
      targetNodeModulesPath = null;
      targetPackageName = packageName;
    }
    const bin = multiArrayListItemsBin(lockfile.packages)[pkgId];
    const nodeModulesPath = links.nodeModulesPath.asSlice();
    const isBehindLink = links.isBehindLink;
    const binLinker = pinned(
      new Linker(
        bin,
        targetNodeModulesPath,
        targetPackageName,
        links.seen,
        nodeModulesPath,
        packageName,
        this.manager!.options.binPath,
        /* stringBuf */ lockfile.buffers.stringBytes.bytes(),
        /* externStringBuf */ lockfile.buffers.externStrings.all(),
        isBehindLink,
        /* err */ null,
        /* skippedDueToMissingBin */ false,
      ),
    );
    binLinker.link(global);
    if (replacement !== null && (binLinker.skippedDueToMissingBin || binLinker.err !== null)) {
      binLinker.targetNodeModulesPath = null;
      binLinker.targetPackageName = packageName;
      binLinker.err = null as InstallErrorError | null;
      binLinker.skippedDueToMissingBin = false;
      if (logLevelIsVerbose(this.manager!.options.logLevel)) {
        const p2 = targetPackageName;
        printTintedTo(
          Destination.Stderr,
          c => `${c.d}[Bin Linker]${c.r} ${asUtf8(packageName)} - ${asUtf8(p2)} retrying without native bin link\n`,
        );
      }
      binLinker.link(global);
    }
    links.isBehindLink = binLinker.isBehindLink;
    const error = binLinker.err;
    if (error !== null) return new ThrownInstallErrorError(error);
    return true;
  }

  /**
   * True when this entry should live in the shared global virtual store
   * instead of being materialized under the project's `node_modules/.bun/`.
   * Root, workspace, folder, symlink, and patched packages always stay
   * project-local because their contents are mutable / project-specific.
   */
  entryUsesGlobalStore(entryId: u32): boolean {
    "use inline";
    if (this.globalStorePath === null) return false;
    return multiArrayListItemsEntryHash(this.store.entries)[newIdGet(entryId)] !== 0n;
  }

  /**
   * Absolute path to the global virtual-store directory for `entryId`:
   *   <cache>/links/<storepath>-<entry_hash>
   * (no trailing `/node_modules`). Pass `.staging` to get the per-process
   * temp sibling that the build steps write into; the final `binaries`
   * step renames staging → final.
   */
  globalStoreEntryPath(entryId: u32, which: Which): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return buildPath(path => {
      this.setGlobalStoreEntryPath(path, entryId, which);
    });
  }

  setGlobalStoreEntryPath(buf: Pinned<GenericPath<Pinned<HeapBackend>>>, entryId: u32, which: Which): void {
    buf.setHeapBackend(this.globalStorePath!);
    if (which === Which.Final) {
      buf.pushFmt(displayed(fmtGlobalStorePath(entryId, this.store, this.lockfile!)));
      return;
    }
    buf.pushFmt(`${displayed(fmtGlobalStorePath(entryId, this.store, this.lockfile!))}.tmp-${this.globalStoreTmpSuffix.toString(16)}`);
  }

  /**
   * Atomically publish a staged global-store entry by renaming
   * `<entry>.tmp-<suffix>/` → `<entry>/`. The package tree, dep symlinks,
   * dependency-bin links and own-bin links were all written under the
   * staging path; every link inside is relative to the entry directory, so
   * they resolve identically after the rename. The final directory
   * existing is the only completeness signal — no separate stamp file.
   */
  commitGlobalStoreEntry(entryId: u32): void {
    if (!this.entryUsesGlobalStore(entryId)) return;
    const staging = pinned(this.globalStoreEntryPath(entryId, Which.Staging));
    const staging2 = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(fdCwd(), staging, true);
    let staging2Lives = true;
    try {
      const final_ = pinned(this.globalStoreEntryPath(entryId, Which.Final));
      let result: true | ThrownRenameError;
      try {
        const name = staging2.name;
        renameRetryRename(fdCwd(), (name !== null ? name.asSlice() : null)!, fdCwd(), final_.asSlice());
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownRenameError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownRenameError)) {
        staging2Lives = false;
        staging2.keep(ownDrop);
        return;
      }
      const err = result.error;
      if (!isRenameCollision(err.err, final_.asSlice())) throw new ThrownSysErrorError(globalStorePublishError(err, final_.asSlice()));
      if (!enableForceInstall(this.manager!.options.enable)) return;
      // Under --force, the existing entry may be the corrupt one we were asked to replace.
      // Swap the two atomically where the file system supports it, because other projects may be
      // loading this entry right now.
      let swapped: true | ThrownSysErrorError;
      try {
        const name = staging2.name;
        renameat2(fdCwd(), (name !== null ? name.asSlice() : null)!, fdCwd(), final_.asSlice(), RenameMode.Exchange);
        swapped = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        swapped = e;
      }
      if (!(swapped instanceof ThrownSysErrorError)) return;
      const old = pinned(GenericPath.fromU8(final_.asSlice()));
      old.writeFmt(`.old-${fastRandom().toString(16)}`);
      const result2 = failureOf(() => renameRetryRename(fdCwd(), final_.asSlice(), fdCwd(), old.asSlice()), ThrownRenameError);
      if (result2 instanceof ThrownRenameError) {
        const err = result2.error;
        throw new ThrownSysErrorError(globalStorePublishError(err, final_.asSlice()));
      }
      using oldCwd = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(fdCwd(), old, true);
      let result3: true | ThrownRenameError;
      try {
        const name = staging2.name;
        renameRetryRename(fdCwd(), (name !== null ? name.asSlice() : null)!, fdCwd(), final_.asSlice());
        result3 = true;
      } catch (e) {
        if (!(e instanceof ThrownRenameError)) throw e;
        result3 = e;
      }
      if (!(result3 instanceof ThrownRenameError)) {
        staging2Lives = false;
        staging2.keep(ownDrop);
        // A concurrent install renamed first; its content-addressed bytes are as good as ours.
        return;
      }
      const err2 = result3.error;
      // Another --force install raced us between swap-out and publish. Theirs is fresh too.
      if (isRenameCollision(err2.err, final_.asSlice())) return;
      throw new ThrownSysErrorError(globalStorePublishError(err2, final_.asSlice()));
    } finally {
      if (staging2Lives) staging2.drop();
    }
  }

  /**
   * The `StagingPath` next to a project-local entry's package directory.
   * It is relative to the project, like the package's path. An absolute staging path
   * could exceed the path length limit when the package's relative path does not.
   */
  localStagingPath(entryId: u32, mode: Staging): GenericPath<Pinned<HeapBackend>> {
    return buildPath(path => {
      this.appendLocalStoreEntryPath(path, entryId);
      path.pushFmt(`node_modules/${displayed(new StagingPath(this.pkgName(entryId), mode))}`);
    });
  }

  /** Frees the final path, and the staging path of a dead install's rest. On an error, link in place. */
  clearLocalStorePackage(entryId: u32, mode: Staging, wait: boolean): void {
    const final_ = pinned(this.storePath(entryId));
    const staging = pinned(this.localStagingPath(entryId, mode));
    let result: true | ThrownRenameError;
    try {
      const from = final_.asSlice();
      const to = staging.asSlice();
      if (wait) {
        // A delete can be interrupted halfway, so rename the existing package away from its final
        // path first.
        renameRetryRename(fdCwd(), from, fdCwd(), to);
      } else {
        try {
          renameat<Fd, Fd>(fdCwd(), from, fdCwd(), to);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownRenameError(RenameError.from(e.error));
        }
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownRenameError)) throw e;
      result = e;
    }
    let moved: true | ThrownRenameError = result;
    let holds: boolean;
    try {
      if (moved instanceof ThrownRenameError) throw moved;
      holds = false;
    } catch (e) {
      if (!(e instanceof ThrownRenameError)) throw e;
      holds = e.error.err.getErrno() !== SystemErrno.ENOENT;
    }
    if (holds) {
      failureOf(() => fdDeleteTree(fdCwd(), staging.asSlice()), ThrownSysErrorError);
      try {
        const from = final_.asSlice();
        const to = staging.asSlice();
        if (wait) {
          renameRetryRename(fdCwd(), from, fdCwd(), to);
        } else {
          try {
            renameat<Fd, Fd>(fdCwd(), from, fdCwd(), to);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownRenameError(RenameError.from(e.error));
          }
        }
        moved = true;
      } catch (e) {
        if (!(e instanceof ThrownRenameError)) throw e;
        moved = e;
      }
    }
    let holds2: boolean;
    try {
      if (moved instanceof ThrownRenameError) throw moved;
      holds2 = false;
    } catch (e) {
      if (!(e instanceof ThrownRenameError)) throw e;
      holds2 = e.error.err.getErrno() !== SystemErrno.ENOENT;
    }
    if (holds2) {
      this.deleteLocalStorePackageInPlace(entryId);
      try {
        if (moved instanceof ThrownRenameError) throw moved;
      } catch (e) {
        if (!(e instanceof ThrownRenameError)) throw e;
        throw new ThrownSysErrorError(e.error.err);
      }
      return;
    }
    fdDeleteTree(fdCwd(), staging.asSlice());
  }

  /**
   * Moves the package to its final path, which is what the next install checks before skipping
   * it. Returns false if the caller should link in place instead.
   */
  commitLocalStorePackage(entryId: u32, mode: Staging): boolean {
    const result = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => this.localStagingPath(entryId, mode), ThrownSysErrorError);
    const final_ = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => this.storePath(entryId), ThrownSysErrorError);
    if (!(!(result instanceof ThrownSysErrorError) && !(final_ instanceof ThrownSysErrorError))) return false;
    const staging = result;
    const staging2 = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(fdCwd(), staging, true);
    let staging2Lives = true;
    try {
      let result: true | ThrownSysErrorError;
      try {
        const name = staging2.name;
        renameStagingIntoPlace(fdCwd(), (name !== null ? name.asSlice() : null)!, final_.asSlice());
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError)) {
        staging2Lives = false;
        staging2.keep(ownDrop);
        return true;
      }
      return false;
    } finally {
      if (staging2Lives) staging2.drop();
    }
  }

  /**
   * Project-local path `node_modules/.bun/<storepath>` (the symlink that
   * points at the global virtual-store entry). Relative to top-level dir.
   */
  appendLocalStoreEntryPath(buf: Pinned<GenericPath<Pinned<HeapBackend>>>, entryId: u32): void {
    "use inline";
    buf.pushFmt(`node_modules/.bun/${displayed(fmtStorePath(entryId, this.store, this.lockfile!))}`);
  }

  absLocalStoreEntryPath(entryId: u32): GenericPath<Pinned<HeapBackend>> {
    return buildAbsPath(path => {
      this.appendLocalStoreEntryPath(path, entryId);
    });
  }

  /**
   * Create the project-level symlink `node_modules/.bun/<storepath>` →
   * `<cache>/links/<storepath>-<hash>`. This is the only per-install
   * filesystem write for a warm global-store hit. A link that is already correct costs one
   * `readlink` and no write. Returns true if the project had nothing at that path before.
   */
  linkProjectToGlobalStore(entryId: u32): boolean {
    const dest = pinned(this.absLocalStoreEntryPath(entryId));
    // Absolute, because the project's root may itself be behind a symlink.
    const targetAbs = pinned(this.globalStoreEntryPath(entryId, Which.Final));
    // If this install created `node_modules/.bun`, there is no existing link to read.
    let isNew = this.isNewBunModules;
    const current = pinned(pathBufferPoolGet());
    try {
      for (;;) {
        if (!isNew) {
          const result = caught(() => readlink(dest.asSlice(), current.buf), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            const len = result as usize;
            if (isSame(withoutTrailingSep(cut(current.buf, 0, len)), targetAbs.asSlice())) return false;
          }
          if (!(result instanceof ThrownSysErrorError)) {
            // The link points to an entry with a different hash. Replace it atomically.
            const tmp = pinned(
              buildAbsPath(path => {
                path.pushFmt(
                  `node_modules/.bun/${displayed(new StagingPath(dest.basename(), { kind: StagingKind.Unlocked, value: this.globalStoreTmpSuffix }))}`,
                );
              }),
            );
            doSymlink(tmp.asSlice(), targetAbs.asSlice());
            const renameToFd = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd, false>(fdCwd(), tmp, false).renameToFd(
              fdCwd(),
              dest.asSlice(),
            );
            // Keep a link that is already correct, so the package stays loadable during the
            // install. A junction's target has a trailing slash.
            return false;
          }
          if (!(result instanceof ThrownSysErrorError)) {
            const result2 = failureOf(() => removeLink(dest.asSlice()), ThrownSysErrorError);
            if (result2 instanceof ThrownSysErrorError) {
              const err = result2.error;
              if (err.getErrno() !== SystemErrno.ENOENT) throw new ThrownSysErrorError(err);
            }
          } else {
            if (!(result instanceof ThrownSysErrorError)) unreachable();
            const err = result.error;
            const errno = err.getErrno();
            if (errno === SystemErrno.ENOENT) {
              isNew = true;
            } else if (errno === SystemErrno.EINVAL) {
              // `dest` is a real directory from an install without the global store.
              // (`bun patch` detaches `node_modules/<pkg>`, not this path.)
              fdDeleteTree(fdCwd(), dest.asSlice());
            } else {
              throw new ThrownSysErrorError(err);
            }
          }
        }
        const result = failureOf(() => doSymlink(dest.asSlice(), targetAbs.asSlice()), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) return isNew;
        const err = result.error;
        const errno = err.getErrno();
        if (errno === SystemErrno.EEXIST) {
          // Another install created the link in the meantime, so go back and read it.
          isNew = false;
        } else {
          if (errno === SystemErrno.ENOENT) {
            const parent = dest.dirname();
            if (parent !== null) failureOf(() => fdMakePath(fdCwd(), parent), ThrownSysErrorError);
            doSymlink(dest.asSlice(), targetAbs.asSlice());
            return isNew;
          }
          throw new ThrownSysErrorError(err);
        }
      }
    } finally {
      current.drop();
    }
  }

  appendStoreNodeModulesPath(buf: Pinned<GenericPath<Pinned<HeapBackend>>>, entryId: u32): void {
    const pkgRes = this.resolution(entryId);
    if (pkgRes.tag !== TAG_Root) {
      if (pkgRes.tag === TAG_Workspace) appendWorkspacePath(buf, this.lockfile!.str(pkgRes.workspace()));
      else this.appendLocalStoreEntryPath(buf, entryId);
    }
    buf.push(letters("node_modules"));
  }

  absStoreNodeModulesPath(entryId: u32): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return buildAbsPath(path => {
      this.appendStoreNodeModulesPath(path, entryId);
    });
  }

  /** Where the project-local `entryId` links to its dependency. */
  absDependencyLinkPath(entryId: u32, depId: u32): GenericPath<Pinned<HeapBackend>> {
    const lockfile = this.lockfile!;
    return buildAbsPath(path => {
      this.appendStoreNodeModulesPath(path, entryId);
      appendDependencyLinkName(
        path,
        lockfile.str(lockfile.buffers.dependencies.room[depId].name),
        this.entryStoreNodeModulesPackageName(entryId),
      );
    });
  }

  /**
   * Like `appendStoreNodeModulesPath`, but resolves to the *physical*
   * location of the entry's `node_modules` directory: the global virtual
   * store for global-eligible entries, or the project-local `.bun/` path
   * otherwise. See `Which` for when to pass `.staging` vs `.final`.
   */
  appendRealStoreNodeModulesPath(buf: Pinned<GenericPath<Pinned<HeapBackend>>>, entryId: u32, which: Which): void {
    if (this.entryUsesGlobalStore(entryId)) {
      this.setGlobalStoreEntryPath(buf, entryId, which);
      buf.push(letters("node_modules"));
      return;
    }
    this.appendStoreNodeModulesPath(buf, entryId);
  }

  absRealStoreNodeModulesPath(entryId: u32, which: Which): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return buildAbsPath(path => {
      this.appendRealStoreNodeModulesPath(path, entryId, which);
    });
  }

  /** `appendStorePath` resolved to the entry's *physical* location. See `Which`. */
  appendRealStorePath(buf: Pinned<GenericPath<Pinned<HeapBackend>>>, entryId: u32, which: Which): void {
    if (this.entryUsesGlobalStore(entryId)) {
      this.setGlobalStoreEntryPath(buf, entryId, which);
      buf.push(letters("node_modules"));
      buf.push(this.pkgName(entryId));
      return;
    }
    this.appendStorePath(buf, entryId);
  }

  realStorePath(entryId: u32, which: Which): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return buildPath(path => {
      this.appendRealStorePath(path, entryId, which);
    });
  }

  absRealStorePath(entryId: u32, which: Which): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return buildAbsPath(path => {
      this.appendRealStorePath(path, entryId, which);
    });
  }

  storePath(entryId: u32): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return buildPath(path => {
      this.appendStorePath(path, entryId);
    });
  }

  absStorePath(entryId: u32): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return buildAbsPath(path => {
      this.appendStorePath(path, entryId);
    });
  }

  appendStorePath(buf: Pinned<GenericPath<Pinned<HeapBackend>>>, entryId: u32): void {
    const pkgRes = this.resolution(entryId);
    if (pkgRes.tag === TAG_Workspace) {
      appendWorkspacePath(buf, this.lockfile!.str(pkgRes.workspace()));
      return;
    }
    if (pkgRes.tag === TAG_Symlink) {
      const target = this.lockfile!.str(pkgRes.symlink());
      const base = isLinkPath(target) ? FileSystem.get().topLevelDir() : this.manager!.globalLinkDirPath;
      // Windows junctions do not resolve `..`.
      buf.setHeapBackend(base);
      buf.resolveInPlace([target]);
      return;
    }
    // `null`: the root. `buf` is already top_level_dir.
    const name = this.entryStoreNodeModulesPackageName(entryId);
    if (name === null) return;
    this.appendLocalStoreEntryPath(buf, entryId);
    buf.push(letters("node_modules"));
    buf.push(name);
  }

  /**
   * Returns `Ok(None)` if there's nothing to link, because the path leaves the package or the
   * directory doesn't exist.
   */
  nestedFolderPath(entryId: u32, packageDirName: Bytes, folder: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
    if (binTargetEscapesPackageDir(folder)) return null;
    const path = pinned(
      buildAbsPath(path2 => {
        this.appendRealStoreNodeModulesPath(path2, entryId, Which.Staging);
        path2.push(packageDirName);
        path2.resolveInPlace([folder]);
      }),
    );
    const isDir = caught(() => directoryExistsAt(fdCwd(), path.asSlice()), ThrownSysErrorError);
    if (!(isDir instanceof ThrownSysErrorError)) return isDir ? path : null;
    if (isDir instanceof ThrownSysErrorError) {
      const err = isDir.error;
      if (err.getErrno() === SystemErrno.ENOTDIR) return null;
    }
    if (!(isDir instanceof ThrownSysErrorError)) unreachable();
    const err = isDir.error;
    throw new ThrownSysErrorError(err);
  }

  /**
   * The directory name for the entry store node_modules install
   * folder.
   * ./node_modules/.bun/jquery@3.7.1/node_modules/jquery
   *                                               ^ this one
   * Need to know this to avoid collisions with dependencies
   * with the same name as the package.
   */
  entryStoreNodeModulesPackageName(entryId: u32): Bytes | null {
    "use inline";
    const tag = this.resolution(entryId).tag;
    if (tag === TAG_Root || tag === TAG_Workspace || tag === TAG_Symlink) return null;
    return this.pkgName(entryId);
  }
}

const OUT: Bytes = kept(letters("node_modules\u0000"));

const Z: Bytes = zStrFromSliceWithNul(OUT);

export const enum CompleteState {
  Success,
  Skipped,
  Fail,
}

export const enum Relink {
  Off,
  Pending,
  Unchanged,
  /**
   * Only the link to a skipped optional dependency changed. Every install creates that link and
   * removes it again.
   */
  ChangedOptional,
  Changed,
}

function downloadErrorReason(e: InstallErrorError): Bytes {
  switch (e.kind) {
    case ErrorKind.TarballHTTP400:
      return letters("400 Bad Request");
    case ErrorKind.TarballHTTP401:
      return letters("401 Unauthorized");
    case ErrorKind.TarballHTTP402:
      return letters("402 Payment Required");
    case ErrorKind.TarballHTTP403:
      return letters("403 Forbidden");
    case ErrorKind.TarballHTTP404:
      return letters("404 Not Found");
    case ErrorKind.TarballHTTP4xx:
      return letters("HTTP 4xx");
    case ErrorKind.TarballHTTP5xx:
      return letters("HTTP 5xx");
    case ErrorKind.TarballFailedToExtract:
      return letters("failed to extract");
    case ErrorKind.TarballFailedToDownload:
      return letters("download failed");
    default:
      return bytesNear(errorName(e));
  }
}

export class Task {
  constructor(
    readonly entryId: u32,
    /**
     * BACKREF: `Installer` owns `tasks[]` and outlives every `Task`. Stored as
     * `BackRef` so worker-thread read sites use safe `Deref`/`get()` instead of
     * per-site raw-pointer derefs. Constructed with a `NonNull.dangling()`
     * placeholder (never dereferenced) and patched to the real address before
     * any `startTask` call — see `isolated_install.rs`.
     */
    readonly installer: BackRef<Installer, Installer>,
    readonly task: CountedTask,
    public result: Result,
    public relink: Relink,
    /**
     * The relink task continues with the lifecycle script steps. See
     * `Installer.isNewlyTrusted`.
     */
    public newlyTrusted: boolean,
    /** Set by `Step.RunPreinstall` on the task thread, read by `onTaskComplete` like `relink`. */
    public blockedScripts: u8,
    /** Set by `Step.RunPreinstall`. The main thread reads it while the task isn't running. */
    public scripts: Pinned<List> | null,
    /** The warnings that `layFolderLinks` returned. `Installer.warnLeftOutLinks` logs them. */
    readonly leftOutLinks: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  /** Called from task thread */
  nextStep(currentStep: Step): Step {
    let nextStep: Step;
    switch (currentStep) {
      case Step.LinkPackage:
        nextStep = Step.SymlinkDependencies;
        break;
      case Step.SymlinkDependencies:
        nextStep = Step.CheckIfBlocked;
        break;
      case Step.CheckIfBlocked:
        nextStep = Step.SymlinkDependencyBinaries;
        break;
      case Step.SymlinkDependencyBinaries:
        if (this.relink === Relink.Off || this.newlyTrusted) nextStep = Step.RunPreinstall;
        else nextStep = Step.Done;
        break;
      case Step.RunPreinstall:
        nextStep = Step.Binaries;
        break;
      case Step.Binaries:
        nextStep = Step.RunPostInstallAndPrePostPrepare;
        break;
      case Step.RunPostInstallAndPrePostPrepare:
        nextStep = Step.Done;
        break;
      default:
        unreachable();
    }
    const installer = this.installer.asConstPtr<Installer>()!;
    const store = installer.store;
    const at = newIdGet(this.entryId);
    Relaxed.store(multiArrayListItemsStep(store.entries), at, nextStep);
    return nextStep;
  }

  /** Called from task thread */
  run(): Result {
    // Many `Task`s on the thread pool share one `Installer`, so only form `&Installer`.
    const installerPtr = this.installer;
    const installer = installerPtr.get<Installer>();
    const entryId = this.entryId;
    const pkgId = installer.store.ids(entryId).pkgId;
    const pkgRes = installer.resolution(entryId);
    const pkgs = installer.lockfile!.packages;
    const entries = installer.store.entries;
    const at = newIdGet(entryId);
    const all = multiArrayListItemsStep(entries);
    let step = stepFromU32(Ordered.load(all, at));
    // There was no directory of the entry before `Step.LinkPackage`.
    let madeEntry: boolean = false;
    for (;;) {
      switch (step) {
        case Step.LinkPackage:
          if (pkgRes.tag === TAG_Folder) {
            let result: Pinned<Vec<Bytes>>;
            try {
              result = installer.linkFolder(entryId);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: e.error });
            }
            this.leftOutLinks.become(result);
          } else {
            madeEntry = installer.linkCachedPackage(entryId);
          }
          break;
        case Step.SymlinkDependencies: {
          const relinking = this.relink !== Relink.Off;
          const strategy =
            relinking || pkgRes.tag === TAG_Root || pkgRes.tag === TAG_Workspace ? Strategy.ExpectExisting : Strategy.ExpectMissing;
          let changed: Relink;
          try {
            changed = installer.symlinkDependencies(entryId, strategy, madeEntry);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownTaskError({ kind: TaskErrorKind.SymlinkDependencies, value: e.error });
          }
          if (relinking) {
            this.relink = changed;
            if (changed === Relink.Unchanged && !this.newlyTrusted) {
              Relaxed.store(all, at, 7);
              return { kind: ResultKind.Done };
            }
          } else if (installer.entryUsesGlobalStore(entryId)) {
            let holds: boolean;
            try {
              holds = installer.linkProjectToGlobalStore(entryId);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownTaskError({ kind: TaskErrorKind.SymlinkDependencies, value: e.error });
            }
          }
          break;
        }
        case Step.CheckIfBlocked: {
          // preinstall scripts need to run before binaries can be linked. Block here if any dependencies
          // of this entry are not finished. Do not count cycles towards blocking.
          // The main thread holds back a workspace that may have scripts. See
          // `releaseMembers`.
          const scripts = multiArrayListItemsScripts(pkgs)[pkgId];
          const isHeld =
            pkgRes.tag === TAG_Workspace &&
            (installer.manager!.options.do_ & DO_RUN_SCRIPTS) !== 0 &&
            (scripts.hasAny() || !scripts.filled);
          if (
            isHeld ||
            installer.isTaskBlocked(entryId, pinned(ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext))) !==
              null
          ) {
            return { kind: ResultKind.Blocked };
          }
          break;
        }
        case Step.SymlinkDependencyBinaries:
          // `Step.LinkPackage` was skipped, so this check hasn't run yet.
          if (this.relink !== Relink.Off) {
            try {
              installer.removePlantedLinksIn(entryId, Installer.storePathLen());
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownTaskError({ kind: TaskErrorKind.Binaries, value: errorFromSysErrorError(e.error) });
            }
          }
          installer.linkDependencyBins(entryId);
          if (pkgRes.canEnqueueInstallTask()) installer.linkToHiddenNodeModules(entryId);
          break;
        case Step.RunPreinstall:
          if (this.prepareScripts(installer)) return { kind: ResultKind.RunScripts };
          break;
        case Step.Binaries:
          // A tarball without a package name has no folder and no bin.
          if (multiArrayListItemsBin(pkgs)[pkgId].tag !== BinTag.None) {
            const ownName = installer.entryStoreNodeModulesPackageName(entryId);
            if (ownName !== null && ownName.length !== 0) {
              let e: ThrownInstallErrorError;
              tried: {
                failed: {
                  let links: Pinned<BinLinks>;
                  try {
                    links = installer.binLinks(entryId);
                  } catch (e2) {
                    if (!(e2 instanceof ThrownSysErrorError)) throw e2;
                    e = new ThrownInstallErrorError(errorFromSysErrorError(e2.error));
                    break failed;
                  }
                  const linkBins = installer.linkBins(links, pkgId, ownName, false);
                  if (linkBins instanceof ThrownInstallErrorError) {
                    e = linkBins;
                    break failed;
                  }
                  break tried;
                }
                throw new ThrownTaskError({ kind: TaskErrorKind.Binaries, value: e.error });
              }
            }
          }
          try {
            installer.commitGlobalStoreEntry(entryId);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownTaskError({ kind: TaskErrorKind.LinkPackage, value: e.error });
          }
          break;
        case Step.RunPostInstallAndPrePostPrepare: {
          const list = this.scripts;
          if (list !== null) {
            if (list.firstIndex === 0) {
              const items = list.items;
              for (let i = 0; i < 5; i++) {
                if (items[1 + i] !== null) {
                  list.firstIndex = i + 1;
                  break;
                }
              }
            }
            if (list.firstIndex !== 0) {
              // There's nothing left to do after these scripts, so don't go back to
              // the thread pool.
              return { kind: ResultKind.RunScripts };
            }
          }
          break;
        }
        case Step.Done:
          return { kind: ResultKind.Done };
        default:
          return { kind: ResultKind.None };
      }
      step = this.nextStep(step);
    }
  }

  /** Task thread: `Step.RunPreinstall`. True: the entry has a preinstall script to run now. */
  prepareScripts(installer: Installer): boolean {
    const manager = installer.manager!;
    const lockfile = installer.lockfile!;
    const ids = installer.store.ids(this.entryId);
    const { depId, pkgId } = ids;
    const pkgRes = installer.resolution(this.entryId);
    if (depId === invalid_dependency_id) return false;
    const pkgs = lockfile.packages;
    const pkgMetas = multiArrayListItemsMeta(pkgs);
    const pkgScripts: Gc<Ref<Scripts>> = new Ref<Scripts>(multiArrayListItemsScripts(pkgs)[pkgId]);
    const depName = lockfile.str(lockfile.buffers.dependencies.room[depId].name);
    const isTrusted = installer.isTrusted(this.entryId);
    if (pkgRes.tag !== TAG_Workspace && !isTrusted) {
      // Before the early returns below, like the hoisted installer.
      // `Which.Staging`, because a global-store entry stays in its staging directory until
      // `Step.Binaries` renames it.
      this.blockedScripts = Task.countBlockedScripts(installer, this.entryId, Which.Staging);
      return false;
    }
    // Trusted entries are never global-store eligible; never run in the shared dir.
    if ((manager.options.do_ & DO_RUN_SCRIPTS) !== DO_RUN_SCRIPTS || installer.entryUsesGlobalStore(this.entryId)) return false;
    if (
      isTrusted &&
      manager.postinstallOptimizer.shouldIgnoreLifecycleScripts(
        new PkgInfo(
          multiArrayListItemsNameHash(pkgs)[pkgId],
          pkgRes.tag === TAG_Npm ? pkgRes.npm().version : null,
          lockfile.buffers.stringBytes.bytes(),
        ),
        multiArrayListItemsResolutions(pkgs)[pkgId].get<u32>(lockfile.buffers.resolutions.all()),
        pkgMetas,
        manager.options.cpu,
        manager.options.os,
        manager.options.libc,
      )
    )
      return false;
    let cwd: Pinned<GenericPath<Pinned<HeapBackend>>>;
    try {
      cwd = installer.absStorePath(this.entryId);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownTaskError({ kind: TaskErrorKind.RunScripts, value: errorFromSysErrorError(e.error) });
    }
    const log = Log.init();
    const scripts = scriptsGetList(new ToRef<Scripts>(pkgScripts), log, cwd.asSlice(), depName, pkgRes, isTrusted);
    let e: ThrownInstallErrorError;
    if (scripts instanceof ThrownInstallErrorError) {
      e = scripts;
      throw new ThrownTaskError({ kind: TaskErrorKind.RunScripts, value: e.error });
    }
    if (scripts === null) return false;
    const hasPreinstall = scripts.firstIndex === 0;
    this.scripts = scripts;
    return hasPreinstall;
  }

  /**
   * Returns how many lifecycle scripts of an untrusted dependency were blocked. It counts the
   * scripts of the installed package, because `hasInstallScript` alone can be a false positive.
   */
  static countBlockedScripts(installer: Installer, entryId: u32, which: Which): u8 {
    const manager = installer.manager!;
    const lockfile = installer.lockfile!;
    const ids = installer.store.ids(entryId);
    const { depId, pkgId } = ids;
    const pkgs = lockfile.packages;
    if (!multiArrayListItemsMeta(pkgs)[pkgId].getHasInstallScript()) return 0;
    const pkgScripts: Gc<Ref<Scripts>> = new Ref<Scripts>(multiArrayListItemsScripts(pkgs)[pkgId]);
    const depName = lockfile.str(lockfile.buffers.dependencies.room[depId].name);
    const pkgRes = installer.resolution(entryId);
    const log = Log.init();
    // `true` counts the scripts that would run, like the hoisted installer does.
    let e: ThrownInstallErrorError;
    let list: Pinned<List> | null | ThrownInstallErrorError;
    tried: {
      failed: {
        let dir: Pinned<GenericPath<Pinned<HeapBackend>>>;
        try {
          dir = installer.absRealStorePath(entryId, which);
        } catch (e2) {
          if (!(e2 instanceof ThrownSysErrorError)) throw e2;
          e = new ThrownInstallErrorError(errorFromSysErrorError(e2.error));
          break failed;
        }
        const list2 = scriptsGetList(new ToRef<Scripts>(pkgScripts), log, dir.asSlice(), depName, pkgRes, true);
        if (list2 instanceof ThrownInstallErrorError) {
          e = list2;
          break failed;
        }
        list = list2;
        break tried;
      }
      list = e;
    }
    if (!(list instanceof ThrownInstallErrorError) && list !== null) {
      if (logLevelIsVerbose(manager.options.logLevel)) {
        const p = forTerminal(pkgRes.fmt(lockfile.buffers.stringBytes.bytes(), PathSep.Posix));
        const p2 = list.total;
        printTo(
          Destination.Stderr,
          `Blocked ${p2} scripts for: ${asUtf8(depName)}@${formatted(f => escapeControlCharsFmt(p, f, redactedFmt))}\n`,
        );
        // The pool flushes a thread out of tasks, when the process may be gone.
        flush();
      }
      return list.total;
    }
    if (!(list instanceof ThrownInstallErrorError) && list === null) return 0;
    if (!(list instanceof ThrownInstallErrorError)) unreachable();
    const err = list.error;
    if (!logLevelIsSilent(manager.options.logLevel)) {
      errGeneric("failed to fill lifecycle scripts for <b>{}<r>: {}", [asUtf8(depName), errorName(err)]);
      flush();
    }
    return 0;
  }
}

export const enum ResultKind {
  None,
  Err,
  Blocked,
  /** Those of `Task.scripts`, from its `firstIndex` on. */
  RunScripts,
  Done,
}
export type Result =
  | { readonly kind: ResultKind.None }
  | { readonly kind: ResultKind.Err; readonly value: TaskError }
  | { readonly kind: ResultKind.Blocked }
  | { readonly kind: ResultKind.RunScripts }
  | { readonly kind: ResultKind.Done };

export const enum TaskErrorKind {
  LinkPackage,
  SymlinkDependencies,
  RunScripts,
  Binaries,
  /** (dependency entry, error) */
  DependencyBinaries,
  Patching,
  Download,
}
export type TaskError =
  | { readonly kind: TaskErrorKind.LinkPackage; readonly value: Pinned<SysErrorError> }
  | { readonly kind: TaskErrorKind.SymlinkDependencies; readonly value: Pinned<SysErrorError> }
  | { readonly kind: TaskErrorKind.RunScripts; readonly value: InstallErrorError }
  | { readonly kind: TaskErrorKind.Binaries; readonly value: InstallErrorError }
  | { readonly kind: TaskErrorKind.DependencyBinaries; readonly value: Lasting<[u32, InstallErrorError][]> }
  | { readonly kind: TaskErrorKind.Patching; readonly value: Log }
  | { readonly kind: TaskErrorKind.Download; readonly err: InstallErrorError; readonly url: Bytes };

export const enum Step {
  LinkPackage,
  SymlinkDependencies,
  CheckIfBlocked,
  SymlinkDependencyBinaries,
  RunPreinstall,
  Binaries,
  RunPostInstallAndPrePostPrepare,
  Done,
  Blocked,
}

/**
 * Decode the `AtomicU32` column repr back into a `Step`. The column is
 * only ever stored via `Step::* as u32` (this file) so the value is
 * always a valid discriminant.
 */
function stepFromU32(raw: u32): Step {
  "use inline";
  // Was @enumFromInt; cold atomic-load decode so the panic branch is fine.
  switch (raw) {
    case 0:
      return Step.LinkPackage;
    case 1:
      return Step.SymlinkDependencies;
    case 2:
      return Step.CheckIfBlocked;
    case 3:
      return Step.SymlinkDependencyBinaries;
    case 4:
      return Step.RunPreinstall;
    case 5:
      return Step.Binaries;
    case 6:
      return Step.RunPostInstallAndPrePostPrepare;
    case 7:
      return Step.Done;
    case 8:
      return Step.Blocked;
    default:
      unreachable();
  }
}

/** Called from task thread */
export function taskCallback(task: Pinned<ThreadingThreadPoolTask> | null): void {
  const this_ = (task!.owner as CountedTask).owner as Task;
  // Many `Task`s on the thread pool share one `Installer`, so never form `&mut Installer`.
  const installerPtr = this_.installer;
  const installer = installerPtr.get<Installer>();
  const at = newIdGet(this_.entryId);
  const all = multiArrayListItemsStep(installer.store.entries);
  const result = caught(() => this_.run(), ThrownTaskError);
  if (CI_ASSERT) {
    // .monotonic is okay because this should have been set by this thread.
    const step = stepFromU32(all[at]);
    if (
      !(!(result instanceof ThrownTaskError) && result.kind === ResultKind.Done
        ? step === Step.Done
        : !(result instanceof ThrownTaskError) && result.kind === ResultKind.Blocked
          ? step === Step.CheckIfBlocked
          : !(result instanceof ThrownTaskError) || step !== Step.Done)
    )
      unreachable();
  }
  if (!(result instanceof ThrownTaskError) && result.kind === ResultKind.None) return;
  let result2: Result;
  if (!(result instanceof ThrownTaskError)) {
    result2 = result as Result;
  } else {
    if (!(result instanceof ThrownTaskError)) unreachable();
    const err = result.error;
    Relaxed.store(all, at, 7);
    result2 = { kind: ResultKind.Err, value: err };
  }
  this_.result = result2;
  unboundedQueuePush<Task | null>(installer.taskQueue, this_);
  wake(INBOX);
}

export const enum PatchInfoKind {
  None,
  Remove,
  Patch,
}
export type PatchInfo =
  | { readonly kind: PatchInfoKind.None }
  | { readonly kind: PatchInfoKind.Remove }
  | { readonly kind: PatchInfoKind.Patch; readonly value: PatchInfoPatch };

class PatchInfoPatch implements Value {
  constructor(
    readonly nameAndVersionHash: u64,
    readonly contentsHash: u64,
  ) {}
}

function patchInfoContentsHash(self: PatchInfo): u64 | null {
  "use inline";
  if (self.kind === PatchInfoKind.None || self.kind === PatchInfoKind.Remove) return null;
  return self.value.contentsHash;
}

export function patchInfoNameAndVersionHash(self: PatchInfo): u64 | null {
  "use inline";
  if (self.kind === PatchInfoKind.None || self.kind === PatchInfoKind.Remove) return null;
  return self.value.nameAndVersionHash;
}

function doSymlink(d: Bytes, t: Bytes): void {
  "use inline";
  // `targetAbs` is already absolute, so the junction fallback
  // can reuse it directly.
  symlink(t, d);
}

export const enum Which {
  /**
   * The published location (`<cache>/links/<entry>`). Use for symlink
   * *targets* that point at other entries, and for the warm-hit check.
   */
  Final,
  /**
   * The per-process temp sibling (`<entry>.tmp-<suffix>`) the build
   * steps write into. Use for *destinations* of clonefile/hardlink/
   * dep-symlink/bin-link when building this entry.
   */
  Staging,
}

const HIDDEN_NODE_MODULES: Bytes = bytesOf("node_modules/.bun/node_modules");

function checkLen(path: Pinned<GenericPath<Pinned<HeapBackend>>>): GenericPath<Pinned<HeapBackend>> {
  let result: Pinned<GenericPath<Pinned<HeapBackend>>>;
  try {
    result = path.checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_symlink));
  }
  return result.moved();
}

/** Checks the length, because `isLink` reports a path that is too long as missing. */
function buildPath(append: (a: Pinned<GenericPath<Pinned<HeapBackend>>>) => void): GenericPath<Pinned<HeapBackend>> {
  const path = pinned(GenericPath.new());
  append(path);
  return checkLen(path);
}

/** `buildPath`, starting from the project's directory. */
function buildAbsPath(append: (a: Pinned<GenericPath<Pinned<HeapBackend>>>) => void): GenericPath<Pinned<HeapBackend>> {
  "use inline";
  const path = pinned(GenericPath.fromTopLevelDir());
  append(path);
  return checkLen(path);
}

function longOsPath(path: Bytes): GenericPath<Pinned<HeapBackend>> {
  "use inline";
  const longPath = pinned(GenericPath.fromU8(path));
  longPath.makeLongPath();
  return longPath.moved();
}

class BinLinks implements Value {
  constructor(
    readonly nodeModulesPath: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    /** See `bin::Linker.isBehindLink`. */
    public isBehindLink: boolean | null,
    readonly seen: Inline<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>,
  ) {}
}

/**
 * `buf` is the project's directory. Appends the path of a workspace. On Windows, the path of a
 * workspace outside the project is normalized, because the `..` in the path of a new link isn't
 * resolved there. Elsewhere the kernel resolves it, also when the project is behind a symlink.
 */
function appendWorkspacePath(buf: Pinned<GenericPath<Pinned<HeapBackend>>>, workspacePath: Bytes): void {
  buf.push(workspacePath);
}

function appendDependencyLinkName(
  dest: Pinned<GenericPath<Pinned<HeapBackend>>>,
  depName: Bytes,
  entryNodeModulesName: Bytes | null,
): void {
  "use inline";
  dest.push(depName);
  if (entryNodeModulesName !== null && isSame(depName, entryNodeModulesName)) {
    // It has the same name as the entry itself, so nest it one `node_modules` deeper to avoid
    // the collision.
    dest.push(letters("node_modules"));
    dest.push(depName);
  }
}

/** The next install skips a project-local package that has this file. A discard deletes it first. */
export function installedMarker(tag: InstallResolutionTag, patchInfo: PatchInfo, hashBuf: Bytes): Bytes {
  // A folder is never patched.
  // A git repository needs no package.json.
  if (patchInfo.kind === PatchInfoKind.Patch) {
    const patch = patchInfo.value;
    if (tagCanEnqueueInstallTask(tag)) return buntaghashbufMake(hashBuf, patch.contentsHash);
  }
  if (tagIsGit(tag)) return BUN_TAG;
  return letters("package.json");
}

/**
 * Returns whether `path` itself is a symlink (or a junction on Windows), or `null` if nothing
 * exists there.
 */
export function isLink(path: Bytes): boolean | null {
  "use inline";
  const result: Pinned<Stat> | null = orNull(() => lstat(path), ThrownSysErrorError);
  return result !== null ? sIslnk(result.stMode) : null;
}

/** Removes a symlink; on Windows also a directory symlink or junction (dangling or not). */
export function removeLink(path: Bytes): void {
  unlink(path);
}

/**
 * EACCES/EPERM: FUSE (e.g. Android SDCARD) does not support hardlinks. ENOTSUP: nor does exFAT.
 * Only the link itself can say that. A `mkdir` or the walk of the package fails with the same
 * errnos, and a copy does not avoid those.
 */
function needsCopy(hardlinkErr: Pinned<SysErrorError>): boolean {
  if (hardlinkErr.syscall !== TAG_link) return false;
  const errno = hardlinkErr.getErrno();
  return errno === SystemErrno.EXDEV || errno === SystemErrno.EACCES || errno === SystemErrno.EPERM || errno === SystemErrno.ENOTSUP;
}

function osPath(path: Bytes): FormatUTF8 {
  return fmtOsPath(path, new PathFormatOptions(PathSep.Auto, false));
}

export function printLinkError(what: string, err: Pinned<SysErrorError>, from: Display, to: Bytes): void {
  "use cold";
  if (verboseInstall()) {
    const p = osPath(to);
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.red}${c.b}error${c.r}${c.d}:${c.r}Failed to ${what}\n${displayed(err)}\n${c.d}From: ${displayed(from)}${c.r}\n${c.d}  To: ${displayed(p)}${c.r}\n${c.r}`,
    );
    flush();
  }
}

function isRenameCollision(err: Pinned<SysErrorError>, final_: Bytes): boolean {
  const errno = err.getErrno();
  if (errno === SystemErrno.EEXIST || errno === SystemErrno.ENOTEMPTY) return true;
  if (errno === SystemErrno.EPERM || errno === SystemErrno.EACCES) return false;
  // Windows also returns ERROR_ACCESS_DENIED when a virus scanner has one of the staged files
  // open.
  return false;
}

/** The caller only prints the errno, which doesn't mention that Bun retried for a while. */
function globalStorePublishError(err: Pinned<RenameError>, final_: Bytes): SysErrorError {
  if (err.gaveUpAfterMs !== null) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: publishing ${asUtf8(final_)} to the global store failed: ${displayed(err)}\n`,
    );
    flush();
  }
  return err.err.moved();
}

export class ThrownTaskError {
  constructor(readonly error: TaskError) {}
}

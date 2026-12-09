"use on demand";
"use among threads";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isAsciiUpper, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, isSomeAnd, orNull, unfailing, unreachable } from "../../rust/core.ts";
import { displayed, eqIgnoreAsciiCase, formatted, isAsciiCode, tinted } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { type Aim, ToRef, aim, aimed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, only, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray, swap, u64 } from "dough";
import {
  SCRIPTS_FIELD_NAMES,
  Scripts,
  ToTotalTasksOfPackageManager,
  fillFromPackageJson,
  isWholeFileSystem,
  scriptsGetList,
} from "../ahead.ts";
import { LOC_EMPTY, type Source } from "../ast/index.ts";
import { bufPrint } from "../bun-alloc/index.ts";
import {
  PathFormatOptions,
  PathSep,
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  fmtPath,
  forTerminal,
  quote,
  redactedFmt,
} from "../bun-core/fmt.ts";
import {
  NodeId,
  SetForScopePackageInstallerNodeModulesFolderFn,
  crash as bunCoreGlobalCrash,
  resultUnwrapOrOom,
  resultUnwrapOrOom_UnitAllocError,
} from "../bun-core/global.ts";
import {
  Destination,
  ENABLE_ANSI_COLORS_STDERR,
  enableAnsiColorsStderr,
  err as outputErr,
  errGeneric,
  errTag,
  printTintedTo,
  printTo,
} from "../bun-core/output.ts";
import { immutableCountChar, splitOnceChar } from "../bun-core/string/immutable.ts";
import {
  FD_INVALID,
  type Fd,
  IWGRP,
  IWOTH,
  IWUSR,
  MAX_PATH_BYTES,
  ZSTR_EMPTY,
  fdCwd,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrFromBuf,
  zStrFromSliceWithNul,
  zStrLen,
  zStrToZbox,
} from "../bun-core/util.ts";
import { ArrayHashMap, type GetOrPutResult, type StringHashMap } from "../collections/array-hash-map.ts";
import { DynamicBitSet, type DynamicBitSetList } from "../collections/bit-set.ts";
import { ArrayIdentityContext } from "../collections/identity-context.ts";
import type { PriorityQueue } from "../collections/index.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import type { Dependency } from "../install-types/resolver-hooks.ts";
import { type Bin, Linker, Tag as BinTag, binTargetEscapesPackageDir, findBinConflicts, seeLinkedNames } from "./bin.ts";
import { LINK_PATH_RULE, isLinkPath, isSafeInstallFolderName } from "./dependency.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorErrNameName,
  errorFromSysErrorError,
  errorFromSystemErrno,
  errorFrom_391,
  errorName,
} from "./error.ts";
import { dropPackageInstaller } from "./hoisted-install.ts";
import { DependencyInstallContext, type ExtractData, type TaskCallbackContext, TaskCallbackContextKind } from "./index.ts";
import { tagIsSupported } from "./integrity.ts";
import { ALIVE_COUNT, InstallCtxKind } from "./lifecycle-script-runner.ts";
import { Lockfile } from "./lockfile.ts";
import {
  multiArrayListItemsBin,
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsMetaMut,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
  multiArrayListItemsScripts,
} from "./lockfile/package.ts";
import type { Meta } from "./lockfile/package/meta.ts";
import type { List } from "./lockfile/package/scripts.ts";
import { INVALID_ID, IteratorPathStyle, type Tree, depthBufUninit, relativePathAndDepth } from "./lockfile/tree.ts";
import { dropTreeDir } from "./members.ts";
import { ForTarballError, ThrownForTarballError } from "./network-task.ts";
import {
  BUN_TAG,
  type InstallResult,
  InstallResultKind,
  LinkBatch,
  LinkJob,
  Method,
  PackageInstall,
  StagingLock,
  Step,
  type Summary,
  installResultFail,
  installResultReport,
  layFolderLinks,
  makeOpenRealDir,
  moveAside,
  stepName,
} from "./package-install.ts";
import { crash as installPackageManagerCrash, logMut, sleepUntil, verboseInstall } from "./package-manager.ts";
import { type Id, type Subject, subjectPackage } from "./package-manager-task.ts";
import {
  cachedGitFolderName,
  cachedGithubFolderName,
  cachedNpmPackageFolderName,
  cachedTarballFolderName,
  folderIn,
  globalLinkDir,
  globalLinkDirPath,
  nodeCanImportFrom,
  packageManagerGetCacheDirectory,
  skipsVerify,
} from "./package-manager/package-manager-directories.ts";
import { enqueueInstallTask, enqueuePatchTask, isPackageRequired } from "./package-manager/package-manager-enqueue.ts";
import { reportSlowLifecycleScripts, sleep, spawnPackageLifecycleScripts } from "./package-manager/package-manager-lifecycle.ts";
import {
  DO_RUN_SCRIPTS,
  ENABLE_FORCE_SAVE_LOCKFILE,
  LogLevel,
  OfflineMode,
  enableFailEarly,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { PROGRESS_STRINGS_SCRIPT_EMOJI, setNodeName } from "./package-manager/progress-strings.ts";
import { drainDependencyList } from "./package-manager/run-tasks.ts";
import { linksBinsGlobally } from "./package-manager/update-request.ts";
import { CallbackKind, InstallContext, PatchTask } from "./patch-install.ts";
import { PkgInfo, PostinstallOptimizer, postinstallOptimizerGetNativeBinlinkReplacementPackageId } from "./postinstall-optimizer.ts";
import { descend, pruneBins, removePlantedLink } from "./prune.ts";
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
} from "./resolution.ts";
import { Rc } from "../model/alloc/rcs/rc.ts";
import { exit } from "../model/core.ts";
import { flush } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import { initEmpty } from "../model/install/lockfile-real.ts";
import { verify } from "../model/install/package-install.ts";
import { deferLink } from "../model/install/package-installer.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { getgid, getuid } from "../model/sys/c.ts";
import { borrow } from "../model/sys/dir.ts";
import { bunPathsStripPrefix, dirname } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { type BackRef, newParentRef, parentRefGet } from "../ptr/index.ts";
import { FileSystem } from "../resolver/index.ts";
import { type SemverStringString, builderStringHash, stringIsEmpty, stringSlice } from "../semver/index.ts";
import { Dir, OpenDirOptions } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { type File, ReadToEndResult } from "../sys/file.ts";
import { RDONLY, directoryExistsAt, directoryExistsAt_Dir, fstat, fstatat_Dir } from "../sys/index.ts";

export class PendingLifecycleScript implements Value {
  constructor(
    readonly list: Inline<Pinned<List>>,
    public dependencyId: u32,
    public treeId: u32,
    public optional: boolean,
  ) {}

  moved(): PendingLifecycleScript {
    return new PendingLifecycleScript(this.list.moved(), this.dependencyId, this.treeId, this.optional);
  }

  become(this: Pinned<PendingLifecycleScript>, other: PendingLifecycleScript): void {
    this.list.become(other.list);
    this.dependencyId = other.dependencyId;
    this.treeId = other.treeId;
    this.optional = other.optional;
  }
}

export class PackageInstaller implements Value {
  constructor(
    /** BACKREF, never null; not `&'a mut`: `runTasks(this, &mut installer)` borrows it as well. */
    readonly manager: PackageManager | null,
    /** BACKREF into `(*manager).lockfile`. Never null. */
    readonly lockfile: Lockfile | null,
    /** relative paths from `next` will be copied into this list. */
    readonly nodeModules: Inline<Pinned<NodeModulesFolder>>,
    readonly skipVerifyInstalledVersionNumber: boolean,
    readonly skipDelete: boolean,
    /** For `setOutlivedRoot`: the workspaces whose first tree the install has reached. */
    readonly workspacesSeen: Inline<Pinned<Vec<u32>>>,
    readonly rootNodeModulesFolder: Inline<Pinned<Dir>>,
    /**
     * Acquired when the first package is linked, so an install with nothing to link never takes
     * the lock.
     */
    public stagingLock: StagingLock | null,
    /**
     * The `node_modules` that the last package was linked into. It's kept open for the next
     * package.
     */
    public treeDir: Pinned<TreeDir> | null,
    /** `null`: every package is linked in its turn. */
    public deferred: Pinned<DeferredLinks> | null,
    readonly summary: Pinned<Summary>,
    public metas: Lasting<Pinned<Meta>[]>,
    public names: Lasting<SemverStringString[]>,
    public pkgNameHashes: Lasting<u64[]>,
    public bins: Lasting<Bin[]>,
    public resolutions: Lasting<Pinned<ResolutionType<u64>>[]>,
    readonly destinationDirSubpath: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    readonly folderPathBuf: Bytes,
    readonly successfullyInstalled: Inline<Pinned<DynamicBitSet>>,
    /**
     * Trees that live under a self-contained workspace: packages there are copied
     * (real files) rather than hardlinked/cloned/symlinked from the cache, so tools
     * that walk, prune or rewrite that node_modules cannot reach the shared cache.
     */
    readonly copyTrees: Inline<Pinned<DynamicBitSet>>,
    /** set of completed tree ids */
    readonly completedTrees: Inline<Pinned<DynamicBitSet>>,
    /**
     * Number of entries across every tree's `pendingInstalls`. When it's zero, which is always
     * the case if nothing had to be downloaded, `installAvailablePackages` returns early.
     */
    public pendingInstallCount: usize,
    /** the tree ids a tree depends on before it can run the lifecycle scripts of it's immediate dependencies */
    readonly treeIdsToTreesTheIdDependsOn: Inline<Pinned<DynamicBitSetList>>,
    readonly pendingLifecycleScripts: Inline<Pinned<Records<PendingLifecycleScript>>>,
    readonly unfinishedScripts: Pinned<Rc<Pinned<Vec<[u32, Bytes]>>, Pinned<Vec<[u32, Bytes]>>>>,
    readonly directPackages: BackRef<Pinned<DynamicBitSet>, Pinned<DynamicBitSet>>,
    readonly trustedDependenciesFromUpdateRequests: Inline<Pinned<ArrayHashMap<u32, true>>>,
    /** uses same ids as lockfile.trees */
    readonly trees: Lasting<TreeContext[]>,
    readonly seenBinLinks: Inline<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>,
  ) {}

  [Symbol.dispose](this: Pinned<PackageInstaller>): void {
    "use inline";
    dropPackageInstaller(this);
  }

  /**
   * Increments the number of installed packages for the current tree and runs available scripts
   * if the tree is finished.
   */
  incrementTreeInstallCount(this: Pinned<PackageInstaller>, isPendingPackageInstall: boolean, logLevel: LogLevel): void {
    const treeId = this.nodeModules.treeId;
    if (this.deferEvent(() => ({ kind: DeferredEventKind.Count, value: treeId }))) return;
    const tree = this.trees[treeId];
    const currentCount = tree.installCount;
    const max = this.lockfile!.buffers.trees.room[treeId].dependencies.len;
    if (currentCount === USIZE_MAX) return;
    const isNotDone = currentCount + 1 < max;
    this.trees[treeId].installCount = isNotDone ? currentCount + 1 : USIZE_MAX;
    if (isNotDone) return;
    this.completedTrees.set(treeId);
    if (this.trees[treeId].binaries.count() > 0) {
      this.seenBinLinks.inner.clear();
      this.linkTreeBins(treeId, BinPass.TreeDone);
    }
    if (!isPendingPackageInstall) this.installAvailablePackages(logLevel, false);
    this.runAvailableScripts(logLevel);
  }

  fail(this: Pinned<PackageInstaller>, isPendingPackageInstall: boolean, logLevel: LogLevel): void {
    "use inline";
    this.summary.fail = (this.summary.fail + 1) >>> 0;
    this.incrementTreeInstallCount(isPendingPackageInstall, logLevel);
  }

  linkTreeBins(this: Pinned<PackageInstaller>, treeId: u32, pass: BinPass): void {
    const lockfile = this.lockfile!;
    const manager = this.manager!;
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const nodeModulesPath = pinned(GenericPath.fromU8(this.nodeModules.path.bytes()));
    let isBehindLink: boolean | null = !!lockfile.isImporterTreeId(treeId) && null;
    const pkgs = lockfile.packages;
    const pkgNameHashes = multiArrayListItemsNameHash(pkgs);
    const pkgMetas = multiArrayListItemsMeta(pkgs);
    const pkgResolutionsLists = multiArrayListItemsResolutions(pkgs);
    const pkgResolutionsBuffer = lockfile.buffers.resolutions.all();
    const pkgNames = multiArrayListItemsName(pkgs);
    const completedTrees = this.completedTrees;
    const tree = this.trees[treeId];
    const deferred = pinned(new Vec<u32>());
    // If the `.bin` path is too long, the linker reports an error for each bin.
    let result: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
    try {
      result = GenericPath.fromParts([nodeModulesPath.asSlice(), letters(".bin")]).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownNameTooLong)) {
      const binDir = result;
      const result2 = failureOf(() => removePlantedLink(this.rootNodeModulesFolder, binDir.asSlice()), ThrownSysErrorError);
      if (result2 instanceof ThrownSysErrorError) {
        const err = result2.error;
        if (ENABLE_ANSI_COLORS_STDERR[0]) {
          const mut = logMut(manager);
          mut.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `failed to link into \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(err.path, f))}\u001b[0m: ${asUtf8(err.getName())}`,
          );
        } else {
          logMut(manager).addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `failed to link into ${formatted(f => escapeControlCharsFmt_BStr(err.path, f))}: ${asUtf8(err.getName())}`,
          );
        }
        while (tree.binaries.removeOrNull() !== null) {}
        return;
      }
    }
    if (pass === BinPass.AfterScripts) seeLinkedNames(nodeModulesPath.asSlice(), this.seenBinLinks);
    for (;;) {
      const depId = tree.binaries.removeOrNull();
      if (depId === null) break;
      const packageId = lockfile.buffers.resolutions.room[depId];
      const bin = this.bins[packageId];
      const alias = stringSlice(lockfile.buffers.dependencies.room[depId].name, stringBuf);
      let targetPackageName = alias;
      let canRetryWithoutNativeBinlinkOptimization: boolean = false;
      let targetNodeModulesPathOpt: Pinned<GenericPath<Pinned<HeapBackend>>> | null = null as Pinned<
        GenericPath<Pinned<HeapBackend>>
      > | null;
      let deferThisBin: boolean = false;
      block: {
        if (!manager.postinstallOptimizer.isNativeBinlinkEnabled()) break block;
        // Check for native binlink optimization
        const nameHash = pkgNameHashes[packageId];
        const optimizer = manager.postinstallOptimizer.get(new PkgInfo(nameHash, null, NOTHING));
        if (optimizer !== null) {
          if (optimizer === PostinstallOptimizer.NativeBinlink) {
            const { cpu: targetCpu, os: targetOs, libc: targetLibc } = manager.options;
            const replacementPkgId = postinstallOptimizerGetNativeBinlinkReplacementPackageId(
              pkgResolutionsLists[packageId].get<u32>(pkgResolutionsBuffer),
              pkgMetas,
              targetCpu,
              targetOs,
              targetLibc,
            );
            if (replacementPkgId !== null) {
              const targetTreeId = findNativeBinlinkTargetTree(
                lockfile.buffers.trees.all(),
                lockfile.buffers.hoistedDependencies.all(),
                lockfile.buffers.resolutions.all(),
                lockfile.buffers.dependencies.all(),
                stringBuf,
                treeId,
                alias,
                replacementPkgId,
              );
              if (targetTreeId === null) break block;
              if (targetTreeId !== treeId) {
                if (pass === BinPass.TreeDone && !completedTrees.isSet(targetTreeId)) {
                  // Platform package's tree isn't installed
                  // yet: link the package's own bin now and
                  // re-queue for `linkRemainingBins`.
                  deferThisBin = true;
                  break block;
                }
                targetNodeModulesPathOpt = absNodeModulesPath(lockfile, stringBuf, targetTreeId);
                if (targetNodeModulesPathOpt === null) break block;
              }
              targetPackageName = stringSlice(pkgNames[replacementPkgId], stringBuf);
              canRetryWithoutNativeBinlinkOptimization = true;
            }
          }
        }
      }
      if (deferThisBin) deferred.push(depId);
      // globally linked packages should always belong to the root
      // tree (0).
      const global =
        treeId === 0 && linksBinsGlobally(manager, packageId, this.successfullyInstalled.isSetAllowOutOfBound(packageId, false));
      // The other global packages keep their links in the global bin dir.
      if (!global && treeId === 0 && manager.options.global && multiArrayListItemsDependencies(pkgs)[0].contains(depId)) continue;
      for (;;) {
        const bytes2 = targetNodeModulesPathOpt !== null ? targetNodeModulesPathOpt.asSlice() : null;
        const targetNodeModulesPath = bytes2 !== null ? bytes2 : null;
        const nodeModulesPath2 = nodeModulesPath.asSlice();
        const binLinker: Pinned<Linker> = new Linker(
          bin,
          targetNodeModulesPath,
          /* targetPackageName */ targetPackageName,
          this.seenBinLinks,
          nodeModulesPath2,
          /* packageName */ alias,
          manager.options.binPath,
          stringBuf,
          /* externStringBuf */ lockfile.buffers.externStrings.all(),
          isBehindLink,
          /* err */ null,
          /* skippedDueToMissingBin */ false,
        );
        binLinker.link(global);
        isBehindLink = binLinker.isBehindLink;
        if (canRetryWithoutNativeBinlinkOptimization && (binLinker.skippedDueToMissingBin || binLinker.err !== null)) {
          canRetryWithoutNativeBinlinkOptimization = false;
          if (verboseInstall()) {
            const p2 = targetPackageName;
            printTintedTo(
              Destination.Stderr,
              c => `${c.d}[Bin Linker]${c.r} ${asUtf8(alias)} - ${asUtf8(p2)} retrying without native bin link\n`,
            );
          }
          targetPackageName = alias;
          targetNodeModulesPathOpt = null;
          continue;
        }
        if (!binLinker.skippedDueToMissingBin) tree.binsAfterScripts.retain(given => given !== depId);
        const err = binLinker.err;
        if (err !== null) {
          if (global) {
            // Print the error instead of logging it. A logged error stops the lockfile
            // from being saved, and `bun remove -g` can only remove saved packages.
            this.summary.fail = (this.summary.fail + 1) >>> 0;
            if (manager.options.logLevel !== LogLevel.Silent) {
              const p = errorName(err);
              printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: failed to link ${c.b}${asUtf8(alias)}${c.r}: ${p}\n`);
            }
          } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
            logMut(manager).addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `failed to link \u001b[1m${asUtf8(alias)}\u001b[0m: ${errorName(err)}`,
            );
          } else {
            logMut(manager).addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `failed to link ${asUtf8(alias)}: ${errorName(err)}`);
          }
          if (enableFailEarly(manager.options.enable)) installPackageManagerCrash(manager);
        }
        break;
      }
    }
    for (const depId of deferred.all()) {
      tree.binaries.add(depId);
      resultUnwrapOrOom_UnitAllocError(true);
    }
  }

  linkRemainingBins(this: Pinned<PackageInstaller>): void {
    this.linkQueuedBins(BinPass.Remaining);
  }

  linkQueuedBins(this: Pinned<PackageInstaller>, pass: BinPass): void {
    const depthBuf = depthBufUninit();
    const nodeModulesRelPathBuf = pinned(GenericPath.new());
    const treesLen = this.trees.length;
    for (let treeId = 0; treeId < treesLen; treeId++) {
      if (this.trees[treeId].binaries.count() > 0) {
        this.seenBinLinks.inner.clear();
        const pathAndDepth = relativePathAndDepth(
          this.lockfile!.buffers.trees.all(),
          this.lockfile!.buffers.hoistedDependencies.all(),
          this.lockfile!.buffers.dependencies.all(),
          this.lockfile!.buffers.stringBytes.bytes(),
          treeId,
          nodeModulesRelPathBuf,
          depthBuf,
          IteratorPathStyle.NodeModules,
        );
        const relPath = pathAndDepth[0];
        this.nodeModules.setPath(relPath);
        this.linkTreeBins(treeId, pass);
      }
    }
  }

  /**
   * Links the bins in `binsAfterScripts`, skipping any name that another package or a script
   * already created.
   */
  linkBinsAfterScripts(this: Pinned<PackageInstaller>): void {
    let queued: boolean = false;
    for (const tree of this.trees) {
      for (const depId of tree.binsAfterScripts.taken().all()) {
        tree.binaries.add(depId);
        resultUnwrapOrOom_UnitAllocError(true);
        queued = true;
      }
    }
    if (queued) this.linkQueuedBins(BinPass.AfterScripts);
  }

  runAvailableScripts(this: Pinned<PackageInstaller>, logLevel: LogLevel): void {
    "use inline";
    let i: usize = this.pendingLifecycleScripts.length;
    while (i > 0) {
      i--;
      if (!this.canRunScripts(this.pendingLifecycleScripts.room[i].treeId)) continue;
      const entry = pinned(this.pendingLifecycleScripts.swapRemove(i));
      this.spawnScripts(entry, logLevel);
    }
  }

  spawnScripts(this: Pinned<PackageInstaller>, entry: Pinned<PendingLifecycleScript>, logLevel: LogLevel): void {
    const name = kept(entry.list.packageName);
    if (entry.list.isDependency)
      entry.list.binConflicts.become(
        findBinConflicts(this.lockfile!, this.directPackages.get<Pinned<DynamicBitSet>>(), entry.treeId, entry.dependencyId),
      );
    let result: true | ThrownInstallErrorError;
    {
      const packageLifecycleScripts = spawnPackageLifecycleScripts(this.manager!, entry.list.moved(), entry.optional, false, {
        kind: InstallCtxKind.Hoisted,
        treeId: entry.treeId,
        unfinished: Rc.another(this.unfinishedScripts.it),
      });
      result = packageLifecycleScripts;
    }
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      // The next install runs the scripts.
      removePlacedPackage(this.lockfile!, entry.treeId, name);
      if (!entry.optional) this.onScriptsError(logLevel, "spawn life-cycle", name, err);
    }
  }

  onScriptsError(this: Pinned<PackageInstaller>, logLevel: LogLevel, action: string, name: Bytes, err: InstallErrorError): void {
    "use cold";
    if (logLevelShowProgress(logLevel)) {
      this.manager!.progress.log(
        tinted(
          enableAnsiColorsStderr(),
          c => `\n${c.r}${c.red}error:${c.r} failed to ${action} scripts for ${c.b}${asUtf8(name)}${c.r}: ${errorName(err)}\n`,
        ),
      );
    } else if (logLevel !== LogLevel.Silent) {
      const p = errorName(err);
      printTintedTo(
        Destination.Stderr,
        c => `\n${c.r}${c.red}error:${c.r} failed to ${action} scripts for ${c.b}${asUtf8(name)}${c.r}: ${p}\n`,
      );
    }
    if (enableFailEarly(this.manager!.options.enable)) exit(1);
    flush();
    this.summary.fail = (this.summary.fail + 1) >>> 0;
  }

  installAvailablePackages<FORCE extends Exact<boolean>>(this: Pinned<PackageInstaller>, logLevel: LogLevel, force: FORCE): void {
    if (this.pendingInstallCount === 0) return;
    using scope = pinned(this.leaveTree());
    const this_ = scope.target;
    const treesLen = this_.trees.length;
    for (let i = 0; i < treesLen; i++) {
      if (this_.trees[i].pendingInstalls.length === 0) continue;
      if (force || PackageInstaller.canInstallPackageForTree(this_.completedTrees, this_.lockfile!.buffers.trees.all(), i)) {
        // If installing these packages completes the tree, we don't allow it
        // to call `installAvailablePackages` recursively. Starting at id 0 and
        // going up ensures we will reach any trees that will be able to install
        // packages upon completing the current tree
        const resolutions = this_.resolutions;
        const pending = pinned(this_.trees[i].pendingInstalls.moved());
        this_.trees[i].pendingInstalls.become(new Vec<DependencyInstallContext>());
        this_.pendingInstallCount -= pending.length;
        for (const context of pending.all()) {
          const packageId = this_.lockfile!.buffers.resolutions.room[context.dependencyId];
          const name = this_.names[packageId];
          this_.nodeModules.treeId = context.treeId;
          this_.nodeModules.path.become(context.path);
          // This id might be different from the id used to enqueue the task. Important
          // to use the correct one because the package might be aliased with a different
          // name
          this_.installPackageWithNameAndResolution(context.dependencyId, packageId, logLevel, name, resolutions[packageId], false, true);
        }
      }
    }
  }

  completeRemainingScripts(this: Pinned<PackageInstaller>, logLevel: LogLevel): void {
    for (const item of this.pendingLifecycleScripts.taken().all()) {
      // Don't use `sleep`, which only returns once every script has exited. One script
      // exiting is enough to make room.
      sleepUntil(this.manager!, manager => {
        reportSlowLifecycleScripts(manager);
        // .monotonic is okay because this value isn't modified from any other thread.
        // (Scripts are spawned on this thread.)
        return ALIVE_COUNT[0] < manager.options.maxConcurrentLifecycleScripts;
      });
      this.spawnScripts(item, logLevel);
    }
    // .monotonic is okay because this value isn't modified from any other thread.
    while (this.manager!.pendingLifecycleScriptTasksAt[0] > 0) {
      reportSlowLifecycleScripts(this.manager!);
      if (logLevelShowProgress(logLevel)) {
        const scriptsNode = this.manager!.scriptsNode;
        if (scriptsNode !== null) {
          this.manager!.progress.activate(scriptsNode);
          this.manager!.progress.refresh();
        }
      }
      sleep(this.manager!);
    }
  }

  /** Check if a tree is ready to start running lifecycle scripts */
  canRunScripts(this: Pinned<PackageInstaller>, scriptsTreeId: u32): boolean {
    const deps = pinned(this.treeIdsToTreesTheIdDependsOn.at(scriptsTreeId));
    // .monotonic is okay because this value isn't modified from any other thread.
    return (
      (deps.subsetOf(this.completedTrees) || deps.eql(this.completedTrees)) &&
      ALIVE_COUNT[0] < this.manager!.options.maxConcurrentLifecycleScripts
    );
  }

  /**
   * A tree can start installing packages when the parent has installed all its packages. If the parent
   * isn't finished, we need to wait because it's possible a package installed in this tree will be deleted by the parent.
   */
  static canInstallPackageForTree(completedTrees: Pinned<DynamicBitSet>, trees: Lasting<Tree[]>, packageTreeId: u32): boolean {
    let currTreeId: u32 = trees[packageTreeId].parent;
    while (currTreeId !== INVALID_ID) {
      if (!completedTrees.isSet(currTreeId)) return false;
      currTreeId = trees[currTreeId].parent;
    }
    return true;
  }

  /**
   * Opens the tree's `node_modules`, creating it if needed, and keeps it open for the next
   * package. `alias` is about to be replaced in it.
   */
  static openTreeDir(
    lockfile: Lockfile,
    deferred: Ref<Pinned<DeferredLinks> | null>,
    treeDir: Ref<Pinned<TreeDir> | null>,
    nodeModules: Pinned<NodeModulesFolder>,
    rootNodeModulesFolder: Pinned<Dir>,
    alias: Bytes,
  ): Fd | ThrownInstallErrorError {
    const treeId = nodeModules.treeId;
    const deferred2 = deferred.value;
    let kept: Pinned<TreeDir> | null;
    if (deferred2 !== null) {
      const all = deferred2.treeDirs.all();
      let found: Pinned<TreeDir> | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i];
        if (item.treeId === treeId) {
          found = item;
          break;
        }
      }
      kept = found;
    } else {
      kept = null;
    }
    let open: Pinned<TreeDir>;
    if (kept !== null) {
      open = kept;
    } else {
      const treeDir2 = treeDir.value;
      if (treeDir2 === null || treeDir2.treeId !== treeId) {
        // Closes the other tree's first.
        const old = treeDir.value;
        if (old !== null) dropTreeDir(old);
        treeDir.value = null as Pinned<TreeDir> | null;
        const result = nodeModules.makeAndOpenDir(rootNodeModulesFolder, lockfile);
        if (result instanceof ThrownInstallErrorError) return result;
        const next = pinned(new TreeDir(treeId, result.moved(), new Buf()));
        const treeDirOld = treeDir.value;
        if (treeDirOld !== null) dropTreeDir(treeDirOld);
        treeDir.value = next;
      }
      open = treeDir.value!;
    }
    const parts = splitOnceChar(alias, ch("/"));
    if (parts !== null) {
      const scope = parts[0];
      if (!isSame(open.scope.bytes(), scope)) {
        // Open it relative to the directory that's already open, so the full path doesn't have
        // to fit in a buffer.
        const scopePath = pinned(GenericPath.fromU8(scope));
        try {
          removePlantedLink(open.dir, scopePath.asSlice());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
        open.scope.length = 0;
        open.scope.add(scope);
      }
    }
    return open.dir.fd;
  }

  /**
   * Returns true if the thread pool can link this package's files. The package is in the current
   * tree.
   */
  canDeferLink(this: Pinned<PackageInstaller>, alias: Bytes, pkgName: Bytes, packageId: u32): boolean {
    const deferred = this.deferred;
    if (deferred === null) return false;
    const treeId = this.nodeModules.treeId;
    const resolution = this.resolutions[packageId];
    // Another install is running in this project. Two installs that both link in batches
    // would keep replacing each other's packages.
    // Placing a trusted package and listing its scripts is one step, because a failed
    // install removes the listed packages.
    const holds =
      tagCanEnqueueInstallTask(resolution.tag) &&
      (deferred.treeDirs.length < DEFERRED_LINKS_MAX_TREES || deferred.treeDirs.all().some(x => x.treeId === treeId));
    const holds2 =
      holds && !deferred.sharedTrees.isSet(treeId) && !mayFold(alias) && !(this.stagingLock !== null && this.stagingLock.isBusy);
    return (
      holds2 &&
      !this.trustedDependenciesFromUpdateRequests.containsU32(packageId) &&
      !this.lockfile!.hasTrustedDependency(this.manager!.options, alias, pkgName, resolution)
    );
  }

  deferLink(this: Pinned<PackageInstaller>, job: Pinned<LinkJob>): void {
    const deferred = this.deferred!;
    const treeDir = this.treeDir;
    if (treeDir !== null && treeDir.treeId === job.treeId) {
      const old = this.treeDir;
      this.treeDir = null;
      if (old !== null) deferred.treeDirs.push(old);
    }
    deferred.jobs.push(job);
  }

  /**
   * Returns true if earlier packages are still waiting for their files. In that case the event
   * is queued behind them.
   */
  deferEvent(this: Pinned<PackageInstaller>, event: () => DeferredEvent): boolean {
    "use inline";
    const deferred = this.deferred;
    if (deferred !== null && deferred.jobs.length !== 0) {
      deferred.events.push([deferred.jobs.length, event()]);
      return true;
    }
    return false;
  }

  /** Back in the current tree on drop. */
  leaveTree(this: Pinned<PackageInstaller>): SetForScopePackageInstallerNodeModulesFolderFn {
    return SetForScopePackageInstallerNodeModulesFolderFn.new(this, this_ => this_.nodeModules, NodeModulesFolder.default()).moved();
  }

  /** Makes `treeId` the current tree, as the walk does. */
  enterTree(this: Pinned<PackageInstaller>, treeId: u32): void {
    const depthBuf = depthBufUninit();
    const relPathBuf = pinned(GenericPath.new());
    const pathAndDepth = relativePathAndDepth(
      this.lockfile!.buffers.trees.all(),
      this.lockfile!.buffers.hoistedDependencies.all(),
      this.lockfile!.buffers.dependencies.all(),
      this.lockfile!.buffers.stringBytes.bytes(),
      treeId,
      relPathBuf,
      depthBuf,
      IteratorPathStyle.NodeModules,
    );
    const relPath = pathAndDepth[0];
    this.nodeModules.setPath(relPath);
    this.nodeModules.treeId = treeId;
  }

  /**
   * Returns true if the thread pool has to link the waiting packages before the walk enters
   * `treeId`.
   */
  mustLinkBefore(this: Pinned<PackageInstaller>, treeId: u32): boolean {
    "use inline";
    const deferred = this.deferred;
    return (
      deferred !== null &&
      deferred.jobs.length !== 0 &&
      (deferred.treeDirs.length >= DEFERRED_LINKS_MAX_TREES ||
        !PackageInstaller.canInstallPackageForTree(this.completedTrees, this.lockfile!.buffers.trees.all(), treeId))
    );
  }

  hasDeferredLinks(this: Pinned<PackageInstaller>): boolean {
    "use inline";
    const deferred = this.deferred;
    return deferred !== null && deferred.jobs.length !== 0;
  }

  takeDeferredLinks(this: Pinned<PackageInstaller>): [Pinned<LinkBatch>, Pinned<Vec<[usize, DeferredEvent]>>] | null {
    const deferred = this.deferred;
    if (deferred === null) return null;
    if (deferred.jobs.length === 0) return null;
    const staging = this.stagingLock!.mode;
    const batch = pinned(new LinkBatch(deferred.jobs.taken().moved(), staging));
    return [batch, pinned(deferred.events.taken())];
  }

  /**
   * Finishes installing each linked package and runs the events queued behind it, in order. Must
   * not be called from inside `runTasks`.
   */
  finishLinks(
    this: Pinned<PackageInstaller>,
    batch: Pinned<LinkBatch>,
    events: Pinned<Vec<[usize, DeferredEvent]>>,
    logLevel: LogLevel,
  ): void {
    const scope = pinned(this.leaveTree());
    let scopeLives = true;
    try {
      const this_ = scope.target;
      const resolutions = this_.resolutions;
      // A tree that's complete now unblocks the trees below it.
      const all = events.all();
      let events2 = vecOf(all).all();
      const linkJobs = batch.jobs.all();
      for (let index = 0; index < linkJobs.length; index++) {
        const job = linkJobs[index];
        if (this_.nodeModules.path.length === 0 || this_.nodeModules.treeId !== job.treeId) this_.enterTree(job.treeId);
        const packageId = this_.lockfile!.buffers.resolutions.room[job.dependencyId];
        this_.finishInstall(
          job.dependencyId,
          packageId,
          logLevel,
          this_.names[packageId],
          resolutions[packageId],
          false,
          job.treeDir,
          installResultReport(job.resultAt[0]!),
        );
        for (;;) {
          const left = events2;
          if (left.length === 0) break;
          const after = left[0][0];
          if (after !== index + 1) break;
          events2 = subarray(left, 1);
          const deferredEvent: [usize, DeferredEvent] | null = left[0];
          if (deferredEvent === null) break;
          const event: DeferredEvent = deferredEvent[1];
          const treeId =
            event.kind === DeferredEventKind.Count ? event.value : event.kind === DeferredEventKind.Install ? event.treeId : unreachable();
          if (this_.nodeModules.treeId !== treeId) this_.enterTree(treeId);
          if (event.kind === DeferredEventKind.Count) {
            this_.incrementTreeInstallCount(false, logLevel);
          } else {
            const { dependencyId, needsVerify } = event;
            const packageId = this_.lockfile!.buffers.resolutions.room[dependencyId];
            this_.installPackageWithNameAndResolution(
              dependencyId,
              packageId,
              logLevel,
              this_.names[packageId],
              resolutions[packageId],
              needsVerify,
              false,
            );
          }
        }
      }
      scopeLives = false;
      scope.drop();
      // The downloads and patches that this queued don't count as pending until they're
      // scheduled.
      drainDependencyList(this.manager!);
      const deferred = this.deferred;
      if (deferred !== null) {
        const { jobs, treeDirs: list } = deferred;
        let kept = 0;
        for (let i = 0; i < list.length; i++) {
          const open = list.room[i];
          if (jobs.all().some(x => x.treeId === open.treeId)) swap(list.room, kept++, i);
        }
        for (const item of list.drain(kept, list.length).all()) dropTreeDir(item);
        return;
      }
      return;
    } finally {
      if (scopeLives) scope.drop();
    }
  }

  /**
   * When this install creates the project's `node_modules`, `skipDelete` is on, because there's
   * nothing to delete before linking a package. A workspace's `node_modules` can still exist
   * from an earlier install and contain older packages, so the delete isn't skipped there.
   *
   * This has to be decided before any of the workspace's packages are linked, because afterwards
   * the folder always exists. `path` is the tree's `node_modules`, relative to the working
   * directory.
   */
  setOutlivedRoot(this: Pinned<PackageInstaller>, treeId: u32, path: Bytes): void {
    const lockfile = this.lockfile!;
    const tree = pinned(lockfile.buffers.trees.room[treeId].copy());
    if (!this.skipDelete || tree.parent === INVALID_ID) return;
    let outlived: boolean;
    if (lockfile.isImporterTreeId(treeId)) {
      // A workspace that's depended on under two names has two trees for one folder. Whatever
      // the second tree finds there was linked by this install for the first tree.
      const workspace = lockfile.buffers.resolutions.room[tree.dependencyId];
      const isFirstTree = !this.workspacesSeen.all().includes(workspace);
      if (isFirstTree) this.workspacesSeen.push(workspace);
      let holds = isFirstTree;
      if (holds) {
        try {
          holds = directoryExistsAt(fdCwd(), path);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          holds = true;
        }
      }
      outlived = holds;
    } else {
      outlived = this.trees[tree.parent].outlivedRoot;
    }
    this.trees[treeId].outlivedRoot = outlived;
  }

  /** Trees are visited in id order, so the parent's `replaced` is complete. */
  setInsideReplacedFolder(this: Pinned<PackageInstaller>, treeId: u32): void {
    const lockfile = this.lockfile!;
    const tree = pinned(lockfile.buffers.trees.room[treeId].copy());
    if (tree.parent === INVALID_ID) return;
    const parent = this.trees[tree.parent];
    let inside = parent.insideReplacedFolder;
    if (!inside) {
      const deps = lockfile.buffers.dependencies.all();
      const stringBuf = lockfile.buffers.stringBytes.bytes();
      const folder = tree.folderName(deps, stringBuf);
      const buffers = lockfile.buffers;
      const it =
        !tree.isUnlinkedMember(buffers.trees.all(), buffers.hoistedDependencies.all(), deps) &&
        parent.replaced.all().some(x => isSame(stringSlice(deps[x].name, stringBuf), folder));
      inside = it;
    }
    this.trees[treeId].insideReplacedFolder = inside;
  }

  /** Call when you mutate the length of `lockfile.packages` */
  fixCachedLockfilePackageSlices(this: Pinned<PackageInstaller>): void {
    // These `RawSlice<T>` fields alias into `this.lockfile.packages`
    // (BACKREF). `RawSlice::new` stores the raw `(ptr, len)` without a
    // lifetime, so the borrow of `packages` ends at the end of each
    // statement — no `&'a → &'a` detach round-trip needed.
    const packages = this.lockfile!.packages;
    this.metas = multiArrayListItemsMeta(packages);
    this.names = multiArrayListItemsName(packages);
    this.pkgNameHashes = multiArrayListItemsNameHash(packages);
    this.bins = multiArrayListItemsBin(packages);
    this.resolutions = multiArrayListItemsResolution(packages);
    // fixes an assertion failure where a transitive dependency is a git dependency newly added to the lockfile after the list of dependencies has been resized
    // this assertion failure would also only happen after the lockfile has been written to disk and the summary is being printed.
    const columns = this.lockfile!.packages;
    const len = columns.len;
    if (this.successfullyInstalled.bitLength < len) {
      this.successfullyInstalled.resize(len, false);
      resultUnwrapOrOom_UnitAllocError(true);
    }
  }

  /** Install versions of a package which are waiting on a network request */
  installEnqueuedPackagesAfterExtraction(
    this: Pinned<PackageInstaller>,
    taskId: Id,
    subject: Subject,
    data: Pinned<ExtractData>,
    logLevel: LogLevel,
  ): void {
    const packageId = subjectPackage(subject, this.lockfile!);
    const name = this.names[packageId];
    // If a newly computed integrity hash is available (e.g. for a GitHub
    // tarball) and the lockfile doesn't already have one, persist it so
    // the lockfile gets re-saved with the hash.
    // Before the callbacks below: a `file:` / URL tarball's cache entry is named after it.
    if (tagIsSupported(data.integrity.tag)) {
      const pkgMetas = multiArrayListItemsMetaMut(this.lockfile!.packages);
      if (!tagIsSupported(pkgMetas[packageId].integrity.tag)) {
        pkgMetas[packageId].integrity.become(data.integrity);
        this.manager!.options.enable = this.manager!.options.enable | ENABLE_FORCE_SAVE_LOCKFILE;
      }
    }
    const removed = this.manager!.taskQueue.fetchRemove(taskId);
    if (removed !== null) {
      const callbacks = removed.value;
      using scope = pinned(this.leaveTree());
      const this_ = scope.target;
      if (callbacks.length === 0) return;
      // `this.resolutions` is `RawSlice<Resolution>` (Copy); copy out
      // so the `&Resolution` argument borrows the local, not `*self`.
      const resolutions = this_.resolutions;
      for (const cb of callbacks.all()) {
        if (cb.kind !== TaskCallbackContextKind.DependencyInstallContext) continue;
        const context = cb.value;
        const callbackPackageId = this_.lockfile!.buffers.resolutions.room[context.dependencyId];
        this_.nodeModules.treeId = context.treeId;
        // `DependencyInstallContext.path: Vec<u8>` — clone since `cb` is `&`.
        this_.nodeModules.path.become(context.path.clone());
        // This id might be different from the id used to enqueue the task. Important
        // to use the correct one because the package might be aliased with a different
        // name
        this_.installPackageWithNameAndResolution(
          context.dependencyId,
          callbackPackageId,
          logLevel,
          name,
          resolutions[callbackPackageId],
          false,
          false,
        );
      }
    }
  }

  /** The absolute path of `alias` in the current tree's `node_modules`. */
  packagePath(this: Pinned<PackageInstaller>, alias: Bytes): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return GenericPath.fromParts([this.nodeModules.path.bytes(), alias]).checkLen();
  }

  getInstalledPackageScriptsCount(
    this: Pinned<PackageInstaller>,
    alias: Bytes,
    packageId: u32,
    resolutionTag: InstallResolutionTag,
    folderPath: Bytes,
    logLevel: LogLevel,
  ): usize {
    let count: usize = 0;
    const scripts = multiArrayListItemsScripts(this.lockfile!.packages)[packageId];
    const isFolder = resolutionTag === TAG_Folder || resolutionTag === TAG_Symlink;
    let scripts3: [Scripts, boolean | null];
    // These may have no package.json.
    if (scripts.filled && isFolder) {
      scripts3 = [scripts, null];
    } else {
      const temp: Gc<Ref<Scripts>> = new Ref<Scripts>(Scripts.default());
      const tempLockfile = Lockfile.default();
      initEmpty(tempLockfile);
      const stringBuilder = pinned(tempLockfile.stringBuilder());
      const log = logMut(this.manager!);
      const gypfile = fillFromPackageJson(new ToRef<Scripts>(temp), stringBuilder, log, folderPath);
      if (!(gypfile instanceof ThrownInstallErrorError)) {
        scripts3 = [temp.value, gypfile];
      } else {
        const err = gypfile.error;
        if (logLevel !== LogLevel.Silent) {
          errGeneric("failed to fill lifecycle scripts for <b>{}<r>: {}", [asUtf8(alias), errorName(err)]);
        }
        if (enableFailEarly(this.manager!.options.enable)) bunCoreGlobalCrash();
        return 0;
      }
    }
    const [scripts2, gypfile] = scripts3;
    if (resolutionTag === TAG_Git || resolutionTag === TAG_Github || resolutionTag === TAG_Root) {
      // The `FIELD_NAMES` table lists each script field accessor.
      for (const [, accessor] of SCRIPTS_FIELD_NAMES) {
        const more = bitOf(!stringIsEmpty(accessor(scripts2)));
        count += more;
      }
    } else {
      count += bitOf(!stringIsEmpty(scripts2.preinstall));
      count += bitOf(!stringIsEmpty(scripts2.install));
      count += bitOf(!stringIsEmpty(scripts2.postinstall));
    }
    const more = bitOf(scripts2.wantsDefaultNodeGyp(folderPath, gypfile));
    count += more;
    return count;
  }

  installPackageWithNameAndResolution(
    this: Pinned<PackageInstaller>,
    dependencyId: u32,
    packageId: u32,
    logLevel: LogLevel,
    pkgName: SemverStringString,
    resolution: Pinned<ResolutionType<u64>>,
    needsVerify: boolean,
    isPendingPackageInstall: boolean,
  ): void {
    const stringBufPtr = this.lockfile!.buffers.stringBytes.bytes();
    const alias = this.lockfile!.buffers.dependencies.room[dependencyId].name;
    // The alias is used as a path relative to `node_modules` for delete,
    // rename, and create operations. Refuse anything that could escape it.
    if (!aliasIsSafeInstallTarget(stringSlice(alias, stringBufPtr))) {
      if (logLevel !== LogLevel.Silent) {
        const p = forTerminal(stringSlice(alias, stringBufPtr));
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}: refusing to install dependency with unsafe name ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r}\n`,
        );
      }
      this.fail(isPendingPackageInstall, logLevel);
      return;
    }
    // Nothing is installed ahead of the packages that are waiting for their files.
    const canDeferLink = this.hasDeferredLinks()
      ? this.canDeferLink(stringSlice(alias, stringBufPtr), stringSlice(pkgName, stringBufPtr), packageId)
      : null;
    if (canDeferLink === false) {
      const treeId = this.nodeModules.treeId;
      this.deferEvent(() => ({ kind: DeferredEventKind.Install, treeId, dependencyId, needsVerify }));
      return;
    }
    this.destinationDirSubpath.setHeapBackend(stringSlice(alias, stringBufPtr));
    const destinationDirSubpath = this.destinationDirSubpath.asSlice();
    const pkgNameHash = this.pkgNameHashes[packageId];
    const resolutionBuf = zeros(512);
    const resolutionSpill = pinned(new Buf());
    let packageVersion: Bytes;
    if (resolution.tag !== TAG_Workspace) {
      packageVersion = printPackageVersion(
        resolutionBuf,
        resolutionSpill,
        formatted(f => resolution.fmt(stringBufPtr, PathSep.Posix).fmt(f)),
      );
    } else {
      const version = this.lockfile!.workspaceVersions.get_2(pkgNameHash, ownHash3, ownEql2);
      if (version !== null) {
        packageVersion = printPackageVersion(
          resolutionBuf,
          resolutionSpill,
          formatted(f => version.fmt(stringBufPtr).fmt(f)),
        );
      } else {
        packageVersion = NOTHING;
      }
    }
    let x: [u64 | null, u64 | null, boolean];
    if (this.manager!.lockfile.patchedDependencies.count() === 0 && this.manager!.patchedDependenciesToRemove.count() === 0) {
      x = [null, null, false];
    } else {
      const nameAndVersion = pinned(new Buf());
      addAsUtf8(nameAndVersion, stringSlice(pkgName, stringBufPtr));
      nameAndVersion.push(64);
      addAsUtf8(nameAndVersion, packageVersion);
      const nameAndVersionHash = builderStringHash(nameAndVersion.bytes());
      const patchdep = this.lockfile!.patchedDependencies.get_2(nameAndVersionHash, ownHash3, ownEql2);
      if (patchdep === null) {
        const toRemove = this.manager!.patchedDependenciesToRemove;
        x = [null, null, toRemove.containsAutoContext(nameAndVersionHash)];
      } else {
        const patchContentsHash = patchdep.patchfileHash();
        if (patchContentsHash === null) {
          if (logLevel !== LogLevel.Silent) {
            const p = forTerminal(nameAndVersion.bytes());
            const p2 = quote(stringSlice(patchdep.path, stringBufPtr));
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.r}${c.red}error${c.r}: failed to patch package ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r}: the hash of patch file ${displayed(p2)} was not calculated before install, this is a bug in Bun\n`,
            );
          }
          this.fail(isPendingPackageInstall, logLevel);
          return;
        }
        x = [patchContentsHash, nameAndVersionHash, false];
      }
    }
    const [patchContentsHash, patchNameAndVersionHash, removePatch] = x;
    const nodeModulesRef = newParentRef<Pinned<NodeModulesFolder>>(this.nodeModules);
    // assigned below
    const cacheDirPath = FileSystem.get().topLevelDir();
    const patch = patchContentsHash;
    const nodeModules = parentRefGet<Pinned<NodeModulesFolder>>(nodeModulesRef);
    const installer = pinned(
      new PackageInstall(
        /* cacheDir */ FD_INVALID,
        cacheDirPath,
        /* cacheDirSubpath */ ZSTR_EMPTY,
        destinationDirSubpath,
        /* packageName */ pkgName,
        packageVersion,
        patch,
        nodeModules,
        this.lockfile!,
      ),
    );
    if (
      resolution.tag === TAG_Npm ||
      resolution.tag === TAG_Git ||
      resolution.tag === TAG_Github ||
      resolution.tag === TAG_LocalTarball ||
      resolution.tag === TAG_RemoteTarball
    ) {
      const buf = this.folderPathBuf;
      const manager = this.manager!;
      const len = zStrLen(
        resolution.tag === TAG_Npm
          ? cachedNpmPackageFolderName(manager, buf, stringSlice(pkgName, stringBufPtr), resolution.npm().version, patchContentsHash)
          : resolution.tag === TAG_Git
            ? cachedGitFolderName(manager, buf, resolution.git(), patchContentsHash)
            : resolution.tag === TAG_Github
              ? cachedGithubFolderName(manager, buf, resolution.github(), patchContentsHash)
              : cachedTarballFolderName(manager, buf, this.metas[packageId].integrity, resolution, patchContentsHash),
      );
      if (len > 0) installer.cacheDirSubpath = zStrFromBuf(this.folderPathBuf, len);
      const cache = packageManagerGetCacheDirectory(this.manager!);
      installer.cacheDir = cache.handle.fd;
      installer.cacheDirPath = zBoxAsZstr(cache.path);
    } else if (resolution.tag === TAG_Folder || resolution.tag === TAG_Workspace) {
      const isWorkspace = resolution.tag === TAG_Workspace;
      const folderStr = isWorkspace ? resolution.workspace() : resolution.folder();
      const folder = stringSlice(folderStr, stringBufPtr);
      // transitive folder dependencies are not hoisted
      const isTransitive = !isWorkspace && !this.lockfile!.isWorkspaceTreeId(this.nodeModules.treeId);
      if (folder.length >= 4096) {
        if (logLevel !== LogLevel.Silent) {
          outputErr("ENAMETOOLONG", "folder path for package <b>{}<r> is too long", [asUtf8(stringSlice(pkgName, stringBufPtr))]);
        }
        this.fail(isPendingPackageInstall, logLevel);
        return;
      }
      const isInsidePackage = isTransitive && !this.lockfile!.isTrustedFolderDependency(dependencyId);
      if (!isWorkspace && (isInsidePackage ? binTargetEscapesPackageDir(folder) : isWholeFileSystem(folder))) {
        if (logLevel !== LogLevel.Silent) {
          const all = stringSlice(pkgName, stringBufPtr);
          const p = folder;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}: refusing to install dependency ${c.b}${asUtf8(all)}${c.r} with unsafe folder path "${formatted(f => escapeControlCharsFmt_BStr(p, f))}"\n`,
          );
        }
        this.fail(isPendingPackageInstall, logLevel);
        return;
      }
      // Handle when a package depends on itself: "mineflayer": "file:."
      if (!isTransitive && (folder.length === 0 || (folder.length === 1 && folder[0] === ch(".")))) {
        installer.cacheDirSubpath = zStrFromSliceWithNul(letters(".\u0000"));
      } else {
        const len = zStrLen(unfailing(() => folderIn(this.folderPathBuf, NOTHING, folder), ThrownNameTooLong));
        installer.cacheDirSubpath = zStrFromBuf(this.folderPathBuf, len);
      }
      // cache_dir might not be created yet (if it's in node_modules)
      installer.cacheDir = fdCwd();
    } else if (resolution.tag === TAG_Root) {
      installer.cacheDirSubpath = zStrFromSliceWithNul(letters(".\u0000"));
      installer.cacheDir = fdCwd();
    } else if (resolution.tag === TAG_Symlink) {
      const folderStr = resolution.symlink();
      const folder = stringSlice(folderStr, stringBufPtr);
      const isPath = isLinkPath(folder);
      // Rows loaded from bun.lock skip the resolver's check.
      if (isPath && !this.lockfile!.isTrustedFolderPackage(packageId)) {
        if (logLevel !== LogLevel.Silent) {
          const all = stringSlice(pkgName, stringBufPtr);
          const p = folder;
          const p3 = LINK_PATH_RULE as string;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}: refusing to link dependency ${c.b}${asUtf8(all)}${c.r} to "${formatted(f => escapeControlCharsFmt_BStr(p, f))}": ${p3}\n`,
          );
        }
        this.fail(isPendingPackageInstall, logLevel);
        return;
      }
      if (folder.length === 0 || (folder.length === 1 && folder[0] === ch("."))) {
        installer.cacheDirSubpath = zStrFromSliceWithNul(letters(".\u0000"));
        installer.cacheDir = fdCwd();
      } else {
        // A path is relative to the project. A name is relative to the global link
        // directory.
        let directory: i32;
        let globalLinkDir2: Bytes;
        if (isPath) {
          directory = fdCwd();
          globalLinkDir2 = NOTHING;
        } else {
          directory = globalLinkDir(this.manager!);
          globalLinkDir2 = globalLinkDirPath(this.manager!);
        }
        let result: Bytes | ThrownNameTooLong;
        try {
          result = folderIn(this.folderPathBuf, globalLinkDir2, folder);
        } catch (e) {
          if (!(e instanceof ThrownNameTooLong)) throw e;
          result = e;
        }
        if (!!(result instanceof ThrownNameTooLong)) {
          if ((logLevel as LogLevel) !== LogLevel.Silent) {
            outputErr("ENAMETOOLONG", "link path for package <b>{}<r> is too long", [asUtf8(stringSlice(pkgName, stringBufPtr))]);
          }
          this.fail(isPendingPackageInstall, logLevel);
          return;
        }
        const path = result as Bytes;
        const len = zStrLen(path);
        installer.cacheDirSubpath = zStrFromBuf(this.folderPathBuf, len);
        installer.cacheDir = directory;
      }
    } else {
      this.incrementTreeInstallCount(isPendingPackageInstall, logLevel);
      return;
    }
    const tree = this.trees[this.nodeModules.treeId];
    const { insideReplacedFolder, outlivedRoot } = tree;
    const verifying = needsVerify && !this.skipVerifyInstalledVersionNumber;
    const needsInstall =
      !verifying ||
      removePatch ||
      insideReplacedFolder ||
      !verify(
        installer,
        resolution,
        this.metas[packageId].integrity,
        skipsVerify(this.manager!, resolution.tag),
        this.rootNodeModulesFolder,
      );
    this.summary.skipped = (this.summary.skipped + bitOf(!needsInstall)) >>> 0;
    if (!needsInstall && logLevelShowProgress(logLevel)) this.manager!.progress.completeOne(NodeId.Install);
    // `installFromLink` only re-points one symlink. Everything else replaces the folder.
    if (
      verifying &&
      needsInstall &&
      !insideReplacedFolder &&
      !((resolution.tag as u8) === TAG_Symlink || (resolution.tag as u8) === TAG_Workspace || (resolution.tag as u8) === TAG_Root)
    )
      this.trees[this.nodeModules.treeId].replaced.push(dependencyId);
    if (needsInstall) {
      if (tagCanEnqueueInstallTask(resolution.tag) && installer.packageMissingFromCache(this.manager!, packageId, resolution.tag)) {
        // Re-enqueueing would dedupe against the finished download and never call back.
        if (!needsVerify) {
          if ((logLevel as LogLevel) !== LogLevel.Silent) {
            const p = stringSlice(alias, stringBufPtr);
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.r}${c.red}error${c.r}: failed to install ${c.b}${asUtf8(p)}${c.r}: the downloaded package was not found in the cache\n`,
            );
          }
          this.fail(isPendingPackageInstall, logLevel);
          return;
        }
        const context: TaskCallbackContext = {
          kind: TaskCallbackContextKind.DependencyInstallContext,
          value: new DependencyInstallContext(this.nodeModules.treeId, this.nodeModules.path.clone(), dependencyId),
        };
        const result = failureOf(
          () => enqueueInstallTask(this.manager!, dependencyId, packageId, context, patchNameAndVersionHash),
          ThrownForTarballError,
        );
        if (!!(result instanceof ThrownForTarballError)) {
          if (result instanceof ThrownForTarballError && result.error === ForTarballError.OutOfMemory) unreachable();
          if (result instanceof ThrownForTarballError && result.error === ForTarballError.InvalidURL) {
            this.fail(isPendingPackageInstall, logLevel);
          } else {
            // Reported by whoever saw the download fail, or by `reportOfflineMisses`.
            if (this.manager!.options.offline === OfflineMode.Offline) {
              this.summary.offlineMisses.push(packageId);
            } else {
              const required = isPackageRequired(this.manager!, dependencyId, packageId);
              this.summary.fail = (this.summary.fail + bitOf(required)) >>> 0;
            }
            this.incrementTreeInstallCount(isPendingPackageInstall, logLevel);
          }
        }
        return;
      }
      // above checks if unpatched package is in cache, if not null apply patch in temp directory, copy
      // into cache, then install into node_modules
      const patchContentsHash = installer.patch;
      if (patchContentsHash !== null) {
        if (installer.patchedPackageMissingFromCache(this.manager!, packageId)) {
          const task = PatchTask.newApplyPatchHash(this.manager!, packageId, patchContentsHash, patchNameAndVersionHash!);
          const callback = task.callback;
          if (callback.kind === CallbackKind.Apply) {
            const apply = callback.value;
            const next = new InstallContext(dependencyId, this.nodeModules.treeId, this.nodeModules.path.clone());
            const old = apply.installContext;
            if (old !== null) old.become(next);
            else apply.installContext = next;
          }
          enqueuePatchTask(this.manager!, task);
          return;
        }
      }
      if (
        !isPendingPackageInstall &&
        !PackageInstaller.canInstallPackageForTree(this.completedTrees, this.lockfile!.buffers.trees.all(), this.nodeModules.treeId)
      ) {
        this.trees[this.nodeModules.treeId].pendingInstalls.push(
          new DependencyInstallContext(this.nodeModules.treeId, this.nodeModules.path.clone(), dependencyId),
        );
        this.pendingInstallCount++;
        return;
      }
      // creating this directory now, right before installing package
      let result: Fd | ThrownInstallErrorError;
      {
        const ref = new Ref<Pinned<DeferredLinks> | null>(this.deferred);
        const ref2 = new Ref<Pinned<TreeDir> | null>(this.treeDir);
        const openTreeDir = PackageInstaller.openTreeDir(
          this.lockfile!,
          ref,
          ref2,
          this.nodeModules,
          this.rootNodeModulesFolder,
          stringSlice(alias, stringBufPtr),
        );
        this.deferred = ref.value;
        this.treeDir = ref2.value;
        result = openTreeDir;
      }
      if (result instanceof ThrownInstallErrorError) {
        const err = result.error;
        if ((logLevel as LogLevel) !== LogLevel.Silent) {
          outputErr(errorErrNameName(err), "Failed to open node_modules folder for <r><red>{}<r> in {}", [
            asUtf8(stringSlice(pkgName, stringBufPtr)),
            displayed(fmtPath(this.nodeModules.path.bytes(), PathFormatOptions.default())),
          ]);
        }
        this.fail(isPendingPackageInstall, logLevel);
        return;
      }
      const fd = result as i32;
      const destinationDir = borrow(fd);
      const skipDelete = this.skipDelete && !outlivedRoot;
      let installResult: InstallResult;
      if (resolution.tag === TAG_Symlink || resolution.tag === TAG_Workspace) {
        installResult = installer.installFromLink(skipDelete, destinationDir, new ToTotalTasksOfPackageManager(this.manager!));
      } else {
        block2: {
          if (this.stagingLock === null) this.stagingLock = StagingLock.acquire();
          const staging = this.stagingLock.mode;
          // This is a transitive folder dependency. It is not hoisted.
          //
          // A transitive `Resolution.Folder` declared by a local `file:` package
          // is relative to the top-level dir (`Package.parse` normalized it), so
          // install it from `installer.cacheDir` (the cwd, set in the switch above).
          // The same holds for a path from a root `overrides`/`resolutions` rule.
          if (
            resolution.tag === TAG_Root ||
            (resolution.tag === TAG_Folder && !this.lockfile!.isWorkspaceTreeId(this.nodeModules.treeId))
          ) {
            if (
              resolution.tag === TAG_Folder &&
              (this.lockfile!.isFolderTreeId(this.nodeModules.treeId) || this.lockfile!.isOverriddenDependency(dependencyId))
            ) {
              installResult = installer.install(
                staging,
                skipDelete,
                destinationDir,
                installer.getInstallMethod(),
                resolution.tag,
                new ToTotalTasksOfPackageManager(this.manager!),
              );
              break block2;
            }
            // One declared by an npm manifest (`Package.fromNpm`) is verbatim,
            // i.e. relative to the declaring package, which installs at
            // `dirname(node_modules.path)` because transitive folders never hoist.
            const dirName = dirname(installer.nodeModules.path.bytes()) ?? installer.nodeModules.path.bytes();
            const d = caught(() => this.rootNodeModulesFolder.openDir(dirName, new OpenDirOptions(false)), ThrownSysErrorError);
            if (d instanceof ThrownSysErrorError) {
              const err = d.error;
              installResult = installResultFail(errorFromSysErrorError(err), Step.OpeningCacheDir);
              break block2;
            }
            using ownedCacheDir2: Pinned<Dir> = d;
            installer.cacheDir = d.fd;
            installer.cacheDirPath = dirName;
            let f: InstallResult;
            if (resolution.tag === TAG_Root) {
              f = installer.installFromLink(skipDelete, destinationDir, new ToTotalTasksOfPackageManager(this.manager!));
            } else if (!isText(installer.cacheDirSubpath, ".")) {
              // A folder that a package ships inside itself is linked from where it
              // is.
              let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
              try {
                genericPath = GenericPath.resolve([dirName, installer.cacheDirSubpath]).checkLen();
              } catch (e) {
                if (!(e instanceof ThrownNameTooLong)) throw e;
                genericPath = e;
              }
              if (!(genericPath instanceof ThrownNameTooLong)) {
                const room = pinned(
                  new PackageInstall(
                    /* cacheDir */ fdCwd(),
                    installer.cacheDirPath,
                    /* cacheDirSubpath */ genericPath.asSlice(),
                    installer.destinationDirSubpath,
                    installer.packageName,
                    installer.packageVersion,
                    installer.patch,
                    installer.nodeModules,
                    installer.lockfile,
                  ),
                );
                f = room.installFromLink(false, destinationDir, new ToTotalTasksOfPackageManager(this.manager!));
              } else {
                f = installResultFail(errorFrom_391(), Step.OpeningCacheDir);
              }
            } else {
              f = installer.install(
                staging,
                skipDelete,
                destinationDir,
                installer.getInstallMethod(),
                resolution.tag,
                new ToTotalTasksOfPackageManager(this.manager!),
              );
            }
            // npm packages can declare `file:` paths missing from the published
            // tarball (e.g. excluded by `files`); nothing to link is not a failure.
            if (f.kind === InstallResultKind.Failure) {
              const err2 = f.value.err;
              if ((err2.kind === ErrorKind.Sys && err2.value === SystemErrno.ENOENT) || err2.kind === ErrorKind.FileNotFound) {
                installResult = { kind: InstallResultKind.Success };
                break block2;
              }
            }
            installResult = f;
            break block2;
          }
          const copy_ =
            this.copyTrees.isSetAllowOutOfBound(this.nodeModules.treeId, false) ||
            (PackageInstall.supportedMethod() === Method.Symlink &&
              resolution.canEnqueueInstallTask() &&
              !nodeCanImportFrom(zBoxAsZstr(packageManagerGetCacheDirectory(this.manager!).path)));
          if (canDeferLink ?? this.canDeferLink(stringSlice(alias, stringBufPtr), stringSlice(pkgName, stringBufPtr), packageId)) {
            deferLink(
              this,
              new LinkJob(
                this.nodeModules.treeId,
                dependencyId,
                /* treeDir */ fd,
                packageManagerGetCacheDirectory(this.manager!),
                zStrToZbox(installer.cacheDirSubpath),
                /* destinationDirSubpath */ zBoxFromBytes(stringSlice(alias, stringBufPtr)),
                copy_,
                skipDelete,
                fastRandom(),
                resolution.tag,
                /* result */ null,
              ),
            );
            return;
          }
          const method = copy_ ? Method.Copyfile : installer.getInstallMethod();
          installResult = installer.install(
            staging,
            skipDelete,
            destinationDir,
            method,
            resolution.tag,
            new ToTotalTasksOfPackageManager(this.manager!),
          );
          break block2;
        }
      }
      // A folder that a published package ships inside itself is copied from that package's
      // directory, not from the cwd, so its symlinks are not recreated.
      const holds = resolution.tag === TAG_Folder && installResult.kind === InstallResultKind.Success;
      if (holds && installer.cacheDir === fdCwd() && this.lockfile!.isTrustedFolderDependency(dependencyId)) {
        const result = caught(() => destinationDir.openAt(installer.destinationDirSubpath), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          using dest = result;
          for (const text of layFolderLinks(installer.cacheDirSubpath, dest).all()) {
            logMut(this.manager!).addWarningFmt(
              null,
              LOC_EMPTY,
              formatted(f => escapeControlCharsFmt_BStr(text, f)),
            );
          }
        }
      }
      this.finishInstall(dependencyId, packageId, logLevel, pkgName, resolution, isPendingPackageInstall, fd, installResult);
      return;
    }
    if (this.manager!.options.offline === OfflineMode.Offline) this.summary.offlineMisses.inPlace.push(packageId);
    if (this.bins[packageId].tag !== BinTag.None) {
      this.trees[this.nodeModules.treeId].binaries.add(dependencyId);
      resultUnwrapOrOom_UnitAllocError(true);
    }
    const dep = this.lockfile!.buffers.dependencies.room[dependencyId];
    const resolutionTrustedName = resolution.trustedName<[SemverStringString, u32]>(
      [alias, int(dep.nameHash & 0xffffffffn)],
      [pkgName, int(pkgNameHash & 0xffffffffn)],
    );
    const [trustedName, trustedNameHash] = resolutionTrustedName;
    const isTrustedThroughUpdateRequest = this.trustedDependenciesFromUpdateRequests.containsU32(packageId);
    const isTrusted2 =
      isTrustedThroughUpdateRequest ||
      isSomeAnd(
        this.manager!.summary.addedTrustedDependencies.getArrayIdentityContext(trustedNameHash),
        arrayIdentityContext =>
          isSame(arrayIdentityContext, stringSlice(trustedName, stringBufPtr)) &&
          this.lockfile!.hasTrustedDependency(
            this.manager!.options,
            stringSlice(alias, stringBufPtr),
            stringSlice(pkgName, stringBufPtr),
            resolution,
          ),
      );
    if (resolution.tag !== TAG_Root && isTrusted2)
      this.enqueueLifecycleScriptsForTrusted(logLevel, dependencyId, packageId, pkgName, resolution, isTrustedThroughUpdateRequest);
    this.incrementTreeInstallCount(isPendingPackageInstall, logLevel);
  }

  /** What follows the files of a package in the current tree. */
  finishInstall(
    this: Pinned<PackageInstaller>,
    dependencyId: u32,
    packageId: u32,
    logLevel: LogLevel,
    pkgName: SemverStringString,
    resolution: Pinned<ResolutionType<u64>>,
    isPendingPackageInstall: boolean,
    destinationFd: Fd,
    installResult: InstallResult,
  ): void {
    const stringBufPtr = this.lockfile!.buffers.stringBytes.bytes();
    const alias = this.lockfile!.buffers.dependencies.room[dependencyId].name;
    if (installResult.kind === InstallResultKind.Success) {
      const isDuplicate = this.successfullyInstalled.isSet(packageId);
      this.summary.success = (this.summary.success + bitOf(!isDuplicate)) >>> 0;
      this.successfullyInstalled.set(packageId);
      if (logLevelShowProgress(logLevel)) this.manager!.progress.completeOne(NodeId.Install);
      if (this.bins[packageId].tag !== BinTag.None) {
        this.trees[this.nodeModules.treeId].binaries.add(dependencyId);
        resultUnwrapOrOom_UnitAllocError(true);
      }
      const isTrustedThroughUpdateRequest = this.trustedDependenciesFromUpdateRequests.containsU32(packageId);
      const isTrusted =
        isTrustedThroughUpdateRequest ||
        this.lockfile!.hasTrustedDependency(
          this.manager!.options,
          stringSlice(alias, stringBufPtr),
          stringSlice(pkgName, stringBufPtr),
          resolution,
        );
      if (resolution.tag !== TAG_Root && (resolution.tag === TAG_Workspace || isTrusted))
        this.enqueueLifecycleScriptsForTrusted(logLevel, dependencyId, packageId, pkgName, resolution, isTrustedThroughUpdateRequest);
      // The root and workspaces are never blocked.
      if (!isTrusted && !(resolution.tag === TAG_Root || resolution.tag === TAG_Workspace) && this.metas[packageId].getHasInstallScript()) {
        // `hasInstallScript` is a false positive when binding.gyp is not published.
        const folderPath = caught(
          (): Pinned<GenericPath<Pinned<HeapBackend>>> => this.packagePath(stringSlice(alias, stringBufPtr)),
          ThrownNameTooLong,
        );
        let count: usize;
        if (!(folderPath instanceof ThrownNameTooLong)) {
          count = this.getInstalledPackageScriptsCount(
            stringSlice(alias, stringBufPtr),
            packageId,
            resolution.tag,
            folderPath.asSlice(),
            logLevel,
          );
        } else {
          count = 0;
        }
        if (count > 0) {
          if (logLevelIsVerbose(logLevel)) {
            const all = stringSlice(alias, stringBufPtr);
            const p = forTerminal(resolution.fmt(stringBufPtr, PathSep.Posix));
            printTo(
              Destination.Stderr,
              `Blocked ${count} scripts for: ${asUtf8(all)}@${formatted(f => escapeControlCharsFmt(p, f, redactedFmt))}\n`,
            );
          }
          const dependencies = this.lockfile!.buffers.dependencies.all();
          const nameHash = dependencies[dependencyId].nameHash;
          const entry = resultUnwrapOrOom<Pinned<GetOrPutResult<u32, usize, Aim<u32>, Aim<usize>>>>(
            this.summary.packagesWithBlockedScripts.getOrPutUsize(int(nameHash & 0xffffffffn)),
          );
          if (!entry.foundExisting) aim<usize>(entry.valuePtr, 0);
          const to = entry.valuePtr;
          aim<usize>(to, aimed<usize>(to) + count);
        }
      }
      this.incrementTreeInstallCount(isPendingPackageInstall, logLevel);
      return;
    }
    const cause = installResult.value;
    const name = this.names[packageId];
    const name2 = stringSlice(name, stringBufPtr);
    if (cause.err.kind === ErrorKind.DanglingSymlink) {
      const p = errorName(cause.err);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}: ${c.b}${p}${c.r} "link:${asUtf8(name2)}" not found (try running 'bun link' in the intended package's folder)${c.r}\n`,
      );
    } else if (resolution.tag === TAG_Folder && cause.isPackageMissingFromCache()) {
      const p = stringSlice(resolution.folder(), stringBufPtr);
      const p2 = stringSlice(alias, stringBufPtr);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}: Could not find folder "file:${formatted(f => escapeControlCharsFmt_BStr(p, f))}" for dependency "${asUtf8(p2)}"\n`,
      );
    } else {
      const causeErr = cause.err as InstallErrorError;
      if ((causeErr.kind === ErrorKind.Sys && causeErr.value === SystemErrno.EACCES) || causeErr.kind === ErrorKind.AccessDenied) {
        // If `node_modules` itself isn't writable, every package fails, so exit early.
        // This is only checked once.
        if (!NODE_MODULES_IS_OK[0]) {
          const stat = caught(() => fstat(destinationFd), ThrownSysErrorError);
          if (stat instanceof ThrownSysErrorError) {
            outputErr("EACCES", "Permission denied while installing <b>{}<r>", [asUtf8(name2)]);
            exit(1);
          }
          // `stMode` is u16 on FreeBSD, u32 elsewhere; widen.
          const stMode = stat.stMode;
          const isWritable =
            stat.stUid === getuid() ? (stMode & IWUSR) > 0 : stat.stGid === getgid() ? (stMode & IWGRP) > 0 : (stMode & IWOTH) > 0;
          if (!isWritable) {
            errTag("EACCES", "Permission denied while writing packages into node_modules.");
            exit(1);
          }
          NODE_MODULES_IS_OK[0] = true;
        }
        outputErr("EACCES", "Permission denied while installing <b>{}<r>", [asUtf8(name2)]);
      } else {
        outputErr(errorErrNameName(cause.err), "failed {} for package <b>{}<r>", [asUtf8(stepName(cause.step)), asUtf8(name2)]);
      }
    }
    // A failed package still counts toward its tree. This comes last, because the work
    // it unblocks closes `destinationFd`.
    this.fail(isPendingPackageInstall, logLevel);
  }

  /**
   * `recordTrust` means `--trust` named the package, so its name is added to package.json and
   * the lockfile.
   */
  enqueueLifecycleScriptsForTrusted(
    this: Pinned<PackageInstaller>,
    logLevel: LogLevel,
    dependencyId: u32,
    packageId: u32,
    pkgName: SemverStringString,
    resolution: Pinned<ResolutionType<u64>>,
    recordTrust: boolean,
  ): void {
    if (this.lockfile!.isFolderInsideDeclarer(dependencyId)) return;
    const stringBufPtr = this.lockfile!.buffers.stringBytes.bytes();
    const dep = this.lockfile!.buffers.dependencies.room[dependencyId];
    const { name: alias, nameHash: aliasHash } = dep;
    const pkgNameHash = this.pkgNameHashes[packageId];
    const folderPath = caught(
      (): Pinned<GenericPath<Pinned<HeapBackend>>> => this.packagePath(stringSlice(alias, stringBufPtr)),
      ThrownNameTooLong,
    );
    if (folderPath instanceof ThrownNameTooLong) {
      const name = stringSlice(alias, stringBufPtr);
      this.onScriptsError(logLevel, "enqueue lifecycle", name, errorFrom_391());
      return;
    }
    if (
      this.manager!.postinstallOptimizer.shouldIgnoreLifecycleScripts(
        new PkgInfo(pkgNameHash, resolution.tag === TAG_Npm ? resolution.npm().version : null, stringBufPtr),
        multiArrayListItemsResolutions(this.lockfile!.packages)[packageId].get<u32>(this.lockfile!.buffers.resolutions.all()),
        multiArrayListItemsMeta(this.lockfile!.packages),
        this.manager!.options.cpu,
        this.manager!.options.os,
        this.manager!.options.libc,
      )
    ) {
      if (verboseInstall()) {
        const p = stringSlice(pkgName, stringBufPtr);
        printTintedTo(Destination.Stderr, c => `${c.d}[Lifecycle Scripts]${c.r} ignoring ${asUtf8(p)} lifecycle scripts\n`);
      }
      return;
    }
    if (
      this.enqueueLifecycleScripts(stringSlice(alias, stringBufPtr), logLevel, folderPath.asSlice(), dependencyId, packageId, resolution) &&
      recordTrust
    ) {
      const resolutionTrustedName = resolution.trustedName<[SemverStringString, u32]>(
        [alias, int(aliasHash & 0xffffffffn)],
        [pkgName, int(pkgNameHash & 0xffffffffn)],
      );
      const [trustedName, trustedNameHash] = resolutionTrustedName;
      const trustedName2 = stringSlice(trustedName, stringBufPtr);
      this.manager!.trustedDepsToAddToPackageJson.push(kept(trustedName2));
      if (this.lockfile!.trustedDependencies === null)
        this.lockfile!.trustedDependencies = ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(
          ArrayIdentityContext,
        );
      this.lockfile!.trustedDependencies.putU32(trustedNameHash, kept(trustedName2), ownHash3, ownEql2);
      resultUnwrapOrOom_UnitAllocError(true);
    }
  }

  /** returns true if scripts are enqueued */
  enqueueLifecycleScripts(
    this: Pinned<PackageInstaller>,
    folderName: Bytes,
    logLevel: LogLevel,
    packagePath: Bytes,
    dependencyId: u32,
    packageId: u32,
    resolution: Pinned<ResolutionType<u64>>,
  ): boolean {
    const scripts: Gc<Ref<Scripts>> = new Ref<Scripts>(multiArrayListItemsScripts(this.lockfile!.packages)[packageId]);
    // Only a workspace gets here without being trusted.
    const trusted =
      resolution.tag !== TAG_Workspace || this.lockfile!.hasTrustedDependency(this.manager!.options, folderName, folderName, resolution);
    const log = logMut(this.manager!);
    const scriptsList = scriptsGetList(new ToRef<Scripts>(scripts), log, packagePath, folderName, resolution, trusted);
    if (!(!(scriptsList instanceof ThrownInstallErrorError) && scriptsList !== null)) {
      if (!(scriptsList instanceof ThrownInstallErrorError) && scriptsList === null) return false;
      if (!(scriptsList instanceof ThrownInstallErrorError)) unreachable();
      const err = scriptsList.error;
      this.onScriptsError(logLevel, "enqueue lifecycle", folderName, err);
      return false;
    }
    if ((this.manager!.options.do_ & DO_RUN_SCRIPTS) !== DO_RUN_SCRIPTS) return false;
    const m = this.manager!;
    m.totalScripts += scriptsList.total;
    const scriptsNode = m.scriptsNode;
    if (scriptsNode !== null) {
      setNodeName(m, scriptsNode, scriptsList.packageName, bytesNear(PROGRESS_STRINGS_SCRIPT_EMOJI));
      const node = m.progress.node(scriptsNode);
      node.estimatedTotalItems += scriptsList.total;
    }
    const optional = !isPackageRequired(this.manager!, dependencyId, packageId);
    if (this.bins[packageId].tag !== BinTag.None) this.trees[this.nodeModules.treeId].binsAfterScripts.push(dependencyId);
    this.unfinishedScripts.it.value.push([this.nodeModules.treeId, kept(scriptsList.packageName)]);
    this.pendingLifecycleScripts.push(new PendingLifecycleScript(scriptsList.moved(), dependencyId, this.nodeModules.treeId, optional));
    return true;
  }

  installPackage(this: Pinned<PackageInstaller>, depId: u32, logLevel: LogLevel): void {
    "use inline";
    const packageId = this.lockfile!.buffers.resolutions.room[depId];
    const name = this.names[packageId];
    const resolutions = this.resolutions;
    this.installPackageWithNameAndResolution(depId, packageId, logLevel, name, resolutions[packageId], true, false);
  }
}

export class NodeModulesFolder implements Value {
  constructor(
    public treeId: u32,
    readonly path: Inline<Pinned<Buf>>,
  ) {}

  moved(): NodeModulesFolder {
    return new NodeModulesFolder(this.treeId, this.path.moved());
  }

  swapWith(this: Pinned<NodeModulesFolder>, other: Pinned<NodeModulesFolder>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<NodeModulesFolder>, other: NodeModulesFolder): void {
    this.treeId = other.treeId;
    this.path.become(other.path);
  }

  static default(): NodeModulesFolder {
    return new NodeModulesFolder(0, new Buf());
  }

  /** `fromRoot` is the path of a tree. */
  setPath(this: Pinned<NodeModulesFolder>, fromRoot: Bytes): void {
    const path = pinned(GenericPath.fromTopLevelDir());
    path.pushTrailingSepHeapBackend();
    path.extendFromSlice(fromRoot);
    this.path.length = 0;
    this.path.add(path.asSlice());
  }

  /**
   * Returns the path of `filePath` in this folder, relative to the root `node_modules`, so a
   * syscall on that directory's fd does not walk the directories above it.
   */
  pathFromRoot(this: Pinned<NodeModulesFolder>, filePath: Bytes): GenericPath<Pinned<HeapBackend>> {
    const path = bunPathsStripPrefix(this.path.bytes(), FileSystem.get().topLevelDir());
    const bytes = path !== null ? bunPathsStripPrefix(path, letters("node_modules")) : null;
    const folder = bytes ?? this.path.bytes();
    // Windows needs `..` resolved. Elsewhere skip it: a warm install calls this for every package.
    return GenericPath.fromParts([folder, filePath]);
  }

  directoryExistsAt(this: Pinned<NodeModulesFolder>, rootNodeModulesDir: Pinned<Dir>, filePath: Bytes): boolean {
    if (zStrLen(filePath) + this.path.length * 2 < MAX_PATH_BYTES) {
      const path = pinned(this.pathFromRoot(filePath));
      try {
        return directoryExistsAt_Dir(rootNodeModulesDir, path.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return false;
      }
    }
    const d = this.openDir(rootNodeModulesDir);
    if (d instanceof ThrownInstallErrorError) return false;
    using dir2: Pinned<Dir> = d;
    try {
      return directoryExistsAt_Dir(d, filePath);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return false;
    }
  }

  /** Follows links. */
  stat(this: Pinned<NodeModulesFolder>, rootNodeModulesDir: Pinned<Dir>, filePath: Bytes): Pinned<Stat> | null {
    if (zStrLen(filePath) + this.path.length * 2 < MAX_PATH_BYTES) {
      try {
        const self = pinned(this.pathFromRoot(filePath));
        return fstatat_Dir(rootNodeModulesDir, self.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return null;
      }
    }
    const openDir = this.openDir(rootNodeModulesDir);
    const dir = openDir instanceof ThrownInstallErrorError ? null : openDir;
    if (dir === null) return null;
    try {
      return orNull(() => fstatat_Dir(dir, filePath), ThrownSysErrorError);
    } finally {
      dir.drop();
    }
  }

  readSmallFile(
    this: Pinned<NodeModulesFolder>,
    rootNodeModulesDir: Pinned<Dir>,
    filePath: Bytes,
  ): ReadToEndResult | ThrownInstallErrorError {
    const file = this.openFile(rootNodeModulesDir, filePath);
    if (file instanceof ThrownInstallErrorError) return file;
    try {
      const bytes = caught((): Pinned<Buf> => file.readToEndSmall(), ThrownSysErrorError);
      if (!(bytes instanceof ThrownSysErrorError)) return new ReadToEndResult(bytes);
      return new ReadToEndResult(new Buf());
    } finally {
      file.drop();
    }
  }

  openFile(this: Pinned<NodeModulesFolder>, rootNodeModulesDir: Pinned<Dir>, filePath: Bytes): Pinned<File> | ThrownInstallErrorError {
    if (this.path.length + zStrLen(filePath) * 2 < MAX_PATH_BYTES) {
      // If we do not run the risk of ENAMETOOLONG, then let's just avoid opening the extra directories altogether.
      const path = pinned(this.pathFromRoot(filePath));
      const file = caught(() => rootNodeModulesDir.openFile(path.asSlice(), RDONLY, 0), ThrownSysErrorError);
      if (file instanceof ThrownSysErrorError) {
        const e = file.error;
        const errno = e.getErrno();
        if (!(
          errno === SystemErrno.EPERM ||
          errno === SystemErrno.EACCES ||
          errno === SystemErrno.EINVAL ||
          errno === SystemErrno.ENAMETOOLONG
        )) {
          // Just incase we're wrong, let's try the fallback
          // Use fallback
          return new ThrownInstallErrorError(errorFromSystemErrno(e.toZigErr()));
        }
      } else {
        return file;
      }
    }
    const dir = this.openDir(rootNodeModulesDir);
    if (dir instanceof ThrownInstallErrorError) return dir;
    try {
      const res2 = caught(() => dir.openFile(filePath, RDONLY, 0), ThrownSysErrorError);
      const res = res2;
      let result3Lives = true;
      try {
        try {
          result3Lives = false;
          if (res2 instanceof ThrownSysErrorError) throw res2;
          return res2;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSystemErrno(e.error.toZigErr()));
        }
      } finally {
        if (result3Lives) {
          if (!(res instanceof ThrownSysErrorError)) res.drop();
        }
      }
    } finally {
      dir.drop();
    }
    unreachable();
  }

  openDir(this: Pinned<NodeModulesFolder>, root: Pinned<Dir>): Pinned<Dir> | ThrownInstallErrorError {
    try {
      return root.openAtWith(this.path.bytes(), 0);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSystemErrno(e.error.toZigErr()));
    }
  }

  makeAndOpenDir(this: Pinned<NodeModulesFolder>, root: Pinned<Dir>, lockfile: Lockfile): Pinned<Dir> | ThrownInstallErrorError {
    if (lockfile.isImporterTreeId(this.treeId)) {
      try {
        return root.makeOpenPath(this.path.bytes(), OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
    }
    const path = pinned(GenericPath.fromU8(this.path.bytes()));
    try {
      return makeOpenRealDir(root, path.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
  }
}

export class TreeDir implements Value {
  constructor(
    readonly treeId: u32,
    readonly dir: Inline<Pinned<Dir>>,
    /** The last `@scope` in it that was seen to be no link. */
    readonly scope: Inline<Pinned<Buf>>,
  ) {}
}

/**
 * Packages whose files the thread pool links in the background. The main thread finishes
 * installing them afterwards.
 */
export class DeferredLinks implements Value {
  constructor(
    readonly jobs: Inline<Pinned<Records<LinkJob>>>,
    /**
     * Work that came up after the given number of `jobs` and has to wait for them, so that
     * everything still happens in order.
     */
    readonly events: Inline<Pinned<Vec<[usize, DeferredEvent]>>>,
    /** The directories that the jobs link into. */
    readonly treeDirs: Inline<Pinned<Vec<Pinned<TreeDir>>>>,
    /** Trees that may share a directory with another tree. Only the main thread writes to those. */
    readonly sharedTrees: Inline<Pinned<DynamicBitSet>>,
  ) {}

  static init(lockfile: Lockfile): DeferredLinks {
    const trees = lockfile.buffers.trees.all();
    const dependencies = lockfile.buffers.dependencies.all();
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const resolutions = multiArrayListItemsResolution(lockfile.packages);
    const seen = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(resolutions.length));
    const seenTwice = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(resolutions.length));
    // The root's is tree 0.
    if (resolutions.length !== 0) seen.set(0);
    for (const tree of trees) {
      const f = (tree: Pinned<Tree>): usize | null => {
        // The package whose `node_modules` a tree is, if its folder can be a link to it.
        const at = tree.dependencyId;
        if (at >= lockfile.buffers.resolutions.length) return null;
        const packageId = lockfile.buffers.resolutions.room[at];
        if (packageId >= resolutions.length) return null;
        const resolution = resolutions[packageId];
        return !tagCanEnqueueInstallTask(resolution.tag) ? packageId : null;
      };
      const packageId = f(tree);
      if (packageId === null) continue;
      if (seen.isSet(packageId)) seenTwice.set(packageId);
      seen.set(packageId);
    }
    // A parent tree comes before its children.
    const sharedTrees = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(trees.length));
    for (const tree of trees) {
      let holds: boolean =
        tree.parent !== INVALID_ID && (sharedTrees.isSet(tree.parent) || mayFold(tree.folderName(dependencies, stringBuf)));
      if (!holds) {
        const f = (tree: Pinned<Tree>): usize | null => {
          const at = tree.dependencyId;
          if (at >= lockfile.buffers.resolutions.length) return null;
          const packageId = lockfile.buffers.resolutions.room[at];
          if (packageId >= resolutions.length) return null;
          const resolution = resolutions[packageId];
          return !tagCanEnqueueInstallTask(resolution.tag) ? packageId : null;
        };
        const treeF = f(tree);
        holds = treeF !== null && seenTwice.isSet(treeF);
      }
      if (holds) sharedTrees.set(tree.id);
    }
    return new DeferredLinks(
      /* jobs */ new Records<LinkJob>(),
      /* events */ new Vec<[usize, DeferredEvent]>(),
      new Vec<Pinned<TreeDir>>(),
      sharedTrees.moved(),
    );
  }
}

export const enum DeferredEventKind {
  /** A package of this tree is done. */
  Count,
  /** A package that the main thread installs. */
  Install,
}
export type DeferredEvent =
  | { readonly kind: DeferredEventKind.Count; readonly value: u32 }
  | { readonly kind: DeferredEventKind.Install; readonly treeId: u32; readonly dependencyId: u32; readonly needsVerify: boolean };

/** Returns true if `name` could collide with another entry's name on a case-insensitive volume. */
export function mayFold(name: Bytes): boolean {
  "use inline";
  return name.some(x => isAsciiUpper(x) || !isAsciiCode(x));
}

/** Each is an open directory. */
const DEFERRED_LINKS_MAX_TREES: usize = 64;

/** The point in the install at which a tree's bins are linked. */
const enum BinPass {
  /**
   * The tree just finished installing. A bin that points into a tree that has not finished yet
   * is queued again for `Remaining`.
   */
  TreeDone,
  Remaining,
  /** Lifecycle scripts have run. Names that already exist in `.bin` are not replaced. */
  AfterScripts,
}

export class TreeContext implements Value {
  constructor(
    /**
     * Each tree (other than the root tree) can accumulate packages it cannot install until
     * each parent tree has installed their packages. We keep arrays of these pending
     * packages for each tree, and drain them when a tree is completed (each of it's immediate
     * dependencies are installed).
     *
     * Trees are drained breadth first because if the current tree is completed from
     * the remaining pending installs, then any child tree has a higher chance of
     * being able to install it's dependencies
     */
    readonly pendingInstalls: Inline<Pinned<Vec<DependencyInstallContext>>>,
    readonly binaries: Inline<Pinned<PriorityQueue>>,
    /**
     * Dependencies that have a bin and run lifecycle scripts, which may create the bin's file.
     * A dependency is removed from the list once its bins are linked with no file missing.
     */
    readonly binsAfterScripts: Inline<Pinned<Vec<u32>>>,
    /** Number of installed dependencies. Could be successful or failure. */
    public installCount: usize,
    /** Dependencies whose folder in this tree is replaced by this install. */
    readonly replaced: Inline<Pinned<Vec<u32>>>,
    /**
     * This tree is inside an ancestor's `replaced` folder. Everything on disk here is about to be
     * deleted, so no package is skipped.
     */
    public insideReplacedFolder: boolean,
    /** See `PackageInstaller.setOutlivedRoot`. */
    public outlivedRoot: boolean,
  ) {}

  moved(): TreeContext {
    return new TreeContext(
      this.pendingInstalls.moved(),
      this.binaries.moved(),
      this.binsAfterScripts.moved(),
      this.installCount,
      this.replaced.moved(),
      this.insideReplacedFolder,
      this.outlivedRoot,
    );
  }

  become(this: Pinned<TreeContext>, other: TreeContext): void {
    this.pendingInstalls.become(other.pendingInstalls);
    this.binaries.become(other.binaries);
    this.binsAfterScripts.become(other.binsAfterScripts);
    this.installCount = other.installCount;
    this.replaced.become(other.replaced);
    this.insideReplacedFolder = other.insideReplacedFolder;
    this.outlivedRoot = other.outlivedRoot;
  }
}

/**
 * Finds the tree whose `node_modules` contains `targetPkgId`, walked in
 * Node resolution order from `<start_tree>/<alias>/`: the child tree at
 * `<start_tree>/<alias>/node_modules/`, then `startTree`, then each ancestor.
 */
function findNativeBinlinkTargetTree(
  trees: Lasting<Tree[]>,
  hoistedDeps: Lasting<u32[]>,
  resolutions: Lasting<u32[]>,
  deps: Lasting<Pinned<Dependency>[]>,
  stringBuf: Bytes,
  startTree: u32,
  alias: Bytes,
  targetPkgId: u32,
): u32 | null {
  for (const tree of trees) {
    if (tree.parent === startTree && isSame(tree.folderName(deps, stringBuf), alias) && !tree.isUnlinkedMember(trees, hoistedDeps, deps)) {
      if (trees[tree.id].dependencies.get<u32>(hoistedDeps).some(x => resolutions[x] === targetPkgId)) return tree.id;
      break;
    }
  }
  let cur: u32 = startTree;
  for (;;) {
    if (trees[cur].dependencies.get<u32>(hoistedDeps).some(x => resolutions[x] === targetPkgId)) return cur;
    const parent = trees[cur].parent;
    if (parent === INVALID_ID) return null;
    cur = parent;
  }
}

export function absNodeModulesPath(lockfile: Lockfile, stringBuf: Bytes, treeId: u32): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const relBuf = pinned(GenericPath.new());
  const depthBuf = depthBufUninit();
  const pathAndDepth = relativePathAndDepth(
    lockfile.buffers.trees.all(),
    lockfile.buffers.hoistedDependencies.all(),
    lockfile.buffers.dependencies.all(),
    stringBuf,
    treeId,
    relBuf,
    depthBuf,
    IteratorPathStyle.NodeModules,
  );
  const rel = pathAndDepth[0];
  const abs = pinned(GenericPath.fromTopLevelDir());
  abs.push(rel);
  return orNull(() => abs.checkLen(), ThrownNameTooLong);
}

/** For a workspace or a `link:` package, this only removes the link. */
export function removePlacedPackage(lockfile: Lockfile, treeId: u32, alias: Bytes): void {
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const nodeModulesPath = absNodeModulesPath(lockfile, stringBuf, treeId);
  const held: Pinned<Dir> | ThrownSysErrorError | null =
    nodeModulesPath !== null ? caught((): Pinned<Dir> => Dir.open(nodeModulesPath.asSlice()), ThrownSysErrorError) : null;
  const held2 = held;
  let x2Lives = true;
  try {
    if (!(held !== null && !(held instanceof ThrownSysErrorError))) return;
    x2Lives = false;
    try {
      // Rename first: a delete can stop midway, and a half-deleted package must not pass `verify`.
      const moved = moveAside(held, zBoxAsZstr(zBoxFromBytes(alias)), fastRandom());
      let movedLives = true;
      try {
        if (moved !== null) {
          movedLives = false;
          moved.drop_5();
        } else {
          // If the rename fails, delete the files `verify` reads first.
          const package_ = descend(held, alias);
          if (package_ !== null) {
            using package2: Pinned<Dir> = package_;
            failureOf(() => package_.deleteTree(letters("package.json")), ThrownSysErrorError);
            failureOf(() => package_.deleteTree(BUN_TAG), ThrownSysErrorError);
          }
          failureOf(() => held.deleteTree(alias), ThrownSysErrorError);
        }
        pruneBins(held);
        return;
      } finally {
        if (movedLives) {
          if (moved !== null) moved.drop_5();
        }
      }
    } finally {
      held.drop();
    }
  } finally {
    if (x2Lives) {
      if (held2 !== null) {
        if (!(held2 instanceof ThrownSysErrorError)) held2.drop();
      }
    }
  }
  unreachable();
}

/**
 * Only checks the path rules. Used for the name of the project itself, of a workspace, or of a
 * folder.
 */
export function nameIsSinglePathEntry(name: Bytes): boolean {
  "use inline";
  if (name.length >= MAX_PATH_BYTES || !isSafeInstallFolderName(name)) return false;
  const char = immutableCountChar(name, ch("/"));
  if (char === 0) return true;
  if (char === 1) return name[0] === ch("@");
  return false;
}

/** `node_modules/<alias>` is deleted and made again: it is no directory the installer owns there. */
export function aliasIsSafeInstallTarget(alias: Bytes): boolean {
  if (!nameIsSinglePathEntry(alias)) return false;
  const parts = splitOnceChar(alias, ch("/"));
  let name: Bytes;
  done: {
    if (parts !== null) {
      const [scope, partsName] = parts;
      if (scope.length > 1) {
        name = partsName;
        break done;
      }
    }
    if (parts === null && alias[0] !== ch("@")) name = alias;
    else return false;
  }
  // On a case-insensitive volume `NODE_MODULES` is `node_modules`.
  return !startsWithText(name, ".") && !eqIgnoreAsciiCase(name, letters("node_modules"));
}

/**
 * Formats the version label `PackageInstall` verifies and hashes patches
 * against. npm versions fit `buf`; tarball, folder and git resolutions (and
 * prerelease tags) repeat a user-supplied path, URL or tag of unbounded
 * length, so a label that does not fit is formatted into `spill` instead.
 */
function printPackageVersion(buf: Bytes, spill: Pinned<Buf>, args: string): Bytes {
  "use inline";
  const label = bufPrint(buf, args);
  if (label !== null) return label;
  spill.addText(args);
  return spill.bytes();
}

const NODE_MODULES_IS_OK: Lasting<boolean[]> = only<boolean>(false);

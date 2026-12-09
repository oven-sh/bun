"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { caught, failureOf } from "../../rust/core.ts";
import { Records, recordsMade, recordsOver, roomyRecords } from "../../rust/records.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { Ordered, Relaxed, letters, subarray } from "dough";
import { HOISTED_BUN_INSTALL, NodeId, crash } from "../bun-core/global.ts";
import { Destination, errSys, printTintedTo } from "../bun-core/output.ts";
import { Progress } from "../bun-core/progress.ts";
import { PATH_BUFFER_ZEROED, fdCwd, zStrFromSliceWithNul } from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext, StringHashMap } from "../collections/array-hash-map.ts";
import { DynamicBitSet, DynamicBitSetList } from "../collections/bit-set.ts";
import { PriorityQueue } from "../collections/index.ts";
import { refCellVecU32AndBoxU8sDefault } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { NodeLinker } from "../install-types/node-linker.ts";
import { LinkOrder, PriorityQueueContext } from "./bin.ts";
import { ErrorKind, ThrownInstallErrorError, errorFrom_413 } from "./error.ts";
import type { DependencyInstallContext } from "./index.ts";
import { moveNodeModulesAside } from "./isolated-install.ts";
import type { Lockfile } from "./lockfile.ts";
import {
  multiArrayListItemsBin,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "./lockfile/package.ts";
import { type Hoisted, INVALID_ID, IteratorPathStyle, TREE_INVALID_ID, type Tree, TreeIteratorNodeModules } from "./lockfile/tree.ts";
import { dropStagingLock, dropTreeDir } from "./members.ts";
import { OfflineMisses, Summary } from "./package-install.ts";
import { DeferredLinks, NodeModulesFolder, PackageInstaller, type PendingLifecycleScript, TreeContext } from "./package-installer.ts";
import { type WorkspaceFilter, hasEnoughTimePassedBetweenWaitingMessages, verboseInstall } from "./package-manager.ts";
import {
  findTrustedDependenciesFromUpdateRequests,
  hasNoMorePendingLifecycleScripts,
  reportSlowLifecycleScripts,
  sleep,
  tickLifecycleScripts,
} from "./package-manager/package-manager-lifecycle.ts";
import { type LogLevel, doInstallPackages, enableForceInstall, logLevelShowProgress } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { startInstallProgressBar } from "./package-manager/progress-strings.ts";
import { CallerKind, pendingTaskCount as runTasksPendingTaskCount } from "./package-manager/run-tasks.ts";
import { LinkedNodeModules } from "./prune.ts";
import { ThrownSubtreeError } from "./records.ts";
import { Rc } from "../model/alloc/rcs/rc.ts";
import { flush } from "../model/core/output.ts";
import { eventLoopHandleTick } from "../model/event-loop/any-event-loop.ts";
import { run } from "../model/install/package-install.ts";
import { runTasks } from "../model/install/package-manager-real/run-tasks.ts";
import { borrow } from "../model/sys/dir.ts";
import { GenericPath } from "../paths/path.ts";
import { BackRef } from "../ptr/index.ts";
import { FileSystem } from "../resolver/index.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { DIRECTORY, RDONLY, directoryExistsAt, mkdir, openatOsPath } from "../sys/index.ts";

function dropDeferredLinks(deferredLinks: Pinned<DeferredLinks>): void {
  for (const treeDir of deferredLinks.treeDirs.all()) dropTreeDir(treeDir);
}

export function dropPackageInstaller(packageInstaller: Pinned<PackageInstaller>): void {
  packageInstaller.rootNodeModulesFolder.drop();
  const stagingLock = packageInstaller.stagingLock;
  if (stagingLock !== null) dropStagingLock(stagingLock);
  const treeDir = packageInstaller.treeDir;
  if (treeDir !== null) dropTreeDir(treeDir);
  const deferred = packageInstaller.deferred;
  if (deferred !== null) dropDeferredLinks(deferred);
}

/**
 * Restores the trees that `Lockfile.filter` replaced for the install pass, and ends the progress
 * bar.
 */
class RestoreManager implements Value {
  constructor(
    readonly manager: PackageManager | null,
    readonly trees: Inline<Pinned<Records<Tree>>>,
    readonly hoistedDependencies: Inline<Pinned<Vec<u32>>>,
    readonly logLevel: LogLevel,
  ) {}

  drop(this: Pinned<RestoreManager>): void {
    const this_ = this.manager!;
    if (logLevelShowProgress(this.logLevel)) {
      this_.progress.end();
      this_.progress.become(Progress.default());
    }
    this_.scriptsNode = null;
    this_.downloadsNode = null;
    const x = pinned(this.trees.taken());
    this_.lockfile.buffers.trees.become(x);
    const x2 = pinned(this.hoistedDependencies.taken());
    this_.lockfile.buffers.hoistedDependencies.become(x2);
  }

  [Symbol.dispose](this: Pinned<RestoreManager>): void {
    "use inline";
    this.drop();
  }
}

/** Runs tasks whenever the event loop wakes up, until `links` is 0 or (`null`) nothing is pending or links wait. */
function runTasksUntilDone(
  mgr: PackageManager | null,
  installer: Pinned<PackageInstaller>,
  links: Lasting<usize[]> | null,
): true | ThrownInstallErrorError {
  // Not `sleep()`, which would run no task until all current lifecycle scripts have finished.
  flush();
  for (;;) {
    const manager = mgr!;
    const logLevel = manager.options.logLevel;
    const result = runTasks(manager, { kind: CallerKind.HoistedLinker, value: installer }, true, logLevel);
    if (result instanceof ThrownInstallErrorError) return result;
    // A script that has ended makes room for one that waits.
    installer.runAvailableScripts(logLevel);
    reportSlowLifecycleScripts(manager);
    const pendingTaskCount = runTasksPendingTaskCount(manager);
    if (pendingTaskCount > 0 && verboseInstall() && hasEnoughTimePassedBetweenWaitingMessages(manager)) {
      printTintedTo(Destination.Stderr, c => `${c.d}[PackageManager]${c.r} waiting for ${pendingTaskCount} tasks\n`);
    }
    const isDone =
      links !== null
        ? Ordered.load(links, 0) === 0
        : installer.hasDeferredLinks() || (runTasksPendingTaskCount(manager) === 0 && hasNoMorePendingLifecycleScripts(manager));
    if (isDone) return true;
    eventLoopHandleTick(installer.manager!.eventLoop, null);
  }
}

const OUT: Bytes = kept(letters("node_modules/.bun\u0000"));

const INSTALL_HOISTED_PACKAGES_OUT_1: Bytes = kept(letters("node_modules\u0000"));

const INSTALL_HOISTED_PACKAGES_OUT_2: Bytes = kept(letters("node_modules\u0000"));

const Z: Bytes = zStrFromSliceWithNul(OUT);

const INSTALL_HOISTED_PACKAGES_Z_1: Bytes = zStrFromSliceWithNul(INSTALL_HOISTED_PACKAGES_OUT_1);

const INSTALL_HOISTED_PACKAGES_Z_2: Bytes = zStrFromSliceWithNul(INSTALL_HOISTED_PACKAGES_OUT_2);

/**
 * Has the thread pool link the waiting packages, including the ones that start waiting in the
 * meantime. Must not be called from inside `runTasks`.
 */
function linkDeferred(mgr: PackageManager | null, installer: Pinned<PackageInstaller>, logLevel: LogLevel): true | ThrownInstallErrorError {
  for (let item = installer.takeDeferredLinks(); item !== null; item = installer.takeDeferredLinks()) {
    const [links, events] = item;
    // Tasks that were already started keep running while the pool links.
    let ranTasks: true | ThrownInstallErrorError = true;
    run(links, until => {
      if (!(ranTasks instanceof ThrownInstallErrorError)) {
        ranTasks = runTasksUntilDone(mgr, installer, until);
        return;
      }
    });
    const result = ranTasks as true | ThrownInstallErrorError;
    if (result instanceof ThrownInstallErrorError) return result;
    if (!doInstallPackages(installer.manager!.options.do_)) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    installer.finishLinks(links, events, logLevel);
  }
  return true;
}

export function installHoistedPackages(
  this_: PackageManager,
  workspaceFilters: Lasting<WorkspaceFilter[]>,
  installRootDependencies: boolean,
  logLevel: LogLevel,
  packagesToInstall: Lasting<u32[]> | null,
): Pinned<Summary> | ThrownInstallErrorError {
  let was: usize = HOISTED_BUN_INSTALL[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(HOISTED_BUN_INSTALL, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  const mgrPtr: PackageManager | null = this_;
  // `filter()` repopulates the live ones in-place.
  const originalTrees = pinned(
    recordsOver<Tree>(recordsMade(mgrPtr.lockfile.buffers.trees.length, i => pinned(mgrPtr.lockfile.buffers.trees.room[i].copy()))),
  );
  const originalTreeDepIds = pinned(mgrPtr.lockfile.buffers.hoistedDependencies.clone());
  // `lockfile` is `Box<Lockfile>` so the heap object
  // is disjoint from the `PackageManager` struct; snapshot raw `*mut
  // Lockfile` and `*mut Log` first so `filter` can hold `&mut Lockfile`
  // and `&mut PackageManager` simultaneously through `mgrPtr`'s
  // provenance root.
  const log = mgrPtr.log;
  const lockfilePtr: Lockfile | null = mgrPtr.lockfile;
  let hoisted: Hoisted;
  try {
    hoisted = lockfilePtr.filter(log!, mgrPtr, installRootDependencies, workspaceFilters, packagesToInstall);
  } catch (e) {
    if (!(e instanceof ThrownSubtreeError)) throw e;
    return new ThrownInstallErrorError(errorFrom_413());
  }
  const places = hoisted.places;
  if (logLevelShowProgress(logLevel)) {
    const hoistedLen = mgrPtr.lockfile.buffers.hoistedDependencies.length;
    startInstallProgressBar(mgrPtr, hoistedLen);
  }
  using restoreManager = pinned(
    new RestoreManager(/* manager */ mgrPtr, originalTrees.moved(), /* hoistedDependencies */ originalTreeDepIds.moved(), logLevel),
  );
  // A partial install (for the security scanner) runs before the real one, so it leaves the
  // layout alone.
  let hasIsolatedStore: boolean = packagesToInstall === null && mgrPtr.options.nodeLinker === NodeLinker.Hoisted;
  if (hasIsolatedStore) {
    try {
      hasIsolatedStore = directoryExistsAt(fdCwd(), Z);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      hasIsolatedStore = false;
    }
  }
  // If `node_modules` is a symlink, nothing behind it is cleared, so every install finds `.bun`
  // again. Warn instead of treating each install as a switch away from the isolated linker.
  const isLinked = hasIsolatedStore && LinkedNodeModules.isAt(INSTALL_HOISTED_PACKAGES_Z_1) === true;
  const replacingIsolatedNodeModules = hasIsolatedStore && !isLinked;
  let oldModules: Bytes | null;
  if (replacingIsolatedNodeModules) {
    oldModules = moveNodeModulesAside(mgrPtr.lockfile, mgrPtr.options.global, logLevel);
  } else {
    if (isLinked) {
      const folder = letters("node_modules");
      LinkedNodeModules.warnNotCleared(logLevel, [folder]);
    }
    oldModules = null;
  }
  // If there was already a valid lockfile and so we did not resolve, i.e. there was zero network activity
  // the packages could still not be in the cache dir
  // this would be a common scenario in a CI environment
  // or if you just cloned a repo
  // we want to check lazily though
  // no need to download packages you've already installed!!
  let newNodeModules: boolean = false;
  const cwd = fdCwd();
  // Attempt to open the existing node_modules folder
  const result = caught(() => openatOsPath(cwd, INSTALL_HOISTED_PACKAGES_Z_2, DIRECTORY | RDONLY, 493), ThrownSysErrorError);
  let nodeModulesFolder2: Pinned<Dir>;
  if (!(result instanceof ThrownSysErrorError)) {
    const fd = result as i32;
    nodeModulesFolder2 = Dir.fromFd(fd);
  } else {
    newNodeModules = true;
    // Attempt to create a new node_modules folder
    const result = failureOf(() => mkdir(zStrFromSliceWithNul(letters("node_modules\u0000")), 493), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.errno !== 17 + 0) {
        errSys(err, 'could not create the <b>"node_modules"<r> directory');
        crash();
      }
    }
    let dir: Pinned<Dir> | ThrownSysErrorError;
    try {
      dir = borrow(cwd).openAt(letters("node_modules"));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      dir = e;
    }
    if (!(dir instanceof ThrownSysErrorError)) {
      const dir2 = dir as Pinned<Dir>;
      nodeModulesFolder2 = dir2;
    } else {
      const err = dir.error;
      errSys(err, 'could not open the <b>"node_modules"<r> directory');
      crash();
    }
  }
  const nodeModulesFolder = nodeModulesFolder2;
  let x2Lives = true;
  try {
    let skipDelete = newNodeModules;
    let skipVerifyInstalledVersionNumber = newNodeModules;
    // Whatever `moveNodeModulesAside` could not move is still deleted before it is reinstalled.
    if (enableForceInstall(mgrPtr.options.enable) || replacingIsolatedNodeModules) {
      skipVerifyInstalledVersionNumber = true;
      skipDelete = false;
    }
    const summary = pinned(
      new Summary(
        /* fail */ 0,
        /* success */ 0,
        /* skipped */ 0,
        /* successfullyInstalled */ null,
        /* packagesWithBlockedScripts */ ArrayHashMap.default2<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
        oldModules,
        places.moved(),
        OfflineMisses.default(),
      ),
    );
    const lockfilePtr: Lockfile | null = mgrPtr.lockfile;
    // BACKREF — outlives this install pass; `PackageInstaller` reaches `this` at the same time.
    const lockfileRef = BackRef.from(lockfilePtr);
    // `filter()` (the only mutator of these buffers) has already run.
    const iterator = pinned(
      TreeIteratorNodeModules.fromSlices(
        lockfileRef.get<Lockfile>().buffers.trees.all(),
        lockfileRef.get<Lockfile>().buffers.hoistedDependencies.all(),
        lockfileRef.get<Lockfile>().buffers.dependencies.all(),
        lockfileRef.get<Lockfile>().buffers.stringBytes.bytes(),
        IteratorPathStyle.NodeModules,
      ),
    );
    // Outlives `installer`, whose bin queues point at it.
    const directPackages = pinned(LinkOrder.directPackages(lockfileRef.get<Lockfile>()));
    const trees: Lasting<Tree[]> = mgrPtr.lockfile.buffers.trees.all();
    const completedTrees = pinned(DynamicBitSet.initEmpty(trees.length));
    const treeIdsToTreesTheIdDependsOn = pinned(DynamicBitSetList.initEmpty(trees.length, trees.length));
    // For each tree id, traverse through it's parents and mark all visited tree
    // ids as dependents for the current tree parent
    const deps = pinned(DynamicBitSet.initEmpty(trees.length));
    for (const tree of trees) {
      let curr: Pinned<Tree> = tree.copy();
      treeIdsToTreesTheIdDependsOn.atMut(curr.id).set(curr.id);
      while (curr.parent !== TREE_INVALID_ID) {
        deps.set(curr.id);
        treeIdsToTreesTheIdDependsOn.atMut(curr.parent).setUnion(deps);
        curr = trees[curr.parent].copy();
      }
      deps.setAll(false);
    }
    const [completedTrees2, treeIdsToTreesTheIdDependsOn2]: [Pinned<DynamicBitSet>, Pinned<DynamicBitSetList>] = [
      completedTrees,
      treeIdsToTreesTheIdDependsOn,
    ];
    // These slices potentially get resized during iteration
    // so we want to make sure they're not accessible to the rest of this function
    // to make mistakes harder
    //
    // RawSlice invariant: on growth `fixCachedLockfilePackageSlices` re-snapshots.
    const parts = lockfileRef.get<Lockfile>().packages;
    const metas = multiArrayListItemsMeta(parts);
    const bins = multiArrayListItemsBin(parts);
    const names = multiArrayListItemsName(parts);
    const pkgNameHashes = multiArrayListItemsNameHash(parts);
    const resolutions = multiArrayListItemsResolution(parts);
    const pkgLen = mgrPtr.lockfile.packages.len;
    const treesCount = mgrPtr.lockfile.buffers.trees.length;
    const trustedDeps = pinned(findTrustedDependenciesFromUpdateRequests(mgrPtr));
    x2Lives = false;
    const deferred: Pinned<DeferredLinks> | null = !FileSystem.get().fs.needToCloseFiles()
      ? DeferredLinks.init(lockfileRef.get<Lockfile>())
      : null;
    const nodeModulesFolder = pinned(new NodeModulesFolder(INVALID_ID, new Buf()));
    const initEmpty = pinned(DynamicBitSet.initEmpty(pkgLen));
    // Disabled on Windows, where the hardlink backend has its own queue. A batch keeps
    // up to 64 directories open.
    const trees2 = pinned(roomyRecords<TreeContext>(treesCount));
    for (let i = 0; i < treesCount; i++) {
      trees2.push(
        new TreeContext(
          /* pendingInstalls */ new Vec<DependencyInstallContext>(),
          /* binaries */ PriorityQueue.init(new PriorityQueueContext(lockfileRef, BackRef.new(directPackages))),
          /* binsAfterScripts */ new Vec<u32>(),
          /* installCount */ 0,
          /* replaced */ new Vec<u32>(),
          /* insideReplacedFolder */ false,
          /* outlivedRoot */ false,
        ),
      );
    }
    const treeContexts = trees2.all();
    const x3 = pinned(GenericPath.new());
    const folderPathBuf = PATH_BUFFER_ZEROED();
    const unfinishedScripts = Rc.default<Pinned<Vec<[u32, Bytes]>>>(refCellVecU32AndBoxU8sDefault);
    const x4 = BackRef.new(directPackages);
    const selfContained = pinned(mgrPtr.lockfile.selfContainedWorkspaceIds());
    const set = pinned(DynamicBitSet.initEmpty(treesCount));
    if (selfContained.length !== 0) {
      for (let tid = 0; tid < treesCount; tid++) {
        const owner = mgrPtr.lockfile.owningWorkspaceOfTree(tid);
        if (owner !== 0 && selfContained.all().includes(owner)) set.set(tid);
      }
    }
    const installer2: Pinned<PackageInstaller> = new PackageInstaller(
      /* manager */ mgrPtr,
      lockfilePtr,
      nodeModulesFolder.moved(),
      /* skipVerifyInstalledVersionNumber */ skipVerifyInstalledVersionNumber,
      /* skipDelete */ skipDelete,
      /* workspacesSeen */ new Vec<u32>(),
      nodeModulesFolder2.moved(),
      /* stagingLock */ null,
      /* treeDir */ null,
      deferred,
      summary,
      metas,
      names,
      pkgNameHashes,
      bins,
      resolutions,
      /* destinationDirSubpath */ x3.moved(),
      folderPathBuf,
      /* successfullyInstalled */ initEmpty.moved(),
      /* copyTrees */ set.moved(),
      completedTrees2.moved(),
      /* pendingInstallCount */ 0,
      treeIdsToTreesTheIdDependsOn2.moved(),
      new Records<PendingLifecycleScript>(),
      unfinishedScripts,
      /* directPackages */ x4,
      /* trustedDependenciesFromUpdateRequests */ trustedDeps.moved(),
      /* trees */ treeContexts,
      /* seenBinLinks */ StringHashMap.default2(OfBytes3),
    );
    using installer: Pinned<PackageInstaller> = installer2;
    for (;;) {
      const nodeModules = iterator.next(installer2.completedTrees);
      if (nodeModules === null) break;
      if (installer2.mustLinkBefore(nodeModules.treeId)) {
        const deferred = linkDeferred(mgrPtr, installer2, logLevel);
        if (deferred instanceof ThrownInstallErrorError) return deferred;
      }
      installer2.nodeModules.setPath(nodeModules.relativePath);
      installer2.nodeModules.treeId = nodeModules.treeId;
      let remaining = nodeModules.dependencies;
      installer2.setInsideReplacedFolder(nodeModules.treeId);
      installer2.setOutlivedRoot(nodeModules.treeId, nodeModules.relativePath);
      // cache line is 64 bytes on ARM64 and x64
      // PackageIDs are 4 bytes
      // Hence, we can fit up to 64 / 4 = 16 package IDs in a cache line
      while (remaining.length > UNROLL_COUNT) {
        let i: usize = 0;
        while (i < UNROLL_COUNT) {
          installer2.installPackage(remaining[i], logLevel);
          i++;
        }
        remaining = subarray(remaining, UNROLL_COUNT);
        // We want to minimize how often we call this function
        // That's part of why we unroll this loop
        if (runTasksPendingTaskCount(mgrPtr) > 0) {
          const tasks = runTasks(mgrPtr, { kind: CallerKind.HoistedLinker, value: installer2 }, true, logLevel);
          if (tasks instanceof ThrownInstallErrorError) return tasks;
          if (!doInstallPackages(mgrPtr.options.do_)) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
        }
        tickLifecycleScripts(mgrPtr);
        reportSlowLifecycleScripts(mgrPtr);
      }
      for (const dependencyId of remaining) installer2.installPackage(dependencyId, logLevel);
      const tasks = runTasks(mgrPtr, { kind: CallerKind.HoistedLinker, value: installer2 }, true, logLevel);
      if (tasks instanceof ThrownInstallErrorError) return tasks;
      if (!doInstallPackages(mgrPtr.options.do_)) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
      tickLifecycleScripts(mgrPtr);
      reportSlowLifecycleScripts(mgrPtr);
    }
    for (;;) {
      const deferred = linkDeferred(mgrPtr, installer2, logLevel);
      if (deferred instanceof ThrownInstallErrorError) return deferred;
      if (runTasksPendingTaskCount(mgrPtr) === 0 || !doInstallPackages(mgrPtr.options.do_)) break;
      const tasksUntilDone = runTasksUntilDone(mgrPtr, installer2, null);
      if (tasksUntilDone instanceof ThrownInstallErrorError) return tasksUntilDone;
    }
    const old = installer2.deferred;
    if (old !== null) dropDeferredLinks(old);
    installer2.deferred = null;
    tickLifecycleScripts(mgrPtr);
    reportSlowLifecycleScripts(mgrPtr);
    // A tree never completes if one of its packages failed to download. Install everything
    // that was still waiting on it (force = true).
    installer2.installAvailablePackages(logLevel, true);
    // Every package is linked. The scripts that still have to run don't need the lock.
    const oldStagingLock = installer2.stagingLock;
    if (oldStagingLock !== null) dropStagingLock(oldStagingLock);
    installer2.stagingLock = null;
    const oldTreeDir = installer2.treeDir;
    if (oldTreeDir !== null) dropTreeDir(oldTreeDir);
    installer2.treeDir = null;
    // .monotonic is okay because this value is only accessed on this thread.
    mgrPtr.finishedInstallingAt[0] = true;
    if (logLevelShowProgress(logLevel)) mgrPtr.progress.activate(NodeId.Scripts);
    if (!doInstallPackages(mgrPtr.options.do_)) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    // need to make sure bins are linked before completing any remaining scripts.
    // this can happen if a package fails to download
    installer2.linkRemainingBins();
    installer2.completeRemainingScripts(logLevel);
    // .monotonic is okay because this value is only accessed on this thread.
    while (mgrPtr.pendingLifecycleScriptTasksAt[0] > 0) {
      reportSlowLifecycleScripts(mgrPtr);
      sleep(mgrPtr);
    }
    installer2.linkBinsAfterScripts();
    // Bin linking reads `successfullyInstalled`, so move it into the summary only afterwards.
    const old2 = pinned(installer2.successfullyInstalled.moved());
    installer2.successfullyInstalled.become(DynamicBitSet.default());
    installer2.summary.successfullyInstalled = old2;
    if (logLevelShowProgress(logLevel)) mgrPtr.progress.endChild(NodeId.Scripts);
    return summary;
  } finally {
    if (x2Lives) nodeModulesFolder.drop();
  }
}

const UNROLL_COUNT: usize = 16;

"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, filled, pinned, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { letters, u64 } from "dough";
import { FolderResolutionKind, Scripts } from "../../ahead.ts";
import { LOC_EMPTY, type Msg, type Source } from "../../ast/index.ts";
import { PathSep, escapeControlCharsFmt, escapeControlCharsFmt_RedactedBStr, forTerminal, redactedFmt } from "../../bun-core/fmt.ts";
import {
  NodeId,
  crash as bunCoreGlobalCrash,
  handleOom,
  resultUnwrapOrOom,
  resultUnwrapOrOom_UnitAllocError,
} from "../../bun-core/global.ts";
import { extendFromFn } from "../../bun-core/index.ts";
import {
  Destination,
  enableAnsiColorsStderr,
  enableAnsiColorsStdout,
  enableBuffering,
  enableColorFor,
  err as outputErr,
  errGeneric,
  flushGuard,
  outputPrintError,
  printErrorln,
  printStartEndStdout,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { Progress } from "../../bun-core/progress.ts";
import { type ArrayHashMap, type GetOrPutResult, MapEntryKind } from "../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import type { ArrayIdentityContext } from "../../collections/identity-context.ts";
import { sortIndicesUnstable, sortSliceUnstableBy } from "../../collections/index-sort.ts";
import { idEq, u64Hash } from "../../common/answers.ts";
import { StringAsWrite_2 } from "../../common/behind.ts";
import { OfU642 } from "../../common/manuals.ts";
import { put32 } from "../../common/members.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import { NodeLinker } from "../../install-types/node-linker.ts";
import {
  type Architecture,
  Dependency,
  DependencyVersionTag,
  ExternalSlice,
  Features,
  type OperatingSystem,
  architectureIsMatch,
  architectureNameMapKvs,
  architectureNegatableEnumHas,
  behaviorIsBundled,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsPlaced,
  behaviorIsWorkspace,
  negatableToJson,
  operatingSystemIsMatch,
  operatingSystemNameMapKvs,
  operatingSystemNegatableEnumHas,
} from "../../install-types/resolver-hooks.ts";
import { enqueuePlannedFixes } from "../audit-fix.ts";
import { linkFreeGlobalBins } from "../bin.ts";
import type { ConfigVersion } from "../config-version.ts";
import {
  appliedOverride,
  collapseAppended,
  dedupeAfterDiffer,
  dedupeBeforeInstall,
  effectiveVersion,
  effectiveVersionAsYarn,
  printDedupeSummary,
} from "../dedupe.ts";
import {
  dependencyCloneIn,
  dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
  dependencyRealname,
} from "../dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorErrNameName, errorName, fromError } from "../error.ts";
import { installHoistedPackages } from "../hoisted-install.ts";
import { TaskCallbackContextKind, invalid_package_id } from "../index.ts";
import { installIsolatedPackages } from "../isolated-install.ts";
import {
  LinkedMembers,
  type LoadResult,
  type LoadResultErr,
  LoadResultKind,
  Lockfile,
  type LockfileFields,
  LockfileFormat,
  Migrated,
  PatchedDep,
  Printer,
  type StringBuilder,
  loadResultChooseConfigVersion,
  loadResultLoadedFromBinaryLockfile,
  loadResultLoadedFromTextLockfile,
  loadResultMigratedFrom,
  loadResultMigratedFromNpm,
  loadResultSaveFormat,
  loadStepVerb,
  resolveNodeLinker,
} from "../lockfile.ts";
import { Field, fieldJsonName, fieldOf } from "../lockfile/override-map.ts";
import {
  Package,
  diffGenerate,
  diffKeepWhileRefreshing,
  multiArrayListItemsDependencies,
  multiArrayListItemsDependenciesMut,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
  multiArrayListItemsResolutionsMut,
  multiArrayListItemsScripts,
  multiArrayListItemsScriptsMut,
} from "../lockfile/package.ts";
import { print } from "../lockfile/printer/tree-printer.ts";
import { Linked, Options, packages, packagesFrom } from "../lockfile/reachable.ts";
import { isFilteredDependencyOrWorkspace, servedPeers } from "../lockfile/tree.ts";
import { reportedUnsupportedLockfileVersion } from "../migration.ts";
import { isAnyVersionRange } from "../npm.ts";
import { Summary } from "../package-install.ts";
import {
  type HeldAbout,
  PackageUpdateInfo,
  Subcommand,
  WorkspaceFilter,
  crash as installPackageManagerCrash,
  hasEnoughTimePassedBetweenWaitingMessages,
  loadLockfileFromCwd,
  logMut,
  packageManagerEnv,
  sleepUntil,
  verboseInstall,
} from "../package-manager.ts";
import { idForNpmPackage } from "../package-manager-task.ts";
import { refuseDeclaredPositionals } from "./add-catalog.ts";
import {
  editAfterResolve,
  flush as packageManagerPackageJsonWriteBackFlush,
  foldResolvedPositionals,
  writeMigrated,
} from "./package-json-write-back.ts";
import { recordCatalogOriginals, steerUsedCatalogsToLatest, steersCatalogsToLatest } from "./package-jsoneditor.ts";
import {
  packageManagerGetCacheDirectory,
  packageManagerGetTemporaryDirectory,
  saveLockfile,
  setupGlobalDir,
  skipsVerify,
  updateLockfileIfNeeded,
  writeYarnLock as packageManagerDirectoriesWriteYarnLock,
} from "./package-manager-directories.ts";
import {
  addDependencyError,
  enqueueDependencyList,
  enqueueDependencyWithMain,
  enqueuePatchTaskPre,
  logHeld,
  mayRefreshInPlace,
  refreshesInPlace,
  reportOfflineMisses,
  warnIncorrectPeers,
} from "./package-manager-enqueue.ts";
import { loadRootLifecycleScripts, reportSlowLifecycleScripts, sleep, spawnPackageLifecycleScripts } from "./package-manager-lifecycle.ts";
import {
  DO_UPDATE_TO_LATEST,
  ENABLE_FORCE_SAVE_LOCKFILE,
  LogLevel,
  OfflineMode,
  PatchFeaturesKind,
  doInstallPackages,
  doLoadLockfile,
  doPrintMetaHashString,
  doRunScripts,
  doSaveLockfile,
  doSaveYarnLock,
  doSummary,
  doUpdateDirectOnly,
  doUpdateToLatest,
  enableFailEarly,
  enableForceSaveLockfile,
  enableFrozenLockfile,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "./package-manager-options.ts";
import { verifyResolutions } from "./package-manager-resolution.ts";
import { removeStaleFolder, writePendingPatch } from "./patch-package.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { endProgressBar, startProgressBar } from "./progress-strings.ts";
import { removeStaleWorkspaceLinks } from "./remove-stale-workspace-links.ts";
import { CallerKind, beginLinkingForBunx, drainDependencyList, failedRequestError, pendingTaskCount } from "./run-tasks.ts";
import { performSecurityScanAfterResolution, printSecurityAdvisories, promptForWarnings } from "./security-scanner.ts";
import { type UpdateRequest, indexOfUpdateRequest, indexOfUpdateRequestNamed } from "./update-request.ts";
import { GetJSONOptions, GetResultKind } from "./workspace-package-jsoncache.ts";
import { PatchTask } from "../patch-install.ts";
import { migratePnpmWorkspaceConfig } from "../pnpm.ts";
import {
  type OldModulesRemoval,
  oldModulesRemove,
  removeCollapsedCopies,
  removeCopiesOfTheOlderLayout,
  unlinkDroppedDependencies,
} from "../prune.ts";
import { type ResolutionFormatterU64, TAG_Npm, TAG_RemoteTarball, TAG_Root, TAG_Workspace } from "../resolution.ts";
import { UpdateScope, planNamed } from "../update-scope.ts";
import {
  DirectDependencies,
  TransitiveUpdate,
  enqueuePeerRows,
  movedTargetsAfterClean,
  packageAfterClean,
  plannablePeerRows,
  printKeptPatched,
  redirectMovedEdges,
  refreshChildrenOf,
  warnOrphanedPatches,
  warnUncheckedSources,
} from "../update-transitive.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush as coreOutputFlush, writerBuffered } from "../../model/core/output.ts";
import type { Writer } from "../../model/core/util/io.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { eql, initEmpty } from "../../model/install/lockfile-real.ts";
import { runTasks } from "../../model/install/package-manager-real/run-tasks.ts";
import { guard } from "../../model/scopeguard.ts";
import type { ContextData } from "../../options-types/context.ts";
import { newParentRef, parentRefFrom, parentRefGet } from "../../ptr/index.ts";
import { type SemverStringString, stringEql, stringFmt, stringSlice } from "../../semver/index.ts";

export function installWithManager(
  manager: PackageManager,
  ctx: ContextData,
  rootPackageJsonPath: Bytes,
  originalCwd: Bytes,
): true | ThrownInstallErrorError {
  const logLevel = manager.options.logLevel;
  // With `--no-verify`, the name of a tarball's cache entry depends on what's in the cache.
  if (skipsVerify(manager, TAG_RemoteTarball)) packageManagerGetCacheDirectory(manager);
  // Start resolving DNS for the default registry immediately.
  // Unless you're behind a proxy.
  if (!packageManagerEnv(manager).hasHttpProxy() && manager.options.offline !== OfflineMode.Offline) {
    // And don't try to resolve DNS if it's an IP address.
    const scopeUrl = pinned(manager.options.scope.url.url());
    if (scopeUrl.hostname.length !== 0 && !scopeUrl.isIpAddress()) {
    }
  }
  // An error from the options or the environment is printed at every log level.
  if (logMut(manager).hasErrors()) {
    if (logMut(manager).print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
    bunCoreGlobalCrash();
    unreachable();
  }
  const loadResult: LoadResult = doLoadLockfile(manager.options.do_)
    ? loadLockfileFromCwd(manager, true)
    : { kind: LoadResultKind.NotFound };
  const result = updateLockfileIfNeeded(manager, loadResult);
  if (result instanceof ThrownInstallErrorError) return result;
  // Snapshot the loaded-from-lockfile package count so
  // `Lockfile.getPackageId` can tell loaded pins apart from packages
  // appended by manifest fetches in this resolve session.
  manager.lockfile.markLoadedPackages();
  manager.heldMessages = new Vec<[HeldAbout, Pinned<Vec<Msg>>]>();
  const [configVersion, changedConfigVersion]: [ConfigVersion, boolean] = loadResultChooseConfigVersion(loadResult, manager.lockfile);
  manager.options.configVersion = configVersion;
  let root: Pinned<Package<u64>> = Package.default();
  let needsNewLockfile: boolean =
    loadResult.kind !== LoadResultKind.Ok || (manager.lockfile.buffers.dependencies.length === 0 && manager.updateRequests.length !== 0);
  // if migrated always save a new lockfile
  // if loaded from binary and save-text-lockfile is passed
  const holds =
    enableForceSaveLockfile(manager.options.enable) ||
    changedConfigVersion ||
    holdsFor(
      loadResult.kind === LoadResultKind.Ok &&
        (loadResult.value.migrated !== Migrated.None ||
          (loadResult.value.format === LockfileFormat.Binary && (manager.options.saveTextLockfile ?? false))),
      it => it,
    );
  if (holds) manager.options.enable = manager.options.enable | ENABLE_FORCE_SAVE_LOCKFILE;
  else manager.options.enable = manager.options.enable & (~ENABLE_FORCE_SAVE_LOCKFILE & 0xffff);
  if (manager.subcommand === Subcommand.Dedupe) {
    const beforeInstall = dedupeBeforeInstall(manager, loadResult);
    if (beforeInstall instanceof ThrownInstallErrorError) return beforeInstall;
  }
  const bareUpdate = manager.subcommand === Subcommand.Update && manager.updateRequests.length === 0;
  let transitive = TransitiveUpdate.default();
  // Reachability must be walked before the differ invalidates the root rows it is about to re-enqueue.
  if (manager.toUpdate && loadResult.kind === LoadResultKind.Ok && !pinned(UpdateScope.of(manager)).wholeWorkspace) planNamed(manager);
  // this defaults to false
  // but we force allowing updates to the lockfile when you do bun add
  let hadAnyDiffs: boolean = false;
  let directDepsBefore = DirectDependencies.default();
  manager.progress.become(Progress.default());
  if (loadResult.kind === LoadResultKind.Err) {
    const cause = loadResult.value;
    const lockfileLoadError = reportLockfileLoadError(manager, cause, logLevel);
    if (lockfileLoadError instanceof ThrownInstallErrorError) return lockfileLoadError;
  } else if (loadResult.kind === LoadResultKind.Ok) {
    if (manager.subcommand === Subcommand.Update) recordUpdatingPackageVersions(manager);
    const r = manager.lockfile.rootPackage();
    if (r !== null) {
      root = r.copy();
      if (root.dependencies.len === 0) needsNewLockfile = true;
      if (!needsNewLockfile) {
        const lockfile = Lockfile.default();
        const maybeRoot = pinned(Package.default());
        const sourceCopy = rootPackageJsonSource(manager, rootPackageJsonPath, true);
        if (sourceCopy instanceof ThrownInstallErrorError) return sourceCopy;
        const log = logMut(manager);
        const parse = maybeRoot.parse_5(lockfile, manager, log, sourceCopy, true, Features.main());
        if (parse instanceof ThrownInstallErrorError) return parse;
        if (steersCatalogsToLatest(manager)) steerUsedCatalogsToLatest(manager, lockfile);
        const mapping = pinned(vecOf<u32>(filled<u32>(maybeRoot.dependencies.len, invalid_package_id)));
        // `Diff.generate` (in lockfile_real::package) needs `manager`,
        // `manager.log`, `manager.lockfile` and a
        // fresh `lockfile` simultaneously. Route through raw ptrs to satisfy
        // borrowck.
        // `logMut()` returns the disjoint CLI `Log` allocation
        // (BACKREF field, lifetime decoupled from `&self`); read it
        // and the `toUpdate` scalar safely through `manager`
        // *before* establishing the raw-ptr split so no borrow on
        // `*manager` survives into `mgr`'s `&mut` reborrows below.
        const log2 = logMut(manager);
        const toUpdate = manager.toUpdate;
        const mgr: PackageManager | null = manager;
        const fromLockfile: Lockfile | null = mgr.lockfile;
        const generate2 = diffGenerate(mgr, log2, fromLockfile, lockfile, root, maybeRoot, toUpdate, mapping.all());
        if (generate2 instanceof ThrownInstallErrorError) return generate2;
        manager.summary.become(generate2);
        // package.json has the `packageExtensions` themselves, and the lockfile has what
        // they added.
        const x = pinned(lockfile.packageExtensions.rules.taken());
        manager.lockfile.packageExtensions.rules.become(x);
        let extensionRows: Pinned<Vec<u32>> = new Vec<u32>();
        if (!manager.lockfile.packageExtensions.isEmpty()) {
          const log = logMut(manager);
          const reconcilePackageExtensions = manager.lockfile.reconcilePackageExtensions(log);
          if (reconcilePackageExtensions !== null) {
            const [rows, removed] = reconcilePackageExtensions;
            manager.summary.packageExtensionsChanged = true;
            manager.summary.removedExtensionRows.become(removed);
            extensionRows = rows;
          }
        }
        // A lockfile from an older Bun has no entries for these workspaces. They are added the
        // next time the dependencies change. Until then that lockfile is valid as it is.
        const leftOut = pinned(manager.summary.membersLeftOut.taken());
        if (manager.summary.changesDependencies()) {
          manager.summary.add = (manager.summary.add + leftOut.length) >>> 0;
          manager.summary.secondEntries.length = 0;
        } else {
          const all = leftOut.all();
          for (let i = all.length - 1; i >= 0; i--) {
            const row = all[i];
            lockfile.buffers.dependencies.remove((maybeRoot.dependencies.off + row) >>> 0);
            mapping.remove(row);
            maybeRoot.dependencies = maybeRoot.dependencies.withLen((maybeRoot.dependencies.len - 1) >>> 0);
          }
        }
        hadAnyDiffs = manager.summary.hasDiffs();
        // The lockfile does not store the set. Every install takes it from the manifests.
        manager.lockfile.selfContainedWorkspaces.clearRetainingCapacity();
        for (const key of lockfile.selfContainedWorkspaces.getKeys()) {
          manager.lockfile.selfContainedWorkspaces.putTrue(key, true, ownHash3, ownEql2);
        }
        const old = pinned(lockfile.linkedMembers.moved());
        lockfile.linkedMembers.become(LinkedMembers.default());
        manager.lockfile.linkedMembers.become(old);
        // The lockfile's record of `trustedDependencies` doesn't decide either.
        const oldTrustedDependencies = lockfile.trustedDependencies;
        lockfile.trustedDependencies = null as Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null;
        manager.lockfile.trustedDependencies = oldTrustedDependencies;
        if (manager.subcommand === Subcommand.Dedupe) dedupeAfterDiffer(manager);
        if (manager.summary.changesResolutions()) directDepsBefore = DirectDependencies.snapshot(manager.lockfile);
        // Split-borrow `manager.lockfile` so the `StringBuilder`
        // (which owns `buffers.stringBytes` + `stringPool`) and the
        // remaining lockfile columns can coexist without raw-pointer
        // reborrows. `manager.{summary, known_npm_aliases,
        // patched_dependencies_to_remove}` are disjoint top-level
        // fields and can be accessed alongside `manager.lockfile`.
        const { summary, knownNpmAliases, patchedDependenciesToRemove } = manager;
        const [builder_, lf]: [Pinned<StringBuilder>, LockfileFields] = manager.lockfile.stringBuilderSplit();
        if (!hadAnyDiffs) {
          // always grab latest scripts for root package
          const next = maybeRoot.scripts.cloneInto(lockfile.buffers.stringBytes.bytes(), builder_);
          multiArrayListItemsScriptsMut(lf.packages)[0] = next;
          if (bareUpdate) {
            const plan = TransitiveUpdate.plan(manager, directDepsBefore);
            if (plan instanceof ThrownInstallErrorError) return plan;
            transitive = plan;
            const enqueue = transitive.enqueue(manager);
            if (enqueue instanceof ThrownInstallErrorError) return enqueue;
          }
        } else {
          // If you changed packages, we will copy over the new package from the new lockfile
          const newDependencies = maybeRoot.dependencies.get(lockfile.buffers.dependencies.all());
          let keptPruned: Pinned<Vec<[Pinned<Dependency>, u32]>>;
          if (summary.prunedWorkspaces.length === 0 && summary.secondEntries.length === 0) {
            keptPruned = new Vec<[Pinned<Dependency>, u32]>();
          } else {
            const dependencys = root.dependencies.get(lf.dependencies.all());
            const all = root.resolutions.get<u32>(lf.resolutions.all());
            const count = Math.min(dependencys.length, all.length);
            const vec = pinned(new Vec<[Pinned<Dependency>, u32]>());
            for (let item = 0; item < count; item++) {
              const dep = dependencys[item];
              const allItem = all[item];
              const x = item >>> 0;
              if (!summary.secondEntries.all().includes(x)) {
                if (!behaviorIsWorkspace(dep.behavior)) continue;
                const nameHash = dep.nameHash;
                if (!summary.prunedWorkspaces.all().includes(nameHash)) continue;
              }
              vec.push([dep.clone(), allItem]);
            }
            keptPruned = vec;
          }
          const off = lf.dependencies.length;
          const len = newDependencies.length + keptPruned.length;
          const oldResolutionsList = multiArrayListItemsResolutions(lf.packages)[0];
          const next = ExternalSlice.new<Pinned<Dependency>>(off, len);
          multiArrayListItemsDependenciesMut(lf.packages)[0] = next;
          const next2 = ExternalSlice.new<u32>(off, len);
          multiArrayListItemsResolutionsMut(lf.packages)[0] = next2;
          let x: Pinned<Vec<u64>>;
          if (!summary.overridesChanged) {
            x = new Vec<u64>();
          } else {
            const v = pinned(new Vec<u64>());
            lf.overrides.appendOverriddenNameHashes(v);
            lockfile.overrides.appendOverriddenNameHashes(v);
            sortSliceUnstableBy<u64>(v.all(), (a, b) => orderOf(a, b));
            v.dedup((x, y) => x === y);
            x = v;
          }
          const allNameHashes = x;
          const result = lockfile.overrides.clone(
            knownNpmAliases,
            lockfile.buffers.stringBytes.bytes(),
            builder_,
            dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
          );
          if (result instanceof ThrownInstallErrorError) return result;
          lf.overrides.become(result);
          const lockfileResult = lockfile.catalogs.clone(
            knownNpmAliases,
            lockfile.buffers.stringBytes.bytes(),
            builder_,
            dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
          );
          if (lockfileResult instanceof ThrownInstallErrorError) return lockfileResult;
          lf.catalogs.become(lockfileResult);
          lf.dependencies.reserve(len);
          lf.resolutions.reserve(len);
          // copy `oldResolutions` to a temporary Vec —
          // the slice indexes into `buffers.resolutions`, which we're
          // about to grow via spare-capacity writes / `set_len` below.
          const oldResolutions = pinned(vecCopied<u32>(oldResolutionsList.get<u32>(lf.resolutions.all())));
          // `extendFromFn`
          // writes into spare capacity then bumps `len`, so we
          // never form `&mut [T]` over uninitialized storage and never drop garbage.
          extendFromFn(lf.dependencies, len, given => Dependency.default2());
          extendFromFn(lf.resolutions, len, given => invalid_package_id);
          for (let i = 0; i < newDependencies.length; i++) {
            const newDep = newDependencies[i];
            const cloned = dependencyCloneIn(
              newDep,
              knownNpmAliases,
              lockfile.buffers.stringBytes.bytes(),
              builder_,
              dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
            );
            if (cloned instanceof ThrownInstallErrorError) return cloned;
            lf.dependencies.room[off + i] = cloned;
            if (mapping.room[i] !== invalid_package_id) lf.resolutions.room[off + i] = oldResolutions.room[mapping.room[i]];
          }
          const dependencys = keptPruned.all();
          for (let k = 0; k < dependencys.length; k++) {
            const [dep, res] = dependencys[k];
            const slot = off + newDependencies.length + k;
            lf.dependencies.room[slot] = dep;
            lf.resolutions.room[slot] = res;
          }
          const nextCloneInto = maybeRoot.scripts.cloneInto(lockfile.buffers.stringBytes.bytes(), builder_);
          multiArrayListItemsScriptsMut(lf.packages)[0] = nextCloneInto;
          // Update workspace paths
          lf.workspacePaths.reserve(lockfile.workspacePaths.len());
          lf.workspacePaths.clear();
          const all = lockfile.workspacePaths.keys.all();
          const lockfileAll = lockfile.workspacePaths.values.all();
          const count = Math.min(all.length, lockfileAll.length);
          for (let i = 0; i < count; i++) {
            const key = all[i];
            // The string offsets will be wrong so fix them
            const path = stringSlice(lockfileAll[i], lockfile.buffers.stringBytes.bytes());
            const str = builder_.append<SemverStringString, typeof OfU642>(path, OfU642);
            lf.workspacePaths.insert(key, str, ownHash3, ownEql2);
          }
          // Update workspace versions
          lf.workspaceVersions.reserve(lockfile.workspaceVersions.len());
          lf.workspaceVersions.clear();
          const all2 = lockfile.workspaceVersions.keys.all();
          const versionTypes = lockfile.workspaceVersions.values.all();
          const count2 = Math.min(all2.length, versionTypes.length);
          for (let i = 0; i < count2; i++) {
            const key = all2[i];
            // Copy version string offsets
            const version = versionTypes[i].append(lockfile.buffers.stringBytes.bytes(), builder_);
            lf.workspaceVersions.insert(key, version, ownHash3, ownEql2);
          }
          // Update patched dependencies
          const all3 = lockfile.patchedDependencies.keys.all();
          const patchedDeps = lockfile.patchedDependencies.values.all();
          const count3 = Math.min(all3.length, patchedDeps.length);
          for (let i = 0; i < count3; i++) {
            const key = all3[i];
            const value = patchedDeps[i];
            const gop = lf.patchedDependencies.entry(key, ownHash3, ownEql2);
            // ArrayHashMap getOrPut semantics → entry API approximation
            if (gop.kind === MapEntryKind.Vacant) {
              const v = gop.value;
              // gop.value_ptr.path = gop.value_ptr.path;
              // `PatchedDep` has private padding/hash fields,
              // so the `..Default.default()` struct-update form is rejected
              // outside its module. Build via `default()` + field stores.
              let new_ = PatchedDep.default2();
              const next = builder_.append<SemverStringString, typeof OfU642>(
                stringSlice(value.path, lockfile.buffers.stringBytes.bytes()),
                OfU642,
              );
              new_ = new_.withPath(next);
              const ref = new Ref<PatchedDep>(new_);
              ref.value = ref.value.setPatchfileHash(null);
              new_ = ref.value;
              v.map.pushEntry(v.key, new_, v.hash);
            } else {
              const o = gop.value;
              if (
                !isSame(
                  stringSlice(o.get().path, builder_.stringBytes.bytes()),
                  stringSlice(value.path, lockfile.buffers.stringBytes.bytes()),
                )
              ) {
                const next = builder_.append<SemverStringString, typeof OfU642>(
                  stringSlice(value.path, lockfile.buffers.stringBytes.bytes()),
                  OfU642,
                );
                const at = o.idx;
                o.map.values.room[at] = o.map.values.room[at].withPath(next);
                const at2 = o.idx;
                const ref = new Ref<PatchedDep>(o.map.values.room[at2]);
                ref.value = ref.value.setPatchfileHash(null);
                o.map.values.room[at2] = ref.value;
              }
            }
          }
          const keys = lf.patchedDependencies.getKeys();
          const toRemove = pinned(new Vec<u64>());
          for (const key of keys) {
            if (lockfile.patchedDependencies.containsKeyU64(key)) continue;
            toRemove.push(key);
          }
          for (const hash of toRemove.all()) {
            patchedDependenciesToRemove.insert_2(hash, true, u64Hash, idEq);
            lf.patchedDependencies.orderedRemove(hash, ownHash3, ownEql2);
          }
          manager.summary.overriddenNames.become(allNameHashes.clone());
          const rows = ExternalSlice.new<Pinned<Dependency>>(off, len);
          diffKeepWhileRefreshing(manager, 0, root.dependencies, rows);
          const invalidatesRows = (manager.summary.overridesChanged && allNameHashes.length !== 0) || manager.summary.catalogsChanged;
          let pinnedRows: Pinned<DynamicBitSet> = DynamicBitSet.default();
          if (bareUpdate) {
            const plan = TransitiveUpdate.plan(manager, directDepsBefore);
            if (plan instanceof ThrownInstallErrorError) return plan;
            transitive = plan;
            const enqueue = transitive.enqueue(manager);
            if (enqueue instanceof ThrownInstallErrorError) return enqueue;
            pinnedRows = enqueue;
          }
          const hasNewRows = manager.summary.add > 0 || manager.summary.update > 0;
          // Workspaces come first. A `catalog:` dependency that gets re-resolved below can
          // only link to a workspace that the root's own dependency on it has resolved.
          if (hasNewRows) {
            packageManagerGetCacheDirectory(manager);
            packageManagerGetTemporaryDirectory(manager);
            const all = mapping.all();
            const vec = pinned(new Vec<u32>());
            for (let item = 0; item < all.length; item++) {
              if (all[item] !== invalid_package_id) continue;
              const item2 = (off + (item >>> 0)) >>> 0;
              // Split this into two passes because the below may allocate memory or invalidate pointers
              const row = manager.lockfile.buffers.dependencies.room[item2];
              if (behaviorIsWorkspace(row.behavior) !== true) continue;
              vec.push(item2);
            }
            for (const row of vec.all()) enqueueRow(manager, row);
          }
          if (invalidatesRows) {
            const catalogsChanged = manager.summary.catalogsChanged;
            const catalogOverridden = pinned(new Vec<u64>());
            if (catalogsChanged) {
              manager.lockfile.overrides.appendCatalogValuedNameHashes(catalogOverridden);
              sortSliceUnstableBy<u64>(catalogOverridden.all(), (a, b) => orderOf(a, b));
              catalogOverridden.dedup((x, y) => x === y);
            }
            // `allNameHashes` is empty unless the overrides changed.
            reresolveOwnedRows(
              manager,
              pinnedRows,
              dependency =>
                !(searchBy(allNameHashes.all(), x => orderOf(x, dependency.nameHash)) instanceof ThrownUsize) ||
                (catalogsChanged && dependency.version.tag() === DependencyVersionTag.Catalog) ||
                !(searchBy(catalogOverridden.all(), x => orderOf(x, dependency.nameHash)) instanceof ThrownUsize),
            );
          }
          if (hasNewRows) {
            const all = mapping.all();
            const vec = pinned(new Vec<u32>());
            for (let item = 0; item < all.length; item++) {
              if (all[item] !== invalid_package_id) continue;
              const item2 = (off + (item >>> 0)) >>> 0;
              const row = manager.lockfile.buffers.dependencies.room[item2];
              if (behaviorIsWorkspace(row.behavior) !== false) continue;
              vec.push(item2);
            }
            for (const row of vec.all()) enqueueRow(manager, row);
          }
          for (const row of extensionRows.all()) {
            manager.lockfile.buffers.resolutions.room[row] = invalid_package_id;
            enqueueRow(manager, row);
          }
          if (manager.summary.update > 0) root.scripts = Scripts.default();
        }
      }
    } else {
      needsNewLockfile = true;
    }
  }
  const namedUpdate = manager.toUpdate && manager.updateRequests.length !== 0;
  let named: Pinned<NamedUpdates> = NamedUpdates.default();
  if (!needsNewLockfile) {
    if (namedUpdate) {
      const namedUpdates = enqueueNamedUpdates(manager, directDepsBefore, loadedLockfileName(loadResult));
      if (namedUpdates instanceof ThrownInstallErrorError) return namedUpdates;
      named = namedUpdates;
    }
    if (manager.auditFixPins.length !== 0) {
      const plannedFixes = enqueuePlannedFixes(manager);
      if (plannedFixes instanceof ThrownInstallErrorError) return plannedFixes;
    }
  }
  if (needsNewLockfile) {
    if (namedUpdate)
      rejectUnknownUpdateRequests(
        manager,
        loadedLockfileName(loadResult),
        (given, request) => request.eString === null,
        given => false,
      );
    const newLockfileAndEnqueue = createNewLockfileAndEnqueue(manager, loadResult, rootPackageJsonPath, logLevel);
    if (newLockfileAndEnqueue instanceof ThrownInstallErrorError) return newLockfileAndEnqueue;
    root = newLockfileAndEnqueue;
  } else {
    const keys = pinned(vecCopied<u64>(manager.lockfile.patchedDependencies.getKeys()));
    for (const key of keys.all()) {
      const task = PatchTask.newCalcPatchHash(manager, key, null);
      enqueuePatchTaskPre(manager, task);
    }
    // Anything that needs to be downloaded from an update needs to be scheduled here
    drainDependencyList(manager);
  }
  // When everything came from the cache, the peers usually do too. Resolving them here keeps
  // such an install from announcing a round of downloads that never happens.
  if (pendingTaskCount(manager) === 0) {
    const peersWithoutWaiting = resolvePeersWithoutWaiting(manager);
    if (peersWithoutWaiting instanceof ThrownInstallErrorError) return peersWithoutWaiting;
  }
  // `TransitiveUpdate.plan` only saw the versions in bun.lock. A direct dependency that `--latest`
  // moves to a new major can have different dependencies and peer ranges.
  const movedDirect =
    bareUpdate && doUpdateToLatest(manager.options.do_) && !doUpdateDirectOnly(manager.options.do_) ? directDepsBefore : null;
  if (pendingTaskCount(manager) > 0 || manager.peerDependencies.count > 0 || named.latestRows.length !== 0 || movedDirect !== null) {
    const pendingTasks = resolvePendingTasks(manager, root, logLevel, named, movedDirect);
    if (pendingTasks instanceof ThrownInstallErrorError) return pendingTasks;
  }
  if (
    manager.summary.changesResolutions() &&
    !enableFrozenLockfile(manager.options.enable) &&
    reresolveLinksToDroppedWorkspaces(manager) &&
    (pendingTaskCount(manager) > 0 || manager.peerDependencies.count > 0)
  ) {
    const room = pinned(NamedUpdates.default());
    const pendingTasks = resolvePendingTasks(manager, root, logLevel, room, null);
    if (pendingTasks instanceof ThrownInstallErrorError) return pendingTasks;
  }
  // With `--depth 0`, a transitive dependency that shared the old package with a moved dependency
  // stays where it is.
  const directOnly = doUpdateDirectOnly(manager.options.do_);
  directDepsBefore.redirectDependents(manager.lockfile, directOnly);
  transitive.redirectDependents(manager.lockfile);
  redirectMovedEdges(manager.lockfile, named.moved_.all(), directOnly);
  // `bun audit fix` moved its rows to the fixed versions on purpose.
  const subcommand = manager.subcommand;
  if (!(subcommand === Subcommand.Dedupe || subcommand === Subcommand.Audit)) collapseAppended(manager);
  logHeld(manager);
  transitive.printPlan(manager, directDepsBefore, named.moved_.all());
  printKeptPatched(manager);
  warnUncheckedSources(manager);
  const hadErrorsBeforeCleaningLockfile = logMut(manager).hasErrors();
  if (logMut(manager).print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
  logMut(manager).reset();
  refuseDeclaredPositionals(manager);
  foldResolvedPositionals(manager);
  const lockfileBeforeClean = cleanLockfile(manager, logLevel);
  if (lockfileBeforeClean instanceof ThrownInstallErrorError) return lockfileBeforeClean;
  if (!manager.options.dryRun) {
    coreOutputFlush();
    warnOrphanedPatches(manager);
  }
  const requestsRemovedFromLockfile =
    manager.subcommand === Subcommand.Remove ? countRequestsRemovedFromLockfile(manager, lockfileBeforeClean) : 0;
  if (manager.lockfile.packages.len > 0) {
    root = new Package<u64>(
      manager.lockfile.packages.name.room[0],
      manager.lockfile.packages.nameHash.room[0],
      manager.lockfile.packages.resolution.room[0].copy(),
      manager.lockfile.packages.dependencies.room[0],
      manager.lockfile.packages.resolutions.room[0],
      manager.lockfile.packages.meta.room[0].copy(),
      manager.lockfile.packages.bin.room[0],
      manager.lockfile.packages.scripts.room[0],
    ).copy();
    // prevent redundant errors
    if (manager.updateRequests.some(x => x.failed)) return new ThrownInstallErrorError(failedRequestError());
    verifyResolutions(manager, logLevel);
    let movedByOverrides: Pinned<Vec<u32>> = new Vec<u32>();
    const synced = editAfterResolve(manager);
    if (synced instanceof ThrownInstallErrorError) return synced;
    if (synced.links) {
      // Removes the registry packages that were resolved for rows that now link a workspace.
      manager.lockfile.markLoadedPackages();
      const lockfile = cleanLockfile(manager, logLevel);
      if (lockfile instanceof ThrownInstallErrorError) return lockfile;
      root = new Package<u64>(
        manager.lockfile.packages.name.room[0],
        manager.lockfile.packages.nameHash.room[0],
        manager.lockfile.packages.resolution.room[0].copy(),
        manager.lockfile.packages.dependencies.room[0],
        manager.lockfile.packages.resolutions.room[0],
        manager.lockfile.packages.meta.room[0].copy(),
        manager.lockfile.packages.bin.room[0],
        manager.lockfile.packages.scripts.room[0],
      ).copy();
    }
    // A frozen install takes the versions that the lockfile has.
    const isFrozen = enableFrozenLockfile(manager.options.enable) && loadResult.kind !== LoadResultKind.NotFound;
    if (!manager.lockfile.overrides.isEmpty() && !manager.options.dryRun && !isFrozen) {
      const outside = pinned(rowsOutsideOverrides(manager.lockfile));
      if (outside.length !== 0) {
        const reresolveRowsOutsideOverrides2 = reresolveRowsOutsideOverrides(
          manager,
          outside,
          rootPackageJsonPath,
          root,
          lockfileBeforeClean,
          logLevel,
        );
        if (reresolveRowsOutsideOverrides2 instanceof ThrownInstallErrorError) return reresolveRowsOutsideOverrides2;
        movedByOverrides = reresolveRowsOutsideOverrides2;
        hadAnyDiffs ||= movedByOverrides.length !== 0;
      }
    }
    if (manager.options.securityScanner !== null) {
      // Another package manager's lockfile doesn't say what the scanner has already seen.
      const loadedBunLockfile = lockfileBeforeClean.loadedPackageCount > 0 && loadResultMigratedFrom(loadResult) === null;
      runSecurityScanner(manager, originalCwd, lockfileBeforeClean, named.moved_.all(), movedByOverrides, loadedBunLockfile);
    }
  }
  // append scripts to lockfile before generating new metahash
  loadRootLifecycleScripts(manager, root);
  const clearRootLifecycleScripts = pinned(
    guard<PackageManager>(manager, manager2 => {
      manager2.rootLifecycleScripts = null;
    }),
  );
  try {
    const manager: PackageManager | null = clearRootLifecycleScripts.value;
    if (manager === null) unreachable();
    const rootScripts = manager.rootLifecycleScripts;
    if (rootScripts !== null) rootScripts.appendToLockfile(manager.lockfile);
    const lockfile = manager.lockfile;
    const packages = lockfile.packages;
    const stringBytes = lockfile.buffers.stringBytes.bytes();
    const lockfileScripts = lockfile.scripts;
    const end = packages.len;
    for (let pkgI = 0; pkgI < end; pkgI++) {
      const resolution = pinned(multiArrayListItemsResolution(packages)[pkgI].copy());
      if (resolution.tag !== TAG_Workspace) continue;
      const meta = pinned(multiArrayListItemsMeta(packages)[pkgI].copy());
      if (!meta.getHasInstallScript()) continue;
      const scripts = multiArrayListItemsScripts(packages)[pkgI];
      const addNodeGyp = !scripts.hasAny();
      const scriptEntries = scripts.getScriptEntries(stringBytes, TAG_Workspace, addNodeGyp);
      const firstIndex = scriptEntries[0];
      const entries: Lasting<(Bytes | null)[]> = scriptEntries[2].slice();
      // -1: its only scripts are preprepare or postprepare, which do not run for a workspace.
      if (firstIndex !== -1) {
        for (let i = 0; i < 6; i++) {
          const maybeEntry = entries[i];
          if (maybeEntry !== null) lockfileScripts.hookMut(i).push(maybeEntry);
        }
      }
    }
    if (manager.options.global) {
      const globalDir = setupGlobalDir(manager, ctx);
      if (globalDir instanceof ThrownInstallErrorError) return globalDir;
    }
    const packagesLenBeforeInstall = manager.lockfile.packages.len;
    if (enableFrozenLockfile(manager.options.enable) && loadResult.kind !== LoadResultKind.NotFound) {
      block: {
        let changedSection = frozenChangedSection(manager, rootPackageJsonPath);
        if (changedSection === null) {
          // Only an install stores a hash in bun.lockb. The hash covers lifecycle scripts
          // too.
          if (
            loadResultLoadedFromTextLockfile(loadResult) ||
            loadResultMigratedFrom(loadResult) !== null ||
            isSame(manager.lockfile.metaHash, zeros(32))
          ) {
            if (handleOom<boolean>(eql(manager.lockfile, lockfileBeforeClean, lockfileBeforeClean.loadedPackageCount))) break block;
          } else {
            const result = manager.lockfile.hasMetaHashChanged(
              verboseInstall() || doPrintMetaHashString(manager.options.do_),
              packagesLenBeforeInstall,
            );
            if (!(result instanceof ThrownInstallErrorError ? false : result)) break block;
          }
        }
        if (changedSection === null && manager.summary.firstChange !== null) changedSection = "dependencies";
        if (logLevel !== LogLevel.Silent) {
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} lockfile had changes, but lockfile is frozen\n`);
          const section = changedSection;
          if (section !== null) {
            const lockfileName = loadedLockfileName(loadResult);
            const change = manager.summary.firstChange;
            if (change !== null && section === "dependencies") {
              printTintedTo(
                Destination.Stderr,
                c =>
                  `${c.blue}note${c.r}${c.d}:${c.r} ${section} in package.json changed since ${lockfileName} was saved: ${displayed(change)}\n`,
              );
            } else if (enableColorFor(Destination.Stderr)) {
              printTo(
                Destination.Stderr,
                `\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ${section} in package.json changed since ${lockfileName} was saved\n`,
              );
            } else {
              printTo(Destination.Stderr, `note: ${section} in package.json changed since ${lockfileName} was saved\n`);
            }
          }
          printTintedTo(
            Destination.Stderr,
            c => `${c.blue}note${c.r}${c.d}:${c.r} try re-running without ${c.d}--frozen-lockfile${c.r} and commit the updated lockfile\n`,
          );
        }
        bunCoreGlobalCrash();
      }
    }
    if (enableFrozenLockfile(manager.options.enable) && !doSaveLockfile(manager.options.do_)) {
      const source: string | null = loadResultMigratedFrom(loadResult);
      if (source !== null) noteMigratedLockfileNotSaved(manager, source);
    }
    // Every check that can stop the install has passed, so the patch file can be written. An
    // install that logged errors stops here instead and writes nothing.
    if (hadErrorsBeforeCleaningLockfile && manager.options.patchFeatures.kind === PatchFeaturesKind.Commit) bunCoreGlobalCrash();
    const pendingPatch = writePendingPatch(manager);
    if (pendingPatch instanceof ThrownInstallErrorError) return pendingPatch;
    // BACKREF: `manager.lockfile` is a `Box<Lockfile>` whose allocation is
    // never replaced for the remainder of this function (only its fields
    // mutate). Wrap once as `ParentRef` so the two `saveLockfile` read sites
    // below deref through the safe abstraction instead of per-site raw deref.
    const lockfileBeforeInstall = newParentRef<Lockfile>(manager.lockfile);
    const saveFormat = loadResultSaveFormat(loadResult, manager.options);
    if (manager.options.lockfileOnly) {
      if (logLevel !== LogLevel.Silent) {
        if (logMut(manager).print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
      }
      if (hadErrorsBeforeCleaningLockfile || logMut(manager).hasErrors()) bunCoreGlobalCrash();
      // save the lockfile and exit. make sure metahash is generated for binary lockfile
      const lockfileOnly = saveLockfileOnly(
        manager,
        ctx,
        loadResult,
        saveFormat,
        hadAnyDiffs,
        lockfileBeforeInstall,
        packagesLenBeforeInstall,
        logLevel,
      );
      if (lockfileOnly instanceof ThrownInstallErrorError) return lockfileOnly;
      return true;
    }
    const filters = getWorkspaceFilters(manager, originalCwd);
    if (filters instanceof ThrownInstallErrorError) return filters;
    const [workspaceFilters, installRootDependencies] = filters;
    // `workspaceFilters` drops at end of scope
    const isolated =
      NodeLinker.Isolated ===
      resolveNodeLinker(
        manager.options.nodeLinker,
        configVersion,
        !loadResultMigratedFromNpm(loadResult) && manager.lockfile.workspacePaths.len() > 0,
      );
    let removesCollapsedCopies: boolean = false;
    let installSummary: Pinned<Summary>;
    if (!doInstallPackages(manager.options.do_)) {
      installSummary = Summary.default();
    } else {
      removeStaleFolder(manager);
      beginLinkingForBunx(rootPackageJsonPath, hadErrorsBeforeCleaningLockfile);
      // Every workspace is a root dependency, so without a diff the workspace set is unchanged.
      if (hadAnyDiffs) removeStaleWorkspaceLinks(lockfileBeforeClean, manager.lockfile);
      const warnIncorrectPeers2 =
        logLevelIsVerbose(logLevel) &&
        manager.options.localPackageFeatures.peerDependencies &&
        (hadAnyDiffs || manager.toUpdate || manager.updateRequests.length !== 0 || loadResult.kind !== LoadResultKind.Ok);
      let summary: Pinned<Summary>;
      if (isolated) {
        summary = installIsolatedPackages(manager, installRootDependencies, workspaceFilters.all(), null, warnIncorrectPeers2);
      } else {
        const hoistedPackages = installHoistedPackages(manager, workspaceFilters.all(), installRootDependencies, logLevel, null);
        if (hoistedPackages instanceof ThrownInstallErrorError) return hoistedPackages;
        summary = hoistedPackages;
      }
      const more = reportOfflineMisses(manager, summary.offlineMisses, [0], isolated);
      summary.fail = (summary.fail + more) >>> 0;
      if (!isolated && warnIncorrectPeers2) {
        const served = pinned(servedPeers(manager.lockfile));
        warnIncorrectPeers(manager, served.all());
      }
      // `bun install --filter` must not touch the folders of the workspaces that it leaves out.
      const holds =
        summary.fail === 0 &&
        (workspaceFilters.length === 0 || manager.filteredLinkTargets !== null) &&
        (hadAnyDiffs ||
          manager.subcommand === Subcommand.Dedupe ||
          manager.subcommand === Subcommand.Audit ||
          manager.subcommand === Subcommand.Update);
      removesCollapsedCopies = holds;
      installSummary = summary;
    }
    const holds =
      doInstallPackages(manager.options.do_) &&
      (installSummary.success > 0 || hadAnyDiffs || manager.updateRequests.length !== 0 || loadResult.kind !== LoadResultKind.Ok);
    if (holds) warnUnsupportedPlatform(manager, workspaceFilters.all(), installRootDependencies);
    if (logLevel !== LogLevel.Silent) {
      if (logMut(manager).print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
    }
    if (hadErrorsBeforeCleaningLockfile || logMut(manager).hasErrors()) bunCoreGlobalCrash();
    // Deleted in the background while the rest of this function runs. The end of the function waits
    // for the deletion.
    const oldModules = installSummary.oldModules;
    const oldModulesRemoval: Pinned<OldModulesRemoval> | null =
      oldModules !== null && installSummary.fail === 0 ? oldModulesRemove(oldModules) : null;
    try {
      let didMetaHashChange = !enableFrozenLockfile(manager.options.enable);
      if (didMetaHashChange) {
        if (loadResultLoadedFromTextLockfile(loadResult) && saveFormat === LockfileFormat.Text) {
          // If the lockfile was frozen, we already checked it
          // pnpm-lock.yaml counts as text and can be saved as bun.lockb, which stores the hash.
          didMetaHashChange = !eql(manager.lockfile, lockfileBeforeClean, lockfileBeforeClean.loadedPackageCount);
        } else {
          const result = manager.lockfile.hasMetaHashChanged(
            verboseInstall() || doPrintMetaHashString(manager.options.do_),
            Math.min(packagesLenBeforeInstall, manager.lockfile.packages.len),
          );
          if (result instanceof ThrownInstallErrorError) return result;
          didMetaHashChange = result;
        }
      }
      // It's unnecessary work to re-save the lockfile if there are no changes.
      // A loaded text lockfile is never re-saved just to bump its version: an
      // existing `bun.lock` keeps the version it was written with.
      // check `saveLockfile` after checking if loaded from binary and save format is text
      // because `saveLockfile` is set to false for `--frozen-lockfile`
      const shouldSaveLockfile =
        (!manager.options.dryRun && convertsBinaryLockfileToText(loadResult, saveFormat)) ||
        holdsFor(
          doSaveLockfile(manager.options.do_) &&
            holdsFor(
              didMetaHashChange ||
                hadAnyDiffs ||
                manager.updateRequests.length !== 0 ||
                (loadResult.kind === LoadResultKind.Ok &&
                  (loadResult.value.serializerResult.packagesNeedUpdate || loadResult.value.serializerResult.migratedFromLockbV2)),
              it => it || manager.lockfile.isEmpty() || enableForceSaveLockfile(manager.options.enable),
            ),
          it => it,
        );
      if (shouldSaveLockfile) {
        writeMigrated(manager);
        saveLockfile(
          manager,
          loadResult,
          saveFormat,
          hadAnyDiffs,
          parentRefGet<Lockfile>(lockfileBeforeInstall),
          packagesLenBeforeInstall,
          logLevel,
        );
      }
      // Before root lifecycle scripts, which exit the process on failure.
      const managerFlush = packageManagerPackageJsonWriteBackFlush(manager);
      if (managerFlush instanceof ThrownInstallErrorError) return managerFlush;
      // These folders are removed only after the save. If the save fails, bun exits above, and
      // bun.lock and package.json still refer to them.
      if (removesCollapsedCopies && isolated) unlinkDroppedDependencies(manager, lockfileBeforeClean);
      else if (removesCollapsedCopies) removeCollapsedCopies(manager, lockfileBeforeClean);
      const runsRootScripts = doRunScripts(manager.options.do_) && installRootDependencies && !manager.options.global;
      // `skipped > 0` means part of an earlier install is still on disk.
      if (installSummary.places.length !== 0 && installSummary.success > 0 && installSummary.skipped > 0 && installSummary.fail === 0) {
        const places = pinned(installSummary.places.taken());
        removeCopiesOfTheOlderLayout(manager, installRootDependencies, workspaceFilters.all(), places);
      }
      if (manager.options.global && doInstallPackages(manager.options.do_)) linkFreeGlobalBins(manager.lockfile, manager.options.binPath);
      if (needsNewLockfile) manager.summary.add = manager.lockfile.packages.len >>> 0;
      if (doSaveYarnLock(manager.options.do_)) {
        const writeYarnLock = writeYarnLockWithProgress(manager, logLevel);
        if (writeYarnLock instanceof ThrownInstallErrorError) return writeYarnLock;
      }
      if (runsRootScripts) {
        const rootLifecycleScripts = runRootLifecycleScripts(manager, logLevel);
        if (rootLifecycleScripts instanceof ThrownInstallErrorError) return rootLifecycleScripts;
      }
      if (logLevel !== LogLevel.Silent) {
        const managerPrintInstallSummary = printInstallSummary(
          manager,
          ctx,
          installSummary,
          didMetaHashChange,
          requestsRemovedFromLockfile,
          logLevel,
        );
        if (managerPrintInstallSummary instanceof ThrownInstallErrorError) return managerPrintInstallSummary;
      }
      if (installSummary.fail > 0) manager.anyFailedToInstall = true;
      coreOutputFlush();
      return true;
    } finally {
      if (oldModulesRemoval !== null) oldModulesRemoval.drop();
    }
  } finally {
    clearRootLifecycleScripts.drop_2();
  }
}

class RunAndWaitClosure<CHECK_PEERS extends Exact<boolean>, ONLY_PRE_PATCH extends Exact<boolean>> implements Value {
  constructor(
    public err: InstallErrorError | null,
    /**
     * The wait also ends once only the deferred peers are left to resolve. The tarballs that are
     * still being downloaded then do not hold up the requests that the peers need.
     */
    public stopsForPeers: boolean,
    readonly checkPeers: CHECK_PEERS,
    readonly onlyPrePatch: ONLY_PRE_PATCH,
  ) {}

  static isDone<CHECK_PEERS extends boolean, ONLY_PRE_PATCH extends boolean>(
    closure: Pinned<RunAndWaitClosure<CHECK_PEERS, ONLY_PRE_PATCH>>,
    this_: PackageManager,
  ): boolean {
    for (;;) {
      if (closure.checkPeers) {
        const result = this_.processPeerDependencyList();
        if (result instanceof ThrownInstallErrorError) {
          const err = result.error;
          closure.err = err;
          return true;
        }
      }
      drainDependencyList(this_);
      const logLevel = this_.options.logLevel;
      const result = runTasks(this_, { kind: CallerKind.Resolver }, closure.checkPeers, logLevel);
      if (result instanceof ThrownInstallErrorError) {
        const err = result.error;
        closure.err = err;
        return true;
      }
      // `runTasks` can resolve a package whose deferred peers create no
      // new async task (e.g. its tarball is already extracted). With zero
      // pending tasks nothing wakes this loop again, so drain the peer
      // queue now instead of sleeping on a wakeup that never comes.
      if (closure.checkPeers && this_.hasPeersToProcess()) continue;
      break;
    }
    if (closure.onlyPrePatch) {
      const pendingPatch = this_.pendingPreCalcHashesAt[0];
      return pendingPatch === 0;
    }
    const pendingTasks = pendingTaskCount(this_);
    if (verboseInstall() && pendingTasks > 0) {
      if (hasEnoughTimePassedBetweenWaitingMessages(this_)) {
        printTintedTo(Destination.Stderr, c => `${c.d}[PackageManager]${c.r} waiting for ${pendingTasks} tasks\n`);
      }
    }
    return pendingTasks === 0 || (closure.stopsForPeers && this_.isReadyForPeers());
  }

  static runAndWait<CHECK_PEERS extends Exact<boolean>, ONLY_PRE_PATCH extends Exact<boolean>>(
    this_: PackageManager,
    stopsForPeers: boolean,
    checkPeers: CHECK_PEERS,
    onlyPrePatch: ONLY_PRE_PATCH,
  ): true | ThrownInstallErrorError {
    "use inline";
    const closure = pinned(new RunAndWaitClosure<CHECK_PEERS, ONLY_PRE_PATCH>(/* err */ null, stopsForPeers, checkPeers, onlyPrePatch));
    sleepUntil(this_, this2 => RunAndWaitClosure.isDone(closure, this2));
    const err = closure.err;
    if (err !== null) return new ThrownInstallErrorError(err);
    return true;
  }
}

function waitForCalcingPatchHashes(this_: PackageManager): true | ThrownInstallErrorError {
  return RunAndWaitClosure.runAndWait(this_, false, false, true);
}

export function waitForEverythingExceptPeers(this_: PackageManager): true | ThrownInstallErrorError {
  return RunAndWaitClosure.runAndWait(this_, false, false, false);
}

function waitUntilReadyForPeers(this_: PackageManager): true | ThrownInstallErrorError {
  return RunAndWaitClosure.runAndWait(this_, true, false, false);
}

function waitForPeers(this_: PackageManager): true | ThrownInstallErrorError {
  return RunAndWaitClosure.runAndWait(this_, false, true, false);
}

function printInstallSummary(
  this_: PackageManager,
  ctx: ContextData,
  installSummary: Pinned<Summary>,
  didMetaHashChange: boolean,
  requestsRemovedFromLockfile: u32,
  logLevel: LogLevel,
): true | ThrownInstallErrorError {
  "use cold";
  using guard = flushGuard();
  let printedTimestamp: boolean = false;
  if (doSummary(this_.options.do_)) {
    if (this_.subcommand === Subcommand.Dedupe) {
      printDedupeSummary(this_, installSummary.success, ctx.startTime);
      if (installSummary.fail > 0) printSummaryFailed(installSummary);
      return true;
    }
    if ((this_.subcommand as Subcommand) === Subcommand.Update && this_.options.dryRun) return true;
    const result = printSummaryTree(this_, installSummary, logLevel);
    if (result instanceof ThrownInstallErrorError) return result;
    const printRemoved = (this_.subcommand as Subcommand) === Subcommand.Remove && this_.summary.remove > 0 && installSummary.success === 0;
    if ((this_.subcommand as Subcommand) === Subcommand.Remove) this_.summary.remove = requestsRemovedFromLockfile;
    if (!didMetaHashChange) {
      this_.summary.remove = 0;
      this_.summary.add = 0;
      this_.summary.update = 0;
    }
    if (printRemoved) printRemovedRows(this_);
    if (installSummary.success > 0) {
      printSummaryInstalled(this_, ctx.startTime, installSummary);
      printedTimestamp = true;
    } else if (this_.summary.remove > 0) {
      printSummaryRemoved(this_, ctx.startTime, installSummary);
      printedTimestamp = true;
    } else if (
      (installSummary.skipped > 0 || this_.options.filterPatterns.length !== 0) &&
      installSummary.fail === 0 &&
      (this_.updateRequests.length === 0 || (this_.subcommand as Subcommand) === Subcommand.Update)
    ) {
      // Hot no-op path (install/fastify bench): kept inline.
      const count = this_.lockfile.packages.len >>> 0;
      const note =
        (this_.subcommand as Subcommand) === Subcommand.Update && this_.wrotePackageJson ? "up to date, package.json synced" : "no changes";
      if (count !== installSummary.skipped) {
        const p = installSummary.skipped === 1 ? "" : "s";
        const p2 = count === 1 ? "" : "s";
        const installSummaryP = installSummary.skipped;
        printTintedTo(
          Destination.Stdout,
          c => `Checked ${c.green}${installSummaryP} install${p}${c.r} across ${count} package${p2} ${c.d}(${note})${c.r} `,
        );
      } else {
        const p = installSummary.skipped === 1 ? "" : "s";
        const installSummaryP = installSummary.skipped;
        printTintedTo(
          Destination.Stdout,
          c => `${c.r}${c.green}Done${c.r}! Checked ${installSummaryP} package${p}${c.r} ${c.d}(${note})${c.r} `,
        );
      }
      printStartEndStdout(ctx.startTime, nanoTimestamp());
      printedTimestamp = true;
      printBlockedPackagesInfo(installSummary, this_.options.global);
    }
    if (installSummary.fail > 0) printSummaryFailed(installSummary);
  }
  if (doSummary(this_.options.do_) && !printedTimestamp) printSummaryTimingFallback(ctx.startTime);
  return true;
}

function printSummaryTree(this_: PackageManager, installSummary: Pinned<Summary>, logLevel: LogLevel): true | ThrownInstallErrorError {
  "use cold";
  // `Tree.print` reads `manager.{subcommand, workspace_name_hash, update_target_workspaces, updating_packages}` and writes `manager.{track_installed_bin, kept_patched_text, manifests}`, none overlapping the `Printer`'s `lockfile` / `options` / `updateRequests` borrows.
  const mgr: PackageManager | null = this_;
  // `mgr` is the sole provenance root from here through the `Tree.print`
  // call; the `Printer` reborrows shared `lockfile` / `options` /
  // `updateRequests`, and the `&mut *mgr` passed to `Tree.print` only
  // touches disjoint `PackageManager` fields. Wrapped once as `ParentRef`
  // so the three read-only field reborrows go through safe `Deref`
  // instead of three per-site raw projections. Safe `From<NonNull>`
  // construction — `mgr` was just derived from `&mut *this`.
  const mgrRef = parentRefFrom(mgr);
  const lockfile = parentRefGet(mgrRef).lockfile;
  const options = parentRefGet(mgrRef).options;
  const updates = parentRefGet(mgrRef).updateRequests;
  const printer = new Printer(lockfile, options, installSummary.successfullyInstalled, updates);
  coreOutputFlush();
  // Ensure at this point buffering is enabled.
  // We deliberately do not disable it after this.
  enableBuffering();
  return print(printer, mgr, new Ref<Pinned<Writer>>(writerBuffered()), logLevel, enableAnsiColorsStdout());
}

function printSummaryInstalled(this_: PackageManager, startTime: Wide, installSummary: Pinned<Summary>): void {
  "use cold";
  // bun add: it's confusing when it shows 3 packages and says it installed 1
  const pkgsInstalled =
    this_.subcommand === Subcommand.Add ? Math.max(installSummary.success, this_.updateRequests.length) : installSummary.success;
  const p = pkgsInstalled === 1 ? "" : "s";
  printTintedTo(Destination.Stdout, c => `${c.green}${pkgsInstalled}${c.r} package${p}${c.r} installed `);
  printStartEndStdout(startTime, nanoTimestamp());
  printBlockedPackagesInfo(installSummary, this_.options.global);
  if (this_.summary.remove > 0) {
    const p = this_.summary.remove;
    printTintedTo(Destination.Stdout, c => `Removed: ${c.cyan}${p}${c.r}\n`);
  }
}

function printRemovedRows(this_: PackageManager): void {
  "use cold";
  for (const request of this_.updateRequests) {
    const p = request.name;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.red}-${c.r} ${asUtf8(p)}\n`);
  }
}

/** The differ's `summary.remove` counts names removed from a package.json; the removed count line only counts the requests that left bun.lock. */
function countRequestsRemovedFromLockfile(manager: PackageManager, beforeClean: Lockfile): u32 {
  "use cold";
  const before = multiArrayListItemsNameHash(beforeClean.packages);
  const after = multiArrayListItemsNameHash(manager.lockfile.packages);
  const all = manager.updateRequests;
  let count = 0;
  for (const item of all) {
    if (!(before.includes(item.nameHash) && !after.includes(item.nameHash))) continue;
    count++;
  }
  return count >>> 0;
}

function printSummaryRemoved(this_: PackageManager, startTime: Wide, installSummary: Pinned<Summary>): void {
  "use cold";
  const p = this_.summary.remove === 1 ? "" : "s";
  const p2 = this_.summary.remove;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.b}${p2}${c.r} package${p} removed `);
  printStartEndStdout(startTime, nanoTimestamp());
  printBlockedPackagesInfo(installSummary, this_.options.global);
}

function printSummaryFailed(installSummary: Pinned<Summary>): void {
  "use cold";
  const p = installSummary.fail === 1 ? "" : "s";
  const installSummaryP = installSummary.fail;
  printTintedTo(Destination.Stdout, c => `${c.r}Failed to install ${c.red}${c.b}${installSummaryP}${c.r} package${p}\n`);
  coreOutputFlush();
}

function printSummaryTimingFallback(startTime: Wide): void {
  "use cold";
  printStartEndStdout(startTime, nanoTimestamp());
  printTintedTo(Destination.Stdout, c => `${c.d} done${c.r}\n`);
}

function printBlockedPackagesInfo(summary: Pinned<Summary>, global: boolean): void {
  "use cold";
  const packagesCount = summary.packagesWithBlockedScripts.len();
  let scriptsCount: usize = 0;
  for (const count of summary.packagesWithBlockedScripts.getValues<usize, Vec<usize>, usize>()) scriptsCount += count;
  // if packages_count is greater than 0, scripts_count must also be greater than 0.
  // if scripts_count is 1, it's only possible for packages_count to be 1.
  if (packagesCount > 0) {
    const p = scriptsCount > 1 ? "s" : "";
    const p2 = global ? "-g " : "";
    const p3 = scriptsCount;
    printTintedTo(Destination.Stdout, c => `\n\n${c.d}Blocked ${p3} postinstall${p}. Run \`bun pm ${p2}untrusted\` for details.${c.r}\n`);
    return;
  }
  printTintedTo(Destination.Stdout, c => `${c.r}\n`);
}

/**
 * Both linkers skip packages that can't run on the target platform. This warns about the ones that
 * the project requires.
 */
function warnUnsupportedPlatform(
  manager: PackageManager,
  workspaceFilters: Lasting<WorkspaceFilter[]>,
  installRootDependencies: boolean,
): void {
  "use cold";
  const { lockfile, options } = manager;
  const pkgs = lockfile.packages;
  const dependencies = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const list = multiArrayListItemsDependencies(pkgs)[0];
  const from = list.off;
  const end = (list.off + list.len) >>> 0;
  const all: Lasting<u32[]> = installRootDependencies ? [0] : [];
  const warned = pinned(new Vec<u32>());
  const vec = pinned(new Vec<u32>());
  vec.add(all);
  for (let depId = from; depId < end; depId++) {
    if (!behaviorIsWorkspace(dependencies[depId].behavior)) continue;
    const room = pinned(Linked.default());
    if (!!isFilteredDependencyOrWorkspace(depId, 0, workspaceFilters, installRootDependencies, manager, lockfile, resolutions, room))
      continue;
    vec.push(resolutions[depId]);
  }
  for (const part of vec.all()) {
    const list = multiArrayListItemsDependencies(pkgs)[part];
    const fromOff = list.off;
    const end = (list.off + list.len) >>> 0;
    for (let row = fromOff; row < end; row++) {
      const dep = dependencies[row];
      const id = resolutions[row];
      if (
        id >= pkgs.len ||
        behaviorIsOptional(dep.behavior) ||
        behaviorIsOptionalPeer(dep.behavior) ||
        !behaviorIsPlaced(dep.behavior, options.localPackageFeatures) ||
        warned.all().includes(id)
      )
        continue;
      const meta = multiArrayListItemsMeta(pkgs)[id];
      const wants: Gc<Ref<string>> = new Ref<string>("");
      if (!operatingSystemIsMatch(meta.os, options.os)) {
        wants.value += "os ";
        negatableToJson<OperatingSystem>(
          meta.os,
          new StringAsWrite_2(new ToRef<string>(wants)),
          operatingSystemNameMapKvs,
          operatingSystemNegatableEnumHas,
        );
      }
      if (!architectureIsMatch(meta.arch, options.cpu)) {
        wants.value += wants.value === "" ? "cpu " : ", cpu ";
        negatableToJson<Architecture>(
          meta.arch,
          new StringAsWrite_2(new ToRef<string>(wants)),
          architectureNameMapKvs,
          architectureNegatableEnumHas,
        );
      }
      if (wants.value === "") continue;
      warned.push(id);
      const mut = logMut(manager);
      mut.addWarningFmt(
        null,
        LOC_EMPTY,
        `skipping ${displayed(stringFmt(multiArrayListItemsName(pkgs)[id], stringBuf))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(multiArrayListItemsResolution(pkgs)[id].fmt(stringBuf, PathSep.Auto)), f, redactedFmt))}: unsupported platform (wants ${wants.value})`,
      );
    }
  }
}

function getWorkspaceFilters(
  manager: PackageManager,
  originalCwd: Bytes,
): [Pinned<Vec<WorkspaceFilter>>, boolean] | ThrownInstallErrorError {
  let ids: Pinned<Vec<u32>>;
  if (manager.subcommand === Subcommand.Install) {
    if (manager.options.filterPatterns.length === 0) return [new Vec<WorkspaceFilter>(), true];
    ids = WorkspaceFilter.selectWorkspaces(manager.lockfile, manager.options.filterPatterns, originalCwd);
  } else {
    const targets = manager.filteredLinkTargets;
    if (targets === null) return [new Vec<WorkspaceFilter>(), true];
    ids = targets.packageIds(manager.lockfile);
  }
  const filters = pinned(vecOf([WorkspaceFilter.fromIds(ids)]));
  const installRootDependencies = WorkspaceFilter.isSelected(filters.all(), 0);
  return [filters, installRootDependencies];
}

function frozenChangedSection(manager: PackageManager, rootPackageJsonPath: Bytes): string | null {
  if (manager.summary.overridesChanged) return fieldJsonName(overridesField(manager, rootPackageJsonPath));
  if (manager.summary.catalogsChanged) return "the catalog";
  if (manager.summary.packageExtensionsChanged) return "packageExtensions";
  return null;
}

function overridesField(manager: PackageManager, rootPackageJsonPath: Bytes): Field {
  "use cold";
  const log = logMut(manager);
  const entry = manager.workspacePackageJsonCache.getWithPath(log, rootPackageJsonPath, GetJSONOptions.default());
  if (entry.kind !== GetResultKind.Entry) return Field.Overrides;
  const entry2 = entry.value;
  const field = fieldOf(entry2.root);
  return field !== null ? field[0] : Field.Overrides;
}

export function loadedLockfileName(loadResult: LoadResult): string {
  "use inline";
  const source = loadResultMigratedFrom(loadResult);
  if (source !== null) return source;
  if (loadResultLoadedFromBinaryLockfile(loadResult)) return "bun.lockb";
  return "bun.lock";
}

function reportLockfileLoadError(manager: PackageManager, cause: LoadResultErr, logLevel: LogLevel): true | ThrownInstallErrorError {
  "use cold";
  if (logLevel !== LogLevel.Silent && !reportedUnsupportedLockfileVersion(cause)) {
    if (logMut(manager).errors > 0) {
      if (logMut(manager).print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
    }
    outputErr(errorErrNameName(cause.value), "failed to {} lockfile: '{}'", [loadStepVerb(cause.step), asUtf8(cause.lockfilePath)]);
    if (!enableFailEarly(manager.options.enable)) {
      printErrorln("");
      printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} Ignoring lockfile\n`);
      coreOutputFlush();
    }
    coreOutputFlush();
  }
  // The lockfile is ignored from here on. Its parse errors must not fail the install.
  logMut(manager).reset();
  if (enableFailEarly(manager.options.enable)) bunCoreGlobalCrash();
  return true;
}

/** Root first, so that later rows dedupe onto what its rows append. Rows in no list are skipped. */
function reresolveOwnedRows(manager: PackageManager, pinnedRows: Pinned<DynamicBitSet>, selects: (a: Pinned<Dependency>) => boolean): void {
  // Resolving appends packages and dependencies, so only walk the lists that exist now.
  const lists = pinned(vecCopied(multiArrayListItemsDependencies(manager.lockfile.packages)));
  for (const list of lists.all()) {
    const from = list.off;
    const end = list.end();
    for (let depId = from; depId < end; depId++) {
      if (pinnedRows.isSetAllowOutOfBound(depId, false) || !selects(manager.lockfile.buffers.dependencies.room[depId])) continue;
      manager.lockfile.buffers.resolutions.room[depId] = invalid_package_id;
      enqueueRow(manager, depId);
    }
  }
}

function enqueueRow(manager: PackageManager, row: u32): void {
  const dependency = pinned(manager.lockfile.buffers.dependencies.room[row].clone());
  const resolution = manager.lockfile.buffers.resolutions.room[row];
  const result = enqueueDependencyWithMain(manager, row, dependency, resolution, false);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    addDependencyError(manager, dependency, err);
  }
}

/**
 * Runs once everything else is resolved, because a dependency that `clean` is going to discard
 * must not send a request to the registry.
 */
function reresolveLinksToDroppedWorkspaces(manager: PackageManager): boolean {
  "use cold";
  const lockfile = manager.lockfile;
  const resolutions = lockfile.buffers.resolutions.all();
  const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
  const rootEdges = multiArrayListItemsResolutions(lockfile.packages)[0].get<u32>(resolutions);
  let reached: Pinned<DynamicBitSet> | null = null;
  const rows = pinned(new Vec<u32>());
  const all = multiArrayListItemsDependencies(lockfile.packages);
  const count = Math.min(all.length, pkgResolutions.length);
  for (let owner = 0; owner < count; owner++) {
    const owned = all[owner];
    const ownerResolution = pkgResolutions[owner];
    if (ownerResolution.tag !== TAG_Npm) continue;
    const from = owned.off;
    const end = owned.end();
    for (let row = from; row < end; row++) {
      const target = resolutions[row];
      if (target < pkgResolutions.length && pkgResolutions[target].tag === TAG_Workspace && !rootEdges.includes(target)) {
        if (reached === null) reached = packages(lockfile, resolutions, Options.all(0));
        if (reached.isSet(owner)) rows.push(row);
      }
    }
  }
  let any_: boolean = false;
  for (const row of rows.all()) {
    if (!manager.lockfile.untagWorkspaceLink(row)) continue;
    any_ = true;
    manager.lockfile.buffers.resolutions.room[row] = invalid_package_id;
    enqueueRow(manager, row);
  }
  if (any_) drainDependencyList(manager);
  return any_;
}

class NamedUpdates implements Value {
  constructor(
    /** Invalidated rows paired with the package they resolved to, for redirect_moved_edges. */
    readonly moved_: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `--latest` only: every in-scope row naming a requested package, for refresh_children_of_named. */
    readonly latestRows: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): NamedUpdates {
    "use inline";
    return new NamedUpdates(new Vec<[u32, u32]>(), new Vec<u32>());
  }
}

/** bun update <name>…: every in-scope row resolving to <name> (see update_scope) re-resolves within its own range; rows the differ re-enqueued are left to it, peers with a provider and bundled rows only follow via redirect_moved_edges. */
function enqueueNamedUpdates(
  manager: PackageManager,
  direct: DirectDependencies,
  lockfileName: string,
): Pinned<NamedUpdates> | ThrownInstallErrorError {
  "use cold";
  const walkable = pinned(UpdateScope.of(manager).walkableRows(manager.lockfile));
  const plannablePeers = pinned(plannablePeerRows(manager.lockfile, direct));
  const collectLatestRows = doUpdateToLatest(manager.options.do_) && !doUpdateDirectOnly(manager.options.do_);
  const requests = manager.updateRequests.length;
  const matched = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(requests));
  const matchedElsewhere = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(requests));
  const named = pinned(NamedUpdates.default());
  const peerRows = pinned(new Vec<u32>());
  const dependenciesLen = manager.lockfile.buffers.dependencies.length;
  for (let dependencyI = 0; dependencyI < dependenciesLen; dependencyI++) {
    const dependency = pinned(manager.lockfile.buffers.dependencies.room[dependencyI].clone());
    // A dependency that is refreshed is already queued, like one that has no package.
    const packageId = manager.lockfile.isRefreshing(dependencyI)
      ? invalid_package_id
      : manager.lockfile.buffers.resolutions.room[dependencyI];
    const request = indexOfNamedUpdate(manager, dependency, packageId);
    if (request === null) continue;
    if (!walkable.isSet(dependencyI)) {
      matchedElsewhere.set(request);
      continue;
    }
    matched.set(request);
    if (collectLatestRows) named.latestRows.push(dependencyI);
    // The root's link to a workspace has no version to update. Other dependencies on that name
    // can only link to the workspace while it stays resolved. The differ has just resolved a row
    // that is at an appended package.
    if (
      packageId === invalid_package_id ||
      packageId >= manager.lockfile.loadedPackageCount ||
      behaviorIsBundled(dependency.behavior) ||
      behaviorIsWorkspace(dependency.behavior)
    )
      continue;
    if (behaviorIsPeer(dependency.behavior)) {
      if (plannablePeers.isSet(dependencyI)) peerRows.push(dependencyI);
      continue;
    }
    const refreshesInPlace2 =
      mayRefreshInPlace(dependency) &&
      isSomeAnd(manager.lockfile.getParentPkgOfDependency(dependencyI), parentPkgOfDependency =>
        refreshesInPlace(manager, parentPkgOfDependency, dependency, packageId),
      );
    if (refreshesInPlace2) manager.lockfile.markRefreshing(dependencyI);
    else manager.lockfile.buffers.resolutions.room[dependencyI] = invalid_package_id;
    named.moved_.push([dependencyI, packageId]);
    enqueueRow(manager, dependencyI);
  }
  rejectUnknownUpdateRequests(
    manager,
    lockfileName,
    (i, given) => !matched.isSet(i) && !matchedElsewhere.isSet(i),
    i => !matched.isSet(i) && matchedElsewhere.isSet(i),
  );
  const result = enqueuePeerRows(manager, peerRows.all(), named.moved_);
  if (result instanceof ThrownInstallErrorError) return result;
  return named;
}

function indexOfNamedUpdate(manager: PackageManager, dependency: Pinned<Dependency>, packageId: u32): usize | null {
  const buf = manager.lockfile.buffers.stringBytes.bytes();
  const i = indexOfUpdateRequest(manager, dependency.nameHash, stringSlice(dependency.name, buf));
  if (i !== null) return i;
  if (packageId !== invalid_package_id) {
    const nameHash = multiArrayListItemsNameHash(manager.lockfile.packages)[packageId];
    if (nameHash === dependency.nameHash) return null;
    const name = stringSlice(multiArrayListItemsName(manager.lockfile.packages)[packageId], buf);
    return indexOfUpdateRequest(manager, nameHash, name);
  }
  const realname = dependencyRealname(dependency);
  if (stringEql(realname, dependency.name, buf, buf)) return null;
  const realname2 = stringSlice(realname, buf);
  return indexOfUpdateRequestNamed(manager, realname2);
}

function rejectUnknownUpdateRequests(
  manager: PackageManager,
  lockfileName: string,
  isUnknown: (a: usize, b: Pinned<UpdateRequest>) => boolean,
  isOutOfScope: (a: usize) => boolean,
): void {
  "use cold";
  const requests = manager.updateRequests;
  const outOfScope = pinned(new Vec<[usize, Pinned<UpdateRequest>]>());
  for (let item = 0; item < requests.length; item++) {
    const request = requests[item];
    if (!isOutOfScope(item)) continue;
    outOfScope.push([item, request]);
  }
  const unknown_ = pinned(new Vec<Pinned<UpdateRequest>>());
  for (let item = 0; item < requests.length; item++) {
    const request = requests[item];
    const updateRequest = isUnknown(item, request) ? request : null;
    if (updateRequest === null) continue;
    unknown_.push(updateRequest);
  }
  if (outOfScope.length === 0 && unknown_.length === 0) return;
  if (manager.options.logLevel === LogLevel.Silent) exit(1);
  coreOutputFlush();
  const scope = pinned(UpdateScope.of(manager));
  const ofWhat = scope.targets !== null ? "the selected workspaces" : "this workspace";
  const updateRequests = outOfScope.all();
  for (const [i, request] of updateRequests) {
    const name = request.getName();
    errGeneric('"{}" is not a dependency of {}', [asUtf8(name), ofWhat]);
    printTintedTo(Destination.Stderr, c => `    ${c.cyan}bun update -r ${asUtf8(name)}${c.r}\n`);
    for (const workspace of workspacesReachingRequest(manager, scope, i).all()) {
      printTintedTo(Destination.Stderr, c => `    ${c.cyan}bun update --filter ${asUtf8(workspace)} ${asUtf8(name)}${c.r}\n`);
    }
  }
  for (const request of unknown_.all()) {
    const name = forTerminal<Bytes>(request.getName());
    errGeneric('"{}" is not in {}', [formatted(f => escapeControlCharsFmt_RedactedBStr(name, f)), lockfileName]);
    printTintedTo(Destination.Stderr, c => `    ${c.cyan}bun add ${formatted(f => escapeControlCharsFmt_RedactedBStr(name, f))}${c.r}\n`);
  }
  coreOutputFlush();
  exit(1);
}

function workspacesReachingRequest(manager: PackageManager, scope: Pinned<UpdateScope>, requestIndex: usize): Vec<Bytes> {
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const packages = lockfile.packages;
  const packageResolutions = multiArrayListItemsResolution(packages);
  const names = multiArrayListItemsName(packages);
  const nameHashes = multiArrayListItemsNameHash(packages);
  const depLists = multiArrayListItemsDependencies(packages);
  const resLists = multiArrayListItemsResolutions(packages);
  const owners = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(packages.len));
  const allDeps = lockfile.buffers.dependencies.all();
  const allResolutions = lockfile.buffers.resolutions.all();
  const count = Math.min(depLists.length, resLists.length);
  for (let pkgId = 0; pkgId < count; pkgId++) {
    const depList = depLists[pkgId];
    const resList = resLists[pkgId];
    const all = depList.get(allDeps);
    const resListAll = resList.get<u32>(allResolutions);
    const count2 = Math.min(all.length, resListAll.length);
    if (anyFrom(0, count2, i => indexOfNamedUpdate(manager, all[i], resListAll[i]) === requestIndex)) owners.set(pkgId);
  }
  if (owners.count() === 0) return new Vec<Bytes>();
  const workspaces = pinned(new Vec<Bytes>());
  const end = packages.len;
  for (let importer = 0; importer < end; importer++) {
    const tag = packageResolutions[importer].tag;
    if (!(tag === TAG_Root || tag === TAG_Workspace)) continue;
    const name = stringSlice(names[importer], buf);
    if (name.length === 0 || scope.containsWorkspace(tag === TAG_Root, nameHashes[importer], name)) continue;
    const reached = pinned(packagesFrom(lockfile, allResolutions, [importer >>> 0], false, Options.all(0)));
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, packages.len]);
    const from = ref.value[0];
    const refEnd = ref.value[1];
    if (anyFrom(from, refEnd, i => owners.isSet(i) && reached.isSet(i))) workspaces.push(name);
  }
  return workspaces.moved();
}

function recordUpdatingPackageVersions(manager: PackageManager): void {
  "use cold";
  // existing lockfile, get the original version is updating
  // reshaped for borrowck — the lockfile is read while
  // also mutating `manager.updatingPackages`. Field-level split
  // borrow keeps the disjoint columns alive without raw pointers.
  const { lockfile, updatingPackages } = manager;
  const packages = lockfile.packages;
  const resolutions = multiArrayListItemsResolution(packages);
  // Bare `-r`/`--filter` edits the targets' package.json files only after resolve (`package_json_write_back`), so their rows are registered here instead.
  const registerRows = manager.updateTargetWorkspaces !== null && manager.updateRequests.length === 0;
  const updateToLatest = (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0;
  const workspaces = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(packages.len));
  const updateTargetWorkspaces = manager.updateTargetWorkspaces;
  if (updateTargetWorkspaces === null) {
    workspaces.set(manager.rootPackageId.get(lockfile, manager.workspaceNameHash));
  } else {
    const buf = lockfile.buffers.stringBytes.bytes();
    const names = multiArrayListItemsName(packages);
    const nameHashes = multiArrayListItemsNameHash(packages);
    for (let id = 0; id < resolutions.length; id++) {
      const resolution = resolutions[id];
      const isRoot = resolution.tag === TAG_Root;
      if (
        (isRoot || resolution.tag === TAG_Workspace) &&
        updateTargetWorkspaces.some(x => x.matches(isRoot, nameHashes[id], stringSlice(names[id], buf)))
      )
        workspaces.set(id);
    }
  }
  const selected = pinned(workspaces.iterator());
  for (let workspacePackageId: usize | null = selected.next(); workspacePackageId !== null; workspacePackageId = selected.next()) {
    const workspaceDepList = multiArrayListItemsDependencies(packages)[workspacePackageId];
    const workspaceResList = multiArrayListItemsResolutions(packages)[workspacePackageId];
    const workspaceDeps = workspaceDepList.get(lockfile.buffers.dependencies.all());
    const workspacePackageIds = workspaceResList.get<u32>(lockfile.buffers.resolutions.all());
    const count = Math.min(workspaceDeps.length, workspacePackageIds.length);
    for (let i = 0; i < count; i++) {
      const dep = workspaceDeps[i];
      const packageId = workspacePackageIds[i];
      const tag = dep.version.tag();
      if (!(tag === DependencyVersionTag.Npm || tag === DependencyVersionTag.DistTag)) continue;
      if (packageId === invalid_package_id) continue;
      const name = stringSlice(dep.name, lockfile.buffers.stringBytes.bytes());
      let entryPtr: Pinned<PackageUpdateInfo>;
      if (registerRows) {
        if (dep.version.tag() === DependencyVersionTag.DistTag && !updateToLatest) continue;
        const entry = resultUnwrapOrOom<Pinned<GetOrPutResult<Bytes, Pinned<PackageUpdateInfo>, Aim<Bytes>, Pinned<PackageUpdateInfo>>>>(
          updatingPackages.getOrPut(name, PackageUpdateInfo.default),
        );
        if (!entry.foundExisting)
          entry.valuePtr.originalVersionLiteral = kept(stringSlice(dep.version.literal, lockfile.buffers.stringBytes.bytes()));
        entryPtr = entry.valuePtr;
      } else {
        const updatingPackagesEntryPtr = updatingPackages.getMut(name);
        if (updatingPackagesEntryPtr === null) continue;
        entryPtr = updatingPackagesEntryPtr;
      }
      if (entryPtr.originalVersion !== null) continue;
      const originalResolution = pinned(resolutions[packageId].copy());
      if (originalResolution.tag !== TAG_Npm) continue;
      entryPtr.setOriginalVersion(originalResolution.npm().version, lockfile.buffers.stringBytes.bytes());
    }
  }
  recordCatalogOriginals(manager);
  resultUnwrapOrOom_UnitAllocError(true);
}

function rootPackageJsonSource(
  manager: PackageManager,
  rootPackageJsonPath: Bytes,
  hasLockfile: boolean,
): Pinned<Source> | ThrownInstallErrorError {
  const entry = manager.workspacePackageJsonCache.getWithPath(logMut(manager), rootPackageJsonPath, GetJSONOptions.default());
  let verb: string;
  let err: InstallErrorError;
  switch (entry.kind) {
    case GetResultKind.Entry: {
      const entry2 = entry.value;
      // An empty package.json is refused only next to a lockfile, whose pinned versions
      // would be lost. Without one, `touch package.json && bun install` works.
      if (hasLockfile && cowDeref_U8s(entry2.source.contents).length === 0) exitOnEmptyPackageJson(rootPackageJsonPath);
      return entry2.source.clone();
    }
    case GetResultKind.ReadErr: {
      const entryErr = entry.value;
      verb = "read";
      err = entryErr;
      break;
    }
    case GetResultKind.ParseErr: {
      const entryErr = entry.value;
      verb = "parse";
      err = entryErr;
      break;
    }
  }
  if (logMut(manager).errors > 0) {
    if (logMut(manager).print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
  }
  outputErr(errorErrNameName(err), "failed to {} '{}'", [verb, asUtf8(rootPackageJsonPath)]);
  exit(1);
}

/** An empty file parses as `{}`, and installing from `{}` drops its pins from the lockfile. */
export function exitOnEmptyPackageJson(path: Bytes): never {
  "use cold";
  errGeneric("failed to parse '{}': file is empty", [asUtf8(path)]);
  printTintedTo(
    Destination.Stderr,
    c => `${c.blue}note${c.r}${c.d}:${c.r} restore package.json, or write {} to start without dependencies\n`,
  );
  exit(1);
}

function createNewLockfileAndEnqueue(
  manager: PackageManager,
  loadResult: LoadResult,
  rootPackageJsonPath: Bytes,
  logLevel: LogLevel,
): Pinned<Package<u64>> | ThrownInstallErrorError {
  "use cold";
  let root: Pinned<Package<u64>> = Package.default();
  // `initEmpty()` resets `textLockfileVersion` to the current version. When
  // we're recreating the lockfile from an existing text `bun.lock` (e.g. it
  // had no dependencies yet, so the differ short-circuits here), preserve the
  // on-disk version so re-saving it still doesn't bump the format — matching
  // the "an existing lockfile keeps its version" behavior everywhere else.
  const preservedTextVersion =
    loadResult.kind === LoadResultKind.Ok && loadResult.value.format === LockfileFormat.Text ? manager.lockfile.textLockfileVersion : null;
  initEmpty(manager.lockfile);
  if (preservedTextVersion !== null) manager.lockfile.textLockfileVersion = preservedTextVersion;
  if (enableFrozenLockfile(manager.options.enable) && loadResult.kind !== LoadResultKind.NotFound) {
    if (logLevel !== LogLevel.Silent) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: lockfile had changes, but lockfile is frozen\n`);
    }
    bunCoreGlobalCrash();
  }
  // A loaded lockfile already describes the project, and a pnpm migration imports the yaml
  // itself.
  if (loadResult.kind !== LoadResultKind.Ok) migratePnpmWorkspaceConfig(manager);
  const sourceCopy = rootPackageJsonSource(manager, rootPackageJsonPath, loadResult.kind !== LoadResultKind.NotFound);
  if (sourceCopy instanceof ThrownInstallErrorError) return sourceCopy;
  // `logMut()` reads the BACKREF `this.log` and returns the disjoint
  // CLI `Log` allocation (lifetime decoupled from `&self`); call it
  // safely *before* the raw-ptr split.
  const log = logMut(manager);
  const mgr: PackageManager | null = manager;
  const parse = root.parse_5(mgr.lockfile, mgr, log, sourceCopy, true, Features.main());
  if (parse instanceof ThrownInstallErrorError) return parse;
  if (steersCatalogsToLatest(manager)) steerUsedCatalogsToLatest(manager, null);
  root = manager.lockfile.appendPackage(root);
  if (root.dependencies.len > 0) {
    packageManagerGetCacheDirectory(manager);
    packageManagerGetTemporaryDirectory(manager);
  }
  const keys = pinned(vecCopied(manager.lockfile.patchedDependencies.getKeys()));
  for (const key of keys.all()) {
    const task = PatchTask.newCalcPatchHash(manager, key, null);
    enqueuePatchTaskPre(manager, task);
  }
  enqueueDependencyList(manager, root.dependencies);
  return root.copy();
}

function resolvePendingTasks(
  manager: PackageManager,
  root: Pinned<Package<u64>>,
  logLevel: LogLevel,
  named: Pinned<NamedUpdates>,
  movedDirect: DirectDependencies | null,
): true | ThrownInstallErrorError {
  "use cold";
  if (root.dependencies.len > 0) {
    packageManagerGetCacheDirectory(manager);
    packageManagerGetTemporaryDirectory(manager);
  }
  if (logLevelShowProgress(logLevel)) {
    startProgressBar(manager);
  } else if (logLevel !== LogLevel.Silent) {
    printTo(Destination.Stderr, `Resolving dependencies\n`);
    coreOutputFlush();
  }
  if (manager.lockfile.patchedDependencies.len() > 0) {
    const result = waitForCalcingPatchHashes(manager);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  const result = waitForResolution(manager);
  if (result instanceof ThrownInstallErrorError) return result;
  if (named.latestRows.length !== 0) {
    const childMoves = refreshChildrenOfNamed(manager, named.latestRows.all());
    if (childMoves instanceof ThrownInstallErrorError) return childMoves;
    named.moved_.add(childMoves.all());
    const wait = waitForResolution(manager);
    if (wait instanceof ThrownInstallErrorError) return wait;
  }
  const movedTo = movedDirect !== null ? pinned(movedDirect.movedTo(manager.lockfile)) : pinned(new Vec<u32>());
  if (movedTo.length !== 0) {
    const childMoves = refreshChildrenOf(manager, movedTo.all());
    if (childMoves instanceof ThrownInstallErrorError) return childMoves;
    named.moved_.add(childMoves.all());
    drainDependencyList(manager);
    const wait = waitForResolution(manager);
    if (wait instanceof ThrownInstallErrorError) return wait;
  }
  if (logLevelShowProgress(logLevel)) {
    endProgressBar(manager);
  } else if (logLevel !== LogLevel.Silent) {
    printTo(Destination.Stderr, `Resolved, downloaded and extracted [${manager.totalTasks}]\n`);
    coreOutputFlush();
  }
  return true;
}

/** `bun update <name> --latest`: the packages the named rows now resolve to get their own children moved in-range too. */
function refreshChildrenOfNamed(manager: PackageManager, latestRows: Lasting<u32[]>): Pinned<Vec<[u32, u32]>> | ThrownInstallErrorError {
  "use cold";
  const lockfile = manager.lockfile;
  const resolutions = lockfile.buffers.resolutions.all();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const packageIds = pinned(new Vec<u32>());
  for (const latestRow of latestRows) {
    const id = resolutions[latestRow];
    if (id >= pkgRes.length) continue;
    const tag = pkgRes[id].tag;
    if (!!(tag === TAG_Root || tag === TAG_Workspace)) continue;
    packageIds.push(id);
  }
  sortIndicesUnstable(packageIds.all(), (a, b) => orderOf(a, b));
  packageIds.dedup((x, y) => x === y);
  if (packageIds.length === 0) return new Vec<[u32, u32]>();
  const moves = refreshChildrenOf(manager, packageIds.all());
  if (moves instanceof ThrownInstallErrorError) return moves;
  drainDependencyList(manager);
  return moves;
}

function waitForResolution(manager: PackageManager): true | ThrownInstallErrorError {
  // Anything queued since the last peer pass can provide a peer, so it's resolved first.
  manager.lookAhead.inPeerPass = false;
  if (pendingTaskCount(manager) > 0) {
    const result = waitUntilReadyForPeers(manager);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  const result = resolvePeersWithoutWaiting(manager);
  if (result instanceof ThrownInstallErrorError) return result;
  if (pendingTaskCount(manager) > 0) {
    const wait = waitForPeers(manager);
    if (wait instanceof ThrownInstallErrorError) return wait;
  }
  return true;
}

/** Resolves the deferred peers without waiting. A peer that needs a download stays in the queue. */
function resolvePeersWithoutWaiting(manager: PackageManager): true | ThrownInstallErrorError {
  // An error ends the install, so the peers are not worth another round of requests.
  if (logMut(manager).hasErrors()) return true;
  manager.peerAskers = null;
  // Resolving a peer dep can create a NEW package whose own peer deps
  // get re-queued to `peerDependencies` during `drainDependencyList`.
  // When all manifests are cached (synchronous resolution), no I/O tasks
  // are spawned, so `pendingTaskCount() == 0`. We must drain the peer
  // queue iteratively here — entering the event loop (`waitForPeers`)
  // with zero pending I/O would block forever.
  while (manager.hasPeersToProcess()) {
    const result = manager.processPeerDependencyList();
    if (result instanceof ThrownInstallErrorError) return result;
    drainDependencyList(manager);
  }
  return true;
}

/** Returns the old lockfile. */
function cleanLockfile(manager: PackageManager, logLevel: LogLevel): Lockfile | ThrownInstallErrorError {
  // The resolver keeps a registry package's dependency on a workspace as an npm range. Loading
  // a lockfile turns such a row into a workspace dependency, so the same is done here.
  manager.lockfile.tagWorkspaceLinks(manager.options.linkWorkspacePackages);
  const mgr: PackageManager | null = manager;
  const log = mgr.log;
  const newLockfile = mgr.lockfile.cleanWithLogger(mgr, mgr.updateRequests, log!, logLevel);
  if (newLockfile instanceof ThrownInstallErrorError) return newLockfile;
  const beforeClean = manager.lockfile;
  manager.lockfile = newLockfile;
  // `reresolveRowsOutsideOverrides` needs these, and the copy only has what's saved in the
  // lockfile.
  const x = pinned(beforeClean.packageExtensions.rules.taken());
  manager.lockfile.packageExtensions.rules.become(x);
  // The log had no errors before this, so the tree builder refused a name. Stop before the linker
  // runs.
  if (logMut(manager).hasErrors()) installPackageManagerCrash(manager);
  return beforeClean;
}

/** A clean renumbers packages and rows. Moves the package ids that `manager` cached in the first pass to `manager.lockfile`, and forgets the rest. */
function rebindToCleanedLockfile(manager: PackageManager, beforeFirstClean: Lockfile): void {
  "use cold";
  const cleaned = manager.lockfile;
  manager.appendedTaskPackages.retain((taskId, packageId) => {
    const id = packageAfterClean(beforeFirstClean, cleaned, aimed(packageId));
    let isKept: boolean;
    if (id !== null) {
      aim<u32>(packageId, id);
      isKept = true;
    } else {
      isKept = false;
    }
    if (!isKept) manager.networkDedupeMap.remove(taskId);
    return isKept;
  });
  manager.folders.retainEntry((given, entry) => {
    const resolution = entry.value.resolution;
    if (resolution.kind === FolderResolutionKind.PackageId) {
      let packageId: u32 = resolution.value;
      const id = packageAfterClean(beforeFirstClean, cleaned, packageId);
      let isKept: boolean;
      if (id !== null) {
        // Returns false if the clean dropped the package.
        packageId = id;
        entry.value = entry.value.withResolution({ kind: FolderResolutionKind.PackageId, value: packageId });
        isKept = true;
      } else {
        isKept = false;
      }
      return isKept;
    }
    return true;
  });
  // A dropped registry package that is appended again asks for its tarball like a new package.
  const resolutions = multiArrayListItemsResolution(beforeFirstClean.packages);
  for (let id = 0; id < resolutions.length; id++) {
    const resolution = resolutions[id];
    if (resolution.tag === TAG_Npm && packageAfterClean(beforeFirstClean, cleaned, id >>> 0) === null) {
      const name = multiArrayListItemsName(beforeFirstClean.packages)[id];
      // The next dependency on the dropped package starts the task again.
      manager.networkDedupeMap.remove(idForNpmPackage(beforeFirstClean.str(name), resolution.npm().version));
    }
  }
  if (manager.namedUpdateReachable !== null) planNamed(manager);
  // The peer pass of the first pass is over.
  manager.lookAhead.inPeerPass = false;
  manager.peerAskers = null;
  // A clean has no mapping for rows, so the rows that the first pass left waiting are dropped.
  manager.peerDependencies.discard(manager.peerDependencies.count);
  const iterator = pinned(manager.taskQueue.valuesMut());
  for (let waiters = iterator.next(); waiters !== null; waiters = iterator.next()) {
    waiters.retain(waiter => waiter.kind !== TaskCallbackContextKind.Dependency);
  }
}

/**
 * Returns the rows that resolve to a version that their `overrides` rule does not allow, each
 * with the package it resolves to.
 */
function rowsOutsideOverrides(lockfile: Lockfile): Vec<[u32, u32]> {
  "use noinline";
  const buf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  // Under another name the row follows an `npm:` alias, not the rule.
  // An empty range and `*` resolve to `latest`, even if that is a
  // prerelease, which no range accepts.
  const all = lockfile.buffers.dependencies.all();
  const lockfileAll = lockfile.buffers.resolutions.all();
  const count = Math.min(all.length, lockfileAll.length);
  const vec = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < count; item++) {
    const dependency = all[item];
    const packageId = lockfileAll[item];
    let holds: boolean =
      lockfile.overrides.hasRuleForName(dependency.nameHash) &&
      !behaviorIsBundled(dependency.behavior) &&
      !behaviorIsOptionalPeer(dependency.behavior) &&
      packageId < resolutions.length &&
      resolutions[packageId].tag === TAG_Npm &&
      appliedOverride(lockfile, item >>> 0, dependency) !== null;
    if (holds) {
      const version = effectiveVersion(lockfile, item >>> 0, dependency);
      if (version !== null) {
        const npm = version.tryNpm();
        holds =
          npm !== null &&
          isSame(stringSlice(npm.name, buf), stringSlice(names[packageId], buf)) &&
          !npm.version.isEmpty() &&
          !isAnyVersionRange(stringSlice(version.literal, buf)) &&
          !npm.version.satisfies(resolutions[packageId].npm().version, buf, buf);
      } else {
        holds = false;
      }
    }
    if (!holds) continue;
    vec.push([item >>> 0, packageId]);
  }
  return vec.moved();
}

/**
 * Returns true if yarn would accept the locked version of `row`: it satisfies the `resolutions`
 * rule that yarn applies to `row`, or `row`'s own range if yarn applies no rule to it.
 */
function isAsYarnResolves(lockfile: Lockfile, row: u32, packageId: u32): boolean {
  const buf = lockfile.buffers.stringBytes.bytes();
  const dependency = lockfile.buffers.dependencies.room[row];
  // `*` and an empty range resolve to `latest`, which can be a prerelease.
  const version = effectiveVersionAsYarn(lockfile, row, dependency);
  if (version === null) return false;
  const npm = version.tryNpm();
  if (npm !== null) {
    const resolved = multiArrayListItemsResolution(lockfile.packages)[packageId].npm();
    const all = stringSlice(multiArrayListItemsName(lockfile.packages)[packageId], buf);
    return (
      isSame(stringSlice(npm.name, buf), all) &&
      (npm.version.isEmpty() || isAnyVersionRange(stringSlice(version.literal, buf)) || npm.version.satisfies(resolved.version, buf, buf))
    );
  }
  return false;
}

/** Resolves the rows in `outside` again and returns the packages that they now resolve to. */
function reresolveRowsOutsideOverrides(
  manager: PackageManager,
  outside: Pinned<Vec<[u32, u32]>>,
  rootPackageJsonPath: Bytes,
  root: Pinned<Package<u64>>,
  beforeFirstClean: Lockfile,
  logLevel: LogLevel,
): Pinned<Vec<u32>> | ThrownInstallErrorError {
  "use cold";
  // yarn applies `"x@^1.0.0"` in `resolutions` only to dependencies declared as exactly `^1.0.0`.
  // Bun also applies it to overlapping ranges like `^1.1.0`. Rows that follow yarn's rule are
  // accepted too, so that a lockfile migrated from yarn.lock is not rejected.
  if (manager.lockfile.overrides.hasScoped() && overridesField(manager, rootPackageJsonPath) === Field.Resolutions) {
    const lockfile = manager.lockfile;
    outside.retain(([row, packageId]) => {
      return !isAsYarnResolves(lockfile, row, packageId);
    });
  }
  const lockfile = manager.lockfile;
  const dependencies = lockfile.buffers.dependencies.all();
  const isOutside = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(dependencies.length));
  const all = outside.all();
  for (const [row] of all) isOutside.set(row);
  // The packages that stay in the lockfile, because a dependency that no rule forbids resolves to
  // them.
  const held = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lockfile.packages.len));
  const lockfileAll = lockfile.buffers.resolutions.all();
  for (let row = 0; row < lockfileAll.length; row++) {
    const packageId = lockfileAll[row];
    if (!isOutside.isSet(row) && packageId < held.bitLength) held.set(packageId);
  }
  outside.retain(([row, packageId]) => {
    const dependency = dependencies[row];
    // A peer uses the version that's installed, and loading bun.lock binds an optional
    // dependency that never resolved by its name. Both only move if their package would
    // otherwise be dropped.
    if (behaviorIsPeer(dependency.behavior) || behaviorIsOptional(dependency.behavior)) return !held.isSet(packageId);
    // If a package lists a name in two dependency groups, bun.lock records one version for
    // both rows, and that version only has to fit one of the two ranges.
    const owner = lockfile.getParentPkgOfDependency(row);
    let holds: boolean;
    if (owner !== null) {
      const rows = multiArrayListItemsDependencies(lockfile.packages)[owner];
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([rows.off, rows.end()]);
      const from = ref.value[0];
      const end = ref.value[1];
      holds = anyFrom(
        from,
        end,
        i =>
          dependencies[i].nameHash === dependency.nameHash &&
          !behaviorIsPeer(dependencies[i].behavior) &&
          !behaviorIsWorkspace(dependencies[i].behavior) &&
          !isOutside.isSet(i),
      );
    } else {
      holds = false;
    }
    return !holds;
  });
  if (outside.length === 0) return new Vec<u32>();
  rebindToCleanedLockfile(manager, beforeFirstClean);
  manager.lockfile.markLoadedPackages();
  const moved = pinned(new Vec<[u32, u32]>());
  const peerRows = pinned(new Vec<u32>());
  const outsideAll = outside.all();
  for (const [row, packageId] of outsideAll) {
    if (behaviorIsPeer(manager.lockfile.buffers.dependencies.room[row].behavior)) {
      peerRows.push(row);
      continue;
    }
    manager.lockfile.buffers.resolutions.room[row] = invalid_package_id;
    moved.push([row, packageId]);
    enqueueRow(manager, row);
  }
  const result = enqueuePeerRows(manager, peerRows.all(), moved);
  if (result instanceof ThrownInstallErrorError) return result;
  drainDependencyList(manager);
  if (pendingTaskCount(manager) > 0 || manager.peerDependencies.count > 0) {
    const pendingTasks = resolvePendingTasks(manager, root, logLevel, pinned(NamedUpdates.default()), null);
    if (pendingTasks instanceof ThrownInstallErrorError) return pendingTasks;
  }
  if (logMut(manager).hasErrors()) installPackageManagerCrash(manager);
  redirectMovedEdges(manager.lockfile, moved.all(), false);
  const beforeClean = cleanLockfile(manager, logLevel);
  if (beforeClean instanceof ThrownInstallErrorError) return beforeClean;
  root.become(
    new Package<u64>(
      manager.lockfile.packages.name.room[0],
      manager.lockfile.packages.nameHash.room[0],
      manager.lockfile.packages.resolution.room[0].copy(),
      manager.lockfile.packages.dependencies.room[0],
      manager.lockfile.packages.resolutions.room[0],
      manager.lockfile.packages.meta.room[0].copy(),
      manager.lockfile.packages.bin.room[0],
      manager.lockfile.packages.scripts.room[0],
    ).copy(),
  );
  verifyResolutions(manager, logLevel);
  return movedTargetsAfterClean(beforeClean, manager.lockfile, moved.all());
}

function runSecurityScanner(
  manager: PackageManager,
  originalCwd: Bytes,
  beforeClean: Lockfile,
  moved: Lasting<[u32, u32][]>,
  seeds: Pinned<Vec<u32>>,
  loadedBunLockfile: boolean,
): void {
  "use cold";
  seeds.add(movedTargetsAfterClean(beforeClean, manager.lockfile, moved).all());
  const results = performSecurityScanAfterResolution(manager, originalCwd, seeds.all(), loadedBunLockfile);
  if (results instanceof ThrownInstallErrorError) {
    const err = results.error;
    let message: string;
    switch (err.kind) {
      case ErrorKind.SecurityScannerInWorkspace:
        message = "security scanner cannot be a dependency of a workspace package. It must be a direct dependency of the root package.";
        break;
      case ErrorKind.SecurityScannerRetryFailed:
        message =
          "security scanner failed after partial install. This is probably a bug in Bun. Please report it at https://github.com/oven-sh/bun/issues";
        break;
      case ErrorKind.InvalidPackageID:
        message = "cannot perform partial install: security scanner package ID is invalid";
        break;
      case ErrorKind.PartialInstallFailed:
        message = "failed to install security scanner package";
        break;
      case ErrorKind.NoPackagesInstalled:
        message = "no packages were installed during security scanner installation";
        break;
      case ErrorKind.IPCPipeFailed:
        message = "failed to create IPC pipe for security scanner";
        break;
      case ErrorKind.ProcessWatchFailed:
        message = "failed to watch security scanner process";
        break;
      default:
        message = "security scanner failed: {}";
    }
    errGeneric(message, [errorName(err)]);
    exit(1);
  }
  if (results !== null) {
    // `results` drops at end of scope
    printSecurityAdvisories(manager, results);
    if (results.hasFatalAdvisories()) {
      printTintedTo(Destination.Stdout, c => `${c.red}Installation aborted due to fatal security advisories${c.r}\n`);
      exit(1);
    }
    if (results.hasWarnings()) {
      if (!promptForWarnings()) exit(1);
    }
  }
}

function convertsBinaryLockfileToText(loadResult: LoadResult, saveFormat: LockfileFormat): boolean {
  const holds =
    saveFormat === LockfileFormat.Text &&
    loadResult.kind === LoadResultKind.Ok &&
    loadResult.value.format === LockfileFormat.Binary &&
    loadResult.value.migrated === Migrated.None;
  return holds;
}

function noteMigratedLockfileNotSaved(manager: PackageManager, source: string): void {
  "use cold";
  if (!logLevelIsVerbose(manager.options.logLevel)) return;
  coreOutputFlush();
  const files = manager.migratedPackageJsonMoves.length === 0 ? "bun.lock" : "bun.lock and package.json";
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.blue}note${c.r}${c.d}:${c.r} lockfile is frozen, migration from ${source} not written to ${files}; run 'bun install' and commit the result\n`,
  );
  coreOutputFlush();
}

function saveLockfileOnly(
  manager: PackageManager,
  ctx: ContextData,
  loadResult: LoadResult,
  saveFormat: LockfileFormat,
  hadAnyDiffs: boolean,
  lockfileBeforeInstall: Lockfile,
  packagesLenBeforeInstall: usize,
  logLevel: LogLevel,
): true | ThrownInstallErrorError {
  "use cold";
  if (
    (!doSaveLockfile(manager.options.do_) && !convertsBinaryLockfileToText(loadResult, saveFormat)) ||
    (manager.subcommand === Subcommand.Dedupe && manager.dedupeReport === null)
  ) {
    coreOutputFlush();
    return true;
  }
  // save the lockfile and exit. make sure metahash is generated for binary lockfile
  const result = manager.lockfile.generateMetaHash(
    verboseInstall() || doPrintMetaHashString(manager.options.do_),
    packagesLenBeforeInstall,
  );
  if (result instanceof ThrownInstallErrorError) return result;
  put32(manager.lockfile.metaHash, 0, result);
  writeMigrated(manager);
  const saved = saveLockfile(
    manager,
    loadResult,
    saveFormat,
    hadAnyDiffs,
    parentRefGet(lockfileBeforeInstall),
    packagesLenBeforeInstall,
    logLevel,
  );
  const managerFlush = packageManagerPackageJsonWriteBackFlush(manager);
  if (managerFlush instanceof ThrownInstallErrorError) return managerFlush;
  if (manager.subcommand === Subcommand.Dedupe) {
    if (doSummary(manager.options.do_)) printDedupeSummary(manager, 0, ctx.startTime);
  } else if (doSummary(manager.options.do_)) {
    const count = manager.lockfile.packages.len;
    const plural = count === 1 ? "" : "s";
    // TODO(dylan-conway): packages aren't installed but we can still print
    // added/removed/updated direct dependencies.
    if (saved) {
      const p = saveFormat === LockfileFormat.Text ? "bun.lock" : "bun.lockb";
      printTintedTo(Destination.Stdout, c => `\nSaved ${c.green}${p}${c.r} (${count} package${plural}) `);
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(
        Destination.Stdout,
        `\n\u001b[0m\u001b[32mDone\u001b[0m! Checked \u001b[1m${count}\u001b[0m package${plural} \u001b[2m(no changes)\u001b[0m `,
      );
    } else {
      printTo(Destination.Stdout, `\nDone! Checked ${count} package${plural} (no changes) `);
    }
    printStartEndStdout(ctx.startTime, nanoTimestamp());
    printTo(Destination.Stdout, "\n");
  }
  coreOutputFlush();
  return true;
}

function writeYarnLockWithProgress(manager: PackageManager, logLevel: LogLevel): true | ThrownInstallErrorError {
  "use cold";
  if (logLevelShowProgress(logLevel)) {
    manager.progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
    manager.progress.start(letters("Saving yarn.lock"), 0);
    manager.progress.refresh();
  } else if (logLevel !== LogLevel.Silent) {
    printTo(Destination.Stderr, `Saved yarn.lock\n`);
    coreOutputFlush();
  }
  const result = packageManagerDirectoriesWriteYarnLock(manager);
  if (result instanceof ThrownInstallErrorError) return result;
  if (logLevelShowProgress(logLevel)) {
    manager.progress.completeOne(NodeId.Root);
    manager.progress.refresh();
    manager.progress.end();
    manager.progress.become(Progress.default());
  }
  return true;
}

function runRootLifecycleScripts(manager: PackageManager, logLevel: LogLevel): true | ThrownInstallErrorError {
  "use cold";
  const scripts = manager.rootLifecycleScripts;
  manager.rootLifecycleScripts = null;
  if (scripts !== null) {
    if (manager.options.dryRun) return true;
    if (logLevel !== LogLevel.Silent) {
      outputPrintError("\n");
      coreOutputFlush();
    }
    // root lifecycle scripts can run now that all dependencies are installed, dependency scripts
    // have finished, and lockfiles have been saved
    // `spawnPackageLifecycleScripts` consumes by-value; `.take()`
    // moves it out (`packageName` is owned by the List and drops with it).
    const result = spawnPackageLifecycleScripts(manager, scripts, false, true, null);
    if (result instanceof ThrownInstallErrorError) return result;
    // .monotonic is okay because at this point, this value is only accessed from this
    // thread.
    while (manager.pendingLifecycleScriptTasksAt[0] > 0) {
      reportSlowLifecycleScripts(manager);
      sleep(manager);
    }
  }
  return true;
}

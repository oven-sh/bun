"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { pinned } from "../../../rust/vec.ts";
import { HashMap, OfAutoHashContext21 } from "../../collections/zig-hash-map.ts";
import { behaviorIsRequired } from "../../install-types/resolver-hooks.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, fromError } from "../error.ts";
import { invalid_package_id } from "../index.ts";
import { multiArrayListItemsDependencies, multiArrayListItemsName, multiArrayListItemsResolution } from "../lockfile/package.ts";
import { ForManifestError, NetworkTask, ThrownForManifestError } from "../network-task.ts";
import type { PackageManifest, Scope } from "../npm.ts";
import { logMut, sleepUntil } from "../package-manager.ts";
import { idForManifest } from "../package-manager-task.ts";
import { manifestDiskCacheCtx } from "./package-manager-directories.ts";
import { enqueueNetworkTask } from "./package-manager-enqueue.ts";
import { OfflineMode, logLevelShowProgress } from "./package-manager-options.ts";
import { scopeForPackageName } from "./package-manager-resolution.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { endProgressBar, startProgressBarIfNone } from "./progress-strings.ts";
import { CallerKind, flushNetworkQueue, hasCreatedNetworkTask, pendingTaskCount, scheduleTasks } from "./run-tasks.ts";
import { TAG_Npm } from "../resolution.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { runTasks } from "../../model/install/package-manager-real/run-tasks.ts";
import { BackRef, parentRefFrom, parentRefGet } from "../../ptr/index.ts";
import { stringSlice } from "../../semver/index.ts";

const enum StartManifestTaskError {
  OutOfMemory,
  InvalidURL,
}

function startManifestTaskErrorFrom(e: ForManifestError): StartManifestTaskError {
  "use inline";
  if (e === ForManifestError.OutOfMemory) return StartManifestTaskError.OutOfMemory;
  return StartManifestTaskError.InvalidURL;
}

function errorFrom(e: StartManifestTaskError): InstallErrorError {
  "use inline";
  if (e === StartManifestTaskError.OutOfMemory) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.InvalidURL };
}

/** `isRequired`: a failed fetch is logged as an error rather than a warning. */
function startManifestTask(manager: PackageManager, pkgName: Bytes, isRequired: boolean, needsExtendedManifest: boolean): void {
  // best-effort metadata backfill: nothing to do without the network
  if (manager.options.offline === OfflineMode.Offline) return;
  const taskId = idForManifest(pkgName);
  if (hasCreatedNetworkTask(manager, taskId, isRequired)) return;
  if (logLevelShowProgress(manager.options.logLevel)) startProgressBarIfNone(manager);
  const task = NetworkTask.create(manager, taskId);
  viaForManifestError(() =>
    task.forManifest(manager, pkgName, scopeForPackageName(manager, pkgName), null, !isRequired, needsExtendedManifest),
  );
  enqueueNetworkTask(manager, task);
}

export const enum PackagesKind {
  /** Every npm package in the lockfile; best-effort (the post-migration backfill), so failures are warnings. */
  All,
  /** The direct dependencies of these workspace packages; a required one failing is an error, see `printFetchFailures`. */
  Ids,
  /** The manifests of these packages themselves (by name), not of their dependencies; best-effort, so failures are warnings. */
  Exact,
}
export type Packages =
  | { readonly kind: PackagesKind.All }
  | { readonly kind: PackagesKind.Ids; readonly value: Lasting<u32[]> }
  | { readonly kind: PackagesKind.Exact; readonly value: Lasting<u32[]> };

/**
 * Populate the manifest cache for packages included from `root_pkg_ids`. Only manifests of
 * direct dependencies of the `root_pkg_ids` are populated. If `root_pkg_ids` has length 0
 * all packages in the lockfile will have their manifests fetched if necessary.
 * A dependency that is queued before or during the call resolves inside it.
 */
export function populateManifestCache(manager: PackageManager, packages: Packages): true | ThrownInstallErrorError {
  const logLevel = manager.options.logLevel;
  const cacheCtx = manifestDiskCacheCtx(manager);
  const managerPtr: PackageManager | null = manager;
  // BACKREF wrapper over the same provenance root for the read-only
  // `options` projections in the loop body — collapses four per-site raw
  // `(*manager_ptr).options` derefs into safe `Deref` through
  // `ParentRef::get()`. Mutation (`manifests`, whole-`&mut PackageManager`)
  // still goes through `managerPtr` directly. Safe `From<NonNull>`
  // construction — `managerPtr` was just derived from `&mut *manager`.
  const mgrRef = parentRefFrom(managerPtr);
  const lockfile = managerPtr.lockfile;
  const resolutions = lockfile.buffers.resolutions.all();
  const dependencies = lockfile.buffers.dependencies.all();
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const pkgs = lockfile.packages;
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const pkgNames = multiArrayListItemsName(pkgs);
  const pkgDependencies = multiArrayListItemsDependencies(pkgs);
  switch (packages.kind) {
    case PackagesKind.All: {
      const seenPkgIds = pinned(HashMap.new<u32, true, typeof OfAutoHashContext21>(OfAutoHashContext21));
      const end = dependencies.length;
      for (let depId = 0; depId < end; depId++) {
        const pkgId = resolutions[depId];
        if (pkgId === invalid_package_id) continue;
        // `getOrPut(pkgId).foundExisting` — value is `void`, so this is a set insert.
        if (seenPkgIds.insert_12(pkgId, true) !== null) continue;
        const res = pkgResolutions[pkgId];
        if (res.tag !== TAG_Npm) continue;
        const pkgName = pkgNames[pkgId];
        const pkgNameSlice: Bytes = stringSlice(pkgName, stringBuf);
        // `options` is not mutated between here and the
        // `startManifestTask` call — read via the BACKREF `mgrRef`.
        const needsExtendedManifest = parentRefGet(mgrRef).options.minimumReleaseAgeMs !== null;
        // `scopeForPackageName` borrows only `options` (via the
        // BACKREF `mgrRef`); `manifests` is a disjoint field projected
        // from the same raw provenance root. `byName`'s `pm`-derived
        // reads are hoisted into the by-value `cacheCtx`, so the call
        // holds only `&mut manifests`.
        const scope = BackRef.new(parentRefGet(mgrRef).options.scopeForPackageName(pkgNameSlice));
        const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
        const cached: Pinned<PackageManifest> | null = managerPtr.manifests.byNameAllowExpired(
          cacheCtx,
          scope.get<Pinned<Scope>>(),
          pkgNameSlice,
          new ToRef<boolean>(expired),
          needsExtendedManifest,
        );
        // A published version's metadata never changes, so an expired manifest is still
        // good enough if it lists the resolved version.
        const hasVersion = cached !== null && (!expired.value || cached.findByVersion(res.npm().version) !== null);
        if (!hasVersion) {
          try {
            startManifestTask(managerPtr, pkgNameSlice, false, needsExtendedManifest);
          } catch (e) {
            if (!(e instanceof ThrownStartManifestTaskError)) throw e;
            return new ThrownInstallErrorError(errorFrom(e.error));
          }
        }
        flushNetworkQueue(managerPtr);
        scheduleTasks(managerPtr);
      }
      break;
    }
    case PackagesKind.Ids: {
      const ids = packages.value;
      for (const rootPkgId of ids) {
        const pkgDeps = pkgDependencies[rootPkgId];
        const from = pkgDeps.off;
        const end = pkgDeps.end();
        for (let depId = from; depId < end; depId++) {
          if (depId >= dependencies.length) continue;
          const pkgId = resolutions[depId];
          if (pkgId === invalid_package_id) continue;
          const dep = dependencies[depId];
          const resolution = pkgResolutions[pkgId];
          if (resolution.tag !== TAG_Npm) continue;
          // `options` read via BACKREF `mgrRef` — see provenance-root
          // note above.
          const needsExtendedManifest = parentRefGet(mgrRef).options.minimumReleaseAgeMs !== null;
          const packageName: Bytes = stringSlice(pkgNames[pkgId], stringBuf);
          // See disjoint-field note on the `.All` arm above.
          const scope = BackRef.new(parentRefGet(mgrRef).options.scopeForPackageName(packageName));
          const cached: Pinned<PackageManifest> | null = managerPtr.manifests.byName(
            cacheCtx,
            scope.get<Pinned<Scope>>(),
            packageName,
            needsExtendedManifest,
          );
          if (cached === null) {
            try {
              startManifestTask(managerPtr, packageName, behaviorIsRequired(dep.behavior), needsExtendedManifest);
            } catch (e) {
              if (!(e instanceof ThrownStartManifestTaskError)) throw e;
              return new ThrownInstallErrorError(errorFrom(e.error));
            }
            flushNetworkQueue(managerPtr);
            scheduleTasks(managerPtr);
          }
        }
      }
      break;
    }
    case PackagesKind.Exact: {
      const ids = packages.value;
      for (const pkgId of ids) {
        if (pkgResolutions[pkgId].tag !== TAG_Npm) continue;
        const packageName: Bytes = stringSlice(pkgNames[pkgId], stringBuf);
        const needsExtendedManifest = parentRefGet(mgrRef).options.minimumReleaseAgeMs !== null;
        const scope = BackRef.new(parentRefGet(mgrRef).options.scopeForPackageName(packageName));
        const cached: Pinned<PackageManifest> | null = managerPtr.manifests.byName(
          cacheCtx,
          scope.get<Pinned<Scope>>(),
          packageName,
          needsExtendedManifest,
        );
        if (cached === null) {
          try {
            startManifestTask(managerPtr, packageName, false, needsExtendedManifest);
          } catch (e) {
            if (!(e instanceof ThrownStartManifestTaskError)) throw e;
            return new ThrownInstallErrorError(errorFrom(e.error));
          }
          flushNetworkQueue(managerPtr);
          scheduleTasks(managerPtr);
        }
      }
      break;
    }
  }
  const manager2 = managerPtr!;
  flushNetworkQueue(manager2);
  scheduleTasks(manager2);
  if (pendingTaskCount(manager2) > 0) {
    // `runTasks` names the bar when a manifest download completes, and `startManifestTask` starts none when every name is cached or already requested by a queued row.
    if (logLevelShowProgress(logLevel)) startProgressBarIfNone(manager2);
    let result: true | ThrownInstallErrorError = true as true | ThrownInstallErrorError;
    sleepUntil(manager2, manager => {
      result = runTasks(manager, { kind: CallerKind.ManifestCache }, true, manager.options.logLevel);
      return result instanceof ThrownInstallErrorError || pendingTaskCount(manager) === 0;
    });
    if (logLevelShowProgress(logLevel)) {
      endProgressBar(manager2);
      flush();
    }
    const result2 = result as true | ThrownInstallErrorError;
    if (result2 instanceof ThrownInstallErrorError) return result2;
  }
  return true;
}

/** Prints the fetch failures a `Packages.Ids` pass logged; true when one of them is a required dependency's. */
export function printFetchFailures(manager: PackageManager): boolean | ThrownInstallErrorError {
  const log = logMut(manager);
  const failedRequired = log.hasErrors();
  if (log.msgs.length !== 0) {
    flush();
    if (log.print(errorWriter()) === null) return new ThrownInstallErrorError(fromError());
    log.reset();
  }
  return failedRequired;
}

class ThrownStartManifestTaskError {
  constructor(readonly error: StartManifestTaskError) {}
}

function viaForManifestError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownForManifestError)) throw e;
    throw new ThrownStartManifestTaskError(startManifestTaskErrorFrom(e.error));
  }
}

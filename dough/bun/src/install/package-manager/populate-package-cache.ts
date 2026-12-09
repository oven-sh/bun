"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { filled, pinned, vecOf } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { Destination, printTo } from "../../bun-core/output.ts";
import { zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { PreinstallState, behaviorIsRequired, libcForDependency } from "../../install-types/resolver-hooks.ts";
import { ThrownInstallErrorError } from "../error.ts";
import { type TaskCallbackContext, TaskCallbackContextKind, invalid_dependency_id } from "../index.ts";
import { Package } from "../lockfile/package.ts";
import { ForTarballError, ThrownForTarballError } from "../network-task.ts";
import { rootPackageJsonPath } from "./add-remove-with-filter.ts";
import { waitForEverythingExceptPeers } from "./install-with-manager.ts";
import { packageManagerGetCacheDirectory, packageManagerGetTemporaryDirectory } from "./package-manager-directories.ts";
import { enqueueInstallTask } from "./package-manager-enqueue.ts";
import { determinePreinstallState } from "./package-manager-lifecycle.ts";
import {
  DO_INSTALL_PACKAGES,
  DO_PREFETCH_RESOLVED_TARBALLS,
  DO_RUN_SCRIPTS,
  DO_SAVE_LOCKFILE,
  DO_SAVE_YARN_LOCK,
  DO_SUMMARY,
  DO_WRITE_PACKAGE_JSON,
  LogLevel,
  logLevelShowProgress,
} from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { endProgressBar, startProgressBar } from "./progress-strings.ts";
import { pendingTaskCount, scheduleTasks } from "./run-tasks.ts";
import { flush } from "../../model/core/output.ts";
import { installWithManager } from "../../model/install/package-manager-real/install-with-manager.ts";
import type { ContextData } from "../../options-types/context.ts";

class Summary implements Value {
  constructor(
    /** Packages extracted by this process, including the resolve phase's prefetches. */
    readonly fetched: u32,
    readonly alreadyCached: u32,
  ) {}

  withAlreadyCached(value: u32): Summary {
    "use inline";
    return new Summary(this.fetched, value);
  }

  withFetched(value: u32): Summary {
    "use inline";
    return new Summary(value, this.alreadyCached);
  }

  static default(): Summary {
    return new Summary(0, 0);
  }
}

/**
 * Failures are reported the same way as in `bun install`: in `manager.log` and
 * `anyFailedToInstall`.
 */
export function fetch(manager: PackageManager, ctx: ContextData, originalCwd: Bytes): Summary | ThrownInstallErrorError {
  manager.options.do_ =
    manager.options.do_ &
    (~(DO_INSTALL_PACKAGES | DO_RUN_SCRIPTS | DO_WRITE_PACKAGE_JSON | DO_SAVE_LOCKFILE | DO_SAVE_YARN_LOCK | DO_SUMMARY) & 0xffff);
  // `--dry-run` must not modify the cache either.
  const countOnly = manager.options.dryRun;
  if (countOnly) manager.options.do_ = manager.options.do_ & (~DO_PREFETCH_RESOLVED_TARBALLS & 0xffff);
  // The bun.lockb conversion and `--lockfile-only` write the lockfile without consulting `do_`.
  manager.options.dryRun = true;
  manager.options.lockfileOnly = false;
  // Resolving downloads whatever the lockfile did not pin yet.
  const rootPackageJsonPath2 = zBoxFromBytes(rootPackageJsonPath());
  const result = installWithManager(manager, ctx, zBoxAsZstr(rootPackageJsonPath2), originalCwd);
  if (result instanceof ThrownInstallErrorError) return result;
  if (manager.anyFailedToInstall) return Summary.default();
  const pinnedPackages = downloadPinnedPackages(manager, null, countOnly);
  if (pinnedPackages instanceof ThrownInstallErrorError) return pinnedPackages;
  return pinnedPackages;
}

/**
 * With `only`, downloads just that package, which the caller already knows is not in the cache.
 * With `countOnly`, downloads nothing, and `fetched` counts what would have been downloaded.
 */
export function downloadPinnedPackages(manager: PackageManager, only: u32 | null, countOnly: boolean): Summary | ThrownInstallErrorError {
  const { logLevel, cpu, os, libc } = manager.options;
  packageManagerGetCacheDirectory(manager);
  packageManagerGetTemporaryDirectory(manager);
  // Enqueueing is keyed by dependency. Prefer a required one, so that failures are errors.
  const dependencies = manager.lockfile.buffers.dependencies.all();
  const index = pinned(vecOf(filled<u32>(manager.lockfile.packages.len, invalid_dependency_id)));
  const all = manager.lockfile.buffers.resolutions.all();
  for (let depId = 0; depId < all.length; depId++) {
    const pkgId = all[depId];
    if (pkgId >= index.length) continue;
    if (
      index.room[pkgId] === invalid_dependency_id ||
      (!behaviorIsRequired(dependencies[index.room[pkgId]].behavior) && behaviorIsRequired(dependencies[depId].behavior))
    )
      index.room[pkgId] = depId >>> 0;
  }
  let summary = Summary.default();
  const indexAll = index.all();
  for (let i = 0; i < indexAll.length; i++) {
    const depId = indexAll[i];
    // Nothing in the lockfile depends on this package.
    if (depId === invalid_dependency_id) continue;
    const pkgId = i >>> 0;
    if (only !== null && only !== pkgId) continue;
    const pkg = pinned(
      new Package<u64>(
        manager.lockfile.packages.name.room[i],
        manager.lockfile.packages.nameHash.room[i],
        manager.lockfile.packages.resolution.room[i].copy(),
        manager.lockfile.packages.dependencies.room[i],
        manager.lockfile.packages.resolutions.room[i],
        manager.lockfile.packages.meta.room[i].copy(),
        manager.lockfile.packages.bin.room[i],
        manager.lockfile.packages.scripts.room[i],
      ).copy(),
    );
    const resolution = pinned(pkg.resolution.copy());
    const behavior = manager.lockfile.buffers.dependencies.room[depId].behavior;
    if (!resolution.canEnqueueInstallTask() || pkg.meta.isDisabled(cpu, os, libcForDependency(libc, behavior))) continue;
    let nameAndVersionHash: u64 | null = null;
    let patchfileHash: u64 | null = null;
    let state: PreinstallState;
    if (only !== null) {
      // `determinePreinstallState` would return `CalcPatchHash` for a patched package whose
      // patch file has not been hashed yet, and the package would be skipped below.
      state = PreinstallState.Extract;
    } else {
      const ref = new Ref<u64 | null>(nameAndVersionHash);
      const ref2 = new Ref<u64 | null>(patchfileHash);
      const result = determinePreinstallState(manager, pkg, behavior, ref, ref2);
      nameAndVersionHash = ref.value;
      patchfileHash = ref2.value;
      state = result;
    }
    if (state !== PreinstallState.Extract) {
      if (state === PreinstallState.Done || state === PreinstallState.ApplyPatch) {
        // For `ApplyPatch`, the unpatched tarball is cached, which is all that this command
        // promises.
        summary = summary.withAlreadyCached((summary.alreadyCached + 1) >>> 0);
        continue;
      }
      continue;
    }
    if (countOnly) {
      summary = summary.withFetched((summary.fetched + 1) >>> 0);
      continue;
    }
    const waiter: TaskCallbackContext = { kind: TaskCallbackContextKind.Dependency, value: depId };
    let enqueued: true | ThrownForTarballError;
    try {
      enqueueInstallTask(manager, depId, pkgId, waiter, nameAndVersionHash);
      enqueued = true;
    } catch (e) {
      if (!(e instanceof ThrownForTarballError)) throw e;
      enqueued = e;
    }
    // Any other error is already in `manager.log`.
    if (enqueued instanceof ThrownForTarballError && enqueued.error === ForTarballError.OutOfMemory) unreachable();
  }
  // A `Dependency` callback would resolve its dependency again, which would download a `github:`
  // package twice.
  const iterator = pinned(manager.taskQueue.valuesMut());
  for (let waiters = iterator.next(); waiters !== null; waiters = iterator.next()) {
    waiters.retain(waiter => {
      if (waiter.kind === TaskCallbackContextKind.GitCheckout) return true;
      return false;
    });
  }
  scheduleTasks(manager);
  if (pendingTaskCount(manager) > 0) {
    if (logLevelShowProgress(logLevel)) {
      startProgressBar(manager);
    } else if (logLevel !== LogLevel.Silent) {
      printTo(Destination.Stderr, `Fetching packages\n`);
      flush();
    }
    const waited = waitForEverythingExceptPeers(manager);
    if (logLevelShowProgress(logLevel)) endProgressBar(manager);
    if (waited instanceof ThrownInstallErrorError) return waited;
  }
  summary = summary.withFetched((summary.fetched + manager.extractedCount) >>> 0);
  return summary;
}
